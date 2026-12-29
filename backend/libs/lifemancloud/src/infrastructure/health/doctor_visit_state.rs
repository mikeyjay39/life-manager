use std::sync::Arc;

use axum::extract::FromRef;

use crate::{
    application::health::doctor_visit_use_cases::DoctorVisitUseCases,
    infrastructure::shared::app_state::LifemancloudState,
};

/**
 `DoctorVisitState` wraps use cases so handlers do not couple to full LifemancloudState.
*/
#[derive(Clone)]
pub struct DoctorVisitState(pub Arc<DoctorVisitUseCases>);

impl FromRef<LifemancloudState> for DoctorVisitState {
    fn from_ref(state: &LifemancloudState) -> Self {
        DoctorVisitState(state.doctor_visit_use_cases.clone())
    }
}
