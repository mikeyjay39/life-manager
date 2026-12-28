# Database backup snapshot

This tool writes one consistent, encrypted snapshot of each SQLite database (`life-manager` and `test-tenant`) to an output folder. It is safe to run while the backend writes to the databases.

Upload, schedule, alerts, and restore are not part of this tool yet.

## Key pair

Make the key pair off the server:

```bash
age-keygen -o backup-key.txt
```

Give only the public key (`age1...`) to the tool. Never put the private key on the server or in the repo. You cannot decrypt a snapshot without it.

## Run

```bash
docker build -t life-manager-backup tools/backup

docker run --rm \
  --tmpfs /tmp \
  -v "$PWD/backend/data:/app/data:ro" \
  -v /path/to/backups:/backups \
  -e BACKUP_AGE_PUBLIC_KEY='age1...' \
  -e DATABASE_URL=./data/lifemancloud-prod.db \
  -e TEST_TENANT_DATABASE_URL='file:./data/<test-tenant file>' \
  life-manager-backup
```

- `/backups` must be a mount. The image does not create this folder, so a run without the mount fails.
- `/tmp` must have space for one full unencrypted copy of the largest database. With `--tmpfs`, this space is in memory.
- The snapshot files belong to `root` and only `root` can read them.

## Variables

| Variable | Rule |
|----------|------|
| `BACKUP_AGE_PUBLIC_KEY` | Necessary. An age public key. |
| `DATABASE_URL` | Path or `file:` URI of the `life-manager` database. No default. |
| `TEST_TENANT_DATABASE_URL` | Path or `file:` URI of the `test-tenant` database. No default. |
| `BACKUP_OUTPUT_DIR` | Output folder. Default: `/backups`. |

A relative path starts at `/app`.

## File names

`<name>-<YYYYMMDDTHHMMSSZ>.db.gz.age`, with the UTC time. The tool does not overwrite a file. A file that ends in `.partial` is not complete. It can stay only if the process is killed.

To read a snapshot, on a computer that has the private key:

```bash
age -d -i backup-key.txt life-manager-<time>.db.gz.age | gunzip > restored.db
```

## Log format

Each database gives one [logfmt](https://brandur.org/logfmt) line on stdout. No line contains a key, a URL, or a database path.

```text
event=backup_snapshot status=success database=life-manager file=life-manager-20261227T120000Z.db.gz.age bytes=1234 duration_ms=56
event=backup_snapshot status=failure database=test-tenant reason=database_file_missing duration_ms=2
event=backup_snapshot status=failure reason=public_key_missing
```

The exit status is 0 when both databases succeed. If not, it is 1. A failure of one database does not stop the other one.

| Reason | Cause |
|--------|-------|
| `public_key_missing` | `BACKUP_AGE_PUBLIC_KEY` is not set. |
| `public_key_invalid` | `age` does not accept the key. |
| `temp_dir_failed` | The tool cannot make a temp folder. |
| `database_url_missing` | The URL variable of this database is not set. |
| `database_file_missing` | The database file does not exist. |
| `database_locked` | The database stayed locked for 30 seconds. |
| `copy_timeout` | The copy did not finish in 5 minutes, for example because of continuous writes. |
| `copy_failed` | `sqlite3` cannot copy the database. |
| `integrity_check_failed` | The copy does not pass `PRAGMA integrity_check`. |
| `no_tables` | The database has no tables. |
| `output_exists` | A snapshot with the same name exists. |
| `output_write_failed` | The tool cannot write to the output folder. |

## Test

```bash
docker build --target test tools/backup
```

The tests take about 40 seconds, because one test waits for the lock timeout.
