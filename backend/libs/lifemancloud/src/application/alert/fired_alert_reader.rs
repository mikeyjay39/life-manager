use std::error::Error;

use async_trait::async_trait;
use chrono::NaiveDateTime;
use uuid::Uuid;

use crate::application::alert::fired_alert::FiredAlert;

/// Read port for the fired list, which joins Alerts and Documents.
#[async_trait]
pub trait FiredAlertReader: Send + Sync {
    /// Lead days of the user that fired, are not dismissed, and are not
    /// snoozed at `now`. The earliest expiry date is first.
    async fn list_fired(
        &self,
        user_id: &Uuid,
        now: NaiveDateTime,
    ) -> Result<Vec<FiredAlert>, Box<dyn Error>>;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::alert::alert_lead_day::LeadDayState;
    use crate::domain::alert::document_alert_repository::tests::DocumentAlertCollection;

    #[async_trait]
    impl FiredAlertReader for DocumentAlertCollection {
        async fn list_fired(
            &self,
            user_id: &Uuid,
            now: NaiveDateTime,
        ) -> Result<Vec<FiredAlert>, Box<dyn Error>> {
            let alerts = self.alerts.lock().await;
            let documents = self.documents.lock().await;
            let mut fired = Vec::new();
            for (document_id, alert) in alerts.iter().filter(|(_, a)| a.user_id == *user_id) {
                let Some(document) = documents.get(document_id) else {
                    continue;
                };
                let Some(expire_date) = document.expire_date else {
                    continue;
                };
                for row in alert.lead_days() {
                    if let LeadDayState::Active { fired_at } = row.state(now) {
                        fired.push(FiredAlert {
                            alert_id: alert.id,
                            document_id: *document_id,
                            document_title: document.title.clone(),
                            expire_date,
                            lead_days: row.lead_days,
                            fired_at,
                        });
                    }
                }
            }
            fired.sort_by_key(|item| (item.expire_date, item.lead_days));
            Ok(fired)
        }
    }
}
