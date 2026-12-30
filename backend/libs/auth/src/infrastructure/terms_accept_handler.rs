use axum::{Json, extract::State, http::HeaderMap};
use backend_utils::app_result::ApiResult;
use backend_utils::{AppError, AppResponse};

use crate::AuthState;
use crate::domain::{
    jwt::{Jwt, JwtVerifyError},
    terms_acceptance_service::TermsAcceptanceError,
};
use crate::infrastructure::{
    accepted_terms_error::AcceptedTermsError, auth_user::bearer_token,
    login_api_types::LoginResponseDto, terms_api_types::AcceptTermsRequestDto,
};

/// Records acceptance of the current Terms and issues the same JWT as login.
/// The Terms token from the login 403 proves the identity, so the client sends no password.
/// The token works one time: the accept, or a password change, makes it stale.
///
/// ```text
/// Client             accept_terms        UnverifiedToken        TermsAcceptanceService     Jwt
///   | POST /terms/accept  |                      |                       |                  |
///   | Bearer terms_token  |                      |                       |                  |
///   | { version }         |                      |                       |                  |
///   |-------------------->|                      |                       |                  |
///   | 404 (tenant         |                      |                       |                  |
///   |  without Terms)     |                      |                       |                  |
///   |<--------------------|                      |                       |                  |
///   |                     | verify (aud, exp)    |                       |                  |
///   |                     |--------------------->|                       |                  |
///   | 401 (bad token or   |<-- Err / claims -----|                       |                  |
///   |  tenant != mount)   |                      |                       |                  |
///   |<--------------------|                      |                       |                  |
///   |                     | accept(claims, version)                      |                  |
///   |                     |--------------------------------------------->| active user?     |
///   |                     |                      |                       | fingerprint ok?  |
///   | 401                 |<-- NotAuthorized ----------------------------| current version? |
///   | 400 terms_outdated  |<-- Outdated (no write) ----------------------| record           |
///   |<--------------------|<-- Ok ---------------------------------------|                  |
///   |                     |----------------------------------------------------------- issue ->|
///   | 200 { token }       |<---------------------------------------------------------- Jwt ----|
///   |<--------------------|                      |                       |                  |
/// ```
pub async fn accept_terms(
    State(auth_state): State<AuthState>,
    headers: HeaderMap,
    Json(req): Json<AcceptTermsRequestDto>,
) -> ApiResult<LoginResponseDto, AcceptedTermsError> {
    let Some(terms_service) = auth_state.use_cases.terms_acceptance_service.clone() else {
        return Err(AppError::NotFound.into());
    };

    let token = bearer_token(&headers).ok_or(AppError::Unauthorized)?;
    let claims = token.verify_terms_acceptance().map_err(|err| match err {
        JwtVerifyError::Invalid => AppError::Unauthorized,
        JwtVerifyError::SecretUnavailable => {
            AppError::internal_err_from_msg("JWT secret is not available")
        }
    })?;
    if claims.tenant != auth_state.use_cases.tenant {
        tracing::warn!(
            "Terms token tenant {} did not match tenant {} for user_id {}",
            claims.tenant,
            auth_state.use_cases.tenant,
            claims.sub
        );
        return Err(AppError::Unauthorized.into());
    }
    tracing::info!("Terms accept attempt for user_id: {}", claims.sub);

    terms_service
        .accept(&claims, &req.version)
        .await
        .map_err(|err| match err {
            TermsAcceptanceError::NotAuthorized => AppError::Unauthorized.into(),
            TermsAcceptanceError::Outdated(message) => AcceptedTermsError::Outdated(message),
            TermsAcceptanceError::Database => {
                AppError::internal_err_from_msg("Could not record terms acceptance").into()
            }
        })?;

    let token = Jwt::issue(claims.sub, claims.tenant)?;
    Ok(AppResponse::ok(LoginResponseDto {
        token: token.into_string(),
    })?)
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Once};

    use axum::http::{HeaderValue, header};
    use deadpool_diesel::sqlite::Pool;
    use uuid::Uuid;

    use super::*;
    use crate::domain::jwt::{TermsAcceptanceToken, UnverifiedToken};
    use crate::domain::tenant::Tenant;
    use crate::{
        AuthStateBuilder,
        domain::{
            principal::{PrincipalRepository, TestPrincipal},
            terms_document::tests::given_terms_document,
            terms_policy::TERMS_OUTDATED_MESSAGE,
        },
        infrastructure::{
            db::{fresh_test_pool, run_migrations},
            principal_orm_collection::PrincipalOrmCollection,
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
            .with_terms(given_terms_document(CURRENT_TERMS_VERSION))
            .build(Tenant::new("lifemancloud"), pool)
            .await
            .expect("build auth state")
    }

    /// The token that login gives to this stored user.
    async fn login_terms_token(pool: &Arc<Pool>, user_id: Uuid) -> String {
        let principal = PrincipalOrmCollection::new(pool.clone())
            .get_principal_by_id(user_id)
            .await
            .expect("read user")
            .expect("active user");
        TermsAcceptanceToken::issue(principal.as_ref())
            .expect("issue terms token")
            .into_string()
    }

    /// A correctly signed token for a user that is not in the database as written here.
    fn terms_token_of(principal: &TestPrincipal) -> String {
        TermsAcceptanceToken::issue(principal)
            .expect("issue terms token")
            .into_string()
    }

    fn bearer(token: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_str(&format!("Bearer {token}")).expect("header value"),
        );
        headers
    }

    fn accept_request(version: &str) -> Json<AcceptTermsRequestDto> {
        Json(AcceptTermsRequestDto {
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
    async fn given_valid_terms_token_and_current_version_when_accepting_then_records_terms_and_returns_token()
     {
        init_test_env();
        // Given
        let (pool, user_id) = given_pool_with_user("lifemancloud", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;
        let headers = bearer(&login_terms_token(&pool, user_id).await);

        // When
        let response = accept_terms(
            State(auth_state),
            headers,
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await
        .expect("accept should succeed");

        // Then
        let claims = UnverifiedToken::new(response.data.token.clone())
            .verify_session()
            .expect("Token should verify");
        assert_eq!(claims.sub, user_id);
        assert_eq!(claims.tenant, Tenant::new("lifemancloud"));
        let (version, accepted_at) = get_terms_acceptance(&pool, EMAIL)
            .await
            .expect("read terms");
        assert_eq!(version.as_deref(), Some(CURRENT_TERMS_VERSION));
        assert!(accepted_at.is_some());
    }

    #[tokio::test]
    async fn given_no_authorization_header_when_accepting_then_unauthorized_and_terms_unchanged() {
        init_test_env();
        // Given
        let (pool, _) = given_pool_with_user("lifemancloud", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;

        // When
        let result = accept_terms(
            State(auth_state),
            HeaderMap::new(),
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::App(AppError::Unauthorized))
        ));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_session_jwt_when_accepting_then_unauthorized_and_terms_unchanged() {
        init_test_env();
        // Given
        let (pool, user_id) = given_pool_with_user("lifemancloud", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;
        let session_token = Jwt::issue(user_id, Tenant::new("lifemancloud"))
            .expect("issue jwt")
            .into_string();

        // When
        let result = accept_terms(
            State(auth_state),
            bearer(&session_token),
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::App(AppError::Unauthorized))
        ));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_terms_token_of_other_tenant_when_accepting_then_unauthorized_and_terms_unchanged()
     {
        init_test_env();
        // Given
        let (pool, user_id) = given_pool_with_user("lifemancloud", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;
        let headers = bearer(&terms_token_of(&TestPrincipal {
            user_id,
            ..TestPrincipal::new("other-tenant")
        }));

        // When
        let result = accept_terms(
            State(auth_state),
            headers,
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::App(AppError::Unauthorized))
        ));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_inactive_user_when_accepting_then_unauthorized_and_terms_unchanged() {
        init_test_env();
        // Given
        let (pool, user_id) = given_pool_with_user("lifemancloud", false).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;
        let headers = bearer(&terms_token_of(&TestPrincipal {
            user_id,
            ..TestPrincipal::new("lifemancloud")
        }));

        // When
        let result = accept_terms(
            State(auth_state),
            headers,
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::App(AppError::Unauthorized))
        ));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_unknown_user_id_when_accepting_then_unauthorized() {
        init_test_env();
        // Given
        let (pool, _) = given_pool_with_user("lifemancloud", true).await;
        let auth_state = given_terms_auth_state(pool).await;
        let headers = bearer(&terms_token_of(&TestPrincipal::new("lifemancloud")));

        // When
        let result = accept_terms(
            State(auth_state),
            headers,
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::App(AppError::Unauthorized))
        ));
    }

    #[tokio::test]
    async fn given_password_changed_after_login_when_accepting_then_unauthorized_and_terms_unchanged()
     {
        init_test_env();
        // Given
        let (pool, user_id) = given_pool_with_user("lifemancloud", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;
        let headers = bearer(&login_terms_token(&pool, user_id).await);
        PrincipalOrmCollection::new(pool.clone())
            .update_password(user_id, "new-password-hash")
            .await
            .expect("change password");

        // When
        let result = accept_terms(
            State(auth_state),
            headers,
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::App(AppError::Unauthorized))
        ));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_old_version_when_accepting_then_terms_outdated_and_terms_unchanged() {
        init_test_env();
        // Given
        let (pool, user_id) = given_pool_with_user("lifemancloud", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;
        let headers = bearer(&login_terms_token(&pool, user_id).await);

        // When
        let result = accept_terms(State(auth_state), headers, accept_request("2026-01-01")).await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::Outdated(message)) if message == TERMS_OUTDATED_MESSAGE
        ));
        assert_eq!(stored_terms(&pool).await, None);
    }

    #[tokio::test]
    async fn given_same_terms_token_twice_when_accepting_then_second_is_unauthorized() {
        init_test_env();
        // Given
        let (pool, user_id) = given_pool_with_user("lifemancloud", true).await;
        let auth_state = given_terms_auth_state(pool.clone()).await;
        let terms_token = login_terms_token(&pool, user_id).await;
        accept_terms(
            State(auth_state.clone()),
            bearer(&terms_token),
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await
        .expect("first accept should succeed");

        // When
        let result = accept_terms(
            State(auth_state),
            bearer(&terms_token),
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::App(AppError::Unauthorized))
        ));
        assert_eq!(
            stored_terms(&pool).await.as_deref(),
            Some(CURRENT_TERMS_VERSION)
        );
    }

    #[tokio::test]
    async fn given_tenant_without_terms_when_accepting_then_not_found() {
        init_test_env();
        // Given
        let (pool, user_id) = given_pool_with_user("lifemancloud", true).await;
        let auth_state = AuthStateBuilder::new()
            .build(Tenant::new("lifemancloud"), pool.clone())
            .await
            .expect("build auth state");
        let headers = bearer(&login_terms_token(&pool, user_id).await);

        // When
        let result = accept_terms(
            State(auth_state),
            headers,
            accept_request(CURRENT_TERMS_VERSION),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::App(AppError::NotFound))
        ));
        assert_eq!(stored_terms(&pool).await, None);
    }
}
