use chrono::{NaiveDate, NaiveDateTime};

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

/// What one scan does to the lead days of one Alert.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct DueReminders {
    /// The lead time to show to the user.
    pub fire: Option<LeadDays>,
    /// Lead times that a more urgent one replaces. They are never shown.
    pub retire: Vec<LeadDays>,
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

    /// True when the lead day did not fire and is not dismissed.
    pub fn is_pending(&self) -> bool {
        self.fired_at.is_none() && self.dismissed_at.is_none()
    }

    /// Selects the lead days of one Alert to fire and to retire on `today`.
    ///
    /// Only the smallest due lead time can fire. A larger one that did not fire is
    /// retired, so that the user gets one reminder and never an older one later.
    pub fn select_due_reminders(
        today: NaiveDate,
        expire_on: NaiveDate,
        lead_days: &[Self],
    ) -> DueReminders {
        let due = lead_days
            .iter()
            .filter(|row| row.lead_days.due_on(expire_on) <= today);
        // Fired and dismissed rows count: they block each larger lead time.
        let Some(most_urgent) = due.clone().min_by_key(|row| row.lead_days) else {
            return DueReminders::default();
        };
        DueReminders {
            fire: most_urgent.is_pending().then_some(most_urgent.lead_days),
            retire: due
                .filter(|row| row.lead_days > most_urgent.lead_days && row.is_pending())
                .map(|row| row.lead_days)
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::{Days, NaiveDate, NaiveDateTime, TimeDelta};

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

    fn today() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 31).unwrap()
    }

    fn expires_in(days: u64) -> NaiveDate {
        today().checked_add_days(Days::new(days)).unwrap()
    }

    fn earlier() -> NaiveDateTime {
        today().and_hms_opt(0, 0, 0).unwrap()
    }

    fn lead(days: i32) -> LeadDays {
        LeadDays::try_new(days).unwrap()
    }

    fn pending(days: i32) -> AlertLeadDay {
        AlertLeadDay::pending(lead(days))
    }

    fn fired(days: i32) -> AlertLeadDay {
        AlertLeadDay {
            fired_at: Some(earlier()),
            ..pending(days)
        }
    }

    fn dismissed(days: i32) -> AlertLeadDay {
        AlertLeadDay {
            dismissed_at: Some(earlier()),
            ..fired(days)
        }
    }

    fn reminders(fire: Option<i32>, retire: &[i32]) -> DueReminders {
        DueReminders {
            fire: fire.map(lead),
            retire: retire.iter().copied().map(lead).collect(),
        }
    }

    #[test]
    fn given_expiry_in_thirty_days_when_selected_then_thirty_fires() {
        let selected = AlertLeadDay::select_due_reminders(today(), expires_in(30), &[pending(30)]);

        assert_eq!(selected, reminders(Some(30), &[]));
    }

    #[test]
    fn given_expiry_in_thirty_one_days_when_selected_then_nothing_fires() {
        let selected = AlertLeadDay::select_due_reminders(today(), expires_in(31), &[pending(30)]);

        assert_eq!(selected, reminders(None, &[]));
    }

    #[test]
    fn given_three_due_lead_days_when_selected_then_smallest_fires_and_others_retire() {
        let rows = [pending(90), pending(60), pending(30), pending(7)];

        let selected = AlertLeadDay::select_due_reminders(today(), expires_in(30), &rows);

        assert_eq!(selected, reminders(Some(30), &[90, 60]));
    }

    #[test]
    fn given_fired_smallest_due_lead_day_when_selected_then_nothing_changes() {
        let rows = [dismissed(90), fired(30)];

        let selected = AlertLeadDay::select_due_reminders(today(), expires_in(30), &rows);

        assert_eq!(selected, reminders(None, &[]));
    }

    #[test]
    fn given_larger_pending_lead_day_after_a_fired_one_when_selected_then_it_retires() {
        let rows = [pending(60), fired(30)];

        let selected = AlertLeadDay::select_due_reminders(today(), expires_in(30), &rows);

        assert_eq!(selected, reminders(None, &[60]));
    }

    #[test]
    fn given_dismissed_lead_day_when_selected_then_it_does_not_fire() {
        let never_fired = AlertLeadDay {
            fired_at: None,
            ..dismissed(30)
        };

        let selected = AlertLeadDay::select_due_reminders(today(), expires_in(30), &[never_fired]);

        assert_eq!(selected, reminders(None, &[]));
    }

    #[test]
    fn given_expiry_yesterday_when_selected_then_lead_day_one_fires() {
        let yesterday = today().pred_opt().unwrap();

        let selected = AlertLeadDay::select_due_reminders(today(), yesterday, &[pending(1)]);

        assert_eq!(selected, reminders(Some(1), &[]));
    }

    #[test]
    fn given_expiry_today_when_selected_then_lead_day_zero_fires() {
        let selected = AlertLeadDay::select_due_reminders(today(), today(), &[pending(0)]);

        assert_eq!(selected, reminders(Some(0), &[]));
    }
}
