use axum::{Json, extract::State};
use backend_utils::AppResponse;
use backend_utils::app_result::ApiResult;

use crate::AuthState;
use crate::domain::login_request::{LoginRequest, LoginResponse};
use crate::infrastructure::{
    credential_check::authenticate_for_mount, jwt_issuer::issue_jwt, login_error::LoginError,
};

/// Authenticates credentials and issues a JWT for the tenant mount.
/// The password check comes before the Terms check, so a wrong password never shows Terms state.
///
/// ```text
/// Client            login          authenticate_for_mount      TermsPolicy        issue_jwt
///   | POST /login     |                     |                       |                 |
///   |---------------->| username, password  |                       |                 |
///   |                 |-------------------->| LoginService          |                 |
///   |                 |                     | (active user) +       |                 |
///   |                 |                     | tenant == mount?      |                 |
///   | 401             |<-- Unauthorized ----|                       |                 |
///   |<----------------|                     |                       |                 |
///   |                 |<-- LoginResult -----|                       |                 |
///   |                 | [tenant has Terms] is_accepted(terms_version)?                 |
///   |                 |------------------------------------------->|                 |
///   | 403 terms_acceptance_required         |                       |                 |
///   | (current_terms_version, no token)     |<-- no ----------------|                 |
///   |<----------------|                     |                       |                 |
///   |                 | [accepted, or tenant without Terms]         |                 |
///   |                 |------------------------------------------------------------->|
///   | 200 { token }   |<--------------------------------------------------- JWT -----|
///   |<----------------|                     |                       |                 |
/// ```
pub async fn login(
    State(auth_state): State<AuthState>,
    Json(req): Json<LoginRequest>,
) -> ApiResult<LoginResponse, LoginError> {
    tracing::info!("Login attempt for user: {}", req.username);

    let login_result = authenticate_for_mount(&auth_state, &req.username, &req.password).await?;

    if let Some(terms_service) = &auth_state.use_cases.terms_acceptance_service {
        let policy = terms_service.policy();
        if !policy.is_accepted(login_result.terms_version.as_deref()) {
            return Err(LoginError::TermsAcceptanceRequired {
                current_terms_version: policy.current_version().to_string(),
            });
        }
    }

    let token = issue_jwt(login_result.user_id, login_result.tenant)?;
    Ok(AppResponse::ok(LoginResponse { token })?)
}

#[cfg(test)]
mod tests {
    use std::sync::Once;

    use std::sync::Arc;

    use axum::{
        Json,
        extract::FromRequestParts,
        http::{Request, header},
    };
    use backend_utils::AppError;
    use deadpool_diesel::sqlite::Pool;
    use jsonwebtoken::{DecodingKey, Validation, decode};

    use super::*;
    use crate::{
        AuthStateBuilder,
        domain::{jwt_secret::jwt_secret, login_request::Claims, terms_policy::TermsPolicy},
        infrastructure::{
            auth_user::AuthUser,
            auth_user_seeder::admin_user_uuid,
            db::{fresh_test_pool, run_migrations, test_pool},
            test_support::{insert_auth_user, set_terms_acceptance},
        },
    };

    const CURRENT_TERMS_VERSION: &str = "2026-12-01";

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
            std::env::set_var("ADMIN_USERNAME", "admin");
            std::env::set_var("ADMIN_PASSWORD", "password");
        });
    }

    async fn given_auth_state(tenant: &str) -> AuthState {
        AuthStateBuilder::new()
            .build(tenant.to_string(), test_pool())
            .await
            .expect("build auth state")
    }

    #[tokio::test]
    async fn given_valid_login_when_issuing_token_then_tenant_matches_auth_state() {
        init_test_env();
        // Given
        let auth_state = given_auth_state("life-manager").await;
        let req = LoginRequest {
            username: "admin".into(),
            password: "password".into(),
        };

        // When
        let response = login(State(auth_state.clone()), Json(req))
            .await
            .expect("Login should succeed");

        let claims = decode::<Claims>(
            &response.data.token,
            &DecodingKey::from_secret(jwt_secret().expect("JWT secret")),
            &Validation::default(),
        )
        .expect("Token should decode")
        .claims;

        // Then
        assert_eq!(claims.tenant, auth_state.use_cases.tenant);
        assert_eq!(claims.sub, admin_user_uuid());
    }

    #[tokio::test]
    async fn given_invalid_password_when_issuing_token_then_returns_unauthorized() {
        init_test_env();
        // Given
        let auth_state = given_auth_state("life-manager").await;
        let req = LoginRequest {
            username: "admin".into(),
            password: "wrong-password".into(),
        };

        // When
        let result = login(State(auth_state), Json(req)).await;

        // Then
        assert!(matches!(
            result,
            Err(LoginError::App(AppError::Unauthorized))
        ));
    }

    #[tokio::test]
    async fn given_principal_with_wrong_tenant_when_logging_in_then_returns_unauthorized() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        insert_auth_user(&pool, "other-user", "password", "other-tenant", true)
            .await
            .expect("insert user");
        let auth_state = AuthStateBuilder::new()
            .build("life-manager".to_string(), pool)
            .await
            .expect("build auth state");
        let req = LoginRequest {
            username: "other-user".into(),
            password: "password".into(),
        };

        // When
        let result = login(State(auth_state), Json(req)).await;

        // Then
        assert!(matches!(
            result,
            Err(LoginError::App(AppError::Unauthorized))
        ));
    }

    async fn given_pool_with_user(username: &str, password: &str) -> Arc<Pool> {
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        insert_auth_user(&pool, username, password, "life-manager", true)
            .await
            .expect("insert user");
        pool
    }

    async fn given_terms_auth_state(pool: Arc<Pool>, version: &str) -> AuthState {
        AuthStateBuilder::new()
            .with_terms_policy(TermsPolicy::new(version))
            .build("life-manager".to_string(), pool)
            .await
            .expect("build auth state")
    }

    fn login_request(username: &str, password: &str) -> Json<LoginRequest> {
        Json(LoginRequest {
            username: username.into(),
            password: password.into(),
        })
    }

    #[tokio::test]
    async fn given_user_without_terms_when_logging_in_then_terms_acceptance_required() {
        init_test_env();
        // Given
        let pool = given_pool_with_user("user@example.com", "password123").await;
        let auth_state = given_terms_auth_state(pool, CURRENT_TERMS_VERSION).await;

        // When
        let result = login(
            State(auth_state),
            login_request("user@example.com", "password123"),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(LoginError::TermsAcceptanceRequired { current_terms_version })
                if current_terms_version == CURRENT_TERMS_VERSION
        ));
    }

    #[tokio::test]
    async fn given_user_without_terms_and_wrong_password_when_logging_in_then_unauthorized() {
        init_test_env();
        // Given
        let pool = given_pool_with_user("user@example.com", "password123").await;
        let auth_state = given_terms_auth_state(pool, CURRENT_TERMS_VERSION).await;

        // When
        let result = login(
            State(auth_state),
            login_request("user@example.com", "wrong-password"),
        )
        .await;

        // Then
        assert!(matches!(
            result,
            Err(LoginError::App(AppError::Unauthorized))
        ));
    }

    #[tokio::test]
    async fn given_user_with_current_terms_when_logging_in_then_returns_token() {
        init_test_env();
        // Given
        let pool = given_pool_with_user("user@example.com", "password123").await;
        set_terms_acceptance(&pool, "user@example.com", CURRENT_TERMS_VERSION)
            .await
            .expect("set terms");
        let auth_state = given_terms_auth_state(pool, CURRENT_TERMS_VERSION).await;

        // When
        let response = login(
            State(auth_state),
            login_request("user@example.com", "password123"),
        )
        .await
        .expect("Login should succeed");

        // Then
        assert!(!response.data.token.is_empty());
    }

    #[tokio::test]
    async fn given_terms_version_change_when_logging_in_then_old_token_works_and_login_requires_terms()
     {
        init_test_env();
        // Given
        let pool = given_pool_with_user("user@example.com", "password123").await;
        set_terms_acceptance(&pool, "user@example.com", CURRENT_TERMS_VERSION)
            .await
            .expect("set terms");
        let old_state = given_terms_auth_state(pool.clone(), CURRENT_TERMS_VERSION).await;
        let old_token = login(
            State(old_state),
            login_request("user@example.com", "password123"),
        )
        .await
        .expect("Login should succeed")
        .data
        .token;
        let new_state = given_terms_auth_state(pool, "2027-03-01").await;

        // When
        let login_result = login(
            State(new_state.clone()),
            login_request("user@example.com", "password123"),
        )
        .await;
        let request = Request::builder()
            .header(header::AUTHORIZATION, format!("Bearer {old_token}"))
            .body(())
            .expect("build request");
        let (mut parts, _) = request.into_parts();
        let auth_user = AuthUser::from_request_parts(&mut parts, &new_state).await;

        // Then
        assert!(matches!(
            login_result,
            Err(LoginError::TermsAcceptanceRequired { current_terms_version })
                if current_terms_version == "2027-03-01"
        ));
        assert!(auth_user.is_ok());
    }

    #[tokio::test]
    async fn given_tenant_without_terms_and_user_without_terms_when_logging_in_then_returns_token()
    {
        init_test_env();
        // Given
        let pool = given_pool_with_user("user@example.com", "password123").await;
        let auth_state = AuthStateBuilder::new()
            .build("life-manager".to_string(), pool)
            .await
            .expect("build auth state");

        // When
        let response = login(
            State(auth_state),
            login_request("user@example.com", "password123"),
        )
        .await
        .expect("Login should succeed");

        // Then
        assert!(!response.data.token.is_empty());
    }
}
