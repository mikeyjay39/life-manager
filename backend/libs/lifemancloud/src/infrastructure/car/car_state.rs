use std::sync::Arc;

use axum::extract::FromRef;

use crate::{
    application::car::car_use_cases::CarUseCases,
    infrastructure::shared::app_state::LifemancloudState,
};

/**
 `CarState` wraps use cases so handlers do not couple to full LifemancloudState.
*/
#[derive(Clone)]
pub struct CarState(pub Arc<CarUseCases>);

impl FromRef<LifemancloudState> for CarState {
    fn from_ref(state: &LifemancloudState) -> Self {
        CarState(state.car_use_cases.clone())
    }
}
