use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::domain::login_credentials::LoginCredentials;

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "LoginRequest",
    export_to = "../../../../frontend/lib/api/generated/auth/LoginRequest.ts"
)]
pub struct LoginRequestDto {
    pub username: String,
    pub password: String,
}

impl LoginRequestDto {
    pub fn into_domain(self) -> LoginCredentials {
        LoginCredentials {
            username: self.username,
            password: self.password,
        }
    }
}

#[derive(Serialize, Deserialize, TS)]
#[ts(
    export,
    rename = "LoginResponse",
    export_to = "../../../../frontend/lib/api/generated/auth/LoginResponse.ts"
)]
pub struct LoginResponseDto {
    pub token: String,
}

#[cfg(test)]
mod export_ts_bindings {
    use super::*;

    #[test]
    fn export_typescript_bindings() {
        LoginRequestDto::export().unwrap();
        LoginResponseDto::export().unwrap();
    }
}
