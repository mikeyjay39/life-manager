# Rename the prod server to lifemancloud

Use this runbook one time, for the merge to `main` that renames the infrastructure to `lifemancloud`. The owner does all steps.

| Item | Old | New |
|------|-----|-----|
| Server folder | `/home/ec2-user/life-manager` | `/home/ec2-user/lifemancloud` |
| Compose project | `life-manager` | `lifemancloud` |
| Containers | `life_manager_*` | `lifemancloud_*` |
| ECR repositories | `life-manager-{backend,frontend,gateway}` | `lifemancloud-{backend,frontend,gateway}` |

The `alloy` ECR repository, the database, and the backup units keep their names.

**The app is down** from step 3 of [During the deploy](#during-the-deploy) until the deploy ends.

Run the server commands as `ec2-user`.

## Before the merge

1. In `us-west-2`, make the three new ECR repositories:

   ```bash
   for image in backend frontend gateway; do
     aws ecr create-repository --region us-west-2 --repository-name "lifemancloud-$image"
   done
   ```

2. Copy the lifecycle policy and the permission policy of each old repository to the new one. A `get` command fails if the old repository has no such policy. In that case, do not copy it.

   ```bash
   for image in backend frontend gateway; do
     old=(--region us-west-2 --repository-name "life-manager-$image")
     new=(--region us-west-2 --repository-name "lifemancloud-$image")
     if policy=$(aws ecr get-lifecycle-policy "${old[@]}" --query lifecyclePolicyText --output text); then
       aws ecr put-lifecycle-policy "${new[@]}" --lifecycle-policy-text "$policy"
     fi
     if policy=$(aws ecr get-repository-policy "${old[@]}" --query policyText --output text); then
       aws ecr set-repository-policy "${new[@]}" --policy-text "$policy"
     fi
   done
   ```

3. Check the IAM policy of the CI user. The user must have push and pull access to the new repositories. The deploy also uses this user for the pull login on the server.
4. On the server, check that the new folder does not exist:

   ```bash
   test ! -e /home/ec2-user/lifemancloud && echo ok
   ```

5. Write down the row counts of `auth_users` and `documents`. `DATABASE_URL` in `.prod.env` gives the database path.

   ```bash
   cd /home/ec2-user/life-manager
   sudo sqlite3 -init /dev/null -readonly backend/data/lifemancloud-prod.db \
     'SELECT count(*) FROM auth_users; SELECT count(*) FROM documents;'
   ```

6. Write down the current commit. A rollback uses it.

   ```bash
   git rev-parse HEAD
   ```

7. Keep a local tag on the current Alloy image. The new deploy replaces `alloy:latest`, and a rollback needs the old image.

   ```bash
   docker tag "$(docker inspect --format '{{.Image}}' life_manager_alloy)" alloy:before-rename
   ```

8. Immediately before the merge, make a backup:

   ```bash
   sudo systemctl start lifemancloud-backup.service
   journalctl -u lifemancloud-backup -n 20
   ```

   Check for `event=backup_upload status=success`.

## During the deploy

1. Merge the PR. Wait for the CI job `deploy-prod-images` to start.
2. On the server, stop the backup timer:

   ```bash
   sudo systemctl stop lifemancloud-backup.timer
   ```

3. Stop the old project. Do not add `-v`, because it deletes volumes.

   ```bash
   cd /home/ec2-user/life-manager
   docker compose -p life-manager -f docker-compose.yml --env-file .prod.env --profile prod down
   ```

4. The database does not change now. Do step 5 of [Before the merge](#before-the-merge) again, and keep these row counts for the checks. Then do step 8 again, to back up the last changes. Write down the object name of this backup, because a rollback can need it. The name is the `folder` value, `/`, and the `file` value of the `backup_upload` line, for example `daily/lifemancloud-<time>.db.gz.age`.
5. Move the folder. The move keeps `backend/data`, `nginx/certbot`, `nginx/certs`, and the unlocked git-crypt state.

   ```bash
   cd /home/ec2-user
   test ! -e lifemancloud && mv -n life-manager lifemancloud
   ls -l lifemancloud/backend/data/lifemancloud-prod.db
   ```

   Do not continue if the database file is not there.

6. Save the root crontab and the certbot renewal files:

   ```bash
   sudo crontab -l >~/root-crontab.before-rename
   sudo cp -a /etc/letsencrypt/renewal /root/letsencrypt-renewal.before-rename
   cat ~/root-crontab.before-rename
   ```

   The output must show the `certbot renew` line. If it does not, find the line in `crontab -l` or `/etc/cron.d`, and change it there.

7. Change the folder path and the container name in the root crontab:

   ```bash
   sed -e 's#/home/ec2-user/life-manager/#/home/ec2-user/lifemancloud/#g' \
     -e 's#life_manager_gateway#lifemancloud_gateway#g' \
     ~/root-crontab.before-rename | sudo crontab -
   sudo crontab -l
   ```

8. Change the same values in the renewal files. They have the path in `webroot_path` and in `[[webroot_map]]`. Do not replace `life-manager` alone, because the old domain name contains it.

   ```bash
   sudo sh -c "sed -i -e 's#/home/ec2-user/life-manager/#/home/ec2-user/lifemancloud/#g' \
     -e 's#life_manager_gateway#lifemancloud_gateway#g' /etc/letsencrypt/renewal/*.conf"
   sudo grep -r '/home/ec2-user/' /etc/letsencrypt/renewal
   ```

9. Install the backup units again, because they contain the folder path:

   ```bash
   sudo /home/ec2-user/lifemancloud/tools/backup/install.sh
   ```

10. Check that `deploy-prod-images` passed. If it failed, correct the cause, then use **Re-run failed jobs**.
11. Wait for the CI job `deploy-prod-lightsail`. If it ran before step 5, it stopped at `cd` and changed nothing. In that case, run the workflow **Deploy Lightsail**.

## Checks

1. Only the `lifemancloud` containers run: `lifemancloud_app`, `lifemancloud_frontend`, `lifemancloud_gateway`, and `lifemancloud_alloy`.

   ```bash
   docker ps --format '{{.Names}}'
   ```

2. The answer of the health check is `up`:

   ```bash
   curl -fsS https://lifemancloud.com/api/health
   ```

3. The old domain sends a `301` to `lifemancloud.com`:

   ```bash
   curl -sI https://life-manager.jeszenka.com/
   ```

4. Sign in, and look at data that you know. Compare the row counts.
5. The certificate renewal works:

   ```bash
   sudo certbot renew --dry-run
   ```

6. Grafana shows logs for `{environment="prod", service="lifemancloud"}`. Alloy starts its positions again, so some old log lines can show again.
7. Run one backup, and check for `event=backup_upload status=success`:

   ```bash
   sudo systemctl start lifemancloud-backup.service
   journalctl -u lifemancloud-backup -n 20
   ```

8. After one day, check that no backup alert fired and that the daily backup passed.

## Rollback

The old ECR repositories and the old images on the server stay, so the old version can start again.

1. If the CI run for the merge still runs, cancel it.
2. On the server, stop the backup and the new project. Use the folder that exists now.

   ```bash
   sudo systemctl stop lifemancloud-backup.timer lifemancloud-backup.service
   cd /home/ec2-user/lifemancloud
   docker compose -p lifemancloud -f docker-compose.yml --env-file .prod.env --profile prod down
   ```

3. Find out if you must change the tenant id back. The old image needs the old tenant id. Run this command with the commit that you wrote down:

   ```bash
   git cat-file -e <commit>:backend/libs/auth/migrations/2026-12-29-000000_rename_tenant_to_lifemancloud/up.sql
   ```

   If the command succeeds, the old version already used the new tenant id. Also, if the new backend never started, the database did not change. In these two cases, skip step 4.

4. Change the tenant id back, while the backend is stopped. Do this before you check out the old commit, because the checkout removes `down.sql`.

   ```bash
   cp backend/libs/auth/migrations/2026-12-29-000000_rename_tenant_to_lifemancloud/down.sql ~/rename-tenant-down.sql
   sudo cp -a backend/data/lifemancloud-prod.db /root/lifemancloud-prod.db.before-rollback
   sudo sqlite3 -init /dev/null -bail backend/data/lifemancloud-prod.db <~/rename-tenant-down.sql
   sudo sqlite3 -init /dev/null -bail backend/data/lifemancloud-prod.db \
     "DELETE FROM __diesel_schema_migrations WHERE version = '20261229000000';"
   ```

   As an alternative, restore the backup from step 4 of [During the deploy](#during-the-deploy). You then lose all changes after that backup.

   - Use the object name that you wrote down. Do not use the newest backup. A backup that was made after the migration has the new tenant id, and the old version cannot sign in any user with it.
   - Follow [`tools/backup/RESTORE.md`](../../tools/backup/RESTORE.md): **Restore to a file** with `--object`, then **Copy to the server**, then **Install**.
   - In **Install**, skip `docker stop`, `docker start`, and `docker restart`. Step 2 removed the containers, and step 7 starts the old ones.
   - Skip **Verify** and **Finish**.

5. Move the folder back, and check out the commit:

   ```bash
   cd /home/ec2-user
   test ! -e life-manager && mv -n lifemancloud life-manager
   cd life-manager
   git checkout <commit>
   ```

6. If you saved the crontab and the renewal files, restore them:

   ```bash
   sudo crontab ~/root-crontab.before-rename
   sudo cp -a /root/letsencrypt-renewal.before-rename/. /etc/letsencrypt/renewal/
   ```

7. Start the old project with the old Alloy image. Then install the old backup units.

   ```bash
   LIFE_MANAGER_ALLOY_IMAGE=alloy:before-rename \
     docker compose -f docker-compose.yml --env-file .prod.env --profile prod up -d
   sudo tools/backup/install.sh
   ```

8. The new version renames the Proton Drive folder at the first upload. The old version does not find the renamed folder, and it makes a second one. Tell each user who has a `lifemancloud` folder in Proton Drive to rename it to `life-manager` before the next upload.
9. Revert the merge on `main`. If you do not, the next push deploys the new version.
10. After the deploy of the revert passes, put the server on `main` again:

   ```bash
   git checkout main && git pull origin main
   ```

## Later cleanup

Do these steps when you are sure that you do not need a rollback.

1. Remove the `LIFE_MANAGER_*_IMAGE` lines from `.prod.env` and `.dev.env`. They have no effect.
2. Remove the old volume: `docker volume rm life-manager_alloy_data`.
3. Remove the local tag: `docker rmi alloy:before-rename`.
4. Delete the old ECR repositories.
5. Delete the saved files. The database copy exists only after a rollback, and it is not encrypted.

   ```bash
   rm -f ~/root-crontab.before-rename ~/rename-tenant-down.sql
   sudo rm -f /root/lifemancloud-prod.db.before-rollback
   sudo rm -r /root/letsencrypt-renewal.before-rename
   ```
