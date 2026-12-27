# Sourced, not run. Checks that a file is a complete SQLite database.
# A failed check returns 1 and puts its reason code in failure_reason.

failure_reason=''

fail_with() {
  failure_reason="$1"
  return 1
}

verify_database() {
  local database="$1" integrity table_count
  integrity="$(sqlite3 "$database" 'PRAGMA integrity_check' 2>/dev/null)" &&
    [[ "$integrity" == ok ]] || {
    fail_with integrity_check_failed
    return
  }
  table_count="$(sqlite3 "$database" "SELECT count(*) FROM sqlite_master WHERE type='table'" 2>/dev/null)" || {
    fail_with integrity_check_failed
    return
  }
  ((table_count > 0)) || fail_with no_tables
}
