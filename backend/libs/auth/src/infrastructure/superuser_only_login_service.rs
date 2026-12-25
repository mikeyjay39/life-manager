use std::env;

use anyhow::Context;
use async_trait::async_trait;
use uuid::Uuid;

use crate::domain::tenant::Tenant;
use crate::{
    domain::{
        login_credentials::LoginCredentials,
        login_service::{LoginFailure, LoginOutcome, LoginService, SignedInLogin},
    },
    infrastructure::auth_user_seeder::admin_user_uuid,
};

/**
 * A login service that only allows a superuser to log in.
 *
 * WARNING: This is for demonstration and testing purposes only. Do not use in production!
 */
pub struct SuperuserOnlyLoginService {
    admin_username: String,
    admin_password: String,
    admin_user_id: Uuid,
    tenant: Tenant,
}

impl SuperuserOnlyLoginService {
    pub fn new(admin_username: String, admin_password: String, tenant: Tenant) -> Self {
        SuperuserOnlyLoginService {
            admin_username,
            admin_password,
            admin_user_id: admin_user_uuid(),
            tenant,
        }
    }

    pub fn from_env_with_tenant(tenant: Tenant) -> anyhow::Result<Self> {
        Ok(Self::new(
            env::var("ADMIN_USERNAME").context("ADMIN_USERNAME must be set")?,
            env::var("ADMIN_PASSWORD").context("ADMIN_PASSWORD must be set")?,
            tenant,
        ))
    }
}

#[async_trait]
impl LoginService for SuperuserOnlyLoginService {
    /// This service has no Terms, so a correct login is always `SignedIn`.
    async fn login(&self, login_req: &LoginCredentials) -> Result<LoginOutcome, LoginFailure> {
        let LoginCredentials { username, password } = login_req;

        if username == &self.admin_username && password == &self.admin_password {
            Ok(LoginOutcome::SignedIn(SignedInLogin {
                user_id: self.admin_user_id,
                tenant: self.tenant.clone(),
            }))
        } else {
            Err(LoginFailure::InvalidCredentials)
        }
    }
}

#[cfg(test)]
mod tests {

    use crate::{
        domain::login_credentials::LoginCredentials,
        infrastructure::auth_user_seeder::admin_user_uuid,
    };

    use super::*;

    #[tokio::test]
    async fn test_superuser_login_success() {
        let service = SuperuserOnlyLoginService::new(
            "admin".to_string(),
            "password".to_string(),
            Tenant::new("test_tenant"),
        );
        let login_req = LoginCredentials {
            username: "admin".to_string(),
            password: "password".to_string(),
        };
        let outcome = service.login(&login_req).await;
        let Ok(LoginOutcome::SignedIn(signed_in)) = outcome else {
            panic!("expected SignedIn, got {outcome:?}");
        };
        assert_eq!(signed_in.user_id, admin_user_uuid());
        assert_eq!(signed_in.tenant, Tenant::new("test_tenant"));
    }
}
