use std::collections::BTreeMap;
use std::error::Error;
use std::sync::Arc;

use async_trait::async_trait;
use chrono::NaiveDateTime;
use deadpool_diesel::sqlite::Pool;
use diesel::{
    ExpressionMethods, QueryDsl, QueryResult, RunQueryDsl, SelectableHelper, SqliteConnection,
};
use uuid::Uuid;

use crate::application::alert::due_alert_scanner::{DueAlertScanner, FiredCount};
use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::alert_lead_day::AlertLeadDay;
use crate::domain::alert::lead_days::LeadDays;
use crate::infrastructure::alert::alert_entity::{AlertLeadDayEntity, InvalidStoredAlert};
use crate::schema::{alert_lead_days, alerts, document_alerts, documents};

/// The lead days of one Alert and the expiry date of its Document.
struct ExpiringAlert {
    expire_date: NaiveDateTime,
    lead_days: Vec<AlertLeadDay>,
}

fn invalid_alert(error: InvalidStoredAlert) -> diesel::result::Error {
    diesel::result::Error::DeserializationError(Box::new(error))
}

/// Loads each Alert that has an expiry date and at least one pending lead day,
/// with all its lead days.
fn load_alerts_to_scan(
    conn: &mut SqliteConnection,
) -> QueryResult<BTreeMap<AlertId, ExpiringAlert>> {
    let pending = diesel::alias!(alert_lead_days as pending_lead_days);
    let with_pending_lead_day = pending
        .filter(pending.field(alert_lead_days::fired_at).is_null())
        .filter(pending.field(alert_lead_days::dismissed_at).is_null())
        .select(pending.field(alert_lead_days::alert_id));
    let rows: Vec<(Option<NaiveDateTime>, AlertLeadDayEntity)> = alert_lead_days::table
        .inner_join(alerts::table.inner_join(document_alerts::table.inner_join(documents::table)))
        .filter(documents::expire_date.is_not_null())
        .filter(alert_lead_days::alert_id.eq_any(with_pending_lead_day))
        .select((documents::expire_date, AlertLeadDayEntity::as_select()))
        .load(conn)?;

    let mut alerts_to_scan = BTreeMap::new();
    for (expire_date, entity) in rows {
        let Some(expire_date) = expire_date else {
            continue;
        };
        let alert_id = Uuid::parse_str(&entity.alert_id)
            .map(AlertId)
            .map_err(|e| invalid_alert(InvalidStoredAlert::Id(e)))?;
        let lead_day = entity
            .into_domain()
            .map_err(|e| invalid_alert(InvalidStoredAlert::LeadDay(e)))?;
        alerts_to_scan
            .entry(alert_id)
            .or_insert_with(|| ExpiringAlert {
                expire_date,
                lead_days: Vec::new(),
            })
            .lead_days
            .push(lead_day);
    }
    Ok(alerts_to_scan)
}

/// Sets `fired_at` on a pending lead day. Returns 0 when it is not pending.
fn fire_lead_day(
    conn: &mut SqliteConnection,
    alert_id: &str,
    lead_days: LeadDays,
    now: NaiveDateTime,
) -> QueryResult<usize> {
    diesel::update(
        alert_lead_days::table
            .filter(alert_lead_days::alert_id.eq(alert_id))
            .filter(alert_lead_days::lead_days.eq(lead_days.value()))
            .filter(alert_lead_days::fired_at.is_null())
            .filter(alert_lead_days::dismissed_at.is_null()),
    )
    .set(alert_lead_days::fired_at.eq(now))
    .execute(conn)
}

/// As [`fire_lead_day`], and also dismisses the lead day, so no list shows it.
fn retire_lead_day(
    conn: &mut SqliteConnection,
    alert_id: &str,
    lead_days: LeadDays,
    now: NaiveDateTime,
) -> QueryResult<usize> {
    diesel::update(
        alert_lead_days::table
            .filter(alert_lead_days::alert_id.eq(alert_id))
            .filter(alert_lead_days::lead_days.eq(lead_days.value()))
            .filter(alert_lead_days::fired_at.is_null())
            .filter(alert_lead_days::dismissed_at.is_null()),
    )
    .set((
        alert_lead_days::fired_at.eq(now),
        alert_lead_days::dismissed_at.eq(now),
    ))
    .execute(conn)
}

/// Callers own the transaction.
fn fire_due_lead_days(conn: &mut SqliteConnection, now: NaiveDateTime) -> QueryResult<FiredCount> {
    let mut count = FiredCount::default();
    for (alert_id, alert) in load_alerts_to_scan(conn)? {
        let due = AlertLeadDay::select_due_reminders(
            now.date(),
            alert.expire_date.date(),
            &alert.lead_days,
        );
        let alert_id = alert_id.to_string();
        if let Some(lead_days) = due.fire {
            count.fired += fire_lead_day(conn, &alert_id, lead_days, now)?;
        }
        for lead_days in due.retire {
            count.retired += retire_lead_day(conn, &alert_id, lead_days, now)?;
        }
    }
    Ok(count)
}

/// SQLite adapter for `DueAlertScanner`: one transaction per scan.
#[derive(Clone)]
pub struct DueAlertOrmScanner {
    pub pool: Arc<Pool>,
}

impl DueAlertOrmScanner {
    pub fn new(pool: Arc<Pool>) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl DueAlertScanner for DueAlertOrmScanner {
    async fn fire_due(
        &self,
        now: NaiveDateTime,
    ) -> Result<FiredCount, Box<dyn Error + Send + Sync>> {
        let conn = self.pool.get().await?;
        // IMMEDIATE takes the write lock before the read, so two scans cannot
        // both find the same pending lead day.
        let count = conn
            .interact(move |conn| conn.immediate_transaction(|conn| fire_due_lead_days(conn, now)))
            .await
            // `InteractError` is not `Sync`, so only its message can cross the task.
            .map_err(|e| e.to_string())??;
        Ok(count)
    }
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDate, TimeDelta};

    use super::*;
    use crate::application::alert::document_alert_repository::DocumentAlertRepository;
    use crate::application::document::document_repository::DocumentRepository;
    use crate::domain::alert::alert::Alert;
    use crate::domain::document::Document;
    use crate::infrastructure::alert::document_alert_orm_collection::DocumentAlertOrmCollection;
    use crate::infrastructure::document::document_orm_collection::DocumentOrmCollection;
    use crate::infrastructure::shared::sqlite_test_support::{
        TestDatabase, migrated_test_database,
    };

    fn now() -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
    }

    /// A Document with an Alert, in a database of its own.
    struct Given {
        database: TestDatabase,
        document_id: Uuid,
    }

    impl Given {
        async fn alert(expires_in_days: Option<i64>, lead_days: &[i32]) -> Self {
            let database = migrated_test_database().await;
            let user_id = Uuid::new_v4();
            let mut document = Document::new("Passport", "content", user_id);
            document.expire_date = expires_in_days.map(|days| now() + TimeDelta::days(days));
            let document = DocumentOrmCollection::new(database.pool.clone())
                .save_document(document)
                .await
                .expect("save document");
            let lead_days: Vec<LeadDays> = lead_days
                .iter()
                .map(|&days| LeadDays::try_new(days).unwrap())
                .collect();
            DocumentAlertOrmCollection::new(database.pool.clone())
                .enable(
                    &document.id,
                    Alert::new(user_id, now(), &lead_days).unwrap(),
                )
                .await
                .expect("enable alerts");
            Self {
                database,
                document_id: document.id,
            }
        }

        async fn scan(&self, now: NaiveDateTime) -> FiredCount {
            DueAlertOrmScanner::new(self.database.pool.clone())
                .fire_due(now)
                .await
                .expect("scan")
        }

        /// `(lead_days, fired_at, dismissed_at)`, from the largest lead time.
        async fn rows(&self) -> Vec<(i32, Option<NaiveDateTime>, Option<NaiveDateTime>)> {
            DocumentAlertOrmCollection::new(self.database.pool.clone())
                .find_by_document(&self.document_id)
                .await
                .expect("find alert")
                .expect("alert")
                .lead_days()
                .iter()
                .map(|row| (row.lead_days.value(), row.fired_at, row.dismissed_at))
                .collect()
        }
    }

    fn count(fired: usize, retired: usize) -> FiredCount {
        FiredCount { fired, retired }
    }

    #[tokio::test]
    async fn given_three_due_lead_days_when_scanned_then_one_fires_and_two_retire() {
        let given = Given::alert(Some(30), &[90, 60, 30, 7]).await;

        assert_eq!(given.scan(now()).await, count(1, 2));

        assert_eq!(
            given.rows().await,
            vec![
                (90, Some(now()), Some(now())),
                (60, Some(now()), Some(now())),
                (30, Some(now()), None),
                (7, None, None),
            ]
        );
    }

    #[tokio::test]
    async fn given_fired_lead_day_when_scanned_again_then_nothing_changes() {
        let given = Given::alert(Some(30), &[90, 30]).await;
        given.scan(now()).await;
        let rows = given.rows().await;

        let again = given.scan(now() + TimeDelta::hours(1)).await;

        assert_eq!(again, count(0, 0));
        assert_eq!(given.rows().await, rows);
    }

    #[tokio::test]
    async fn given_clock_moved_back_when_scanned_then_fired_row_is_unchanged() {
        let given = Given::alert(Some(30), &[30]).await;
        given.scan(now()).await;

        let earlier = given.scan(now() - TimeDelta::days(5)).await;

        assert_eq!(earlier, count(0, 0));
        assert_eq!(given.rows().await, vec![(30, Some(now()), None)]);
    }

    #[tokio::test]
    async fn given_lead_day_not_due_when_scanned_then_nothing_fires() {
        let given = Given::alert(Some(31), &[30]).await;

        assert_eq!(given.scan(now()).await, count(0, 0));

        assert_eq!(given.rows().await, vec![(30, None, None)]);
    }

    #[tokio::test]
    async fn given_document_without_expire_date_when_scanned_then_nothing_fires() {
        let given = Given::alert(None, &[30]).await;

        assert_eq!(given.scan(now()).await, count(0, 0));

        assert_eq!(given.rows().await, vec![(30, None, None)]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn given_two_scans_at_the_same_time_then_the_lead_day_counts_once() {
        let given = Given::alert(Some(30), &[30]).await;

        let (first, second) = tokio::join!(given.scan(now()), given.scan(now()));

        assert_eq!(first.fired + second.fired, 1);
    }
}
