use async_trait::async_trait;

use crate::domain::password_reset_confirmation::PasswordResetConfirmation;

#[async_trait]
pub trait PasswordResetService: Sync + Send {
    async fn request_reset(&self, email: &str) -> Result<(), String>;

    async fn confirm_reset(&self, confirmation: &PasswordResetConfirmation) -> Result<(), String>;
}
