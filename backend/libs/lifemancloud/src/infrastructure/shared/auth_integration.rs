use auth::AuthState;
use axum::extract::FromRef;

use crate::infrastructure::shared::app_state::LifemancloudState;

impl FromRef<LifemancloudState> for AuthState {
    fn from_ref(state: &LifemancloudState) -> Self {
        state.auth_state.clone()
    }
}
