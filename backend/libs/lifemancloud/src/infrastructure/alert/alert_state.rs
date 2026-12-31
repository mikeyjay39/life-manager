use std::sync::Arc;

use axum::extract::FromRef;

use crate::{
    application::alert::alert_use_cases::AlertUseCases,
    infrastructure::shared::app_state::LifemancloudState,
};

/// The Alert use cases as handler state.
#[derive(Clone)]
pub struct AlertState(pub Arc<AlertUseCases>);

impl FromRef<LifemancloudState> for AlertState {
    fn from_ref(state: &LifemancloudState) -> Self {
        AlertState(state.alert_use_cases.clone())
    }
}
