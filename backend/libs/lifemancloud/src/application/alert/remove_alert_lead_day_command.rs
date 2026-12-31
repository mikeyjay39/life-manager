use std::sync::Arc;

use backend_utils::{AppError, AppResult};
use uuid::Uuid;

use crate::application::alert::alert_use_cases::AlertUseCases;
use crate::application::alert::document_alert_repository::RemoveLeadDayOutcome;
use crate::domain::alert::alert::Alert;
use crate::domain::alert::lead_days::LeadDays;

pub struct RemoveAlertLeadDayCommand {
    document_id: Uuid,
    user_id: Uuid,
    lead_days: LeadDays,
    use_cases: Arc<AlertUseCases>,
}

impl RemoveAlertLeadDayCommand {
    pub fn new(
        document_id: Uuid,
        user_id: Uuid,
        lead_days: LeadDays,
        use_cases: Arc<AlertUseCases>,
    ) -> Self {
        Self {
            document_id,
            user_id,
            lead_days,
            use_cases,
        }
    }

    /// `None` when the lead day was the last one and alerts are off now.
    pub async fn execute(self) -> AppResult<Option<Alert>> {
        self.use_cases
            .load_owned_document(&self.document_id, &self.user_id)
            .await?;
        match self
            .use_cases
            .document_alert_repository
            .remove_lead_day(&self.document_id, self.lead_days)
            .await?
        {
            RemoveLeadDayOutcome::NotFound => Err(AppError::NotFound),
            RemoveLeadDayOutcome::Removed(alert) => Ok(Some(alert)),
            RemoveLeadDayOutcome::AlertDeleted => Ok(None),
        }
    }
}
