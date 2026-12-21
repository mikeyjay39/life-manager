use std::sync::Arc;

use async_trait::async_trait;

use crate::domain::tenant::Tenant;
use crate::domain::{
    auth_password_hasher::AuthPasswordHasher,
    jwt::TermsAcceptanceToken,
    login_credentials::LoginCredentials,
    login_service::{LoginFailure, LoginOutcome, LoginService, SignedInLogin, TermsRequiredLogin},
    principal::{Principal, PrincipalRepository},
    terms_policy::TermsPolicy,
};

pub struct PrincipalLoginService {
    pub principal_repository: Arc<dyn PrincipalRepository>,
    pub password_hasher: Arc<dyn AuthPasswordHasher>,
    /// The tenant of the mount. A user of another tenant cannot log in here.
    pub tenant: Tenant,
    /// None for tenants without Terms of Service. Then login skips the Terms check.
    pub terms_policy: Option<TermsPolicy>,
}

#[async_trait]
impl LoginService for PrincipalLoginService {
    async fn login(&self, login_req: &LoginCredentials) -> Result<LoginOutcome, LoginFailure> {
        let principal = self.authenticate(login_req).await?;

        // The Terms come after the password, so a wrong password never shows the Terms state.
        if let Some(policy) = self.terms_policy.as_ref()
            && !policy.is_accepted(principal.terms_version())
        {
            let terms_token = TermsAcceptanceToken::issue(principal.as_ref())
                .map_err(LoginFailure::TokenIssue)?;
            return Ok(LoginOutcome::TermsAcceptanceRequired(TermsRequiredLogin {
                current_terms_version: policy.current_version().to_string(),
                terms_token,
            }));
        }

        Ok(LoginOutcome::SignedIn(SignedInLogin {
            user_id: principal.user_id(),
            tenant: principal.tenant(),
        }))
    }
}

impl PrincipalLoginService {
    /// The active user of the mount tenant with this password.
    async fn authenticate(
        &self,
        login_req: &LoginCredentials,
    ) -> Result<Box<dyn Principal>, LoginFailure> {
        let Some(principal) = self
            .principal_repository
            .get_principal(&login_req.username)
            .await
        else {
            return Err(LoginFailure::InvalidCredentials);
        };

        if !self
            .password_hasher
            .verify_password(&login_req.password, principal.password_hash())
        {
            tracing::warn!(
                "Failed login attempt for user '{}': password mismatch",
                login_req.username
            );
            return Err(LoginFailure::InvalidCredentials);
        }

        if principal.tenant() != self.tenant {
            tracing::warn!(
                "Login rejected: principal tenant {} does not match mount tenant {}",
                principal.tenant(),
                self.tenant
            );
            return Err(LoginFailure::InvalidCredentials);
        }

        Ok(principal)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Once;

    use uuid::Uuid;

    use crate::domain::{
        auth_password_hasher::PasswordHashError,
        jwt::UnverifiedToken,
        principal::{
            CreateUserError, PrincipalReadError, PrincipalWriteError, TestPrincipal,
            UpdatePasswordError,
        },
        terms_policy::TermsAcceptance,
    };

    use super::*;

    const CURRENT_TERMS_VERSION: &str = "2026-12-01";

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
        });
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

        async fn get_principal_by_id(
            &self,
            _user_id: Uuid,
        ) -> Result<Option<Box<dyn Principal>>, PrincipalReadError> {
            unreachable!("login reads users by username")
        }

        async fn create_user(
            &self,
            _username: &str,
            _password_hash: &str,
            _tenant: &Tenant,
            _active: bool,
            _terms_acceptance: Option<&TermsAcceptance>,
        ) -> Result<Uuid, CreateUserError> {
            unreachable!("login does not create users")
        }

        async fn set_user_active_by_id(
            &self,
            _user_id: Uuid,
            _active: bool,
        ) -> Result<(), PrincipalWriteError> {
            unreachable!("login does not change the active flag")
        }

        async fn delete_user_by_id(&self, _user_id: Uuid) -> Result<(), PrincipalWriteError> {
            unreachable!("login does not delete users")
        }

        async fn update_password(
            &self,
            _user_id: Uuid,
            _password_hash: &str,
        ) -> Result<(), UpdatePasswordError> {
            unreachable!("login does not change passwords")
        }

        async fn is_active(&self, _user_id: Uuid) -> Result<bool, UpdatePasswordError> {
            unreachable!("login reads the active user by username")
        }

        async fn record_terms_acceptance(
            &self,
            _user_id: Uuid,
            _acceptance: &TermsAcceptance,
        ) -> Result<(), PrincipalWriteError> {
            unreachable!("login does not record Terms")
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
        terms_policy: Option<TermsPolicy>,
    ) -> PrincipalLoginService {
        init_test_env();
        PrincipalLoginService {
            principal_repository: Arc::new(StubRepository { principal }),
            password_hasher: Arc::new(StubHasher {
                accept: accept_password,
            }),
            tenant: Tenant::new("life-manager"),
            terms_policy,
        }
    }

    fn terms_policy() -> Option<TermsPolicy> {
        Some(TermsPolicy::new(CURRENT_TERMS_VERSION))
    }

    fn user_with_terms(terms_version: Option<&str>) -> TestPrincipal {
        TestPrincipal {
            terms_version: terms_version.map(str::to_string),
            ..TestPrincipal::new("life-manager")
        }
    }

    fn credentials() -> LoginCredentials {
        LoginCredentials {
            username: "user@example.com".to_string(),
            password: "password".to_string(),
        }
    }

    #[tokio::test]
    async fn given_tenant_without_terms_when_logging_in_then_signed_in() {
        // Given
        let user = user_with_terms(None);
        let service = given_service(Some(user.clone()), true, None);

        // When
        let outcome = service.login(&credentials()).await;

        // Then
        let Ok(LoginOutcome::SignedIn(signed_in)) = outcome else {
            panic!("expected SignedIn, got {outcome:?}");
        };
        assert_eq!(signed_in.user_id, user.user_id);
        assert_eq!(signed_in.tenant, Tenant::new("life-manager"));
    }

    #[tokio::test]
    async fn given_no_accepted_terms_when_logging_in_then_terms_required_with_matching_token() {
        // Given
        let user = user_with_terms(None);
        let service = given_service(Some(user.clone()), true, terms_policy());

        // When
        let outcome = service.login(&credentials()).await;

        // Then
        let Ok(LoginOutcome::TermsAcceptanceRequired(required)) = outcome else {
            panic!("expected TermsAcceptanceRequired, got {outcome:?}");
        };
        assert_eq!(required.current_terms_version, CURRENT_TERMS_VERSION);
        let claims = UnverifiedToken::new(required.terms_token.into_string())
            .verify_terms_acceptance()
            .expect("Terms token should verify");
        assert!(claims.matches(&user));
    }

    #[tokio::test]
    async fn given_old_terms_when_logging_in_then_terms_required() {
        // Given
        let service = given_service(
            Some(user_with_terms(Some("2026-01-01"))),
            true,
            terms_policy(),
        );

        // When
        let outcome = service.login(&credentials()).await;

        // Then
        assert!(matches!(
            outcome,
            Ok(LoginOutcome::TermsAcceptanceRequired(_))
        ));
    }

    #[tokio::test]
    async fn given_current_terms_when_logging_in_then_signed_in() {
        // Given
        let service = given_service(
            Some(user_with_terms(Some(CURRENT_TERMS_VERSION))),
            true,
            terms_policy(),
        );

        // When
        let outcome = service.login(&credentials()).await;

        // Then
        assert!(matches!(outcome, Ok(LoginOutcome::SignedIn(_))));
    }

    #[tokio::test]
    async fn given_wrong_password_and_no_terms_when_logging_in_then_invalid_credentials() {
        // Given
        let service = given_service(Some(user_with_terms(None)), false, terms_policy());

        // When
        let outcome = service.login(&credentials()).await;

        // Then
        assert!(matches!(outcome, Err(LoginFailure::InvalidCredentials)));
    }

    #[tokio::test]
    async fn given_unknown_user_when_logging_in_then_invalid_credentials() {
        // Given
        let service = given_service(None, true, terms_policy());

        // When
        let outcome = service.login(&credentials()).await;

        // Then
        assert!(matches!(outcome, Err(LoginFailure::InvalidCredentials)));
    }

    #[tokio::test]
    async fn given_principal_of_other_tenant_when_logging_in_then_invalid_credentials() {
        // Given
        let service = given_service(
            Some(TestPrincipal::new("other-tenant")),
            true,
            terms_policy(),
        );

        // When
        let outcome = service.login(&credentials()).await;

        // Then
        assert!(matches!(outcome, Err(LoginFailure::InvalidCredentials)));
    }
}
