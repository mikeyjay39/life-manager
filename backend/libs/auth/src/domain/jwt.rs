use jsonwebtoken::{EncodingKey, Header, encode};
use serde::{Deserialize, Serialize};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::domain::jwt_secret::jwt_secret;

#[derive(Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: Uuid,
    pub exp: usize,
    pub tenant: String,
}

#[derive(Debug)]
pub enum JwtIssueError {
    SecretUnavailable,
    Encode,
}

/// A signed one-hour session token. Login and Terms accept both issue it.
#[derive(Debug)]
pub struct Jwt(String);

impl Jwt {
    pub fn issue(user_id: Uuid, tenant: String) -> Result<Jwt, JwtIssueError> {
        let exp = OffsetDateTime::now_utc() + Duration::hours(1);
        let claims = Claims {
            sub: user_id,
            exp: exp.unix_timestamp() as usize,
            tenant,
        };

        let secret = jwt_secret().map_err(|err| {
            tracing::error!("JWT secret is not available: {err}");
            JwtIssueError::SecretUnavailable
        })?;
        encode(
            &Header::default(),
            &claims,
            &EncodingKey::from_secret(secret),
        )
        .map(Jwt)
        .map_err(|err| {
            tracing::error!("JWT encoding failed: {err}");
            JwtIssueError::Encode
        })
    }

    pub fn into_string(self) -> String {
        self.0
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Once;

    use jsonwebtoken::{DecodingKey, Validation, decode};

    use super::*;

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
        });
    }

    #[test]
    fn given_user_and_tenant_when_issuing_jwt_then_token_has_claims_and_one_hour_expiry() {
        init_test_env();
        // Given
        let user_id = Uuid::new_v4();
        let expected_exp = (OffsetDateTime::now_utc() + Duration::hours(1)).unix_timestamp();

        // When
        let token = Jwt::issue(user_id, "life-manager".to_string())
            .expect("issue jwt")
            .into_string();

        // Then
        let claims = decode::<Claims>(
            &token,
            &DecodingKey::from_secret(jwt_secret().expect("JWT secret")),
            &Validation::default(),
        )
        .expect("Token should decode")
        .claims;
        assert_eq!(claims.sub, user_id);
        assert_eq!(claims.tenant, "life-manager");
        assert!((claims.exp as i64 - expected_exp).abs() <= 5);
    }
}
