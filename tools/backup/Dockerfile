# Test image only. The server runs the scripts directly, see README.md.
FROM debian:bookworm-slim AS test
# The apt age package is only for age-keygen. The tests use the pinned age.
RUN apt-get update \
  && apt-get install -y --no-install-recommends age bats ca-certificates curl gzip sqlite3 unzip \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Copied first, so that a change to another file keeps the download layer.
COPY install.sh /app/tools/backup/
RUN /app/tools/backup/install.sh --tools-only
COPY snapshot.sh upload.sh run-backup.sh /app/tools/backup/
COPY systemd/ /app/tools/backup/systemd/
COPY tests/ /app/tools/backup/tests/
RUN bats /app/tools/backup/tests
