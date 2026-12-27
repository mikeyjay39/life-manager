# Backup alerts

Grafana Cloud sends an email when a backup fails, or when a database has no verified backup for 26 hours. The deploy does not make the alert rules. The owner makes them one time in Grafana Cloud.

```text
backup service    journal      Alloy        Loki           alert rule        email
      |-- logfmt line ->|          |            |                |             |
      |                 |-- read ->|            |                |             |
      |                 |          |-- push --->|                |             |
      |                 |          |            |<-- query, 5 min|             |
      |                 |          |            |--- result ---->|             |
      |                 |          |            |                |-- [alert] ->|
```

## Queries

Each file holds only one query. Copy the full text of the file.

| File | Result |
|------|--------|
| [`failed-backup.logql`](failed-backup.logql) | The number of failure lines in the last 2 hours. No series when there are none. |
| [`missing-backup-lifemancloud.logql`](missing-backup-lifemancloud.logql) | The number of daily uploads of `lifemancloud` in the last 26 hours, or 0. |
| [`missing-backup-test-tenant.logql`](missing-backup-test-tenant.logql) | The same for `test-tenant`. |

- The failure window is 2 hours, because systemd starts a new run 1 hour after a failure. With a shorter window, the alert resolves and fires again for each retry.
- `or vector(0)` gives a value when there are no lines. Thus Loki itself reports a dead host or a dead Alloy.
- Only `folder=daily` counts, because each run makes a daily file. A `backup_snapshot` success is not an off-site copy.
- If systemd stops a run at the time limit, the scripts write no failure line. The missing-backup alert covers this case.

## Rule settings

| Setting | Failed backup | Missing backup (one rule for each database) |
|---------|---------------|---------------------------------------------|
| Name | `Backup failed` | `Backup missing: lifemancloud` and `Backup missing: test-tenant` |
| Query type | Instant | Instant |
| Condition | Last value is above 0 | Last value is below 1 |
| Evaluate every | 5 min | 5 min |
| Pending period | 0 | 10 min (a short query error does not send an email) |
| No Data state | Normal | Alerting |
| Error state | Error | Alerting |
| Labels | `component=lifemancloud-backup` | `component=lifemancloud-backup` and `database=<name>` |
| Summary | `Backup failed: {{ $labels.event }} {{ $labels.database }} {{ $labels.reason }}` | `No verified backup of <name> for 26 hours` |

Replace `<name>` with `lifemancloud` or `test-tenant`.

The failed-backup query returns no series when all is well. Thus its No Data state is `Normal`.

## Owner steps

1. Do the [owner steps of the backup tool](../README.md#owner-steps-before-the-first-deploy) and deploy.
2. Run one good backup. If not, the missing-backup rules fire immediately.

   ```bash
   sudo systemctl start lifemancloud-backup
   ```

3. In Grafana Cloud **Explore**, run `{environment="production", service="lifemancloud-backup"}`. Make sure that the lines of the run are there.
   - If `GRAFANA_LOKI_ENVIRONMENT` is not `production`, change the label in the queries.
   - If there are no lines, do the [Alloy checks](../../../README.md#grafana-cloud-logs-prod-and-docker-dev).
4. In Grafana Cloud, make an email contact point. Use its **Test** button. The address is only in Grafana Cloud. Never put it in the repo.
5. Make the three rules from the table. In each rule, select the Loki data source and the contact point. Copy each query from its file.
6. Do the test procedure.

## Test procedure

### Failed backup

This test adds a temporary systemd drop-in. The drop-in sends the upload to a path that nothing can write to. Thus the test does not use R2 and does not change `.prod.env`.

1. On the server, make the backup fail:

   ```bash
   sudo mkdir -p /run/systemd/system/lifemancloud-backup.service.d
   printf '[Service]\nEnvironment=BACKUP_REMOTE=/proc/alert-test\nRestart=no\n' |
     sudo tee /run/systemd/system/lifemancloud-backup.service.d/alert-test.conf
   sudo systemctl daemon-reload
   sudo systemctl start lifemancloud-backup    # must fail
   ```

2. Wait for the email. It comes in about 10 minutes.
3. Remove the drop-in, then run a good backup:

   ```bash
   sudo rm /run/systemd/system/lifemancloud-backup.service.d/alert-test.conf
   sudo systemctl daemon-reload
   sudo systemctl reset-failed lifemancloud-backup
   sudo systemctl start lifemancloud-backup
   ```

The alert resolves about 2 hours after the last failure line.

### Missing backup, fast check

1. In each missing-backup rule, change `[26h]` to `[5m]`.
2. Make sure that no backup ran in the last 5 minutes.
3. Wait for the email.
4. Set `[26h]` again in each rule.

### Missing backup, full check

No backup runs during this check. A deploy or a restart of the server starts the timer again.

1. Stop the timer:

   ```bash
   sudo systemctl stop lifemancloud-backup.timer
   ```

2. Wait until 26 hours after the last success. Each database must give one alert.
3. Start the timer:

   ```bash
   sudo systemctl start lifemancloud-backup.timer
   ```

`Persistent=true` in the timer starts the missed run.

## What to do when an alert arrives

| Step | Action |
|------|--------|
| 1 | On the server, run `journalctl -u lifemancloud-backup`. |
| 2 | Find the reason in the [reason table](../README.md#log-lines). |
| 3 | If the journal shows a good run, but Explore does not, do the [Alloy checks](../../../README.md#grafana-cloud-logs-prod-and-docker-dev). |
| 4 | After the correction, start a backup. See [Results and retries](../README.md#results-and-retries). |

## Test of the queries

`../tests/alerts.bats` runs the three query files on a local Loki, with log lines that `run-backup.sh` writes. It does not use Grafana Cloud. Thus it does not test the rule settings or the email.

```bash
docker build --target test tools/backup
```
