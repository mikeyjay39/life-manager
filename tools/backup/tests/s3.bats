#!/usr/bin/env bats

# Runs the backup against the S3 server of rclone, with the S3 settings that R2 gets.

SOURCE_DIR=/app/tools/backup
ENDPOINT=127.0.0.1:18333

setup() {
  ROOT="$BATS_TEST_TMPDIR"
  REPO="$ROOT/repo"
  SERVED="$ROOT/served"
  mkdir -p "$REPO/tools/backup" "$REPO/backend/data" "$ROOT/run" "$SERVED/bucket"
  cp "$SOURCE_DIR"/*.sh "$REPO/tools/backup/"

  age-keygen -o "$ROOT/key.txt" 2>/dev/null
  sqlite3 "$REPO/backend/data/app.db" 'CREATE TABLE notes(body TEXT); INSERT INTO notes VALUES (1),(2),(3);'
  cp "$REPO/backend/data/app.db" "$REPO/backend/data/tenant.db"
  cat >"$REPO/.prod.env" <<SETTINGS
DATABASE_URL=./data/app.db
TEST_TENANT_DATABASE_URL=./data/tenant.db
BACKUP_AGE_PUBLIC_KEY=$(age-keygen -y "$ROOT/key.txt")
BACKUP_R2_ACCOUNT_ID=account-id-value
BACKUP_R2_ACCESS_KEY_ID=access-key-id-value
BACKUP_R2_SECRET_ACCESS_KEY=secret-access-key-value
BACKUP_R2_BUCKET=bucket
SETTINGS

  export RUNTIME_DIRECTORY="$ROOT/run"
  export RCLONE_CONFIG_R2_ENDPOINT="http://$ENDPOINT"
  export RCLONE_RETRIES_SLEEP=0s
  server_pid=''
}

teardown() {
  if [[ -n "$server_pid" ]]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
}

# Starts the server after the given number of seconds.
start_server() {
  (
    sleep "$1"
    exec rclone serve s3 --addr "$ENDPOINT" \
      --auth-key access-key-id-value,secret-access-key-value "$SERVED"
  ) >/dev/null 2>&1 3>&- &
  server_pid=$!
}

wait_for_server() {
  until curl -s -o /dev/null "http://$ENDPOINT"; do
    sleep 0.1
  done
}

assert_no_endpoint_logged() {
  [[ "$output" != *"$ENDPOINT"* && "$output" != *http://* && "$output" != *account-id-value* ]]
  [[ "$output" != *access-key-id-value* && "$output" != *secret-access-key-value* ]]
}

@test "given an S3 server, when the backup runs, then each object decrypts to the same rows" {
  start_server 0
  wait_for_server

  run "$REPO/tools/backup/run-backup.sh"

  [[ "$status" -eq 0 ]]
  local database
  for database in lifemancloud test-tenant; do
    age -d -i "$ROOT/key.txt" "$SERVED"/bucket/daily/"$database"-*.db.gz.age |
      gunzip >"$ROOT/$database.db"
    [[ "$(sqlite3 "$ROOT/$database.db" 'SELECT group_concat(body) FROM notes')" == 1,2,3 ]]
    [[ -f "$(echo "$SERVED"/bucket/monthly/"$database"-*.db.gz.age)" ]]
  done
}

@test "given no S3 server, when the backup runs, then each database fails and it exits 1" {
  run "$REPO/tools/backup/run-backup.sh"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'status=failure database=lifemancloud folder=daily reason=upload_failed '* ]]
  [[ "$output" == *'status=failure database=test-tenant folder=daily reason=upload_failed '* ]]
  [[ -z "$(ls -A "$ROOT/run")" ]]
  assert_no_endpoint_logged
}

@test "given a server that starts late, when the backup runs, then a retry succeeds" {
  export RCLONE_RETRIES_SLEEP=5s
  start_server 3

  run "$REPO/tools/backup/run-backup.sh"

  [[ "$status" -eq 0 ]]
  [[ -f "$(echo "$SERVED"/bucket/daily/lifemancloud-*.db.gz.age)" ]]
  assert_no_endpoint_logged
}

@test "given a backup on an S3 server, when restore runs, then it gives the same rows" {
  start_server 0
  wait_for_server
  run "$REPO/tools/backup/run-backup.sh"
  [[ "$status" -eq 0 ]]

  run "$REPO/tools/backup/restore.sh" --database lifemancloud --key "$ROOT/key.txt" \
    --output "$ROOT/restored.db"

  [[ "$status" -eq 0 ]]
  [[ "$(sqlite3 "$ROOT/restored.db" .dump)" == "$(sqlite3 "$REPO/backend/data/app.db" .dump)" ]]
  assert_no_endpoint_logged

  # S3 lists a missing object as an empty folder, so rclone alone reports no error.
  run "$REPO/tools/backup/restore.sh" --database lifemancloud --key "$ROOT/key.txt" \
    --output "$ROOT/absent.db" --object daily/lifemancloud-20000101T000000Z.db.gz.age

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'status=failure reason=download_failed'* && ! -e "$ROOT/absent.db" ]]
  assert_no_endpoint_logged
}
