use chrono::NaiveDateTime;

/// What a new expiry date means for the reminders of a Document.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExpiryChange {
    Unchanged,
    Renewed,
    Cleared,
}

impl ExpiryChange {
    /// Reminders are for one calendar date, so the time of day does not count.
    pub fn between(previous: Option<NaiveDateTime>, next: Option<NaiveDateTime>) -> Self {
        let date = |time: Option<NaiveDateTime>| time.map(|time| time.date());
        match (date(previous), date(next)) {
            (previous, next) if previous == next => Self::Unchanged,
            (_, Some(_)) => Self::Renewed,
            (_, None) => Self::Cleared,
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use super::*;

    fn at(month: u32, hour: u32) -> NaiveDateTime {
        NaiveDate::from_ymd_opt(2027, month, 1)
            .unwrap()
            .and_hms_opt(hour, 0, 0)
            .unwrap()
    }

    #[test]
    fn given_two_expiry_dates_when_compared_then_returns_the_change() {
        for (previous, next, expected) in [
            (None, None, ExpiryChange::Unchanged),
            (Some(at(3, 0)), Some(at(3, 0)), ExpiryChange::Unchanged),
            (Some(at(3, 0)), Some(at(3, 15)), ExpiryChange::Unchanged),
            (Some(at(3, 0)), Some(at(4, 0)), ExpiryChange::Renewed),
            (None, Some(at(3, 0)), ExpiryChange::Renewed),
            (Some(at(3, 0)), None, ExpiryChange::Cleared),
        ] {
            assert_eq!(
                ExpiryChange::between(previous, next),
                expected,
                "{previous:?} -> {next:?}"
            );
        }
    }
}
