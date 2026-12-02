use std::sync::Arc;

use async_trait::async_trait;

use crate::domain::{
    auth_password_hasher::AuthPasswordHasher,
    login_credentials::LoginCredentials,
    login_service::{LoginResult, LoginService},
    principal::PrincipalRepository,
};

pub struct PrincipalLoginService {
    pub principal_repository: Arc<dyn PrincipalRepository>,
    pub password_hasher: Arc<dyn AuthPasswordHasher>,
    /// The tenant of the mount. A user of another tenant cannot log in here.
    pub tenant: String,
}

#[async_trait]
impl LoginService for PrincipalLoginService {
    async fn login(&self, login_req: &LoginCredentials) -> Result<LoginResult, String> {
        let principal = self
            .principal_repository
            .get_principal(&login_req.username)
            .await
            .ok_or_else(|| "User not found".to_string())?;

        if !(self
            .password_hasher
            .verify_password(&login_req.password, principal.password_hash()))
        {
            tracing::warn!(
                "Failed login attempt for user '{}': password mismatch",
                login_req.username
            );
            return Err("Password does not match".to_string());
        }

        if principal.tenant() != self.tenant {
            tracing::warn!(
                "Login rejected: principal tenant {} does not match mount tenant {}",
                principal.tenant(),
                self.tenant
            );
            return Err("Tenant does not match".to_string());
        }

        Ok(LoginResult {
            user_id: principal.user_id().to_owned(),
            tenant: principal.tenant().to_owned(),
            terms_version: principal.terms_version().map(str::to_owned),
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use uuid::Uuid;

    use crate::domain::{
        auth_password_hasher::{AuthPasswordHasher, PasswordHashError},
        login_credentials::LoginCredentials,
        principal::{Principal, PrincipalRepository},
    };

    use super::*;

    #[derive(Clone)]
    struct TestPrincipal {
        user_id: Uuid,
        tenant: String,
        password_hash: String,
        terms_version: Option<String>,
    }

    impl Principal for TestPrincipal {
        fn user_id(&self) -> Uuid {
            self.user_id
        }

        fn tenant(&self) -> &str {
            &self.tenant
        }

        fn password_hash(&self) -> &str {
            &self.password_hash
        }

        fn terms_version(&self) -> Option<&str> {
            self.terms_version.as_deref()
        }
    }

    struct StubRepository {
        principal: Option<TestPrincipal>,
    }

    #[async_trait]
    impl PrincipalRepository for StubRepository {
        async fn get_principal(&self, _username: &str) -> Option<Box<dyn Principal>> {
            self.principal
                .as_ref()
                .map(|principal| Box::new(principal.clone()) as Box<dyn Principal>)
        }

        async fn create_user(
            &self,
            _username: &str,
            _password_hash: &str,
            _tenant: &str,
            _active: bool,
            _terms_acceptance: Option<&crate::domain::terms_policy::TermsAcceptance>,
        ) -> Result<Uuid, crate::domain::principal::CreateUserError> {
            Ok(Uuid::new_v4())
        }

        async fn set_user_active_by_id(
            &self,
            _user_id: Uuid,
            _active: bool,
        ) -> Result<(), crate::domain::principal::PrincipalWriteError> {
            Ok(())
        }

        async fn delete_user_by_id(
            &self,
            _user_id: Uuid,
        ) -> Result<(), crate::domain::principal::PrincipalWriteError> {
            Ok(())
        }

        async fn update_password(
            &self,
            _user_id: uuid::Uuid,
            _password_hash: &str,
        ) -> Result<(), crate::domain::principal::UpdatePasswordError> {
            Ok(())
        }

        async fn is_active(
            &self,
            _user_id: uuid::Uuid,
        ) -> Result<bool, crate::domain::principal::UpdatePasswordError> {
            Ok(true)
        }

        async fn record_terms_acceptance(
            &self,
            _user_id: uuid::Uuid,
            _acceptance: &crate::domain::terms_policy::TermsAcceptance,
        ) -> Result<(), crate::domain::principal::PrincipalWriteError> {
            Ok(())
        }
    }

    struct StubHasher {
        accept: bool,
    }

    impl AuthPasswordHasher for StubHasher {
        fn hash_password(&self, _password: &str) -> Result<String, PasswordHashError> {
            Ok("stored-hash".to_string())
        }

        fn verify_password(&self, _password: &str, _hashed_password: &str) -> bool {
            self.accept
        }
    }

    fn given_service(
        principal: Option<TestPrincipal>,
        accept_password: bool,
    ) -> PrincipalLoginService {
        PrincipalLoginService {
            principal_repository: Arc::new(StubRepository { principal }),
            password_hasher: Arc::new(StubHasher {
                accept: accept_password,
            }),
            tenant: "life-manager".to_string(),
        }
    }

    #[tokio::test]
    async fn given_valid_credentials_when_logging_in_then_returns_user_id_and_tenant() {
        // Given
        let user_id = Uuid::new_v4();
        let service = given_service(
            Some(TestPrincipal {
                user_id,
                tenant: "life-manager".to_string(),
                password_hash: "stored-hash".to_string(),
                terms_version: None,
            }),
            true,
        );
        let login_req = LoginCredentials {
            username: "admin".to_string(),
            password: "password".to_string(),
        };

        // When
        let result = service
            .login(&login_req)
            .await
            .expect("Login should succeed");

        // Then
        assert_eq!(result.user_id, user_id);
        assert_eq!(result.tenant, "life-manager");
        assert_eq!(result.terms_version, None);
    }

    #[tokio::test]
    async fn given_user_with_accepted_terms_when_logging_in_then_returns_terms_version() {
        // Given
        let service = given_service(
            Some(TestPrincipal {
                user_id: Uuid::new_v4(),
                tenant: "life-manager".to_string(),
                password_hash: "stored-hash".to_string(),
                terms_version: Some("2026-12-01".to_string()),
            }),
            true,
        );
        let login_req = LoginCredentials {
            username: "user@example.com".to_string(),
            password: "password".to_string(),
        };

        // When
        let result = service
            .login(&login_req)
            .await
            .expect("Login should succeed");

        // Then
        assert_eq!(result.terms_version.as_deref(), Some("2026-12-01"));
    }

    #[tokio::test]
    async fn given_unknown_user_when_logging_in_then_returns_user_not_found() {
        // Given
        let service = given_service(None, true);
        let login_req = LoginCredentials {
            username: "nobody".to_string(),
            password: "password".to_string(),
        };

        // When
        let result = service.login(&login_req).await;

        // Then
        assert_eq!(result.err(), Some("User not found".to_string()));
    }

    #[tokio::test]
    async fn given_wrong_password_when_logging_in_then_returns_password_mismatch() {
        // Given
        let service = given_service(
            Some(TestPrincipal {
                user_id: Uuid::new_v4(),
                tenant: "life-manager".to_string(),
                password_hash: "stored-hash".to_string(),
                terms_version: None,
            }),
            false,
        );
        let login_req = LoginCredentials {
            username: "admin".to_string(),
            password: "wrong".to_string(),
        };

        // When
        let result = service.login(&login_req).await;

        // Then
        assert_eq!(result.err(), Some("Password does not match".to_string()));
    }

    #[tokio::test]
    async fn given_principal_of_other_tenant_when_logging_in_then_returns_tenant_mismatch() {
        // Given
        let service = given_service(
            Some(TestPrincipal {
                user_id: Uuid::new_v4(),
                tenant: "other-tenant".to_string(),
                password_hash: "stored-hash".to_string(),
                terms_version: None,
            }),
            true,
        );
        let login_req = LoginCredentials {
            username: "admin".to_string(),
            password: "password".to_string(),
        };

        // When
        let result = service.login(&login_req).await;

        // Then
        assert_eq!(result.err(), Some("Tenant does not match".to_string()));
    }
}
