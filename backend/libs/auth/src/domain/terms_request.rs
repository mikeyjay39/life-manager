use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Body of POST /auth/terms/accept.
// No `Debug` derive, so the password cannot reach a log by accident.
#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    export_to = "../../../../frontend/lib/api/generated/auth/AcceptTermsRequest.ts"
)]
pub struct AcceptTermsRequest {
    pub email: String,
    pub password: String,
    /// The Terms version that the user saw and accepted.
    pub version: String,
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
        AcceptTermsRequest::export().unwrap();
        TermsAcceptanceRequiredDto::export().unwrap();
    }
}
