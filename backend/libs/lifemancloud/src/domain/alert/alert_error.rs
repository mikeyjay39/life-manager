use std::error::Error;
use std::fmt;

use crate::domain::alert::lead_days::MAX_LEAD_DAYS;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AlertError {
    InvalidLeadDays(i32),
    DuplicateLeadDay(i32),
    NoLeadDays,
}

impl fmt::Display for AlertError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidLeadDays(days) => write!(
                f,
                "invalid lead days {days}: use a number from 0 to {MAX_LEAD_DAYS}"
            ),
            Self::DuplicateLeadDay(days) => write!(f, "lead day {days} is in the alert twice"),
            Self::NoLeadDays => write!(f, "an alert needs at least one lead day"),
        }
    }
}

impl Error for AlertError {}
