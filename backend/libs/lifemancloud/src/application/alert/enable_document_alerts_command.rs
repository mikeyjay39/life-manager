use std::sync::Arc;

use backend_utils::{AppError, AppResult};
use chrono::{NaiveDate, NaiveDateTime};
use uuid::Uuid;

use crate::application::alert::alert_use_cases::AlertUseCases;
use crate::domain::alert::alert::Alert;
use crate::domain::alert::alert_error::AlertError;
use crate::domain::alert::lead_days::{DEFAULT_LEAD_DAYS, LeadDays};

const NO_EXPIRE_DATE_MESSAGE: &str = "Set an expiry date before you turn on alerts.";
const TOO_CLOSE_MESSAGE: &str = "The expiry date is too close for these reminders.";

pub struct EnableDocumentAlertsCommand {
    document_id: Uuid,
    user_id: Uuid,
    requested_lead_days: Option<Vec<LeadDays>>,
    /// UTC.
    now: NaiveDateTime,
    use_cases: Arc<AlertUseCases>,
}

impl EnableDocumentAlertsCommand {
    pub fn new(
        document_id: Uuid,
        user_id: Uuid,
        requested_lead_days: Option<Vec<LeadDays>>,
        now: NaiveDateTime,
        use_cases: Arc<AlertUseCases>,
    ) -> Self {
        Self {
            document_id,
            user_id,
            requested_lead_days,
            now,
            use_cases,
        }
    }

    /// Returns the Alert of the Document. Creates it when the Document has none.
    pub async fn execute(self) -> AppResult<Alert> {
        let (document, existing) = tokio::join!(
            self.use_cases
                .document_repository
                .load_owned_document(&self.document_id, &self.user_id),
            // The error is converted here because `Box<dyn Error>` is not `Send`.
            async {
                self.use_cases
                    .document_alert_repository
                    .find_by_document(&self.document_id)
                    .await
                    .map_err(AppError::from)
            },
        );
        let Some(document) = document else {
            return Err(AppError::NotFound);
        };
        // Before the date checks: a repeated call must succeed, also after
        // some lead times of the Alert passed.
        if let Some(existing) = existing? {
            return Ok(existing);
        }
        let Some(expire_date) = document.expire_date else {
            return Err(AppError::Validation(NO_EXPIRE_DATE_MESSAGE.to_string()));
        };

        let alert = self.new_upcoming_alert(expire_date.date())?;
        Ok(self
            .use_cases
            .document_alert_repository
            .enable(&self.document_id, alert)
            .await?)
    }

    /// An Alert with the requested lead times that are not past.
    fn new_upcoming_alert(&self, expire_on: NaiveDate) -> AppResult<Alert> {
        let requested = self
            .requested_lead_days
            .as_deref()
            .unwrap_or(&DEFAULT_LEAD_DAYS);
        // Checks the whole request, also the lead times that are past.
        let requested = Alert::new(self.user_id, self.now, requested).map_err(validation_error)?;
        let upcoming: Vec<LeadDays> = requested
            .lead_days()
            .iter()
            .map(|row| row.lead_days)
            .filter(|lead_days| lead_days.due_on(expire_on) >= self.now.date())
            .collect();
        if upcoming.is_empty() {
            return Err(AppError::Validation(TOO_CLOSE_MESSAGE.to_string()));
        }
        Alert::new(self.user_id, self.now, &upcoming).map_err(validation_error)
    }
}

fn validation_error(error: AlertError) -> AppError {
    AppError::Validation(error.to_string())
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDateTime, TimeDelta};

    use super::*;
    use crate::application::alert::document_alert_repository::tests::DocumentAlertCollection;
    use crate::application::document::document_repository::DocumentRepository;
    use crate::application::document::document_repository::tests::DocumentCollection;
    use crate::domain::document::Document;

    fn now() -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
    }

    fn lead(days: i32) -> LeadDays {
        LeadDays::try_new(days).unwrap()
    }

    struct Given {
        use_cases: Arc<AlertUseCases>,
        alerts: Arc<DocumentAlertCollection>,
        document_id: Uuid,
        user_id: Uuid,
    }

    impl Given {
        /// A Document that expires `expires_in_days` after today.
        async fn document(expires_in_days: Option<i64>) -> Self {
            let user_id = Uuid::new_v4();
            let mut document = Document::new("Passport", "content", user_id);
            document.expire_date = expires_in_days.map(|days| {
                // Midnight, as the form stores it: earlier than the clock time.
                (now().date() + TimeDelta::days(days))
                    .and_hms_opt(0, 0, 0)
                    .unwrap()
            });
            let document_id = document.id;
            let documents = DocumentCollection::new();
            documents.save_document(document).await.expect("save");
            let alerts = Arc::new(DocumentAlertCollection::default());
            let use_cases = Arc::new(AlertUseCases {
                document_repository: Arc::new(documents),
                document_alert_repository: alerts.clone(),
            });
            Self {
                use_cases,
                alerts,
                document_id,
                user_id,
            }
        }

        async fn enable_as(&self, user_id: Uuid, lead_days: Option<Vec<i32>>) -> AppResult<Alert> {
            EnableDocumentAlertsCommand::new(
                self.document_id,
                user_id,
                lead_days.map(|days| days.into_iter().map(lead).collect()),
                now(),
                self.use_cases.clone(),
            )
            .execute()
            .await
        }

        async fn enable(&self, lead_days: Option<Vec<i32>>) -> AppResult<Alert> {
            self.enable_as(self.user_id, lead_days).await
        }

        async fn alert_count(&self) -> usize {
            self.alerts.alerts.lock().await.len()
        }
    }

    fn lead_days_of(alert: &Alert) -> Vec<i32> {
        alert
            .lead_days()
            .iter()
            .map(|row| row.lead_days.value())
            .collect()
    }

    fn validation_message(result: AppResult<Alert>) -> String {
        match result {
            Err(AppError::Validation(message)) => message,
            other => panic!("expected a validation error, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn given_document_expiring_in_100_days_when_enabled_then_has_default_lead_days() {
        let given = Given::document(Some(100)).await;

        let alert = given.enable(None).await.expect("enable");

        assert_eq!(lead_days_of(&alert), vec![90, 60, 30, 7, 1]);
        assert_eq!(alert.user_id, given.user_id);
        assert_eq!(alert.created_at, now());
        assert_eq!(given.alert_count().await, 1);
    }

    #[tokio::test]
    async fn given_document_expiring_in_20_days_when_enabled_then_drops_past_lead_days() {
        let given = Given::document(Some(20)).await;

        let alert = given.enable(None).await.expect("enable");

        assert_eq!(lead_days_of(&alert), vec![7, 1]);
    }

    #[tokio::test]
    async fn given_document_expiring_in_30_days_when_enabled_then_keeps_lead_day_due_today() {
        let given = Given::document(Some(30)).await;

        let alert = given.enable(None).await.expect("enable");

        assert_eq!(lead_days_of(&alert), vec![30, 7, 1]);
    }

    #[tokio::test]
    async fn given_document_without_expire_date_when_enabled_then_validation_and_no_alert() {
        let given = Given::document(None).await;

        let message = validation_message(given.enable(None).await);

        assert_eq!(message, "Set an expiry date before you turn on alerts.");
        assert_eq!(given.alert_count().await, 0);
    }

    #[tokio::test]
    async fn given_every_lead_day_past_when_enabled_then_validation_and_no_alert() {
        let given = Given::document(Some(20)).await;

        let message = validation_message(given.enable(Some(vec![90, 30])).await);

        assert_eq!(message, "The expiry date is too close for these reminders.");
        assert_eq!(given.alert_count().await, 0);
    }

    #[tokio::test]
    async fn given_custom_lead_days_when_enabled_then_uses_them() {
        let given = Given::document(Some(100)).await;

        let alert = given.enable(Some(vec![3, 14])).await.expect("enable");

        assert_eq!(lead_days_of(&alert), vec![14, 3]);
    }

    #[tokio::test]
    async fn given_invalid_lead_days_when_enabled_then_validation_and_no_alert() {
        // The last case holds only past lead days, which are still checked.
        for lead_days in [vec![30, 30], vec![], vec![90, 90]] {
            let given = Given::document(Some(20)).await;

            let message = validation_message(given.enable(Some(lead_days.clone())).await);

            assert_ne!(
                message, "The expiry date is too close for these reminders.",
                "{lead_days:?}"
            );
            assert_eq!(given.alert_count().await, 0);
        }
    }

    #[tokio::test]
    async fn given_enabled_alert_when_enabled_again_then_returns_the_existing_alert() {
        let given = Given::document(Some(100)).await;
        let first = given.enable(None).await.expect("first");

        let second = given.enable(Some(vec![5])).await.expect("second");

        assert_eq!(second, first);
        assert_eq!(given.alert_count().await, 1);
    }

    #[tokio::test]
    async fn given_document_of_another_user_when_enabled_then_not_found() {
        let given = Given::document(Some(100)).await;

        let result = given.enable_as(Uuid::new_v4(), None).await;

        assert!(matches!(result, Err(AppError::NotFound)));
        assert_eq!(given.alert_count().await, 0);
    }
}
