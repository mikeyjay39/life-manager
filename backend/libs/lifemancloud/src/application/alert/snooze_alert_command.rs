use std::sync::Arc;

use backend_utils::{AppError, AppResult};
use chrono::NaiveDateTime;
use uuid::Uuid;

use crate::application::alert::alert_use_cases::AlertUseCases;
use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::lead_days::LeadDays;

const SNOOZE_TIME_NOT_FUTURE_MESSAGE: &str = "Select a snooze time in the future.";

pub struct SnoozeAlertCommand {
    alert_id: AlertId,
    user_id: Uuid,
    lead_days: LeadDays,
    /// UTC.
    until: NaiveDateTime,
    /// UTC.
    now: NaiveDateTime,
    use_cases: Arc<AlertUseCases>,
}

impl SnoozeAlertCommand {
    pub fn new(
        alert_id: AlertId,
        user_id: Uuid,
        lead_days: LeadDays,
        until: NaiveDateTime,
        now: NaiveDateTime,
        use_cases: Arc<AlertUseCases>,
    ) -> Self {
        Self {
            alert_id,
            user_id,
            lead_days,
            until,
            now,
            use_cases,
        }
    }

    pub async fn execute(self) -> AppResult<()> {
        if self.until <= self.now {
            return Err(AppError::Validation(
                SNOOZE_TIME_NOT_FUTURE_MESSAGE.to_string(),
            ));
        }
        let snoozed = self
            .use_cases
            .document_alert_repository
            .snooze(&self.alert_id, &self.user_id, self.lead_days, self.until)
            .await?;
        if !snoozed {
            return Err(AppError::NotFound);
        }
        Ok(())
    }
}
