use std::error::Error;

use async_trait::async_trait;

use crate::domain::alert::alert::Alert;
use crate::domain::alert::alert_id::AlertId;

/// Port for Alert persistence.
#[async_trait]
pub trait AlertRepository: Send + Sync {
    /// Stores a new Alert with its lead days.
    async fn save(&self, alert: Alert) -> Result<Alert, Box<dyn Error>>;

    async fn get(&self, alert_id: &AlertId) -> Result<Option<Alert>, Box<dyn Error>>;

    /// True when a row was removed.
    async fn delete(&self, alert_id: &AlertId) -> Result<bool, Box<dyn Error>>;
}
