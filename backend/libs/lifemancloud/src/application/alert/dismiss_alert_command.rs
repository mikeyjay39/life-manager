use std::sync::Arc;

use backend_utils::{AppError, AppResult};
use chrono::NaiveDateTime;
use uuid::Uuid;

use crate::application::alert::alert_use_cases::AlertUseCases;
use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::lead_days::LeadDays;

pub struct DismissAlertCommand {
    alert_id: AlertId,
    user_id: Uuid,
    lead_days: LeadDays,
    /// UTC.
    now: NaiveDateTime,
    use_cases: Arc<AlertUseCases>,
}

impl DismissAlertCommand {
    pub fn new(
        alert_id: AlertId,
        user_id: Uuid,
        lead_days: LeadDays,
        now: NaiveDateTime,
        use_cases: Arc<AlertUseCases>,
    ) -> Self {
        Self {
            alert_id,
            user_id,
            lead_days,
            now,
            use_cases,
        }
    }

    pub async fn execute(self) -> AppResult<()> {
        let dismissed = self
            .use_cases
            .document_alert_repository
            .dismiss(&self.alert_id, &self.user_id, self.lead_days, self.now)
            .await?;
        if !dismissed {
            return Err(AppError::NotFound);
        }
        Ok(())
    }
}
