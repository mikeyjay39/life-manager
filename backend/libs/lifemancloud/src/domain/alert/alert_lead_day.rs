use chrono::NaiveDateTime;

use crate::domain::alert::lead_days::LeadDays;

/// One lead time of an Alert and what happened to it. Times are UTC.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AlertLeadDay {
    pub lead_days: LeadDays,
    pub fired_at: Option<NaiveDateTime>,
    pub dismissed_at: Option<NaiveDateTime>,
    pub snoozed_until: Option<NaiveDateTime>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LeadDayState {
    Pending,
    Active { fired_at: NaiveDateTime },
    Snoozed { until: NaiveDateTime },
    Dismissed { dismissed_at: NaiveDateTime },
}

impl AlertLeadDay {
    pub fn pending(lead_days: LeadDays) -> Self {
        Self {
            lead_days,
            fired_at: None,
            dismissed_at: None,
            snoozed_until: None,
        }
    }

    pub fn state(&self, now: NaiveDateTime) -> LeadDayState {
        if let Some(dismissed_at) = self.dismissed_at {
            return LeadDayState::Dismissed { dismissed_at };
        }
        let Some(fired_at) = self.fired_at else {
            return LeadDayState::Pending;
        };
        match self.snoozed_until {
            Some(until) if until > now => LeadDayState::Snoozed { until },
            _ => LeadDayState::Active { fired_at },
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDate, NaiveDateTime, TimeDelta};

    use super::*;

    fn now() -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2026, 12, 31)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
    }

    fn given_pending() -> AlertLeadDay {
        AlertLeadDay::pending(LeadDays::try_new(30).unwrap())
    }

    fn given_fired() -> AlertLeadDay {
        AlertLeadDay {
            fired_at: Some(now() - TimeDelta::days(2)),
            ..given_pending()
        }
    }

    #[test]
    fn given_new_lead_day_when_state_read_then_pending() {
        assert_eq!(given_pending().state(now()), LeadDayState::Pending);
    }

    #[test]
    fn given_fired_lead_day_when_state_read_then_active() {
        assert_eq!(
            given_fired().state(now()),
            LeadDayState::Active {
                fired_at: now() - TimeDelta::days(2)
            }
        );
    }

    #[test]
    fn given_snooze_in_future_when_state_read_then_snoozed() {
        let until = now() + TimeDelta::seconds(1);
        let lead_day = AlertLeadDay {
            snoozed_until: Some(until),
            ..given_fired()
        };

        assert_eq!(lead_day.state(now()), LeadDayState::Snoozed { until });
    }

    #[test]
    fn given_snooze_ending_now_when_state_read_then_active() {
        let lead_day = AlertLeadDay {
            snoozed_until: Some(now()),
            ..given_fired()
        };

        assert!(matches!(lead_day.state(now()), LeadDayState::Active { .. }));
    }

    #[test]
    fn given_dismissed_and_snoozed_lead_day_when_state_read_then_dismissed() {
        let lead_day = AlertLeadDay {
            dismissed_at: Some(now()),
            snoozed_until: Some(now() + TimeDelta::days(1)),
            ..given_fired()
        };

        assert_eq!(
            lead_day.state(now()),
            LeadDayState::Dismissed {
                dismissed_at: now()
            }
        );
    }
}
