use auth::AuthUser;
use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use backend_utils::app_result::ApiResult;
use backend_utils::{AppError, AppResponse, AppResult};
use chrono::{NaiveDateTime, Utc};
use uuid::Uuid;

use crate::application::alert::add_alert_lead_day_command::AddAlertLeadDayCommand;
use crate::application::alert::disable_document_alerts_command::DisableDocumentAlertsCommand;
use crate::application::alert::dismiss_alert_command::DismissAlertCommand;
use crate::application::alert::enable_document_alerts_command::EnableDocumentAlertsCommand;
use crate::application::alert::get_document_alerts_query::GetDocumentAlertsQuery;
use crate::application::alert::list_fired_alerts_query::ListFiredAlertsQuery;
use crate::application::alert::remove_alert_lead_day_command::RemoveAlertLeadDayCommand;
use crate::application::alert::snooze_alert_command::SnoozeAlertCommand;
use crate::domain::alert::lead_days::LeadDays;
use crate::infrastructure::alert::alert_api_types::{
    DocumentAlertsDto, EnableDocumentAlertsCommandDto, FiredAlertDto, SnoozeAlertCommandDto,
};
use crate::infrastructure::alert::alert_state::AlertState;

pub async fn get_document_alerts(
    AuthUser {
        user_id,
        tenant: _tenant,
    }: AuthUser,
    State(AlertState(use_cases)): State<AlertState>,
    Path(document_id): Path<Uuid>,
) -> ApiResult<DocumentAlertsDto> {
    let alert = GetDocumentAlertsQuery::new(document_id, user_id, use_cases)
        .execute()
        .await?;
    AppResponse::ok(DocumentAlertsDto::from_alert(document_id, alert.as_ref()))
}

/// The current time in UTC.
fn now() -> NaiveDateTime {
    Utc::now().naive_utc()
}

fn parse_lead_days(days: i32) -> AppResult<LeadDays> {
    LeadDays::try_new(days).map_err(|e| AppError::Validation(e.to_string()))
}

/// Turns on the alerts of a Document. Alerts that are on do not change.
///
/// ```text
/// Client -> enable_document_alerts : PUT (empty body or { lead_days? })
/// enable_document_alerts -> EnableDocumentAlertsCommand : execute
/// EnableDocumentAlertsCommand -> DocumentRepository : load_owned_document
/// EnableDocumentAlertsCommand -> DocumentAlertRepository : find_by_document
/// EnableDocumentAlertsCommand -> EnableDocumentAlertsCommand : drop past lead days
/// EnableDocumentAlertsCommand -> DocumentAlertRepository : enable
/// DocumentAlertRepository -> SQLite : alert, lead days, link (one transaction)
/// enable_document_alerts --> Client : 200 DocumentAlertsDto
/// ```
pub async fn enable_document_alerts(
    AuthUser {
        user_id,
        tenant: _tenant,
    }: AuthUser,
    State(AlertState(use_cases)): State<AlertState>,
    Path(document_id): Path<Uuid>,
    body: Bytes,
) -> ApiResult<DocumentAlertsDto> {
    let command = parse_enable_body(&body)?;
    let lead_days = command
        .lead_days
        .map(|days| days.into_iter().map(parse_lead_days).collect())
        .transpose()?;
    let alert = EnableDocumentAlertsCommand::new(document_id, user_id, lead_days, now(), use_cases)
        .execute()
        .await?;
    AppResponse::ok(DocumentAlertsDto::from_alert(document_id, Some(&alert)))
}

/// The body is optional. `Option<Json<_>>` is not used, because it refuses an
/// empty body that has a JSON content type.
fn parse_enable_body(body: &[u8]) -> AppResult<EnableDocumentAlertsCommandDto> {
    if body.is_empty() {
        return Ok(EnableDocumentAlertsCommandDto::default());
    }
    serde_json::from_slice(body)
        .map_err(|e| AppError::Validation(format!("invalid request body: {e}")))
}

pub async fn disable_document_alerts(
    AuthUser {
        user_id,
        tenant: _tenant,
    }: AuthUser,
    State(AlertState(use_cases)): State<AlertState>,
    Path(document_id): Path<Uuid>,
) -> ApiResult<()> {
    DisableDocumentAlertsCommand::new(document_id, user_id, use_cases)
        .execute()
        .await?;
    AppResponse::no_content()
}

pub async fn add_alert_lead_day(
    AuthUser {
        user_id,
        tenant: _tenant,
    }: AuthUser,
    State(AlertState(use_cases)): State<AlertState>,
    Path((document_id, lead_days)): Path<(Uuid, i32)>,
) -> ApiResult<DocumentAlertsDto> {
    let lead_days = parse_lead_days(lead_days)?;
    let alert = AddAlertLeadDayCommand::new(document_id, user_id, lead_days, now(), use_cases)
        .execute()
        .await?;
    AppResponse::ok(DocumentAlertsDto::from_alert(document_id, Some(&alert)))
}

pub async fn remove_alert_lead_day(
    AuthUser {
        user_id,
        tenant: _tenant,
    }: AuthUser,
    State(AlertState(use_cases)): State<AlertState>,
    Path((document_id, lead_days)): Path<(Uuid, i32)>,
) -> ApiResult<DocumentAlertsDto> {
    let lead_days = parse_lead_days(lead_days)?;
    let alert = RemoveAlertLeadDayCommand::new(document_id, user_id, lead_days, use_cases)
        .execute()
        .await?;
    AppResponse::ok(DocumentAlertsDto::from_alert(document_id, alert.as_ref()))
}

pub async fn list_fired_alerts(
    AuthUser {
        user_id,
        tenant: _tenant,
    }: AuthUser,
    State(AlertState(use_cases)): State<AlertState>,
) -> ApiResult<Vec<FiredAlertDto>> {
    let fired = ListFiredAlertsQuery::new(user_id, now(), use_cases)
        .execute()
        .await?;
    AppResponse::ok(FiredAlertDto::from_fired_alerts(fired))
}

pub async fn dismiss_alert(
    AuthUser {
        user_id,
        tenant: _tenant,
    }: AuthUser,
    State(AlertState(use_cases)): State<AlertState>,
    Path((alert_id, lead_days)): Path<(Uuid, i32)>,
) -> ApiResult<()> {
    let lead_days = parse_lead_days(lead_days)?;
    DismissAlertCommand::new(alert_id.into(), user_id, lead_days, now(), use_cases)
        .execute()
        .await?;
    AppResponse::no_content()
}

pub async fn snooze_alert(
    AuthUser {
        user_id,
        tenant: _tenant,
    }: AuthUser,
    State(AlertState(use_cases)): State<AlertState>,
    Path((alert_id, lead_days)): Path<(Uuid, i32)>,
    Json(payload): Json<SnoozeAlertCommandDto>,
) -> ApiResult<()> {
    let until = payload.snoozed_until.naive_utc();
    let lead_days = parse_lead_days(lead_days)?;
    SnoozeAlertCommand::new(alert_id.into(), user_id, lead_days, until, now(), use_cases)
        .execute()
        .await?;
    AppResponse::no_content()
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use auth::Tenant;
    use axum::http::StatusCode;
    use chrono::{NaiveDateTime, TimeDelta};

    use super::*;
    use crate::application::alert::alert_use_cases::AlertUseCases;
    use crate::domain::alert::alert::Alert;
    use crate::domain::alert::alert_id::AlertId;
    use crate::domain::alert::alert_lead_day::AlertLeadDay;
    use crate::domain::alert::document_alert_repository::tests::DocumentAlertCollection;
    use crate::domain::alert::lead_days::LeadDays;
    use crate::domain::document::Document;
    use crate::domain::document::document_repository::DocumentRepository;
    use crate::domain::document::document_repository::tests::DocumentCollection;

    /// A Document that expires in 20 days, and the Alert store.
    struct Given {
        documents: Arc<DocumentCollection>,
        alerts: Arc<DocumentAlertCollection>,
        document_id: Uuid,
        user_id: Uuid,
    }

    impl Given {
        async fn document() -> Self {
            let user_id = Uuid::new_v4();
            let mut document = Document::new("Passport", "content", user_id);
            document.expire_date = (now().date() + TimeDelta::days(20)).and_hms_opt(0, 0, 0);
            let document_id = document.id;
            let alerts = Arc::new(DocumentAlertCollection::default());
            alerts
                .documents
                .lock()
                .await
                .insert(document_id, document.clone());
            let documents = Arc::new(DocumentCollection::new());
            documents.save_document(document).await.expect("save");
            Self {
                documents,
                alerts,
                document_id,
                user_id,
            }
        }

        /// The 7-day lead day fired, and the 1-day lead day is pending.
        async fn fired_alert() -> Self {
            let given = Self::document().await;
            let fired = AlertLeadDay {
                fired_at: Some(now() - TimeDelta::days(1)),
                ..AlertLeadDay::pending(LeadDays::try_new(7).unwrap())
            };
            let pending = AlertLeadDay::pending(LeadDays::try_new(1).unwrap());
            let alert =
                Alert::from_stored(AlertId::new(), given.user_id, now(), vec![fired, pending]);
            given
                .alerts
                .alerts
                .lock()
                .await
                .insert(given.document_id, alert);
            given
        }

        fn use_cases(&self) -> Arc<AlertUseCases> {
            Arc::new(AlertUseCases {
                document_repository: self.documents.clone(),
                document_alert_repository: self.alerts.clone(),
                fired_alert_reader: self.alerts.clone(),
            })
        }

        fn state(&self) -> State<AlertState> {
            State(AlertState(self.use_cases()))
        }

        async fn alert(&self) -> Option<Alert> {
            self.alerts
                .alerts
                .lock()
                .await
                .get(&self.document_id)
                .cloned()
        }

        async fn alert_id(&self) -> Uuid {
            self.alert().await.expect("alert").id.into()
        }

        async fn listed_at(&self, time: NaiveDateTime) -> Vec<FiredAlertDto> {
            let fired = ListFiredAlertsQuery::new(self.user_id, time, self.use_cases())
                .execute()
                .await
                .expect("list");
            FiredAlertDto::from_fired_alerts(fired)
        }

        async fn snooze_as(&self, user_id: Uuid, until: NaiveDateTime) -> ApiResult<()> {
            snooze_alert(
                user(user_id),
                self.state(),
                Path((self.alert_id().await, 7)),
                Json(SnoozeAlertCommandDto {
                    snoozed_until: until.and_utc(),
                }),
            )
            .await
        }

        async fn dismiss_as(&self, user_id: Uuid, lead_days: i32) -> ApiResult<()> {
            dismiss_alert(
                user(user_id),
                self.state(),
                Path((self.alert_id().await, lead_days)),
            )
            .await
        }

        async fn add_as(&self, user_id: Uuid, lead_days: i32) -> ApiResult<DocumentAlertsDto> {
            add_alert_lead_day(
                user(user_id),
                self.state(),
                Path((self.document_id, lead_days)),
            )
            .await
        }

        async fn remove_as(&self, user_id: Uuid, lead_days: i32) -> ApiResult<DocumentAlertsDto> {
            remove_alert_lead_day(
                user(user_id),
                self.state(),
                Path((self.document_id, lead_days)),
            )
            .await
        }
    }

    fn user(user_id: Uuid) -> AuthUser {
        AuthUser {
            user_id,
            tenant: Tenant::new("lifemancloud"),
        }
    }

    fn status<T: serde::Serialize>(result: ApiResult<T>) -> StatusCode {
        match result {
            Ok(response) => response.status,
            Err(error) => error.parts().0,
        }
    }

    fn lead_days_of(alerts: &DocumentAlertsDto) -> Vec<i32> {
        alerts.lead_days.iter().map(|row| row.lead_days).collect()
    }

    #[tokio::test]
    async fn given_no_alert_when_read_enabled_and_disabled_then_statuses_follow() {
        let given = Given::document().await;
        let path = || Path(given.document_id);

        let off = get_document_alerts(user(given.user_id), given.state(), path())
            .await
            .expect("get");
        assert_eq!(off.status, StatusCode::OK);
        assert!(!off.data.enabled);
        assert!(off.data.lead_days.is_empty());

        let on = enable_document_alerts(user(given.user_id), given.state(), path(), Bytes::new())
            .await
            .expect("enable");
        assert_eq!(on.status, StatusCode::OK);
        assert!(on.data.enabled);
        assert_eq!(lead_days_of(&on.data), [7, 1]);

        for _ in 0..2 {
            let result = disable_document_alerts(user(given.user_id), given.state(), path()).await;
            assert_eq!(status(result), StatusCode::NO_CONTENT);
        }
        assert_eq!(given.alert().await, None);
    }

    #[tokio::test]
    async fn given_malformed_body_when_enabled_then_bad_request_and_no_alert() {
        let given = Given::document().await;

        let result = enable_document_alerts(
            user(given.user_id),
            given.state(),
            Path(given.document_id),
            Bytes::from_static(b"{\"lead_days\":"),
        )
        .await;

        assert_eq!(status(result), StatusCode::BAD_REQUEST);
        assert_eq!(given.alert().await, None);
    }

    #[tokio::test]
    async fn given_alert_when_lead_day_added_twice_then_it_is_there_once() {
        let given = Given::fired_alert().await;

        for _ in 0..2 {
            let response = given.add_as(given.user_id, 14).await.expect("add");
            assert_eq!(response.status, StatusCode::OK);
            assert_eq!(lead_days_of(&response.data), [14, 7, 1]);
        }
    }

    #[tokio::test]
    async fn given_past_reminder_date_when_lead_day_added_then_bad_request() {
        let given = Given::fired_alert().await;

        for lead_days in [21, -1, 3651] {
            let result = given.add_as(given.user_id, lead_days).await;
            assert_eq!(status(result), StatusCode::BAD_REQUEST, "{lead_days}");
        }
        assert_eq!(
            status(given.add_as(given.user_id, 20).await),
            StatusCode::OK,
            "due today"
        );
    }

    #[tokio::test]
    async fn given_lead_day_that_passed_when_added_again_then_ok() {
        let given = Given::document().await;
        // The Document expires in 20 days, so the 90-day reminder date is past.
        let passed = AlertLeadDay::pending(LeadDays::try_new(90).unwrap());
        let alert = Alert::from_stored(AlertId::new(), given.user_id, now(), vec![passed]);
        given
            .alerts
            .alerts
            .lock()
            .await
            .insert(given.document_id, alert);

        let result = given.add_as(given.user_id, 90).await;

        assert_eq!(status(result), StatusCode::OK);
    }

    #[tokio::test]
    async fn given_out_of_range_lead_day_when_used_then_bad_request_and_no_change() {
        let given = Given::fired_alert().await;
        let before = given.alert().await;

        for lead_days in [-1, 3651] {
            let body = Bytes::from(format!("{{\"lead_days\":[7,{lead_days}]}}"));
            let path = Path(given.document_id);
            for result in [
                status(
                    enable_document_alerts(user(given.user_id), given.state(), path, body).await,
                ),
                status(given.add_as(given.user_id, lead_days).await),
                status(given.remove_as(given.user_id, lead_days).await),
                status(given.dismiss_as(given.user_id, lead_days).await),
            ] {
                assert_eq!(result, StatusCode::BAD_REQUEST, "{lead_days}");
            }
        }
        assert_eq!(given.alert().await, before);
    }

    #[tokio::test]
    async fn given_no_alert_when_lead_day_added_or_removed_then_not_found() {
        let given = Given::document().await;

        assert_eq!(
            status(given.add_as(given.user_id, 7).await),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            status(given.remove_as(given.user_id, 7).await),
            StatusCode::NOT_FOUND
        );
        assert_eq!(given.alert().await, None);
    }

    #[tokio::test]
    async fn given_two_lead_days_when_removed_then_the_last_one_turns_alerts_off() {
        let given = Given::fired_alert().await;
        assert_eq!(
            status(given.remove_as(given.user_id, 30).await),
            StatusCode::NOT_FOUND
        );

        let first = given.remove_as(given.user_id, 7).await.expect("first");
        assert!(first.data.enabled);
        assert_eq!(lead_days_of(&first.data), [1]);
        let last = given.remove_as(given.user_id, 1).await.expect("last");

        assert_eq!(last.status, StatusCode::OK);
        assert!(!last.data.enabled);
        assert!(last.data.lead_days.is_empty());
        assert_eq!(given.alert().await, None);
    }

    #[tokio::test]
    async fn given_fired_and_pending_lead_days_when_listed_then_only_the_fired_one_returns() {
        let given = Given::fired_alert().await;

        let listed = given.listed_at(now()).await;

        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].document_title, "Passport");
        assert_eq!(listed[0].days_left, 20);
        assert_eq!(listed[0].lead_days, 7);
    }

    #[tokio::test]
    async fn given_fired_alert_when_snoozed_then_hidden_until_that_time() {
        let given = Given::fired_alert().await;
        let until = now() + TimeDelta::days(1);

        let result = given.snooze_as(given.user_id, until).await;

        assert_eq!(status(result), StatusCode::NO_CONTENT);
        let just_before = until - TimeDelta::seconds(1);
        assert!(given.listed_at(just_before).await.is_empty());
        assert_eq!(given.listed_at(until).await.len(), 1);
    }

    #[tokio::test]
    async fn given_time_that_is_not_future_when_snoozed_then_bad_request() {
        let given = Given::fired_alert().await;

        for until in [now(), now() - TimeDelta::seconds(1)] {
            let result = given.snooze_as(given.user_id, until).await;
            assert_eq!(status(result), StatusCode::BAD_REQUEST, "{until}");
        }
        assert_eq!(given.listed_at(now()).await.len(), 1);
    }

    #[tokio::test]
    async fn given_fired_alert_when_dismissed_then_not_listed_and_snooze_is_not_found() {
        let given = Given::fired_alert().await;

        let result = given.dismiss_as(given.user_id, 7).await;

        assert_eq!(status(result), StatusCode::NO_CONTENT);
        assert!(given.listed_at(now()).await.is_empty());
        let snooze = given
            .snooze_as(given.user_id, now() + TimeDelta::days(1))
            .await;
        assert_eq!(status(snooze), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn given_pending_lead_day_when_dismissed_then_not_found() {
        let given = Given::fired_alert().await;

        let result = given.dismiss_as(given.user_id, 1).await;

        assert_eq!(status(result), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn given_alert_of_another_user_when_used_then_not_found_and_no_change() {
        let given = Given::fired_alert().await;
        let before = given.alert().await;
        let other = Uuid::new_v4();
        let path = || Path(given.document_id);

        for result in [
            status(get_document_alerts(user(other), given.state(), path()).await),
            status(enable_document_alerts(user(other), given.state(), path(), Bytes::new()).await),
            status(disable_document_alerts(user(other), given.state(), path()).await),
            status(given.add_as(other, 3).await),
            status(given.remove_as(other, 7).await),
            status(given.dismiss_as(other, 7).await),
            status(given.snooze_as(other, now() + TimeDelta::days(1)).await),
        ] {
            assert_eq!(result, StatusCode::NOT_FOUND);
        }
        assert_eq!(given.alert().await, before);
    }
}
