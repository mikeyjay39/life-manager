#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod common;

use std::path::Path;
use std::sync::{Arc, OnceLock};

use axum_test::TestServer;
use chrono::{NaiveDate, TimeDelta, Utc};
use deadpool_diesel::sqlite::Pool;
use diesel::RunQueryDsl;
use lifemancloud::{LifemancloudDeps, LifemancloudStateBuilder};
use reqwest::multipart::{Form, Part};
use reqwest::{Client, Method, RequestBuilder, Response, StatusCode};
use serde_json::{Value, json};
use serial_test::serial;
use tracing_test::traced_test;
use uuid::Uuid;

use crate::common::setup::{
    build_auth_header, build_bearer_token_with_tenant, run_test_with_test_profile_and_db_setup,
};

const API_URL: &str = "/lifemancloud/api/v1";

/// The server, the admin token, and the database of one test.
struct Api {
    server: TestServer,
    client: Client,
    owner: String,
    pool: Arc<Pool>,
}

impl Api {
    fn request(&self, method: Method, path: &str, auth: &str) -> RequestBuilder {
        let url = self
            .server
            .server_url(&format!("{API_URL}{path}"))
            .expect("server url");
        self.client
            .request(method, url.as_str())
            .header("Authorization", auth)
    }

    async fn send(&self, method: Method, path: &str) -> Response {
        self.request(method, path, &self.owner)
            .send()
            .await
            .expect("send")
    }

    async fn get_json(&self, path: &str) -> Value {
        let response = self.send(Method::GET, path).await;
        assert_eq!(response.status(), StatusCode::OK, "GET {path}");
        response.json().await.expect("json body")
    }

    /// Creates a Document of the owner that expires `expires_in_days` after today.
    async fn create_document(&self, expires_in_days: i64) -> String {
        let payload = json!({
            "title": "Passport",
            "content": "content",
            "expire_date": format!("{}T00:00:00", expire_on(expires_in_days)),
        });
        let part = Part::text(payload.to_string())
            .mime_str("application/json")
            .expect("mime type");
        let response = self
            .request(Method::POST, "/documents", &self.owner)
            .multipart(Form::new().part("json", part))
            .send()
            .await
            .expect("send");
        assert_eq!(response.status(), StatusCode::CREATED);
        let document: Value = response.json().await.expect("document");
        document["id"].as_str().expect("id").to_string()
    }

    /// Turns on alerts with the default lead days and returns the body.
    async fn enable(&self, document_id: &str) -> Value {
        let response = self
            .send(Method::PUT, &format!("/documents/{document_id}/alerts"))
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        response.json().await.expect("alerts")
    }

    /// Fires a lead day at a fixed time, so that a test can compare `fired_at`.
    async fn fire(&self, lead_days: i32) {
        let conn = self.pool.get().await.expect("connection");
        conn.interact(move |conn| {
            diesel::sql_query(format!(
                "UPDATE alert_lead_days SET fired_at = '2026-01-01 00:00:00' \
                 WHERE lead_days = {lead_days}"
            ))
            .execute(conn)
        })
        .await
        .expect("interact")
        .expect("fire");
    }

    /// Runs one scan of the alert job. A test server does not start the job.
    async fn run_alert_scan(&self) {
        let state = LifemancloudStateBuilder::new()
            .build(LifemancloudDeps {
                db_pool: Some(self.pool.clone()),
                ..LifemancloudDeps::default()
            })
            .await
            .expect("build state");
        state.run_alert_scan().await.expect("alert scan");
    }

    /// Moves every snooze time to the past, as if that time arrived.
    async fn end_snoozes(&self) {
        let conn = self.pool.get().await.expect("connection");
        conn.interact(|conn| {
            diesel::sql_query(
                "UPDATE alert_lead_days SET snoozed_until = '2026-01-02 00:00:00' \
                 WHERE snoozed_until IS NOT NULL",
            )
            .execute(conn)
        })
        .await
        .expect("interact")
        .expect("end snoozes");
    }
}

fn expire_on(expires_in_days: i64) -> NaiveDate {
    Utc::now().date_naive() + TimeDelta::days(expires_in_days)
}

fn captured_emails(capture_dir: &Path) -> Vec<String> {
    std::fs::read_dir(capture_dir)
        .expect("read capture dir")
        .map(|entry| std::fs::read_to_string(entry.expect("entry").path()).expect("read email"))
        .collect()
}

fn lead_days_of(alerts: &Value) -> Vec<i64> {
    alerts["lead_days"]
        .as_array()
        .expect("lead_days")
        .iter()
        .map(|row| row["lead_days"].as_i64().expect("number"))
        .collect()
}

fn tomorrow() -> Value {
    json!({ "snoozed_until": (Utc::now() + TimeDelta::days(1)).to_rfc3339() })
}

async fn run_alert_test<F, Fut>(test: F)
where
    F: FnOnce(Api) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let pool_slot = Arc::new(OnceLock::new());
    let setup_slot = pool_slot.clone();
    run_test_with_test_profile_and_db_setup(
        |pool| async move {
            assert!(setup_slot.set(pool).is_ok(), "database setup ran twice");
        },
        |server: TestServer| async move {
            let owner = build_auth_header(&server).await;
            let pool = pool_slot.get().expect("pool").clone();
            test(Api {
                server,
                client: Client::new(),
                owner,
                pool,
            })
            .await;
        },
    )
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn enable_change_and_disable_alerts_of_a_document() {
    run_alert_test(|api| async move {
        let document_id = api.create_document(100).await;
        let alerts_path = format!("/documents/{document_id}/alerts");
        let off = json!({ "document_id": document_id, "enabled": false, "lead_days": [] });
        assert_eq!(api.get_json(&alerts_path).await, off);

        // Empty body, also with a JSON content type, and `{}` use the defaults.
        for body in [None, Some(""), Some("{}")] {
            let mut request = api.request(Method::PUT, &alerts_path, &api.owner);
            if let Some(body) = body {
                request = request
                    .header("Content-Type", "application/json")
                    .body(body);
            }
            let response = request.send().await.expect("send");
            assert_eq!(response.status(), StatusCode::OK, "{body:?}");
            let alerts: Value = response.json().await.expect("alerts");
            assert_eq!(alerts["enabled"], true);
            assert_eq!(lead_days_of(&alerts), vec![90, 60, 30, 7, 1], "{body:?}");
            assert_eq!(api.get_json(&alerts_path).await, alerts);
            let response = api.send(Method::DELETE, &alerts_path).await;
            assert_eq!(response.status(), StatusCode::NO_CONTENT);
        }
        let response = api.send(Method::DELETE, &alerts_path).await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert_eq!(api.get_json(&alerts_path).await, off);

        api.enable(&document_id).await;
        for _ in 0..2 {
            let response = api
                .send(Method::PUT, &format!("{alerts_path}/lead-days/14"))
                .await;
            assert_eq!(response.status(), StatusCode::OK);
            let alerts: Value = response.json().await.expect("alerts");
            assert_eq!(lead_days_of(&alerts), vec![90, 60, 30, 14, 7, 1]);
        }
        for lead_days in ["101", "-1", "3651"] {
            let response = api
                .send(Method::PUT, &format!("{alerts_path}/lead-days/{lead_days}"))
                .await;
            assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{lead_days}");
        }
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn list_dismiss_and_snooze_fired_alerts() {
    run_alert_test(|api| async move {
        let document_id = api.create_document(20).await;
        let alerts = api.enable(&document_id).await;
        assert_eq!(lead_days_of(&alerts), vec![7, 1]);
        assert_eq!(api.get_json("/alerts").await, json!([]));

        api.fire(7).await;

        let fired = api.get_json("/alerts").await;
        assert_eq!(fired.as_array().expect("list").len(), 1);
        let item = &fired[0];
        assert_eq!(item["document_id"], document_id.as_str());
        assert_eq!(item["document_title"], "Passport");
        assert_eq!(item["expire_date"], format!("{}T00:00:00", expire_on(20)));
        assert_eq!(item["days_left"], 20);
        assert_eq!(item["lead_days"], 7);
        assert_eq!(item["fired_at"], "2026-01-01T00:00:00Z");
        let alert_id = item["alert_id"].as_str().expect("alert_id");
        let lead_day_path = format!("/alerts/{alert_id}/lead-days/7");

        let past = json!({ "snoozed_until": "2026-01-01T00:00:00Z" });
        let snooze_path = format!("{lead_day_path}/snooze");
        let response = api
            .request(Method::POST, &snooze_path, &api.owner)
            .json(&past)
            .send()
            .await
            .expect("send");
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);

        let response = api
            .request(Method::POST, &snooze_path, &api.owner)
            .json(&tomorrow())
            .send()
            .await
            .expect("send");
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert_eq!(api.get_json("/alerts").await, json!([]));
        api.end_snoozes().await;
        assert_eq!(api.get_json("/alerts").await[0]["lead_days"], 7);

        let response = api
            .send(Method::POST, &format!("{lead_day_path}/dismiss"))
            .await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert_eq!(api.get_json("/alerts").await, json!([]));
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn a_scan_shows_the_due_alert_in_the_list() {
    run_alert_test(|api| async move {
        let document_id = api.create_document(30).await;
        api.enable(&document_id).await;
        assert_eq!(api.get_json("/alerts").await, json!([]));

        api.run_alert_scan().await;

        let fired = api.get_json("/alerts").await;
        assert_eq!(fired.as_array().expect("list").len(), 1);
        assert_eq!(fired[0]["document_id"], document_id.as_str());
        assert_eq!(fired[0]["lead_days"], 30);
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn a_scan_sends_one_reminder_email_to_the_owner() {
    run_alert_test(|mut api| async move {
        let user_id = auth::test_support::insert_auth_user(
            &api.pool,
            "owner@example.com",
            "password",
            "lifemancloud",
            true,
        )
        .await
        .expect("insert user");
        api.owner = build_bearer_token_with_tenant(user_id, "lifemancloud");
        let document_id = api.create_document(30).await;
        api.enable(&document_id).await;
        let capture_dir = tempfile::tempdir().expect("capture dir");
        // The scan builds its own state, which reads these. The test is serial.
        unsafe {
            std::env::set_var("EMAIL_PROVIDER", "capture");
            std::env::set_var("EMAIL_CAPTURE_DIR", capture_dir.path());
        }

        api.run_alert_scan().await;
        let first = captured_emails(capture_dir.path());
        api.run_alert_scan().await;
        let second = captured_emails(capture_dir.path());

        unsafe {
            std::env::remove_var("EMAIL_PROVIDER");
            std::env::remove_var("EMAIL_CAPTURE_DIR");
        }
        assert_eq!(first.len(), 1);
        assert!(first[0].starts_with("To: owner@example.com\n"));
        assert!(first[0].contains("Passport"));
        assert_eq!(second, first);
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn removing_the_last_lead_day_turns_alerts_off() {
    run_alert_test(|api| async move {
        let document_id = api.create_document(1).await;
        let alerts_path = format!("/documents/{document_id}/alerts");
        assert_eq!(lead_days_of(&api.enable(&document_id).await), vec![1]);
        let absent = api
            .send(Method::DELETE, &format!("{alerts_path}/lead-days/7"))
            .await;
        assert_eq!(absent.status(), StatusCode::NOT_FOUND);

        let response = api
            .send(Method::DELETE, &format!("{alerts_path}/lead-days/1"))
            .await;

        assert_eq!(response.status(), StatusCode::OK);
        let body: Value = response.json().await.expect("alerts");
        assert_eq!(body["enabled"], false);
        assert_eq!(body["lead_days"], json!([]));
        assert_eq!(api.get_json(&alerts_path).await, body);
        let response = api
            .send(Method::PUT, &format!("{alerts_path}/lead-days/1"))
            .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn another_user_gets_not_found_and_changes_nothing() {
    run_alert_test(|api| async move {
        let document_id = api.create_document(20).await;
        let alerts_path = format!("/documents/{document_id}/alerts");
        api.enable(&document_id).await;
        api.fire(7).await;
        let alerts_before = api.get_json(&alerts_path).await;
        let fired_before = api.get_json("/alerts").await;
        let alert_id = fired_before[0]["alert_id"].as_str().expect("alert_id");
        let other = build_bearer_token_with_tenant(Uuid::new_v4(), "lifemancloud");

        for (method, path) in [
            (Method::GET, alerts_path.clone()),
            (Method::PUT, alerts_path.clone()),
            (Method::DELETE, alerts_path.clone()),
            (Method::PUT, format!("{alerts_path}/lead-days/3")),
            (Method::DELETE, format!("{alerts_path}/lead-days/7")),
            (
                Method::POST,
                format!("/alerts/{alert_id}/lead-days/7/dismiss"),
            ),
            (
                Method::POST,
                format!("/alerts/{alert_id}/lead-days/7/snooze"),
            ),
        ] {
            let response = api
                .request(method.clone(), &path, &other)
                .json(&tomorrow())
                .send()
                .await
                .expect("send");
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{method} {path}");
        }

        let others_list: Value = api
            .request(Method::GET, "/alerts", &other)
            .send()
            .await
            .expect("send")
            .json()
            .await
            .expect("list");
        assert_eq!(others_list, json!([]));
        assert_eq!(api.get_json(&alerts_path).await, alerts_before);
        assert_eq!(api.get_json("/alerts").await, fired_before);
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn each_alert_route_needs_a_token() {
    run_alert_test(|api| async move {
        let id = Uuid::new_v4();

        for (method, path) in [
            (Method::GET, format!("/documents/{id}/alerts")),
            (Method::PUT, format!("/documents/{id}/alerts")),
            (Method::DELETE, format!("/documents/{id}/alerts")),
            (Method::PUT, format!("/documents/{id}/alerts/lead-days/7")),
            (
                Method::DELETE,
                format!("/documents/{id}/alerts/lead-days/7"),
            ),
            (Method::GET, "/alerts".to_string()),
            (Method::POST, format!("/alerts/{id}/lead-days/7/dismiss")),
            (Method::POST, format!("/alerts/{id}/lead-days/7/snooze")),
        ] {
            let url = api
                .server
                .server_url(&format!("{API_URL}{path}"))
                .expect("server url");
            let response = api
                .client
                .request(method.clone(), url.as_str())
                .json(&tomorrow())
                .send()
                .await
                .expect("send");
            assert_eq!(
                response.status(),
                StatusCode::UNAUTHORIZED,
                "{method} {path}"
            );
        }
    })
    .await;
}
