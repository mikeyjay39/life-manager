use chrono::{Days, NaiveDate};

use crate::domain::alert::alert_error::AlertError;

pub const MAX_LEAD_DAYS: i32 = 3650;

/// How many days before the expiry date an Alert fires.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct LeadDays(i32);

/// Lead times of a new Alert when the caller does not choose any.
pub const DEFAULT_LEAD_DAYS: [LeadDays; 5] = [
    LeadDays(90),
    LeadDays(60),
    LeadDays(30),
    LeadDays(7),
    LeadDays(1),
];

impl LeadDays {
    pub fn try_new(days: i32) -> Result<Self, AlertError> {
        if !(0..=MAX_LEAD_DAYS).contains(&days) {
            return Err(AlertError::InvalidLeadDays(days));
        }
        Ok(Self(days))
    }

    pub fn value(self) -> i32 {
        self.0
    }

    /// The date on which this lead time starts, for something that expires on `expire_on`.
    pub fn due_on(self, expire_on: NaiveDate) -> NaiveDate {
        expire_on
            .checked_sub_days(Days::new(u64::from(self.0.unsigned_abs())))
            .unwrap_or(NaiveDate::MIN)
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;

    fn date(year: i32, month: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(year, month, day).unwrap()
    }

    #[test]
    fn given_minus_one_when_built_then_returns_invalid_lead_days() {
        assert_eq!(LeadDays::try_new(-1), Err(AlertError::InvalidLeadDays(-1)));
    }

    #[test]
    fn given_zero_when_built_then_is_valid() {
        assert_eq!(LeadDays::try_new(0).map(LeadDays::value), Ok(0));
    }

    #[test]
    fn given_maximum_when_built_then_is_valid() {
        assert_eq!(LeadDays::try_new(3650).map(LeadDays::value), Ok(3650));
    }

    #[test]
    fn given_one_over_maximum_when_built_then_returns_invalid_lead_days() {
        assert_eq!(
            LeadDays::try_new(3651),
            Err(AlertError::InvalidLeadDays(3651))
        );
    }

    #[test]
    fn given_lead_time_when_due_date_computed_then_subtracts_the_days() {
        let lead_days = LeadDays::try_new(30).unwrap();

        assert_eq!(lead_days.due_on(date(2027, 1, 15)), date(2026, 12, 16));
    }

    #[test]
    fn given_earliest_date_when_due_date_computed_then_saturates() {
        let lead_days = LeadDays::try_new(1).unwrap();

        assert_eq!(lead_days.due_on(NaiveDate::MIN), NaiveDate::MIN);
    }
}
