use chrono::{DateTime, NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use crate::application::alert::list_fired_alerts_query::FiredAlerts;
use crate::domain::alert::alert::Alert;

#[derive(Deserialize, Serialize, Clone, Debug, Default, TS)]
#[ts(
    export,
    rename = "EnableDocumentAlertsCommand",
    export_to = "../../../../frontend/lib/api/generated/lifemancloud/EnableDocumentAlertsCommand.ts"
)]
pub struct EnableDocumentAlertsCommandDto {
    /// Omitted or `null` = the default lead days.
    #[serde(default)]
    #[ts(optional)]
    pub lead_days: Option<Vec<i32>>,
}

#[derive(Deserialize, Serialize, Clone, Debug, TS)]
#[ts(
    export,
    rename = "SnoozeAlertCommand",
    export_to = "../../../../frontend/lib/api/generated/lifemancloud/SnoozeAlertCommand.ts"
)]
pub struct SnoozeAlertCommandDto {
    pub snoozed_until: DateTime<Utc>,
}

#[derive(Deserialize, Serialize, Clone, Debug, TS)]
#[ts(
    export,
    export_to = "../../../../frontend/lib/api/generated/lifemancloud/AlertLeadDayDto.ts"
)]
pub struct AlertLeadDayDto {
    pub lead_days: i32,
    pub fired_at: Option<DateTime<Utc>>,
    pub dismissed_at: Option<DateTime<Utc>>,
    pub snoozed_until: Option<DateTime<Utc>>,
}

#[derive(Deserialize, Serialize, Clone, Debug, TS)]
#[ts(
    export,
    export_to = "../../../../frontend/lib/api/generated/lifemancloud/DocumentAlertsDto.ts"
)]
pub struct DocumentAlertsDto {
    pub document_id: Uuid,
    pub enabled: bool,
    /// From the largest to the smallest. Empty when alerts are off.
    pub lead_days: Vec<AlertLeadDayDto>,
}

impl DocumentAlertsDto {
    /// `alert` is `None` when alerts are off.
    pub fn from_alert(document_id: Uuid, alert: Option<&Alert>) -> Self {
        let lead_days = alert
            .map(Alert::lead_days)
            .unwrap_or_default()
            .iter()
            .map(|row| AlertLeadDayDto {
                lead_days: row.lead_days.value(),
                fired_at: row.fired_at.map(|time| time.and_utc()),
                dismissed_at: row.dismissed_at.map(|time| time.and_utc()),
                snoozed_until: row.snoozed_until.map(|time| time.and_utc()),
            })
            .collect();
        Self {
            document_id,
            enabled: alert.is_some(),
            lead_days,
        }
    }
}

#[derive(Deserialize, Serialize, Clone, Debug, TS)]
#[ts(
    export,
    export_to = "../../../../frontend/lib/api/generated/lifemancloud/FiredAlertDto.ts"
)]
pub struct FiredAlertDto {
    pub alert_id: Uuid,
    pub document_id: Uuid,
    pub document_title: String,
    pub expire_date: NaiveDateTime,
    /// Negative after the expiry date.
    pub days_left: i32,
    pub lead_days: i32,
    pub fired_at: DateTime<Utc>,
}

impl FiredAlertDto {
    pub fn from_fired_alerts(fired: FiredAlerts) -> Vec<Self> {
        fired
            .items
            .into_iter()
            .map(|item| Self {
                days_left: item.days_left(fired.today),
                alert_id: item.alert_id.into(),
                document_id: item.document_id,
                document_title: item.document_title,
                expire_date: item.expire_date,
                lead_days: item.lead_days.value(),
                fired_at: item.fired_at.and_utc(),
            })
            .collect()
    }
}

#[cfg(test)]
mod export_ts_bindings {
    use super::*;

    #[test]
    fn export_typescript_bindings() {
        EnableDocumentAlertsCommandDto::export().unwrap();
        SnoozeAlertCommandDto::export().unwrap();
        AlertLeadDayDto::export().unwrap();
        DocumentAlertsDto::export().unwrap();
        FiredAlertDto::export().unwrap();
    }
}
