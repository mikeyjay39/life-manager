use std::error::Error;
use std::sync::Arc;

use async_trait::async_trait;
use chrono::NaiveDateTime;
use deadpool_diesel::sqlite::Pool;
use diesel::{
    Connection, ExpressionMethods, OptionalExtension, QueryDsl, QueryResult, RunQueryDsl,
    SelectableHelper, SqliteConnection,
};

use crate::application::alert::alert_repository::AlertRepository;
use crate::domain::alert::alert::Alert;
use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::delivery_channel::DeliveryChannel;
use crate::domain::alert::lead_days::LeadDays;
use crate::infrastructure::alert::alert_entity::{
    AlertEntity, AlertLeadDayEntity, NewAlertDeliveryEntity,
};
use crate::schema::{alert_deliveries, alert_lead_days, alerts};

/// Inserts the Alert row and its lead-day rows on `conn`. Callers own the transaction.
pub(super) fn insert_alert(conn: &mut SqliteConnection, alert: &Alert) -> QueryResult<()> {
    diesel::insert_into(alerts::table)
        .values(&AlertEntity::from(alert))
        .execute(conn)?;
    for row in alert.lead_days() {
        diesel::insert_into(alert_lead_days::table)
            .values(&AlertLeadDayEntity::from_domain(alert.id, row))
            .execute(conn)?;
    }
    Ok(())
}

pub(super) fn load_alert(
    conn: &mut SqliteConnection,
    alert_id: &str,
) -> QueryResult<Option<Alert>> {
    let Some(entity) = alerts::table
        .filter(alerts::id.eq(alert_id))
        .select(AlertEntity::as_select())
        .first(conn)
        .optional()?
    else {
        return Ok(None);
    };
    let lead_days = alert_lead_days::table
        .filter(alert_lead_days::alert_id.eq(alert_id))
        .select(AlertLeadDayEntity::as_select())
        .load(conn)?;
    entity
        .into_domain(lead_days)
        .map(Some)
        .map_err(|e| diesel::result::Error::DeserializationError(Box::new(e)))
}

/// The database cascades the delete to lead days and deliveries.
pub(super) fn delete_alert(conn: &mut SqliteConnection, alert_id: &str) -> QueryResult<usize> {
    diesel::delete(alerts::table.filter(alerts::id.eq(alert_id))).execute(conn)
}

pub(in crate::infrastructure) fn insert_alert_delivery(
    conn: &mut SqliteConnection,
    alert_id: &str,
    lead_days: LeadDays,
    channel: DeliveryChannel,
    sent_at: NaiveDateTime,
) -> QueryResult<()> {
    diesel::insert_into(alert_deliveries::table)
        .values(&NewAlertDeliveryEntity {
            alert_id: alert_id.to_string(),
            lead_days: lead_days.value(),
            channel: channel.as_str().to_string(),
            sent_at,
        })
        .execute(conn)?;
    Ok(())
}

#[derive(Clone)]
pub struct AlertOrmCollection {
    pub pool: Arc<Pool>,
}

impl AlertOrmCollection {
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
impl AlertRepository for AlertOrmCollection {
    async fn save(&self, alert: Alert) -> Result<Alert, Box<dyn Error>> {
        self.interact(move |conn| {
            conn.transaction(|conn| insert_alert(conn, &alert))?;
            Ok(alert)
        })
        .await
    }

    async fn get(&self, alert_id: &AlertId) -> Result<Option<Alert>, Box<dyn Error>> {
        let alert_id = alert_id.to_string();
        // One transaction, so a concurrent delete cannot split the two reads.
        self.interact(move |conn| conn.transaction(|conn| load_alert(conn, &alert_id)))
            .await
    }

    async fn delete(&self, alert_id: &AlertId) -> Result<bool, Box<dyn Error>> {
        let alert_id = alert_id.to_string();
        let rows = self
            .interact(move |conn| delete_alert(conn, &alert_id))
            .await?;
        Ok(rows > 0)
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;
    use crate::domain::alert::alert_lead_day::LeadDayState;
    use crate::infrastructure::shared::sqlite_test_support::{
        TestDatabase, count_rows, migrated_test_database,
    };
    use uuid::Uuid;

    fn now() -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
    }

    fn lead(days: i32) -> LeadDays {
        LeadDays::try_new(days).unwrap()
    }

    fn given_alert() -> Alert {
        Alert::new(Uuid::new_v4(), now(), &[90, 60, 30, 7, 1].map(lead)).unwrap()
    }

    async fn run_on_connection<T: Send + 'static>(
        database: &TestDatabase,
        query: impl FnOnce(&mut SqliteConnection) -> QueryResult<T> + Send + 'static,
    ) -> QueryResult<T> {
        let conn = database.pool.get().await.unwrap();
        conn.interact(query).await.unwrap()
    }

    async fn deliver_email(
        database: &TestDatabase,
        alert_id: AlertId,
        lead_days: LeadDays,
    ) -> QueryResult<()> {
        run_on_connection(database, move |conn| {
            insert_alert_delivery(
                conn,
                &alert_id.to_string(),
                lead_days,
                DeliveryChannel::Email,
                now(),
            )
        })
        .await
    }

    #[tokio::test]
    async fn given_new_alert_when_saved_then_returns_five_pending_lead_days() {
        let database = migrated_test_database().await;
        let repository = AlertOrmCollection::new(database.pool.clone());
        let alert = given_alert();

        let saved = repository.save(alert.clone()).await.unwrap();

        assert_eq!(saved, alert);
        assert_eq!(repository.get(&alert.id).await.unwrap(), Some(alert));
        assert_eq!(saved.lead_days().len(), 5);
        assert!(
            saved
                .lead_days()
                .iter()
                .all(|row| row.state(now()) == LeadDayState::Pending)
        );
        assert_eq!(count_rows(&database.pool, "alert_lead_days").await, 5);
    }

    #[tokio::test]
    async fn given_alert_with_delivery_when_deleted_then_no_child_rows_remain() {
        let database = migrated_test_database().await;
        let repository = AlertOrmCollection::new(database.pool.clone());
        let alert = repository.save(given_alert()).await.unwrap();
        deliver_email(&database, alert.id, lead(30)).await.unwrap();
        assert_eq!(count_rows(&database.pool, "alert_deliveries").await, 1);

        let removed = repository.delete(&alert.id).await.unwrap();

        assert!(removed);
        assert_eq!(count_rows(&database.pool, "alerts").await, 0);
        assert_eq!(count_rows(&database.pool, "alert_lead_days").await, 0);
        assert_eq!(count_rows(&database.pool, "alert_deliveries").await, 0);
    }

    #[tokio::test]
    async fn given_no_alert_when_read_and_deleted_then_nothing_is_found() {
        let database = migrated_test_database().await;
        let repository = AlertOrmCollection::new(database.pool.clone());
        let alert_id = AlertId::new();

        assert_eq!(repository.get(&alert_id).await.unwrap(), None);
        assert!(!repository.delete(&alert_id).await.unwrap());
    }

    #[tokio::test]
    async fn given_unknown_lead_day_when_delivery_inserted_then_fails() {
        let database = migrated_test_database().await;
        let repository = AlertOrmCollection::new(database.pool.clone());
        let alert = repository.save(given_alert()).await.unwrap();

        let result = deliver_email(&database, alert.id, lead(14)).await;

        assert!(result.is_err());
        assert_eq!(count_rows(&database.pool, "alert_deliveries").await, 0);
    }

    #[tokio::test]
    async fn given_out_of_range_stored_lead_day_when_read_then_fails() {
        let database = migrated_test_database().await;
        let repository = AlertOrmCollection::new(database.pool.clone());
        let alert = repository.save(given_alert()).await.unwrap();
        run_on_connection(&database, |conn| {
            diesel::sql_query("UPDATE alert_lead_days SET lead_days = 9999 WHERE lead_days = 90")
                .execute(conn)
        })
        .await
        .unwrap();

        assert!(repository.get(&alert.id).await.is_err());
    }
}
