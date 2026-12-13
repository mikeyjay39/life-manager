/// Username and password to check. No `Debug` derive, so the password cannot reach a log by accident.
pub struct LoginCredentials {
    pub username: String,
    pub password: String,
}
