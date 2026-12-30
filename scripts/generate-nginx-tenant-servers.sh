#!/usr/bin/env bash
# Generate committed nginx prod vhost config from nginx/tenants.prod.json.
# Run locally before committing tenant changes. Do not edit the output by hand.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TENANTS_FILE="${REPO_ROOT}/nginx/tenants.prod.json"
OUTPUT_FILE="${REPO_ROOT}/nginx/generated/tenant-servers.conf.template"

if command -v jq >/dev/null 2>&1; then
  read_tenants() {
    jq -c '.[]' "${TENANTS_FILE}"
  }
  tenant_count() {
    jq 'length' "${TENANTS_FILE}"
  }
  default_count() {
    jq '[.[] | select(.default == true)] | length' "${TENANTS_FILE}"
  }
  duplicate_hostnames() {
    jq -r '[.[] | .hostname, (.redirectHostnames // [])[]] | group_by(.) | map(select(length > 1) | .[0]) | .[]' "${TENANTS_FILE}"
  }
elif command -v python3 >/dev/null 2>&1; then
  read_tenants() {
    python3 -c '
import json, sys
for tenant in json.load(open(sys.argv[1])):
    print(json.dumps(tenant, separators=(",", ":")))
' "${TENANTS_FILE}"
  }
  tenant_count() {
    python3 -c 'import json, sys; print(len(json.load(open(sys.argv[1]))))' "${TENANTS_FILE}"
  }
  default_count() {
    python3 -c '
import json, sys
tenants = json.load(open(sys.argv[1]))
print(sum(1 for t in tenants if t.get("default") is True))
' "${TENANTS_FILE}"
  }
  duplicate_hostnames() {
    python3 -c '
import json, sys
from collections import Counter
hosts = [h for t in json.load(open(sys.argv[1])) for h in [t["hostname"], *t.get("redirectHostnames", [])]]
for host, count in Counter(hosts).items():
    if count > 1:
        print(host)
' "${TENANTS_FILE}"
  }
else
  echo "error: jq or python3 is required" >&2
  exit 1
fi

if [[ ! -f "${TENANTS_FILE}" ]]; then
  echo "error: missing ${TENANTS_FILE}" >&2
  exit 1
fi

mkdir -p "$(dirname "${OUTPUT_FILE}")"

tenant_count="$(tenant_count)"
if [[ "${tenant_count}" -lt 1 ]]; then
  echo "error: ${TENANTS_FILE} must contain at least one tenant" >&2
  exit 1
fi

default_count="$(default_count)"
if [[ "${default_count}" -ne 1 ]]; then
  echo "error: exactly one tenant must have \"default\": true (found ${default_count})" >&2
  exit 1
fi

tenant_field() {
  python3 -c 'import json,sys; print(json.loads(sys.argv[1])[sys.argv[2]])' "$1" "$2"
}

# Old hostnames that redirect to the tenant hostname, one on each line.
tenant_redirect_hostnames() {
  python3 -c '
import json, sys
for hostname in json.loads(sys.argv[1]).get("redirectHostnames", []):
    print(hostname)
' "$1"
}

# The folder name of a tenant can differ from its id, so find meta.ts by the id in it.
tenant_meta_file() {
  local id="$1"
  local matches
  matches="$(grep -lE "id: ['\"]${id}['\"]" "${REPO_ROOT}"/frontend/tenants/*/meta.ts || true)"
  if [[ -z "${matches}" || "${matches}" == *$'\n'* ]]; then
    echo "error: expected exactly one frontend/tenants/*/meta.ts with id '${id}', found: ${matches:-none}" >&2
    return 1
  fi
  printf '%s\n' "${matches}"
}

# Validate JSON shape and cross-check frontend hostnames.
while IFS= read -r tenant; do
  id="$(tenant_field "${tenant}" id)"
  hostname="$(tenant_field "${tenant}" hostname)"
  mount_path="$(tenant_field "${tenant}" mountPath)"
  expected_mount="/${id}"

  if [[ -z "${id}" || "${id}" == "null" ]]; then
    echo "error: tenant missing id" >&2
    exit 1
  fi
  if [[ -z "${hostname}" || "${hostname}" == "null" ]]; then
    echo "error: tenant ${id} missing hostname" >&2
    exit 1
  fi
  if [[ "${mount_path}" != "${expected_mount}" ]]; then
    echo "error: tenant ${id} mountPath must be ${expected_mount} (got ${mount_path})" >&2
    exit 1
  fi

  meta_file="$(tenant_meta_file "${id}")"
  if ! grep -q "'${hostname}'" "${meta_file}" && ! grep -q "\"${hostname}\"" "${meta_file}"; then
    echo "error: ${meta_file} must list hostname '${hostname}' in hostnames" >&2
    exit 1
  fi
done < <(read_tenants)

# Duplicate hostname check.
dupes="$(duplicate_hostnames)"
if [[ -n "${dupes}" ]]; then
  echo "error: duplicate hostnames in ${TENANTS_FILE}: ${dupes}" >&2
  exit 1
fi

# Opening lines of a port 80 server block. The caller adds "location /" and "}".
emit_http_server_head() {
  local hostname="$1"
  cat <<BLOCK
server {
    listen 80;
    server_name ${hostname};

    # HTTP-01: serve challenges on plain HTTP; do not redirect this path to HTTPS.
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type text/plain;
    }

    include /etc/nginx/snippets/drop-junk-locations.conf;

BLOCK
}

# Opening lines of a port 443 server block. The caller adds locations and "}".
emit_https_server_head() {
  local hostname="$1"
  cat <<BLOCK
server {
    listen 443 ssl;
    server_name ${hostname};

    ssl_certificate /etc/letsencrypt/live/${hostname}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${hostname}/privkey.pem;

    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;
    ssl_ciphers HIGH:!aNULL:!MD5;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type text/plain;
    }

    include /etc/nginx/snippets/drop-junk-locations.conf;

BLOCK
}

emit_tenant_servers() {
  local hostname="$1"
  local mount_path="$2"

  emit_http_server_head "${hostname}"
  cat <<BLOCK
    location / {
        return 301 https://\$host\$request_uri;
    }
}

BLOCK
  emit_https_server_head "${hostname}"
  cat <<BLOCK
    location ${mount_path}/api {
        limit_req zone=api burst=20 nodelay;
        # Document extract uploads (POST .../documents/extract). This is a transport
        # ceiling only; the real file limit is max_file_bytes in the database.
        client_max_body_size 25m;
        proxy_pass http://lifemancloud:\${APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }

    location /api {
        limit_req zone=api burst=20 nodelay;
        proxy_pass http://lifemancloud:\${APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }

    location / {
        proxy_pass http://frontend:80;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}

BLOCK
}

# Closes a server head: send every other path to the new hostname.
# Extra arguments are more lines for the location.
emit_redirect_location() {
  local hostname="$1"
  shift
  echo "    location / {"
  local line
  for line in "$@"; do
    echo "        ${line}"
  done
  cat <<BLOCK
        return 301 https://${hostname}\$request_uri;
    }
}

BLOCK
}

# An old hostname only answers ACME (its certificate stays valid) and redirects.
# Port 80 goes directly to the new hostname, so there is only one hop.
emit_redirect_servers() {
  local old_hostname="$1"
  local hostname="$2"

  emit_http_server_head "${old_hostname}"
  emit_redirect_location "${hostname}"
  emit_https_server_head "${old_hostname}"
  # The old origin only redirects, so its scripts cannot remove the tokens that the
  # browser still holds for it. Browsers obey this header on HTTPS only.
  emit_redirect_location "${hostname}" "add_header Clear-Site-Data '\"storage\"' always;"
}

{
  cat <<'HEADER'
# Generated by scripts/generate-nginx-tenant-servers.sh — do not edit by hand.
# Source: nginx/tenants.prod.json
# Regenerate after adding or changing prod tenants, then commit this file.

# API rate limit zone (http context via conf.d include). See nginx/README.md.
limit_req_zone $binary_remote_addr zone=api:10m rate=10r/s;
limit_req_status 429;

# Client IP + Host in access logs (shipped to Loki via Alloy).
log_format main_ext '$remote_addr - $remote_user [$time_local] '
                    'host=$host http_host=$http_host '
                    '"$request" $status $body_bytes_sent '
                    '"$http_referer" "$http_user_agent"';
access_log /var/log/nginx/access.log main_ext;

HEADER

  default_hostname=""

  while IFS= read -r tenant; do
    id="$(tenant_field "${tenant}" id)"
    hostname="$(tenant_field "${tenant}" hostname)"
    mount_path="$(tenant_field "${tenant}" mountPath)"
    is_default="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("default", False))' "${tenant}")"
    if [[ "${is_default}" == "True" ]]; then
      default_hostname="${hostname}"
    fi

    # Named tenants only — unknown Host / bare IP hits the catch-all below (return 444).
    emit_tenant_servers "${hostname}" "${mount_path}"
    while IFS= read -r old_hostname; do
      [[ -z "${old_hostname}" ]] && continue
      emit_redirect_servers "${old_hostname}" "${hostname}"
    done <<<"$(tenant_redirect_hostnames "${tenant}")"
  done < <(read_tenants)

  if [[ -z "${default_hostname}" ]]; then
    echo "error: no tenant with \"default\": true (needed for catch-all TLS cert)" >&2
    exit 1
  fi

  # Reject unknown Host / IP-only hits. ACME stays on named tenant :80 blocks above.
  cat <<CATCHALL
# Catch-all: drop requests that do not match a tenant hostname (IP scans, spoofed Host).
server {
    listen 80 default_server;
    server_name _;
    return 444;
}

server {
    listen 443 ssl default_server;
    server_name _;

    ssl_certificate /etc/letsencrypt/live/${default_hostname}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${default_hostname}/privkey.pem;

    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;
    ssl_ciphers HIGH:!aNULL:!MD5;

    return 444;
}

CATCHALL
} >"${OUTPUT_FILE}"

echo "Wrote ${OUTPUT_FILE} (${tenant_count} tenant(s))"
