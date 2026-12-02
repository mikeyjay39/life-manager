/// A one-time token and the new password. No `Debug` derive, so the password cannot reach a log.
pub struct PasswordResetConfirmation {
    pub token: String,
    pub new_password: String,
}
