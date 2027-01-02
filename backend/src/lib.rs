mod build_info;
use anyhow::Context;
use axum::{
    Router,
    body::Body,
    http::{Method, Request, header},
    routing::get,
};
use lifemancloud::{LifemancloudState, LifemancloudTenant};
use server_host::{AppBootstrap, TenantMount};
use std::env;
use std::net::SocketAddr;
use test_tenant::{TestTenant, TestTenantState};
use tower::ServiceBuilder;
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use tracing::Level;
use tracing_subscriber::{fmt, layer::SubscriberExt, util::SubscriberInitExt};

/// Starts the HTTP server.
///
/// ```text
/// main -> start_server -> build_app -> init_tracing
///      -> TenantMount::mount (each tenant)
///           -> build_state -> pool + migrations + admin seed
///           -> start_background_jobs (lifemancloud: hourly alert scan)
///      -> bind APP_PORT
/// ```
///
/// A failed step returns the error. The process exits.
#[tokio::main]
pub async fn start_server() -> anyhow::Result<()> {
    tracing::info!("Starting server");
    build_info::init();
    let app = build_app().await?;

    let app_port = env::var("APP_PORT").context("APP_PORT must be set")?;
    let port: u16 = app_port.parse().context("Could not parse APP_PORT")?;
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!("Tracing Listening on http://{}", addr);

    axum_server::bind(addr)
        .serve(app.into_make_service())
        .await
        .context("Could not start axum_server")?;
    Ok(())
}

pub async fn build_app() -> anyhow::Result<Router> {
    let bootstrap = AppBootstrap::from_env();
    build_app_with_bootstrap(bootstrap).await
}

/// TODO: This is only used for int tests. Could we remove this and use build_app_with_bootstrap
/// with a test-specific bootstrap instead?
pub async fn build_app_with_lifemancloud_state(state: LifemancloudState) -> Router {
    let lifemancloud = LifemancloudTenant::mount_with_state(state);
    build_app_with_tenants(Some(lifemancloud), None).await
}

pub async fn build_app_with_test_tenant_state(state: TestTenantState) -> Router {
    let test_tenant = TestTenant::mount_with_state(state);
    build_app_with_tenants(None, Some(test_tenant)).await
}

pub async fn build_app_with_tenant_states(
    lifemancloud_state: LifemancloudState,
    test_tenant_state: TestTenantState,
) -> Router {
    let lifemancloud = LifemancloudTenant::mount_with_state(lifemancloud_state);
    let test_tenant = TestTenant::mount_with_state(test_tenant_state);
    build_app_with_tenants(Some(lifemancloud), Some(test_tenant)).await
}

async fn build_app_with_bootstrap(bootstrap: AppBootstrap) -> anyhow::Result<Router> {
    // Before the mounts: a background job can log as soon as its tenant is mounted.
    init_tracing();
    let lifemancloud = LifemancloudTenant::mount(&bootstrap)
        .await
        .map_err(startup_error)?;
    let test_tenant = TestTenant::mount(&bootstrap)
        .await
        .map_err(|err| anyhow::anyhow!("{err}"))?;
    Ok(build_app_with_tenants(Some(lifemancloud), Some(test_tenant)).await)
}

/// Sets up the JSON logs. A second call changes nothing.
fn init_tracing() {
    tracing_subscriber::registry()
        .with(
            fmt::layer()
                .json()
                .with_timer(tracing_subscriber::fmt::time::UtcTime::rfc_3339())
                .with_ansi(false),
        )
        .try_init()
        .ok();
}

fn startup_error(err: Box<dyn std::error::Error + Send + Sync>) -> anyhow::Error {
    // Pass the error itself: a formatted message drops the chain of causes.
    anyhow::anyhow!(err)
}

async fn build_app_with_tenants(
    lifemancloud: Option<Router>,
    test_tenant: Option<Router>,
) -> Router {
    // For the paths that take a built state and do not go through the mounts.
    init_tracing();
    tracing::info!("Building application...");

    let mut app = Router::new()
        .route("/api/health", get(|| async { "up" }))
        .route("/api/version", get(|| async { build_info::git_commit() }));

    if let Some(lifemancloud) = lifemancloud {
        app = app.nest(LifemancloudTenant::MOUNT_PATH, lifemancloud);
    }
    if let Some(test_tenant) = test_tenant {
        app = app.nest(TestTenant::MOUNT_PATH, test_tenant);
    }

    app.layer(
        CorsLayer::new()
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION])
            .allow_origin(tower_http::cors::Any),
    )
    .layer(
        ServiceBuilder::new().layer(TraceLayer::new_for_http().make_span_with(
            |request: &Request<Body>| {
                let trace_id = uuid::Uuid::new_v4();
                let host = request
                    .headers()
                    .get(header::HOST)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("-");
                // Prefer gateway-set headers; fall back if the backend is hit directly.
                let client_ip = request
                    .headers()
                    .get("x-real-ip")
                    .or_else(|| request.headers().get("x-forwarded-for"))
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.split(',').next().unwrap_or(s).trim())
                    .unwrap_or("-");
                tracing::span!(
                    Level::DEBUG,
                    "request",
                    method = tracing::field::display(request.method()),
                    uri = tracing::field::display(request.uri()),
                    version = tracing::field::debug(request.version()),
                    trace_id = tracing::field::display(trace_id),
                    host = tracing::field::display(host),
                    client_ip = tracing::field::display(client_ip),
                )
            },
        )),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn given_tenant_error_with_cause_when_starting_then_output_shows_cause() {
        // Given
        let tenant_error = anyhow::anyhow!("the version is blank").context("Invalid content");

        // When
        let error = startup_error(tenant_error.into());

        // Then
        let output = format!("{error:?}");
        assert!(output.contains("Invalid content"), "{output}");
        assert!(output.contains("the version is blank"), "{output}");
    }
}
