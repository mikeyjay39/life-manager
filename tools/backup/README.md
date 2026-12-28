# Off-site database backup

Each day, the production server makes one consistent, encrypted snapshot of each SQLite database (`lifemancloud` and `test-tenant`). It uploads the files to a Cloudflare R2 bucket. It is safe to run while the backend writes to the databases.

Grafana Cloud sends an email when a backup fails or is missing. See [alerts/README.md](alerts/README.md). Restore is not part of this tool yet.

```text
lifemancloud-backup.timer   daily 09:00 UTC, Persistent=true
  -> lifemancloud-backup.service
       -> run-backup.sh     reads .prod.env
            -> snapshot.sh  sqlite3 .backup, gzip, age -> /run/lifemancloud-backup
            -> upload.sh    rclone -> R2 daily/ and monthly/
```

| Folder | Content | Lock | Lifecycle delete |
|--------|---------|------|------------------|
| `daily/` | One file for each database and run | 30 days | after 30 days |
| `monthly/` | The first good copy of each database in each month | 365 days | after 365 days |

## Owner steps before the first deploy

The deploy installs the tool. Do these steps first. If not, the deploy job or the backup fails.

### 1. Check the server

Run these commands in the repo folder on the server:

```bash
uname -m                        # x86_64
systemctl --version | head -n 1 # 244 or later
command -v sqlite3 gzip md5sum timeout curl tar unzip sha256sum
df -h /run
du -h backend/data/*.db
```

- Each name in the `command -v` line must give a path. Install a tool that is missing.
- `/run` must have space for one unencrypted copy of the largest database plus the encrypted files.

### 2. Make the bucket and the token

1. In Cloudflare R2, make a private bucket for the backups.
2. Add the lock rules: prefix `daily/` for 30 days, and prefix `monthly/` for 365 days.
3. Add the lifecycle delete rules: prefix `daily/` after 30 days, and prefix `monthly/` after 365 days.
4. Make an R2 API token with **Object Read & Write** for this bucket only.

A lock rule has priority over a lifecycle rule. Thus a lifecycle rule cannot delete a locked object.

The token cannot change the lock rules. Do not give it a permission that can.

### 3. Make the key pair

Make the key pair off the server:

```bash
age-keygen -o backup-key.txt
```

Give only the public key (`age1...`) to the server. Never put the private key on the server or in the repo. You cannot decrypt a backup without it.

### 4. Add the settings to `.prod.env`

Write the values without quotes. The script reads the lines as text.

| Setting | Value |
|---------|-------|
| `DATABASE_URL` | Path or `file:` URI of the `lifemancloud` database. A relative path starts at `backend/`. |
| `TEST_TENANT_DATABASE_URL` | Path or `file:` URI of the `test-tenant` database. |
| `BACKUP_AGE_PUBLIC_KEY` | The age public key. |
| `BACKUP_R2_ACCOUNT_ID` | The Cloudflare account ID. |
| `BACKUP_R2_ACCESS_KEY_ID` | The access key ID of the token. |
| `BACKUP_R2_SECRET_ACCESS_KEY` | The secret access key of the token. |
| `BACKUP_R2_BUCKET` | The bucket name. |

The database files must be in `backend/data`.

## Install

[`scripts/deploy-prod-lightsail.sh`](../../scripts/deploy-prod-lightsail.sh) runs `sudo tools/backup/install.sh` as its last step. A failure there makes the deploy job fail, but the app is already up.

`install.sh` does these tasks:

1. It checks the host.
2. It installs the pinned `age` and `rclone` in `/usr/local/bin`, after a SHA-256 check.
3. It installs the two systemd units and starts the timer.

You can run it again. It does not start a backup.

## Check after the deploy

1. Start one backup:

   ```bash
   sudo systemctl start lifemancloud-backup
   journalctl -u lifemancloud-backup -n 20
   ```

2. Check for `event=backup_upload status=success` for each database and folder.
3. Load the token into the shell, in the repo folder:

   ```bash
   setting() { sed -n "s/^$1=//p" .prod.env | tail -n 1; }
   export RCLONE_CONFIG=/dev/null RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
     RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
   export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$(setting BACKUP_R2_ACCESS_KEY_ID)"
   export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$(setting BACKUP_R2_SECRET_ACCESS_KEY)"
   export RCLONE_CONFIG_R2_ENDPOINT="https://$(setting BACKUP_R2_ACCOUNT_ID).r2.cloudflarestorage.com"
   bucket="$(setting BACKUP_R2_BUCKET)"
   /usr/local/bin/rclone lsf --format sp "r2:$bucket/daily/"
   ```

4. Try to delete and to overwrite one new file from the list. Do this also for one file in `monthly/`.

   ```bash
   /usr/local/bin/rclone deletefile "r2:$bucket/daily/<file>"
   echo test | /usr/local/bin/rclone rcat "r2:$bucket/daily/<file>"
   /usr/local/bin/rclone lsf --format sp "r2:$bucket/daily/"
   ```

   R2 must refuse the first two commands. The list must show the same file with the same size. If not, the lock rules are wrong.

5. Close the shell, to remove the token from the environment.

## Results and retries

The exit code of a run:

| Code | Meaning | Service result |
|------|---------|----------------|
| 0 | All files are in R2. | Success |
| 1 | A setting is missing, or a snapshot or a daily upload failed. | Failure, retry |
| 2 | Only a monthly copy failed. The next daily run tries it again. | Success (`SuccessExitStatus=2`) |

Each upload has three tries in the same run. After a failed run, systemd starts a new run after one hour (`Restart=on-failure`). A new run makes new snapshots of both databases. The limit is 5 starts in 20 hours. If you reach the limit and you want to start a run by hand, first run:

```bash
sudo systemctl reset-failed lifemancloud-backup
```

## Log lines

Each result is one [logfmt](https://brandur.org/logfmt) line on stdout. No line contains a key, the account ID, a URL, or a database path. The `alloy` service sends the journal of this service to Grafana Cloud.

```text
event=backup_run status=failure reason=setting_missing variable=BACKUP_R2_BUCKET
event=backup_snapshot status=success database=lifemancloud file=lifemancloud-20261227T090000Z.db.gz.age bytes=1234 duration_ms=56
event=backup_snapshot status=failure database=test-tenant reason=database_file_missing duration_ms=2
event=backup_upload status=success database=lifemancloud folder=daily file=lifemancloud-20261227T090000Z.db.gz.age bytes=1234 duration_ms=420
event=backup_upload status=failure database=lifemancloud folder=monthly reason=upload_failed http_status=403 duration_ms=90
```

`status=success` for an upload means that the size and the MD5 of the remote object are equal to those of the local file. `http_status` is present only when R2 gave a status.

| Event | Reason | Cause |
|-------|--------|-------|
| `backup_run` | `setting_missing` | A setting is not in `.prod.env`, or `.prod.env` is absent or locked. `RUNTIME_DIRECTORY` comes from systemd. |
| `backup_run` | `runtime_folder_failed` | The script cannot make its work folders. |
| `backup_run` | `backend_folder_missing` | The `backend/` folder does not exist. |
| `backup_snapshot` | `public_key_missing` | `BACKUP_AGE_PUBLIC_KEY` is not set. |
| `backup_snapshot` | `public_key_invalid` | `age` does not accept the key. |
| `backup_snapshot` | `temp_dir_failed` | The tool cannot make a temp folder. |
| `backup_snapshot` | `database_url_missing` | The URL variable of this database is not set. |
| `backup_snapshot` | `database_file_missing` | The database file does not exist. |
| `backup_snapshot` | `database_locked` | The database stayed locked for 30 seconds. |
| `backup_snapshot` | `copy_timeout` | The copy did not finish in 5 minutes, for example because of continuous writes. |
| `backup_snapshot` | `copy_failed` | `sqlite3` cannot copy the database. |
| `backup_snapshot` | `integrity_check_failed` | The copy does not pass `PRAGMA integrity_check`. |
| `backup_snapshot` | `no_tables` | The database has no tables. |
| `backup_snapshot` | `output_exists` | A snapshot with the same name exists. |
| `backup_snapshot` | `output_write_failed` | The tool cannot write to the output folder. |
| `backup_upload` | `upload_failed` | `rclone` cannot upload the file. |
| `backup_upload` | `verify_failed` | The remote size or MD5 is not equal to the local value. |
| `backup_upload` | `list_failed` | The tool cannot list `monthly/`. |

## Read a backup

The file name is `<database>-<YYYYMMDDTHHMMSSZ>.db.gz.age`, with the UTC time. Download the file from R2. Then, on a computer that has the private key:

```bash
age -d -i backup-key.txt lifemancloud-<time>.db.gz.age | gunzip > restored.db
```

## Update a pinned tool

1. In `install.sh`, change the version constant of the tool.
2. Change the SHA-256 constant. For `rclone`, use `https://downloads.rclone.org/v<version>/SHA256SUMS`. For `age`, calculate the hash of the official release file.
3. Change the version in `tests/install.bats`.
4. Run the tests.

## Test

```bash
docker build --target test tools/backup
```

The image is only for tests. The tests cover the snapshot, the upload to a local folder and to an S3 server of `rclone`, the install with a fake `systemctl`, and the [alert queries](alerts/README.md) on a local Loki. They do not use the real R2 or Grafana Cloud. They take about one minute, because one test waits for the lock timeout.
