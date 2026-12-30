use std::sync::Arc;

use async_trait::async_trait;
use backend_utils::{EmailAddress, EmailAddressError};
use chrono::Utc;

use crate::domain::tenant::Tenant;
use crate::domain::{
    auth_password_hasher::AuthPasswordHasher,
    email_message::EmailMessage,
    email_sender::EmailSender,
    email_token_purpose::EmailTokenPurpose,
    email_token_service::EmailTokenService,
    principal::{CreateUserError, PrincipalRepository},
    signup_command::SignupCommand,
    signup_service::{SignupError, SignupService},
    terms_policy::{TermsAcceptance, TermsPolicy, TermsVersionError},
};

const MIN_PASSWORD_LEN: usize = 8;
const VERIFY_EMAIL_SUBJECT: &str = "Verify your Lifemancloud account";
const EMAIL_SEND_FAILED_MESSAGE: &str =
    "Could not send the verification email. Please try signing up again in a few minutes.";

pub struct PrincipalSignupService {
    pub principal_repository: Arc<dyn PrincipalRepository>,
    pub password_hasher: Arc<dyn AuthPasswordHasher>,
    pub email_token_service: Arc<EmailTokenService>,
    pub email_sender: Arc<dyn EmailSender>,
    pub app_public_base_url: Option<String>,
    pub tenant: Tenant,
    /// None for tenants without Terms of Service. Then signup ignores `accepted_terms_version`.
    pub terms_policy: Option<TermsPolicy>,
}

fn parse_email(email: &str) -> Result<EmailAddress, SignupError> {
    EmailAddress::parse(email).map_err(|err| match err {
        EmailAddressError::Empty => SignupError::Validation("Email is required.".to_string()),
        EmailAddressError::Invalid => {
            SignupError::Validation("Enter a valid email address.".to_string())
        }
    })
}

fn validate_password(password: &str) -> Result<(), SignupError> {
    if password.len() < MIN_PASSWORD_LEN {
        return Err(SignupError::Validation(format!(
            "Password must be at least {MIN_PASSWORD_LEN} characters."
        )));
    }
    Ok(())
}

fn build_verify_link(base_url: &str, raw_token: &str) -> String {
    let base = base_url.trim_end_matches('/');
    format!("{base}/verify-email?token={raw_token}")
}

#[async_trait]
impl SignupService for PrincipalSignupService {
    async fn signup(&self, signup_req: &SignupCommand) -> Result<(), SignupError> {
        let email = parse_email(&signup_req.email)?;
        validate_password(&signup_req.password)?;
        let terms_acceptance = self.accept_terms(signup_req)?;

        let Some(base_url) = self.app_public_base_url.as_ref() else {
            tracing::error!(
                "APP_PUBLIC_BASE_URL is not configured; cannot send verification email"
            );
            return Err(SignupError::EmailSendFailed(
                EMAIL_SEND_FAILED_MESSAGE.to_string(),
            ));
        };

        let password_hash = self
            .password_hasher
            .hash_password(&signup_req.password)
            .map_err(|_| {
                SignupError::Validation(
                    "Could not create account. Please try again later.".to_string(),
                )
            })?;

        let user_id = self
            .principal_repository
            .create_user(
                email.as_str(),
                &password_hash,
                &self.tenant,
                false,
                terms_acceptance.as_ref(),
            )
            .await
            .map_err(|err| match err {
                CreateUserError::DuplicateUsername => SignupError::Validation(
                    "An account with this email already exists.".to_string(),
                ),
                CreateUserError::Database => SignupError::Validation(
                    "Could not create account. Please try again later.".to_string(),
                ),
            })?;

        let issue_result = self
            .email_token_service
            .issue(user_id, &self.tenant, EmailTokenPurpose::SignupVerify)
            .await;

        let raw_token = match issue_result {
            Ok(raw) => raw,
            Err(_) => {
                return Err(self.fail_after_insert(user_id).await);
            }
        };

        let link = build_verify_link(base_url, &raw_token);
        let body = format!(
            "Welcome to Lifemancloud.\n\nOpen this link to verify your email and activate your account:\n{link}\n\nIf you did not sign up, you can ignore this message."
        );
        let message = EmailMessage {
            to: email.clone(),
            subject: VERIFY_EMAIL_SUBJECT.to_string(),
            body,
        };

        if let Err(err) = self.email_sender.send(&message).await {
            tracing::error!("Signup verify email send failed: {err}");
            return Err(self.fail_after_insert(user_id).await);
        }

        Ok(())
    }
}

impl PrincipalSignupService {
    /// Returns the acceptance to store, or None when the tenant has no terms policy.
    fn accept_terms(
        &self,
        signup_req: &SignupCommand,
    ) -> Result<Option<TermsAcceptance>, SignupError> {
        let Some(policy) = self.terms_policy.as_ref() else {
            return Ok(None);
        };
        policy
            .check_accepted_version(signup_req.accepted_terms_version.as_deref())
            .map_err(|err| {
                tracing::error!("Terms acceptance check failed: {err}");
                let message = err.message().to_string();
                match err {
                    TermsVersionError::Missing => SignupError::Validation(message),
                    TermsVersionError::Outdated => SignupError::TermsOutdated(message),
                }
            })?;
        Ok(Some(TermsAcceptance {
            version: policy.current_version().to_string(),
            accepted_at: Utc::now().naive_utc(),
        }))
    }

    async fn fail_after_insert(&self, user_id: uuid::Uuid) -> SignupError {
        if self.rollback_signup(user_id).await {
            SignupError::EmailSendFailed(EMAIL_SEND_FAILED_MESSAGE.to_string())
        } else {
            SignupError::EmailSendFailed(
                "Could not complete signup. Please contact support or try again later.".to_string(),
            )
        }
    }

    /// Deletes tokens then the user. Returns true when the user row is gone.
    async fn rollback_signup(&self, user_id: uuid::Uuid) -> bool {
        if let Err(err) = self
            .email_token_service
            .repository
            .delete_all_for_user(user_id)
            .await
        {
            tracing::error!("Failed to delete signup tokens during rollback: {err:?}");
            return false;
        }
        if let Err(err) = self.principal_repository.delete_user_by_id(user_id).await {
            tracing::error!("Failed to delete signup user during rollback: {err:?}");
            return false;
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use async_trait::async_trait;
    use uuid::Uuid;

    use crate::domain::{
        auth_password_hasher::{AuthPasswordHasher, PasswordHashError},
        email_message::EmailMessage,
        email_sender::{EmailSendError, EmailSender},
        email_token::{EmailTokenError, EmailTokenRecord, NewEmailToken},
        email_token_purpose::EmailTokenPurpose,
        email_token_repository::EmailTokenRepository,
        email_token_service::EmailTokenService,
        opaque_token_hasher::{OpaqueTokenGenerator, OpaqueTokenHasher},
        principal::{CreateUserError, Principal, PrincipalRepository, PrincipalWriteError},
        signup_service::SignupError,
    };

    use super::*;

    struct StubRepository {
        duplicate: bool,
        last_username: Mutex<Option<String>>,
        last_active: Mutex<Option<bool>>,
        last_terms_acceptance: Mutex<Option<TermsAcceptance>>,
        created_ids: Mutex<Vec<Uuid>>,
        deleted_ids: Mutex<Vec<Uuid>>,
    }

    #[async_trait]
    impl PrincipalRepository for StubRepository {
        async fn get_principal(&self, _username: &str) -> Option<Box<dyn Principal>> {
            None
        }

        async fn get_principal_by_id(
            &self,
            _user_id: uuid::Uuid,
        ) -> Result<Option<Box<dyn Principal>>, crate::domain::principal::PrincipalReadError>
        {
            unreachable!("signup does not read users by id")
        }

        async fn create_user(
            &self,
            username: &str,
            _password_hash: &str,
            _tenant: &Tenant,
            active: bool,
            terms_acceptance: Option<&TermsAcceptance>,
        ) -> Result<Uuid, CreateUserError> {
            if self.duplicate {
                return Err(CreateUserError::DuplicateUsername);
            }
            *self.last_username.lock().unwrap() = Some(username.to_string());
            *self.last_active.lock().unwrap() = Some(active);
            *self.last_terms_acceptance.lock().unwrap() = terms_acceptance.cloned();
            let id = Uuid::new_v4();
            self.created_ids.lock().unwrap().push(id);
            Ok(id)
        }

        async fn update_password(
            &self,
            _user_id: Uuid,
            _password_hash: &str,
        ) -> Result<(), crate::domain::principal::UpdatePasswordError> {
            Ok(())
        }

        async fn is_active(
            &self,
            _user_id: Uuid,
        ) -> Result<bool, crate::domain::principal::UpdatePasswordError> {
            Ok(false)
        }

        async fn set_user_active_by_id(
            &self,
            _user_id: Uuid,
            _active: bool,
        ) -> Result<(), PrincipalWriteError> {
            Ok(())
        }

        async fn delete_user_by_id(&self, user_id: Uuid) -> Result<(), PrincipalWriteError> {
            self.deleted_ids.lock().unwrap().push(user_id);
            Ok(())
        }

        async fn record_terms_acceptance(
            &self,
            _user_id: uuid::Uuid,
            _acceptance: &crate::domain::terms_policy::TermsAcceptance,
        ) -> Result<(), crate::domain::principal::PrincipalWriteError> {
            Ok(())
        }
    }

    struct StubHasher;

    impl AuthPasswordHasher for StubHasher {
        fn hash_password(&self, _password: &str) -> Result<String, PasswordHashError> {
            Ok("hashed".to_string())
        }

        fn verify_password(&self, _password: &str, _hashed_password: &str) -> bool {
            true
        }
    }

    struct StubTokenHasher;

    impl OpaqueTokenHasher for StubTokenHasher {
        fn hash_token(&self, raw_token: &str) -> String {
            format!("hash:{raw_token}")
        }
    }

    struct FixedGenerator;

    impl OpaqueTokenGenerator for FixedGenerator {
        fn generate_raw_token(&self) -> String {
            "signup-raw-token".to_string()
        }
    }

    #[derive(Default)]
    struct StubTokenRepo {
        rows: Mutex<Vec<EmailTokenRecord>>,
    }

    #[async_trait]
    impl EmailTokenRepository for StubTokenRepo {
        async fn issue_replacing_unused(
            &self,
            token: NewEmailToken,
        ) -> Result<(), EmailTokenError> {
            self.rows.lock().unwrap().push(EmailTokenRecord {
                id: token.id,
                user_id: token.user_id,
                tenant: token.tenant,
                purpose: token.purpose,
                token_hash: token.token_hash,
                expires_at: token.expires_at,
                consumed_at: None,
                created_at: token.created_at,
            });
            Ok(())
        }

        async fn find_by_hash_and_purpose(
            &self,
            _token_hash: &str,
            _purpose: EmailTokenPurpose,
        ) -> Result<Option<EmailTokenRecord>, EmailTokenError> {
            Ok(None)
        }

        async fn mark_consumed(
            &self,
            _id: Uuid,
            _consumed_at: chrono::NaiveDateTime,
        ) -> Result<(), EmailTokenError> {
            Ok(())
        }

        async fn delete_all_for_user(&self, user_id: Uuid) -> Result<(), EmailTokenError> {
            self.rows
                .lock()
                .unwrap()
                .retain(|row| row.user_id != user_id);
            Ok(())
        }
    }

    struct RecordingSender {
        fail: bool,
        sent: Mutex<Vec<EmailMessage>>,
    }

    #[async_trait]
    impl EmailSender for RecordingSender {
        async fn send(&self, message: &EmailMessage) -> Result<(), EmailSendError> {
            if self.fail {
                return Err(EmailSendError::Provider("boom".to_string()));
            }
            self.sent.lock().unwrap().push(message.clone());
            Ok(())
        }
    }

    const CURRENT_TERMS_VERSION: &str = "2026-12-01";

    fn given_request(email: &str, password: &str) -> SignupCommand {
        SignupCommand {
            email: email.to_string(),
            password: password.to_string(),
            accepted_terms_version: Some(CURRENT_TERMS_VERSION.to_string()),
        }
    }

    fn given_service(
        duplicate: bool,
        fail_send: bool,
    ) -> (
        PrincipalSignupService,
        Arc<StubRepository>,
        Arc<RecordingSender>,
    ) {
        let principal_repository = Arc::new(StubRepository {
            duplicate,
            last_username: Mutex::new(None),
            last_active: Mutex::new(None),
            last_terms_acceptance: Mutex::new(None),
            created_ids: Mutex::new(Vec::new()),
            deleted_ids: Mutex::new(Vec::new()),
        });
        let email_sender = Arc::new(RecordingSender {
            fail: fail_send,
            sent: Mutex::new(Vec::new()),
        });
        let service = PrincipalSignupService {
            principal_repository: principal_repository.clone(),
            password_hasher: Arc::new(StubHasher),
            email_token_service: Arc::new(EmailTokenService {
                repository: Arc::new(StubTokenRepo::default()),
                hasher: Arc::new(StubTokenHasher),
                generator: Arc::new(FixedGenerator),
            }),
            email_sender: email_sender.clone(),
            app_public_base_url: Some("https://lifemancloud.com".to_string()),
            tenant: Tenant::new("lifemancloud"),
            terms_policy: Some(TermsPolicy::new(CURRENT_TERMS_VERSION)),
        };
        (service, principal_repository, email_sender)
    }

    #[tokio::test]
    async fn given_valid_signup_when_creating_user_then_sends_verify_email() {
        // Given
        let (service, principals, sender) = given_service(false, false);
        let req = given_request(" user@example.com ", "password123");

        // When
        service.signup(&req).await.expect("Signup should succeed");

        // Then
        assert_eq!(
            principals.last_active.lock().unwrap().as_ref(),
            Some(&false)
        );
        let sent = sender.sent.lock().unwrap();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].to.as_str(), "user@example.com");
        assert!(
            sent[0]
                .body
                .contains("https://lifemancloud.com/verify-email?token=signup-raw-token")
        );
        assert!(sent[0].subject.contains("Lifemancloud"));
        assert!(sent[0].body.contains("Lifemancloud"));
    }

    #[tokio::test]
    async fn given_send_failure_when_signing_up_then_rolls_back_user() {
        // Given
        let (service, principals, _) = given_service(false, true);
        let req = given_request("user@example.com", "password123");

        // When
        let result = service.signup(&req).await;

        // Then
        assert!(matches!(result, Err(SignupError::EmailSendFailed(_))));
        let created = principals.created_ids.lock().unwrap().clone();
        let deleted = principals.deleted_ids.lock().unwrap().clone();
        assert_eq!(created, deleted);
    }

    #[tokio::test]
    async fn given_duplicate_email_when_signing_up_then_returns_duplicate_error() {
        // Given
        let (service, _, _) = given_service(true, false);
        let req = given_request("user@example.com", "password123");

        // When
        let result = service.signup(&req).await;

        // Then
        assert_eq!(
            result.err(),
            Some(SignupError::Validation(
                "An account with this email already exists.".to_string()
            ))
        );
    }

    #[tokio::test]
    async fn given_invalid_email_when_signing_up_then_returns_validation_error() {
        // Given
        let (service, _, _) = given_service(false, false);
        let req = given_request("not-an-email", "password123");

        // When
        let result = service.signup(&req).await;

        // Then
        assert_eq!(
            result.err(),
            Some(SignupError::Validation(
                "Enter a valid email address.".to_string()
            ))
        );
    }

    #[tokio::test]
    async fn given_short_password_when_signing_up_then_returns_validation_error() {
        // Given
        let (service, _, _) = given_service(false, false);
        let req = given_request("user@example.com", "short");

        // When
        let result = service.signup(&req).await;

        // Then
        assert_eq!(
            result.err(),
            Some(SignupError::Validation(
                "Password must be at least 8 characters.".to_string()
            ))
        );
    }

    #[tokio::test]
    async fn given_current_terms_version_when_signing_up_then_stores_terms_acceptance() {
        // Given
        let (service, principals, _) = given_service(false, false);
        let req = given_request("user@example.com", "password123");

        // When
        service.signup(&req).await.expect("Signup should succeed");

        // Then
        let stored = principals.last_terms_acceptance.lock().unwrap().clone();
        let stored = stored.expect("terms acceptance should be stored");
        assert_eq!(stored.version, CURRENT_TERMS_VERSION);
    }

    #[tokio::test]
    async fn given_missing_terms_version_when_signing_up_then_rejects_without_user_or_email() {
        // Given
        let (service, principals, sender) = given_service(false, false);

        for accepted in [None, Some(""), Some("   ")] {
            let req = SignupCommand {
                accepted_terms_version: accepted.map(str::to_string),
                ..given_request("user@example.com", "password123")
            };

            // When
            let result = service.signup(&req).await;

            // Then
            assert_eq!(
                result.err(),
                Some(SignupError::Validation(
                    "You must accept the Terms of Service.".to_string()
                )),
                "accepted = {accepted:?}"
            );
        }
        assert!(principals.created_ids.lock().unwrap().is_empty());
        assert!(sender.sent.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn given_outdated_terms_version_when_signing_up_then_rejects_without_user() {
        // Given
        let (service, principals, sender) = given_service(false, false);
        let req = SignupCommand {
            accepted_terms_version: Some("2026-01-01".to_string()),
            ..given_request("user@example.com", "password123")
        };

        // When
        let result = service.signup(&req).await;

        // Then
        assert_eq!(
            result.err(),
            Some(SignupError::TermsOutdated(
                "The Terms of Service changed. Read and accept the current version.".to_string()
            ))
        );
        assert!(principals.created_ids.lock().unwrap().is_empty());
        assert!(sender.sent.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn given_no_terms_policy_when_signing_up_with_version_then_stores_no_acceptance() {
        // Given
        let (mut service, principals, _) = given_service(false, false);
        service.terms_policy = None;
        let req = given_request("user@example.com", "password123");

        // When
        service.signup(&req).await.expect("Signup should succeed");

        // Then
        assert_eq!(principals.created_ids.lock().unwrap().len(), 1);
        assert_eq!(*principals.last_terms_acceptance.lock().unwrap(), None);
    }
}
