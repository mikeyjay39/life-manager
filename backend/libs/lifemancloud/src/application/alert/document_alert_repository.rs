use std::error::Error;

use async_trait::async_trait;
use uuid::Uuid;

use crate::domain::alert::alert::Alert;

/// Port for the link between a Document and its Alert.
#[async_trait]
pub trait DocumentAlertRepository: Send + Sync {
    async fn find_by_document(&self, document_id: &Uuid) -> Result<Option<Alert>, Box<dyn Error>>;

    /// Links `alert` to the Document. Returns the existing Alert when one is linked.
    async fn enable(&self, document_id: &Uuid, alert: Alert) -> Result<Alert, Box<dyn Error>>;

    /// True when an Alert was removed.
    async fn disable(&self, document_id: &Uuid) -> Result<bool, Box<dyn Error>>;
}

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::HashMap;

    use tokio::sync::Mutex;

    use super::*;

    /// In-memory `DocumentAlertRepository` for tests in any layer.
    #[derive(Default)]
    pub(crate) struct DocumentAlertCollection {
        pub(crate) alerts: Mutex<HashMap<Uuid, Alert>>,
    }

    #[async_trait]
    impl DocumentAlertRepository for DocumentAlertCollection {
        async fn find_by_document(
            &self,
            document_id: &Uuid,
        ) -> Result<Option<Alert>, Box<dyn Error>> {
            Ok(self.alerts.lock().await.get(document_id).cloned())
        }

        async fn enable(&self, document_id: &Uuid, alert: Alert) -> Result<Alert, Box<dyn Error>> {
            let mut alerts = self.alerts.lock().await;
            Ok(alerts.entry(*document_id).or_insert(alert).clone())
        }

        async fn disable(&self, document_id: &Uuid) -> Result<bool, Box<dyn Error>> {
            Ok(self.alerts.lock().await.remove(document_id).is_some())
        }
    }
}
