use std::sync::Arc;

use axum::extract::FromRef;

use crate::{
    application::car::car_maintenance_event_use_cases::CarMaintenanceEventUseCases,
    infrastructure::shared::app_state::LifemancloudState,
};

/**
 `CarMaintenanceEventState` wraps use cases so handlers do not couple to full LifemancloudState.
*/
#[derive(Clone)]
pub struct CarMaintenanceEventState(pub Arc<CarMaintenanceEventUseCases>);

impl FromRef<LifemancloudState> for CarMaintenanceEventState {
    fn from_ref(state: &LifemancloudState) -> Self {
        CarMaintenanceEventState(state.car_maintenance_event_use_cases.clone())
    }
}
