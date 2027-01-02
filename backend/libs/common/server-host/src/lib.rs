use async_trait::async_trait;
use axum::Router;

/// Build-time composition context shared across tenant crates.
/// Not registered as Axum state — used only when mounting tenant routers.
#[derive(Clone, Debug, Default)]
pub struct AppBootstrap {}

impl AppBootstrap {
    pub fn from_env() -> Self {
        Self::default()
    }
}

#[async_trait]
pub trait TenantMount {
    const MOUNT_PATH: &'static str;

    type Deps: Send;
    type State: Clone + Send + Sync + 'static;

    fn deps_from_bootstrap(bootstrap: &AppBootstrap) -> Self::Deps;
    async fn build_state(
        deps: Self::Deps,
    ) -> Result<Self::State, Box<dyn std::error::Error + Send + Sync>>;
    fn router() -> Router<Self::State>;

    /// Starts the tasks that run beside the router. The default starts none.
    fn start_background_jobs(_state: &Self::State) {}

    async fn mount(
        bootstrap: &AppBootstrap,
    ) -> Result<Router, Box<dyn std::error::Error + Send + Sync>> {
        let deps = Self::deps_from_bootstrap(bootstrap);
        let state = Self::build_state(deps).await?;
        Self::start_background_jobs(&state);
        Ok(Self::router().with_state(state))
    }

    /// Starts no background jobs, so that a test controls when their work runs.
    fn mount_with_state(state: Self::State) -> Router {
        Self::router().with_state(state)
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;

    thread_local! {
        // Each test has its own thread, so the tests do not share the count.
        static STARTED_JOBS: Cell<usize> = const { Cell::new(0) };
    }

    struct JobTenant;

    #[async_trait]
    impl TenantMount for JobTenant {
        const MOUNT_PATH: &'static str = "/jobs";

        type Deps = ();
        type State = ();

        fn deps_from_bootstrap(_bootstrap: &AppBootstrap) -> Self::Deps {}

        async fn build_state(
            _deps: Self::Deps,
        ) -> Result<Self::State, Box<dyn std::error::Error + Send + Sync>> {
            Ok(())
        }

        fn router() -> Router<Self::State> {
            Router::new()
        }

        fn start_background_jobs(_state: &Self::State) {
            STARTED_JOBS.set(STARTED_JOBS.get() + 1);
        }
    }

    #[tokio::test]
    async fn given_tenant_when_mounted_then_background_jobs_start_once() {
        let router = JobTenant::mount(&AppBootstrap::default()).await;

        assert!(router.is_ok());
        assert_eq!(STARTED_JOBS.get(), 1);
    }

    #[test]
    fn given_built_state_when_mounted_then_no_background_job_starts() {
        let _router = JobTenant::mount_with_state(());

        assert_eq!(STARTED_JOBS.get(), 0);
    }
}
