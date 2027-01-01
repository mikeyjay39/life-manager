use std::error::Error;

use async_trait::async_trait;
use uuid::Uuid;

use crate::domain::document::Document;

/// The write path of a stored Document. Each call also keeps the Alert of the
/// Document correct, in the same transaction.
#[async_trait]
pub trait DocumentWriteModel: Send + Sync {
    /// Saves the Document. A new expire_date resets the Alert. A cleared
    /// expire_date deletes it.
    async fn update(&self, document: Document) -> Result<Document, Box<dyn Error>>;

    /// Deletes the Document and its Alert. True when the Document row was removed.
    async fn delete(&self, document_id: Uuid) -> Result<bool, Box<dyn Error>>;
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::application::document::document_repository::tests::DocumentCollection;

    /// In-memory `DocumentWriteModel` on the Documents of a `DocumentCollection`.
    pub(crate) struct InMemoryDocumentWriteModel(pub(crate) Arc<DocumentCollection>);

    #[async_trait]
    impl DocumentWriteModel for InMemoryDocumentWriteModel {
        async fn update(&self, document: Document) -> Result<Document, Box<dyn Error>> {
            self.0.update_document(document).await
        }

        async fn delete(&self, document_id: Uuid) -> Result<bool, Box<dyn Error>> {
            self.0.delete_document(document_id).await
        }
    }
}
