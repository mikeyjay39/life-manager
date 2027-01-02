use std::cmp::Reverse;

use chrono::NaiveDateTime;
use uuid::Uuid;

use crate::domain::alert::alert_error::AlertError;
use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::alert_lead_day::AlertLeadDay;
use crate::domain::alert::lead_days::LeadDays;

/// Reminders for one expiry date of one user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Alert {
    pub id: AlertId,
    pub user_id: Uuid,
    pub created_at: NaiveDateTime,
    /// Unique lead times, from the largest to the smallest.
    lead_days: Vec<AlertLeadDay>,
}

impl Alert {
    pub fn new(
        user_id: Uuid,
        created_at: NaiveDateTime,
        lead_days: &[LeadDays],
    ) -> Result<Self, AlertError> {
        if lead_days.is_empty() {
            return Err(AlertError::NoLeadDays);
        }
        let mut alert = Self {
            id: AlertId::new(),
            user_id,
            created_at,
            lead_days: Vec::with_capacity(lead_days.len()),
        };
        for &days in lead_days {
            alert.add_lead_day(days)?;
        }
        Ok(alert)
    }

    /// Rebuilds an Alert from the database, which keeps lead days unique.
    pub fn from_stored(
        id: AlertId,
        user_id: Uuid,
        created_at: NaiveDateTime,
        mut lead_days: Vec<AlertLeadDay>,
    ) -> Self {
        lead_days.sort_by_key(|row| Reverse(row.lead_days));
        Self {
            id,
            user_id,
            created_at,
            lead_days,
        }
    }

    pub fn lead_days(&self) -> &[AlertLeadDay] {
        &self.lead_days
    }

    pub fn add_lead_day(&mut self, lead_days: LeadDays) -> Result<(), AlertError> {
        match self
            .lead_days
            .binary_search_by_key(&Reverse(lead_days), |row| Reverse(row.lead_days))
        {
            Ok(_) => Err(AlertError::DuplicateLeadDay(lead_days.value())),
            Err(position) => {
                self.lead_days
                    .insert(position, AlertLeadDay::pending(lead_days));
                Ok(())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;

    fn lead(days: i32) -> LeadDays {
        LeadDays::try_new(days).unwrap()
    }

    fn given_alert(days: &[i32]) -> Result<Alert, AlertError> {
        let created_at = NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap();
        let lead_days: Vec<LeadDays> = days.iter().copied().map(lead).collect();
        Alert::new(Uuid::new_v4(), created_at, &lead_days)
    }

    fn stored_days(alert: &Alert) -> Vec<i32> {
        alert
            .lead_days()
            .iter()
            .map(|row| row.lead_days.value())
            .collect()
    }

    #[test]
    fn given_lead_day_thirty_when_added_again_then_returns_duplicate_lead_day() {
        let mut alert = given_alert(&[30]).unwrap();

        let result = alert.add_lead_day(lead(30));

        assert_eq!(result, Err(AlertError::DuplicateLeadDay(30)));
        assert_eq!(stored_days(&alert), vec![30]);
    }

    #[test]
    fn given_duplicate_lead_days_when_alert_created_then_returns_duplicate_lead_day() {
        assert_eq!(
            given_alert(&[30, 30]).err(),
            Some(AlertError::DuplicateLeadDay(30))
        );
    }

    #[test]
    fn given_no_lead_days_when_alert_created_then_returns_no_lead_days() {
        assert_eq!(given_alert(&[]).err(), Some(AlertError::NoLeadDays));
    }

    #[test]
    fn given_unsorted_lead_days_when_alert_created_then_rows_are_largest_first() {
        let mut alert = given_alert(&[1, 90, 7]).unwrap();

        alert.add_lead_day(lead(30)).unwrap();

        assert_eq!(stored_days(&alert), vec![90, 30, 7, 1]);
    }
}
