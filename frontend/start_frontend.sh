#!/usr/bin/env sh

set -euo pipefail

PROFILE="$1"
: "${PROFILE:?PROFILE not set}"

if [[ "$PROFILE" == "prod" || "$PROFILE" == "docker-dev" ]]; then
  # In production / docker-dev, the frontend is served from Docker (not host Expo).
  echo "running in ${PROFILE} mode, skipping Expo frontend..."
  exit 0
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
env_basename() {
  [[ "$1" == "docker-dev" ]] && echo "dev" || echo "$1"
}
ENV_PATH="$REPO_ROOT/.$(env_basename "$PROFILE").env"
if [[ -f "$ENV_PATH" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_PATH"
  set +a
fi

# Per-worktree port overrides (host Expo only)
if [[ "$PROFILE" == "dev" ]]; then
  # shellcheck source=../scripts/load-dev-ports.sh
  . "$REPO_ROOT/scripts/load-dev-ports.sh"
fi

: "${FRONTEND_PORT:=8080}"
: "${APP_PORT:=3000}"
: "${EXPO_PUBLIC_API_BASE_URL:=http://localhost:${APP_PORT}}"
port="$FRONTEND_PORT"

# A phone cannot use localhost: give it the LAN address for Metro and the API.
if [[ "${DEV_DEVICE:-0}" == "1" ]]; then
  lan_ip="${DEV_LAN_IP:-$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)}"
  if [[ -z "$lan_ip" ]]; then
    echo "Error: no LAN IP address found for --device. Set DEV_LAN_IP and try again." >&2
    exit 1
  fi
  lan_subnet="$(ip -4 route show proto kernel scope link src "$lan_ip" 2>/dev/null | awk 'NR==1 {print $1}' || true)"
  export REACT_NATIVE_PACKAGER_HOSTNAME="$lan_ip"
  EXPO_PUBLIC_API_BASE_URL="http://${lan_ip}:${APP_PORT}"
  echo "Expo Go: exp://${lan_ip}:${port}"
  echo "Development build: http://${lan_ip}:${port}"
  echo "Phone check: http://${lan_ip}:${port}/status"
  echo "Firewall (once, on the host): sudo ufw allow from ${lan_subnet:-<your LAN subnet>} to any port 3000:3001,8080:8081 proto tcp comment 'lifemancloud dev phone'"
fi
export EXPO_PUBLIC_API_BASE_URL
if [[ "$PROFILE" == "dev" ]]; then
  echo "Stopping any process listening on TCP port ${port}..."
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "${port}/tcp" 2>/dev/null || true
  elif command -v lsof >/dev/null 2>&1; then
    pids=$(lsof -ti ":${port}" -sTCP:LISTEN 2>/dev/null || true)
    if [ -n "${pids:-}" ]; then
      # shellcheck disable=SC2086
      kill $pids 2>/dev/null || true
    fi
  else
    echo "Warning: neither fuser nor lsof found; cannot free port ${port}"
  fi
fi

echo "Starting Expo frontend on http://localhost:${port}/ ..."

cd "$(dirname "$0")"

if [ ! -x "./node_modules/.bin/expo" ]; then
  echo "🚀 Expo not found locally. Installing..."
  npm install --save-dev expo
else
  echo "✅ Expo is already installed locally."
fi

npx expo start --web --port "${port}"

cd -
