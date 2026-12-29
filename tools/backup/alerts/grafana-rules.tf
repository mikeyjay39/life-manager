# Export of the backup alert rules from Grafana Cloud (Export rule group, Terraform).
# A copy of the live rules. Restore steps: README.md in this folder.
terraform {
  required_providers {
    grafana = {
      source = "grafana/grafana"
    }
  }
}

resource "grafana_rule_group" "rule_group_4dbc88e7be5a40df" {
  org_id           = 1
  name             = "backups"
  folder_uid       = "fgqv6c"
  interval_seconds = 300

  rule {
    name      = "Lifemancloud database backup failed"
    condition = "C"

    data {
      ref_id     = "A"
      query_type = "instant"

      relative_time_range {
        from = 600
        to   = 0
      }

      datasource_uid = "grafanacloud-logs"
      model          = "{\"datasource\":{\"type\":\"loki\",\"uid\":\"grafanacloud-logs\"},\"editorMode\":\"code\",\"expr\":\"sum by (event, database, folder, reason, variable) (\\n  count_over_time(\\n  {environment=\\\"prod\\\", service=\\\"lifemancloud-backup\\\"}\\n  |= \\\"status=failure\\\" | logfmt | status=\\\"failure\\\" [2h]\\n  )\\n  )\",\"instant\":true,\"intervalMs\":1000,\"maxDataPoints\":43200,\"queryType\":\"instant\",\"refId\":\"A\"}"
    }
    data {
      ref_id     = "C"
      query_type = "expression"

      relative_time_range {
        from = 0
        to   = 0
      }

      datasource_uid = "__expr__"
      model          = "{\"conditions\":[{\"evaluator\":{\"params\":[0],\"type\":\"gt\"},\"operator\":{\"type\":\"and\"},\"query\":{\"params\":[\"C\"]},\"reducer\":{\"params\":[],\"type\":\"last\"},\"type\":\"query\"}],\"datasource\":{\"type\":\"__expr__\",\"uid\":\"__expr__\"},\"expression\":\"A\",\"intervalMs\":1000,\"maxDataPoints\":43200,\"refId\":\"C\",\"type\":\"threshold\"}"
    }

    no_data_state  = "OK"
    exec_err_state = "Error"
    annotations = {
      summary = "Backup failed: {{ $labels.event }} {{ $labels.database }} {{ $labels.reason }}"
    }
    labels = {
      component = "lifemancloud-backup"
    }
    is_paused = false

    notification_settings {
      contact_point = "backup-email"
    }
  }
  rule {
    name      = "lifemancloud prod database backup MISSING"
    condition = "C"

    data {
      ref_id     = "A"
      query_type = "instant"

      relative_time_range {
        from = 600
        to   = 0
      }

      datasource_uid = "grafanacloud-logs"
      model          = "{\"datasource\":{\"type\":\"loki\",\"uid\":\"grafanacloud-logs\"},\"editorMode\":\"code\",\"expr\":\"sum(count_over_time({environment=\\\"prod\\\", service=\\\"lifemancloud-backup\\\"} |= `event=backup_upload` | logfmt | event = `backup_upload` | status = `success` | folder = `daily` | database = `lifemancloud` [26h])) or vector(0)\",\"instant\":true,\"intervalMs\":1000,\"maxDataPoints\":43200,\"queryType\":\"instant\",\"refId\":\"A\"}"
    }
    data {
      ref_id     = "C"
      query_type = "expression"

      relative_time_range {
        from = 0
        to   = 0
      }

      datasource_uid = "__expr__"
      model          = "{\"conditions\":[{\"evaluator\":{\"params\":[1],\"type\":\"lt\"},\"operator\":{\"type\":\"and\"},\"query\":{\"params\":[\"C\"]},\"reducer\":{\"params\":[],\"type\":\"last\"},\"type\":\"query\"}],\"datasource\":{\"type\":\"__expr__\",\"uid\":\"__expr__\"},\"expression\":\"A\",\"intervalMs\":1000,\"maxDataPoints\":43200,\"refId\":\"C\",\"type\":\"threshold\"}"
    }

    no_data_state  = "Alerting"
    exec_err_state = "Alerting"
    for            = "10m"
    annotations = {
      summary = "No verified backup of lifemancloud prod database for 26 hours"
    }
    labels = {
      component = "lifemancloud-backup"
      database  = "lifemancloud"
    }
    is_paused = false

    notification_settings {
      contact_point = "backup-email"
    }
  }
}
