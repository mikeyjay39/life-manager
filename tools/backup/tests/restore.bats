#!/usr/bin/env bats

# Runs restore.sh on a local folder as the remote, with a temporary key.

SOURCE_DIR=/app/tools/backup
ACCOUNT_ID=account-id-value
ACCESS_KEY_ID=access-key-id-value
SECRET_ACCESS_KEY=secret-access-key-value
BUCKET=bucket-value
OLD=20260101T090000Z
NEW=20260102T090000Z

setup() {
  ROOT="$BATS_TEST_TMPDIR"
  REPO="$ROOT/repo"
  REMOTE="$ROOT/remote"
  OUT="$ROOT/restored"
  RESTORED="$OUT/restored.db"
  mkdir -p "$REPO/tools/backup" "$REPO/backend/data" "$ROOT/run" "$ROOT/bin" \
    "$REMOTE/daily" "$REMOTE/monthly" "$OUT"
  cp "$SOURCE_DIR"/*.sh "$REPO/tools/backup/"

  age-keygen -o "$ROOT/key.txt" 2>/dev/null
  PUBLIC_KEY="$(age-keygen -y "$ROOT/key.txt")"
  write_settings

  export RUNTIME_DIRECTORY="$ROOT/run"
  export BACKUP_REMOTE="$REMOTE"
  export RCLONE_RETRIES_SLEEP=0s
}

write_settings() {
  cat >"$REPO/.prod.env" <<SETTINGS
DATABASE_URL=./data/app.db
TEST_TENANT_DATABASE_URL=file:./data/tenant.db
BACKUP_AGE_PUBLIC_KEY=$PUBLIC_KEY
BACKUP_R2_ACCOUNT_ID=$ACCOUNT_ID
BACKUP_R2_ACCESS_KEY_ID=$ACCESS_KEY_ID
BACKUP_R2_SECRET_ACCESS_KEY=$SECRET_ACCESS_KEY
BACKUP_R2_BUCKET=$BUCKET
SETTINGS
}

# Usage: make_database <path> <text of the first row>
make_database() {
  sqlite3 "$1" <<SQL
CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT, data BLOB);
INSERT INTO notes(body, data) VALUES
  ('$2', NULL),
  (NULL, x'00ff10'),
  ('it''s "quoted"
on two lines', x'');
SQL
}

encrypt_to() {
  age -r "$PUBLIC_KEY" >"$REMOTE/$1"
}

# Usage: put_backup <daily|monthly>/<file> <text of the first row>
put_backup() {
  local source="$ROOT/source-$2.db"
  make_database "$source" "$2"
  gzip -c "$source" | encrypt_to "$1"
}

restore() {
  run "$REPO/tools/backup/restore.sh" --database lifemancloud --key "$ROOT/key.txt" \
    --output "$RESTORED" "$@"
}

fake_command() {
  printf '#!/bin/bash\n%s\n' "$2" >"$ROOT/bin/$1"
  chmod +x "$ROOT/bin/$1"
  PATH="$ROOT/bin:$PATH"
}

first_row() {
  sqlite3 "$RESTORED" 'SELECT body FROM notes WHERE id = 1'
}

assert_restored() {
  [[ "$status" -eq 0 ]]
  [[ "$(first_row)" == "$1" ]]
  [[ "$(ls -A "$OUT")" == restored.db ]]
}

assert_failed() {
  [[ "$status" -eq 1 ]]
  [[ "$output" == *"event=backup_restore status=failure reason=$1"* ]]
  [[ "$output" != *status=success* ]]
}

# No database file and no work folder.
assert_nothing_left() {
  [[ -z "$(ls -A "$OUT")" ]]
}

assert_no_secret_printed() {
  local value
  for value in AGE-SECRET-KEY- "$ACCOUNT_ID" "$ACCESS_KEY_ID" "$SECRET_ACCESS_KEY" "$BUCKET"; do
    [[ "$output" != *"$value"* ]]
  done
}

@test "given a backup run, when each database is restored, then the rows equal the source rows" {
  make_database "$REPO/backend/data/app.db" main-row
  make_database "$REPO/backend/data/tenant.db" tenant-row
  run "$REPO/tools/backup/run-backup.sh"
  [[ "$status" -eq 0 ]]

  local database source
  for database in lifemancloud:app test-tenant:tenant; do
    source="$REPO/backend/data/${database#*:}.db"
    database="${database%:*}"

    restore --database "$database" --output "$OUT/$database.db"

    [[ "$status" -eq 0 ]]
    [[ "$output" == "event=backup_restore status=success database=$database object=daily/$database-"*" bytes="* ]]
    [[ "$(sqlite3 "$OUT/$database.db" .dump)" == "$(sqlite3 "$source" .dump)" ]]
    [[ "$(sqlite3 "$OUT/$database.db" 'PRAGMA integrity_check')" == ok ]]
    [[ "$(stat -c %a "$OUT/$database.db")" == 600 ]]
    assert_no_secret_printed
  done
  [[ "$(ls -A "$OUT")" == $'lifemancloud.db\ntest-tenant.db' ]]
}

@test "given two daily backups, when the script runs, then it restores the newest matching name" {
  put_backup "daily/lifemancloud-$NEW.db.gz.age" newer
  put_backup "daily/lifemancloud-$OLD.db.gz.age" older
  put_backup "daily/lifemancloud-zz.db.gz.age" wrong-name
  put_backup "daily/test-tenant-20270101T000000Z.db.gz.age" other-database

  restore

  assert_restored newer
  [[ "$output" == *"object=daily/lifemancloud-$NEW.db.gz.age "* ]]
}

@test "given no daily backup, when the script runs, then it restores the newest monthly copy" {
  rmdir "$REMOTE/daily"
  put_backup "monthly/lifemancloud-$OLD.db.gz.age" older
  put_backup "monthly/lifemancloud-$NEW.db.gz.age" newer

  restore

  assert_restored newer
  [[ "$output" == *"object=monthly/lifemancloud-$NEW.db.gz.age "* ]]
}

@test "given an object name, when the script runs, then it restores that object" {
  put_backup "daily/lifemancloud-$NEW.db.gz.age" newer
  put_backup "daily/lifemancloud-$OLD.db.gz.age" older
  put_backup "monthly/lifemancloud-$OLD.db.gz.age" monthly

  restore --object "daily/lifemancloud-$OLD.db.gz.age"
  assert_restored older

  rm "$RESTORED"
  restore --object "monthly/lifemancloud-$OLD.db.gz.age"
  assert_restored monthly
}

@test "given a relative output folder with a colon, when the script runs, then it restores there" {
  put_backup "daily/lifemancloud-$NEW.db.gz.age" row
  mkdir "$OUT/a:b"
  cd "$OUT"

  restore --output a:b/restored.db

  [[ "$status" -eq 0 ]]
  [[ "$(ls -A "$OUT/a:b")" == restored.db ]]
}

@test "given a wrong key, when the script runs, then it fails with decrypt_failed" {
  put_backup "daily/lifemancloud-$NEW.db.gz.age" row
  age-keygen -o "$ROOT/wrong.txt" 2>/dev/null

  restore --key "$ROOT/wrong.txt"

  assert_failed decrypt_failed
  assert_nothing_left
  assert_no_secret_printed
}

@test "given a malformed key file, when the script runs, then it does not print the content" {
  put_backup "daily/lifemancloud-$NEW.db.gz.age" row
  local secret
  secret="$(grep AGE-SECRET-KEY- "$ROOT/key.txt")"

  local line
  for line in " $secret" "${secret,,}" "${secret%?}" "key: $secret"; do
    echo "$line" >"$ROOT/bad.txt"

    restore --key "$ROOT/bad.txt"

    assert_nothing_left
    [[ "${output^^}" != *"${secret:16:20}"* ]]
  done
}

@test "given a changed object, when the script runs, then it fails and leaves no file" {
  local object="daily/lifemancloud-$NEW.db.gz.age"
  put_backup "$object" row
  local size
  size="$(stat -c %s "$REMOTE/$object")"
  printf 'XXXX' | dd of="$REMOTE/$object" bs=1 seek=$((size - 10)) conv=notrunc status=none

  restore

  assert_failed decrypt_failed
  assert_nothing_left
}

@test "given a truncated object, when the script runs, then it fails and leaves no file" {
  local object="daily/lifemancloud-$NEW.db.gz.age"
  put_backup "$object" row
  truncate -s -100 "$REMOTE/$object"

  restore

  assert_failed decrypt_failed
  assert_nothing_left
}

@test "given an encrypted file that is not gzip, when the script runs, then it fails" {
  echo 'not gzip' | encrypt_to "daily/lifemancloud-$NEW.db.gz.age"

  restore

  assert_failed decompress_failed
  assert_nothing_left
}

@test "given a gzip file that is not a database, when the script runs, then it fails" {
  echo 'not a database' | gzip | encrypt_to "daily/lifemancloud-$NEW.db.gz.age"

  restore

  assert_failed integrity_check_failed
  assert_nothing_left
}

@test "given an empty database, when the script runs, then it fails with no_tables" {
  sqlite3 "$ROOT/empty.db" 'VACUUM'
  gzip -c "$ROOT/empty.db" | encrypt_to "daily/lifemancloud-$NEW.db.gz.age"

  restore

  assert_failed no_tables
  assert_nothing_left
}

@test "given an existing output or side file, when the script runs, then it does not download" {
  fake_command rclone "echo called >>'$ROOT/rclone.calls'; exit 1"

  local suffix
  for suffix in '' -wal -shm -journal; do
    echo keep >"$RESTORED$suffix"

    restore

    assert_failed output_exists
    [[ "$(cat "$RESTORED$suffix")" == keep ]]
    [[ "$(ls -A "$OUT")" == "restored.db$suffix" ]]
    rm "$RESTORED$suffix"
  done

  ln -s "$ROOT/absent" "$RESTORED"
  restore
  assert_failed output_exists
  [[ -L "$RESTORED" && ! -e "$ROOT/absent" ]]

  [[ ! -e "$ROOT/rclone.calls" ]]
}

@test "given no output folder, when the script runs, then it fails" {
  restore --output "$OUT/absent/restored.db"

  assert_failed output_folder_missing
  assert_nothing_left
}

@test "given no key file, when the script runs, then it fails" {
  restore --key "$ROOT/absent.txt"

  assert_failed key_file_missing
  assert_nothing_left
}

@test "given a missing R2 setting, when the script runs, then it names it" {
  local name
  for name in BACKUP_R2_ACCOUNT_ID BACKUP_R2_ACCESS_KEY_ID BACKUP_R2_SECRET_ACCESS_KEY \
    BACKUP_R2_BUCKET; do
    write_settings
    sed -i "/^$name=/d" "$REPO/.prod.env"

    restore

    assert_failed "setting_missing variable=$name"
    assert_nothing_left
  done
}

@test "given no backup, when the script runs, then it fails with no_backup_found" {
  put_backup "daily/test-tenant-$NEW.db.gz.age" other-database

  restore

  assert_failed no_backup_found
  assert_nothing_left
}

@test "given an object that does not exist, when the script runs, then it fails" {
  restore --object "daily/lifemancloud-$NEW.db.gz.age"

  assert_failed download_failed
  assert_nothing_left
}

@test "given a list failure, when the script runs, then it shows the error without settings" {
  fake_command rclone "
echo 'Get https://$ACCOUNT_ID.example/$BUCKET key $ACCESS_KEY_ID $SECRET_ACCESS_KEY: refused' >&2
exit 1"

  restore

  assert_failed list_failed
  [[ "$output" == *': refused'* ]]
  assert_no_secret_printed
  assert_nothing_left
}

assert_usage() {
  run "$REPO/tools/backup/restore.sh" "$@"
  [[ "$status" -eq 2 ]]
  [[ "$output" == Usage:* ]]
  assert_nothing_left
}

@test "given bad arguments, when the script runs, then it prints the usage and exits 2" {
  local valid=(--database lifemancloud --key "$ROOT/key.txt" --output "$RESTORED")

  assert_usage
  assert_usage --key "$ROOT/key.txt" --output "$RESTORED"
  assert_usage --database lifemancloud --output "$RESTORED"
  assert_usage --database lifemancloud --key "$ROOT/key.txt"
  assert_usage "${valid[@]}" --force yes
  assert_usage "${valid[@]}" --object
  assert_usage "${valid[@]}" --object ''
  assert_usage --database lifemancloud --key --output "$RESTORED"
  assert_usage "${valid[@]}" --database other
  assert_usage "${valid[@]}" --object "daily/test-tenant-$NEW.db.gz.age"
  assert_usage "${valid[@]}" --object "daily/../daily/lifemancloud-$NEW.db.gz.age"
  assert_usage "${valid[@]}" --object "other/lifemancloud-$NEW.db.gz.age"
}

@test "given a ~/.sqliterc that changes the output, when the script runs, then it restores" {
  put_backup "daily/lifemancloud-$NEW.db.gz.age" row
  export HOME="$ROOT/home"
  mkdir "$HOME"
  printf '.headers on\n.mode box\n' >"$HOME/.sqliterc"
  # SQLite 3.40 finds the file from the passwd entry, not from HOME, so load it here.
  # A later -init replaces this one.
  fake_command sqlite3 "exec $(command -v sqlite3) -init '$HOME/.sqliterc' \"\$@\""

  restore

  [[ "$status" -eq 0 ]]
  [[ "$output" == *'event=backup_restore status=success '* ]]
}
