use crate::domain::login_credentials::LoginCredentials;

/// A user who proves their identity and accepts one Terms version.
pub struct AcceptTermsCommand {
    pub credentials: LoginCredentials,
    /// The Terms version that the user saw and accepted.
    pub version: String,
}
