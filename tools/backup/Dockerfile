# Test image only. The server runs the scripts directly, see README.md.
FROM grafana/loki:3.0.0 AS loki

FROM debian:bookworm-slim AS test
# The apt age package is only for age-keygen. The tests use the pinned age.
RUN apt-get update \
  && apt-get install -y --no-install-recommends age bats ca-certificates curl gzip jq sqlite3 unzip \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Copied first, so that a change to another file keeps the download layer.
COPY install.sh /app/tools/backup/
RUN /app/tools/backup/install.sh --tools-only
# The alert queries are tested on a local Loki.
COPY --from=loki /usr/bin/loki /usr/local/bin/loki
COPY snapshot.sh upload.sh run-backup.sh restore.sh settings.sh verify-database.sh /app/tools/backup/
COPY systemd/ /app/tools/backup/systemd/
COPY alerts/ /app/tools/backup/alerts/
COPY tests/ /app/tools/backup/tests/
RUN bats /app/tools/backup/tests
