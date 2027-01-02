use std::error::Error;

use async_trait::async_trait;
use chrono::NaiveDateTime;

/// What one scan changed.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct FiredCount {
    pub fired: usize,
    pub retired: usize,
}

/// Use-case port that fires the due lead days of all users.
#[async_trait]
pub trait DueAlertScanner: Send + Sync {
    /// Fires and retires the lead days that are due at `now` (UTC). A lead day
    /// counts for one call only, also when two calls run at the same time.
    async fn fire_due(
        &self,
        now: NaiveDateTime,
    ) -> Result<FiredCount, Box<dyn Error + Send + Sync>>;
}
