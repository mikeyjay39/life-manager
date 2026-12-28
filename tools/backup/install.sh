#!/usr/bin/env bash
# Usage: install.sh [--tools-only]
#
# Installs the pinned age and rclone binaries and the backup systemd units.
# It is safe to run again. It never starts a backup.
#
#   install.sh
#     |-- check the host ---------------------- [bad] message, exit 1
#     |-- for age, then rclone:
#     |     |-- pinned version installed ------ skip
#     |     `-- download, check SHA-256 ------- [bad] message, exit 1
#     |         then install
#     |-- --tools-only ------------------------ exit 0
#     `-- write units, reload, enable and restart the timer
set -euo pipefail

# Post-quantum keys (age1pq1...) need age 1.3.0 or later.
readonly AGE_VERSION=1.3.1
readonly AGE_SHA256=bdc69c09cbdd6cf8b1f333d372a1f58247b3a33146406333e30c0f26e8f51377
readonly RCLONE_VERSION=1.71.0
readonly RCLONE_SHA256=3ddbcfd535ef2e6eb00cd006831766537f1fef1c8baeed1ee4632e7bcc699e93

readonly INSTALL_DIR=/usr/local/bin
readonly UNIT_DIR=/etc/systemd/system
readonly UNIT_NAME=lifemancloud-backup
# Restart= for a oneshot service needs this version.
readonly MIN_SYSTEMD_VERSION=244

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
readonly REPO_DIR

download_dir=''

die() {
  echo "error: $*" >&2
  exit 1
}

require_commands() {
  local command
  for command in "$@"; do
    command -v "$command" >/dev/null 2>&1 || die "$command is not installed"
  done
}

check_tool_prerequisites() {
  [[ "$(uname -m)" == x86_64 ]] || die 'only x86_64 hosts are supported'
  require_commands curl tar unzip sha256sum
}

check_service_prerequisites() {
  local version
  ((EUID == 0)) || die 'run this script as root'
  require_commands sqlite3 gzip md5sum timeout systemctl
  version="$(systemctl --version | awk 'NR == 1 { print $2 }')"
  ((version >= MIN_SYSTEMD_VERSION)) || die "systemd $MIN_SYSTEMD_VERSION or later is necessary"
}

# Downloads to $download_dir/archive and stops the install on a wrong checksum.
download_verified() {
  local url="$1" sha256="$2"
  curl -fsSL --retry 3 -o "$download_dir/archive" "$url" || die "download failed: $url"
  echo "$sha256  $download_dir/archive" | sha256sum -c --status ||
    die "wrong checksum: $url"
}

install_binary() {
  install -m 0755 "$1" "$INSTALL_DIR/${1##*/}"
}

install_age() {
  if [[ "$("$INSTALL_DIR/age" --version 2>/dev/null)" == "v$AGE_VERSION" ]]; then
    return
  fi
  download_verified \
    "https://github.com/FiloSottile/age/releases/download/v$AGE_VERSION/age-v$AGE_VERSION-linux-amd64.tar.gz" \
    "$AGE_SHA256"
  tar -xzf "$download_dir/archive" -C "$download_dir" age/age
  install_binary "$download_dir/age/age"
}

install_rclone() {
  local folder="rclone-v$RCLONE_VERSION-linux-amd64"
  if [[ "$("$INSTALL_DIR/rclone" version 2>/dev/null | head -n 1)" == "rclone v$RCLONE_VERSION" ]]; then
    return
  fi
  download_verified \
    "https://downloads.rclone.org/v$RCLONE_VERSION/$folder.zip" \
    "$RCLONE_SHA256"
  unzip -q "$download_dir/archive" "$folder/rclone" -d "$download_dir"
  install_binary "$download_dir/$folder/rclone"
}

install_units() {
  local unit
  for unit in "$UNIT_NAME.service" "$UNIT_NAME.timer"; do
    sed "s|@REPO_DIR@|$REPO_DIR|g" "$SCRIPT_DIR/systemd/$unit" >"$UNIT_DIR/$unit"
    chmod 0644 "$UNIT_DIR/$unit"
  done
  systemctl daemon-reload
  systemctl enable "$UNIT_NAME.timer"
  # restart, not start: it applies a changed schedule.
  systemctl restart "$UNIT_NAME.timer"
}

main() {
  local tools_only=false
  case "${1:-}" in
    '') ;;
    --tools-only) tools_only=true ;;
    *) die 'usage: install.sh [--tools-only]' ;;
  esac

  check_tool_prerequisites
  if [[ "$tools_only" == false ]]; then
    check_service_prerequisites
  fi

  download_dir="$(mktemp -d)"
  trap 'rm -rf -- "$download_dir"' EXIT
  install_age
  install_rclone

  if [[ "$tools_only" == false ]]; then
    install_units
  fi
}

main "$@"
