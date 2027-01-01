use std::error::Error;
use std::sync::Arc;

use async_trait::async_trait;
use chrono::NaiveDateTime;
use deadpool_diesel::sqlite::Pool;
use diesel::{ExpressionMethods, QueryDsl, QueryResult, RunQueryDsl, SqliteConnection};
use uuid::Uuid;

use crate::application::document::document_write_model::DocumentWriteModel;
use crate::domain::alert::expiry_change::ExpiryChange;
use crate::domain::document::Document;
use crate::infrastructure::alert::document_alert_orm_collection::{
    delete_alert_of_document, reset_alert_of_document,
};
use crate::infrastructure::document::document_orm_collection::{
    document_with_saved_dates, update_document_row,
};
use crate::schema::documents;

/// SQLite adapter for `DocumentWriteModel`: one transaction per call.
#[derive(Clone)]
pub struct DocumentOrmWriteModel {
    pub pool: Arc<Pool>,
}

impl DocumentOrmWriteModel {
    pub fn new(pool: Arc<Pool>) -> Self {
        Self { pool }
    }

    /// IMMEDIATE takes the write lock first, so a concurrent enable or save
    /// cannot change the rows between the statements.
    async fn in_write_transaction<T: Send + 'static>(
        &self,
        query: impl FnOnce(&mut SqliteConnection) -> QueryResult<T> + Send + 'static,
    ) -> Result<T, Box<dyn Error>> {
        let conn = self.pool.get().await?;
        Ok(conn
            .interact(|conn| conn.immediate_transaction(query))
            .await??)
    }
}

#[async_trait]
impl DocumentWriteModel for DocumentOrmWriteModel {
    async fn update(&self, document: Document) -> Result<Document, Box<dyn Error>> {
        let document_for_update = document.clone();
        let saved_doc = self
            .in_write_transaction(move |conn| {
                // Read in this transaction: another save can have changed the date
                // after the caller loaded the Document.
                let stored_expiry = documents::table
                    .filter(documents::id.eq(document_for_update.id.to_string()))
                    .select(documents::expire_date)
                    .first::<Option<NaiveDateTime>>(conn)?;
                let saved_doc = update_document_row(conn, &document_for_update)?;
                match ExpiryChange::between(stored_expiry, document_for_update.expire_date) {
                    ExpiryChange::Unchanged => {}
                    ExpiryChange::Renewed => reset_alert_of_document(conn, &saved_doc.id)?,
                    ExpiryChange::Cleared => {
                        delete_alert_of_document(conn, &saved_doc.id)?;
                    }
                }
                Ok(saved_doc)
            })
            .await?;
        Ok(document_with_saved_dates(&document, &saved_doc))
    }

    async fn delete(&self, document_id: Uuid) -> Result<bool, Box<dyn Error>> {
        let document_id = document_id.to_string();
        let documents_removed = self
            .in_write_transaction(move |conn| {
                // The Alert first: the Document delete cascades to the link,
                // and then nothing points to the Alert.
                delete_alert_of_document(conn, &document_id)?;
                diesel::delete(documents::table.filter(documents::id.eq(&document_id)))
                    .execute(conn)
            })
            .await?;
        Ok(documents_removed > 0)
    }
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDate, NaiveDateTime};

    use super::*;
    use crate::application::alert::document_alert_repository::DocumentAlertRepository;
    use crate::application::document::document_repository::DocumentRepository;
    use crate::application::document::update_document_command::UpdateDocumentCommand;
    use crate::domain::alert::alert::Alert;
    use crate::domain::alert::alert_lead_day::LeadDayState;
    use crate::domain::alert::delivery_channel::DeliveryChannel;
    use crate::domain::alert::lead_days::LeadDays;
    use crate::domain::document::uploaded_document_input::UploadedDocumentInput;
    use crate::infrastructure::alert::alert_orm_collection::insert_alert_delivery;
    use crate::infrastructure::alert::document_alert_orm_collection::DocumentAlertOrmCollection;
    use crate::infrastructure::document::document_orm_collection::DocumentOrmCollection;
    use crate::infrastructure::shared::sqlite_test_support::{
        TestDatabase, count_rows, migrated_test_database,
    };

    const ALERT_TABLES: [&str; 4] = [
        "alerts",
        "document_alerts",
        "alert_lead_days",
        "alert_deliveries",
    ];

    fn at(month: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2027, month, 1)
            .unwrap()
            .and_hms_opt(0, 0, 0)
            .unwrap()
    }

    /// A Document with an Alert whose 30-day reminder was sent by email.
    struct Given {
        database: TestDatabase,
        document: Document,
        fired_alert: Alert,
    }

    impl Given {
        async fn fired_alert() -> Self {
            let database = migrated_test_database().await;
            let mut document = Document::new("Passport", "content", Uuid::new_v4());
            document.expire_date = Some(at(3));
            let document = DocumentOrmCollection::new(database.pool.clone())
                .save_document(document)
                .await
                .expect("save document");
            let lead_days = [30, 7].map(|days| LeadDays::try_new(days).unwrap());
            let alerts = DocumentAlertOrmCollection::new(database.pool.clone());
            let alert = alerts
                .enable(
                    &document.id,
                    Alert::new(document.user_id, at(1), &lead_days).unwrap(),
                )
                .await
                .expect("enable");
            let alert_id = alert.id.to_string();
            run_on_connection(&database, move |conn| {
                diesel::sql_query(
                    "UPDATE alert_lead_days SET fired_at = '2027-01-30 00:00:00', \
                     dismissed_at = '2027-01-31 00:00:00', \
                     snoozed_until = '2027-02-01 00:00:00' WHERE lead_days = 30",
                )
                .execute(conn)?;
                insert_alert_delivery(conn, &alert_id, lead_days[0], DeliveryChannel::Email, at(1))
            })
            .await;
            let fired_alert = alerts
                .find_by_document(&document.id)
                .await
                .expect("find")
                .expect("alert");
            Self {
                database,
                document,
                fired_alert,
            }
        }

        fn write_model(&self) -> DocumentOrmWriteModel {
            DocumentOrmWriteModel::new(self.database.pool.clone())
        }

        /// Runs the update use case on the SQLite adapters.
        async fn update(&self, title: &str, expire_date: Option<NaiveDateTime>) -> bool {
            let input = UploadedDocumentInput::new(
                title.to_string(),
                None,
                Vec::new(),
                self.document.user_id,
                Vec::new(),
                None,
                None,
                expire_date,
                None,
            );
            UpdateDocumentCommand::new(
                self.document.id,
                input,
                Arc::new(DocumentOrmCollection::new(self.database.pool.clone())),
                Arc::new(self.write_model()),
            )
            .execute()
            .await
            .is_ok()
        }

        async fn stored_alert(&self) -> Option<Alert> {
            DocumentAlertOrmCollection::new(self.database.pool.clone())
                .find_by_document(&self.document.id)
                .await
                .expect("find")
        }

        async fn stored_document(&self) -> Document {
            DocumentOrmCollection::new(self.database.pool.clone())
                .get_document(&self.document.id)
                .await
                .expect("document")
        }

        async fn deliveries(&self) -> i64 {
            count_rows(&self.database.pool, "alert_deliveries").await
        }
    }

    async fn run_on_connection(
        database: &TestDatabase,
        query: impl FnOnce(&mut SqliteConnection) -> QueryResult<()> + Send + 'static,
    ) {
        let conn = database.pool.get().await.unwrap();
        conn.interact(query).await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn given_fired_alert_when_expiry_date_renewed_then_state_and_deliveries_reset() {
        let given = Given::fired_alert().await;

        assert!(given.update("Passport", Some(at(9))).await);

        let alert = given.stored_alert().await.expect("alert stays");
        assert_eq!(alert.id, given.fired_alert.id);
        assert_eq!(alert.lead_days().len(), 2);
        assert!(
            alert
                .lead_days()
                .iter()
                .all(|row| row.state(at(8)) == LeadDayState::Pending
                    && row.snoozed_until.is_none())
        );
        assert_eq!(given.deliveries().await, 0);
        assert_eq!(given.stored_document().await.expire_date, Some(at(9)));
    }

    #[tokio::test]
    async fn given_fired_alert_when_only_title_updated_then_state_and_deliveries_stay() {
        let given = Given::fired_alert().await;

        assert!(given.update("Renamed", Some(at(3))).await);

        assert_eq!(given.stored_alert().await, Some(given.fired_alert.clone()));
        assert_eq!(given.deliveries().await, 1);
        assert_eq!(given.stored_document().await.title, "Renamed");
    }

    #[tokio::test]
    async fn given_alert_when_expiry_date_cleared_then_every_alert_row_is_deleted() {
        let given = Given::fired_alert().await;

        assert!(given.update("Passport", None).await);

        for table in ALERT_TABLES {
            assert_eq!(count_rows(&given.database.pool, table).await, 0, "{table}");
        }
        assert_eq!(given.stored_document().await.expire_date, None);
    }

    #[tokio::test]
    async fn given_alert_when_document_deleted_then_every_alert_row_is_deleted() {
        let given = Given::fired_alert().await;

        assert!(given.write_model().delete(given.document.id).await.unwrap());

        for table in ALERT_TABLES {
            assert_eq!(count_rows(&given.database.pool, table).await, 0, "{table}");
        }
        assert_eq!(count_rows(&given.database.pool, "documents").await, 0);
        assert!(!given.write_model().delete(given.document.id).await.unwrap());
    }

    #[tokio::test]
    async fn given_missing_document_when_expiry_updated_then_fails_and_alerts_stay() {
        let given = Given::fired_alert().await;
        let missing = Document::new("Missing", "content", given.document.user_id);

        let result = given.write_model().update(missing).await;

        assert!(result.is_err());
        assert_eq!(given.stored_alert().await, Some(given.fired_alert.clone()));
        assert_eq!(given.deliveries().await, 1);
    }

    #[tokio::test]
    async fn given_failing_alert_reset_when_expiry_updated_then_nothing_changes() {
        let given = Given::fired_alert().await;
        run_on_connection(&given.database, |conn| {
            diesel::sql_query(
                "CREATE TRIGGER fail_reset BEFORE UPDATE OF fired_at ON alert_lead_days \
                 BEGIN SELECT RAISE(ABORT, 'forced failure'); END",
            )
            .execute(conn)?;
            Ok(())
        })
        .await;

        assert!(!given.update("Renamed", Some(at(9))).await);

        let document = given.stored_document().await;
        assert_eq!(document.title, "Passport");
        assert_eq!(document.expire_date, Some(at(3)));
        assert_eq!(given.stored_alert().await, Some(given.fired_alert.clone()));
        assert_eq!(given.deliveries().await, 1);
    }

    #[tokio::test]
    async fn given_date_changed_by_another_save_when_updated_then_compares_with_the_stored_date() {
        let given = Given::fired_alert().await;
        run_on_connection(&given.database, |conn| {
            diesel::sql_query("UPDATE documents SET expire_date = '2027-09-01 00:00:00'")
                .execute(conn)?;
            Ok(())
        })
        .await;

        // The caller still holds the date from before the other save.
        given
            .write_model()
            .update(given.document.clone())
            .await
            .expect("update");

        assert_eq!(given.deliveries().await, 0);
        assert_eq!(given.stored_document().await.expire_date, Some(at(3)));
    }
}
