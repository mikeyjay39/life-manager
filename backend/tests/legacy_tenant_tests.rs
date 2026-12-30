#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
//! An account that was created under the old tenant id "life-manager" must
//! continue to work after the backend starts. Only this suite uses the old name.

mod common;

use std::sync::{Arc, Mutex};

use axum_test::TestServer;
use deadpool_diesel::sqlite::Pool;
use diesel::RunQueryDsl;
use diesel::connection::SimpleConnection;
use lifemancloud::LIFEMANCLOUD_TERMS_VERSION;
use reqwest::{Client, StatusCode};
use serial_test::serial;
use tracing_test::traced_test;
use uuid::Uuid;

use crate::common::setup::{
    LIFEMANCLOUD_AUTH_URL, LoginRequest, LoginResponse, build_bearer_token_with_tenant,
    run_test_with_test_profile_and_db_setup,
};

const LEGACY_TENANT: &str = "life-manager";
const EMAIL: &str = "legacy@example.com";
const PASSWORD: &str = "legacy-password";
const DOCUMENT_ID: &str = "00000000-0000-0000-0000-0000000000d1";

struct LegacyAccount {
    user_id: Uuid,
    reset_token: String,
}

/// Stores an account as the old release did, then marks the rename migration as
/// pending, so that the start of the backend applies it to these rows.
async fn seed_legacy_account(pool: &Arc<Pool>) -> LegacyAccount {
    let user_id = auth::test_support::insert_auth_user(pool, EMAIL, PASSWORD, LEGACY_TENANT, true)
        .await
        .expect("insert user");
    auth::test_support::set_terms_acceptance(pool, EMAIL, LIFEMANCLOUD_TERMS_VERSION)
        .await
        .expect("accept terms");
    let reset_token = auth::test_support::issue_password_reset_token(pool, user_id, LEGACY_TENANT)
        .await
        .expect("issue reset token");

    let conn = pool.get().await.expect("pool connection");
    conn.interact(move |conn| {
        conn.batch_execute(&format!(
            "INSERT INTO documents (id, title, content, user_id, created_at)
             VALUES ('{DOCUMENT_ID}', 'Legacy', 'body', '{user_id}', '2026-01-01 10:00:00')"
        ))?;
        let deleted = diesel::sql_query(
            "DELETE FROM __diesel_schema_migrations WHERE version = '20261229000000'",
        )
        .execute(conn)?;
        assert_eq!(deleted, 1, "the rename migration must be applied again");
        diesel::QueryResult::Ok(())
    })
    .await
    .expect("interact")
    .expect("seed legacy rows");

    LegacyAccount {
        user_id,
        reset_token,
    }
}

async fn run_with_legacy_account<F, Fut>(test: F)
where
    F: FnOnce(TestServer, LegacyAccount) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let account_holder: Arc<Mutex<Option<LegacyAccount>>> = Arc::new(Mutex::new(None));
    let setup_holder = account_holder.clone();
    run_test_with_test_profile_and_db_setup(
        move |pool| async move {
            let account = seed_legacy_account(&pool).await;
            *setup_holder.lock().unwrap() = Some(account);
        },
        move |server| {
            let account = account_holder.lock().unwrap().take().expect("account");
            test(server, account)
        },
    )
    .await;
}

fn url(server: &TestServer, path: &str) -> String {
    server.server_url(path).expect("server URL").to_string()
}

async fn login(server: &TestServer, password: &str) -> reqwest::Response {
    Client::new()
        .post(url(server, &format!("{LIFEMANCLOUD_AUTH_URL}/login")))
        .json(&LoginRequest {
            username: EMAIL.into(),
            password: password.into(),
        })
        .send()
        .await
        .expect("login request")
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_migrated_account_when_signing_in_then_the_same_document_is_returned() {
    run_with_legacy_account(|server, _account| async move {
        let res = login(&server, PASSWORD).await;
        assert_eq!(res.status(), StatusCode::OK);
        let token = res.json::<LoginResponse>().await.expect("json").token;

        let res = Client::new()
            .get(url(
                &server,
                &format!("/lifemancloud/api/v1/documents/{DOCUMENT_ID}"),
            ))
            .bearer_auth(token)
            .send()
            .await
            .expect("get document");

        assert_eq!(res.status(), StatusCode::OK);
        let document: serde_json::Value = res.json().await.expect("json");
        assert_eq!(document["id"], DOCUMENT_ID);
        assert_eq!(document["title"], "Legacy");
        assert_eq!(document["content"], "body");
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_reset_token_from_before_the_migration_when_confirming_then_password_changes() {
    run_with_legacy_account(|server, account| async move {
        let res = Client::new()
            .post(url(
                &server,
                &format!("{LIFEMANCLOUD_AUTH_URL}/password-reset/confirm"),
            ))
            .json(&serde_json::json!({
                "token": account.reset_token,
                "new_password": "new-password-123",
            }))
            .send()
            .await
            .expect("confirm request");

        assert_eq!(res.status(), StatusCode::OK);
        let res = login(&server, "new-password-123").await;
        assert_eq!(res.status(), StatusCode::OK);
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_jwt_with_the_old_tenant_when_calling_protected_endpoint_then_unauthorized() {
    run_with_legacy_account(|server, account| async move {
        let res = Client::new()
            .get(url(&server, &format!("{LIFEMANCLOUD_AUTH_URL}/protected")))
            .header(
                "Authorization",
                build_bearer_token_with_tenant(account.user_id, LEGACY_TENANT),
            )
            .send()
            .await
            .expect("protected request");

        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_running_backend_when_calling_the_old_path_then_not_found() {
    run_with_legacy_account(|server, _account| async move {
        let res = Client::new()
            .post(url(&server, "/life-manager/api/v1/auth/login"))
            .json(&LoginRequest {
                username: EMAIL.into(),
                password: PASSWORD.into(),
            })
            .send()
            .await
            .expect("old path request");

        assert_eq!(res.status(), StatusCode::NOT_FOUND);
    })
    .await;
}
