use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use backend_utils::AppError;

use crate::{domain::jwt::JwtIssueError, infrastructure::terms_api_types::TermsOutdatedErrorDto};

const TERMS_OUTDATED_CODE: &str = "terms_outdated";

/// Error of the routes that take an accepted Terms version (signup and accept).
/// Only these routes have the `terms_outdated` code, so `AppError` stays the same
/// for every other route.
#[derive(Debug)]
pub enum AcceptedTermsError {
    App(AppError),
    /// The accepted version is not current. Holds the user message.
    Outdated(String),
}

impl From<AppError> for AcceptedTermsError {
    fn from(error: AppError) -> Self {
        AcceptedTermsError::App(error)
    }
}

impl From<JwtIssueError> for AcceptedTermsError {
    fn from(error: JwtIssueError) -> Self {
        AcceptedTermsError::App(AppError::from(error))
    }
}

impl IntoResponse for AcceptedTermsError {
    fn into_response(self) -> Response {
        match self {
            AcceptedTermsError::App(error) => error.into_response(),
            AcceptedTermsError::Outdated(message) => {
                let body = TermsOutdatedErrorDto {
                    error: TERMS_OUTDATED_CODE.to_string(),
                    message,
                };
                (StatusCode::BAD_REQUEST, Json(body)).into_response()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use axum::body::to_bytes;
    use serde_json::{Value, json};

    use super::*;

    async fn status_and_body(error: AcceptedTermsError) -> (StatusCode, Value) {
        let response = error.into_response();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap_or_else(|err| panic!("read body: {err}"));
        let body = serde_json::from_slice(&bytes).unwrap_or_else(|err| panic!("json: {err}"));
        (status, body)
    }

    #[tokio::test]
    async fn given_outdated_when_into_response_then_400_terms_outdated() {
        // Given
        let error = AcceptedTermsError::Outdated("Read the new Terms.".to_string());

        // When
        let (status, body) = status_and_body(error).await;

        // Then
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(
            body,
            json!({ "error": "terms_outdated", "message": "Read the new Terms." })
        );
    }

    #[tokio::test]
    async fn given_app_error_when_into_response_then_same_as_app_error() {
        // Given
        let error = AcceptedTermsError::from(AppError::Unauthorized);

        // When
        let (status, body) = status_and_body(error).await;

        // Then
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(
            body,
            json!({ "error": "unauthorized", "message": "Unauthorized" })
        );
    }
}
