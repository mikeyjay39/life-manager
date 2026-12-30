use std::sync::Arc;

use axum::extract::FromRef;

use crate::{
    application::health::health_member_use_cases::HealthMemberUseCases,
    infrastructure::shared::app_state::LifemancloudState,
};

/**
 `HealthMemberState` wraps use cases so handlers do not couple to full LifemancloudState.
*/
#[derive(Clone)]
pub struct HealthMemberState(pub Arc<HealthMemberUseCases>);

impl FromRef<LifemancloudState> for HealthMemberState {
    fn from_ref(state: &LifemancloudState) -> Self {
        HealthMemberState(state.health_member_use_cases.clone())
    }
}
