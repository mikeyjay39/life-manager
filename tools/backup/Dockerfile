FROM debian:bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends age gzip sqlite3 \
  && rm -rf /var/lib/apt/lists/*
# DATABASE_URL is relative (./data/...), so the data mount is /app/data.
WORKDIR /app
# /backups is not created on purpose: without a mount the run must fail,
# or the backup is lost with the container.
COPY snapshot.sh /usr/local/bin/snapshot.sh

FROM base AS test
RUN apt-get update \
  && apt-get install -y --no-install-recommends bats \
  && rm -rf /var/lib/apt/lists/*
COPY tests/ /app/tests/
RUN bats /app/tests

# Keep this stage last: it is the default build target.
FROM base AS runtime
ENTRYPOINT ["/usr/local/bin/snapshot.sh"]
