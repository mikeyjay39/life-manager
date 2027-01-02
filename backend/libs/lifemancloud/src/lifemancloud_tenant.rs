use async_trait::async_trait;
use auth::auth_router;
use axum::Router;
use server_host::{AppBootstrap, TenantMount};

use crate::infrastructure::{
    alert::alert_job::spawn_alert_job,
    alert::alert_router::{alert_router, document_alert_router},
    car::car_maintenance_event_router::car_maintenance_event_router,
    car::car_router::car_router,
    document::document_router::document_router,
    health::doctor_visit_router::doctor_visit_router,
    health::health_member_router::health_member_router,
    health::health_reading_router::health_reading_router,
    shared::app_state::{LifemancloudDeps, LifemancloudState, LifemancloudStateBuilder},
};

pub struct LifemancloudTenant;

#[async_trait]
impl TenantMount for LifemancloudTenant {
    const MOUNT_PATH: &'static str = "/lifemancloud";

    type Deps = LifemancloudDeps;
    type State = LifemancloudState;

    fn deps_from_bootstrap(_bootstrap: &AppBootstrap) -> Self::Deps {
        LifemancloudDeps::from_env()
    }

    async fn build_state(
        deps: Self::Deps,
    ) -> Result<Self::State, Box<dyn std::error::Error + Send + Sync>> {
        Ok(LifemancloudStateBuilder::new().build(deps).await?)
    }

    fn router() -> Router<Self::State> {
        api_router()
    }

    fn start_background_jobs(state: &Self::State) {
        // The job runs for the life of the process, so no caller keeps its handle.
        drop(spawn_alert_job(state.alert_scan.clone()));
    }
}

/// Routes for the lifemancloud tenant API.
pub fn api_router() -> Router<LifemancloudState> {
    Router::new().nest(
        "/api/v1",
        Router::new()
            .nest("/auth", auth_router::<LifemancloudState>())
            .nest(
                "/documents",
                document_router().merge(document_alert_router()),
            )
            .nest("/alerts", alert_router())
            .nest("/health-members", health_member_router())
            .nest("/health-readings", health_reading_router())
            .nest("/doctor-visits", doctor_visit_router())
            .nest("/cars", car_router())
            .nest("/car-maintenance-events", car_maintenance_event_router()),
    )
}
