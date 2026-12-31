use std::sync::Arc;

use backend_utils::{AppError, AppResult};
use uuid::Uuid;

use crate::application::alert::alert_use_cases::AlertUseCases;

pub struct DisableDocumentAlertsCommand {
    document_id: Uuid,
    user_id: Uuid,
    use_cases: Arc<AlertUseCases>,
}

impl DisableDocumentAlertsCommand {
    pub fn new(document_id: Uuid, user_id: Uuid, use_cases: Arc<AlertUseCases>) -> Self {
        Self {
            document_id,
            user_id,
            use_cases,
        }
    }

    /// Removes the Alert of the Document. No Alert is not an error.
    pub async fn execute(self) -> AppResult<()> {
        if self
            .use_cases
            .document_repository
            .load_owned_document(&self.document_id, &self.user_id)
            .await
            .is_none()
        {
            return Err(AppError::NotFound);
        }
        let removed = self
            .use_cases
            .document_alert_repository
            .disable(&self.document_id)
            .await?;
        tracing::info!(
            "Alerts off for document {}; alert removed: {removed}",
            self.document_id
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;
    use crate::application::alert::clock::tests::FixedClock;
    use crate::application::alert::document_alert_repository::DocumentAlertRepository;
    use crate::application::alert::document_alert_repository::tests::DocumentAlertCollection;
    use crate::application::document::document_repository::DocumentRepository;
    use crate::application::document::document_repository::tests::DocumentCollection;
    use crate::domain::alert::alert::Alert;
    use crate::domain::alert::lead_days::LeadDays;
    use crate::domain::document::Document;

    struct Given {
        use_cases: Arc<AlertUseCases>,
        alerts: Arc<DocumentAlertCollection>,
        document_id: Uuid,
        user_id: Uuid,
    }

    impl Given {
        async fn document() -> Self {
            let user_id = Uuid::new_v4();
            let document = Document::new("Passport", "content", user_id);
            let document_id = document.id;
            let documents = DocumentCollection::new();
            documents.save_document(document).await.expect("save");
            let alerts = Arc::new(DocumentAlertCollection::default());
            let now = NaiveDate::from_ymd_opt(2026, 12, 31)
                .unwrap()
                .and_hms_opt(12, 0, 0)
                .unwrap();
            let use_cases = Arc::new(AlertUseCases {
                document_repository: Arc::new(documents),
                document_alert_repository: alerts.clone(),
                clock: Arc::new(FixedClock(now)),
            });
            Self {
                use_cases,
                alerts,
                document_id,
                user_id,
            }
        }

        async fn with_alert() -> Self {
            let given = Self::document().await;
            let alert = Alert::new(
                given.user_id,
                given.use_cases.clock.now(),
                &[LeadDays::try_new(7).unwrap()],
            )
            .unwrap();
            given
                .alerts
                .enable(&given.document_id, alert)
                .await
                .expect("enable");
            given
        }

        async fn disable_as(&self, user_id: Uuid) -> AppResult<()> {
            DisableDocumentAlertsCommand::new(self.document_id, user_id, self.use_cases.clone())
                .execute()
                .await
        }

        async fn alert_count(&self) -> usize {
            self.alerts.alerts.lock().await.len()
        }
    }

    #[tokio::test]
    async fn given_enabled_alert_when_disabled_then_alert_is_removed() {
        let given = Given::with_alert().await;

        given.disable_as(given.user_id).await.expect("disable");

        assert_eq!(given.alert_count().await, 0);
    }

    #[tokio::test]
    async fn given_no_alert_when_disabled_then_is_ok() {
        let given = Given::document().await;

        assert!(given.disable_as(given.user_id).await.is_ok());
    }

    #[tokio::test]
    async fn given_document_of_another_user_when_disabled_then_not_found_and_alert_stays() {
        let given = Given::with_alert().await;

        let result = given.disable_as(Uuid::new_v4()).await;

        assert!(matches!(result, Err(AppError::NotFound)));
        assert_eq!(given.alert_count().await, 1);
    }
}
