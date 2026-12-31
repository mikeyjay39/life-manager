use std::sync::Arc;
use std::time::Duration;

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
///                    [RunAlertScan]                             |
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
        scan_once(&scan).await;
    }
}

/// Never logs a Document title: the logs hold counts and errors only.
async fn scan_once(scan: &RunAlertScan) {
    match scan.execute().await {
        Ok(count) => tracing::info!(
            fired = count.fired,
            retired = count.retired,
            "Alert scan done"
        ),
        Err(error) => tracing::error!("Alert scan failed: {error}"),
    }
}

#[cfg(test)]
mod tests {
    use std::error::Error;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use async_trait::async_trait;
    use chrono::{NaiveDateTime, TimeDelta};
    use tokio::sync::mpsc;
    use tokio::time::Instant;
    use tracing_test::traced_test;
    use uuid::Uuid;

    use super::*;
    use crate::application::alert::clock::Clock;
    use crate::application::alert::document_alert_repository::DocumentAlertRepository;
    use crate::application::alert::due_alert_scanner::{DueAlertScanner, FiredCount};
    use crate::application::document::document_repository::DocumentRepository;
    use crate::domain::alert::alert::Alert;
    use crate::domain::alert::lead_days::LeadDays;
    use crate::domain::document::Document;
    use crate::infrastructure::alert::document_alert_orm_collection::DocumentAlertOrmCollection;
    use crate::infrastructure::alert::due_alert_orm_scanner::DueAlertOrmScanner;
    use crate::infrastructure::document::document_orm_collection::DocumentOrmCollection;
    use crate::infrastructure::shared::sqlite_test_support::migrated_test_database;
    use crate::infrastructure::shared::system_clock::SystemClock;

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
            clock: Arc::new(SystemClock),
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
        let now = SystemClock.now();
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

        scan_once(&RunAlertScan {
            scanner: Arc::new(DueAlertOrmScanner::new(database.pool.clone())),
            clock: Arc::new(SystemClock),
        })
        .await;

        assert!(logs_contain("Alert scan done"));
        assert!(logs_contain("fired=1"));
        assert!(!logs_contain("Secret Passport"));
    }
}
