use async_trait::async_trait;
use uuid::Uuid;

use crate::domain::tenant::Tenant;
use crate::domain::{
    jwt::{JwtIssueError, TermsAcceptanceToken},
    login_credentials::LoginCredentials,
};

/// The user may get a session token.
#[derive(Debug)]
pub struct SignedInLogin {
    pub user_id: Uuid,
    pub tenant: Tenant,
}

/// The password is correct, but the user must accept the current Terms first.
#[derive(Debug)]
pub struct TermsRequiredLogin {
    pub current_terms_version: String,
    pub terms_token: TermsAcceptanceToken,
}

#[derive(Debug)]
pub enum LoginOutcome {
    SignedIn(SignedInLogin),
    TermsAcceptanceRequired(TermsRequiredLogin),
}

#[derive(Debug)]
pub enum LoginFailure {
    /// Unknown or inactive user, wrong password, or a user of another tenant.
    /// One variant, so a caller cannot show which check failed.
    InvalidCredentials,
    TokenIssue(JwtIssueError),
}

/// Checks the password of an active user of the mount tenant, then the Terms of the tenant.
#[async_trait]
pub trait LoginService: Sync + Send {
    async fn login(&self, credentials: &LoginCredentials) -> Result<LoginOutcome, LoginFailure>;
}
