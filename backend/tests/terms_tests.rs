#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod common;

use crate::common::setup::{
    LIFEMANCLOUD_AUTH_URL, LoginRequest, TEST_TENANT_AUTH_URL, current_terms_version,
    decode_token_tenant, decode_token_user_id, run_test_with_both_tenants,
    run_test_with_test_profile_and_db_setup,
};
use axum_test::TestServer;
use std::sync::{Arc, Mutex};

use reqwest::{ClientBuilder, Response, StatusCode, header::CACHE_CONTROL};
use serde_json::{Value, json};
use serial_test::serial;
use tracing_test::traced_test;
use uuid::Uuid;

const ADMIN: &str = "admin";
const ADMIN_PASSWORD: &str = "password";
const USER_EMAIL: &str = "user@example.com";
const USER_PASSWORD: &str = "password123";
const TERMS_OUTDATED_MESSAGE: &str =
    "The Terms of Service changed. Read and accept the current version.";

#[tokio::test]
#[serial]
#[traced_test]
async fn given_user_without_terms_when_logging_in_then_403_terms_acceptance_required() {
    run_with_user_without_terms(|server: TestServer, _user_id: Uuid| async move {
        // When
        let res = do_login(&server, LIFEMANCLOUD_AUTH_URL, USER_EMAIL, USER_PASSWORD).await;

        // Then
        assert_eq!(res.status(), StatusCode::FORBIDDEN);
        let mut body: Value = res.json().await.expect("JSON body");
        let terms_token = body
            .as_object_mut()
            .and_then(|fields| fields.remove("terms_token"))
            .expect("body should have a terms_token");
        assert!(terms_token.as_str().is_some_and(|token| !token.is_empty()));
        assert_eq!(
            body,
            json!({
                "error": "terms_acceptance_required",
                "message": "You must accept the Terms of Service to continue.",
                "current_terms_version": current_terms_version(),
            })
        );
        assert!(body.get("token").is_none());
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_user_without_terms_and_wrong_password_when_logging_in_then_401() {
    run_with_user_without_terms(|server: TestServer, _user_id: Uuid| async move {
        // When
        let res = do_login(&server, LIFEMANCLOUD_AUTH_URL, USER_EMAIL, "badpassword").await;

        // Then
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(body_of(res).await, unauthorized_body());
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_user_without_terms_when_accepting_current_version_then_jwt_and_next_login_200() {
    run_with_user_without_terms(|server: TestServer, user_id: Uuid| async move {
        // Given
        let terms_token = login_for_terms_token(&server).await;

        // When
        let accept = do_accept(
            &server,
            LIFEMANCLOUD_AUTH_URL,
            &terms_token,
            &current_terms_version(),
        )
        .await;

        // Then
        assert_eq!(accept.status(), StatusCode::OK);
        let token = token_of(accept).await;
        assert_eq!(decode_token_user_id(&token), user_id);
        assert_eq!(decode_token_tenant(&token), "lifemancloud");

        let login = do_login(&server, LIFEMANCLOUD_AUTH_URL, USER_EMAIL, USER_PASSWORD).await;
        assert_eq!(login.status(), StatusCode::OK);
        assert!(!token_of(login).await.is_empty());
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_accepted_terms_when_accepting_again_with_same_token_then_401_and_next_login_200() {
    run_with_user_without_terms(|server: TestServer, _user_id: Uuid| async move {
        // Given
        let terms_token = login_for_terms_token(&server).await;
        let first = do_accept(
            &server,
            LIFEMANCLOUD_AUTH_URL,
            &terms_token,
            &current_terms_version(),
        )
        .await;
        assert_eq!(first.status(), StatusCode::OK);

        // When
        let second = do_accept(
            &server,
            LIFEMANCLOUD_AUTH_URL,
            &terms_token,
            &current_terms_version(),
        )
        .await;
        let login = do_login(&server, LIFEMANCLOUD_AUTH_URL, USER_EMAIL, USER_PASSWORD).await;

        // Then
        assert_eq!(second.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(body_of(second).await, unauthorized_body());
        assert_eq!(login.status(), StatusCode::OK);
        assert!(!token_of(login).await.is_empty());
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_no_terms_token_when_accepting_then_401_with_failed_login_body() {
    run_with_user_without_terms(|server: TestServer, _user_id: Uuid| async move {
        // Given
        let failed_login =
            do_login(&server, LIFEMANCLOUD_AUTH_URL, USER_EMAIL, "badpassword").await;
        let failed_login_body = body_of(failed_login).await;

        // When
        let accept = post_json(
            &server,
            &format!("{LIFEMANCLOUD_AUTH_URL}/terms/accept"),
            &json!({ "version": current_terms_version() }),
        )
        .await;

        // Then
        assert_eq!(accept.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(body_of(accept).await, failed_login_body);
        assert_login_still_requires_terms(&server).await;
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_session_jwt_when_accepting_then_401() {
    run_with_user_without_terms(|server: TestServer, _user_id: Uuid| async move {
        // Given
        let admin_login = do_login(&server, LIFEMANCLOUD_AUTH_URL, ADMIN, ADMIN_PASSWORD).await;
        let session_token = token_of(admin_login).await;

        // When
        let accept = do_accept(
            &server,
            LIFEMANCLOUD_AUTH_URL,
            &session_token,
            &current_terms_version(),
        )
        .await;

        // Then
        assert_eq!(accept.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(body_of(accept).await, unauthorized_body());
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_user_deactivated_after_login_when_accepting_then_401() {
    let pool_holder = Arc::new(Mutex::new(None));
    let pool_for_setup = pool_holder.clone();
    run_test_with_test_profile_and_db_setup(
        move |pool| async move {
            auth::test_support::insert_auth_user(
                &pool,
                USER_EMAIL,
                USER_PASSWORD,
                "lifemancloud",
                true,
            )
            .await
            .expect("insert user");
            *pool_for_setup.lock().unwrap() = Some(pool);
        },
        move |server: TestServer| async move {
            // Given
            let terms_token = login_for_terms_token(&server).await;
            let pool = pool_holder.lock().unwrap().clone().expect("pool");
            auth::test_support::set_user_active(&pool, USER_EMAIL, false)
                .await
                .expect("deactivate user");

            // When
            let accept = do_accept(
                &server,
                LIFEMANCLOUD_AUTH_URL,
                &terms_token,
                &current_terms_version(),
            )
            .await;

            // Then
            assert_eq!(accept.status(), StatusCode::UNAUTHORIZED);
            assert_eq!(body_of(accept).await, unauthorized_body());
        },
    )
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_password_reset_after_login_when_accepting_then_401_and_terms_unchanged() {
    let pool_holder = Arc::new(Mutex::new(None));
    let pool_for_setup = pool_holder.clone();
    run_test_with_test_profile_and_db_setup(
        move |pool| async move {
            auth::test_support::insert_auth_user(
                &pool,
                USER_EMAIL,
                USER_PASSWORD,
                "lifemancloud",
                true,
            )
            .await
            .expect("insert user");
            *pool_for_setup.lock().unwrap() = Some(pool);
        },
        move |server: TestServer| async move {
            // Given
            let terms_token = login_for_terms_token(&server).await;
            let pool = pool_holder.lock().unwrap().clone().expect("pool");
            let user_id = auth::test_support::get_user_id_by_username(&pool, USER_EMAIL)
                .await
                .expect("read user id")
                .expect("user exists");
            let reset_token =
                auth::test_support::issue_password_reset_token(&pool, user_id, "lifemancloud")
                    .await
                    .expect("issue reset token");
            let confirm = post_json(
                &server,
                &format!("{LIFEMANCLOUD_AUTH_URL}/password-reset/confirm"),
                &json!({ "token": reset_token, "new_password": "newpassword1" }),
            )
            .await;
            assert_eq!(confirm.status(), StatusCode::OK);

            // When
            let accept = do_accept(
                &server,
                LIFEMANCLOUD_AUTH_URL,
                &terms_token,
                &current_terms_version(),
            )
            .await;

            // Then
            assert_eq!(accept.status(), StatusCode::UNAUTHORIZED);
            assert_eq!(body_of(accept).await, unauthorized_body());
            let (version, _) = auth::test_support::get_terms_acceptance(&pool, USER_EMAIL)
                .await
                .expect("read terms");
            assert_eq!(version, None);
        },
    )
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_no_token_when_getting_terms_then_200_with_current_document_and_no_store() {
    run_with_user_without_terms(|server: TestServer, _user_id: Uuid| async move {
        // Given
        let login = do_login(&server, LIFEMANCLOUD_AUTH_URL, USER_EMAIL, USER_PASSWORD).await;
        let required_version = body_of(login).await["current_terms_version"].clone();

        // When
        let res = get_terms(&server, LIFEMANCLOUD_AUTH_URL).await;

        // Then
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[CACHE_CONTROL], "no-store");
        let body = body_of(res).await;
        assert_eq!(body["version"], required_version);
        let terms = lifemancloud::lifemancloud_terms().expect("parse the Terms");
        let sections: Vec<Value> = terms
            .sections()
            .iter()
            .map(|section| json!({ "heading": section.heading, "body": section.body }))
            .collect();
        assert_eq!(
            body,
            json!({
                "version": terms.version(),
                "title": terms.title(),
                "last_updated": terms.last_updated().to_string(),
                "draft": terms.draft(),
                "sections": sections,
            })
        );
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_test_tenant_when_getting_terms_then_404_not_found() {
    run_test_with_both_tenants(|server: TestServer| async move {
        // When
        let res = get_terms(&server, TEST_TENANT_AUTH_URL).await;

        // Then
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert_eq!(body_of(res).await["error"], "not_found");
    })
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_old_version_when_accepting_then_400_and_login_still_requires_terms() {
    let pool_holder = Arc::new(Mutex::new(None));
    let pool_for_setup = pool_holder.clone();
    run_test_with_test_profile_and_db_setup(
        move |pool| async move {
            auth::test_support::insert_auth_user(
                &pool,
                USER_EMAIL,
                USER_PASSWORD,
                "lifemancloud",
                true,
            )
            .await
            .expect("insert user");
            *pool_for_setup.lock().unwrap() = Some(pool);
        },
        move |server: TestServer| async move {
            // Given
            let terms_token = login_for_terms_token(&server).await;

            // When
            let accept =
                do_accept(&server, LIFEMANCLOUD_AUTH_URL, &terms_token, "2026-01-01").await;

            // Then
            assert_eq!(accept.status(), StatusCode::BAD_REQUEST);
            assert_eq!(
                body_of(accept).await,
                json!({ "error": "terms_outdated", "message": TERMS_OUTDATED_MESSAGE })
            );
            assert_login_still_requires_terms(&server).await;
            let pool = pool_holder.lock().unwrap().clone().expect("pool");
            let (version, accepted_at) =
                auth::test_support::get_terms_acceptance(&pool, USER_EMAIL)
                    .await
                    .expect("read terms");
            assert_eq!(version, None);
            assert!(accepted_at.is_none());
        },
    )
    .await;
}

#[tokio::test]
#[serial]
#[traced_test]
async fn given_test_tenant_when_logging_in_then_200_and_terms_accept_is_404() {
    run_test_with_both_tenants(|server: TestServer| async move {
        // When
        let login = do_login(&server, TEST_TENANT_AUTH_URL, ADMIN, ADMIN_PASSWORD).await;
        let accept = do_accept(
            &server,
            TEST_TENANT_AUTH_URL,
            "not-a-token",
            &current_terms_version(),
        )
        .await;

        // Then
        assert_eq!(login.status(), StatusCode::OK);
        assert_eq!(decode_token_tenant(&token_of(login).await), "test-tenant");
        assert_eq!(accept.status(), StatusCode::NOT_FOUND);
    })
    .await;
}

/// Runs the test with an active user who has not accepted the Terms.
/// The seeded admin already accepted them, so the other suites need no Terms steps.
async fn run_with_user_without_terms<F, Fut>(test: F)
where
    F: FnOnce(TestServer, Uuid) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let user_id = Arc::new(Mutex::new(None));
    let user_id_holder = user_id.clone();
    run_test_with_test_profile_and_db_setup(
        move |pool| async move {
            let id = auth::test_support::insert_auth_user(
                &pool,
                USER_EMAIL,
                USER_PASSWORD,
                "lifemancloud",
                true,
            )
            .await
            .expect("insert user");
            *user_id_holder.lock().unwrap() = Some(id);
        },
        move |server: TestServer| async move {
            let id = user_id.lock().unwrap().expect("user id");
            test(server, id).await;
        },
    )
    .await;
}

async fn get_terms(server: &TestServer, auth_url: &str) -> Response {
    let url = server
        .server_url(&format!("{auth_url}/terms"))
        .expect("Failed to get server URL");
    reqwest::get(url.as_str())
        .await
        .expect("Failed to send request")
}

async fn assert_login_still_requires_terms(server: &TestServer) {
    let login = do_login(server, LIFEMANCLOUD_AUTH_URL, USER_EMAIL, USER_PASSWORD).await;
    assert_eq!(login.status(), StatusCode::FORBIDDEN);
}

fn unauthorized_body() -> Value {
    json!({ "error": "unauthorized", "message": "Unauthorized" })
}

async fn body_of(res: Response) -> Value {
    res.json().await.expect("JSON body")
}

async fn token_of(res: Response) -> String {
    let body = body_of(res).await;
    body["token"]
        .as_str()
        .expect("body should have a token")
        .to_string()
}

async fn do_login(server: &TestServer, auth_url: &str, username: &str, password: &str) -> Response {
    let req = LoginRequest {
        username: username.into(),
        password: password.into(),
    };
    post_json(server, &format!("{auth_url}/login"), &req).await
}

/// Logs in the user without Terms and returns the `terms_token` of the 403 body.
async fn login_for_terms_token(server: &TestServer) -> String {
    let login = do_login(server, LIFEMANCLOUD_AUTH_URL, USER_EMAIL, USER_PASSWORD).await;
    assert_eq!(login.status(), StatusCode::FORBIDDEN);
    let body = body_of(login).await;
    body["terms_token"]
        .as_str()
        .expect("403 body should have a terms_token")
        .to_string()
}

async fn do_accept(
    server: &TestServer,
    auth_url: &str,
    terms_token: &str,
    version: &str,
) -> Response {
    let url = server
        .server_url(&format!("{auth_url}/terms/accept"))
        .expect("Failed to get server URL");
    ClientBuilder::new()
        .build()
        .expect("Failed to build HTTP client")
        .post(url.as_str())
        .bearer_auth(terms_token)
        .json(&json!({ "version": version }))
        .send()
        .await
        .expect("Failed to send request")
}

async fn post_json<T: serde::Serialize>(server: &TestServer, path: &str, body: &T) -> Response {
    let url = server.server_url(path).expect("Failed to get server URL");
    ClientBuilder::new()
        .build()
        .expect("Failed to build HTTP client")
        .post(url.as_str())
        .json(body)
        .send()
        .await
        .expect("Failed to send request")
}
