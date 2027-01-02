use std::error::Error;
use std::sync::Arc;

use async_trait::async_trait;
use chrono::NaiveDateTime;
use deadpool_diesel::sqlite::Pool;
use diesel::{
    BoolExpressionMethods, Connection, ExpressionMethods, OptionalExtension, QueryDsl, QueryResult,
    RunQueryDsl, SqliteConnection,
};
use uuid::Uuid;

use crate::application::alert::fired_alert::FiredAlert;
use crate::application::alert::fired_alert_reader::FiredAlertReader;
use crate::domain::alert::alert::Alert;
use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::alert_lead_day::AlertLeadDay;
use crate::domain::alert::document_alert_repository::{
    DocumentAlertRepository, RemoveLeadDayOutcome,
};
use crate::domain::alert::lead_days::LeadDays;
use crate::infrastructure::alert::alert_entity::{AlertLeadDayEntity, InvalidStoredAlert};
use crate::infrastructure::alert::alert_orm_collection::{delete_alert, insert_alert, load_alert};
use crate::schema::{alert_deliveries, alert_lead_days, alerts, document_alerts, documents};

fn find_alert_id(conn: &mut SqliteConnection, document_id: &str) -> QueryResult<Option<String>> {
    document_alerts::table
        .filter(document_alerts::document_id.eq(document_id))
        .select(document_alerts::alert_id)
        .first(conn)
        .optional()
}

fn load_alert_of_document(
    conn: &mut SqliteConnection,
    document_id: &str,
) -> QueryResult<Option<Alert>> {
    match find_alert_id(conn, document_id)? {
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

/// Callers own the transaction.
fn add_lead_day_of_document(
    conn: &mut SqliteConnection,
    document_id: &str,
    lead_days: LeadDays,
) -> QueryResult<Option<Alert>> {
    let Some(alert_id) = find_alert_id(conn, document_id)? else {
        return Ok(None);
    };
    diesel::insert_into(alert_lead_days::table)
        .values(&AlertLeadDayEntity::from_domain(
            Uuid::parse_str(&alert_id)
                .map(AlertId)
                .map_err(|e| diesel::result::Error::DeserializationError(Box::new(e)))?,
            &AlertLeadDay::pending(lead_days),
        ))
        .on_conflict_do_nothing()
        .execute(conn)?;
    load_alert(conn, &alert_id)
}

fn find_owned_alert_id(
    conn: &mut SqliteConnection,
    document_id: &str,
    user_id: &str,
) -> QueryResult<Option<String>> {
    document_alerts::table
        .inner_join(alerts::table)
        .filter(document_alerts::document_id.eq(document_id))
        .filter(alerts::user_id.eq(user_id))
        .select(document_alerts::alert_id)
        .first(conn)
        .optional()
}

/// Callers own the transaction.
fn remove_lead_day_of_document(
    conn: &mut SqliteConnection,
    document_id: &str,
    user_id: &str,
    lead_days: LeadDays,
) -> QueryResult<RemoveLeadDayOutcome> {
    let Some(alert_id) = find_owned_alert_id(conn, document_id, user_id)? else {
        return Ok(RemoveLeadDayOutcome::NotFound);
    };
    let removed = diesel::delete(alert_lead_days::table.find((&alert_id, lead_days.value())))
        .execute(conn)?;
    if removed == 0 {
        return Ok(RemoveLeadDayOutcome::NotFound);
    }
    match load_alert(conn, &alert_id)? {
        Some(alert) if !alert.lead_days().is_empty() => Ok(RemoveLeadDayOutcome::Removed(alert)),
        _ => {
            delete_alert(conn, &alert_id)?;
            Ok(RemoveLeadDayOutcome::AlertDeleted)
        }
    }
}

/// The columns of one row of the fired list.
type FiredAlertRow = (
    String,
    String,
    String,
    Option<NaiveDateTime>,
    i32,
    Option<NaiveDateTime>,
);

/// `None` for a row without a time that the query filters require.
fn into_fired_alert(row: FiredAlertRow) -> Result<Option<FiredAlert>, InvalidStoredAlert> {
    let (alert_id, document_id, document_title, expire_date, lead_days, fired_at) = row;
    let (Some(expire_date), Some(fired_at)) = (expire_date, fired_at) else {
        return Ok(None);
    };
    Ok(Some(FiredAlert {
        alert_id: AlertId(Uuid::parse_str(&alert_id)?),
        document_id: Uuid::parse_str(&document_id)?,
        document_title,
        expire_date,
        lead_days: LeadDays::try_new(lead_days)?,
        fired_at,
    }))
}

fn load_fired_alerts(
    conn: &mut SqliteConnection,
    user_id: &str,
    now: NaiveDateTime,
) -> QueryResult<Vec<FiredAlert>> {
    let rows: Vec<FiredAlertRow> = alert_lead_days::table
        .inner_join(alerts::table.inner_join(document_alerts::table.inner_join(documents::table)))
        .filter(alerts::user_id.eq(user_id))
        .filter(alert_lead_days::fired_at.is_not_null())
        .filter(alert_lead_days::dismissed_at.is_null())
        .filter(
            alert_lead_days::snoozed_until
                .is_null()
                .or(alert_lead_days::snoozed_until.le(now)),
        )
        .filter(documents::expire_date.is_not_null())
        .order((
            documents::expire_date.asc(),
            alert_lead_days::lead_days.asc(),
        ))
        .select((
            alerts::id,
            documents::id,
            documents::title,
            documents::expire_date,
            alert_lead_days::lead_days,
            alert_lead_days::fired_at,
        ))
        .load(conn)?;
    rows.into_iter()
        .filter_map(|row| into_fired_alert(row).transpose())
        .collect::<Result<_, _>>()
        .map_err(|e| diesel::result::Error::DeserializationError(Box::new(e)))
}

/// Sets `dismissed_at` on one fired lead day of an Alert of the user.
/// One statement, so the owner check and the write cannot split.
fn dismiss_lead_day(
    conn: &mut SqliteConnection,
    alert_id: &str,
    user_id: &str,
    lead_days: LeadDays,
    now: NaiveDateTime,
) -> QueryResult<usize> {
    let owned = alerts::table
        .filter(alerts::user_id.eq(user_id))
        .select(alerts::id);
    diesel::update(
        alert_lead_days::table
            .filter(alert_lead_days::alert_id.eq(alert_id))
            .filter(alert_lead_days::alert_id.eq_any(owned))
            .filter(alert_lead_days::lead_days.eq(lead_days.value()))
            .filter(alert_lead_days::fired_at.is_not_null()),
    )
    .set(alert_lead_days::dismissed_at.eq(now))
    .execute(conn)
}

/// As [`dismiss_lead_day`], and a dismissed lead day does not change.
fn snooze_lead_day(
    conn: &mut SqliteConnection,
    alert_id: &str,
    user_id: &str,
    lead_days: LeadDays,
    until: NaiveDateTime,
) -> QueryResult<usize> {
    let owned = alerts::table
        .filter(alerts::user_id.eq(user_id))
        .select(alerts::id);
    diesel::update(
        alert_lead_days::table
            .filter(alert_lead_days::alert_id.eq(alert_id))
            .filter(alert_lead_days::alert_id.eq_any(owned))
            .filter(alert_lead_days::lead_days.eq(lead_days.value()))
            .filter(alert_lead_days::fired_at.is_not_null())
            .filter(alert_lead_days::dismissed_at.is_null()),
    )
    .set(alert_lead_days::snoozed_until.eq(until))
    .execute(conn)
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

    async fn add_lead_day(
        &self,
        document_id: &Uuid,
        lead_days: LeadDays,
    ) -> Result<Option<Alert>, Box<dyn Error>> {
        let document_id = document_id.to_string();
        self.interact(move |conn| {
            conn.immediate_transaction(|conn| {
                add_lead_day_of_document(conn, &document_id, lead_days)
            })
        })
        .await
    }

    async fn remove_lead_day(
        &self,
        document_id: &Uuid,
        user_id: &Uuid,
        lead_days: LeadDays,
    ) -> Result<RemoveLeadDayOutcome, Box<dyn Error>> {
        let (document_id, user_id) = (document_id.to_string(), user_id.to_string());
        // IMMEDIATE, so two removals cannot both see a lead day that stays.
        self.interact(move |conn| {
            conn.immediate_transaction(|conn| {
                remove_lead_day_of_document(conn, &document_id, &user_id, lead_days)
            })
        })
        .await
    }

    async fn dismiss(
        &self,
        alert_id: &AlertId,
        user_id: &Uuid,
        lead_days: LeadDays,
        now: NaiveDateTime,
    ) -> Result<bool, Box<dyn Error>> {
        let (alert_id, user_id) = (alert_id.to_string(), user_id.to_string());
        let rows = self
            .interact(move |conn| dismiss_lead_day(conn, &alert_id, &user_id, lead_days, now))
            .await?;
        Ok(rows > 0)
    }

    async fn snooze(
        &self,
        alert_id: &AlertId,
        user_id: &Uuid,
        lead_days: LeadDays,
        until: NaiveDateTime,
    ) -> Result<bool, Box<dyn Error>> {
        let (alert_id, user_id) = (alert_id.to_string(), user_id.to_string());
        let rows = self
            .interact(move |conn| snooze_lead_day(conn, &alert_id, &user_id, lead_days, until))
            .await?;
        Ok(rows > 0)
    }
}

#[async_trait]
impl FiredAlertReader for DocumentAlertOrmCollection {
    async fn list_fired(
        &self,
        user_id: &Uuid,
        now: NaiveDateTime,
    ) -> Result<Vec<FiredAlert>, Box<dyn Error>> {
        let user_id = user_id.to_string();
        self.interact(move |conn| load_fired_alerts(conn, &user_id, now))
            .await
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;
    use crate::domain::alert::lead_days::LeadDays;
    use crate::domain::document::Document;
    use crate::domain::document::document_repository::DocumentRepository;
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

    fn lead(days: i32) -> LeadDays {
        LeadDays::try_new(days).unwrap()
    }

    fn at(month: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2027, month, 1)
            .unwrap()
            .and_hms_opt(0, 0, 0)
            .unwrap()
    }

    /// A Document that expires in March with an Alert whose lead days fired.
    async fn given_fired_alert(
        database: &TestDatabase,
    ) -> (DocumentAlertOrmCollection, Document, Alert) {
        let mut document = Document::new("Passport", "content", Uuid::new_v4());
        document.expire_date = Some(at(3));
        let document = DocumentOrmCollection::new(database.pool.clone())
            .save_document(document)
            .await
            .expect("save document");
        let repository = DocumentAlertOrmCollection::new(database.pool.clone());
        let alert = repository
            .enable(&document.id, given_alert(document.user_id))
            .await
            .expect("enable");
        let conn = database.pool.get().await.expect("connection");
        conn.interact(|conn| {
            diesel::update(alert_lead_days::table)
                .set(alert_lead_days::fired_at.eq(at(1)))
                .execute(conn)
        })
        .await
        .expect("interact")
        .expect("fire");
        (repository, document, alert)
    }

    async fn listed_lead_days(
        repository: &DocumentAlertOrmCollection,
        user_id: Uuid,
        now: NaiveDateTime,
    ) -> Vec<i32> {
        repository
            .list_fired(&user_id, now)
            .await
            .expect("list")
            .iter()
            .map(|item| item.lead_days.value())
            .collect()
    }

    #[tokio::test]
    async fn given_snoozed_and_dismissed_lead_days_when_listed_then_only_visible_ones_return() {
        let database = migrated_test_database().await;
        let (repository, document, alert) = given_fired_alert(&database).await;
        let user_id = document.user_id;
        assert_eq!(listed_lead_days(&repository, user_id, at(2)).await, [7, 30]);

        assert!(
            repository
                .snooze(&alert.id, &user_id, lead(30), at(3))
                .await
                .unwrap()
        );
        assert!(
            repository
                .dismiss(&alert.id, &user_id, lead(7), at(2))
                .await
                .unwrap()
        );

        assert!(
            listed_lead_days(&repository, user_id, at(2))
                .await
                .is_empty()
        );
        assert_eq!(listed_lead_days(&repository, user_id, at(3)).await, [30]);
        assert!(
            !repository
                .snooze(&alert.id, &user_id, lead(7), at(4))
                .await
                .unwrap()
        );
    }

    #[tokio::test]
    async fn given_another_user_when_listed_dismissed_and_snoozed_then_no_row_changes() {
        let database = migrated_test_database().await;
        let (repository, document, alert) = given_fired_alert(&database).await;
        let other = Uuid::new_v4();
        let before = repository.find_by_document(&document.id).await.unwrap();

        assert!(listed_lead_days(&repository, other, at(2)).await.is_empty());
        assert!(
            !repository
                .dismiss(&alert.id, &other, lead(7), at(2))
                .await
                .unwrap()
        );
        assert!(
            !repository
                .snooze(&alert.id, &other, lead(7), at(3))
                .await
                .unwrap()
        );

        assert_eq!(
            repository.find_by_document(&document.id).await.unwrap(),
            before
        );
    }

    #[tokio::test]
    async fn given_another_user_when_lead_day_removed_then_not_found_and_no_row_changes() {
        let database = migrated_test_database().await;
        let (repository, document, _) = given_fired_alert(&database).await;
        let before = repository.find_by_document(&document.id).await.unwrap();

        let outcome = repository
            .remove_lead_day(&document.id, &Uuid::new_v4(), lead(30))
            .await
            .unwrap();

        assert_eq!(outcome, RemoveLeadDayOutcome::NotFound);
        assert_eq!(
            repository.find_by_document(&document.id).await.unwrap(),
            before
        );
    }

    #[tokio::test]
    async fn given_two_lead_days_when_both_removed_then_alert_is_deleted() {
        let database = migrated_test_database().await;
        let (repository, document, _) = given_fired_alert(&database).await;

        let first = repository
            .remove_lead_day(&document.id, &document.user_id, lead(30))
            .await
            .unwrap();
        assert!(matches!(
            first,
            RemoveLeadDayOutcome::Removed(alert) if alert.lead_days().len() == 1
        ));
        assert_eq!(
            repository
                .remove_lead_day(&document.id, &document.user_id, lead(30))
                .await
                .unwrap(),
            RemoveLeadDayOutcome::NotFound
        );
        assert_eq!(
            repository
                .remove_lead_day(&document.id, &document.user_id, lead(7))
                .await
                .unwrap(),
            RemoveLeadDayOutcome::AlertDeleted
        );

        for table in ["alerts", "document_alerts", "alert_lead_days"] {
            assert_eq!(count_rows(&database.pool, table).await, 0, "{table}");
        }
    }

    #[tokio::test]
    async fn given_existing_lead_day_when_added_again_then_it_does_not_change() {
        let database = migrated_test_database().await;
        let (repository, document, _) = given_fired_alert(&database).await;
        let before = repository.find_by_document(&document.id).await.unwrap();

        let after = repository
            .add_lead_day(&document.id, lead(30))
            .await
            .unwrap();

        assert_eq!(after, before);
        assert_eq!(count_rows(&database.pool, "alert_lead_days").await, 2);
    }
}
