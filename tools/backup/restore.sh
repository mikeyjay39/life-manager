#!/usr/bin/env bash
# Usage: restore.sh --database <lifemancloud|test-tenant> --key <private key file>
#                   --output <new file> [--object <daily|monthly>/<file>]
#
# Runs on the workstation of the operator. Downloads one backup, decrypts it, and
# writes a checked database to a new file. It never replaces a file and never
# connects to the server. Runbook and reason codes: tools/backup/RESTORE.md.
#
#   restore.sh
#     |-- check arguments ------------------------- [bad] usage, exit 2
#     |-- check tools, output files, key file ----- [fail] log, exit 1
#     |-- read the R2 settings from .prod.env ----- [fail] log, exit 1
#     |-- make temp folder next to the output ----- [fail] log, exit 1
#     |-- no --object: newest in daily/, else monthly/ [none] log, exit 1
#     |-- download, age -d, gunzip ---------------- [fail] log, exit 1
#     |-- integrity_check and table count --------- [fail] log, exit 1
#     |-- rename to the output -------------------- [exists] log, exit 1
#     `-- remove temp folder, log one line, exit 0
#
# No "set -e": bash ignores it in functions that run after "if" or "||".
# Each step checks its own result.
set -uo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
readonly REPO_DIR
# shellcheck source=settings.sh
source "$SCRIPT_DIR/settings.sh"
# shellcheck source=verify-database.sh
source "$SCRIPT_DIR/verify-database.sh"

readonly ENV_FILE="$REPO_DIR/.prod.env"
readonly SETTING_NAMES=(
  BACKUP_R2_ACCOUNT_ID
  BACKUP_R2_ACCESS_KEY_ID
  BACKUP_R2_SECRET_ACCESS_KEY
  BACKUP_R2_BUCKET
)

database=''
key_file=''
output=''
object=''
output_folder=''
work_dir=''

usage() {
  cat >&2 <<'USAGE'
Usage: restore.sh --database <lifemancloud|test-tenant> --key <private key file>
                  --output <new file> [--object <daily|monthly>/<file>]
USAGE
}

log_line() {
  echo "event=backup_restore $*"
}

log_failure() {
  log_line "status=failure $*"
}

backup_name_pattern() {
  printf '%s' "$database-[0-9]{8}T[0-9]{6}Z\.db\.gz\.age"
}

parse_arguments() {
  while (($# > 0)); do
    [[ -n "${2:-}" && "$2" != --* ]] || return 1
    case "$1" in
      --database) database="$2" ;;
      --key) key_file="$2" ;;
      --output) output="$2" ;;
      --object) object="$2" ;;
      *) return 1 ;;
    esac
    shift 2
  done
  [[ "$database" == lifemancloud || "$database" == test-tenant ]] || return 1
  [[ -n "$key_file" && -n "$output" ]] || return 1
  [[ -z "$object" || "$object" =~ ^(daily|monthly)/$(backup_name_pattern)$ ]]
}

check_tools() {
  local tool
  for tool in age gunzip rclone sqlite3; do
    command -v "$tool" >/dev/null || {
      fail_with "tool_missing tool=$tool"
      return
    }
  done
}

# SQLite applies an old side file to a new database with the same name, which can
# damage it.
check_output() {
  local suffix
  for suffix in '' -wal -shm -journal; do
    if [[ -e "$output$suffix" || -L "$output$suffix" ]]; then
      fail_with output_exists
      return
    fi
  done
  # Absolute, because rclone reads a relative path with a colon as a remote.
  output_folder="$(realpath -e -- "$(dirname -- "$output")" 2>/dev/null)" &&
    [[ -d "$output_folder" ]] ||
    fail_with output_folder_missing
}

check_key_file() {
  [[ -f "$key_file" && -r "$key_file" ]] || fail_with key_file_missing
}

cleanup() {
  if [[ -n "$work_dir" ]]; then
    rm -rf -- "$work_dir"
  fi
}

# In the folder of the output, so that the last rename stays on one file system.
make_work_folder() {
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  work_dir="$(mktemp -d -- "$output_folder/.lifemancloud-restore.XXXXXX" 2>/dev/null)" ||
    fail_with output_write_failed
}

# The text of rclone can contain the endpoint with the account ID, and the
# operator needs the rest of it.
print_without_settings() {
  local text="$1" value
  [[ -n "$text" ]] || return 0
  for value in "${settings[@]}"; do
    text="${text//"$value"/<hidden>}"
  done
  printf '%s\n' "$text" >&2
}

run_rclone() {
  local status=0
  rclone "$@" 2>"$work_dir/rclone.log" || status=$?
  print_without_settings "$(<"$work_dir/rclone.log")"
  return "$status"
}

# Sets object when the folder has a backup of the database.
select_newest_in() {
  local folder="$1" listing status=0 name
  listing="$(run_rclone lsf --files-only "$BACKUP_REMOTE/$folder/")" || status=$?
  # 3 = directory not found, which is the same as an empty folder.
  if ((status != 0 && status != 3)); then
    fail_with list_failed
    return
  fi
  name="$(grep -E "^$(backup_name_pattern)\$" <<<"$listing" | LC_ALL=C sort | tail -n 1)"
  if [[ -n "$name" ]]; then
    object="$folder/$name"
  fi
}

select_object() {
  if [[ -n "$object" ]]; then
    return 0
  fi
  select_newest_in daily || return
  if [[ -z "$object" ]]; then
    select_newest_in monthly || return
  fi
  [[ -n "$object" ]] || fail_with no_backup_found
}

# rclone can exit 0 and copy nothing when the object does not exist.
download_object() {
  run_rclone copyto "$BACKUP_REMOTE/$object" "$work_dir/backup.db.gz.age" &&
    [[ -f "$work_dir/backup.db.gz.age" ]] ||
    fail_with download_failed
}

# Separate steps, not one pipe, so that each failure has the correct reason.
decrypt_download() {
  age -d -i "$key_file" -o "$work_dir/backup.db.gz" "$work_dir/backup.db.gz.age" ||
    fail_with decrypt_failed
}

decompress_download() {
  gunzip -c "$work_dir/backup.db.gz" >"$work_dir/restored.db" ||
    fail_with decompress_failed
}

move_to_output() {
  local restored="$work_dir/restored.db"
  mv -nT -- "$restored" "$output"
  # mv -n can return 0 when it does not move the file.
  [[ -e "$restored" ]] || return 0
  if [[ -e "$output" || -L "$output" ]]; then
    fail_with output_exists
  else
    fail_with output_write_failed
  fi
}

restore_backup() {
  check_tools &&
    check_output &&
    check_key_file || return
  read_settings "${SETTING_NAMES[@]}" || return
  export_remote_settings
  make_work_folder &&
    select_object &&
    download_object &&
    decrypt_download &&
    decompress_download &&
    verify_database "$work_dir/restored.db" &&
    move_to_output
}

main() {
  parse_arguments "$@" || {
    usage
    exit 2
  }
  restore_backup || {
    # read_settings logs each missing setting itself.
    [[ -z "$failure_reason" ]] || log_failure "reason=$failure_reason"
    exit 1
  }
  log_line "status=success database=$database object=$object bytes=$(stat -c %s -- "$output")"
}

main "$@"
