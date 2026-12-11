use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Body of POST /auth/terms/accept. The Terms token from the login 403 goes in
/// the `Authorization: Bearer` header, so the body has no credentials.
#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "AcceptTermsRequest",
    export_to = "../../../../frontend/lib/api/generated/auth/AcceptTermsRequest.ts"
)]
pub struct AcceptTermsRequestDto {
    /// The Terms version that the user saw and accepted.
    pub version: String,
}

/// 403 body of POST /auth/login when the user must accept the current Terms first.
// No `Debug` derive: `terms_token` is a credential for 10 minutes.
#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "TermsAcceptanceRequired",
    export_to = "../../../../frontend/lib/api/generated/auth/TermsAcceptanceRequired.ts"
)]
pub struct TermsAcceptanceRequiredDto {
    pub error: String,
    pub message: String,
    pub current_terms_version: String,
    /// Send it as `Authorization: Bearer` to POST /auth/terms/accept. It is not a session token.
    /// It works one time, and a password change makes it invalid.
    pub terms_token: String,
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
