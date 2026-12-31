use std::error::Error;

use async_trait::async_trait;
use auth::EmailMessage;
use chrono::{NaiveDate, NaiveDateTime};

use crate::application::alert::reminder_email::PendingReminderEmail;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendOutcome {
    Sent,
    /// Another run sent the email, or the lead day or its Document changed.
    NoLongerPending,
}

/// Why no delivery is recorded. It carries no detail, because a provider response can
/// repeat the message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendReminderError {
    /// The provider did not answer in time.
    Timeout,
    Send,
    Database,
}

/// Use-case port for the reminder emails that are not sent yet.
#[async_trait]
pub trait ReminderEmailOutbox: Send + Sync {
    /// Fired lead days that are not dismissed, have no email delivery, and whose
    /// Document does not expire before `today`.
    async fn pending(
        &self,
        today: NaiveDate,
    ) -> Result<Vec<PendingReminderEmail>, Box<dyn Error + Send + Sync>>;

    /// Checks the row again, sends, and records the delivery in one transaction.
    async fn send_once(
        &self,
        reminder: &PendingReminderEmail,
        message: EmailMessage,
        now: NaiveDateTime,
    ) -> Result<SendOutcome, SendReminderError>;
}
