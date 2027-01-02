use std::sync::Arc;

use backend_utils::AppResult;
use chrono::{NaiveDate, NaiveDateTime};
use uuid::Uuid;

use crate::application::alert::alert_use_cases::AlertUseCases;
use crate::application::alert::fired_alert::FiredAlert;

pub struct ListFiredAlertsQuery {
    user_id: Uuid,
    /// UTC.
    now: NaiveDateTime,
    use_cases: Arc<AlertUseCases>,
}

/// The fired Alerts and the date that their `days_left` counts from.
pub struct FiredAlerts {
    pub today: NaiveDate,
    pub items: Vec<FiredAlert>,
}

impl ListFiredAlertsQuery {
    pub fn new(user_id: Uuid, now: NaiveDateTime, use_cases: Arc<AlertUseCases>) -> Self {
        Self {
            user_id,
            now,
            use_cases,
        }
    }

    pub async fn execute(self) -> AppResult<FiredAlerts> {
        let items = self
            .use_cases
            .document_alert_repository
            .list_fired(&self.user_id, self.now)
            .await?;
        Ok(FiredAlerts {
            today: self.now.date(),
            items,
        })
    }
}
