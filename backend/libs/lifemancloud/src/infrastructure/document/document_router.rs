use axum::{
    Router,
    extract::DefaultBodyLimit,
    routing::{get, post, put},
};

use crate::infrastructure::{
    document::{
        document_extraction_handler::{extract_document_fields, get_extraction_limits},
        document_handler::{
            create_document, create_document_json, delete_document, get_document,
            get_documents_by_title, update_document, update_document_json,
        },
    },
    shared::app_state::LifemancloudState,
};

/// Transport ceiling for the extract upload only. The real limit is
/// `max_file_bytes` from the database, which the use case checks.
const EXTRACT_REQUEST_BODY_LIMIT_BYTES: usize = 25 * 1024 * 1024;

pub fn document_router() -> Router<LifemancloudState> {
    Router::new()
        .route("/", post(create_document))
        .route("/json", post(create_document_json))
        .route("/json/{id}", put(update_document_json))
        .route(
            "/extract",
            post(extract_document_fields)
                .layer(DefaultBodyLimit::max(EXTRACT_REQUEST_BODY_LIMIT_BYTES)),
        )
        .route("/extract/limits", get(get_extraction_limits))
        .route(
            "/{id}",
            get(get_document)
                .put(update_document)
                .delete(delete_document),
        )
        .route("/", get(get_documents_by_title))
}
