use axum::{Json, extract::State};
use backend_utils::app_result::ApiResult;
use backend_utils::{AppError, AppResponse};

use crate::AuthState;
use crate::domain::{jwt::Jwt, terms_acceptance_service::TermsAcceptanceError};
use crate::infrastructure::{
    login_api_types::LoginResponseDto, terms_api_types::AcceptTermsRequestDto,
};

/// Records acceptance of the current Terms and issues the same JWT as login.
/// Credentials come only from the JSON body. The body is never logged.
///
/// ```text
/// Client          accept_terms       LoginService     TermsAcceptanceService     Jwt
///   | POST /terms/accept |                |                    |                |
///   |------------------->|                |                    |                |
///   | 404 (tenant        |                |                    |                |
///   |  without Terms)    |                |                    |                |
///   |<-------------------|                |                    |                |
///   |                    | AcceptTermsRequestDto -> AcceptTermsCommand            |
///   |                    |--------------->| active user +      |                |
///   |                    |                | password +         |                |
///   |                    |                | tenant == mount?   |                |
///   | 401 (same as login)|<-- Err --------|                    |                |
///   |<-------------------|                |                    |                |
///   |                    |<-- LoginResult-|                    |                |
///   |                    | accept(user_id, version)            |                |
///   |                    |------------------------------------>|                |
///   | 400 reload Terms   |<-- Outdated (no write) -------------|                |
///   |<-------------------|                |   record_terms_acceptance            |
///   |                    |<-- Ok ------------------------------|                |
///   |                    |------------------------------------------- issue ---->|
///   | 200 { token }      |<------------------------------------------- Jwt ------|
///   |<-------------------|                |                    |                |
/// ```
pub async fn accept_terms(
    State(auth_state): State<AuthState>,
    Json(req): Json<AcceptTermsRequestDto>,
) -> ApiResult<LoginResponseDto> {
    let Some(terms_service) = auth_state.use_cases.terms_acceptance_service.clone() else {
        return Err(AppError::NotFound);
    };
    tracing::info!("Terms accept attempt for user: {}", req.email);

    let command = req.into_domain();
    let login_result = auth_state
        .use_cases
        .login_service
        .login(&command.credentials)
        .await
        .map_err(|_| AppError::Unauthorized)?;

    terms_service
        .accept(login_result.user_id, &command.version)
        .await
        .map_err(|err| match err {
            TermsAcceptanceError::Outdated(message) => AppError::Validation(message),
            TermsAcceptanceError::Database => {
                AppError::internal_err_from_msg("Could not record terms acceptance")
            }
        })?;

    let token = Jwt::issue(login_result.user_id, login_result.tenant)?;
    AppResponse::ok(LoginResponseDto {
        token: token.into_string(),
    })
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Once};

    use deadpool_diesel::sqlite::Pool;
    use jsonwebtoken::{DecodingKey, Validation, decode};
    use uuid::Uuid;

    use super::*;
    use crate::{
        AuthStateBuilder,
        domain::{
            jwt::Claims, jwt_secret::jwt_secret, terms_policy::TERMS_OUTDATED_MESSAGE,
            terms_policy::TermsPolicy,
        },
        infrastructure::{
            db::{fresh_test_pool, run_migrations},
            test_support::{get_terms_acceptance, insert_auth_user},
        },
    };

    const CURRENT_TERMS_VERSION: &str = "2026-12-01";
    const EMAIL: &str = "user@example.com";
    const PASSWORD: &str = "password123";

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
            std::env::set_var("ADMIN_USERNAME", "admin");
            std::env::set_var("ADMIN_PASSWORD", "password");
        });
    }

    async fn given_pool_with_user(tenant: &str, active: bool) -> (Arc<Pool>, Uuid) {
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let user_id = insert_auth_user(&pool, EMAIL, PASSWORD, tenant, active)
            .await
            .expect("insert user");
        (pool, user_id)
    }

    async fn given_terms_auth_state(pool: Arc<Pool>) -> AuthState {
        AuthStateBuilder::new()
            .with_terms_policy(TermsPolicy::new(CURRENT_TERMS_VERSION))
            .build("life-manager".to_string(), pool)
            .await
            .expect("build auth state")
    }

    fn accept_request(email: &str, password: &str, version: &str) -> Json<AcceptTermsRequestDto> {
        Json(AcceptTermsRequestDto {
            email: email.to_string(),
            password: password.to_string(),
            version: version.to_string(),
        })
    }

    async fn stored_terms(pool: &Arc<Pool>) -> Option<String> {
        get_terms_acceptance(pool, EMAIL)
            .await
            .expect("read terms")
            .0
    }

    #[tokio::test]
    async fn given_valid_credentials_and_current_version_when_accepting_then_records_terms_and_returns_token()
     {
        init_test_env();
        // Given
        let (pool, user_id) = given_pool_with_user("life-manager", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;

        // When
        let response = accept_terms(
            State(auth_state),
            accept_request(EMAIL, PASSWORD, CURRENT_TERMS_VERSION),
        )
        .await
        .expect("accept should succeed");

        // Then
        let claims = decode::<Claims>(
            &response.data.token,
            &DecodingKey::from_secret(jwt_secret().expect("JWT secret")),
            &Validation::default(),
        )
        .expect("Token should decode")
        .claims;
        assert_eq!(claims.sub, user_id);
        assert_eq!(claims.tenant, "life-manager");
        let (version, accepted_at) = get_terms_acceptance(&pool, EMAIL)
            .await
            .expect("read terms");
        assert_eq!(version.as_deref(), Some(CURRENT_TERMS_VERSION));
        assert!(accepted_at.is_some());
    }

    #[tokio::test]
    async fn given_wrong_password_when_accepting_then_unauthorized_and_terms_unchanged() {
        init_test_env();
        // Given
        let (pool, _) = given_pool_with_user("life-manager", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;

        // When
        let result = accept_terms(
            State(auth_state),
            accept_request(EMAIL, "wrong-password", CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(result, Err(AppError::Unauthorized)));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_unknown_email_when_accepting_then_unauthorized() {
        init_test_env();
        // Given
        let (pool, _) = given_pool_with_user("life-manager", true).await;
        let auth_state = given_terms_auth_state(pool).await;

        // When
        let result = accept_terms(
            State(auth_state),
            accept_request("nobody@example.com", PASSWORD, CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(result, Err(AppError::Unauthorized)));
    }

    #[tokio::test]
    async fn given_inactive_user_when_accepting_then_unauthorized_and_terms_unchanged() {
        init_test_env();
        // Given
        let (pool, _) = given_pool_with_user("life-manager", false).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;

        // When
        let result = accept_terms(
            State(auth_state),
            accept_request(EMAIL, PASSWORD, CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(result, Err(AppError::Unauthorized)));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_user_of_other_tenant_when_accepting_then_unauthorized_and_terms_unchanged() {
        init_test_env();
        // Given
        let (pool, _) = given_pool_with_user("other-tenant", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;

        // When
        let result = accept_terms(
            State(auth_state),
            accept_request(EMAIL, PASSWORD, CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(result, Err(AppError::Unauthorized)));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_old_version_when_accepting_then_validation_error_and_terms_unchanged() {
        init_test_env();
        // Given
        let (pool, _) = given_pool_with_user("life-manager", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;

        // When
        let result = accept_terms(
            State(auth_state),
            accept_request(EMAIL, PASSWORD, "2026-01-01"),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(AppError::Validation(message)) if message == TERMS_OUTDATED_MESSAGE
        ));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_accepted_terms_when_accepting_again_then_returns_token() {
        init_test_env();
        // Given
        let (pool, _) = given_pool_with_user("life-manager", true).await;
        let auth_state = given_terms_auth_state(pool).await;
        accept_terms(
            State(auth_state.clone()),
            accept_request(EMAIL, PASSWORD, CURRENT_TERMS_VERSION),
        )
        .await
        .expect("first accept should succeed");

        // When
        let result = accept_terms(
            State(auth_state),
            accept_request(EMAIL, PASSWORD, CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(result.is_ok_and(|response| !response.data.token.is_empty()));
    }

    #[tokio::test]
    async fn given_tenant_without_terms_when_accepting_then_not_found() {
        init_test_env();
        // Given
        let (pool, _) = given_pool_with_user("life-manager", true).await;
        let auth_state = AuthStateBuilder::new()
            .build("life-manager".to_string(), pool.clone())
            .await
            .expect("build auth state");

        // When
        let result = accept_terms(
            State(auth_state),
            accept_request(EMAIL, PASSWORD, CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(result, Err(AppError::NotFound)));
        assert_eq!(stored_terms(&pool).await, None);
    }
}
