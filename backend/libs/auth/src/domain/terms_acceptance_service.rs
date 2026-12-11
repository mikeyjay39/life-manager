use async_trait::async_trait;

use crate::domain::jwt::TermsAcceptanceClaims;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TermsAcceptanceError {
    /// The version is not the current version. Holds the user message.
    Outdated(String),
    /// The user is inactive or unknown, or the token is stale: the password changed or the
    /// user already accepted with this token.
    NotAuthorized,
    Database,
}

/// Records that a user accepted the current Terms of Service of a tenant.
#[async_trait]
pub trait TermsAcceptanceService: Sync + Send {
    /// Records the acceptance when the token still matches the user and `version` is current.
    /// The write changes the user's Terms state, so the same token does not work again.
    async fn accept(
        &self,
        claims: &TermsAcceptanceClaims,
        version: &str,
    ) -> Result<(), TermsAcceptanceError>;
}
