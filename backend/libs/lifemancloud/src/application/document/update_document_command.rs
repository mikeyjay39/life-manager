use std::sync::Arc;

use backend_utils::{AppError, AppResult};
use uuid::Uuid;

use crate::{
    application::document::{
        document_alerts_writer::DocumentAlertsWriter, document_repository::DocumentRepository,
    },
    domain::{document::Document, document::uploaded_document_input::UploadedDocumentInput},
};

pub struct UpdateDocumentCommand {
    document_id: Uuid,
    uploaded_document_input: UploadedDocumentInput,
    document_repository: Arc<dyn DocumentRepository>,
    document_alerts_writer: Arc<dyn DocumentAlertsWriter>,
}

impl UpdateDocumentCommand {
    pub fn new(
        document_id: Uuid,
        uploaded_document_input: UploadedDocumentInput,
        document_repository: Arc<dyn DocumentRepository>,
        document_alerts_writer: Arc<dyn DocumentAlertsWriter>,
    ) -> Self {
        Self {
            document_id,
            uploaded_document_input,
            document_repository,
            document_alerts_writer,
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
        let previous_expiry = existing.expire_date.map(|expire_date| expire_date.date());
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

        // Only a new date touches the Alert: its reminders are for one date.
        let expiry_changed =
            document.expire_date.map(|expire_date| expire_date.date()) != previous_expiry;
        let saved = if expiry_changed {
            self.document_alerts_writer.update_expiry(document).await
        } else {
            self.document_repository.update_document(document).await
        };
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
    use chrono::{NaiveDate, NaiveDateTime};

    use super::*;
    use crate::application::document::document_alerts_writer::tests::{
        RecordingDocumentAlertsWriter, WriterCall,
    };
    use crate::application::document::document_repository::tests::DocumentCollection;

    fn at(month: u32, hour: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2027, month, 1)
            .unwrap()
            .and_hms_opt(hour, 0, 0)
            .unwrap()
    }

    /// The writer calls of one update from `old_expiry` to `new_expiry`.
    async fn writer_calls(
        old_expiry: Option<NaiveDateTime>,
        new_expiry: Option<NaiveDateTime>,
    ) -> (Uuid, Vec<WriterCall>) {
        let user_id = Uuid::new_v4();
        let mut document = Document::new("Passport", "content", user_id);
        document.expire_date = old_expiry;
        let document_id = document.id;
        let documents = Arc::new(DocumentCollection::new());
        documents.save_document(document).await.expect("save");
        let writer = Arc::new(RecordingDocumentAlertsWriter::new(documents.clone()));
        let input = UploadedDocumentInput::new(
            "New title".to_string(),
            None,
            Vec::new(),
            user_id,
            Vec::new(),
            None,
            None,
            new_expiry,
            None,
        );

        let saved = UpdateDocumentCommand::new(document_id, input, documents, writer.clone())
            .execute()
            .await
            .expect("update");

        assert_eq!(saved.title, "New title");
        assert_eq!(saved.expire_date, new_expiry);
        let calls = writer.calls.lock().await.clone();
        (document_id, calls)
    }

    #[tokio::test]
    async fn given_new_expiry_date_when_updated_then_writes_through_the_alerts_writer() {
        for (old_expiry, new_expiry) in [
            (Some(at(3, 0)), Some(at(4, 0))),
            (Some(at(3, 0)), None),
            (None, Some(at(3, 0))),
        ] {
            let (document_id, calls) = writer_calls(old_expiry, new_expiry).await;

            assert_eq!(calls, vec![WriterCall::UpdateExpiry(document_id)]);
        }
    }

    #[tokio::test]
    async fn given_same_expiry_date_when_updated_then_leaves_the_alert_alone() {
        for (old_expiry, new_expiry) in [
            (Some(at(3, 0)), Some(at(3, 0))),
            (Some(at(3, 0)), Some(at(3, 15))),
            (None, None),
        ] {
            let (_, calls) = writer_calls(old_expiry, new_expiry).await;

            assert_eq!(calls, Vec::new());
        }
    }
}
