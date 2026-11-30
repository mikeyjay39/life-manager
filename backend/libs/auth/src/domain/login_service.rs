use async_trait::async_trait;
use uuid::Uuid;

use crate::domain::login_request::LoginRequest;

#[derive(Debug)]
pub struct LoginResult {
    pub user_id: Uuid,
    pub tenant: String,
    /// The Terms version the user accepted. None when the user never accepted Terms.
    pub terms_version: Option<String>,
}

#[async_trait]
pub trait LoginService: Sync + Send {
    async fn login(&self, login_req: &LoginRequest) -> Result<LoginResult, String>;
}
