use axum::{Json, extract::State};
use backend_utils::app_result::ApiResult;
use backend_utils::{AppError, AppResponse};

use crate::AuthState;
use crate::infrastructure::verify_email_api_types::{
    VerifyEmailRequestDto, VerifyEmailResponseDto,
};

/// Activates a user after a valid signup_verify token.
/// +--------+     +--------------------------+     +------------------+     +--------+
/// | Client |---->| PrincipalVerifyEmailSvc  |---->| consume token    |---->| 200    |
/// |        |     | POST /auth/verify-email  |     | set active=true  |     | no JWT |
/// +--------+     +--------------------------+     +------------------+     +--------+
pub async fn verify_email(
    State(auth_state): State<AuthState>,
    Json(req): Json<VerifyEmailRequestDto>,
) -> ApiResult<VerifyEmailResponseDto> {
    tracing::info!("Verify-email attempt");

    auth_state
        .use_cases
        .verify_email_service
        .verify_email(&req.token)
        .await
        .map_err(|err| match err {
            crate::domain::verify_email_service::VerifyEmailError::Validation(msg) => {
                AppError::Validation(msg)
            }
            crate::domain::verify_email_service::VerifyEmailError::Internal(msg) => {
                tracing::error!("Verify-email internal failure: {msg}");
                AppError::Internal(anyhow::anyhow!(msg))
            }
        })?;

    AppResponse::ok(VerifyEmailResponseDto::verified())
}

#[cfg(test)]
mod tests {
    use std::sync::Once;

    use axum::Json;

    use super::*;
    use crate::domain::tenant::Tenant;
    use crate::{
        AuthStateBuilder, infrastructure::db::test_pool,
        infrastructure::verify_email_api_types::VerifyEmailRequestDto,
    };

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
            std::env::set_var("ADMIN_USERNAME", "admin");
            std::env::set_var("ADMIN_PASSWORD", "password");
            std::env::set_var("APP_PUBLIC_BASE_URL", "http://localhost:8081");
        });
    }

    #[tokio::test]
    async fn given_invalid_token_when_verifying_then_returns_validation_error() {
        init_test_env();
        // Given
        let auth_state = AuthStateBuilder::new()
            .build(Tenant::new("life-manager"), test_pool())
            .await
            .expect("build auth state");
        let req = VerifyEmailRequestDto {
            token: "not-a-real-token".to_string(),
        };

        // When
        let result = verify_email(State(auth_state), Json(req)).await;

        // Then
        assert!(result.is_err());
    }
}
