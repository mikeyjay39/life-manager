use std::error::Error;
use std::sync::Arc;

use chrono::NaiveDateTime;

use crate::application::alert::due_alert_scanner::{DueAlertScanner, FiredCount};
use crate::application::alert::send_reminder_emails_command::SendReminderEmails;

/// Runs one scan for due alerts: fires the lead days, then sends
/// the reminder emails.
pub struct RunAlertScan {
    pub scanner: Arc<dyn DueAlertScanner>,
    pub reminder_emails: SendReminderEmails,
}

impl RunAlertScan {
    /// The email step also runs when the fire step fails, because lead days that fired
    /// before can still wait for their email.
    /// `now` is in UTC.
    pub async fn execute(
        &self,
        now: NaiveDateTime,
    ) -> Result<FiredCount, Box<dyn Error + Send + Sync>> {
        let fired = self.scanner.fire_due(now).await;
        match (fired, self.reminder_emails.execute(now).await) {
            (fired, Ok(emails)) => {
                tracing::info!(
                    sent = emails.sent,
                    skipped = emails.skipped,
                    failed = emails.failed,
                    "Reminder email step done"
                );
                fired
            }
            (Ok(_), Err(error)) => Err(format!("email step: {error}").into()),
            (Err(fire_error), Err(email_error)) => {
                Err(format!("fire step: {fire_error}; email step: {email_error}").into())
            }
        }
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
    use auth::EmailMessage;
    use chrono::{NaiveDate, NaiveDateTime};

    use super::*;
    use crate::application::alert::reminder_email::PendingReminderEmail;
    use crate::application::alert::reminder_email_outbox::{
        ReminderEmailOutbox, SendOutcome, SendReminderError,
    };
    use crate::application::alert::send_reminder_emails_command::tests::FakeAccountEmails;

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

    /// Records the day of each list call. Fails when `fails` is set.
    #[derive(Default)]
    struct RecordingOutbox {
        listed_on: Mutex<Vec<NaiveDate>>,
        fails: bool,
    }

    #[async_trait]
    impl ReminderEmailOutbox for RecordingOutbox {
        async fn pending(
            &self,
            today: NaiveDate,
        ) -> Result<Vec<PendingReminderEmail>, Box<dyn Error + Send + Sync>> {
            self.listed_on.lock().unwrap().push(today);
            if self.fails {
                return Err("list failed".into());
            }
            Ok(Vec::new())
        }

        async fn send_once(
            &self,
            _reminder: &PendingReminderEmail,
            _message: EmailMessage,
            _now: NaiveDateTime,
        ) -> Result<SendOutcome, SendReminderError> {
            Ok(SendOutcome::Sent)
        }
    }

    struct FailingScanner;

    #[async_trait]
    impl DueAlertScanner for FailingScanner {
        async fn fire_due(
            &self,
            _now: NaiveDateTime,
        ) -> Result<FiredCount, Box<dyn Error + Send + Sync>> {
            Err("fire failed".into())
        }
    }

    fn reminder_emails(outbox: Arc<RecordingOutbox>) -> SendReminderEmails {
        SendReminderEmails {
            outbox,
            account_emails: Arc::new(FakeAccountEmails::default()),
        }
    }

    fn no_reminder_emails() -> SendReminderEmails {
        reminder_emails(Arc::default())
    }

    #[tokio::test]
    async fn given_failing_steps_when_executed_then_email_step_runs_and_both_report() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 31).unwrap();
        for (fails, message) in [
            (false, "fire failed"),
            (true, "fire step: fire failed; email step: list failed"),
        ] {
            let outbox = Arc::new(RecordingOutbox {
                fails,
                ..RecordingOutbox::default()
            });
            let scan = RunAlertScan {
                scanner: Arc::new(FailingScanner),
                reminder_emails: reminder_emails(outbox.clone()),
            };

            let now = today.and_hms_opt(12, 0, 0).unwrap();

            let error = scan.execute(now).await.unwrap_err();

            assert_eq!(error.to_string(), message);
            assert_eq!(*outbox.listed_on.lock().unwrap(), vec![today]);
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
            reminder_emails: no_reminder_emails(),
        };

        let count = scan.execute(now).await.unwrap();

        assert_eq!((count.fired, count.retired), (1, 2));
        assert_eq!(*scanner.scanned_at.lock().unwrap(), vec![now]);
    }
}
