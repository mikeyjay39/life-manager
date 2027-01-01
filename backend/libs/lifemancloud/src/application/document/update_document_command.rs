use std::sync::Arc;

use backend_utils::{AppError, AppResult};
use uuid::Uuid;

use crate::{
    application::document::{
        document_repository::DocumentRepository, document_write_model::DocumentWriteModel,
    },
    domain::{document::Document, document::uploaded_document_input::UploadedDocumentInput},
};

pub struct UpdateDocumentCommand {
    document_id: Uuid,
    uploaded_document_input: UploadedDocumentInput,
    document_repository: Arc<dyn DocumentRepository>,
    document_write_model: Arc<dyn DocumentWriteModel>,
}

impl UpdateDocumentCommand {
    pub fn new(
        document_id: Uuid,
        uploaded_document_input: UploadedDocumentInput,
        document_repository: Arc<dyn DocumentRepository>,
        document_write_model: Arc<dyn DocumentWriteModel>,
    ) -> Self {
        Self {
            document_id,
            uploaded_document_input,
            document_repository,
            document_write_model,
        }
    }

    /// Applies the submitted metadata to the owned Document. Uploaded file bytes are ignored.
    pub async fn execute(self) -> AppResult<Document> {
        tracing::info!("Received update for document ID: {}", self.document_id);
        let Some(existing) = self
            .document_repository
            .load_owned_document(&self.document_id, &self.uploaded_document_input.user_id)
            .await
        else {
            return Err(AppError::NotFound);
        };

        let input = self.uploaded_document_input;
        let mut document = existing;
        document.apply_metadata_update(
            &input.title,
            input.content.as_deref().unwrap_or(""),
            input.tags,
            input.issued_date,
            input.expire_date,
        );
        if let Some(storage) = input.storage {
            document.storage = Some(storage);
        }
        document.print_details();

        let saved = self.document_write_model.update(document).await;
        match saved {
            Err(e) => {
                tracing::error!("Error updating document: {}", e);
                Err(AppError::from(e))
            }
            Ok(saved_doc) => {
                tracing::info!("Document updated: {:?}", saved_doc.title);
                Ok(saved_doc)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;
    use crate::application::document::document_repository::tests::DocumentCollection;
    use crate::application::document::document_write_model::tests::InMemoryDocumentWriteModel;

    /// A stored Document and the result of one update by `user_id`.
    async fn update_as(user_id: Option<Uuid>) -> AppResult<Document> {
        let document = Document::new("Passport", "content", Uuid::new_v4());
        let document_id = document.id;
        let user_id = user_id.unwrap_or(document.user_id);
        let documents = Arc::new(DocumentCollection::new());
        documents.save_document(document).await.expect("save");
        let input = UploadedDocumentInput::new(
            "New title".to_string(),
            None,
            Vec::new(),
            user_id,
            Vec::new(),
            None,
            None,
            NaiveDate::from_ymd_opt(2027, 3, 1).and_then(|date| date.and_hms_opt(0, 0, 0)),
            None,
        );
        UpdateDocumentCommand::new(
            document_id,
            input,
            documents.clone(),
            Arc::new(InMemoryDocumentWriteModel(documents)),
        )
        .execute()
        .await
    }

    #[tokio::test]
    async fn given_owned_document_when_updated_then_saves_the_submitted_fields() {
        let saved = update_as(None).await.expect("update");

        assert_eq!(saved.title, "New title");
        assert!(saved.expire_date.is_some());
    }

    #[tokio::test]
    async fn given_document_of_another_user_when_updated_then_not_found() {
        let result = update_as(Some(Uuid::new_v4())).await;

        assert!(matches!(result, Err(AppError::NotFound)));
    }
}
