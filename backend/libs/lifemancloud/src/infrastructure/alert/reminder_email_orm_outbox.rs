use std::error::Error;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use auth::{EmailMessage, EmailSender};
use chrono::{NaiveDate, NaiveDateTime, NaiveTime};
use deadpool_diesel::sqlite::Pool;
use diesel::dsl::{exists, not};
use diesel::{ExpressionMethods, QueryDsl, QueryResult, RunQueryDsl, SqliteConnection};
use tokio::runtime::Handle;
use tracing::{Instrument, Span};
use uuid::Uuid;

use crate::application::alert::reminder_email::PendingReminderEmail;
use crate::application::alert::reminder_email_outbox::{
    ReminderEmailOutbox, SendOutcome, SendReminderError,
};
use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::delivery_channel::DeliveryChannel;
use crate::domain::alert::lead_days::LeadDays;
use crate::infrastructure::alert::alert_entity::InvalidStoredAlert;
use crate::infrastructure::alert::alert_orm_collection::insert_alert_delivery;
use crate::schema::{alert_deliveries, alert_lead_days, alerts, document_alerts, documents};

/// How long one send can take.
///
/// SQLite has no row lock. The send transaction blocks all writers while the provider
/// answers. So this timeout must stay below the `busy_timeout` of the connections
/// (5 seconds), or other writers fail with `SQLITE_BUSY`.
pub const SEND_TIMEOUT: Duration = Duration::from_secs(4);

/// The pause after each send. It is longer than the longest sleep of the SQLite busy
/// handler (100 ms), so a writer that waits gets the lock between two sends.
const WRITER_GAP: Duration = Duration::from_millis(150);

type StoredReminder = (String, String, i32, String, Option<NaiveDateTime>);

/// The one definition of "pending", for the list and for the check before a send.
fn load_pending(
    conn: &mut SqliteConnection,
    today: NaiveDate,
    only: Option<(&str, LeadDays)>,
) -> QueryResult<Vec<PendingReminderEmail>> {
    let email_delivery = alert_deliveries::table
        .filter(alert_deliveries::alert_id.eq(alert_lead_days::alert_id))
        .filter(alert_deliveries::lead_days.eq(alert_lead_days::lead_days))
        .filter(alert_deliveries::channel.eq(DeliveryChannel::Email.as_str()));
    let mut query = alert_lead_days::table
        .inner_join(alerts::table.inner_join(document_alerts::table.inner_join(documents::table)))
        .filter(alert_lead_days::fired_at.is_not_null())
        .filter(alert_lead_days::dismissed_at.is_null())
        .filter(not(exists(email_delivery)))
        // Midnight, so a document that expires today is pending.
        .filter(documents::expire_date.ge(today.and_time(NaiveTime::MIN)))
        .select((
            alerts::id,
            alerts::user_id,
            alert_lead_days::lead_days,
            documents::title,
            documents::expire_date,
        ))
        .into_boxed();
    if let Some((alert_id, lead_days)) = only {
        query = query
            .filter(alert_lead_days::alert_id.eq(alert_id.to_string()))
            .filter(alert_lead_days::lead_days.eq(lead_days.value()));
    }
    query
        .load::<StoredReminder>(conn)?
        .into_iter()
        .filter_map(|row| to_reminder(row).transpose())
        .collect()
}

/// `None` for a row without an expiry date, which the query does not return.
fn to_reminder(
    (alert_id, user_id, lead_days, document_title, expire_date): StoredReminder,
) -> QueryResult<Option<PendingReminderEmail>> {
    let invalid = |e: InvalidStoredAlert| diesel::result::Error::DeserializationError(Box::new(e));
    let Some(expire_date) = expire_date else {
        return Ok(None);
    };
    Ok(Some(PendingReminderEmail {
        alert_id: AlertId(Uuid::parse_str(&alert_id).map_err(|e| invalid(e.into()))?),
        user_id: Uuid::parse_str(&user_id).map_err(|e| invalid(e.into()))?,
        lead_days: LeadDays::try_new(lead_days).map_err(|e| invalid(e.into()))?,
        document_title,
        expire_on: expire_date.date(),
    }))
}

/// Rolls the send transaction back.
enum Abort {
    Reminder(SendReminderError),
    Database(diesel::result::Error),
}

impl From<diesel::result::Error> for Abort {
    fn from(error: diesel::result::Error) -> Self {
        Self::Database(error)
    }
}

/// Callers own the transaction.
///
/// `send` runs before the insert. A failed send leaves no delivery, so the next scan
/// sends again. A commit that fails after a send gives one duplicate email. We accept
/// this, because the other order can lose a reminder.
fn send_and_record(
    conn: &mut SqliteConnection,
    reminder: &PendingReminderEmail,
    now: NaiveDateTime,
    send: impl FnOnce() -> Result<(), SendReminderError>,
) -> Result<SendOutcome, Abort> {
    let alert_id = reminder.alert_id.to_string();
    let current = load_pending(conn, now.date(), Some((&alert_id, reminder.lead_days)))?;
    // The message has the title and the date, so both must be unchanged.
    if !current.iter().any(|row| row == reminder) {
        return Ok(SendOutcome::NoLongerPending);
    }
    send().map_err(Abort::Reminder)?;
    insert_alert_delivery(
        conn,
        &alert_id,
        reminder.lead_days,
        DeliveryChannel::Email,
        now,
    )?;
    Ok(SendOutcome::Sent)
}

/// SQLite adapter for `ReminderEmailOutbox`: one transaction for each email.
pub struct ReminderEmailOrmOutbox {
    pool: Arc<Pool>,
    sender: Arc<dyn EmailSender>,
    send_timeout: Duration,
}

impl ReminderEmailOrmOutbox {
    /// Production code passes [`SEND_TIMEOUT`].
    pub fn new(pool: Arc<Pool>, sender: Arc<dyn EmailSender>, send_timeout: Duration) -> Self {
        Self {
            pool,
            sender,
            send_timeout,
        }
    }
}

#[async_trait]
impl ReminderEmailOutbox for ReminderEmailOrmOutbox {
    async fn pending(
        &self,
        today: NaiveDate,
    ) -> Result<Vec<PendingReminderEmail>, Box<dyn Error + Send + Sync>> {
        let conn = self.pool.get().await?;
        let pending = conn
            .interact(move |conn| load_pending(conn, today, None))
            .await
            // `InteractError` is not `Sync`, so only its message can cross the task.
            .map_err(|e| e.to_string())??;
        Ok(pending)
    }

    async fn send_once(
        &self,
        reminder: &PendingReminderEmail,
        message: EmailMessage,
        now: NaiveDateTime,
    ) -> Result<SendOutcome, SendReminderError> {
        let conn = self
            .pool
            .get()
            .await
            .map_err(|_| SendReminderError::Database)?;
        let reminder = reminder.clone();
        let sender = self.sender.clone();
        let send_timeout = self.send_timeout;
        // `interact` runs on a blocking thread, so `block_on` is safe there.
        let runtime = Handle::current();
        // The blocking thread has no span, so the adapter logs would lose the caller's.
        let span = Span::current();
        let result = conn
            .interact(move |conn| {
                // IMMEDIATE takes the write lock before the check, so two runs cannot
                // both send the same email.
                conn.immediate_transaction(|conn| {
                    send_and_record(conn, &reminder, now, || {
                        match runtime.block_on(
                            async {
                                tokio::time::timeout(send_timeout, sender.send(&message)).await
                            }
                            .instrument(span),
                        ) {
                            Ok(Ok(())) => Ok(()),
                            // The error text can repeat the message, so it is dropped.
                            Ok(Err(_)) => Err(SendReminderError::Send),
                            Err(_) => Err(SendReminderError::Timeout),
                        }
                    })
                })
            })
            .await
            .map_err(|_| SendReminderError::Database)?;
        tokio::time::sleep(WRITER_GAP).await;
        result.map_err(|abort| match abort {
            Abort::Reminder(error) => error,
            Abort::Database(error) => {
                tracing::error!("Failed to record a reminder email: {error}");
                SendReminderError::Database
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, Ordering};

    use auth::{EmailSendError, test_support::LogOnlyEmailSender};
    use chrono::TimeDelta;
    use tracing_test::traced_test;

    use super::*;
    use crate::application::alert::document_alert_repository::DocumentAlertRepository;
    use crate::application::alert::due_alert_scanner::DueAlertScanner;
    use crate::application::alert::send_reminder_emails_command::tests::FakeAccountEmails;
    use crate::application::alert::send_reminder_emails_command::{
        ReminderEmailCount, SendReminderEmails,
    };
    use crate::application::document::document_repository::DocumentRepository;
    use crate::domain::alert::alert::Alert;
    use crate::domain::document::Document;
    use crate::infrastructure::alert::document_alert_orm_collection::DocumentAlertOrmCollection;
    use crate::infrastructure::alert::due_alert_orm_scanner::DueAlertOrmScanner;
    use crate::infrastructure::document::document_orm_collection::DocumentOrmCollection;
    use crate::infrastructure::shared::sqlite_test_support::{
        TestDatabase, count_rows, migrated_test_database,
    };

    const TITLE: &str = "Secret Passport";

    fn now() -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
    }

    /// Records each message. Fails or waits when told to.
    #[derive(Default)]
    struct FakeSender {
        messages: Mutex<Vec<EmailMessage>>,
        fails: AtomicBool,
        delay: Duration,
    }

    #[async_trait]
    impl EmailSender for FakeSender {
        async fn send(&self, message: &EmailMessage) -> Result<(), EmailSendError> {
            tokio::time::sleep(self.delay).await;
            if self.fails.load(Ordering::SeqCst) {
                return Err(EmailSendError::Provider(message.body.clone()));
            }
            self.messages.lock().unwrap().push(message.clone());
            Ok(())
        }
    }

    impl FakeSender {
        fn sent(&self) -> usize {
            self.messages.lock().unwrap().len()
        }
    }

    /// A Document with one fired lead day, in a database of its own.
    struct Given {
        database: TestDatabase,
        sender: Arc<FakeSender>,
    }

    impl Given {
        async fn fired_alert(expires_in_days: i64) -> Self {
            let database = migrated_test_database().await;
            let user_id = Uuid::new_v4();
            let mut document = Document::new(TITLE, "Secret content", user_id);
            document.expire_date = Some(now() + TimeDelta::days(expires_in_days));
            let document = DocumentOrmCollection::new(database.pool.clone())
                .save_document(document)
                .await
                .expect("save document");
            let alert = Alert::new(user_id, now(), &[LeadDays::try_new(30).unwrap()]).unwrap();
            DocumentAlertOrmCollection::new(database.pool.clone())
                .enable(&document.id, alert)
                .await
                .expect("enable alerts");
            DueAlertOrmScanner::new(database.pool.clone())
                .fire_due(now())
                .await
                .expect("fire");
            Self {
                database,
                sender: Arc::default(),
            }
        }

        fn outbox_with(&self, sender: Arc<dyn EmailSender>) -> ReminderEmailOrmOutbox {
            ReminderEmailOrmOutbox::new(self.database.pool.clone(), sender, SEND_TIMEOUT)
        }

        async fn run_with(
            &self,
            outbox: ReminderEmailOrmOutbox,
            today: NaiveDateTime,
        ) -> ReminderEmailCount {
            SendReminderEmails {
                outbox: Arc::new(outbox),
                account_emails: Arc::new(FakeAccountEmails::default()),
            }
            .execute(today)
            .await
            .expect("email step")
        }

        /// Runs the email step one time with the fake sender.
        async fn run(&self) -> ReminderEmailCount {
            self.run_with(self.outbox_with(self.sender.clone()), now())
                .await
        }

        async fn deliveries(&self) -> i64 {
            count_rows(&self.database.pool, "alert_deliveries").await
        }

        async fn execute_sql(&self, sql: &'static str) {
            let conn = self.database.pool.get().await.expect("connection");
            conn.interact(move |conn| diesel::sql_query(sql).execute(conn))
                .await
                .expect("interact")
                .expect("sql");
        }
    }

    #[tokio::test]
    async fn given_fired_lead_day_when_run_twice_then_one_email_and_one_delivery() {
        let given = Given::fired_alert(20).await;

        let first = given.run().await;
        let second = given.run().await;

        assert_eq!((first.sent, second.sent), (1, 0));
        assert_eq!(given.sender.sent(), 1);
        assert_eq!(given.deliveries().await, 1);
    }

    #[tokio::test]
    async fn given_provider_failure_when_run_again_then_the_email_is_sent() {
        let given = Given::fired_alert(20).await;
        given.sender.fails.store(true, Ordering::SeqCst);

        assert_eq!(given.run().await.failed, 1);
        assert_eq!(given.deliveries().await, 0);

        given.sender.fails.store(false, Ordering::SeqCst);
        assert_eq!(given.run().await.sent, 1);
        assert_eq!(given.deliveries().await, 1);
    }

    #[tokio::test]
    async fn given_dismissed_or_retired_lead_day_when_run_then_no_email() {
        let given = Given::fired_alert(20).await;
        // A retired lead day has `fired_at` and `dismissed_at`, as a dismissed one has.
        given
            .execute_sql("UPDATE alert_lead_days SET dismissed_at = fired_at")
            .await;

        assert_eq!(given.run().await, ReminderEmailCount::default());
        assert_eq!(given.sender.sent(), 0);
    }

    #[tokio::test]
    async fn given_lead_day_not_fired_when_run_then_no_email() {
        let given = Given::fired_alert(20).await;
        given
            .execute_sql("UPDATE alert_lead_days SET fired_at = NULL")
            .await;

        assert_eq!(given.run().await, ReminderEmailCount::default());
    }

    #[tokio::test]
    async fn given_expiry_date_when_run_then_sends_on_that_day_and_not_after() {
        for (days_after_expiry, sent) in [(0, 1), (1, 0)] {
            let given = Given::fired_alert(20).await;
            let today = now() + TimeDelta::days(20 + days_after_expiry);

            let count = given
                .run_with(given.outbox_with(given.sender.clone()), today)
                .await;

            assert_eq!(count.sent, sent, "{days_after_expiry}");
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn given_two_runs_for_one_row_when_sending_then_one_email() {
        let given = Given::fired_alert(20).await;
        let sender = Arc::new(FakeSender {
            delay: Duration::from_millis(200),
            ..FakeSender::default()
        });

        let (first, second) = tokio::join!(
            given.run_with(given.outbox_with(sender.clone()), now()),
            given.run_with(given.outbox_with(sender.clone()), now()),
        );

        assert_eq!(first.sent + second.sent, 1);
        assert_eq!(first.failed + second.failed, 0);
        assert_eq!(sender.sent(), 1);
        assert_eq!(given.deliveries().await, 1);
    }

    #[tokio::test]
    async fn given_document_changed_after_the_list_when_sending_then_no_longer_pending() {
        for change in [
            "UPDATE documents SET expire_date = '2027-06-01 00:00:00'",
            "UPDATE documents SET title = 'Other'",
        ] {
            let given = Given::fired_alert(20).await;
            let outbox = given.outbox_with(given.sender.clone());
            let reminder = outbox.pending(now().date()).await.unwrap().remove(0);
            let message = EmailMessage {
                to: backend_utils::EmailAddress::parse("user@example.com").unwrap(),
                subject: "subject".to_string(),
                body: "body".to_string(),
            };
            given.execute_sql(change).await;

            let outcome = outbox.send_once(&reminder, message, now()).await;

            assert_eq!(outcome, Ok(SendOutcome::NoLongerPending), "{change}");
            assert_eq!(given.sender.sent(), 0);
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn given_provider_without_answer_when_run_then_rolls_back_and_frees_the_lock() {
        let given = Given::fired_alert(20).await;
        let sender = Arc::new(FakeSender {
            delay: Duration::from_secs(30),
            ..FakeSender::default()
        });
        let outbox = ReminderEmailOrmOutbox::new(
            given.database.pool.clone(),
            sender,
            Duration::from_millis(100),
        );

        let count = given.run_with(outbox, now()).await;

        assert_eq!(count.failed, 1);
        assert_eq!(given.deliveries().await, 0);
        given
            .execute_sql("UPDATE documents SET title = 'Other'")
            .await;
    }

    #[test]
    fn given_send_timeout_when_compared_then_it_is_below_the_busy_timeout() {
        assert!(SEND_TIMEOUT < Duration::from_secs(5));
    }

    #[tokio::test]
    #[traced_test]
    async fn given_failed_and_sent_emails_when_logged_then_no_title_and_no_body() {
        let given = Given::fired_alert(20).await;
        // This fake puts the body in its error text, as a provider response can.
        given.sender.fails.store(true, Ordering::SeqCst);
        given.run().await;
        let count = given
            .run_with(given.outbox_with(Arc::new(LogOnlyEmailSender)), now())
            .await;

        assert_eq!(count.sent, 1);
        assert!(logs_contain("Reminder email not sent"));
        assert!(logs_contain("LogOnlyEmailSender"));
        assert!(!logs_contain(TITLE));
        assert!(!logs_contain("Expiry date:"));
    }
}
