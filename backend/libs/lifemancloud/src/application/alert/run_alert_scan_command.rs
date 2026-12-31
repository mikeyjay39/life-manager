use std::error::Error;
use std::sync::Arc;

use crate::application::alert::clock::Clock;
use crate::application::alert::due_alert_scanner::{DueAlertScanner, FiredCount};

/// Runs one scan for due alerts at the current time.
pub struct RunAlertScan {
    pub scanner: Arc<dyn DueAlertScanner>,
    pub clock: Arc<dyn Clock>,
}

impl RunAlertScan {
    pub async fn execute(&self) -> Result<FiredCount, Box<dyn Error + Send + Sync>> {
        self.scanner.fire_due(self.clock.now()).await
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use async_trait::async_trait;
    use chrono::{NaiveDate, NaiveDateTime};

    use super::*;
    use crate::application::alert::clock::tests::FixedClock;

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
    async fn given_clock_when_executed_then_scans_at_that_time() {
        let now = NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap();
        let scanner = Arc::new(RecordingScanner::default());
        let scan = RunAlertScan {
            scanner: scanner.clone(),
            clock: Arc::new(FixedClock(now)),
        };

        let count = scan.execute().await.unwrap();

        assert_eq!((count.fired, count.retired), (1, 2));
        assert_eq!(*scanner.scanned_at.lock().unwrap(), vec![now]);
    }
}
