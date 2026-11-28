use auth::AuthUser;
use axum::Json;
use axum::body::{Body, to_bytes};
use axum::extract::multipart::MultipartError;
use axum::extract::{Multipart, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use backend_utils::app_result::ApiResult;
use backend_utils::{AppError, AppResponse};
use chrono::Utc;
use serde_json::Value;

use crate::application::document::extract_document_fields_command::{
    ExtractDocumentFieldsCommand, ExtractDocumentFieldsFailure, ExtractDocumentFieldsInput,
};
use crate::application::document::get_extraction_limits_query::{
    ExtractionLimitsView, GetExtractionLimitsQuery,
};
use crate::infrastructure::document::document_extraction_api_types::{
    ExtractDocumentResponseDto, ExtractedDocumentFieldsDto, ExtractionLimitsDto,
};
use crate::infrastructure::document::document_state::DocumentState;

const FILE_FIELD_NAME: &str = "file";
const LIMITS_FIELD_NAME: &str = "limits";

/// Returns the extraction limits and the units the user has left today (UTC).
/// The limits are read from the database on each request.
///
/// ```text
/// Client -> get_extraction_limits : GET /documents/extract/limits
/// get_extraction_limits -> GetExtractionLimitsQuery : execute(user_id, UTC today)
/// GetExtractionLimitsQuery -> ExtractionLimitsReader : load
///   alt row missing
///     GetExtractionLimitsQuery --> Client : 503 "Extraction is not configured"
/// GetExtractionLimitsQuery -> ExtractionUsage : used_today
/// get_extraction_limits --> Client : 200 ExtractionLimitsDto
/// ```
pub async fn get_extraction_limits(
    AuthUser { user_id, .. }: AuthUser,
    State(DocumentState(document_use_cases)): State<DocumentState>,
) -> ApiResult<ExtractionLimitsDto> {
    let view = GetExtractionLimitsQuery::new(
        document_use_cases.extraction_limits_reader.clone(),
        document_use_cases.extraction_usage.clone(),
        user_id,
        Utc::now().date_naive(),
    )
    .execute()
    .await?;
    AppResponse::ok(ExtractionLimitsDto::from_view(&view))
}

/// Reads Document form fields from one uploaded image or PDF. Stores nothing.
///
/// ```text
/// Client -> extract_document_fields : POST /documents/extract (multipart, part "file")
/// extract_document_fields -> extract_document_fields : read_file_part
///   alt no "file" part / read error
///     extract_document_fields --> Client : 400 (413 when the body is too large)
/// extract_document_fields -> ExtractDocumentFieldsCommand : execute(user_id, bytes, UTC today)
///   ExtractDocumentFieldsCommand -> ExtractionLimitsReader : load
///   ExtractDocumentFieldsCommand -> PdfReader : embedded_text / first_pages (PDF only)
///   ExtractDocumentFieldsCommand -> ExtractionUsage : reserve
///   ExtractDocumentFieldsCommand -> DocumentExtractor : extract (Gemini)
///   ExtractDocumentFieldsCommand --> extract_document_fields : fields + limits
///                                                             | failure (+ limits after reserve)
///   alt ok
///     extract_document_fields --> Client : 200 ExtractDocumentResponseDto { fields, limits }
///   alt failure after reserve (429 / 502 / 504)
///     extract_document_fields --> Client : AppError body + "limits": ExtractionLimitsDto
///   alt failure before reserve (400 / 413 / 503)
///     extract_document_fields --> Client : AppError body (no limits; count unchanged)
/// ```
///
/// The limits in the body let the client update its "left today" hint
/// without a second GET /documents/extract/limits.
pub async fn extract_document_fields(
    AuthUser { user_id, .. }: AuthUser,
    State(DocumentState(document_use_cases)): State<DocumentState>,
    multipart: Multipart,
) -> Response {
    let file_bytes = match read_file_part(multipart).await {
        Ok(file_bytes) => file_bytes,
        Err(error) => return error.into_response(),
    };
    let result = ExtractDocumentFieldsCommand::new(
        ExtractDocumentFieldsInput {
            user_id,
            file_bytes,
            today: Utc::now().date_naive(),
        },
        document_use_cases.extraction_limits_reader.clone(),
        document_use_cases.extraction_usage.clone(),
        document_use_cases.document_extractor.clone(),
        document_use_cases.pdf_reader.clone(),
    )
    .execute()
    .await;
    match result {
        Ok(output) => Json(ExtractDocumentResponseDto {
            fields: ExtractedDocumentFieldsDto::from_domain(output.fields),
            limits: ExtractionLimitsDto::from_view(&output.limits),
        })
        .into_response(),
        Err(failure) => failure_response(failure).await,
    }
}

/// The usual `AppError` response. When the failure knows the limits, its JSON
/// body also gets a `limits` field. Only this endpoint does this, so
/// `AppError` stays the same for every other route.
async fn failure_response(failure: ExtractDocumentFieldsFailure) -> Response {
    let ExtractDocumentFieldsFailure { error, limits } = failure;
    let response = error.into_response();
    let Some(limits) = limits else {
        return response;
    };
    let (parts, body) = response.into_parts();
    match add_limits_to_body(body, &limits).await {
        Ok(body_json) => (parts.status, Json(body_json)).into_response(),
        Err(err) => {
            tracing::error!("Cannot add limits to the extraction error body: {err:?}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

async fn add_limits_to_body(body: Body, limits: &ExtractionLimitsView) -> anyhow::Result<Value> {
    let bytes = to_bytes(body, usize::MAX).await?;
    let mut body_json: Value = serde_json::from_slice(&bytes)?;
    let object = body_json
        .as_object_mut()
        .ok_or_else(|| anyhow::anyhow!("the error body is not a JSON object"))?;
    object.insert(
        LIMITS_FIELD_NAME.to_string(),
        serde_json::to_value(ExtractionLimitsDto::from_view(limits))?,
    );
    Ok(body_json)
}

/// Returns the bytes of the first part named `file`. Other parts are skipped.
async fn read_file_part(mut multipart: Multipart) -> Result<Vec<u8>, AppError> {
    while let Some(field) = multipart.next_field().await.map_err(map_multipart_error)? {
        if field.name() != Some(FILE_FIELD_NAME) {
            continue;
        }
        let bytes = field.bytes().await.map_err(map_multipart_error)?;
        return Ok(bytes.to_vec());
    }
    Err(AppError::Validation(
        "Add a file part named file.".to_string(),
    ))
}

fn map_multipart_error(error: MultipartError) -> AppError {
    if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
        return AppError::PayloadTooLarge("The upload is too large.".to_string());
    }
    tracing::warn!("Cannot read the extract upload: {}", error.body_text());
    AppError::Validation("Could not read the uploaded file.".to_string())
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::body::Body;
    use axum::extract::FromRequest;
    use axum::http::Request;
    use axum::response::IntoResponse;
    use uuid::Uuid;

    use crate::application::document::document_repository::tests::DocumentCollection;
    use crate::application::document::document_use_cases::DocumentUseCases;
    use crate::application::document::extraction_limits::ExtractionLimits;
    use crate::application::document::extraction_limits::tests::{
        FixedExtractionLimits, SEEDED_LIMITS,
    };
    use crate::application::document::extraction_usage::tests::InMemoryExtractionUsage;
    use crate::domain::document::document_extractor::tests::FakeDocumentExtractor;
    use crate::domain::document::document_extractor::{DocumentExtractionError, RawDocumentFields};
    use crate::domain::document::pdf_reader::tests::FakePdfReader;

    use super::*;

    fn state_with_limits(limits: Option<ExtractionLimits>) -> State<DocumentState> {
        State(DocumentState(Arc::new(DocumentUseCases {
            document_repository: Arc::new(DocumentCollection::new()),
            extraction_limits_reader: Arc::new(FixedExtractionLimits(limits)),
            extraction_usage: Arc::new(InMemoryExtractionUsage::new()),
            document_extractor: None,
            pdf_reader: Arc::new(FakePdfReader::unreadable()),
        })))
    }

    fn auth_user() -> AuthUser {
        AuthUser {
            user_id: Uuid::new_v4(),
            tenant: "test-tenant".to_string(),
        }
    }

    async fn body_json(response: axum::response::Response) -> serde_json::Value {
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("read body");
        serde_json::from_slice(&bytes).expect("json body")
    }

    #[tokio::test]
    async fn given_seeded_limits_when_get_then_200_with_values() {
        let response = get_extraction_limits(auth_user(), state_with_limits(Some(SEEDED_LIMITS)))
            .await
            .into_response();

        assert_eq!(response.status(), StatusCode::OK);
        let body: ExtractionLimitsDto =
            serde_json::from_value(body_json(response).await).expect("dto");
        assert_eq!(
            body,
            ExtractionLimitsDto {
                daily_limit_per_user: 20,
                remaining_today: 20,
                max_file_bytes: 10_485_760,
                max_pdf_pages: 5,
            }
        );
    }

    #[tokio::test]
    async fn given_missing_limits_row_when_get_then_503() {
        let response = get_extraction_limits(auth_user(), state_with_limits(None))
            .await
            .into_response();

        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = body_json(response).await;
        assert_eq!(body["message"], "Extraction is not configured");
    }

    fn passport_fields() -> RawDocumentFields {
        RawDocumentFields {
            title: Some(" Passport ".to_string()),
            content: None,
            tags: vec!["ID".to_string()],
            issued_date: Some("2020-05-01".to_string()),
            expire_date: Some("2030-05-01".to_string()),
        }
    }

    fn state_with(
        limits: ExtractionLimits,
        extractor_result: Result<RawDocumentFields, DocumentExtractionError>,
    ) -> State<DocumentState> {
        State(DocumentState(Arc::new(DocumentUseCases {
            document_repository: Arc::new(DocumentCollection::new()),
            extraction_limits_reader: Arc::new(FixedExtractionLimits(Some(limits))),
            extraction_usage: Arc::new(InMemoryExtractionUsage::new()),
            document_extractor: Some(Arc::new(FakeDocumentExtractor::returning(extractor_result))),
            pdf_reader: Arc::new(FakePdfReader::unreadable()),
        })))
    }

    fn state_with_extractor() -> State<DocumentState> {
        state_with(SEEDED_LIMITS, Ok(passport_fields()))
    }

    fn state_with_extractor_and_limits(limits: ExtractionLimits) -> State<DocumentState> {
        state_with(limits, Ok(passport_fields()))
    }

    fn state_with_extractor_result(
        result: Result<RawDocumentFields, DocumentExtractionError>,
    ) -> State<DocumentState> {
        state_with(SEEDED_LIMITS, result)
    }

    async fn multipart_with_part(name: &str, content: &[u8]) -> Multipart {
        let mut body = format!(
            "--boundary\r\nContent-Disposition: form-data; name=\"{name}\"; \
             filename=\"upload.bin\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        )
        .into_bytes();
        body.extend_from_slice(content);
        body.extend_from_slice(b"\r\n--boundary--\r\n");
        let request = Request::builder()
            .header("content-type", "multipart/form-data; boundary=boundary")
            .body(Body::from(body))
            .expect("request");
        Multipart::from_request(request, &())
            .await
            .expect("multipart")
    }

    #[tokio::test]
    async fn given_jpeg_file_part_when_extract_then_200_with_fields() {
        let multipart = multipart_with_part("file", &[0xFF, 0xD8, 0xFF, 0xE0, 0x00]).await;

        let response = extract_document_fields(auth_user(), state_with_extractor(), multipart)
            .await
            .into_response();

        assert_eq!(response.status(), StatusCode::OK);
        let body: ExtractDocumentResponseDto =
            serde_json::from_value(body_json(response).await).expect("dto");
        assert_eq!(
            body,
            ExtractDocumentResponseDto {
                fields: ExtractedDocumentFieldsDto {
                    title: Some("Passport".to_string()),
                    content: None,
                    tags: vec!["id".to_string()],
                    issued_date: chrono::NaiveDate::from_ymd_opt(2020, 5, 1),
                    expire_date: chrono::NaiveDate::from_ymd_opt(2030, 5, 1),
                },
                limits: ExtractionLimitsDto {
                    daily_limit_per_user: 20,
                    remaining_today: 19,
                    max_file_bytes: 10_485_760,
                    max_pdf_pages: 5,
                },
            }
        );
    }

    #[tokio::test]
    async fn given_limit_reached_when_extract_then_429_body_has_limits_with_zero_left() {
        let state = state_with_extractor_and_limits(ExtractionLimits {
            daily_limit_per_user: 0,
            ..SEEDED_LIMITS
        });
        let multipart = multipart_with_part("file", &[0xFF, 0xD8, 0xFF, 0xE0, 0x00]).await;

        let response = extract_document_fields(auth_user(), state, multipart).await;

        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        let body = body_json(response).await;
        assert_eq!(body["error"], "too_many_requests");
        assert_eq!(body["message"], "You have no extractions left today.");
        assert_eq!(body["limits"]["remaining_today"], 0);
        assert_eq!(body["limits"]["daily_limit_per_user"], 0);
    }

    #[tokio::test]
    async fn given_provider_failure_when_extract_then_502_body_has_limits() {
        let state = state_with_extractor_result(Err(DocumentExtractionError::Provider(
            "status 500".to_string(),
        )));
        let multipart = multipart_with_part("file", &[0xFF, 0xD8, 0xFF, 0xE0, 0x00]).await;

        let response = extract_document_fields(auth_user(), state, multipart).await;

        assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
        let body = body_json(response).await;
        assert_eq!(body["error"], "bad_gateway");
        assert_eq!(body["limits"]["remaining_today"], 19);
    }

    #[tokio::test]
    async fn given_no_file_part_when_extract_then_400() {
        let multipart = multipart_with_part("other", b"ignored").await;

        let response = extract_document_fields(auth_user(), state_with_extractor(), multipart)
            .await
            .into_response();

        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let body = body_json(response).await;
        assert_eq!(body["message"], "Add a file part named file.");
        assert!(body.get("limits").is_none());
    }

    #[tokio::test]
    async fn given_unsupported_file_when_extract_then_400_without_limits() {
        let multipart = multipart_with_part("file", b"plain text").await;

        let response =
            extract_document_fields(auth_user(), state_with_extractor(), multipart).await;

        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert!(body_json(response).await.get("limits").is_none());
    }
}
