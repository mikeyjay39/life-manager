use auth::EmailMessage;
use backend_utils::EmailAddress;
use chrono::NaiveDate;
use uuid::Uuid;

use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::lead_days::LeadDays;

/// A fired lead day that has no reminder email yet.
///
/// No `Debug`: the title must not get into a log.
#[derive(Clone, PartialEq, Eq)]
pub struct PendingReminderEmail {
    pub alert_id: AlertId,
    pub user_id: Uuid,
    pub lead_days: LeadDays,
    pub document_title: String,
    pub expire_on: NaiveDate,
}

/// The reminder as plain text. The email adapters log the subject, so the title is
/// only in the body.
pub fn reminder_email_message(
    to: EmailAddress,
    reminder: &PendingReminderEmail,
    today: NaiveDate,
) -> EmailMessage {
    let days_left = match (reminder.expire_on - today).num_days() {
        0 => "The document expires today.".to_string(),
        1 => "1 day left until the document expires.".to_string(),
        days => format!("{days} days left until the document expires."),
    };
    EmailMessage {
        to,
        subject: "A document expires soon".to_string(),
        body: format!(
            "Document: {title}\n\
             Expiry date: {expire_on}\n\
             {days_left}\n\n\
             To stop these emails, turn off the alerts for the document in Lifemancloud.\n",
            title = reminder.document_title,
            expire_on = reminder.expire_on.format("%Y-%m-%d"),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2027, 3, day).unwrap()
    }

    fn message(today: NaiveDate) -> EmailMessage {
        let reminder = PendingReminderEmail {
            alert_id: AlertId::new(),
            user_id: Uuid::new_v4(),
            lead_days: LeadDays::try_new(30).unwrap(),
            document_title: "Passport".to_string(),
            expire_on: date(10),
        };
        reminder_email_message(
            EmailAddress::parse("user@example.com").unwrap(),
            &reminder,
            today,
        )
    }

    #[test]
    fn given_reminder_when_written_then_body_has_title_date_and_days_left() {
        let message = message(date(1));

        assert_eq!(message.to.as_str(), "user@example.com");
        assert_eq!(message.subject, "A document expires soon");
        assert_eq!(
            message.body,
            "Document: Passport\n\
             Expiry date: 2027-03-10\n\
             9 days left until the document expires.\n\n\
             To stop these emails, turn off the alerts for the document in Lifemancloud.\n"
        );
    }

    #[test]
    fn given_one_day_or_no_day_left_when_written_then_text_is_correct() {
        for (today, text) in [
            (date(9), "1 day left until the document expires."),
            (date(10), "The document expires today."),
        ] {
            assert!(message(today).body.contains(text), "{today}");
        }
    }
}
