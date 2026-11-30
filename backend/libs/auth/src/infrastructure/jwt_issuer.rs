use backend_utils::AppError;
use jsonwebtoken::{EncodingKey, Header, encode};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::domain::{jwt_secret::jwt_secret, login_request::Claims};

/// Issues the one-hour session JWT. Login and Terms accept both use this function.
pub(crate) fn issue_jwt(user_id: Uuid, tenant: String) -> Result<String, AppError> {
    let exp = OffsetDateTime::now_utc() + Duration::hours(1);

    let claims = Claims {
        sub: user_id,
        exp: exp.unix_timestamp() as usize,
        tenant,
    };

    let secret = jwt_secret().map_err(|err| {
        tracing::error!("JWT secret is not available: {err}");
        AppError::internal_err_from_msg("JWT secret is not available")
    })?;
    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret),
    )
    .map_err(|e| AppError::Internal(e.into()))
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
        let token = issue_jwt(user_id, "life-manager".to_string()).expect("issue jwt");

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
