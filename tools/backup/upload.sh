#!/usr/bin/env bash
# Usage: upload.sh <snapshot file>
#
# Uploads one encrypted snapshot to daily/, and to monthly/ when monthly/ has no
# copy of this database for this month. BACKUP_REMOTE is the rclone remote and
# folder. The RCLONE_* variables hold the settings of the remote.
#
#   upload.sh
#     |-- copy to daily/, compare size and MD5 --- [fail] log, exit 1
#     |-- list monthly/ for this month ----------- [fail] log, exit 2
#     |     `-- copy exists ---------------------- exit 0
#     `-- copy to monthly/, compare size and MD5 - [fail] log, exit 2
#
# No log line contains the text of rclone, because it can contain the endpoint
# with the account ID.
set -uo pipefail
umask 077

readonly RCLONE_OPTIONS=(--retries 3 --low-level-retries 3 --contimeout 15s)
export RCLONE_RETRIES_SLEEP="${RCLONE_RETRIES_SLEEP:-10s}"

readonly FILE="$1"
readonly NAME="${FILE##*/}"
readonly DATABASE="${NAME%-*.db.gz.age}"
TIMESTAMP="${NAME#"$DATABASE"-}"
readonly MONTH="${TIMESTAMP:0:6}"

rclone_output=''
failure_reason=''

fail_with() {
  failure_reason="$1"
  return 1
}

log_line() {
  local status="$1"
  shift
  echo "event=backup_upload status=$status database=$DATABASE $*"
}

now_ms() {
  date +%s%3N
}

# The stderr lines stay in the output, so callers must match full lines or prefixes.
run_rclone() {
  rclone_output="$(rclone "$@" "${RCLONE_OPTIONS[@]}" 2>&1)"
}

http_status_field() {
  if [[ "$rclone_output" =~ StatusCode:\ ([0-9]{3}) ]]; then
    printf ' http_status=%s' "${BASH_REMATCH[1]}"
  fi
}

log_failure() {
  local folder="$1" started_ms="$2"
  log_line failure "folder=$folder reason=$failure_reason$(http_status_field)" \
    "duration_ms=$(($(now_ms) - started_ms))"
}

send_and_verify() {
  local target="$1" expected
  expected="$(stat -c %s -- "$FILE") $(md5sum <"$FILE" | cut -d ' ' -f 1)"
  run_rclone copyto "$FILE" "$target" || {
    fail_with upload_failed
    return
  }
  run_rclone lsf --format sh --separator ' ' --hash MD5 "$target" &&
    [[ $'\n'"$rclone_output"$'\n' == *$'\n'"$expected"$'\n'* ]] ||
    fail_with verify_failed
}

upload_and_verify() {
  local folder="$1" started_ms
  started_ms="$(now_ms)"
  if ! send_and_verify "$BACKUP_REMOTE/$folder/$NAME"; then
    log_failure "$folder" "$started_ms"
    return 1
  fi
  log_line success "folder=$folder file=$NAME bytes=$(stat -c %s -- "$FILE")" \
    "duration_ms=$(($(now_ms) - started_ms))"
}

# Puts the names of the monthly copies of this month in $rclone_output.
list_monthly_copies() {
  local started_ms status=0
  started_ms="$(now_ms)"
  run_rclone lsf "$BACKUP_REMOTE/monthly/" --include "$DATABASE-$MONTH*" || status=$?
  # 3 = directory not found: there is no monthly copy yet.
  if ((status == 0 || status == 3)); then
    return 0
  fi
  fail_with list_failed
  log_failure monthly "$started_ms"
  return 1
}

monthly_copy_exists() {
  [[ $'\n'"$rclone_output" == *$'\n'"$DATABASE-$MONTH"* ]]
}

main() {
  upload_and_verify daily || exit 1
  list_monthly_copies || exit 2
  if monthly_copy_exists; then
    exit 0
  fi
  upload_and_verify monthly || exit 2
}

main
