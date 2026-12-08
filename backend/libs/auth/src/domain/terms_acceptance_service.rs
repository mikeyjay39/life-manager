use async_trait::async_trait;
use uuid::Uuid;

use crate::domain::terms_policy::TermsPolicy;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TermsAcceptanceError {
    /// The version is not the current version. Holds the user message.
    Outdated(String),
    /// The user is inactive or does not exist.
    UserInactive,
    Database,
}

/// Records that a user accepted the current Terms of Service of a tenant.
#[async_trait]
pub trait TermsAcceptanceService: Sync + Send {
    fn policy(&self) -> &TermsPolicy;

    /// Records the acceptance when `version` is the current version. Calling it again is safe.
    async fn accept(&self, user_id: Uuid, version: &str) -> Result<(), TermsAcceptanceError>;
}
