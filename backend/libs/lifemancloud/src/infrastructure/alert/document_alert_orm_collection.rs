use std::error::Error;
use std::sync::Arc;

use async_trait::async_trait;
use chrono::NaiveDateTime;
use deadpool_diesel::sqlite::Pool;
use diesel::{
    Connection, ExpressionMethods, OptionalExtension, QueryDsl, QueryResult, RunQueryDsl,
    SqliteConnection,
};
use uuid::Uuid;

use crate::application::alert::document_alert_repository::DocumentAlertRepository;
use crate::domain::alert::alert::Alert;
use crate::infrastructure::alert::alert_orm_collection::{insert_alert, load_alert};
use crate::schema::{alert_deliveries, alert_lead_days, alerts, document_alerts};

fn load_alert_of_document(
    conn: &mut SqliteConnection,
    document_id: &str,
) -> QueryResult<Option<Alert>> {
    let alert_id = document_alerts::table
        .filter(document_alerts::document_id.eq(document_id))
        .select(document_alerts::alert_id)
        .first::<String>(conn)
        .optional()?;
    match alert_id {
        Some(alert_id) => load_alert(conn, &alert_id),
        None => Ok(None),
    }
}

/// Makes each lead time pending again and removes its deliveries.
/// Callers own the transaction.
pub(in crate::infrastructure) fn reset_alert_of_document(
    conn: &mut SqliteConnection,
    document_id: &str,
) -> QueryResult<()> {
    let alert_id = document_alerts::table
        .filter(document_alerts::document_id.eq(document_id))
        .select(document_alerts::alert_id);
    diesel::delete(alert_deliveries::table.filter(alert_deliveries::alert_id.eq_any(alert_id)))
        .execute(conn)?;
    diesel::update(alert_lead_days::table.filter(alert_lead_days::alert_id.eq_any(alert_id)))
        .set((
            alert_lead_days::fired_at.eq(None::<NaiveDateTime>),
            alert_lead_days::dismissed_at.eq(None::<NaiveDateTime>),
            alert_lead_days::snoozed_until.eq(None::<NaiveDateTime>),
        ))
        .execute(conn)?;
    Ok(())
}

/// Deletes the Alert of the Document. The database cascades the delete to the
/// link, the lead days, and the deliveries. Returns the number of Alerts.
pub(in crate::infrastructure) fn delete_alert_of_document(
    conn: &mut SqliteConnection,
    document_id: &str,
) -> QueryResult<usize> {
    let alert_id = document_alerts::table
        .filter(document_alerts::document_id.eq(document_id))
        .select(document_alerts::alert_id);
    diesel::delete(alerts::table.filter(alerts::id.eq_any(alert_id))).execute(conn)
}

#[derive(Clone)]
pub struct DocumentAlertOrmCollection {
    pub pool: Arc<Pool>,
}

impl DocumentAlertOrmCollection {
    pub fn new(pool: Arc<Pool>) -> Self {
        Self { pool }
    }

    async fn interact<T: Send + 'static>(
        &self,
        query: impl FnOnce(&mut SqliteConnection) -> QueryResult<T> + Send + 'static,
    ) -> Result<T, Box<dyn Error>> {
        let conn = self.pool.get().await?;
        Ok(conn.interact(query).await??)
    }
}

#[async_trait]
impl DocumentAlertRepository for DocumentAlertOrmCollection {
    async fn find_by_document(&self, document_id: &Uuid) -> Result<Option<Alert>, Box<dyn Error>> {
        let document_id = document_id.to_string();
        // One transaction, so a concurrent delete cannot split the reads.
        self.interact(move |conn| {
            conn.transaction(|conn| load_alert_of_document(conn, &document_id))
        })
        .await
    }

    async fn enable(&self, document_id: &Uuid, alert: Alert) -> Result<Alert, Box<dyn Error>> {
        let document_id = document_id.to_string();
        // IMMEDIATE takes the write lock before the read, so two calls cannot
        // both find no link. UNIQUE(document_id) is the last guard.
        self.interact(move |conn| {
            conn.immediate_transaction(|conn| {
                if let Some(existing) = load_alert_of_document(conn, &document_id)? {
                    return Ok(existing);
                }
                insert_alert(conn, &alert)?;
                diesel::insert_into(document_alerts::table)
                    .values((
                        document_alerts::alert_id.eq(alert.id.to_string()),
                        document_alerts::document_id.eq(&document_id),
                    ))
                    .execute(conn)?;
                Ok(alert)
            })
        })
        .await
    }

    async fn disable(&self, document_id: &Uuid) -> Result<bool, Box<dyn Error>> {
        let document_id = document_id.to_string();
        let alerts_removed = self
            .interact(move |conn| delete_alert_of_document(conn, &document_id))
            .await?;
        Ok(alerts_removed > 0)
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;
    use crate::application::document::document_repository::DocumentRepository;
    use crate::domain::alert::lead_days::LeadDays;
    use crate::domain::document::Document;
    use crate::infrastructure::document::document_orm_collection::DocumentOrmCollection;
    use crate::infrastructure::shared::sqlite_test_support::{
        TestDatabase, count_rows, migrated_test_database,
    };

    fn given_alert(user_id: Uuid) -> Alert {
        let created_at = NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap();
        let lead_days = [30, 7].map(|days| LeadDays::try_new(days).unwrap());
        Alert::new(user_id, created_at, &lead_days).unwrap()
    }

    async fn given_document(database: &TestDatabase) -> Document {
        DocumentOrmCollection::new(database.pool.clone())
            .save_document(Document::new("Passport", "content", Uuid::new_v4()))
            .await
            .expect("save document")
    }

    #[tokio::test]
    async fn given_two_concurrent_enable_calls_when_both_finish_then_one_alert_exists() {
        let database = migrated_test_database().await;
        let repository = DocumentAlertOrmCollection::new(database.pool.clone());
        let document = given_document(&database).await;

        let (first, second) = tokio::join!(
            repository.enable(&document.id, given_alert(document.user_id)),
            repository.enable(&document.id, given_alert(document.user_id)),
        );

        assert_eq!(first.expect("first"), second.expect("second"));
        assert_eq!(count_rows(&database.pool, "alerts").await, 1);
        assert_eq!(count_rows(&database.pool, "document_alerts").await, 1);
        assert_eq!(count_rows(&database.pool, "alert_lead_days").await, 2);
    }

    #[tokio::test]
    async fn given_enabled_alert_when_found_and_disabled_then_no_row_remains() {
        let database = migrated_test_database().await;
        let repository = DocumentAlertOrmCollection::new(database.pool.clone());
        let document = given_document(&database).await;
        let alert = repository
            .enable(&document.id, given_alert(document.user_id))
            .await
            .expect("enable");
        assert_eq!(
            repository.find_by_document(&document.id).await.unwrap(),
            Some(alert)
        );

        assert!(repository.disable(&document.id).await.unwrap());

        assert!(!repository.disable(&document.id).await.unwrap());
        assert_eq!(
            repository.find_by_document(&document.id).await.unwrap(),
            None
        );
        for table in ["alerts", "document_alerts", "alert_lead_days"] {
            assert_eq!(count_rows(&database.pool, table).await, 0, "{table}");
        }
    }

    #[tokio::test]
    async fn given_unknown_document_when_enabled_then_fails_and_stores_no_alert() {
        let database = migrated_test_database().await;
        let repository = DocumentAlertOrmCollection::new(database.pool.clone());

        let result = repository
            .enable(&Uuid::new_v4(), given_alert(Uuid::new_v4()))
            .await;

        assert!(result.is_err());
        assert_eq!(count_rows(&database.pool, "alerts").await, 0);
    }
}
