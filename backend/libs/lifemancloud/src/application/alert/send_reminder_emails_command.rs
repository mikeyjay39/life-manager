use std::error::Error;
use std::sync::Arc;

use auth::AccountEmailReader;
use chrono::NaiveDateTime;

use crate::application::alert::reminder_email::{PendingReminderEmail, reminder_email_message};
use crate::application::alert::reminder_email_outbox::{
    ReminderEmailOutbox, SendOutcome, SendReminderError,
};

/// What one email step did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ReminderEmailCount {
    pub sent: usize,
    pub skipped: usize,
    pub failed: usize,
}

/// Sends the reminder email of each fired lead day that has none.
pub struct SendReminderEmails {
    pub outbox: Arc<dyn ReminderEmailOutbox>,
    pub account_emails: Arc<dyn AccountEmailReader>,
}

impl SendReminderEmails {
    /// ```text
    /// (start) --> [load the pending rows] --> <next row?> --no--> (end)
    ///                                             | yes              ^
    ///                                             v                  |
    ///                                   [read account address]       |
    ///                                             |                  |
    ///                              <address?> --no--> [skip] --> <next row?>
    ///                                             | yes
    ///                                             v
    ///                                        [send_once]
    ///                                             |
    ///                  sent / no longer pending / send or database error --> <next row?>
    ///                                             |
    ///                                          timeout --> (end)
    /// ```
    pub async fn execute(
        &self,
        now: NaiveDateTime,
    ) -> Result<ReminderEmailCount, Box<dyn Error + Send + Sync>> {
        let mut count = ReminderEmailCount::default();
        for reminder in self.outbox.pending(now.date()).await? {
            match self.send(&reminder, now).await {
                Ok(SendOutcome::Sent) => count.sent += 1,
                Ok(SendOutcome::NoLongerPending) => count.skipped += 1,
                Err(error) => {
                    count.failed += 1;
                    log_failure(&reminder, error);
                    // Each further send would hold the write lock for the full timeout.
                    if error == SendReminderError::Timeout {
                        break;
                    }
                }
            }
        }
        Ok(count)
    }

    /// Reads the address before `send_once`, so the read is outside its transaction.
    async fn send(
        &self,
        reminder: &PendingReminderEmail,
        now: NaiveDateTime,
    ) -> Result<SendOutcome, SendReminderError> {
        let address = self
            .account_emails
            .email_of(reminder.user_id)
            .await
            .map_err(|_| SendReminderError::Database)?;
        let Some(address) = address else {
            // The account has no address, so there is nothing to send.
            return Ok(SendOutcome::NoLongerPending);
        };
        let message = reminder_email_message(address, reminder, now.date());
        self.outbox.send_once(reminder, message, now).await
    }
}

/// Logs ids and the error kind only, never the title or the body.
fn log_failure(reminder: &PendingReminderEmail, error: SendReminderError) {
    tracing::warn!(
        alert_id = %reminder.alert_id,
        lead_days = reminder.lead_days.value(),
        ?error,
        "Reminder email not sent"
    );
}

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::{HashMap, VecDeque};
    use std::sync::Mutex;

    use async_trait::async_trait;
    use auth::{EmailMessage, PrincipalReadError};
    use backend_utils::EmailAddress;
    use chrono::NaiveDate;
    use uuid::Uuid;

    use super::*;
    use crate::domain::alert::alert_id::AlertId;
    use crate::domain::alert::lead_days::LeadDays;

    /// Gives each user the same address, except the listed users.
    #[derive(Default)]
    pub(crate) struct FakeAccountEmails {
        pub(crate) others: HashMap<Uuid, Result<Option<EmailAddress>, PrincipalReadError>>,
    }

    #[async_trait]
    impl AccountEmailReader for FakeAccountEmails {
        async fn email_of(
            &self,
            user_id: Uuid,
        ) -> Result<Option<EmailAddress>, PrincipalReadError> {
            self.others
                .get(&user_id)
                .cloned()
                .unwrap_or_else(|| Ok(EmailAddress::parse("user@example.com").ok()))
        }
    }

    /// Returns `rows`, and answers each send with the next result.
    #[derive(Default)]
    struct FakeOutbox {
        rows: Vec<PendingReminderEmail>,
        results: Mutex<VecDeque<Result<SendOutcome, SendReminderError>>>,
        sent_for: Mutex<Vec<AlertId>>,
    }

    #[async_trait]
    impl ReminderEmailOutbox for FakeOutbox {
        async fn pending(
            &self,
            _today: NaiveDate,
        ) -> Result<Vec<PendingReminderEmail>, Box<dyn Error + Send + Sync>> {
            Ok(self.rows.clone())
        }

        async fn send_once(
            &self,
            reminder: &PendingReminderEmail,
            _message: EmailMessage,
            _now: NaiveDateTime,
        ) -> Result<SendOutcome, SendReminderError> {
            self.sent_for.lock().unwrap().push(reminder.alert_id);
            self.results
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or(Ok(SendOutcome::Sent))
        }
    }

    fn row() -> PendingReminderEmail {
        PendingReminderEmail {
            alert_id: AlertId::new(),
            user_id: Uuid::new_v4(),
            lead_days: LeadDays::try_new(30).unwrap(),
            document_title: "Passport".to_string(),
            expire_on: NaiveDate::from_ymd_opt(2027, 1, 20).unwrap(),
        }
    }

    fn now() -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
    }

    /// Runs the step and returns the counts and the indexes of the rows it sent.
    async fn run(
        outbox: FakeOutbox,
        account_emails: FakeAccountEmails,
    ) -> (ReminderEmailCount, Vec<usize>) {
        let outbox = Arc::new(outbox);
        let count = SendReminderEmails {
            outbox: outbox.clone(),
            account_emails: Arc::new(account_emails),
        }
        .execute(now())
        .await
        .unwrap();
        let sent_for = outbox
            .sent_for
            .lock()
            .unwrap()
            .iter()
            .filter_map(|id| outbox.rows.iter().position(|row| row.alert_id == *id))
            .collect();
        (count, sent_for)
    }

    fn count(sent: usize, skipped: usize, failed: usize) -> ReminderEmailCount {
        ReminderEmailCount {
            sent,
            skipped,
            failed,
        }
    }

    #[tokio::test]
    async fn given_user_without_address_when_run_then_others_get_the_email() {
        let rows = vec![row(), row(), row()];
        let account_emails = FakeAccountEmails {
            others: HashMap::from([
                (rows[0].user_id, Ok(None)),
                (rows[1].user_id, Err(PrincipalReadError::Database)),
            ]),
        };
        let outbox = FakeOutbox {
            rows,
            ..FakeOutbox::default()
        };

        let result = run(outbox, account_emails).await;

        assert_eq!(result, (count(1, 1, 1), vec![2]));
    }

    #[tokio::test]
    async fn given_send_and_database_errors_when_run_then_the_step_continues() {
        let outbox = FakeOutbox {
            rows: vec![row(), row(), row(), row()],
            results: Mutex::new(VecDeque::from([
                Err(SendReminderError::Send),
                Err(SendReminderError::Database),
                Ok(SendOutcome::NoLongerPending),
            ])),
            ..FakeOutbox::default()
        };

        let result = run(outbox, FakeAccountEmails::default()).await;

        assert_eq!(result, (count(1, 1, 2), vec![0, 1, 2, 3]));
    }

    #[tokio::test]
    async fn given_timeout_when_run_then_the_step_stops() {
        let outbox = FakeOutbox {
            rows: vec![row(), row()],
            results: Mutex::new(VecDeque::from([Err(SendReminderError::Timeout)])),
            ..FakeOutbox::default()
        };

        let result = run(outbox, FakeAccountEmails::default()).await;

        assert_eq!(result, (count(0, 0, 1), vec![0]));
    }
}
