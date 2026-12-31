use async_trait::async_trait;
use backend_utils::EmailAddress;
use uuid::Uuid;

use super::principal::PrincipalReadError;

/// Port that gives the email address of an account.
#[async_trait]
pub trait AccountEmailReader: Send + Sync {
    /// `Ok(None)` when no active user has the id, or the account name is not an email address.
    async fn email_of(&self, user_id: Uuid) -> Result<Option<EmailAddress>, PrincipalReadError>;
}
