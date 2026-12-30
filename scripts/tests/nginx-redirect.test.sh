#!/usr/bin/env bash
# Test the prod gateway config with a real nginx: each old hostname redirects to the new one,
# and still answers ACME challenges. Also check that the committed template is up to date.
# Files go in with "docker cp", so no volume mount or network is necessary.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TEMPLATE="nginx/generated/tenant-servers.conf.template"
IMAGE="$(awk '$1 == "FROM" { print $2; exit }' "${REPO_ROOT}/nginx/gateway.Dockerfile")"
work="$(mktemp -d)"
container=""

cleanup() {
  [[ -z "${container}" ]] || docker rm -f "${container}" >/dev/null
  rm -r "${work}"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

check_template_is_current() {
  mkdir -p "${work}/repo/scripts" "${work}/repo/nginx" "${work}/repo/frontend"
  cp "${REPO_ROOT}/scripts/generate-nginx-tenant-servers.sh" "${work}/repo/scripts/"
  cp "${REPO_ROOT}/nginx/tenants.prod.json" "${work}/repo/nginx/"
  cp -r "${REPO_ROOT}/frontend/tenants" "${work}/repo/frontend/"
  "${work}/repo/scripts/generate-nginx-tenant-servers.sh" >/dev/null
  cmp "${work}/repo/${TEMPLATE}" "${REPO_ROOT}/${TEMPLATE}" ||
    fail "${TEMPLATE} is out of date. Run scripts/generate-nginx-tenant-servers.sh."
}

# Print "<old hostname> <new hostname>" on each line.
redirect_pairs() {
  python3 -c '
import json, sys
for tenant in json.load(open(sys.argv[1])):
    for old in tenant.get("redirectHostnames", []):
        print(old, tenant["hostname"])
' "${REPO_ROOT}/nginx/tenants.prod.json"
}

make_certificates() {
  local hostname
  while read -r hostname; do
    mkdir -p "${work}/letsencrypt/live/${hostname}"
    openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=${hostname}" \
      -keyout "${work}/letsencrypt/live/${hostname}/privkey.pem" \
      -out "${work}/letsencrypt/live/${hostname}/fullchain.pem" 2>/dev/null
  done < <(grep -oE '/etc/letsencrypt/live/[^/]+' "${REPO_ROOT}/${TEMPLATE}" | cut -d/ -f5 | sort -u)
}

start_gateway() {
  mkdir -p "${work}/templates" "${work}/www/certbot/.well-known/acme-challenge"
  cp "${REPO_ROOT}/${TEMPLATE}" "${work}/templates/default.conf.template"
  echo challenge-body >"${work}/www/certbot/.well-known/acme-challenge/token"
  # nginx workers are not root, and mktemp makes folders that only the owner can read.
  chmod -R a+rX "${work}/www"
  container="$(docker create --network none \
    --add-host lifemancloud:127.0.0.1 --add-host frontend:127.0.0.1 \
    -e APP_PORT=3000 -e 'NGINX_ENVSUBST_FILTER=^APP_PORT$' "${IMAGE}")"
  docker cp "${REPO_ROOT}/nginx/snippets" "${container}:/etc/nginx/snippets"
  docker cp "${work}/templates" "${container}:/etc/nginx/templates"
  docker cp "${work}/letsencrypt" "${container}:/etc/letsencrypt"
  docker cp "${work}/www" "${container}:/var/www"
  docker start "${container}" >/dev/null

  local attempt
  for attempt in {1..20}; do
    docker exec "${container}" sh -c 'test -s /var/run/nginx.pid' 2>/dev/null && return 0
    sleep 0.5
  done
  docker logs "${container}" >&2
  fail "nginx did not start"
}

# Print the response headers and body for a URL, with the hostname on the gateway itself.
request() {
  local url="$1" hostname
  hostname="${url#*://}"
  hostname="${hostname%%/*}"
  docker exec "${container}" curl -sSik --max-time 5 \
    --resolve "${hostname}:80:127.0.0.1" --resolve "${hostname}:443:127.0.0.1" "${url}" |
    tr -d '\r'
}

expect_line() {
  local response="$1" line="$2" url="$3"
  grep -qixF -- "${line}" <<<"${response}" || fail "${url}: no line '${line}' in:"$'\n'"${response}"
}

check_redirects() {
  local old new scheme url response
  local path="/reset-password?token=abc"
  local clear_header='Clear-Site-Data: "storage"'

  while read -r old new; do
    for scheme in http https; do
      url="${scheme}://${old}${path}"
      response="$(request "${url}")"
      expect_line "${response}" "HTTP/1.1 301 Moved Permanently" "${url}"
      expect_line "${response}" "Location: https://${new}${path}" "${url}"

      url="${scheme}://${old}/.well-known/acme-challenge/token"
      response="$(request "${url}")"
      expect_line "${response}" "HTTP/1.1 200 OK" "${url}"
      expect_line "${response}" "challenge-body" "${url}"
    done

    expect_line "$(request "https://${old}/")" "${clear_header}" "https://${old}/"
    # The new hostname must keep what the browser stored.
    ! grep -qi '^Clear-Site-Data' <<<"$(request "http://${new}/")" ||
      fail "http://${new}/ clears browser storage"
    echo "ok: ${old} redirects to ${new}"
  done < <(redirect_pairs)
}

[[ -n "$(redirect_pairs)" ]] || fail "no redirectHostnames to test"
check_template_is_current
make_certificates
start_gateway
check_redirects
! grep -c Clear-Site-Data "${REPO_ROOT}/${TEMPLATE}" | grep -qvx "$(redirect_pairs | wc -l)" ||
  fail "only the HTTPS redirect servers may send Clear-Site-Data"
echo "PASS"
