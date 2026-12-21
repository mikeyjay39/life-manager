use axum::{
    extract::{FromRef, FromRequestParts},
    http::{HeaderMap, StatusCode, request::Parts},
};
use uuid::Uuid;

use crate::domain::tenant::Tenant;
use crate::{
    AuthState,
    domain::jwt::{JwtVerifyError, UnverifiedToken},
};

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub user_id: Uuid,
    pub tenant: Tenant,
}

impl<S> FromRequestParts<S> for AuthUser
where
    S: Send + Sync,
    AuthState: FromRef<S>,
{
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let auth_state = AuthState::from_ref(state);
        let token = bearer_token(&parts.headers).ok_or(StatusCode::UNAUTHORIZED)?;

        let claims = token.verify_session().map_err(|err| match err {
            JwtVerifyError::Invalid => StatusCode::UNAUTHORIZED,
            JwtVerifyError::SecretUnavailable => StatusCode::INTERNAL_SERVER_ERROR,
        })?;

        if claims.tenant == auth_state.use_cases.tenant {
            return Ok(AuthUser {
                user_id: claims.sub,
                tenant: claims.tenant,
            });
        }

        tracing::warn!(
            "Tenant claim {} did not match for tenant {} for user_id {}",
            claims.tenant,
            auth_state.use_cases.tenant,
            claims.sub
        );
        Err(StatusCode::UNAUTHORIZED)
    }
}

/// The token of an `Authorization: Bearer <token>` header.
pub(crate) fn bearer_token(headers: &HeaderMap) -> Option<UnverifiedToken> {
    headers
        .get(axum::http::header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .map(|token| UnverifiedToken::new(token.to_string()))
}

#[cfg(test)]
mod tests {
    use std::sync::Once;

    use axum::http::{Request, header};
    use jsonwebtoken::{EncodingKey, Header, encode};
    use time::{Duration, OffsetDateTime};

    use super::*;
    use crate::{
        AuthStateBuilder,
        domain::{
            jwt::{Claims, TermsAcceptanceToken},
            jwt_secret::jwt_secret,
            principal::TestPrincipal,
        },
        infrastructure::db::test_pool,
    };

    #[derive(Clone)]
    struct TestState(AuthState);

    impl FromRef<TestState> for AuthState {
        fn from_ref(state: &TestState) -> Self {
            state.0.clone()
        }
    }

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
            std::env::set_var("ADMIN_USERNAME", "admin");
            std::env::set_var("ADMIN_PASSWORD", "password");
        });
    }

    async fn given_auth_state(tenant: &str) -> TestState {
        TestState(
            AuthStateBuilder::new()
                .build(Tenant::new(tenant), test_pool())
                .await
                .expect("build auth state"),
        )
    }

    fn given_bearer_token(user_id: Uuid, tenant: &str) -> String {
        let exp = OffsetDateTime::now_utc() + Duration::hours(1);
        let claims = Claims {
            sub: user_id,
            exp: exp.unix_timestamp() as usize,
            tenant: Tenant::new(tenant),
        };
        let token = encode(
            &Header::default(),
            &claims,
            &EncodingKey::from_secret(jwt_secret().expect("JWT secret")),
        )
        .expect("Failed to encode test token");
        format!("Bearer {token}")
    }

    fn given_request_parts(bearer: &str) -> Parts {
        Request::builder()
            .header(header::AUTHORIZATION, bearer)
            .body(())
            .expect("Failed to build request")
            .into_parts()
            .0
    }

    #[tokio::test]
    async fn given_matching_tenant_claim_when_extracting_auth_user_then_succeeds() {
        init_test_env();
        // Given
        let user_id = Uuid::new_v4();
        let state = given_auth_state("life-manager").await;
        let bearer = given_bearer_token(user_id, "life-manager");
        let mut parts = given_request_parts(&bearer);

        // When
        let result = AuthUser::from_request_parts(&mut parts, &state).await;

        // Then
        assert_eq!(result.unwrap().user_id, user_id);
    }

    #[tokio::test]
    async fn given_mismatched_tenant_claim_when_extracting_auth_user_then_returns_unauthorized() {
        init_test_env();
        // Given
        let user_id = Uuid::new_v4();
        let state = given_auth_state("life-manager").await;
        let bearer = given_bearer_token(user_id, "other-tenant");
        let mut parts = given_request_parts(&bearer);

        // When
        let result = AuthUser::from_request_parts(&mut parts, &state).await;

        // Then
        assert_eq!(result.err(), Some(StatusCode::UNAUTHORIZED));
    }

    #[tokio::test]
    async fn given_terms_acceptance_token_when_extracting_auth_user_then_returns_unauthorized() {
        init_test_env();
        // Given
        let state = given_auth_state("life-manager").await;
        let terms_token = TermsAcceptanceToken::issue(&TestPrincipal::new("life-manager"))
            .expect("issue terms token")
            .into_string();
        let mut parts = given_request_parts(&format!("Bearer {terms_token}"));

        // When
        let result = AuthUser::from_request_parts(&mut parts, &state).await;

        // Then
        assert_eq!(result.err(), Some(StatusCode::UNAUTHORIZED));
    }
}
