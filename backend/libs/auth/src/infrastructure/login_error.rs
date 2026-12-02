use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use backend_utils::AppError;

use crate::{
    domain::jwt::JwtIssueError, infrastructure::terms_api_types::TermsAcceptanceRequiredDto,
};

const TERMS_ACCEPTANCE_REQUIRED_CODE: &str = "terms_acceptance_required";
const TERMS_ACCEPTANCE_REQUIRED_MESSAGE: &str = "You must accept the Terms of Service to continue.";

/// Error of POST /auth/login. Only login has the 403 Terms body, so `AppError`
/// stays the same for every other route.
#[derive(Debug)]
pub enum LoginError {
    App(AppError),
    /// The password is correct, but the user did not accept the current Terms.
    TermsAcceptanceRequired {
        current_terms_version: String,
    },
}

impl From<AppError> for LoginError {
    fn from(error: AppError) -> Self {
        LoginError::App(error)
    }
}

impl From<JwtIssueError> for AppError {
    fn from(error: JwtIssueError) -> Self {
        match error {
            JwtIssueError::SecretUnavailable => {
                AppError::internal_err_from_msg("JWT secret is not available")
            }
            JwtIssueError::Encode => AppError::internal_err_from_msg("Could not encode the JWT"),
        }
    }
}

impl IntoResponse for LoginError {
    fn into_response(self) -> Response {
        match self {
            LoginError::App(error) => error.into_response(),
            LoginError::TermsAcceptanceRequired {
                current_terms_version,
            } => {
                let body = TermsAcceptanceRequiredDto {
                    error: TERMS_ACCEPTANCE_REQUIRED_CODE.to_string(),
                    message: TERMS_ACCEPTANCE_REQUIRED_MESSAGE.to_string(),
                    current_terms_version,
                };
                (StatusCode::FORBIDDEN, Json(body)).into_response()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use axum::body::to_bytes;
    use serde_json::{Value, json};

    use super::*;

    async fn status_and_body(error: LoginError) -> (StatusCode, Value) {
        let response = error.into_response();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("read body");
        (status, serde_json::from_slice(&bytes).expect("json body"))
    }

    #[tokio::test]
    async fn given_terms_acceptance_required_when_into_response_then_403_with_terms_body() {
        // Given
        let error = LoginError::TermsAcceptanceRequired {
            current_terms_version: "2026-12-01".to_string(),
        };

        // When
        let (status, body) = status_and_body(error).await;

        // Then
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(
            body,
            json!({
                "error": "terms_acceptance_required",
                "message": "You must accept the Terms of Service to continue.",
                "current_terms_version": "2026-12-01",
            })
        );
        assert!(body.get("token").is_none());
    }

    #[tokio::test]
    async fn given_app_error_when_into_response_then_same_as_app_error() {
        // Given
        let error = LoginError::from(AppError::Unauthorized);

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
