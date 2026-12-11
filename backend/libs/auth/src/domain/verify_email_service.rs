use async_trait::async_trait;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VerifyEmailError {
    Validation(String),
    Internal(String),
}

#[async_trait]
pub trait VerifyEmailService: Sync + Send {
    async fn verify_email(&self, token: &str) -> Result<(), VerifyEmailError>;
}
