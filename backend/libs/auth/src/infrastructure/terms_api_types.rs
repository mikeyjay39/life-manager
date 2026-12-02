use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::domain::{
    accept_terms_command::AcceptTermsCommand, login_credentials::LoginCredentials,
};

/// Body of POST /auth/terms/accept.
// No `Debug` derive, so the password cannot reach a log by accident.
#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "AcceptTermsRequest",
    export_to = "../../../../frontend/lib/api/generated/auth/AcceptTermsRequest.ts"
)]
pub struct AcceptTermsRequestDto {
    pub email: String,
    pub password: String,
    /// The Terms version that the user saw and accepted.
    pub version: String,
}

impl AcceptTermsRequestDto {
    pub fn into_domain(self) -> AcceptTermsCommand {
        AcceptTermsCommand {
            credentials: LoginCredentials {
                username: self.email,
                password: self.password,
            },
            version: self.version,
        }
    }
}

/// 403 body of POST /auth/login when the user must accept the current Terms first.
#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(
    export,
    export_to = "../../../../frontend/lib/api/generated/auth/TermsAcceptanceRequiredDto.ts"
)]
pub struct TermsAcceptanceRequiredDto {
    pub error: String,
    pub message: String,
    pub current_terms_version: String,
}

#[cfg(test)]
mod export_ts_bindings {
    use super::*;

    #[test]
    fn export_typescript_bindings() {
        AcceptTermsRequestDto::export().unwrap();
        TermsAcceptanceRequiredDto::export().unwrap();
    }
}
