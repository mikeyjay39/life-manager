use std::error::Error;
use std::sync::Arc;

use chrono::NaiveDateTime;

use crate::application::alert::due_alert_scanner::{DueAlertScanner, FiredCount};

/// Runs one scan for due alerts.
pub struct RunAlertScan {
    pub scanner: Arc<dyn DueAlertScanner>,
}

impl RunAlertScan {
    /// `now` is in UTC.
    pub async fn execute(
        &self,
        now: NaiveDateTime,
    ) -> Result<FiredCount, Box<dyn Error + Send + Sync>> {
        self.scanner.fire_due(now).await
    }

    /// As [`Self::execute`], and logs the result. Never logs a Document title:
    /// the logs hold counts and errors only.
    pub async fn execute_and_log(&self, now: NaiveDateTime) {
        match self.execute(now).await {
            Ok(count) => tracing::info!(
                fired = count.fired,
                retired = count.retired,
                "Alert scan done"
            ),
            Err(error) => tracing::error!("Alert scan failed: {error}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use async_trait::async_trait;
    use chrono::{NaiveDate, NaiveDateTime};

    use super::*;

    #[derive(Default)]
    struct RecordingScanner {
        scanned_at: Mutex<Vec<NaiveDateTime>>,
    }

    #[async_trait]
    impl DueAlertScanner for RecordingScanner {
        async fn fire_due(
            &self,
            now: NaiveDateTime,
        ) -> Result<FiredCount, Box<dyn Error + Send + Sync>> {
            self.scanned_at.lock().unwrap().push(now);
            Ok(FiredCount {
                fired: 1,
                retired: 2,
            })
        }
    }

    #[tokio::test]
    async fn given_time_when_executed_then_scans_at_that_time() {
        let now = NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap();
        let scanner = Arc::new(RecordingScanner::default());
        let scan = RunAlertScan {
            scanner: scanner.clone(),
        };

        let count = scan.execute(now).await.unwrap();

        assert_eq!((count.fired, count.retired), (1, 2));
        assert_eq!(*scanner.scanned_at.lock().unwrap(), vec![now]);
    }
}
