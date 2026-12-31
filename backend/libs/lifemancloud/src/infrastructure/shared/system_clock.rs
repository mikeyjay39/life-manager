use chrono::{NaiveDateTime, Utc};

use crate::application::alert::clock::Clock;

pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> NaiveDateTime {
        Utc::now().naive_utc()
    }
}
