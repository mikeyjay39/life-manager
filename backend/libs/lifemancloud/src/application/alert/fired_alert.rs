use chrono::{NaiveDate, NaiveDateTime};
use uuid::Uuid;

use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::lead_days::LeadDays;

/// Read model of one lead day that fired, with its Document. Times are UTC.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FiredAlert {
    pub alert_id: AlertId,
    pub document_id: Uuid,
    pub document_title: String,
    pub expire_date: NaiveDateTime,
    pub lead_days: LeadDays,
    pub fired_at: NaiveDateTime,
}

impl FiredAlert {
    /// Calendar days from `today` to the expiry date. Negative after that date.
    pub fn days_left(&self, today: NaiveDate) -> i32 {
        let days = (self.expire_date.date() - today).num_days();
        // Saturates, but chrono dates span far fewer days than `i32` holds.
        i32::try_from(days).unwrap_or(if days < 0 { i32::MIN } else { i32::MAX })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(month: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2027, month, day).unwrap()
    }

    fn given_fired_alert_expiring_on(expire_on: NaiveDate) -> FiredAlert {
        FiredAlert {
            alert_id: AlertId::new(),
            document_id: Uuid::new_v4(),
            document_title: "Passport".to_string(),
            expire_date: expire_on.and_hms_opt(0, 0, 0).unwrap(),
            lead_days: LeadDays::try_new(7).unwrap(),
            fired_at: date(1, 1).and_hms_opt(0, 0, 0).unwrap(),
        }
    }

    #[test]
    fn given_dates_around_the_expiry_date_when_days_left_read_then_counts_calendar_days() {
        let fired = given_fired_alert_expiring_on(date(3, 10));

        for (today, days_left) in [(date(3, 1), 9), (date(3, 10), 0), (date(3, 12), -2)] {
            assert_eq!(fired.days_left(today), days_left, "{today}");
        }
    }
}
