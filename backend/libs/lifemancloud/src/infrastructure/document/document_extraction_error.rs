use axum::Json;
use axum::response::{IntoResponse, Response};
use backend_utils::AppError;

use crate::application::document::extract_document_fields_command::ExtractDocumentFieldsFailure;
use crate::application::document::get_extraction_limits_query::ExtractionLimitsView;
use crate::infrastructure::document::document_extraction_api_types::{
    ExtractDocumentErrorDto, ExtractionLimitsDto,
};

/// Error of POST /documents/extract. It writes the usual `AppError` status,
/// code, and message, plus the limits when the failure came after the daily
/// reserve. Only this endpoint has the extra field, so `AppError` stays the
/// same for every other route.
#[derive(Debug)]
pub struct ExtractDocumentError {
    pub error: AppError,
    pub limits: Option<ExtractionLimitsView>,
}

impl From<ExtractDocumentFieldsFailure> for ExtractDocumentError {
    fn from(failure: ExtractDocumentFieldsFailure) -> Self {
        Self {
            error: failure.error,
            limits: failure.limits,
        }
    }
}

/// For failures before the command runs (for example a bad multipart body).
/// The daily count did not change, so there are no limits.
impl From<AppError> for ExtractDocumentError {
    fn from(error: AppError) -> Self {
        Self {
            error,
            limits: None,
        }
    }
}

impl IntoResponse for ExtractDocumentError {
    fn into_response(self) -> Response {
        let (status, code, message) = self.error.parts();
        let body = ExtractDocumentErrorDto {
            error: code.to_string(),
            message,
            limits: self.limits.as_ref().map(ExtractionLimitsDto::from_view),
        };
        (status, Json(body)).into_response()
    }
}

#[cfg(test)]
mod tests {
    use axum::body::to_bytes;
    use axum::http::StatusCode;
    use serde_json::{Value, json};

    use crate::application::document::extraction_limits::tests::SEEDED_LIMITS;

    use super::*;

    async fn status_and_body(error: ExtractDocumentError) -> (StatusCode, Value) {
        let response = error.into_response();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("read body");
        (status, serde_json::from_slice(&bytes).expect("json body"))
    }

    #[tokio::test]
    async fn given_limits_when_into_response_then_body_has_error_message_and_limits() {
        let error = ExtractDocumentError {
            error: AppError::TooManyRequests("You have no extractions left today.".to_string()),
            limits: Some(ExtractionLimitsView {
                limits: SEEDED_LIMITS,
                remaining_today: 0,
            }),
        };

        let (status, body) = status_and_body(error).await;

        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(
            body,
            json!({
                "error": "too_many_requests",
                "message": "You have no extractions left today.",
                "limits": {
                    "daily_limit_per_user": 20,
                    "remaining_today": 0,
                    "max_file_bytes": 10_485_760,
                    "max_pdf_pages": 5,
                },
            })
        );
    }

    #[tokio::test]
    async fn given_no_limits_when_into_response_then_body_is_the_app_error_body() {
        let error = ExtractDocumentError::from(AppError::PayloadTooLarge(
            "The file is larger than 10 MB.".to_string(),
        ));

        let (status, body) = status_and_body(error).await;

        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(
            body,
            json!({
                "error": "payload_too_large",
                "message": "The file is larger than 10 MB.",
            })
        );
    }
}
