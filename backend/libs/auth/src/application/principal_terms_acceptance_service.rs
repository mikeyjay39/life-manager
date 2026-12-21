use std::sync::Arc;

use async_trait::async_trait;
use chrono::Utc;

use crate::domain::{
    jwt::TermsAcceptanceClaims,
    principal::{Principal, PrincipalReadError, PrincipalRepository, PrincipalWriteError},
    terms_acceptance_service::{TermsAcceptanceError, TermsAcceptanceService},
    terms_policy::{TERMS_OUTDATED_MESSAGE, TermsAcceptance, TermsPolicy},
};

pub struct PrincipalTermsAcceptanceService {
    pub principal_repository: Arc<dyn PrincipalRepository>,
    pub policy: TermsPolicy,
}

#[async_trait]
impl TermsAcceptanceService for PrincipalTermsAcceptanceService {
    async fn accept(
        &self,
        claims: &TermsAcceptanceClaims,
        version: &str,
    ) -> Result<(), TermsAcceptanceError> {
        // The Terms token lives up to 10 minutes. In that time the user can be deactivated,
        // reset the password, or accept already. Each of these must make the token useless.
        let principal = self.active_principal(claims).await?;
        if !claims.matches(principal.as_ref()) {
            tracing::warn!(
                "Stale Terms token for user_id {}: credentials or Terms changed",
                claims.sub
            );
            return Err(TermsAcceptanceError::NotAuthorized);
        }

        // A missing version also means the client did not show the current Terms,
        // so both errors ask the user to reload.
        if self.policy.check_accepted_version(Some(version)).is_err() {
            tracing::warn!(
                "User {} accepted outdated Terms version {} (current: {})",
                claims.sub,
                version,
                self.policy.current_version()
            );
            return Err(TermsAcceptanceError::Outdated(
                TERMS_OUTDATED_MESSAGE.to_string(),
            ));
        }

        self.record(claims).await
    }
}

impl PrincipalTermsAcceptanceService {
    async fn active_principal(
        &self,
        claims: &TermsAcceptanceClaims,
    ) -> Result<Box<dyn Principal>, TermsAcceptanceError> {
        let user_id = claims.sub;
        self.principal_repository
            .get_principal_by_id(user_id)
            .await
            .map_err(|PrincipalReadError::Database| {
                tracing::error!("Failed to read user {user_id} for Terms accept");
                TermsAcceptanceError::Database
            })?
            .ok_or(TermsAcceptanceError::NotAuthorized)
    }

    async fn record(&self, claims: &TermsAcceptanceClaims) -> Result<(), TermsAcceptanceError> {
        let user_id = claims.sub;
        let acceptance = TermsAcceptance {
            version: self.policy.current_version().to_string(),
            accepted_at: Utc::now().naive_utc(),
        };
        self.principal_repository
            .record_terms_acceptance(user_id, &acceptance)
            .await
            .map_err(|err| match err {
                // The user was deleted after the read above.
                PrincipalWriteError::NotFound => TermsAcceptanceError::NotAuthorized,
                PrincipalWriteError::Database => {
                    tracing::error!("Failed to record terms acceptance for {user_id}");
                    TermsAcceptanceError::Database
                }
            })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Mutex, Once};

    use uuid::Uuid;

    use crate::domain::{
        jwt::{TermsAcceptanceToken, UnverifiedToken},
        principal::{CreateUserError, TestPrincipal, UpdatePasswordError},
    };

    use super::*;
    use crate::domain::tenant::Tenant;

    const CURRENT_VERSION: &str = "2026-12-01";

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
        });
    }

    /// Holds one user. A recorded acceptance changes the user's Terms version, like the database.
    struct RecordingRepository {
        principal: Mutex<Option<TestPrincipal>>,
        recorded: Mutex<Vec<(Uuid, String)>>,
        read_error: bool,
        write_error: Option<PrincipalWriteError>,
    }

    impl RecordingRepository {
        fn with(principal: Option<TestPrincipal>) -> Self {
            Self {
                principal: Mutex::new(principal),
                recorded: Mutex::new(Vec::new()),
                read_error: false,
                write_error: None,
            }
        }

        fn recorded(&self) -> Vec<(Uuid, String)> {
            self.recorded.lock().expect("lock").clone()
        }
    }

    #[async_trait]
    impl PrincipalRepository for RecordingRepository {
        async fn get_principal(&self, _username: &str) -> Option<Box<dyn Principal>> {
            unreachable!("terms acceptance reads users by id")
        }

        async fn get_principal_by_id(
            &self,
            user_id: Uuid,
        ) -> Result<Option<Box<dyn Principal>>, PrincipalReadError> {
            if self.read_error {
                return Err(PrincipalReadError::Database);
            }
            Ok(self
                .principal
                .lock()
                .expect("lock")
                .clone()
                .filter(|principal| principal.user_id == user_id)
                .map(|principal| Box::new(principal) as Box<dyn Principal>))
        }

        async fn create_user(
            &self,
            _username: &str,
            _password_hash: &str,
            _tenant: &Tenant,
            _active: bool,
            _terms_acceptance: Option<&TermsAcceptance>,
        ) -> Result<Uuid, CreateUserError> {
            unreachable!("terms acceptance does not create users")
        }

        async fn update_password(
            &self,
            _user_id: Uuid,
            _password_hash: &str,
        ) -> Result<(), UpdatePasswordError> {
            unreachable!("terms acceptance does not change passwords")
        }

        async fn is_active(&self, _user_id: Uuid) -> Result<bool, UpdatePasswordError> {
            unreachable!("terms acceptance reads the active user by id")
        }

        async fn set_user_active_by_id(
            &self,
            _user_id: Uuid,
            _active: bool,
        ) -> Result<(), PrincipalWriteError> {
            unreachable!("terms acceptance does not change the active flag")
        }

        async fn delete_user_by_id(&self, _user_id: Uuid) -> Result<(), PrincipalWriteError> {
            unreachable!("terms acceptance does not delete users")
        }

        async fn record_terms_acceptance(
            &self,
            user_id: Uuid,
            acceptance: &TermsAcceptance,
        ) -> Result<(), PrincipalWriteError> {
            if let Some(err) = self.write_error.clone() {
                return Err(err);
            }
            if let Some(principal) = self.principal.lock().expect("lock").as_mut() {
                principal.terms_version = Some(acceptance.version.clone());
            }
            self.recorded
                .lock()
                .expect("lock")
                .push((user_id, acceptance.version.clone()));
            Ok(())
        }
    }

    fn given_service(repository: Arc<RecordingRepository>) -> PrincipalTermsAcceptanceService {
        PrincipalTermsAcceptanceService {
            principal_repository: repository,
            policy: TermsPolicy::new(CURRENT_VERSION),
        }
    }

    fn claims_for(principal: &TestPrincipal) -> TermsAcceptanceClaims {
        let token = TermsAcceptanceToken::issue(principal)
            .expect("issue terms token")
            .into_string();
        UnverifiedToken::new(token.clone())
            .verify_terms_acceptance()
            .expect("verify terms token")
    }

    fn given_user() -> TestPrincipal {
        init_test_env();
        TestPrincipal::new("life-manager")
    }

    #[tokio::test]
    async fn given_current_version_when_accepting_then_records_current_version() {
        // Given
        let user = given_user();
        let claims = claims_for(&user);
        let repository = Arc::new(RecordingRepository::with(Some(user.clone())));
        let service = given_service(repository.clone());

        // When
        let result = service.accept(&claims, CURRENT_VERSION).await;

        // Then
        assert_eq!(result, Ok(()));
        assert_eq!(
            repository.recorded(),
            vec![(user.user_id, CURRENT_VERSION.to_string())]
        );
    }

    #[tokio::test]
    async fn given_old_version_when_accepting_then_outdated_and_no_write() {
        // Given
        let user = given_user();
        let claims = claims_for(&user);
        let repository = Arc::new(RecordingRepository::with(Some(user)));
        let service = given_service(repository.clone());

        // When
        let result = service.accept(&claims, "2026-01-01").await;

        // Then
        assert_eq!(
            result,
            Err(TermsAcceptanceError::Outdated(
                TERMS_OUTDATED_MESSAGE.to_string()
            ))
        );
        assert!(repository.recorded().is_empty());
    }

    #[tokio::test]
    async fn given_empty_version_when_accepting_then_outdated_and_no_write() {
        // Given
        let user = given_user();
        let claims = claims_for(&user);
        let repository = Arc::new(RecordingRepository::with(Some(user)));
        let service = given_service(repository.clone());

        // When
        let result = service.accept(&claims, "  ").await;

        // Then
        assert!(matches!(result, Err(TermsAcceptanceError::Outdated(_))));
        assert!(repository.recorded().is_empty());
    }

    #[tokio::test]
    async fn given_same_token_twice_when_accepting_then_second_not_authorized() {
        // Given
        let user = given_user();
        let claims = claims_for(&user);
        let repository = Arc::new(RecordingRepository::with(Some(user)));
        let service = given_service(repository.clone());

        // When
        let first = service.accept(&claims, CURRENT_VERSION).await;
        let second = service.accept(&claims, CURRENT_VERSION).await;

        // Then
        assert_eq!(first, Ok(()));
        assert_eq!(second, Err(TermsAcceptanceError::NotAuthorized));
        assert_eq!(repository.recorded().len(), 1);
    }

    #[tokio::test]
    async fn given_password_changed_after_login_when_accepting_then_not_authorized_and_no_write() {
        // Given
        let user = given_user();
        let claims = claims_for(&user);
        let after_reset = TestPrincipal {
            password_hash: "new-hash".to_string(),
            ..user
        };
        let repository = Arc::new(RecordingRepository::with(Some(after_reset)));
        let service = given_service(repository.clone());

        // When
        let result = service.accept(&claims, CURRENT_VERSION).await;

        // Then
        assert_eq!(result, Err(TermsAcceptanceError::NotAuthorized));
        assert!(repository.recorded().is_empty());
    }

    #[tokio::test]
    async fn given_inactive_or_unknown_user_when_accepting_then_not_authorized_and_no_write() {
        // Given
        let claims = claims_for(&given_user());
        let repository = Arc::new(RecordingRepository::with(None));
        let service = given_service(repository.clone());

        // When
        let result = service.accept(&claims, CURRENT_VERSION).await;

        // Then
        assert_eq!(result, Err(TermsAcceptanceError::NotAuthorized));
        assert!(repository.recorded().is_empty());
    }

    #[tokio::test]
    async fn given_user_deleted_before_write_when_accepting_then_not_authorized() {
        // Given
        let user = given_user();
        let claims = claims_for(&user);
        let repository = Arc::new(RecordingRepository {
            write_error: Some(PrincipalWriteError::NotFound),
            ..RecordingRepository::with(Some(user))
        });
        let service = given_service(repository);

        // When
        let result = service.accept(&claims, CURRENT_VERSION).await;

        // Then
        assert_eq!(result, Err(TermsAcceptanceError::NotAuthorized));
    }

    #[tokio::test]
    async fn given_database_read_error_when_accepting_then_database_error() {
        // Given
        let user = given_user();
        let claims = claims_for(&user);
        let repository = Arc::new(RecordingRepository {
            read_error: true,
            ..RecordingRepository::with(Some(user))
        });
        let service = given_service(repository.clone());

        // When
        let result = service.accept(&claims, CURRENT_VERSION).await;

        // Then
        assert_eq!(result, Err(TermsAcceptanceError::Database));
        assert!(repository.recorded().is_empty());
    }
}
