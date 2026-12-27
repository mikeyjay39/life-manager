#!/usr/bin/env bash
# Usage: snapshot.sh
#
# Writes one consistent, encrypted snapshot of each SQLite database to the output
# folder. Variables, log format, and reason codes: tools/backup/README.md.
#
#   snapshot.sh
#     |-- check BACKUP_AGE_PUBLIC_KEY ------------- [bad] log, exit 1
#     |-- make temp folder ------------------------ [fail] log, exit 1
#     |-- for life-manager, then test-tenant:
#     |     |-- check URL and database file ------- [fail] log, next database
#     |     |-- sqlite3 .backup to temp folder ---- [fail] log, next database
#     |     |-- integrity_check and table count --- [fail] log, next database
#     |     |-- gzip | age to <final name>.partial  [fail] log, next database
#     |     |-- rename to <final name> ------------ [exists] log, next database
#     |     `-- remove copy and .partial, log one line
#     `-- exit 1 if a database failed, else exit 0
#
# No "set -e": bash ignores it in functions that run after "if" or "||".
# Each step checks its own result.
set -uo pipefail
umask 077

readonly LOCK_TIMEOUT_MS=30000
# .backup starts again after each write, so a busy database could copy forever.
readonly COPY_TIMEOUT=5m
readonly OUTPUT_DIR="${BACKUP_OUTPUT_DIR:-/backups}"

work_dir=''
partial_file=''
snapshot_file=''
failure_reason=''

fail_with() {
  failure_reason="$1"
  return 1
}

log_line() {
  echo "event=backup_snapshot $*"
}

now_ms() {
  date +%s%3N
}

remove_partial_file() {
  if [[ -n "$partial_file" ]]; then
    rm -f -- "$partial_file"
    partial_file=''
  fi
}

# The temp folder holds only unencrypted copies and their SQLite side files.
remove_unencrypted_copies() {
  if [[ -n "$work_dir" ]]; then
    rm -f -- "$work_dir"/*
  fi
}

cleanup() {
  remove_partial_file
  if [[ -n "$work_dir" ]]; then
    rm -rf -- "$work_dir"
  fi
}

# The stderr of age is discarded because it can repeat the key.
check_public_key() {
  if [[ -z "${BACKUP_AGE_PUBLIC_KEY:-}" ]]; then
    echo 'BACKUP_AGE_PUBLIC_KEY is not set' >&2
    fail_with public_key_missing
    return
  fi
  if ! age -r "$BACKUP_AGE_PUBLIC_KEY" </dev/null >/dev/null 2>&1; then
    echo 'BACKUP_AGE_PUBLIC_KEY is not a valid age public key' >&2
    fail_with public_key_invalid
  fi
}

# Matches ensure_sqlite_parent_dir_exists in the backend (infrastructure/shared/db.rs).
database_path_from_url() {
  local url="$1"
  if [[ "$url" == file:* ]]; then
    url="${url#file:}"
    url="${url%%\?*}"
  fi
  printf '%s' "$url"
}

# -readonly also stops sqlite3 from creating an empty database at a wrong path.
copy_database() {
  local source="$1" copy="$2" errors status
  errors="$(timeout "$COPY_TIMEOUT" sqlite3 -readonly "$source" \
    ".timeout $LOCK_TIMEOUT_MS" ".backup '$copy'" 2>&1)"
  status=$?
  if ((status == 0)); then
    return 0
  fi
  if ((status == 124)); then
    fail_with copy_timeout
  elif [[ "$errors" == *'database is locked'* ]]; then
    fail_with database_locked
  else
    fail_with copy_failed
  fi
}

verify_copy() {
  local copy="$1" integrity table_count
  integrity="$(sqlite3 "$copy" 'PRAGMA integrity_check' 2>/dev/null)" &&
    [[ "$integrity" == ok ]] || {
    fail_with integrity_check_failed
    return
  }
  table_count="$(sqlite3 "$copy" "SELECT count(*) FROM sqlite_master WHERE type='table'" 2>/dev/null)" || {
    fail_with integrity_check_failed
    return
  }
  ((table_count > 0)) || fail_with no_tables
}

# Sets snapshot_file on success.
encrypt_copy() {
  local name="$1" copy="$2" timestamp final_file
  timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
  final_file="$OUTPUT_DIR/$name-$timestamp.db.gz.age"

  # Record the path only after this run created it, so that cleanup never
  # removes the file of a different run.
  (set -o noclobber && : >"$final_file.partial") 2>/dev/null || {
    fail_with output_write_failed
    return
  }
  partial_file="$final_file.partial"

  if [[ -e "$final_file" ]]; then
    fail_with output_exists
    return
  fi
  { gzip -c "$copy" | age -r "$BACKUP_AGE_PUBLIC_KEY" >"$partial_file"; } 2>/dev/null || {
    fail_with output_write_failed
    return
  }
  mv -nT -- "$partial_file" "$final_file" 2>/dev/null || {
    fail_with output_write_failed
    return
  }
  # mv -n can return 0 when it does not move the file.
  if [[ -e "$partial_file" ]]; then
    fail_with output_exists
    return
  fi
  partial_file=''
  snapshot_file="$final_file"
}

create_snapshot() {
  local name="$1" url="$2" source copy="$work_dir/$1.db"
  if [[ -z "$url" ]]; then
    fail_with database_url_missing
    return
  fi
  source="$(database_path_from_url "$url")"
  if [[ ! -f "$source" ]]; then
    fail_with database_file_missing
    return
  fi
  copy_database "$source" "$copy" &&
    verify_copy "$copy" &&
    encrypt_copy "$name" "$copy"
}

backup_database() {
  local name="$1" url="$2" started_ms status=0 result
  started_ms="$(now_ms)"
  if create_snapshot "$name" "$url"; then
    result="status=success database=$name file=${snapshot_file##*/} bytes=$(stat -c %s -- "$snapshot_file")"
  else
    status=1
    result="status=failure database=$name reason=$failure_reason"
  fi
  remove_partial_file
  remove_unencrypted_copies
  log_line "$result duration_ms=$(($(now_ms) - started_ms))"
  return "$status"
}

main() {
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  check_public_key || {
    log_line "status=failure reason=$failure_reason"
    exit 1
  }
  work_dir="$(mktemp -d 2>/dev/null)" || {
    log_line 'status=failure reason=temp_dir_failed'
    exit 1
  }

  local exit_status=0
  backup_database life-manager "${DATABASE_URL:-}" || exit_status=1
  backup_database test-tenant "${TEST_TENANT_DATABASE_URL:-}" || exit_status=1
  exit "$exit_status"
}

main
