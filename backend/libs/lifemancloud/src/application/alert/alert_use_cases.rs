use std::sync::Arc;

use backend_utils::{AppError, AppResult};
use uuid::Uuid;

use crate::application::alert::fired_alert_reader::FiredAlertReader;
use crate::domain::document::Document;
use crate::domain::{
    alert::document_alert_repository::DocumentAlertRepository,
    document::document_repository::DocumentRepository,
};

#[derive(Clone)]
pub struct AlertUseCases {
    /// Used only to check that the user owns the Document.
    pub document_repository: Arc<dyn DocumentRepository>,
    pub document_alert_repository: Arc<dyn DocumentAlertRepository>,
    pub fired_alert_reader: Arc<dyn FiredAlertReader>,
}

impl AlertUseCases {
    /// `NotFound` when the Document is absent or belongs to another user.
    pub(crate) async fn load_owned_document(
        &self,
        document_id: &Uuid,
        user_id: &Uuid,
    ) -> AppResult<Document> {
        self.document_repository
            .load_owned_document(document_id, user_id)
            .await
            .ok_or(AppError::NotFound)
    }
}
