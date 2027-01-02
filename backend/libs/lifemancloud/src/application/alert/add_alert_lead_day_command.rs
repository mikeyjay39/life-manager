use std::sync::Arc;

use backend_utils::{AppError, AppResult};
use chrono::NaiveDateTime;
use uuid::Uuid;

use crate::application::alert::alert_use_cases::AlertUseCases;
use crate::domain::alert::alert::Alert;
use crate::domain::alert::lead_days::LeadDays;

const PAST_REMINDER_MESSAGE: &str = "This reminder date is already past.";

pub struct AddAlertLeadDayCommand {
    document_id: Uuid,
    user_id: Uuid,
    lead_days: LeadDays,
    /// UTC.
    now: NaiveDateTime,
    use_cases: Arc<AlertUseCases>,
}

impl AddAlertLeadDayCommand {
    pub fn new(
        document_id: Uuid,
        user_id: Uuid,
        lead_days: LeadDays,
        now: NaiveDateTime,
        use_cases: Arc<AlertUseCases>,
    ) -> Self {
        Self {
            document_id,
            user_id,
            lead_days,
            now,
            use_cases,
        }
    }

    /// Returns the Alert with the lead day. `NotFound` when alerts are off.
    pub async fn execute(self) -> AppResult<Alert> {
        let lead_days = self.lead_days;
        let repository = &self.use_cases.document_alert_repository;
        let (document, alert) = tokio::join!(
            self.use_cases
                .load_owned_document(&self.document_id, &self.user_id),
            // The error is converted here because `Box<dyn Error>` is not `Send`.
            async {
                repository
                    .find_by_document(&self.document_id)
                    .await
                    .map_err(AppError::from)
            },
        );
        // The owner check is first: use the Alert only after it passes.
        let document = document?;
        let alert = alert?.ok_or(AppError::NotFound)?;
        // Before the date check: a repeated call must succeed, also after the
        // lead time passed.
        if alert
            .lead_days()
            .iter()
            .any(|row| row.lead_days == lead_days)
        {
            return Ok(alert);
        }
        let today = self.now.date();
        if document
            .expire_date
            .is_some_and(|expire_date| lead_days.due_on(expire_date.date()) < today)
        {
            return Err(AppError::Validation(PAST_REMINDER_MESSAGE.to_string()));
        }
        repository
            .add_lead_day(&self.document_id, lead_days)
            .await?
            .ok_or(AppError::NotFound)
    }
}
