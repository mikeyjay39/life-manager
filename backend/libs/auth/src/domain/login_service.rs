use async_trait::async_trait;
use uuid::Uuid;

use crate::domain::login_credentials::LoginCredentials;

#[derive(Debug)]
pub struct LoginResult {
    pub user_id: Uuid,
    pub tenant: String,
    /// The Terms version the user accepted. None when the user never accepted Terms.
    pub terms_version: Option<String>,
}

/// Checks the password of an active user of the mount tenant. Every failure is an `Err`.
#[async_trait]
pub trait LoginService: Sync + Send {
    async fn login(&self, credentials: &LoginCredentials) -> Result<LoginResult, String>;
}
