use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use tokio::task::JoinHandle;
use tokio::time::{MissedTickBehavior, interval};

use crate::application::alert::run_alert_scan_command::RunAlertScan;

pub const SCAN_INTERVAL: Duration = Duration::from_secs(60 * 60);

/// Starts the job that fires due alerts. It runs as long as the runtime.
///
/// ```text
/// (start) --> [wait for tick: at once, then each hour] <---------+
///                          |                                    |
///                          v                                    |
///                [RunAlertScan: fire due lead days]             |
///                          |                                    |
///                          v                                    |
///           [send the reminder emails, also after a             |
///            failed fire step; see `SendReminderEmails`]        |
///                          |                                    |
///                     <succeeded?> --yes--> [log the counts] ---+
///                          |                                    |
///                          no --> [log the error] --------------+
/// ```
///
/// The first tick has no delay, so a start after an outage fires what became due.
pub fn spawn_alert_job(scan: Arc<RunAlertScan>) -> JoinHandle<()> {
    tokio::spawn(run_alert_job(scan))
}

async fn run_alert_job(scan: Arc<RunAlertScan>) {
    let mut ticks = interval(SCAN_INTERVAL);
    // A late tick must not cause a burst of scans.
    ticks.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        ticks.tick().await;
        scan.execute_and_log(Utc::now().naive_utc()).await;
    }
}

#[cfg(test)]
mod tests {
    use std::error::Error;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use async_trait::async_trait;
    use auth::{EmailMessage, test_support::LogOnlyEmailSender};
    use chrono::{NaiveDate, NaiveDateTime, TimeDelta, Utc};
    use tokio::sync::mpsc;
    use tokio::time::Instant;
    use tracing_test::traced_test;
    use uuid::Uuid;

    use super::*;
    use crate::application::alert::document_alert_repository::DocumentAlertRepository;
    use crate::application::alert::due_alert_scanner::{DueAlertScanner, FiredCount};
    use crate::application::alert::reminder_email::PendingReminderEmail;
    use crate::application::alert::reminder_email_outbox::{
        ReminderEmailOutbox, SendOutcome, SendReminderError,
    };
    use crate::application::alert::send_reminder_emails_command::SendReminderEmails;
    use crate::application::alert::send_reminder_emails_command::tests::FakeAccountEmails;
    use crate::application::document::document_repository::DocumentRepository;
    use crate::domain::alert::alert::Alert;
    use crate::domain::alert::lead_days::LeadDays;
    use crate::domain::document::Document;
    use crate::infrastructure::alert::document_alert_orm_collection::DocumentAlertOrmCollection;
    use crate::infrastructure::alert::due_alert_orm_scanner::DueAlertOrmScanner;
    use crate::infrastructure::alert::reminder_email_orm_outbox::{
        ReminderEmailOrmOutbox, SEND_TIMEOUT,
    };
    use crate::infrastructure::document::document_orm_collection::DocumentOrmCollection;
    use crate::infrastructure::shared::sqlite_test_support::migrated_test_database;

    /// Has no email to send, and needs no database, so the paused clock stays exact.
    struct EmptyOutbox;

    #[async_trait]
    impl ReminderEmailOutbox for EmptyOutbox {
        async fn pending(
            &self,
            _today: NaiveDate,
        ) -> Result<Vec<PendingReminderEmail>, Box<dyn Error + Send + Sync>> {
            Ok(Vec::new())
        }

        async fn send_once(
            &self,
            _reminder: &PendingReminderEmail,
            _message: EmailMessage,
            _now: NaiveDateTime,
        ) -> Result<SendOutcome, SendReminderError> {
            Ok(SendOutcome::NoLongerPending)
        }
    }

    fn no_reminder_emails() -> SendReminderEmails {
        SendReminderEmails {
            outbox: Arc::new(EmptyOutbox),
            account_emails: Arc::new(FakeAccountEmails::default()),
        }
    }

    /// Reports the time of each call. The first call fails.
    struct FailingOnceScanner {
        calls: AtomicUsize,
        called_at: mpsc::UnboundedSender<Instant>,
    }

    #[async_trait]
    impl DueAlertScanner for FailingOnceScanner {
        async fn fire_due(
            &self,
            _now: NaiveDateTime,
        ) -> Result<FiredCount, Box<dyn Error + Send + Sync>> {
            self.called_at.send(Instant::now())?;
            if self.calls.fetch_add(1, Ordering::SeqCst) == 0 {
                return Err("database is down".into());
            }
            Ok(FiredCount::default())
        }
    }

    #[tokio::test(start_paused = true)]
    async fn given_failed_first_scan_when_an_hour_passes_then_job_scans_again() {
        let (called_at, mut calls) = mpsc::unbounded_channel();
        let scanner = FailingOnceScanner {
            calls: AtomicUsize::new(0),
            called_at,
        };
        let started_at = Instant::now();

        let job = spawn_alert_job(Arc::new(RunAlertScan {
            scanner: Arc::new(scanner),
            reminder_emails: no_reminder_emails(),
        }));

        // The paused clock moves only when each task waits, so the times are exact.
        assert_eq!(calls.recv().await, Some(started_at));
        assert_eq!(calls.recv().await, Some(started_at + SCAN_INTERVAL));
        job.abort();
    }

    #[tokio::test]
    #[traced_test]
    async fn given_due_alert_when_scanned_then_logs_counts_and_no_title() {
        let database = migrated_test_database().await;
        let user_id = Uuid::new_v4();
        let now = Utc::now().naive_utc();
        let mut document = Document::new("Secret Passport", "content", user_id);
        document.expire_date = Some(now + TimeDelta::days(1));
        let document = DocumentOrmCollection::new(database.pool.clone())
            .save_document(document)
            .await
            .expect("save document");
        let alert = Alert::new(user_id, now, &[LeadDays::try_new(30).unwrap()]).unwrap();
        DocumentAlertOrmCollection::new(database.pool.clone())
            .enable(&document.id, alert)
            .await
            .expect("enable alerts");

        RunAlertScan {
            scanner: Arc::new(DueAlertOrmScanner::new(database.pool.clone())),
            reminder_emails: SendReminderEmails {
                outbox: Arc::new(ReminderEmailOrmOutbox::new(
                    database.pool.clone(),
                    Arc::new(LogOnlyEmailSender),
                    SEND_TIMEOUT,
                )),
                account_emails: Arc::new(FakeAccountEmails::default()),
            },
        }
        .execute_and_log(now)
        .await;

        assert!(logs_contain("Alert scan done"));
        assert!(logs_contain("fired=1"));
        assert!(logs_contain("sent=1"));
        assert!(!logs_contain("Secret Passport"));
    }
}
