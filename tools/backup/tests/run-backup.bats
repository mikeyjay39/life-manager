#!/usr/bin/env bats

SOURCE_DIR=/app/tools/backup
ACCOUNT_ID=account-id-value
ACCESS_KEY_ID=access-key-id-value
SECRET_ACCESS_KEY=secret-access-key-value

setup() {
  ROOT="$BATS_TEST_TMPDIR"
  REPO="$ROOT/repo"
  REMOTE="$ROOT/remote"
  mkdir -p "$REPO/tools/backup" "$REPO/backend/data" "$ROOT/run" "$ROOT/bin" "$REMOTE"
  cp "$SOURCE_DIR"/*.sh "$REPO/tools/backup/"

  age-keygen -o "$ROOT/key.txt" 2>/dev/null
  PUBLIC_KEY="$(age-keygen -y "$ROOT/key.txt")"

  make_database "$REPO/backend/data/app.db"
  make_database "$REPO/backend/data/tenant.db"
  write_settings

  export RUNTIME_DIRECTORY="$ROOT/run"
  export BACKUP_REMOTE="$REMOTE"
  export RCLONE_RETRIES_SLEEP=0s
  MONTH="$(date -u +%Y%m)"
}

make_database() {
  sqlite3 "$1" 'CREATE TABLE notes(body TEXT); INSERT INTO notes VALUES (1),(2),(3);'
}

write_settings() {
  cat >"$REPO/.prod.env" <<SETTINGS
DATABASE_URL=./data/app.db
TEST_TENANT_DATABASE_URL=file:./data/tenant.db
BACKUP_AGE_PUBLIC_KEY=$PUBLIC_KEY
BACKUP_R2_ACCOUNT_ID=$ACCOUNT_ID
BACKUP_R2_ACCESS_KEY_ID=$ACCESS_KEY_ID
BACKUP_R2_SECRET_ACCESS_KEY=$SECRET_ACCESS_KEY
BACKUP_R2_BUCKET=bucket-value
SETTINGS
}

run_backup() {
  run "$REPO/tools/backup/run-backup.sh"
}

fake_command() {
  printf '#!/bin/bash\n%s\n' "$2" >"$ROOT/bin/$1"
  chmod +x "$ROOT/bin/$1"
  PATH="$ROOT/bin:$PATH"
}

object_count() {
  find "$REMOTE/$1" -type f -name "$2-*.db.gz.age" 2>/dev/null | wc -l
}

assert_object_count() {
  [[ "$(object_count "$1" lifemancloud)" -eq "$2" ]]
  [[ "$(object_count "$1" test-tenant)" -eq "$2" ]]
}

assert_runtime_folder_empty() {
  [[ -z "$(ls -A "$ROOT/run")" ]]
}

assert_upload_logged() {
  [[ "$output" == *"event=backup_upload status=$1 database=$2 folder=$3 "* ]]
}

assert_no_secret_logged() {
  local value
  for value in "$ACCOUNT_ID" "$ACCESS_KEY_ID" "$SECRET_ACCESS_KEY" "$PUBLIC_KEY" data/; do
    [[ "$output" != *"$value"* ]]
  done
}

@test "given a configured server, when the backup runs, then daily and monthly get each database" {
  run_backup

  [[ "$status" -eq 0 ]]
  assert_object_count daily 1
  assert_object_count monthly 1
  assert_upload_logged success lifemancloud daily
  assert_upload_logged success test-tenant daily
  assert_upload_logged success lifemancloud monthly
  assert_upload_logged success test-tenant monthly
  assert_runtime_folder_empty
  assert_no_secret_logged
}

@test "given a monthly copy for this month, when the backup runs, then no second copy is made" {
  mkdir "$REMOTE/monthly"
  : >"$REMOTE/monthly/lifemancloud-${MONTH}01T000000Z.db.gz.age"
  : >"$REMOTE/monthly/test-tenant-${MONTH}01T000000Z.db.gz.age"

  run_backup

  [[ "$status" -eq 0 ]]
  assert_object_count daily 1
  assert_object_count monthly 1
  [[ "$output" != *folder=monthly* ]]
}

@test "given only an older monthly copy, when the backup runs, then a new copy is made" {
  mkdir "$REMOTE/monthly"
  : >"$REMOTE/monthly/lifemancloud-20000101T000000Z.db.gz.age"
  : >"$REMOTE/monthly/test-tenant-20000101T000000Z.db.gz.age"

  run_backup

  [[ "$status" -eq 0 ]]
  assert_object_count monthly 2
}

@test "given an upload failure, when the backup runs, then each database fails and it exits 1" {
  : >"$ROOT/file"
  export BACKUP_REMOTE="$ROOT/file/remote"

  run_backup

  [[ "$status" -eq 1 ]]
  assert_upload_logged failure lifemancloud daily
  assert_upload_logged failure test-tenant daily
  [[ "$output" == *reason=upload_failed* ]]
  [[ "$output" != *"event=backup_upload status=success"* ]]
  assert_runtime_folder_empty
  assert_no_secret_logged
}

@test "given a monthly copy failure, when the backup runs, then it exits 2" {
  : >"$REMOTE/monthly"

  run_backup

  [[ "$status" -eq 2 ]]
  assert_object_count daily 1
  assert_upload_logged success lifemancloud daily
  assert_upload_logged failure lifemancloud monthly
  assert_upload_logged failure test-tenant monthly
  assert_runtime_folder_empty
}

@test "given one failed snapshot, when the backup runs, then the other is uploaded and it exits 1" {
  rm "$REPO/backend/data/app.db"

  run_backup

  [[ "$status" -eq 1 ]]
  [[ "$(object_count daily lifemancloud)" -eq 0 ]]
  [[ "$(object_count daily test-tenant)" -eq 1 ]]
  assert_runtime_folder_empty
  assert_no_secret_logged
}

@test "given a snapshot failure and a monthly failure, when the backup runs, then it exits 1" {
  rm "$REPO/backend/data/app.db"
  : >"$REMOTE/monthly"

  run_backup

  [[ "$status" -eq 1 ]]
  assert_upload_logged failure test-tenant monthly
}

@test "given a wrong remote hash, when the backup runs, then it logs verify_failed and no success" {
  fake_command rclone '
if [[ "$1 $2" == "lsf --format" ]]; then
  echo "1 00000000000000000000000000000000"
  exit 0
fi
exec /usr/local/bin/rclone "$@"'

  run_backup

  [[ "$status" -eq 1 ]]
  assert_upload_logged failure lifemancloud daily
  [[ "$output" == *reason=verify_failed* ]]
  [[ "$output" != *"event=backup_upload status=success"* ]]
  assert_runtime_folder_empty
}

@test "given a missing setting, when the backup runs, then it names it and does nothing" {
  local name
  for name in DATABASE_URL TEST_TENANT_DATABASE_URL BACKUP_AGE_PUBLIC_KEY BACKUP_R2_ACCOUNT_ID \
    BACKUP_R2_ACCESS_KEY_ID BACKUP_R2_SECRET_ACCESS_KEY BACKUP_R2_BUCKET; do
    write_settings
    sed -i "/^$name=/d" "$REPO/.prod.env"

    run_backup

    [[ "$status" -eq 1 ]]
    [[ "$output" == "event=backup_run status=failure reason=setting_missing variable=$name" ]]
    [[ -z "$(ls -A "$REMOTE")" ]]
    assert_runtime_folder_empty
  done
}

@test "given no settings file, when the backup runs, then it names each setting" {
  rm "$REPO/.prod.env"

  run_backup

  [[ "$status" -eq 1 ]]
  [[ "${#lines[@]}" -eq 7 ]]
}

@test "given no runtime folder, when the backup runs, then it names the variable" {
  unset RUNTIME_DIRECTORY

  run_backup

  [[ "$status" -eq 1 ]]
  [[ "$output" == *'reason=setting_missing variable=RUNTIME_DIRECTORY'* ]]
}

@test "given R2 settings, when the snapshot runs, then it does not get them" {
  printf '#!/bin/bash\nenv >"%s"\n' "$ROOT/snapshot.env" >"$REPO/tools/backup/snapshot.sh"

  run_backup

  grep -q "^BACKUP_AGE_PUBLIC_KEY=$PUBLIC_KEY\$" "$ROOT/snapshot.env"
  ! grep -qE "RCLONE_CONFIG|BACKUP_R2|$ACCOUNT_ID|$ACCESS_KEY_ID|$SECRET_ACCESS_KEY" "$ROOT/snapshot.env"
}
