use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::domain::signup_command::SignupCommand;

const SIGNUP_SUCCESS_MESSAGE: &str =
    "Account created. Check your email to verify your account before you sign in.";

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "SignupRequest",
    export_to = "../../../../frontend/lib/api/generated/auth/SignupRequest.ts"
)]
pub struct SignupRequestDto {
    pub email: String,
    pub password: String,
    /// Terms of Service version the user accepted. Tenants without a terms policy ignore it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub accepted_terms_version: Option<String>,
}

impl SignupRequestDto {
    pub fn into_domain(self) -> SignupCommand {
        SignupCommand {
            email: self.email,
            password: self.password,
            accepted_terms_version: self.accepted_terms_version,
        }
    }
}

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "SignupResponse",
    export_to = "../../../../frontend/lib/api/generated/auth/SignupResponse.ts"
)]
pub struct SignupResponseDto {
    pub message: String,
}

impl SignupResponseDto {
    pub fn registered() -> Self {
        Self {
            message: SIGNUP_SUCCESS_MESSAGE.to_string(),
        }
    }
}

#[cfg(test)]
mod export_ts_bindings {
    use super::*;

    #[test]
    fn export_typescript_bindings() {
        SignupRequestDto::export().unwrap();
        SignupResponseDto::export().unwrap();
    }
}
