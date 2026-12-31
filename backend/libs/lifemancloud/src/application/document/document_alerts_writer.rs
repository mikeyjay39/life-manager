use std::error::Error;

use async_trait::async_trait;
use uuid::Uuid;

use crate::domain::document::Document;

/// Writes a Document and its Alert in one transaction.
#[async_trait]
pub trait DocumentAlertsWriter: Send + Sync {
    /// Saves the Document. A new expire_date resets the Alert. No expire_date deletes it.
    async fn update_expiry(&self, document: Document) -> Result<Document, Box<dyn Error>>;

    /// Deletes the Document and its Alert. True when the Document row was removed.
    async fn delete_document(&self, document_id: Uuid) -> Result<bool, Box<dyn Error>>;
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::Arc;

    use tokio::sync::Mutex;

    use super::*;
    use crate::application::document::document_repository::DocumentRepository;
    use crate::application::document::document_repository::tests::DocumentCollection;

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(crate) enum WriterCall {
        UpdateExpiry(Uuid),
        DeleteDocument(Uuid),
    }

    /// In-memory `DocumentAlertsWriter` that records its calls.
    pub(crate) struct RecordingDocumentAlertsWriter {
        documents: Arc<DocumentCollection>,
        pub(crate) calls: Mutex<Vec<WriterCall>>,
    }

    impl RecordingDocumentAlertsWriter {
        pub(crate) fn new(documents: Arc<DocumentCollection>) -> Self {
            Self {
                documents,
                calls: Mutex::new(Vec::new()),
            }
        }
    }

    #[async_trait]
    impl DocumentAlertsWriter for RecordingDocumentAlertsWriter {
        async fn update_expiry(&self, document: Document) -> Result<Document, Box<dyn Error>> {
            self.calls
                .lock()
                .await
                .push(WriterCall::UpdateExpiry(document.id));
            self.documents.update_document(document).await
        }

        async fn delete_document(&self, document_id: Uuid) -> Result<bool, Box<dyn Error>> {
            self.calls
                .lock()
                .await
                .push(WriterCall::DeleteDocument(document_id));
            self.documents.delete_document(document_id).await
        }
    }
}
