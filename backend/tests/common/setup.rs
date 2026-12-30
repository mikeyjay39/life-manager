use std::{env::set_var, path::Path, sync::Arc, thread::sleep, time::Duration};

use jsonwebtoken::{DecodingKey, EncodingKey, Header, Validation, decode, encode};
use time::{Duration as TimeDuration, OffsetDateTime};
use uuid::Uuid;

use axum_test::{TestServer, TestServerConfig, Transport};
use lifemancloud::{
    LifemancloudDeps, LifemancloudStateBuilder,
    infrastructure::shared::db::{create_connection_pool_from_url, run_migrations},
};
use mikeyjay_server::{build_app_with_lifemancloud_state, build_app_with_tenant_states};
use reqwest::{Client, ClientBuilder};
use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;
use test_tenant::{TestTenantDeps, TestTenantStateBuilder};

use crate::common::docker::docker_compose_down;

pub const LIFEMANCLOUD_AUTH_URL: &str = "/lifemancloud/api/v1/auth";
pub const TEST_TENANT_AUTH_URL: &str = "/test-tenant/api/v1/auth";

/// The version in `lifemancloud_terms.json`, so a new version needs no test change.
pub fn current_terms_version() -> String {
    lifemancloud::lifemancloud_terms()
        .expect("parse the Terms")
        .version()
        .to_string()
}

#[derive(Serialize, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Serialize, Deserialize)]
pub struct LoginResponse {
    pub token: String,
}

#[derive(Serialize, Deserialize)]
struct TestClaims {
    sub: Uuid,
    exp: usize,
    tenant: String,
}

pub fn decode_token_tenant(token: &str) -> String {
    decode_token_claims(token).tenant
}

pub fn decode_token_user_id(token: &str) -> Uuid {
    decode_token_claims(token).sub
}

fn decode_token_claims(token: &str) -> TestClaims {
    let token = token.strip_prefix("Bearer ").unwrap_or(token);
    let secret = std::env::var("JWT_SECRET").expect("JWT_SECRET must be set");
    decode::<TestClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    )
    .expect("Failed to decode token")
    .claims
}

pub fn build_bearer_token_with_tenant(user_id: Uuid, tenant: &str) -> String {
    let secret = std::env::var("JWT_SECRET").expect("JWT_SECRET must be set");
    let exp = OffsetDateTime::now_utc() + TimeDuration::hours(1);
    let claims = TestClaims {
        sub: user_id,
        exp: exp.unix_timestamp() as usize,
        tenant: tenant.to_string(),
    };
    let token = encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .expect("Failed to encode test token");
    format!("Bearer {token}")
}

pub async fn run_test_with_both_tenants<F, Fut>(test: F)
where
    F: FnOnce(TestServer) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    run_test_with_both_tenants_and_db_setup(|_lm_pool, _tt_pool| async {}, test).await;
}

pub async fn run_test_with_both_tenants_and_db_setup<Setup, SetupFut, F, Fut>(
    db_setup: Setup,
    test: F,
) where
    Setup:
        FnOnce(Arc<deadpool_diesel::sqlite::Pool>, Arc<deadpool_diesel::sqlite::Pool>) -> SetupFut,
    SetupFut: std::future::Future<Output = ()>,
    F: FnOnce(TestServer) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    tracing::info!("Starting beforeEach setup for both tenants");

    let lifemancloud_db = NamedTempFile::new().expect("Failed to create temp DB file");
    let test_tenant_db = NamedTempFile::new().expect("Failed to create temp DB file");
    let lifemancloud_url = lifemancloud_db.path().to_str().unwrap().to_string();
    let test_tenant_url = test_tenant_db.path().to_str().unwrap().to_string();
    tracing::info!(
        "Created temp SQLite databases at {} and {}",
        lifemancloud_url,
        test_tenant_url
    );

    let test_env_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.test.env");
    dotenv::from_filename(&test_env_path).ok();

    unsafe {
        set_var("DATABASE_URL", &lifemancloud_url);
        set_var("TEST_TENANT_DATABASE_URL", &test_tenant_url);
        set_var("APP_PUBLIC_BASE_URL", "http://localhost:8081");
    }

    let server =
        build_both_tenants_app_server_with_db_setup(&lifemancloud_url, &test_tenant_url, db_setup)
            .await;
    let url = server
        .server_address()
        .expect("Failed to get server address");

    tracing::info!("Running test on url {url}");
    test(server).await;

    tracing::info!("Tests completed with both tenants.");
    docker_compose_down();
}

pub async fn run_test_with_test_profile<F, Fut>(test: F)
where
    F: FnOnce(TestServer) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    run_test_with_test_profile_and_db_setup(|_pool| async {}, test).await;
}

pub async fn run_test_with_test_profile_and_db_setup<Setup, SetupFut, F, Fut>(
    db_setup: Setup,
    test: F,
) where
    Setup: FnOnce(Arc<deadpool_diesel::sqlite::Pool>) -> SetupFut,
    SetupFut: std::future::Future<Output = ()>,
    F: FnOnce(TestServer) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    tracing::info!("Starting beforeEach setup");

    // Create temp SQLite database file
    let temp_db = NamedTempFile::new().expect("Failed to create temp DB file");
    let db_path = temp_db.path().to_str().unwrap();
    let database_url = db_path.to_string();
    tracing::info!("Created temp SQLite database at {}", db_path);

    let test_env_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.test.env");
    dotenv::from_filename(&test_env_path).ok();

    unsafe {
        set_var("DATABASE_URL", &database_url);
        set_var("APP_PUBLIC_BASE_URL", "http://localhost:8081");
    }

    let server = build_app_server_with_db_setup(&database_url, db_setup).await;
    let url = server
        .server_address()
        .expect("Failed to get server address");

    // run test
    tracing::info!("Running test on url {url}");
    test(server).await;

    // afterEach (async cleanup)
    // Temp file auto-deleted when temp_db goes out of scope
    tracing::info!("Tests completed with test profile.");
    docker_compose_down();
}

pub async fn build_app_server_with_db_setup<Setup, SetupFut>(
    url: &str,
    db_setup: Setup,
) -> TestServer
where
    Setup: FnOnce(Arc<deadpool_diesel::sqlite::Pool>) -> SetupFut,
    SetupFut: std::future::Future<Output = ()>,
{
    tracing::info!("Creating SQLite connection pool...");

    let pool = create_connection_pool_from_url(url).expect("create pool");
    let _conn = pool.get().await.expect("Failed to get DB connection");
    tracing::info!("Running migrations...");
    run_migrations(&pool).await.expect("run migrations");
    auth::infrastructure::db::run_migrations(&pool)
        .await
        .expect("run auth migrations");
    let pool = Arc::new(pool);
    db_setup(pool.clone()).await;
    tracing::info!("Building backend app...");
    let state = LifemancloudStateBuilder::new()
        .build(LifemancloudDeps {
            db_pool: Some(pool.clone()),
            ..LifemancloudDeps::default()
        })
        .await
        .expect("build lifemancloud state");
    accept_terms_for_seeded_admin(&pool).await;
    let app = build_app_with_lifemancloud_state(state).await;
    let config = TestServerConfig {
        transport: Some(Transport::HttpRandomPort),
        ..TestServerConfig::default()
    };

    let server = TestServer::new_with_config(app, config).expect("Failed to start test server");
    let health_url = server
        .server_url("/api/health")
        .expect("Failed to get server URL");

    wait_for_service_to_be_ready(health_url.as_str(), "Lifemancloud Backend").await;
    server
}

pub async fn build_both_tenants_app_server_with_db_setup<Setup, SetupFut>(
    lifemancloud_url: &str,
    test_tenant_url: &str,
    db_setup: Setup,
) -> TestServer
where
    Setup:
        FnOnce(Arc<deadpool_diesel::sqlite::Pool>, Arc<deadpool_diesel::sqlite::Pool>) -> SetupFut,
    SetupFut: std::future::Future<Output = ()>,
{
    tracing::info!("Creating SQLite connection pools for both tenants...");

    let lifemancloud_pool =
        create_connection_pool_from_url(lifemancloud_url).expect("create lifemancloud pool");
    let _conn = lifemancloud_pool
        .get()
        .await
        .expect("Failed to get lifemancloud DB connection");
    run_migrations(&lifemancloud_pool)
        .await
        .expect("run lifemancloud migrations");
    auth::infrastructure::db::run_migrations(&lifemancloud_pool)
        .await
        .expect("run auth migrations");
    let lifemancloud_pool = Arc::new(lifemancloud_pool);

    let test_tenant_pool =
        test_tenant::infrastructure::db::create_connection_pool_from_url(test_tenant_url)
            .expect("create test-tenant pool");
    let _conn = test_tenant_pool
        .get()
        .await
        .expect("Failed to get test-tenant DB connection");
    auth::infrastructure::db::run_migrations(&test_tenant_pool)
        .await
        .expect("run test-tenant auth migrations");
    let test_tenant_pool = Arc::new(test_tenant_pool);

    db_setup(lifemancloud_pool.clone(), test_tenant_pool.clone()).await;

    tracing::info!("Building backend app with both tenants...");
    let lifemancloud_state = LifemancloudStateBuilder::new()
        .build(LifemancloudDeps {
            db_pool: Some(lifemancloud_pool.clone()),
            ..LifemancloudDeps::default()
        })
        .await
        .expect("build lifemancloud state");
    accept_terms_for_seeded_admin(&lifemancloud_pool).await;
    let test_tenant_state = TestTenantStateBuilder::new()
        .build(TestTenantDeps {
            db_pool: Some(test_tenant_pool),
            ..TestTenantDeps::default()
        })
        .await
        .expect("build test-tenant state");
    let app = build_app_with_tenant_states(lifemancloud_state, test_tenant_state).await;
    let config = TestServerConfig {
        transport: Some(Transport::HttpRandomPort),
        ..TestServerConfig::default()
    };

    let server = TestServer::new_with_config(app, config).expect("Failed to start test server");
    let health_url = server
        .server_url("/api/health")
        .expect("Failed to get server URL");

    wait_for_service_to_be_ready(health_url.as_str(), "Lifemancloud Backend").await;
    server
}

/// The state builder seeds the admin without Terms. Only `terms_tests` needs that state, and
/// it adds its own user. Every other suite logs in as an admin who accepted the current Terms.
async fn accept_terms_for_seeded_admin(pool: &Arc<deadpool_diesel::sqlite::Pool>) {
    auth::test_support::set_terms_acceptance(pool, "admin", &current_terms_version())
        .await
        .expect("accept terms for seeded admin");
}

pub async fn wait_for_service_to_be_ready(url: &str, service_name: &str) {
    let client = Client::new();

    for attempt in 0..30 {
        if let Ok(resp) = client.get(url).send().await
            && resp.status().is_success()
        {
            tracing::info!("{} is ready!", service_name);
            return;
        }
        tracing::info!(
            "Attemp {} Waiting for {} to become ready...",
            attempt,
            service_name
        );
        sleep(Duration::from_secs(1));
    }

    panic!("{} did not become ready at {}", service_name, url);
}

pub async fn build_auth_header(server: &TestServer) -> String {
    build_auth_header_at(server, LIFEMANCLOUD_AUTH_URL).await
}

/// Logs in as the seeded admin. The lifemancloud admin already accepted the current Terms.
pub async fn build_auth_header_at(server: &TestServer, auth_url: &str) -> String {
    let username = "admin";
    let password = "password";

    let url_result = server
        .server_url(format!("{}/login", auth_url).as_str())
        .expect("Failed to get server URL");

    let url = url_result.as_str();
    tracing::info!("URL: {}", url);
    let req = LoginRequest {
        username: username.into(),
        password: password.into(),
    };
    let client = ClientBuilder::new()
        .build()
        .expect("Failed to build HTTP client");
    let res = match client.post(url).json(&req).send().await {
        Ok(response) => response,
        Err(e) => panic!("Failed to send request: {}", e),
    };

    tracing::info!("Response: {:?}", res);
    assert!(
        res.status().is_success(),
        "Response status was not successful: {}",
        res.error_for_status().unwrap_err()
    );
    let login_response: LoginResponse = res.json().await.unwrap();
    assert_ne!(login_response.token.len(), 0);
    format!("Bearer {}", login_response.token)
}
