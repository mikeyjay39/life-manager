use std::sync::Arc;

use backend_utils::AppResult;
use uuid::Uuid;

use crate::application::alert::alert_use_cases::AlertUseCases;
use crate::domain::alert::alert::Alert;

pub struct GetDocumentAlertsQuery {
    document_id: Uuid,
    user_id: Uuid,
    use_cases: Arc<AlertUseCases>,
}

impl GetDocumentAlertsQuery {
    pub fn new(document_id: Uuid, user_id: Uuid, use_cases: Arc<AlertUseCases>) -> Self {
        Self {
            document_id,
            user_id,
            use_cases,
        }
    }

    /// `None` when alerts are off for the Document.
    pub async fn execute(self) -> AppResult<Option<Alert>> {
        self.use_cases
            .load_owned_document(&self.document_id, &self.user_id)
            .await?;
        Ok(self
            .use_cases
            .document_alert_repository
            .find_by_document(&self.document_id)
            .await?)
    }
}
