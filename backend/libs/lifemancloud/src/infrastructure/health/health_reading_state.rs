use std::sync::Arc;

use axum::extract::FromRef;

use crate::{
    application::health::health_reading_use_cases::HealthReadingUseCases,
    infrastructure::shared::app_state::LifemancloudState,
};

/**
 `HealthReadingState` wraps use cases so handlers do not couple to full LifemancloudState.
*/
#[derive(Clone)]
pub struct HealthReadingState(pub Arc<HealthReadingUseCases>);

impl FromRef<LifemancloudState> for HealthReadingState {
    fn from_ref(state: &LifemancloudState) -> Self {
        HealthReadingState(state.health_reading_use_cases.clone())
    }
}
