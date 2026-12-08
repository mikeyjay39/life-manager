use std::sync::Arc;

use async_trait::async_trait;
use chrono::Utc;
use uuid::Uuid;

use crate::domain::{
    principal::{PrincipalRepository, UpdatePasswordError},
    terms_acceptance_service::{TermsAcceptanceError, TermsAcceptanceService},
    terms_policy::{TERMS_OUTDATED_MESSAGE, TermsAcceptance, TermsPolicy},
};

pub struct PrincipalTermsAcceptanceService {
    pub principal_repository: Arc<dyn PrincipalRepository>,
    pub policy: TermsPolicy,
}

#[async_trait]
impl TermsAcceptanceService for PrincipalTermsAcceptanceService {
    fn policy(&self) -> &TermsPolicy {
        &self.policy
    }

    async fn accept(&self, user_id: Uuid, version: &str) -> Result<(), TermsAcceptanceError> {
        // The Terms token lives up to 10 minutes, so the user can be deactivated after login.
        if !self.is_active(user_id).await? {
            return Err(TermsAcceptanceError::UserInactive);
        }

        // A missing version also means the client did not show the current Terms,
        // so both errors ask the user to reload.
        if self.policy.check_accepted_version(Some(version)).is_err() {
            return Err(TermsAcceptanceError::Outdated(
                TERMS_OUTDATED_MESSAGE.to_string(),
            ));
        }

        let acceptance = TermsAcceptance {
            version: self.policy.current_version().to_string(),
            accepted_at: Utc::now().naive_utc(),
        };
        self.principal_repository
            .record_terms_acceptance(user_id, &acceptance)
            .await
            .map_err(|err| {
                tracing::error!("Failed to record terms acceptance for {user_id}: {err:?}");
                TermsAcceptanceError::Database
            })
    }
}

impl PrincipalTermsAcceptanceService {
    async fn is_active(&self, user_id: Uuid) -> Result<bool, TermsAcceptanceError> {
        self.principal_repository
            .is_active(user_id)
            .await
            .map_err(|err| match err {
                UpdatePasswordError::NotFound => TermsAcceptanceError::UserInactive,
                UpdatePasswordError::Database => {
                    tracing::error!("Failed to read the active flag of {user_id}");
                    TermsAcceptanceError::Database
                }
            })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use crate::domain::principal::{CreateUserError, Principal, PrincipalWriteError};

    use super::*;

    const CURRENT_VERSION: &str = "2026-12-01";

    #[derive(Default)]
    struct RecordingRepository {
        recorded: Mutex<Vec<(Uuid, String)>>,
        inactive: bool,
    }

    impl RecordingRepository {
        fn recorded(&self) -> Vec<(Uuid, String)> {
            self.recorded.lock().expect("lock").clone()
        }
    }

    #[async_trait]
    impl PrincipalRepository for RecordingRepository {
        async fn get_principal(&self, _username: &str) -> Option<Box<dyn Principal>> {
            unreachable!("terms acceptance does not read principals")
        }

        async fn create_user(
            &self,
            _username: &str,
            _password_hash: &str,
            _tenant: &str,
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
            Ok(!self.inactive)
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

    #[tokio::test]
    async fn given_current_version_when_accepting_then_records_current_version() {
        // Given
        let repository = Arc::new(RecordingRepository::default());
        let service = given_service(repository.clone());
        let user_id = Uuid::new_v4();

        // When
        let result = service.accept(user_id, CURRENT_VERSION).await;

        // Then
        assert_eq!(result, Ok(()));
        assert_eq!(
            repository.recorded(),
            vec![(user_id, CURRENT_VERSION.to_string())]
        );
    }

    #[tokio::test]
    async fn given_old_version_when_accepting_then_outdated_and_no_write() {
        // Given
        let repository = Arc::new(RecordingRepository::default());
        let service = given_service(repository.clone());

        // When
        let result = service.accept(Uuid::new_v4(), "2026-01-01").await;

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
        let repository = Arc::new(RecordingRepository::default());
        let service = given_service(repository.clone());

        // When
        let result = service.accept(Uuid::new_v4(), "  ").await;

        // Then
        assert!(matches!(result, Err(TermsAcceptanceError::Outdated(_))));
        assert!(repository.recorded().is_empty());
    }

    #[tokio::test]
    async fn given_same_version_twice_when_accepting_then_both_ok() {
        // Given
        let repository = Arc::new(RecordingRepository::default());
        let service = given_service(repository.clone());
        let user_id = Uuid::new_v4();

        // When
        let first = service.accept(user_id, CURRENT_VERSION).await;
        let second = service.accept(user_id, CURRENT_VERSION).await;

        // Then
        assert_eq!(first, Ok(()));
        assert_eq!(second, Ok(()));
        assert_eq!(repository.recorded().len(), 2);
    }

    #[tokio::test]
    async fn given_inactive_user_when_accepting_then_user_inactive_and_no_write() {
        // Given
        let repository = Arc::new(RecordingRepository {
            inactive: true,
            ..Default::default()
        });
        let service = given_service(repository.clone());

        // When
        let result = service.accept(Uuid::new_v4(), CURRENT_VERSION).await;

        // Then
        assert_eq!(result, Err(TermsAcceptanceError::UserInactive));
        assert!(repository.recorded().is_empty());
    }
}
