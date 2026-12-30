use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::domain::terms_document::{TermsDocument, TermsSection};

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

/// Body of GET /auth/terms.
#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "TermsResponse",
    export_to = "../../../../frontend/lib/api/generated/auth/TermsResponse.ts"
)]
pub struct TermsResponseDto {
    /// Send it back as the accepted version at signup and at Terms accept.
    pub version: String,
    pub title: String,
    /// `YYYY-MM-DD`.
    pub last_updated: NaiveDate,
    pub draft: bool,
    pub sections: Vec<TermsSectionDto>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "TermsSection",
    export_to = "../../../../frontend/lib/api/generated/auth/TermsSection.ts"
)]
pub struct TermsSectionDto {
    pub heading: String,
    pub body: String,
}

impl From<&TermsDocument> for TermsResponseDto {
    fn from(terms: &TermsDocument) -> Self {
        Self {
            version: terms.version().to_string(),
            title: terms.title().to_string(),
            last_updated: terms.last_updated(),
            draft: terms.draft(),
            sections: terms.sections().iter().map(TermsSectionDto::from).collect(),
        }
    }
}

impl From<&TermsSection> for TermsSectionDto {
    fn from(section: &TermsSection) -> Self {
        Self {
            heading: section.heading.clone(),
            body: section.body.clone(),
        }
    }
}

/// 400 body of signup and Terms accept when the accepted version is not current.
#[derive(Debug, Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "TermsOutdatedError",
    export_to = "../../../../frontend/lib/api/generated/auth/TermsOutdatedError.ts"
)]
pub struct TermsOutdatedErrorDto {
    pub error: String,
    pub message: String,
}

#[cfg(test)]
mod export_ts_bindings {
    use super::*;

    #[test]
    fn export_typescript_bindings() {
        AcceptTermsRequestDto::export().unwrap();
        TermsAcceptanceRequiredDto::export().unwrap();
        TermsResponseDto::export().unwrap();
        TermsSectionDto::export().unwrap();
        TermsOutdatedErrorDto::export().unwrap();
    }
}
