use std::sync::Arc;

use crate::application::{
    alert::{clock::Clock, document_alert_repository::DocumentAlertRepository},
    document::document_repository::DocumentRepository,
};

#[derive(Clone)]
pub struct AlertUseCases {
    /// Used only to check that the user owns the Document.
    pub document_repository: Arc<dyn DocumentRepository>,
    pub document_alert_repository: Arc<dyn DocumentAlertRepository>,
    pub clock: Arc<dyn Clock>,
}
