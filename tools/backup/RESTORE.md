# Restore a database from a backup

Use this runbook to restore the `lifemancloud` database from the off-site backup. [README.md](README.md) describes the backup.

`restore.sh` runs on the workstation of the operator. It writes a checked database to a new file. It never replaces a file, never stops a service, and never connects to the server. You install the file on the server by hand.

```text
Operator          Workstation                  R2                    Server
   |-- restore.sh ---->|                        |                       |
   |                   |-- list and download -->|                       |
   |                   |<-- encrypted file -----|                       |
   |                   |-- age -d, gunzip, integrity_check              |
   |<-- new file ------|                        |                       |
   |-- look at rows -->|                        |                       |
   |                   |------------ scp to the home folder ----------->|
   |------------------------ stop timer and backend ------------------->|
   |------------------------ keep the damaged files ------------------->|
   |------------------------ install, set owner ----------------------->|
   |------------------------ start backend, verify -------------------->|
   |------------------------ start timer, back up --------------------->|
```

## Before you start

1. Install the tools on the workstation (Arch Linux):

   ```bash
   sudo pacman -S age rclone sqlite
   ```

   A post-quantum key needs `age` 1.3.0 or later.

2. Use a repo checkout that git-crypt unlocked. The script reads the `BACKUP_R2_*` settings from `.prod.env`.
3. Get the private key from the password manager.
4. Make an empty file with mode 600, outside the repo:

   ```bash
   install -m 600 /dev/null ~/backup-key.txt
   ```

5. Put the key in that file with an editor. Never copy the key to the server or the repo.

## What returns

A restore returns the database to the time of the backup. The file name gives that time in UTC.

- All changes after the backup time are lost.
- Data that a user deleted after that time returns. If the user asked for the deletion, delete the data again.
- Old passwords and old account states also return.

## Select the backup

**The newest backup is not always a good one.** The backup checks that the database is complete. It does not check that your data is in it.

- After data damage or data loss, each later backup holds the damaged data.
- A new or empty database also passes the check, and no alert fires.
- A person who controls the server can upload new objects.

In these cases, [list the backups](#list-the-backups). Use `--object` with a backup from before the incident. A backup that is much smaller than the ones before it can be empty.

## Lost host

Use these steps if the server or its data is gone.

1. Set up the new server and deploy the app. The backend makes an empty database, and the deploy starts the backup timer.
2. On the new server, stop the timer immediately. This prevents a backup of the empty database.

   ```bash
   sudo systemctl stop lifemancloud-backup.timer
   ```

3. On the workstation, restore a backup from before the loss. [List the backups](#list-the-backups), and use `--object`.
4. Do [Copy to the server](#copy-to-the-server), [Install](#install), [Verify](#verify), and [Finish](#finish).

Each deploy starts the timer again. Do not deploy between step 2 and [Finish](#finish). If a deploy occurs, do step 2 again.

## Restore to a file

Run the commands in the repo folder on the workstation. The output file must be new. The `-wal`, `-shm`, and `-journal` files with its name must also be absent.

Restore the latest backup:

```bash
mkdir -p -m 700 ~/restore
tools/backup/restore.sh --key ~/backup-key.txt \
  --output ~/restore/lifemancloud.db
```

Without `--object`, the script takes the newest backup in `daily/`. If `daily/` has no backup, it takes the newest one in `monthly/`.

Restore a specified backup:

```bash
tools/backup/restore.sh --key ~/backup-key.txt \
  --output ~/restore/lifemancloud.db --object monthly/lifemancloud-<time>.db.gz.age
```

To see the object names, [list the backups](#list-the-backups).

A success gives one line:

```text
event=backup_restore status=success database=lifemancloud object=daily/lifemancloud-20261227T090000Z.db.gz.age bytes=1234
```

Before you continue, count the rows of each table:

```bash
query() { sqlite3 -init /dev/null -readonly ~/restore/lifemancloud.db "$1"; }
query "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name" |
  while read -r table; do
    echo "$table $(query "SELECT count(*) FROM \"$table\"")"
  done
```

The counts must agree with the data that you expect. If the user tables are empty, select an older backup.

### List the backups

Run this command in the repo folder on the workstation. It reads the R2 settings from `.prod.env` and does not print them.

```bash
bash <<'LIST'
ENV_FILE=.prod.env
log_failure() { echo "$*"; }
source tools/backup/settings.sh
read_settings BACKUP_R2_{ACCOUNT_ID,ACCESS_KEY_ID,SECRET_ACCESS_KEY,BUCKET} || exit 1
export_remote_settings
for folder in daily monthly; do
  echo "$folder/"
  rclone lsf --format sp "$BACKUP_REMOTE/$folder/" 2>/dev/null || echo 'The list failed.'
done
LIST
```

Each line shows the size in bytes and the name. The command hides the error text of `rclone`, because it can contain the account ID. If the list fails, use the Cloudflare dashboard.

If the script cannot run, [restore without the script](#restore-without-the-script).

### Results

| Exit code | Meaning |
|-----------|---------|
| 0 | The database is in the output file. |
| 1 | The restore failed. The script wrote no output file. |
| 2 | An argument is wrong. The script printed the usage. |

A failure gives `event=backup_restore status=failure reason=...`. The text of the failed tool comes before that line.

| Reason | Cause |
|--------|-------|
| `tool_missing` | A tool is not installed. `tool=` names it. |
| `output_exists` | The output file, or one of its side files, exists. |
| `output_folder_missing` | The folder of the output does not exist. |
| `key_file_missing` | The key file does not exist, or you cannot read it. |
| `setting_missing` | A setting is not in `.prod.env`, or `.prod.env` is absent or locked. `variable=` names it. |
| `list_failed` | `rclone` cannot list the backups. |
| `no_backup_found` | `daily/` and `monthly/` have no backup. |
| `download_failed` | The object does not exist, or `rclone` cannot download it. |
| `decrypt_failed` | The key is wrong, or the object is damaged. |
| `decompress_failed` | The decrypted file is not a complete gzip file. |
| `integrity_check_failed` | The file does not pass `PRAGMA integrity_check`. |
| `no_tables` | The database has no tables. |
| `output_write_failed` | The script cannot write in the folder of the output. |

If one object is damaged, use `--object` with an older one.

### Restore without the script

Use these steps if you have no unlocked checkout, or if the R2 API is not available. You need the private key file, `age`, and `sqlite3`.

1. In the Cloudflare dashboard, open the backup bucket. Download one file from `daily/` or `monthly/`.
2. Decrypt and decompress the file to a new path. Replace `<file>` with the name of the downloaded file.

   ```bash
   mkdir -p -m 700 ~/restore
   (
     set -o pipefail -o noclobber
     umask 077
     age -d -i ~/backup-key.txt <file>.db.gz.age | gunzip >~/restore/lifemancloud.db
   ) && sqlite3 -init /dev/null ~/restore/lifemancloud.db 'PRAGMA integrity_check'
   ```

3. Continue only if the answer is `ok`. If a command fails, delete the output file that it made. Do not delete a file that was there before.
4. Delete the downloaded file. Then continue with [Copy to the server](#copy-to-the-server).

## Copy to the server

1. On the workstation, get the hash of the file:

   ```bash
   sha256sum ~/restore/lifemancloud.db
   ```

2. Copy the file to the home folder of the server user. Do not copy it directly to `backend/data`.

   ```bash
   scp ~/restore/lifemancloud.db <user>@<server>:
   ```

3. On the server, check that the hash is the same:

   ```bash
   sha256sum ~/lifemancloud.db
   ```

## Install

Do not merge to `main` during these steps. A deploy starts the backend and the backup timer.

Do not start the backend before the restored file is in place. The backend makes an empty database if there is no file.

Run the commands on the server, in the repo folder, in one shell session.

1. Stop the backup timer, the backup, and the backend:

   ```bash
   sudo systemctl stop lifemancloud-backup.timer lifemancloud-backup.service
   docker stop life_manager_app
   ```

2. Set the paths.

   ```bash
   database=backend/data/lifemancloud-prod.db
   restored=~/lifemancloud.db
   damaged=~/damaged-$(date -u +%Y%m%dT%H%M%SZ)
   ```

3. Move the database and its side files out of `backend/data`, together:

   ```bash
   mkdir -m 700 "$damaged"
   for file in "$database" "$database-wal" "$database-shm" "$database-journal"; do
     if sudo test -e "$file"; then sudo mv -n "$file" "$damaged/"; fi
   done
   sudo ls -l "$damaged"
   ```

   A side file that stays can damage the restored database. A side file in the damaged folder can hold data that the damaged database needs.

4. Copy the restored file to the database path. Check that the two hashes are the same.

   ```bash
   sudo cp -n "$restored" "$database"
   sudo sha256sum "$restored" "$database"
   ```

5. Set the owner and the mode from the damaged file:

   ```bash
   sudo chown --reference="$damaged/${database##*/}" "$database"
   sudo chmod --reference="$damaged/${database##*/}" "$database"
   ```

   If there was no old file, use the owner of the data folder:

   ```bash
   sudo chown --reference=backend/data "$database"
   sudo chmod 600 "$database"
   ```

6. Start the backend. Then restart the gateway, because nginx resolves the backend address only at startup.

   ```bash
   docker start life_manager_app
   docker restart life_manager_gateway
   ```

## Verify

The backend applies the migrations that are newer than the backup at startup.

1. Read the log. Look for errors.

   ```bash
   docker logs --tail 100 life_manager_app
   ```

2. Do a request through the gateway. The answer must be `up`.

   ```bash
   curl -fsS https://lifemancloud.com/api/health
   ```

3. Sign in, and look at data that you know.

## Go back

Use these steps if the restored database is not satisfactory. Use the same shell session, or set the paths again. Set `damaged` to the folder that you made before.

1. Stop the backend:

   ```bash
   docker stop life_manager_app
   ```

2. Move the restored file and its side files away:

   ```bash
   rejected=~/rejected-$(date -u +%Y%m%dT%H%M%SZ)
   mkdir -m 700 "$rejected"
   for file in "$database" "$database-wal" "$database-shm" "$database-journal"; do
     if sudo test -e "$file"; then sudo mv -n "$file" "$rejected/"; fi
   done
   ```

3. Put the damaged file and its side files back:

   ```bash
   sudo find "$damaged" -type f -exec mv -n -t "${database%/*}" {} +
   ```

4. Check that the database file is there:

   ```bash
   sudo ls -l "$database"
   ```

   If the file is absent, do not start the backend, because it makes an empty database. Check the value of `damaged`, then do step 3 again.

5. Start the backend:

   ```bash
   docker start life_manager_app
   docker restart life_manager_gateway
   ```

## Finish

1. On the server, start the timer again. Run one backup.

   ```bash
   sudo systemctl start lifemancloud-backup.timer
   sudo systemctl start lifemancloud-backup
   journalctl -u lifemancloud-backup -n 20
   ```

2. Check for `event=backup_upload status=success`.
3. Delete the unencrypted copies and the key file on the workstation:

   ```bash
   rm -r ~/restore
   rm ~/backup-key.txt
   ```

4. Delete the copy in the home folder of the server user:

   ```bash
   rm ~/lifemancloud.db
   ```

5. Keep the damaged folder until your check of the data is complete. Then delete it, because it holds unencrypted data.
6. If you used [Go back](#go-back), also delete the `~/rejected-<time>` folder on the server. It holds an unencrypted copy of the database.

   ```bash
   sudo rm -r ~/rejected-<time>
   ```

## Practice

Do [Restore to a file](#restore-to-a-file) after the first real backup, with the real private key. Do it again at regular intervals. Then delete the restored file and the key file. A practice restore does not change the server.
