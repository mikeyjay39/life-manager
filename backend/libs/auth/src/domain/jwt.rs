use jsonwebtoken::{DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::domain::jwt_secret::jwt_secret;
use crate::domain::principal::Principal;

/// The `aud` claim of a Terms acceptance token. A session JWT has no `aud`, and
/// `Validation::default()` rejects a token with an `aud`, so `Jwt::verify` never accepts this token.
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

#[derive(Debug)]
pub enum JwtVerifyError {
    SecretUnavailable,
    /// Bad signature, expired, wrong audience, or not a token.
    Invalid,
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

    /// Accepts only a session token. A Terms acceptance token has an `aud`, so it is `Invalid` here.
    pub fn verify(token: &str) -> Result<Claims, JwtVerifyError> {
        verify_with(token, &Validation::default())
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
    /// Fingerprint of the user's credential and Terms state when the token was issued.
    pub fpr: String,
}

impl TermsAcceptanceClaims {
    /// False after a password change or after a recorded acceptance, so the token works one time
    /// and a password reset revokes it.
    pub fn matches(&self, principal: &dyn Principal) -> bool {
        self.sub == principal.user_id() && self.fpr == credential_fingerprint(principal)
    }
}

/// A short token that login gives with the Terms 403. It lets the user accept the
/// Terms without the client keeping the password. It is not a session token.
pub struct TermsAcceptanceToken(String);

impl TermsAcceptanceToken {
    pub fn issue(principal: &dyn Principal) -> Result<TermsAcceptanceToken, JwtIssueError> {
        let claims = TermsAcceptanceClaims {
            sub: principal.user_id(),
            exp: expiry_after(Duration::minutes(TERMS_ACCEPTANCE_TOKEN_MINUTES)),
            tenant: principal.tenant().to_string(),
            aud: TERMS_ACCEPTANCE_AUDIENCE.to_string(),
            fpr: credential_fingerprint(principal),
        };
        sign(&claims).map(TermsAcceptanceToken)
    }

    /// Checks the signature, expiry and audience only. The caller must also call
    /// `TermsAcceptanceClaims::matches` with the current user.
    pub fn verify(token: &str) -> Result<TermsAcceptanceClaims, JwtVerifyError> {
        let mut validation = Validation::default();
        validation.set_audience(&[TERMS_ACCEPTANCE_AUDIENCE]);
        verify_with(token, &validation)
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

/// The password hash is an argon2 PHC string with a random salt, so this digest gives a
/// token holder nothing to brute-force. The token is signed, so the holder cannot change it.
fn credential_fingerprint(principal: &dyn Principal) -> String {
    let mut hasher = Sha256::new();
    hasher.update(principal.password_hash().as_bytes());
    hasher.update(b"\n");
    hasher.update(principal.terms_version().unwrap_or_default().as_bytes());
    format!("{:x}", hasher.finalize())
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

fn verify_with<T: serde::de::DeserializeOwned>(
    token: &str,
    validation: &Validation,
) -> Result<T, JwtVerifyError> {
    let secret = jwt_secret().map_err(|err| {
        tracing::error!("JWT secret is not available: {err}");
        JwtVerifyError::SecretUnavailable
    })?;
    decode::<T>(token, &DecodingKey::from_secret(secret), validation)
        .map(|data| data.claims)
        .map_err(|_| JwtVerifyError::Invalid)
}

#[cfg(test)]
mod tests {
    use std::sync::Once;

    use super::*;
    use crate::domain::principal::TestPrincipal;

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
        });
    }

    fn terms_token_for(principal: &TestPrincipal) -> String {
        TermsAcceptanceToken::issue(principal)
            .expect("issue terms token")
            .into_string()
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
        let claims = Jwt::verify(&token).expect("Token should verify");
        assert_eq!(claims.sub, user_id);
        assert_eq!(claims.tenant, "life-manager");
        assert!((claims.exp as i64 - expected_exp).abs() <= 5);
    }

    #[test]
    fn given_terms_token_when_verifying_then_returns_claims_with_ten_minute_expiry() {
        init_test_env();
        // Given
        let principal = TestPrincipal::new("life-manager");
        let expected_exp = (OffsetDateTime::now_utc() + Duration::minutes(10)).unix_timestamp();
        let token = terms_token_for(&principal);

        // When
        let claims = TermsAcceptanceToken::verify(&token).expect("Token should verify");

        // Then
        assert_eq!(claims.sub, principal.user_id);
        assert_eq!(claims.tenant, "life-manager");
        assert!((claims.exp as i64 - expected_exp).abs() <= 5);
        assert!(claims.matches(&principal));
    }

    #[test]
    fn given_terms_token_when_verifying_as_session_jwt_then_invalid() {
        init_test_env();
        // Given
        let token = terms_token_for(&TestPrincipal::new("life-manager"));

        // When
        let result = Jwt::verify(&token);

        // Then
        assert!(matches!(result, Err(JwtVerifyError::Invalid)));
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
        assert!(matches!(result, Err(JwtVerifyError::Invalid)));
    }

    #[test]
    fn given_expired_terms_token_when_verifying_then_invalid() {
        init_test_env();
        // Given
        let principal = TestPrincipal::new("life-manager");
        let claims = TermsAcceptanceClaims {
            sub: principal.user_id,
            exp: expiry_after(Duration::minutes(-5)),
            tenant: "life-manager".to_string(),
            aud: TERMS_ACCEPTANCE_AUDIENCE.to_string(),
            fpr: credential_fingerprint(&principal),
        };
        let token = sign(&claims).expect("sign");

        // When
        let result = TermsAcceptanceToken::verify(&token);

        // Then
        assert!(matches!(result, Err(JwtVerifyError::Invalid)));
    }

    #[test]
    fn given_password_changed_after_issue_when_matching_then_false() {
        init_test_env();
        // Given
        let principal = TestPrincipal::new("life-manager");
        let claims = TermsAcceptanceToken::verify(&terms_token_for(&principal)).expect("verify");
        let after_reset = TestPrincipal {
            password_hash: "new-hash".to_string(),
            ..principal
        };

        // When
        let matches = claims.matches(&after_reset);

        // Then
        assert!(!matches);
    }

    #[test]
    fn given_terms_accepted_after_issue_when_matching_then_false() {
        init_test_env();
        // Given
        let principal = TestPrincipal::new("life-manager");
        let claims = TermsAcceptanceToken::verify(&terms_token_for(&principal)).expect("verify");
        let after_accept = TestPrincipal {
            terms_version: Some("2026-12-01".to_string()),
            ..principal
        };

        // When
        let matches = claims.matches(&after_accept);

        // Then
        assert!(!matches);
    }

    #[test]
    fn given_other_user_when_matching_then_false() {
        init_test_env();
        // Given
        let principal = TestPrincipal::new("life-manager");
        let claims = TermsAcceptanceToken::verify(&terms_token_for(&principal)).expect("verify");
        let other_user = TestPrincipal {
            user_id: Uuid::new_v4(),
            ..principal
        };

        // When
        let matches = claims.matches(&other_user);

        // Then
        assert!(!matches);
    }
}
