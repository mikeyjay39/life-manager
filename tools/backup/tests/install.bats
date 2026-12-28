#!/usr/bin/env bats

INSTALL=/app/tools/backup/install.sh
UNIT_DIR=/etc/systemd/system

setup() {
  ROOT="$BATS_TEST_TMPDIR"
  mkdir -p "$ROOT/bin" "$UNIT_DIR"
  rm -f "$UNIT_DIR"/lifemancloud-backup.*
  fake_command systemctl "
if [[ \"\$1\" == --version ]]; then
  echo \"systemd \${FAKE_SYSTEMD_VERSION:-252}\"
else
  echo \"\$*\" >>'$ROOT/systemctl.log'
fi"
}

fake_command() {
  printf '#!/bin/bash\n%s\n' "$2" >"$ROOT/bin/$1"
  chmod +x "$ROOT/bin/$1"
  PATH="$ROOT/bin:$PATH"
}

assert_installed() {
  grep -qx 'ExecStart=/app/tools/backup/run-backup.sh' "$UNIT_DIR/lifemancloud-backup.service"
  grep -qx 'ReadOnlyPaths=/app/backend/data' "$UNIT_DIR/lifemancloud-backup.service"
  grep -qx 'OnCalendar=\*-\*-\* 09:00:00 UTC' "$UNIT_DIR/lifemancloud-backup.timer"
  grep -qx 'Persistent=true' "$UNIT_DIR/lifemancloud-backup.timer"
  ! grep -r '@REPO_DIR@' "$UNIT_DIR"
}

@test "given the test image, when it is built, then the pinned tools are installed" {
  [[ "$(command -v age)" == /usr/local/bin/age ]]
  [[ "$(command -v rclone)" == /usr/local/bin/rclone ]]
  [[ "$(age --version)" == v1.3.1 ]]
  [[ "$(rclone version | head -n 1)" == 'rclone v1.71.0' ]]
  [[ ! -e /usr/local/bin/age-keygen ]]
}

@test "given installed tools, when install runs twice, then it downloads nothing and enables the timer" {
  fake_command curl 'exit 1'

  run "$INSTALL"
  [[ "$status" -eq 0 ]]
  assert_installed

  run "$INSTALL"
  [[ "$status" -eq 0 ]]
  assert_installed
  grep -qx 'enable lifemancloud-backup.timer' "$ROOT/systemctl.log"
  grep -qx 'restart lifemancloud-backup.timer' "$ROOT/systemctl.log"
  ! grep -q 'start lifemancloud-backup.service\|^start ' "$ROOT/systemctl.log"
}

@test "given a wrong checksum, when install runs, then it stops and does not install the binary" {
  sed 's/^readonly AGE_VERSION=.*/readonly AGE_VERSION=9.9.9/' "$INSTALL" >"$ROOT/install.sh"
  fake_command curl 'while (($#)); do [[ "$1" == -o ]] && echo wrong >"$2"; shift; done'
  local before
  before="$(sha256sum /usr/local/bin/age)"

  run bash "$ROOT/install.sh" --tools-only

  [[ "$status" -ne 0 ]]
  [[ "$output" == *'checksum'* ]]
  [[ "$(sha256sum /usr/local/bin/age)" == "$before" ]]
}

@test "given systemd 243, when install runs, then it fails before any change" {
  export FAKE_SYSTEMD_VERSION=243

  run "$INSTALL"

  [[ "$status" -ne 0 ]]
  [[ "$output" == *'systemd 244'* ]]
  [[ ! -e "$UNIT_DIR/lifemancloud-backup.timer" ]]
  [[ ! -e "$ROOT/systemctl.log" ]]
}
