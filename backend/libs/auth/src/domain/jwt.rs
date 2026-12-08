use jsonwebtoken::{DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::domain::jwt_secret::jwt_secret;

/// The `aud` claim of a Terms acceptance token. A session JWT has no `aud`, and
/// `Validation::default()` rejects a token with an `aud`, so `AuthUser` never accepts this token.
const TERMS_ACCEPTANCE_AUDIENCE: &str = "terms-acceptance";

/// Same as the time that the client keeps a pending Terms login.
const TERMS_ACCEPTANCE_TOKEN_MINUTES: i64 = 10;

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
        let claims = Claims {
            sub: user_id,
            exp: expiry_after(Duration::hours(1)),
            tenant,
        };
        sign(&claims).map(Jwt)
    }

    pub fn into_string(self) -> String {
        self.0
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TermsAcceptanceClaims {
    pub sub: Uuid,
    pub exp: usize,
    pub tenant: String,
    pub aud: String,
}

#[derive(Debug)]
pub enum TermsAcceptanceTokenError {
    SecretUnavailable,
    /// Bad signature, expired, wrong audience, or not a token.
    Invalid,
}

/// A short token that login gives with the Terms 403. It lets the user accept the
/// Terms without the client keeping the password. It is not a session token.
pub struct TermsAcceptanceToken(String);

impl TermsAcceptanceToken {
    pub fn issue(user_id: Uuid, tenant: String) -> Result<TermsAcceptanceToken, JwtIssueError> {
        let claims = TermsAcceptanceClaims {
            sub: user_id,
            exp: expiry_after(Duration::minutes(TERMS_ACCEPTANCE_TOKEN_MINUTES)),
            tenant,
            aud: TERMS_ACCEPTANCE_AUDIENCE.to_string(),
        };
        sign(&claims).map(TermsAcceptanceToken)
    }

    pub fn verify(token: &str) -> Result<TermsAcceptanceClaims, TermsAcceptanceTokenError> {
        let secret = jwt_secret().map_err(|err| {
            tracing::error!("JWT secret is not available: {err}");
            TermsAcceptanceTokenError::SecretUnavailable
        })?;
        let mut validation = Validation::default();
        validation.set_audience(&[TERMS_ACCEPTANCE_AUDIENCE]);
        decode::<TermsAcceptanceClaims>(token, &DecodingKey::from_secret(secret), &validation)
            .map(|data| data.claims)
            .map_err(|_| TermsAcceptanceTokenError::Invalid)
    }

    pub fn into_string(self) -> String {
        self.0
    }
}

impl std::fmt::Debug for TermsAcceptanceToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("TermsAcceptanceToken(<redacted>)")
    }
}

fn expiry_after(duration: Duration) -> usize {
    (OffsetDateTime::now_utc() + duration).unix_timestamp() as usize
}

fn sign<T: Serialize>(claims: &T) -> Result<String, JwtIssueError> {
    let secret = jwt_secret().map_err(|err| {
        tracing::error!("JWT secret is not available: {err}");
        JwtIssueError::SecretUnavailable
    })?;
    encode(
        &Header::default(),
        claims,
        &EncodingKey::from_secret(secret),
    )
    .map_err(|err| {
        tracing::error!("JWT encoding failed: {err}");
        JwtIssueError::Encode
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Once;

    use super::*;

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
        });
    }

    fn decode_session(token: &str) -> jsonwebtoken::errors::Result<Claims> {
        decode::<Claims>(
            token,
            &DecodingKey::from_secret(jwt_secret().expect("JWT secret")),
            &Validation::default(),
        )
        .map(|data| data.claims)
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
        let claims = decode_session(&token).expect("Token should decode");
        assert_eq!(claims.sub, user_id);
        assert_eq!(claims.tenant, "life-manager");
        assert!((claims.exp as i64 - expected_exp).abs() <= 5);
    }

    #[test]
    fn given_terms_token_when_verifying_then_returns_claims_with_ten_minute_expiry() {
        init_test_env();
        // Given
        let user_id = Uuid::new_v4();
        let expected_exp = (OffsetDateTime::now_utc() + Duration::minutes(10)).unix_timestamp();
        let token = TermsAcceptanceToken::issue(user_id, "life-manager".to_string())
            .expect("issue terms token")
            .into_string();

        // When
        let claims = TermsAcceptanceToken::verify(&token).expect("Token should verify");

        // Then
        assert_eq!(claims.sub, user_id);
        assert_eq!(claims.tenant, "life-manager");
        assert!((claims.exp as i64 - expected_exp).abs() <= 5);
    }

    #[test]
    fn given_terms_token_when_decoding_as_session_jwt_then_rejected() {
        init_test_env();
        // Given
        let token = TermsAcceptanceToken::issue(Uuid::new_v4(), "life-manager".to_string())
            .expect("issue terms token")
            .into_string();

        // When
        let result = decode_session(&token);

        // Then
        assert!(result.is_err());
    }

    #[test]
    fn given_session_jwt_when_verifying_as_terms_token_then_invalid() {
        init_test_env();
        // Given
        let token = Jwt::issue(Uuid::new_v4(), "life-manager".to_string())
            .expect("issue jwt")
            .into_string();

        // When
        let result = TermsAcceptanceToken::verify(&token);

        // Then
        assert!(matches!(result, Err(TermsAcceptanceTokenError::Invalid)));
    }

    #[test]
    fn given_expired_terms_token_when_verifying_then_invalid() {
        init_test_env();
        // Given
        let claims = TermsAcceptanceClaims {
            sub: Uuid::new_v4(),
            exp: expiry_after(Duration::minutes(-5)),
            tenant: "life-manager".to_string(),
            aud: TERMS_ACCEPTANCE_AUDIENCE.to_string(),
        };
        let token = sign(&claims).expect("sign");

        // When
        let result = TermsAcceptanceToken::verify(&token);

        // Then
        assert!(matches!(result, Err(TermsAcceptanceTokenError::Invalid)));
    }
}
