use std::error::Error;

use async_trait::async_trait;
use chrono::NaiveDateTime;
use uuid::Uuid;

use crate::application::alert::fired_alert::FiredAlert;
use crate::domain::alert::alert::Alert;
use crate::domain::alert::alert_id::AlertId;
use crate::domain::alert::lead_days::LeadDays;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RemoveLeadDayOutcome {
    /// The user has no Alert on the Document, or the Alert does not have the
    /// lead day.
    NotFound,
    Removed(Alert),
    /// The lead day was the last one, so the Alert does not exist now.
    AlertDeleted,
}

/// Port for Alerts that are linked to a Document.
#[async_trait]
pub trait DocumentAlertRepository: Send + Sync {
    async fn find_by_document(&self, document_id: &Uuid) -> Result<Option<Alert>, Box<dyn Error>>;

    /// Links `alert` to the Document. Returns the existing Alert when one is linked.
    async fn enable(&self, document_id: &Uuid, alert: Alert) -> Result<Alert, Box<dyn Error>>;

    /// True when an Alert was removed.
    async fn disable(&self, document_id: &Uuid) -> Result<bool, Box<dyn Error>>;

    /// Adds a pending lead day. A lead day that exists stays with no change.
    /// `None` when the Document has no Alert.
    async fn add_lead_day(
        &self,
        document_id: &Uuid,
        lead_days: LeadDays,
    ) -> Result<Option<Alert>, Box<dyn Error>>;

    /// Deletes the Alert when it has no lead day after the removal. Changes
    /// only an Alert of the user.
    async fn remove_lead_day(
        &self,
        document_id: &Uuid,
        user_id: &Uuid,
        lead_days: LeadDays,
    ) -> Result<RemoveLeadDayOutcome, Box<dyn Error>>;

    /// Lead days of the user that fired, are not dismissed, and are not
    /// snoozed at `now`. The earliest expiry date is first.
    async fn list_fired(
        &self,
        user_id: &Uuid,
        now: NaiveDateTime,
    ) -> Result<Vec<FiredAlert>, Box<dyn Error>>;

    /// False when the user has no such lead day that fired.
    async fn dismiss(
        &self,
        alert_id: &AlertId,
        user_id: &Uuid,
        lead_days: LeadDays,
        now: NaiveDateTime,
    ) -> Result<bool, Box<dyn Error>>;

    /// False when the user has no such lead day that fired and is not dismissed.
    async fn snooze(
        &self,
        alert_id: &AlertId,
        user_id: &Uuid,
        lead_days: LeadDays,
        until: NaiveDateTime,
    ) -> Result<bool, Box<dyn Error>>;
}

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::HashMap;

    use tokio::sync::Mutex;

    use super::*;
    use crate::domain::alert::alert_lead_day::{AlertLeadDay, LeadDayState};
    use crate::domain::document::Document;

    /// In-memory `DocumentAlertRepository` for tests in any layer.
    #[derive(Default)]
    pub(crate) struct DocumentAlertCollection {
        pub(crate) alerts: Mutex<HashMap<Uuid, Alert>>,
        /// The Documents that `list_fired` reads the title and date from.
        pub(crate) documents: Mutex<HashMap<Uuid, Document>>,
    }

    fn with_lead_days(alert: &Alert, lead_days: Vec<AlertLeadDay>) -> Alert {
        Alert::from_stored(alert.id, alert.user_id, alert.created_at, lead_days)
    }

    impl DocumentAlertCollection {
        /// Changes one fired lead day of the user. False when none matches.
        async fn change_fired_lead_day(
            &self,
            alert_id: &AlertId,
            user_id: &Uuid,
            lead_days: LeadDays,
            change: impl FnOnce(&mut AlertLeadDay) -> bool + Send,
        ) -> bool {
            let mut alerts = self.alerts.lock().await;
            let Some(alert) = alerts
                .values_mut()
                .find(|alert| alert.id == *alert_id && alert.user_id == *user_id)
            else {
                return false;
            };
            let mut rows = alert.lead_days().to_vec();
            let changed = rows
                .iter_mut()
                .find(|row| row.lead_days == lead_days && row.fired_at.is_some())
                .is_some_and(change);
            *alert = with_lead_days(alert, rows);
            changed
        }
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

        async fn add_lead_day(
            &self,
            document_id: &Uuid,
            lead_days: LeadDays,
        ) -> Result<Option<Alert>, Box<dyn Error>> {
            let mut alerts = self.alerts.lock().await;
            let Some(alert) = alerts.get_mut(document_id) else {
                return Ok(None);
            };
            // A duplicate is not an error for this port.
            let _ = alert.add_lead_day(lead_days);
            Ok(Some(alert.clone()))
        }

        async fn remove_lead_day(
            &self,
            document_id: &Uuid,
            user_id: &Uuid,
            lead_days: LeadDays,
        ) -> Result<RemoveLeadDayOutcome, Box<dyn Error>> {
            let mut alerts = self.alerts.lock().await;
            let Some(alert) = alerts
                .get_mut(document_id)
                .filter(|alert| alert.user_id == *user_id)
            else {
                return Ok(RemoveLeadDayOutcome::NotFound);
            };
            let mut rows = alert.lead_days().to_vec();
            rows.retain(|row| row.lead_days != lead_days);
            if rows.len() == alert.lead_days().len() {
                return Ok(RemoveLeadDayOutcome::NotFound);
            }
            if rows.is_empty() {
                alerts.remove(document_id);
                return Ok(RemoveLeadDayOutcome::AlertDeleted);
            }
            *alert = with_lead_days(alert, rows);
            Ok(RemoveLeadDayOutcome::Removed(alert.clone()))
        }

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

        async fn dismiss(
            &self,
            alert_id: &AlertId,
            user_id: &Uuid,
            lead_days: LeadDays,
            now: NaiveDateTime,
        ) -> Result<bool, Box<dyn Error>> {
            Ok(self
                .change_fired_lead_day(alert_id, user_id, lead_days, |row| {
                    row.dismissed_at = Some(now);
                    true
                })
                .await)
        }

        async fn snooze(
            &self,
            alert_id: &AlertId,
            user_id: &Uuid,
            lead_days: LeadDays,
            until: NaiveDateTime,
        ) -> Result<bool, Box<dyn Error>> {
            Ok(self
                .change_fired_lead_day(alert_id, user_id, lead_days, |row| {
                    if row.dismissed_at.is_some() {
                        return false;
                    }
                    row.snoozed_until = Some(until);
                    true
                })
                .await)
        }
    }
}
