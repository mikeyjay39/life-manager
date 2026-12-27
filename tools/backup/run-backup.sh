#!/usr/bin/env bash
# Usage: run-backup.sh
#
# Entry point of lifemancloud-backup.service. Reads the settings from .prod.env,
# makes the encrypted snapshots, and uploads them. README.md gives the settings,
# the log lines, and the exit codes.
#
#   timer        run-backup.sh       snapshot.sh        upload.sh         R2
#     |--- start ----->|                  |                 |              |
#     |                |-- read and check the settings      |              |
#     |                |      [missing] log, exit 1         |              |
#     |                |-- database URLs, public key ------>|              |
#     |                |<-- encrypted files in out/ --|     |              |
#     |                |-- one file, R2 settings ---------->|              |
#     |                |                  |                 |-- daily/ --->|
#     |                |                  |                 |-- monthly/ ->|
#     |                |<---------------- exit 0, 1, or 2 --|              |
#     |                |-- remove tmp/ and out/             |              |
#     |<-- exit code --|                  |                 |              |
#
# Exit 1: a snapshot or a daily upload failed. Exit 2: only a monthly copy failed.
set -uo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
readonly REPO_DIR
# shellcheck source=settings.sh
source "$SCRIPT_DIR/settings.sh"
readonly ENV_FILE="$REPO_DIR/.prod.env"
readonly SETTING_NAMES=(
  DATABASE_URL
  TEST_TENANT_DATABASE_URL
  BACKUP_AGE_PUBLIC_KEY
  BACKUP_R2_ACCOUNT_ID
  BACKUP_R2_ACCESS_KEY_ID
  BACKUP_R2_SECRET_ACCESS_KEY
  BACKUP_R2_BUCKET
)

work_dir=''
output_dir=''

log_failure() {
  echo "event=backup_run status=failure $*"
}

cleanup() {
  rm -rf -- "$work_dir" "$output_dir"
}

make_runtime_folders() {
  if [[ -z "${RUNTIME_DIRECTORY:-}" ]]; then
    log_failure 'reason=setting_missing variable=RUNTIME_DIRECTORY'
    return 1
  fi
  work_dir="$RUNTIME_DIRECTORY/tmp"
  output_dir="$RUNTIME_DIRECTORY/out"
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  mkdir -p -- "$work_dir" "$output_dir" 2>/dev/null || {
    log_failure 'reason=runtime_folder_failed'
    return 1
  }
}

make_snapshots() {
  DATABASE_URL="${settings[DATABASE_URL]}" \
    TEST_TENANT_DATABASE_URL="${settings[TEST_TENANT_DATABASE_URL]}" \
    BACKUP_AGE_PUBLIC_KEY="${settings[BACKUP_AGE_PUBLIC_KEY]}" \
    BACKUP_OUTPUT_DIR="$output_dir" \
    TMPDIR="$work_dir" \
    "$SCRIPT_DIR/snapshot.sh"
}

# Returns 1 if a daily upload failed, else 2 if a monthly copy failed.
upload_snapshots() {
  local file status result=0
  shopt -s nullglob
  for file in "$output_dir"/*.db.gz.age; do
    status=0
    "$SCRIPT_DIR/upload.sh" "$file" || status=$?
    if ((status == 2 && result == 0)); then
      result=2
    elif ((status != 0 && status != 2)); then
      result=1
    fi
  done
  return "$result"
}

main() {
  read_settings "${SETTING_NAMES[@]}" || exit 1
  make_runtime_folders || exit 1
  # A relative database path starts at backend/, as in the app container.
  cd "$REPO_DIR/backend" 2>/dev/null || {
    log_failure 'reason=backend_folder_missing'
    exit 1
  }

  local snapshot_status=0 upload_status=0
  make_snapshots || snapshot_status=1
  export_remote_settings
  upload_snapshots || upload_status=$?

  if ((snapshot_status != 0)); then
    exit 1
  fi
  exit "$upload_status"
}

main
