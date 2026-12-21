use jsonwebtoken::{DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::domain::jwt_secret::jwt_secret;
use crate::domain::principal::Principal;
use crate::domain::tenant::Tenant;

/// The `aud` claim of a Terms acceptance token. A session JWT has no `aud`, and
/// `Validation::default()` rejects a token with an `aud`, so `verify_session` never accepts this token.
const TERMS_ACCEPTANCE_AUDIENCE: &str = "terms-acceptance";

/// Same as the time that the client keeps a pending Terms login.
const TERMS_ACCEPTANCE_TOKEN_MINUTES: i64 = 10;

#[derive(Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: Uuid,
    pub exp: usize,
    pub tenant: Tenant,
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

/// A token that a client sent. Its claims are available only through a `verify_*` method.
pub struct UnverifiedToken(String);

impl UnverifiedToken {
    pub fn new(token: String) -> Self {
        Self(token)
    }

    /// Accepts only a session token. A Terms acceptance token has an `aud`, so it is `Invalid` here.
    pub fn verify_session(&self) -> Result<Claims, JwtVerifyError> {
        self.verify_with(&Validation::default())
    }

    /// Checks the signature, expiry and audience only. The caller must also call
    /// `TermsAcceptanceClaims::matches` with the current user.
    pub fn verify_terms_acceptance(&self) -> Result<TermsAcceptanceClaims, JwtVerifyError> {
        let mut validation = Validation::default();
        validation.set_audience(&[TERMS_ACCEPTANCE_AUDIENCE]);
        self.verify_with(&validation)
    }

    fn verify_with<T: DeserializeOwned>(
        &self,
        validation: &Validation,
    ) -> Result<T, JwtVerifyError> {
        let secret = jwt_secret().map_err(|err| {
            tracing::error!("JWT secret is not available: {err}");
            JwtVerifyError::SecretUnavailable
        })?;
        decode::<T>(&self.0, &DecodingKey::from_secret(secret), validation)
            .map(|data| data.claims)
            .map_err(|_| JwtVerifyError::Invalid)
    }
}

impl std::fmt::Debug for UnverifiedToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("UnverifiedToken(<redacted>)")
    }
}

/// A signed one-hour session token. Login and Terms accept both issue it.
#[derive(Debug)]
pub struct Jwt(String);

impl Jwt {
    pub fn issue(user_id: Uuid, tenant: Tenant) -> Result<Jwt, JwtIssueError> {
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
    pub tenant: Tenant,
    pub aud: String,
    /// Fingerprint of the user's credential and Terms state when the token was issued.
    pub fpr: String,
}

impl TermsAcceptanceClaims {
    /// False after a password change or after a recorded acceptance, so the token works one time
    /// and a password reset revokes it.
    pub fn matches(&self, principal: &dyn Principal) -> bool {
        self.sub == principal.user_id() && self.fpr == principal.credential_fingerprint()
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
            tenant: principal.tenant(),
            aud: TERMS_ACCEPTANCE_AUDIENCE.to_string(),
            fpr: principal.credential_fingerprint(),
        };
        sign(&claims).map(TermsAcceptanceToken)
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
    fn given_claims_when_serializing_then_tenant_is_json_string() {
        let claims = Claims {
            sub: Uuid::new_v4(),
            exp: 0,
            tenant: Tenant::new("life-manager"),
        };

        let value = serde_json::to_value(&claims).unwrap();

        assert_eq!(value["tenant"], "life-manager");
    }

    #[test]
    fn given_user_and_tenant_when_issuing_jwt_then_token_has_claims_and_one_hour_expiry() {
        init_test_env();
        // Given
        let user_id = Uuid::new_v4();
        let expected_exp = (OffsetDateTime::now_utc() + Duration::hours(1)).unix_timestamp();

        // When
        let token = Jwt::issue(user_id, Tenant::new("life-manager"))
            .expect("issue jwt")
            .into_string();

        // Then
        let claims = UnverifiedToken::new(token.clone())
            .verify_session()
            .expect("Token should verify");
        assert_eq!(claims.sub, user_id);
        assert_eq!(claims.tenant, Tenant::new("life-manager"));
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
        let claims = UnverifiedToken::new(token.clone())
            .verify_terms_acceptance()
            .expect("Token should verify");

        // Then
        assert_eq!(claims.sub, principal.user_id);
        assert_eq!(claims.tenant, Tenant::new("life-manager"));
        assert!((claims.exp as i64 - expected_exp).abs() <= 5);
        assert!(claims.matches(&principal));
    }

    #[test]
    fn given_terms_token_when_verifying_as_session_jwt_then_invalid() {
        init_test_env();
        // Given
        let token = terms_token_for(&TestPrincipal::new("life-manager"));

        // When
        let result = UnverifiedToken::new(token.clone()).verify_session();

        // Then
        assert!(matches!(result, Err(JwtVerifyError::Invalid)));
    }

    #[test]
    fn given_session_jwt_when_verifying_as_terms_token_then_invalid() {
        init_test_env();
        // Given
        let token = Jwt::issue(Uuid::new_v4(), Tenant::new("life-manager"))
            .expect("issue jwt")
            .into_string();

        // When
        let result = UnverifiedToken::new(token.clone()).verify_terms_acceptance();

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
            tenant: Tenant::new("life-manager"),
            aud: TERMS_ACCEPTANCE_AUDIENCE.to_string(),
            fpr: principal.credential_fingerprint(),
        };
        let token = sign(&claims).expect("sign");

        // When
        let result = UnverifiedToken::new(token.clone()).verify_terms_acceptance();

        // Then
        assert!(matches!(result, Err(JwtVerifyError::Invalid)));
    }

    #[test]
    fn given_password_changed_after_issue_when_matching_then_false() {
        init_test_env();
        // Given
        let principal = TestPrincipal::new("life-manager");
        let claims = UnverifiedToken::new(terms_token_for(&principal).clone())
            .verify_terms_acceptance()
            .expect("verify");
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
        let claims = UnverifiedToken::new(terms_token_for(&principal).clone())
            .verify_terms_acceptance()
            .expect("verify");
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
        let claims = UnverifiedToken::new(terms_token_for(&principal).clone())
            .verify_terms_acceptance()
            .expect("verify");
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
