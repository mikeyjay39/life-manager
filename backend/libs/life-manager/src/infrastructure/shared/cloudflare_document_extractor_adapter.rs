//! `DocumentExtractor` adapter for Cloudflare Workers AI (`/ai/run/{model}`).
//!
//! Workers AI does not train on the content and does not keep it after the
//! request (#316). Keep AI Gateway logging and caching off: they store content.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use serde_json::{Value, json};

use crate::domain::document::document_extractor::{
    DocumentExtractionError, DocumentExtractor, ExtractionSource, RawDocumentFields, SourceImage,
};
use crate::infrastructure::shared::http_client::{
    HttpClient, HttpClientError, HttpResponse, JsonPostRequest,
};

pub const DEFAULT_CLOUDFLARE_AI_MODEL: &str = "@cf/google/gemma-4-26b-a4b-it";
pub const DEFAULT_CLOUDFLARE_API_BASE_URL: &str = "https://api.cloudflare.com/client/v4";
const CLOUDFLARE_TIMEOUT: Duration = Duration::from_secs(30);
const HTTP_TOO_MANY_REQUESTS: u16 = 429;
/// Workers AI error code when the account's daily free neurons are used up.
/// The docs do not list it; it comes from Cloudflare community reports.
const DAILY_NEURONS_USED_UP_CODE: i64 = 4006;

const EXTRACTION_PROMPT: &str = "You fill in a form for a personal document. \
Read the attached document and return these fields: \
title: a short title of at most 10 words; \
content: a summary of at most 200 characters; \
tags: up to 5 short lowercase tags; \
issued_date: the date the document was issued, as YYYY-MM-DD; \
expire_date: the date the document expires, as YYYY-MM-DD. \
Use null for a field that you cannot find, and an empty list when you find no tags. \
Keep the language of the document. Do not translate.";

/// Workers AI settings. The API token is a secret: never log it.
#[derive(Clone)]
pub struct CloudflareConfig {
    pub account_id: String,
    pub api_token: String,
    pub model: String,
    pub base_url: String,
}

impl CloudflareConfig {
    /// Returns `None` when `CLOUDFLARE_ACCOUNT_ID` or `CLOUDFLARE_API_TOKEN`
    /// is not set or is blank. Extraction is then off and the endpoint returns 503.
    pub fn from_env() -> Option<Self> {
        Self::from_values(
            std::env::var("CLOUDFLARE_ACCOUNT_ID").ok(),
            std::env::var("CLOUDFLARE_API_TOKEN").ok(),
            std::env::var("CLOUDFLARE_AI_MODEL").ok(),
            std::env::var("CLOUDFLARE_API_BASE_URL").ok(),
        )
    }

    pub fn from_values(
        account_id: Option<String>,
        api_token: Option<String>,
        model: Option<String>,
        base_url: Option<String>,
    ) -> Option<Self> {
        Some(Self {
            account_id: non_blank(account_id)?,
            api_token: non_blank(api_token)?,
            model: non_blank(model).unwrap_or_else(|| DEFAULT_CLOUDFLARE_AI_MODEL.to_string()),
            base_url: non_blank(base_url)
                .unwrap_or_else(|| DEFAULT_CLOUDFLARE_API_BASE_URL.to_string())
                .trim_end_matches('/')
                .to_string(),
        })
    }
}

fn non_blank(value: Option<String>) -> Option<String> {
    let value = value?.trim().to_string();
    if value.is_empty() {
        return None;
    }
    Some(value)
}

pub struct CloudflareDocumentExtractorAdapter {
    config: CloudflareConfig,
    http_client: Arc<dyn HttpClient>,
}

impl CloudflareDocumentExtractorAdapter {
    pub fn new(config: CloudflareConfig, http_client: Arc<dyn HttpClient>) -> Self {
        Self {
            config,
            http_client,
        }
    }

    fn build_request(&self, source: &ExtractionSource) -> JsonPostRequest {
        JsonPostRequest {
            url: format!(
                "{}/accounts/{}/ai/run/{}",
                self.config.base_url, self.config.account_id, self.config.model
            ),
            headers: vec![
                (
                    "Authorization".to_string(),
                    format!("Bearer {}", self.config.api_token),
                ),
                ("Content-Type".to_string(), "application/json".to_string()),
            ],
            body: build_request_body(source),
            timeout: CLOUDFLARE_TIMEOUT,
        }
    }
}

#[async_trait]
impl DocumentExtractor for CloudflareDocumentExtractorAdapter {
    /// One request, no retry. A retry would use more of the shared daily neurons.
    async fn extract(
        &self,
        source: ExtractionSource,
    ) -> Result<RawDocumentFields, DocumentExtractionError> {
        let request = self.build_request(&source);
        let response = self
            .http_client
            .post_json(request)
            .await
            .map_err(map_client_error)?;
        parse_response(&response)
    }
}

fn build_request_body(source: &ExtractionSource) -> Value {
    let mut content = vec![json!({ "type": "text", "text": EXTRACTION_PROMPT })];
    content.extend(source_parts(source));
    json!({
        "messages": [{ "role": "user", "content": content }],
        // A fixed temperature makes the output more stable for users and
        // for the live e2e check (#330).
        "temperature": 0,
        // With reasoning on, the spike in #316 took up to 33 s (over the
        // timeout) and used 4 to 8 times more neurons, for the same fields.
        "chat_template_kwargs": { "enable_thinking": false },
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "document_fields",
                "strict": true,
                "schema": response_schema(),
            },
        },
    })
}

fn source_parts(source: &ExtractionSource) -> Vec<Value> {
    match source {
        ExtractionSource::Text(text) => {
            vec![json!({ "type": "text", "text": format!("Document text:\n{text}") })]
        }
        ExtractionSource::Images(images) => images.iter().map(image_part).collect(),
    }
}

fn image_part(image: &SourceImage) -> Value {
    json!({
        "type": "image_url",
        "image_url": {
            "url": format!(
                "data:{};base64,{}",
                image.media_type.mime_type(),
                BASE64_STANDARD.encode(&image.bytes)
            ),
        },
    })
}

fn response_schema() -> Value {
    let nullable_string = json!({ "type": ["string", "null"] });
    json!({
        "type": "object",
        "properties": {
            "title": nullable_string,
            "content": nullable_string,
            "tags": { "type": "array", "items": { "type": "string" } },
            "issued_date": nullable_string,
            "expire_date": nullable_string,
        },
        "required": ["title", "content", "tags", "issued_date", "expire_date"],
    })
}

fn map_client_error(error: HttpClientError) -> DocumentExtractionError {
    match error {
        HttpClientError::Timeout => DocumentExtractionError::Timeout,
        HttpClientError::Transport(detail) => DocumentExtractionError::Provider(detail),
    }
}

/// Reads `result.choices[0].message.content` and parses it as the fields JSON.
/// Error details hold statuses, Cloudflare error codes, and parse errors only.
/// They never hold the Cloudflare error message or the model text: both can
/// repeat the document content.
fn parse_response(response: &HttpResponse) -> Result<RawDocumentFields, DocumentExtractionError> {
    let envelope: Option<Value> = serde_json::from_slice(&response.body).ok();
    if !(200..300).contains(&response.status) {
        return Err(map_error_status(response.status, envelope.as_ref()));
    }
    let envelope = envelope.ok_or_else(|| {
        DocumentExtractionError::InvalidResponse("response is not JSON".to_string())
    })?;
    let fields_json = envelope
        .pointer("/result/choices/0/message/content")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            DocumentExtractionError::InvalidResponse("response has no message content".to_string())
        })?;
    serde_json::from_str::<RawDocumentFields>(fields_json).map_err(|err| {
        DocumentExtractionError::InvalidResponse(format!("content is not fields JSON: {err}"))
    })
}

fn map_error_status(status: u16, envelope: Option<&Value>) -> DocumentExtractionError {
    let error_code = envelope
        .and_then(|body| body.pointer("/errors/0/code"))
        .and_then(Value::as_i64);
    if status == HTTP_TOO_MANY_REQUESTS || error_code == Some(DAILY_NEURONS_USED_UP_CODE) {
        return DocumentExtractionError::QuotaExceeded;
    }
    match error_code {
        Some(code) => DocumentExtractionError::Provider(format!("status {status}, code {code}")),
        None => DocumentExtractionError::Provider(format!("status {status}")),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use crate::domain::document::file_bytes::FileBytes;
    use crate::domain::document::media_type::ExtractionMediaType;

    use super::*;

    /// `HttpClient` that records each request and returns one configured result.
    struct MockHttpClient {
        result: Mutex<Option<Result<HttpResponse, HttpClientError>>>,
        requests: Mutex<Vec<JsonPostRequest>>,
    }

    impl MockHttpClient {
        fn returning(result: Result<HttpResponse, HttpClientError>) -> Arc<Self> {
            Arc::new(Self {
                result: Mutex::new(Some(result)),
                requests: Mutex::new(Vec::new()),
            })
        }

        fn ok(status: u16, body: &str) -> Arc<Self> {
            Self::returning(Ok(HttpResponse {
                status,
                body: body.as_bytes().to_vec(),
            }))
        }

        fn only_request(&self) -> JsonPostRequest {
            let mut requests = self.requests.lock().expect("requests lock");
            assert_eq!(requests.len(), 1, "expected exactly one request");
            requests.remove(0)
        }
    }

    #[async_trait]
    impl HttpClient for MockHttpClient {
        async fn post_json(
            &self,
            request: JsonPostRequest,
        ) -> Result<HttpResponse, HttpClientError> {
            self.requests.lock().expect("requests lock").push(request);
            self.result
                .lock()
                .expect("result lock")
                .take()
                .expect("one configured result")
        }
    }

    fn config() -> CloudflareConfig {
        CloudflareConfig {
            account_id: "test-account".to_string(),
            api_token: "secret-token".to_string(),
            model: "@cf/test/model".to_string(),
            base_url: "http://cloudflare.test".to_string(),
        }
    }

    fn content_body(fields_text: &str) -> String {
        json!({
            "result": { "choices": [{ "message": { "role": "assistant", "content": fields_text } }] },
            "success": true,
            "errors": [],
        })
        .to_string()
    }

    fn error_body(code: i64) -> String {
        json!({
            "result": null,
            "success": false,
            "errors": [{ "code": code, "message": "echo of the document text" }],
        })
        .to_string()
    }

    fn valid_fields_body() -> String {
        content_body(
            &json!({
                "title": "Car insurance",
                "content": "Policy summary",
                "tags": ["insurance"],
                "issued_date": "2026-01-15",
                "expire_date": null,
            })
            .to_string(),
        )
    }

    async fn extract_with(
        http_client: Arc<MockHttpClient>,
        source: ExtractionSource,
    ) -> Result<RawDocumentFields, DocumentExtractionError> {
        CloudflareDocumentExtractorAdapter::new(config(), http_client)
            .extract(source)
            .await
    }

    fn jpeg_image(bytes: FileBytes) -> SourceImage {
        SourceImage {
            bytes,
            media_type: ExtractionMediaType::Jpeg,
        }
    }

    fn jpeg_source() -> ExtractionSource {
        ExtractionSource::Images(vec![jpeg_image(vec![0xFF, 0xD8, 0xFF, 0xE0])])
    }

    #[tokio::test]
    async fn given_image_source_when_extract_then_request_has_url_token_options_and_image() {
        let http_client = MockHttpClient::ok(200, &valid_fields_body());

        extract_with(http_client.clone(), jpeg_source())
            .await
            .expect("fields");

        let request = http_client.only_request();
        assert_eq!(
            request.url,
            "http://cloudflare.test/accounts/test-account/ai/run/@cf/test/model"
        );
        assert!(request.headers.contains(&(
            "Authorization".to_string(),
            "Bearer secret-token".to_string()
        )));
        assert_eq!(request.timeout, Duration::from_secs(30));
        let body = &request.body;
        assert_eq!(body["temperature"], json!(0));
        assert_eq!(
            body["chat_template_kwargs"]["enable_thinking"],
            json!(false)
        );
        assert_eq!(body["response_format"]["type"], "json_schema");
        let properties = body["response_format"]["json_schema"]["schema"]["properties"]
            .as_object()
            .expect("schema properties");
        let mut names: Vec<&str> = properties.keys().map(String::as_str).collect();
        names.sort_unstable();
        assert_eq!(
            names,
            vec!["content", "expire_date", "issued_date", "tags", "title"]
        );
        let content = body["messages"][0]["content"]
            .as_array()
            .expect("content parts");
        assert_eq!(content.len(), 2);
        assert_eq!(content[0]["type"], "text");
        assert_eq!(content[1]["type"], "image_url");
        assert_eq!(
            content[1]["image_url"]["url"],
            "data:image/jpeg;base64,/9j/4A=="
        );
    }

    #[tokio::test]
    async fn given_two_page_images_when_extract_then_one_request_with_two_image_parts() {
        let http_client = MockHttpClient::ok(200, &valid_fields_body());
        let source = ExtractionSource::Images(vec![
            jpeg_image(vec![0xFF, 0xD8, 0xFF, 0x01]),
            jpeg_image(vec![0xFF, 0xD8, 0xFF, 0x02]),
        ]);

        extract_with(http_client.clone(), source)
            .await
            .expect("fields");

        let body = http_client.only_request().body;
        let content = body["messages"][0]["content"]
            .as_array()
            .expect("content parts");
        let image_parts = content
            .iter()
            .filter(|part| part["type"] == "image_url")
            .count();
        assert_eq!(image_parts, 2);
    }

    #[tokio::test]
    async fn given_text_source_when_extract_then_request_has_text_parts_only() {
        let http_client = MockHttpClient::ok(200, &valid_fields_body());

        extract_with(
            http_client.clone(),
            ExtractionSource::Text("Policy number 42".to_string()),
        )
        .await
        .expect("fields");

        let body = http_client.only_request().body;
        let content = body["messages"][0]["content"]
            .as_array()
            .expect("content parts");
        assert!(content.iter().all(|part| part["type"] == "text"));
        assert_eq!(content[1]["text"], "Document text:\nPolicy number 42");
    }

    #[tokio::test]
    async fn given_200_with_fields_when_extract_then_returns_raw_fields() {
        let fields = extract_with(MockHttpClient::ok(200, &valid_fields_body()), jpeg_source())
            .await
            .expect("fields");

        assert_eq!(
            fields,
            RawDocumentFields {
                title: Some("Car insurance".to_string()),
                content: Some("Policy summary".to_string()),
                tags: vec!["insurance".to_string()],
                issued_date: Some("2026-01-15".to_string()),
                expire_date: None,
            }
        );
    }

    #[tokio::test]
    async fn given_429_when_extract_then_quota_exceeded() {
        let result = extract_with(MockHttpClient::ok(429, "{}"), jpeg_source()).await;

        assert_eq!(result, Err(DocumentExtractionError::QuotaExceeded));
    }

    #[tokio::test]
    async fn given_daily_neurons_used_up_code_when_extract_then_quota_exceeded() {
        let result = extract_with(MockHttpClient::ok(400, &error_body(4006)), jpeg_source()).await;

        assert_eq!(result, Err(DocumentExtractionError::QuotaExceeded));
    }

    #[tokio::test]
    async fn given_400_with_error_code_when_extract_then_provider_error_without_message() {
        let result = extract_with(MockHttpClient::ok(400, &error_body(8006)), jpeg_source()).await;

        assert_eq!(
            result,
            Err(DocumentExtractionError::Provider(
                "status 400, code 8006".to_string()
            ))
        );
    }

    #[tokio::test]
    async fn given_5xx_without_json_when_extract_then_provider_error() {
        let result = extract_with(MockHttpClient::ok(503, "busy"), jpeg_source()).await;

        assert_eq!(
            result,
            Err(DocumentExtractionError::Provider("status 503".to_string()))
        );
    }

    #[tokio::test]
    async fn given_timeout_when_extract_then_timeout() {
        let result = extract_with(
            MockHttpClient::returning(Err(HttpClientError::Timeout)),
            jpeg_source(),
        )
        .await;

        assert_eq!(result, Err(DocumentExtractionError::Timeout));
    }

    #[tokio::test]
    async fn given_transport_error_when_extract_then_provider_error() {
        let result = extract_with(
            MockHttpClient::returning(Err(HttpClientError::Transport("refused".to_string()))),
            jpeg_source(),
        )
        .await;

        assert!(matches!(result, Err(DocumentExtractionError::Provider(_))));
    }

    #[tokio::test]
    async fn given_content_not_json_when_extract_then_invalid_response() {
        let result = extract_with(
            MockHttpClient::ok(200, &content_body("not json")),
            jpeg_source(),
        )
        .await;

        assert!(matches!(
            result,
            Err(DocumentExtractionError::InvalidResponse(_))
        ));
    }

    #[tokio::test]
    async fn given_no_choices_when_extract_then_invalid_response() {
        let result = extract_with(
            MockHttpClient::ok(200, "{\"result\":{\"choices\":[]},\"success\":true}"),
            jpeg_source(),
        )
        .await;

        assert!(matches!(
            result,
            Err(DocumentExtractionError::InvalidResponse(_))
        ));
    }

    #[test]
    fn given_missing_or_blank_account_or_token_when_from_values_then_none() {
        let some = |value: &str| Some(value.to_string());

        assert!(CloudflareConfig::from_values(None, some("token"), None, None).is_none());
        assert!(CloudflareConfig::from_values(some("account"), None, None, None).is_none());
        assert!(CloudflareConfig::from_values(some(" "), some("token"), None, None).is_none());
        assert!(CloudflareConfig::from_values(some("account"), some("  "), None, None).is_none());
    }

    #[test]
    fn given_account_and_token_only_when_from_values_then_defaults() {
        let config = CloudflareConfig::from_values(
            Some("account".to_string()),
            Some("token".to_string()),
            None,
            None,
        )
        .expect("config");

        assert_eq!(config.model, "@cf/google/gemma-4-26b-a4b-it");
        assert_eq!(config.base_url, "https://api.cloudflare.com/client/v4");
    }

    #[test]
    fn given_overrides_when_from_values_then_used_and_trailing_slash_trimmed() {
        let config = CloudflareConfig::from_values(
            Some("account".to_string()),
            Some("token".to_string()),
            Some("@cf/other/model".to_string()),
            Some("http://localhost:9000/".to_string()),
        )
        .expect("config");

        assert_eq!(config.model, "@cf/other/model");
        assert_eq!(config.base_url, "http://localhost:9000");
    }
}
