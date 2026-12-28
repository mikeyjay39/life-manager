#!/usr/bin/env bats

SNAPSHOT=/app/tools/backup/snapshot.sh

setup() {
  ROOT="$BATS_TEST_TMPDIR"
  mkdir "$ROOT/data" "$ROOT/out" "$ROOT/tmp" "$ROOT/bin"
  cd "$ROOT"

  age-keygen -o "$ROOT/key.txt" 2>/dev/null
  BACKUP_AGE_PUBLIC_KEY="$(age-keygen -y "$ROOT/key.txt")"
  export BACKUP_AGE_PUBLIC_KEY
  export BACKUP_OUTPUT_DIR="$ROOT/out"
  export DATABASE_URL=./data/app.db
  export TEST_TENANT_DATABASE_URL=./data/tenant.db
  export TMPDIR="$ROOT/tmp"

  make_database data/app.db
  make_database data/tenant.db

  writer_pid=''
  locker_pid=''
}

teardown() {
  if [[ -n "$writer_pid" ]]; then
    kill "$writer_pid"
    wait "$writer_pid" || true
  fi
  if [[ -n "$locker_pid" ]]; then
    exec 9>&-
    wait "$locker_pid" || true
  fi
}

make_database() {
  sqlite3 "$1" 'CREATE TABLE notes(body TEXT); INSERT INTO notes VALUES (1),(2),(3);'
}

# More than 100 pages, because .backup copies 100 pages in each step.
grow_database() {
  sqlite3 "$1" 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
    INSERT INTO notes SELECT hex(randomblob(500)) FROM n;'
}

start_writer() {
  while true; do
    sqlite3 -cmd '.timeout 5000' "$1" "INSERT INTO notes VALUES ('w')"
    sleep 0.05
  done >/dev/null 2>&1 3>&- &
  writer_pid=$!
}

lock_database() {
  mkfifo "$ROOT/lock.fifo"
  sqlite3 "$1" <"$ROOT/lock.fifo" >/dev/null 2>&1 3>&- &
  locker_pid=$!
  exec 9>"$ROOT/lock.fifo"
  echo 'BEGIN EXCLUSIVE;' >&9
  while sqlite3 "$1" 'SELECT count(*) FROM notes' >/dev/null 2>&1; do
    sleep 0.1
  done
}

fake_command() {
  printf '#!/bin/bash\n%s\n' "$2" >"$ROOT/bin/$1"
  chmod +x "$ROOT/bin/$1"
  PATH="$ROOT/bin:$PATH"
}

decrypt_snapshot() {
  age -d -i "$ROOT/key.txt" "$ROOT"/out/"$1"-*.db.gz.age | gunzip >"$ROOT/$1.restored.db"
}

assert_folder_empty() {
  [[ -z "$(ls -A "$1")" ]]
}

assert_snapshot_count() {
  [[ "$(ls -A "$ROOT/out" | wc -l)" -eq "$1" ]]
}

assert_tenant_succeeded() {
  [[ "$output" == *'status=success database=test-tenant '* ]]
  decrypt_snapshot test-tenant
}

@test "given writes during the backup, when it runs, then the copy passes integrity_check" {
  grow_database data/app.db
  start_writer data/app.db

  run "$SNAPSHOT"

  [[ "$status" -eq 0 ]]
  decrypt_snapshot lifemancloud
  [[ "$(sqlite3 lifemancloud.restored.db 'PRAGMA integrity_check')" == ok ]]
}

@test "given a valid key, when it runs, then only encrypted files remain and tmp is empty" {
  run "$SNAPSHOT"

  [[ "$status" -eq 0 ]]
  assert_snapshot_count 2
  local name
  for name in "$ROOT"/out/*; do
    [[ "${name##*/}" =~ ^(lifemancloud|test-tenant)-[0-9]{8}T[0-9]{6}Z\.db\.gz\.age$ ]]
  done
  assert_folder_empty "$ROOT/tmp"
  decrypt_snapshot lifemancloud
  [[ "$(sqlite3 lifemancloud.restored.db 'SELECT group_concat(body) FROM notes')" == 1,2,3 ]]
}

@test "given no public key, when it runs, then it fails with public_key_missing" {
  unset BACKUP_AGE_PUBLIC_KEY

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'BACKUP_AGE_PUBLIC_KEY is not set'* ]]
  [[ "$output" == *'event=backup_snapshot status=failure reason=public_key_missing'* ]]
  assert_folder_empty "$ROOT/out"
  assert_folder_empty "$ROOT/tmp"
}

@test "given an invalid public key, when it runs, then it fails and does not log the value" {
  export BACKUP_AGE_PUBLIC_KEY=not-a-key-value

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'reason=public_key_invalid'* ]]
  [[ "$output" != *not-a-key-value* ]]
  assert_folder_empty "$ROOT/out"
  assert_folder_empty "$ROOT/tmp"
}

@test "given a private key as the public key, when it runs, then it fails and does not log it" {
  BACKUP_AGE_PUBLIC_KEY="$(grep '^AGE-SECRET-KEY-' "$ROOT/key.txt")"

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'reason=public_key_invalid'* ]]
  [[ "$output" != *AGE-SECRET-KEY-* ]]
  assert_folder_empty "$ROOT/out"
}

@test "given a missing database file, when it runs, then it does not create it and backs up the other" {
  rm data/app.db

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'status=failure database=lifemancloud reason=database_file_missing'* ]]
  [[ ! -e data/app.db ]]
  assert_tenant_succeeded
  assert_snapshot_count 1
}

@test "given an unset DATABASE_URL, when it runs, then that database fails without a default" {
  unset DATABASE_URL

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'status=failure database=lifemancloud reason=database_url_missing'* ]]
  assert_tenant_succeeded
  assert_snapshot_count 1
}

@test "given an unset TEST_TENANT_DATABASE_URL, when it runs, then that database fails" {
  unset TEST_TENANT_DATABASE_URL

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'status=failure database=test-tenant reason=database_url_missing'* ]]
  [[ "$output" == *'status=success database=lifemancloud '* ]]
  assert_snapshot_count 1
}

@test "given a plain path and a file URI, when it runs, then both databases succeed" {
  export TEST_TENANT_DATABASE_URL='file:./data/tenant.db?mode=rw'

  run "$SNAPSHOT"

  [[ "$status" -eq 0 ]]
  assert_snapshot_count 2
}

@test "given a damaged database, when it runs, then it fails and leaves no output for it" {
  grow_database data/app.db
  dd if=/dev/urandom of=data/app.db bs=4096 seek=50 count=100 conv=notrunc status=none

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" =~ database=lifemancloud\ reason=(copy_failed|integrity_check_failed)\  ]]
  assert_tenant_succeeded
  assert_snapshot_count 1
  assert_folder_empty "$ROOT/tmp"
}

@test "given a zero-byte database, when it runs, then it fails with no_tables" {
  : >data/app.db

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'database=lifemancloud reason=no_tables '* ]]
  assert_tenant_succeeded
  assert_snapshot_count 1
}

@test "given a locked database, when it runs, then it waits 30 seconds and continues" {
  lock_database data/app.db

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" =~ database=lifemancloud\ reason=database_locked\ duration_ms=([0-9]+) ]]
  ((BASH_REMATCH[1] >= 29000 && BASH_REMATCH[1] < 40000))
  assert_tenant_succeeded
  assert_snapshot_count 1
}

@test "given an output write failure, when it runs, then no partial or unencrypted file remains" {
  fake_command gzip 'echo partial; exit 1'

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'database=lifemancloud reason=output_write_failed'* ]]
  [[ "$output" == *'database=test-tenant reason=output_write_failed'* ]]
  assert_folder_empty "$ROOT/out"
  assert_folder_empty "$ROOT/tmp"
}

@test "given no output folder, when it runs, then it fails and does not create the folder" {
  export BACKUP_OUTPUT_DIR="$ROOT/not-mounted"

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'reason=output_write_failed'* ]]
  [[ ! -e "$ROOT/not-mounted" ]]
  assert_folder_empty "$ROOT/tmp"
}

@test "given an output file with the same name, when it runs, then it does not overwrite it" {
  fake_command date 'if [[ "$*" == *%Y* ]]; then echo 20260101T000000Z; else exec /bin/date "$@"; fi'
  echo original >out/lifemancloud-20260101T000000Z.db.gz.age

  run "$SNAPSHOT"

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'database=lifemancloud reason=output_exists'* ]]
  [[ "$(cat out/lifemancloud-20260101T000000Z.db.gz.age)" == original ]]
  assert_snapshot_count 2
}

assert_safe_log_lines() {
  [[ "${#lines[@]}" -eq 2 ]]
  [[ "${lines[0]}" =~ ^event=backup_snapshot\ status=(success|failure)\ database=lifemancloud\ .*duration_ms=[0-9]+$ ]]
  [[ "${lines[1]}" =~ ^event=backup_snapshot\ status=(success|failure)\ database=test-tenant\ .*duration_ms=[0-9]+$ ]]
  [[ "$output" != *"$BACKUP_AGE_PUBLIC_KEY"* ]]
  [[ "$output" != *data/* && "$output" != *file:* ]]
}

@test "given a success run, when it logs, then each database has one safe logfmt line" {
  export TEST_TENANT_DATABASE_URL=file:./data/tenant.db

  run "$SNAPSHOT"

  assert_safe_log_lines
  [[ "${lines[0]}" =~ \ file=lifemancloud-[0-9TZ]+\.db\.gz\.age\ bytes=[0-9]+\  ]]
}

@test "given a failure run, when it logs, then each database has one safe logfmt line" {
  rm data/app.db
  echo 'not a database, but long enough to have a bad header' >data/tenant.db

  run "$SNAPSHOT"

  assert_safe_log_lines
  [[ "${lines[0]}" == *' reason=database_file_missing '* ]]
  [[ "${lines[1]}" == *' reason=copy_failed '* ]]
}

@test "given a ~/.sqliterc that changes the output, when the snapshot runs, then it succeeds" {
  export HOME="$ROOT/home"
  mkdir "$HOME"
  printf '.headers on\n.mode box\n' >"$HOME/.sqliterc"
  # SQLite 3.40 finds the file from the passwd entry, not from HOME, so load it here.
  # A later -init replaces this one.
  fake_command sqlite3 "exec $(command -v sqlite3) -init '$HOME/.sqliterc' \"\$@\""

  run "$SNAPSHOT"

  [[ "$status" -eq 0 ]]
  [[ "$output" == *'status=success database=lifemancloud '* ]]
  [[ "$output" == *'status=success database=test-tenant '* ]]
}
