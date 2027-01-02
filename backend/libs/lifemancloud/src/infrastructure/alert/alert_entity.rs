use chrono::NaiveDateTime;
use diesel::prelude::*;
use uuid::Uuid;

use crate::domain::alert::alert::Alert;
use crate::domain::alert::alert_error::AlertError;
use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::alert_lead_day::AlertLeadDay;
use crate::domain::alert::lead_days::LeadDays;

#[derive(Queryable, Selectable, Insertable, Debug, Clone)]
#[diesel(table_name = crate::schema::alerts)]
#[diesel(check_for_backend(diesel::sqlite::Sqlite))]
pub struct AlertEntity {
    pub id: String,
    pub user_id: String,
    pub created_at: NaiveDateTime,
}

#[derive(Queryable, Selectable, Insertable, Debug, Clone)]
#[diesel(table_name = crate::schema::alert_lead_days)]
#[diesel(check_for_backend(diesel::sqlite::Sqlite))]
pub struct AlertLeadDayEntity {
    pub alert_id: String,
    pub lead_days: i32,
    pub fired_at: Option<NaiveDateTime>,
    pub dismissed_at: Option<NaiveDateTime>,
    pub snoozed_until: Option<NaiveDateTime>,
}

#[derive(Insertable, Debug, Clone)]
#[diesel(table_name = crate::schema::alert_deliveries)]
pub struct NewAlertDeliveryEntity {
    pub alert_id: String,
    pub lead_days: i32,
    pub channel: String,
    pub sent_at: NaiveDateTime,
}

/// A stored Alert row that the domain cannot accept.
#[derive(Debug)]
pub enum InvalidStoredAlert {
    Id(uuid::Error),
    LeadDay(AlertError),
}

impl std::fmt::Display for InvalidStoredAlert {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Id(e) => write!(f, "invalid stored alert id: {e}"),
            Self::LeadDay(e) => write!(f, "invalid stored alert lead day: {e}"),
        }
    }
}

impl std::error::Error for InvalidStoredAlert {}

impl From<uuid::Error> for InvalidStoredAlert {
    fn from(value: uuid::Error) -> Self {
        Self::Id(value)
    }
}

impl From<AlertError> for InvalidStoredAlert {
    fn from(value: AlertError) -> Self {
        Self::LeadDay(value)
    }
}

impl AlertEntity {
    pub fn into_domain(
        self,
        lead_days: Vec<AlertLeadDayEntity>,
    ) -> Result<Alert, InvalidStoredAlert> {
        let lead_days = lead_days
            .into_iter()
            .map(AlertLeadDayEntity::into_domain)
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Alert::from_stored(
            AlertId(Uuid::parse_str(&self.id)?),
            Uuid::parse_str(&self.user_id)?,
            self.created_at,
            lead_days,
        ))
    }
}

impl AlertLeadDayEntity {
    pub fn from_domain(alert_id: AlertId, row: &AlertLeadDay) -> Self {
        Self {
            alert_id: alert_id.to_string(),
            lead_days: row.lead_days.value(),
            fired_at: row.fired_at,
            dismissed_at: row.dismissed_at,
            snoozed_until: row.snoozed_until,
        }
    }

    pub(in crate::infrastructure) fn into_domain(self) -> Result<AlertLeadDay, AlertError> {
        Ok(AlertLeadDay {
            lead_days: LeadDays::try_new(self.lead_days)?,
            fired_at: self.fired_at,
            dismissed_at: self.dismissed_at,
            snoozed_until: self.snoozed_until,
        })
    }
}

impl From<&Alert> for AlertEntity {
    fn from(alert: &Alert) -> Self {
        Self {
            id: alert.id.to_string(),
            user_id: alert.user_id.to_string(),
            created_at: alert.created_at,
        }
    }
}
