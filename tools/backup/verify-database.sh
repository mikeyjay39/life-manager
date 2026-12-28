# Sourced, not run. Checks that a file is a complete SQLite database.
# A failed check returns 1 and puts its reason code in failure_reason.

failure_reason=''

fail_with() {
  failure_reason="$1"
  return 1
}

# -init replaces ~/.sqliterc, which can change the output that this check reads.
query_database() {
  sqlite3 -init /dev/null "$1" "$2" 2>/dev/null
}

verify_database() {
  local database="$1" integrity table_count
  integrity="$(query_database "$database" 'PRAGMA integrity_check')" &&
    [[ "$integrity" == ok ]] || {
    fail_with integrity_check_failed
    return
  }
  table_count="$(query_database "$database" "SELECT count(*) FROM sqlite_master WHERE type='table'")" || {
    fail_with integrity_check_failed
    return
  }
  ((table_count > 0)) || fail_with no_tables
}
