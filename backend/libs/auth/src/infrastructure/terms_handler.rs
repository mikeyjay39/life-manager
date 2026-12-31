use axum::{
    extract::State,
    http::{HeaderName, header},
};
use backend_utils::app_result::ApiResult;
use backend_utils::{AppError, AppResponse};

use crate::AuthState;
use crate::infrastructure::terms_api_types::TermsResponseDto;

/// A cached copy could show old Terms, and then signup rejects the old version.
const NEVER_CACHE: [(HeaderName, &str); 1] = [(header::CACHE_CONTROL, "no-store")];

/// Serves the current Terms of the tenant. It needs no token, because a user reads
/// the Terms before signup.
pub async fn get_terms(
    State(auth_state): State<AuthState>,
) -> ([(HeaderName, &'static str); 1], ApiResult<TermsResponseDto>) {
    let response = match auth_state.use_cases.terms.as_deref() {
        Some(terms) => AppResponse::ok(TermsResponseDto::from(terms)),
        None => Err(AppError::NotFound),
    };
    (NEVER_CACHE, response)
}

#[cfg(test)]
mod tests {
    use std::sync::Once;

    use axum::{
        body::to_bytes,
        http::StatusCode,
        response::{IntoResponse, Response},
    };
    use serde_json::{Value, json};

    use super::*;
    use crate::{
        AuthStateBuilder,
        domain::{tenant::Tenant, terms_document::tests::given_terms_document},
        infrastructure::db::test_pool,
    };

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
            std::env::set_var("ADMIN_USERNAME", "admin");
            std::env::set_var("ADMIN_PASSWORD", "password");
        });
    }

    async fn when_getting_terms(builder: AuthStateBuilder) -> Response {
        let auth_state = builder
            .build(Tenant::new("lifemancloud"), test_pool())
            .await
            .unwrap_or_else(|err| panic!("build auth state: {err}"));
        get_terms(State(auth_state)).await.into_response()
    }

    async fn body_of(response: Response) -> Value {
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap_or_else(|err| panic!("read body: {err}"));
        serde_json::from_slice(&bytes).unwrap_or_else(|err| panic!("json: {err}"))
    }

    #[tokio::test]
    async fn given_terms_when_getting_then_200_with_document_and_no_store() {
        init_test_env();
        // Given
        let builder = AuthStateBuilder::new().with_terms(given_terms_document("2026-12-01"));

        // When
        let response = when_getting_terms(builder).await;

        // Then
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(
            body_of(response).await,
            json!({
                "version": "2026-12-01",
                "title": "Terms of Service",
                "last_updated": "2026-12-01",
                "draft": false,
                "sections": [
                    { "heading": "Acceptance", "body": "You must accept these terms." }
                ],
            })
        );
    }

    #[tokio::test]
    async fn given_no_terms_when_getting_then_404_not_found() {
        init_test_env();
        // Given
        let builder = AuthStateBuilder::new();

        // When
        let response = when_getting_terms(builder).await;

        // Then
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(body_of(response).await["error"], "not_found");
    }
}
