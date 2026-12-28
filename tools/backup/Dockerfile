# Test image only. The server runs the scripts directly, see README.md.
FROM grafana/loki:3.0.0 AS loki

FROM debian:bookworm-slim AS test
RUN apt-get update \
  && apt-get install -y --no-install-recommends bats ca-certificates curl gzip jq sqlite3 unzip \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Copied first, so that a change to another file keeps the download layer.
COPY install.sh /app/tools/backup/
RUN /app/tools/backup/install.sh --tools-only
# The tests need age-keygen of the pinned release. The server does not get it.
RUN pin() { sed -n "s/^readonly $1=//p" /app/tools/backup/install.sh; } \
  && version="$(pin AGE_VERSION)" \
  && curl -fsSL --retry 3 -o /tmp/age.tar.gz \
    "https://github.com/FiloSottile/age/releases/download/v$version/age-v$version-linux-amd64.tar.gz" \
  && echo "$(pin AGE_SHA256)  /tmp/age.tar.gz" | sha256sum -c --status \
  && mkdir /opt/age \
  && tar -xzf /tmp/age.tar.gz -C /opt/age --strip-components=1 age/age-keygen \
  && rm /tmp/age.tar.gz
ENV PATH="$PATH:/opt/age"
# The alert queries are tested on a local Loki.
COPY --from=loki /usr/bin/loki /usr/local/bin/loki
COPY snapshot.sh upload.sh run-backup.sh restore.sh settings.sh verify-database.sh /app/tools/backup/
COPY systemd/ /app/tools/backup/systemd/
COPY alerts/ /app/tools/backup/alerts/
COPY tests/ /app/tools/backup/tests/
RUN bats /app/tools/backup/tests
