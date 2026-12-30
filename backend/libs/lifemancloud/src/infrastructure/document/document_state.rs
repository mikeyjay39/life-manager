use std::sync::Arc;

use axum::extract::FromRef;

use crate::{
    application::document::document_use_cases::DocumentUseCases,
    infrastructure::shared::app_state::LifemancloudState,
};

/**
 `DocumentState` is a wrapper around `DocumentUseCases` to be used as state in Axum handlers so we
 don't couple against the entire LifemancloudState.
*/
#[derive(Clone)]
pub struct DocumentState(pub Arc<DocumentUseCases>);

impl FromRef<LifemancloudState> for DocumentState {
    fn from_ref(state: &LifemancloudState) -> Self {
        DocumentState(state.document_use_cases.clone())
    }
}
