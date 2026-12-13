use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::domain::password_reset_confirmation::PasswordResetConfirmation;

// The same text for every email, so the response does not reveal whether the email exists.
const REQUEST_ACCEPTED_MESSAGE: &str =
    "If an account exists for that email, we sent a password reset link.";
const CONFIRM_SUCCESS_MESSAGE: &str = "Password updated. You can sign in with your new password.";

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "PasswordResetRequestRequest",
    export_to = "../../../../frontend/lib/api/generated/auth/PasswordResetRequestRequest.ts"
)]
pub struct PasswordResetRequestRequestDto {
    pub email: String,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "PasswordResetRequestResponse",
    export_to = "../../../../frontend/lib/api/generated/auth/PasswordResetRequestResponse.ts"
)]
pub struct PasswordResetRequestResponseDto {
    pub message: String,
}

impl PasswordResetRequestResponseDto {
    pub fn accepted() -> Self {
        Self {
            message: REQUEST_ACCEPTED_MESSAGE.to_string(),
        }
    }
}

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "PasswordResetConfirmRequest",
    export_to = "../../../../frontend/lib/api/generated/auth/PasswordResetConfirmRequest.ts"
)]
pub struct PasswordResetConfirmRequestDto {
    pub token: String,
    pub new_password: String,
}

impl PasswordResetConfirmRequestDto {
    pub fn into_domain(self) -> PasswordResetConfirmation {
        PasswordResetConfirmation {
            token: self.token,
            new_password: self.new_password,
        }
    }
}

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "PasswordResetConfirmResponse",
    export_to = "../../../../frontend/lib/api/generated/auth/PasswordResetConfirmResponse.ts"
)]
pub struct PasswordResetConfirmResponseDto {
    pub message: String,
}

impl PasswordResetConfirmResponseDto {
    pub fn confirmed() -> Self {
        Self {
            message: CONFIRM_SUCCESS_MESSAGE.to_string(),
        }
    }
}

#[cfg(test)]
mod export_ts_bindings {
    use super::*;

    #[test]
    fn export_typescript_bindings() {
        PasswordResetRequestRequestDto::export().unwrap();
        PasswordResetRequestResponseDto::export().unwrap();
        PasswordResetConfirmRequestDto::export().unwrap();
        PasswordResetConfirmResponseDto::export().unwrap();
    }
}
