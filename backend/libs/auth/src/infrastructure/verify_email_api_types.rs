use serde::{Deserialize, Serialize};
use ts_rs::TS;

const VERIFY_EMAIL_SUCCESS_MESSAGE: &str = "Email verified. You can sign in now.";

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "VerifyEmailRequest",
    export_to = "../../../../frontend/lib/api/generated/auth/VerifyEmailRequest.ts"
)]
pub struct VerifyEmailRequestDto {
    pub token: String,
}

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "VerifyEmailResponse",
    export_to = "../../../../frontend/lib/api/generated/auth/VerifyEmailResponse.ts"
)]
pub struct VerifyEmailResponseDto {
    pub message: String,
}

impl VerifyEmailResponseDto {
    pub fn verified() -> Self {
        Self {
            message: VERIFY_EMAIL_SUCCESS_MESSAGE.to_string(),
        }
    }
}

#[cfg(test)]
mod export_ts_bindings {
    use super::*;

    #[test]
    fn export_typescript_bindings() {
        VerifyEmailRequestDto::export().unwrap();
        VerifyEmailResponseDto::export().unwrap();
    }
}
