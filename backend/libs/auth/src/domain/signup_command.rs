/// Data to register a user. No `Debug` derive, so the password cannot reach a log by accident.
pub struct SignupCommand {
    pub email: String,
    pub password: String,
    /// The Terms version the user accepted. Tenants without a Terms policy ignore it.
    pub accepted_terms_version: Option<String>,
}
