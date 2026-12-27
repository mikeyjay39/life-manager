#!/usr/bin/env bats

# Runs the alert queries of alerts/ on a local Loki, with log lines of run-backup.sh.

SOURCE_DIR=/app/tools/backup
LOKI_URL=http://127.0.0.1:13100

setup_file() {
  start_loki
  make_log_lines
}

teardown_file() {
  stop_loki
}

setup() {
  TENANT="test-$BATS_TEST_NUMBER"
}

start_loki() {
  LOKI_DATA_DIR="$BATS_FILE_TMPDIR/loki" loki -config.file="$SOURCE_DIR/tests/loki.yaml" \
    -config.expand-env=true >"$BATS_FILE_TMPDIR/loki.log" 2>&1 3>&- &
  echo "$!" >"$BATS_FILE_TMPDIR/loki.pid"
  wait_for_loki
}

# A push shows that Loki is ready. /ready is not used, because it has a fixed delay.
wait_for_loki() {
  local deadline=$((SECONDS + 60))
  until TENANT=warm-up push_line 0 warm-up 2>/dev/null; do
    if ((SECONDS >= deadline)); then
      cat "$BATS_FILE_TMPDIR/loki.log" >&2
      return 1
    fi
    sleep 0.2
  done
}

stop_loki() {
  local pid
  pid="$(cat "$BATS_FILE_TMPDIR/loki.pid" 2>/dev/null)" || return 0
  kill "$pid" 2>/dev/null || return 0
  while kill -0 "$pid" 2>/dev/null; do
    sleep 0.1
  done
}

# Saves the output of a good run and of three failed runs.
make_log_lines() {
  local repo="$BATS_FILE_TMPDIR/repo"
  mkdir -p "$repo/tools/backup" "$repo/backend/data" "$BATS_FILE_TMPDIR/run" "$BATS_FILE_TMPDIR/remote"
  cp "$SOURCE_DIR"/*.sh "$repo/tools/backup/"
  age-keygen -o "$BATS_FILE_TMPDIR/key.txt" 2>/dev/null
  sqlite3 "$repo/backend/data/app.db" 'CREATE TABLE notes(body TEXT);'
  cp "$repo/backend/data/app.db" "$repo/backend/data/tenant.db"
  cat >"$repo/.prod.env" <<SETTINGS
DATABASE_URL=./data/app.db
TEST_TENANT_DATABASE_URL=./data/tenant.db
BACKUP_AGE_PUBLIC_KEY=$(age-keygen -y "$BATS_FILE_TMPDIR/key.txt")
BACKUP_R2_ACCOUNT_ID=account-id-value
BACKUP_R2_ACCESS_KEY_ID=access-key-id-value
BACKUP_R2_SECRET_ACCESS_KEY=secret-access-key-value
BACKUP_R2_BUCKET=bucket-value
SETTINGS

  export RUNTIME_DIRECTORY="$BATS_FILE_TMPDIR/run"
  export RCLONE_RETRIES_SLEEP=0s

  save_run_output good "$BATS_FILE_TMPDIR/remote"
  : >"$BATS_FILE_TMPDIR/file"
  save_run_output upload-failure "$BATS_FILE_TMPDIR/file/remote"
  mv "$repo/backend/data/app.db" "$BATS_FILE_TMPDIR/app.db"
  save_run_output missing-database "$BATS_FILE_TMPDIR/remote"
  sed -i '/^BACKUP_R2_BUCKET=/d' "$repo/.prod.env"
  save_run_output missing-setting "$BATS_FILE_TMPDIR/remote"
}

# The exit code is not checked here, because most of these runs must fail.
save_run_output() {
  BACKUP_REMOTE="$2" "$BATS_FILE_TMPDIR/repo/tools/backup/run-backup.sh" \
    >"$BATS_FILE_TMPDIR/$1.log" 2>/dev/null || true
}

# Prints the first line of a saved run that contains the text. Fails if there is none.
log_line_of() {
  grep -F -m 1 -- "$2" "$BATS_FILE_TMPDIR/$1.log"
}

push_line() {
  local hours_ago="$1" line="$2" environment="${3:-production}" body code
  body="$(jq -n --arg time "$(date -d "$hours_ago hours ago" +%s%N)" --arg line "$line" \
    --arg environment "$environment" \
    '{streams: [{stream: {environment: $environment, service: "lifemancloud-backup"},
      values: [[$time, $line]]}]}')"
  code="$(curl -s -o /dev/null -w '%{http_code}' -H "X-Scope-OrgID: $TENANT" \
    -H 'Content-Type: application/json' --data-binary "$body" "$LOKI_URL/loki/api/v1/push")"
  [[ "$code" == 204 ]]
}

push_run() {
  local hours_ago="$1" line
  while IFS= read -r line; do
    push_line "$hours_ago" "$line"
  done <"$BATS_FILE_TMPDIR/$2.log"
}

# Runs the query of a file in alerts/.
run_query() {
  query_loki "$(cat "$SOURCE_DIR/alerts/$1.logql")"
}

# Sets "series" to the result array of the query.
query_loki() {
  local code response="$BATS_TEST_TMPDIR/response.json"
  code="$(curl -s -o "$response" -w '%{http_code}' -G -H "X-Scope-OrgID: $TENANT" \
    --data-urlencode "query=$1" "$LOKI_URL/loki/api/v1/query")"
  if [[ "$code" != 200 ]]; then
    cat "$response" >&2
    return 1
  fi
  series="$(jq -c '.data.result' "$response")"
}

assert_series() {
  if ! jq -e "$1" <<<"$series" >/dev/null; then
    echo "series: $series" >&2
    return 1
  fi
}

# Shows that a "no result" test does not pass only because Loki cannot find the line.
assert_line_stored() {
  query_loki 'sum(count_over_time({service="lifemancloud-backup"}[48h]))'
  assert_series 'length == 1'
}

assert_no_failure_series() {
  run_query failed-backup
  assert_series 'length == 0'
}

# Takes the database and the expected jq condition on the value.
assert_successes() {
  run_query "missing-backup-$1"
  assert_series "length == 1 and (.[0].value[1] | tonumber $2)"
}

@test "given a real upload failure, when the failed query runs, then it gives event, database, and reason" {
  push_line 0 "$(log_line_of upload-failure 'event=backup_upload status=failure database=lifemancloud ')"

  run_query failed-backup

  assert_series 'length == 1 and (.[0].value[1] | tonumber > 0)'
  assert_series '.[0].metric == {event: "backup_upload", database: "lifemancloud",
    folder: "daily", reason: "upload_failed"}'
}

@test "given a real snapshot failure, when the failed query runs, then it gives event, database, and reason" {
  push_line 1 "$(log_line_of missing-database 'event=backup_snapshot status=failure ')"

  run_query failed-backup

  assert_series 'length == 1 and (.[0].value[1] | tonumber > 0)'
  assert_series '.[0].metric == {event: "backup_snapshot", database: "lifemancloud",
    reason: "database_file_missing"}'
}

@test "given a real missing setting, when the failed query runs, then it gives reason and variable" {
  push_line 0 "$(log_line_of missing-setting 'event=backup_run status=failure ')"

  run_query failed-backup

  assert_series 'length == 1 and (.[0].value[1] | tonumber > 0)'
  assert_series '.[0].metric == {event: "backup_run", reason: "setting_missing",
    variable: "BACKUP_R2_BUCKET"}'
}

@test "given only success lines, when the failed query runs, then it gives no series" {
  push_run 0 good

  assert_no_failure_series
}

@test "given only a failure 3 hours old, when the failed query runs, then it gives no series" {
  push_run 3 upload-failure

  assert_line_stored
  assert_no_failure_series
}

@test "given no lines, when the failed query runs, then it gives no series" {
  assert_no_failure_series
}

@test "given a daily success 25 hours ago, when the missing query runs, then it gives 1 or more" {
  push_line 25 "$(log_line_of good 'status=success database=lifemancloud folder=daily ')"

  assert_successes lifemancloud '>= 1'
}

@test "given a daily success 27 hours ago, when the missing query runs, then it gives 0" {
  push_line 27 "$(log_line_of good 'status=success database=lifemancloud folder=daily ')"

  assert_line_stored
  assert_successes lifemancloud '== 0'
}

@test "given a success of one database, when both missing queries run, then only the other gives 0" {
  local succeeded other
  for succeeded in lifemancloud test-tenant; do
    other=test-tenant
    [[ "$succeeded" == test-tenant ]] && other=lifemancloud
    TENANT="test-$BATS_TEST_NUMBER-$succeeded"

    push_line 0 "$(log_line_of good "status=success database=$succeeded folder=daily ")"

    assert_successes "$succeeded" '>= 1'
    assert_successes "$other" '== 0'
  done
}

@test "given no lines, when the missing queries run, then each gives 0" {
  assert_successes lifemancloud '== 0'
  assert_successes test-tenant '== 0'
}

@test "given no daily upload success, when the missing queries run, then other lines do not count" {
  local database
  for database in lifemancloud test-tenant; do
    push_line 0 "$(log_line_of good "event=backup_snapshot status=success database=$database ")"
    push_line 0 "$(log_line_of good "status=success database=$database folder=monthly ")"
    push_line 0 "$(log_line_of upload-failure "status=failure database=$database folder=daily ")"

    assert_successes "$database" '== 0'
  done
}

@test "given lines of the local environment, when the queries run, then they do not count" {
  local line
  line="$(log_line_of good 'status=success database=lifemancloud folder=daily ')"
  push_line 0 "$line" local
  line="$(log_line_of good 'status=success database=test-tenant folder=daily ')"
  push_line 0 "$line" local
  push_line 0 "$(log_line_of upload-failure 'status=failure ')" local

  assert_no_failure_series
  assert_successes lifemancloud '== 0'
  assert_successes test-tenant '== 0'
}
