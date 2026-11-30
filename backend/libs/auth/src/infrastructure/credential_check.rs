use backend_utils::AppError;

use crate::{
    AuthState,
    domain::{login_request::LoginRequest, login_service::LoginResult},
};

/// Checks the password of an active user and that the user belongs to the mount tenant.
/// Every failure is `AppError::Unauthorized`, so callers give one 401 body for all causes.
pub(crate) async fn authenticate_for_mount(
    auth_state: &AuthState,
    username: &str,
    password: &str,
) -> Result<LoginResult, AppError> {
    let login_request = LoginRequest {
        username: username.to_string(),
        password: password.to_string(),
    };
    let login_result = auth_state
        .use_cases
        .login_service
        .login(&login_request)
        .await
        .map_err(|_| AppError::Unauthorized)?;

    if login_result.tenant != auth_state.use_cases.tenant {
        tracing::warn!(
            "Login rejected: principal tenant {} does not match mount tenant {}",
            login_result.tenant,
            auth_state.use_cases.tenant
        );
        return Err(AppError::Unauthorized);
    }

    Ok(login_result)
}
