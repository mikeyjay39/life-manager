use axum::{Json, extract::State};
use backend_utils::app_result::ApiResult;
use backend_utils::{AppError, AppResponse};

use crate::AuthState;
use crate::domain::signup_service::SignupError;
use crate::infrastructure::accepted_terms_error::AcceptedTermsError;
use crate::infrastructure::signup_api_types::{SignupRequestDto, SignupResponseDto};

/// Registers a new inactive user and sends a signup verify email.
///
/// ```text
/// +--------+     +------------------------+     +------------------------+
/// | Client |---->| PrincipalSignupService |---->| terms policy?          |
/// |        |     | (validate email/pw)    |     | -> version current?    |
/// +--------+     +------------------------+     +-----------+------------+
///                                                           |
///                  -- missing --> 400 validation_error      |
///                  -- outdated --> 400 terms_outdated       |
///                           -- ok / no policy ------------->+
///                                                           v
///                +---------------------------------+     +---------------+
///                | INSERT active=false             |---->| issue token   |
///                | tenant = mount                  |     | EmailSender   |
///                | terms_version/accepted_at (opt) |     +-------+-------+
///                +---------------------------------+             |
///                                              +-- send ok ----->+--> 201
///                                              +-- send fail --> rollback user --> 503
/// ```
pub async fn signup(
    State(auth_state): State<AuthState>,
    Json(req): Json<SignupRequestDto>,
) -> ApiResult<SignupResponseDto, AcceptedTermsError> {
    tracing::info!("Signup attempt for email: {}", req.email);

    auth_state
        .use_cases
        .signup_service
        .signup(&req.into_domain())
        .await
        .map_err(|err| match err {
            SignupError::Validation(msg) => AppError::Validation(msg).into(),
            SignupError::TermsOutdated(msg) => AcceptedTermsError::Outdated(msg),
            SignupError::EmailSendFailed(msg) => AppError::ServiceUnavailable(msg).into(),
        })?;

    Ok(AppResponse::created(SignupResponseDto::registered())?)
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Once};

    use axum::Json;

    use super::*;
    use crate::domain::tenant::Tenant;
    use crate::{
        AuthStateBuilder,
        application::{
            principal_login_service::PrincipalLoginService,
            principal_signup_service::PrincipalSignupService,
            principal_verify_email_service::PrincipalVerifyEmailService,
        },
        domain::{
            email_token_service::EmailTokenService,
            password_reset_confirmation::PasswordResetConfirmation,
            password_reset_service::PasswordResetService,
            principal::{
                CreateUserError, Principal, PrincipalRepository, PrincipalWriteError,
                UpdatePasswordError,
            },
            terms_document::tests::given_terms_document,
            terms_policy::TermsPolicy,
        },
        infrastructure::{
            argon_password_hasher::ArgonPasswordHasher,
            db::test_pool,
            email_token_orm_collection::EmailTokenOrmCollection,
            log_only_email_sender::LogOnlyEmailSender,
            principal_orm_collection::PrincipalOrmCollection,
            sha256_token_hasher::{OsRngOpaqueTokenGenerator, Sha256TokenHasher},
        },
    };

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("JWT_SECRET", "test-secret");
            std::env::set_var("ADMIN_USERNAME", "admin");
            std::env::set_var("ADMIN_PASSWORD", "password");
            std::env::set_var("APP_PUBLIC_BASE_URL", "http://localhost:8081");
        });
    }

    const CURRENT_TERMS_VERSION: &str = "2026-12-01";

    async fn given_auth_state(tenant: &str) -> AuthState {
        AuthStateBuilder::new()
            .build(Tenant::new(tenant), test_pool())
            .await
            .expect("build auth state")
    }

    #[tokio::test]
    async fn given_valid_signup_when_creating_user_then_returns_created() {
        init_test_env();
        // Given
        let auth_state = given_auth_state("lifemancloud").await;
        let req = SignupRequestDto {
            email: "new-user@example.com".to_string(),
            password: "password123".to_string(),
            accepted_terms_version: None,
        };

        // When
        let response = signup(State(auth_state), Json(req))
            .await
            .expect("Signup should succeed");

        // Then
        assert!(response.data.message.contains("Check your email"));
    }

    #[tokio::test]
    async fn given_terms_policy_and_no_version_when_signing_up_then_returns_validation_error() {
        init_test_env();
        // Given
        let auth_state = AuthStateBuilder::new()
            .with_terms(given_terms_document(CURRENT_TERMS_VERSION))
            .build(Tenant::new("lifemancloud"), test_pool())
            .await
            .expect("build auth state");
        let req = SignupRequestDto {
            email: "no-terms@example.com".to_string(),
            password: "password123".to_string(),
            accepted_terms_version: None,
        };

        // When
        let result = signup(State(auth_state), Json(req)).await;

        // Then
        assert!(matches!(
            result,
            Err(AcceptedTermsError::App(AppError::Validation(message)))
                if message == "You must accept the Terms of Service."
        ));
    }

    #[tokio::test]
    async fn given_outdated_version_when_signing_up_then_returns_terms_outdated() {
        init_test_env();
        // Given
        let auth_state = AuthStateBuilder::new()
            .with_terms(given_terms_document(CURRENT_TERMS_VERSION))
            .build(Tenant::new("lifemancloud"), test_pool())
            .await
            .expect("build auth state");
        let req = SignupRequestDto {
            email: "old-terms@example.com".to_string(),
            password: "password123".to_string(),
            accepted_terms_version: Some("2026-01-01".to_string()),
        };

        // When
        let result = signup(State(auth_state), Json(req)).await;

        // Then
        assert!(matches!(result, Err(AcceptedTermsError::Outdated(_))));
    }

    #[derive(Clone)]
    struct DuplicateRepository;

    #[async_trait::async_trait]
    impl PrincipalRepository for DuplicateRepository {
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
            _username: &str,
            _password_hash: &str,
            _tenant: &Tenant,
            _active: bool,
            _terms_acceptance: Option<&crate::domain::terms_policy::TermsAcceptance>,
        ) -> Result<uuid::Uuid, CreateUserError> {
            Err(CreateUserError::DuplicateUsername)
        }

        async fn update_password(
            &self,
            _user_id: uuid::Uuid,
            _password_hash: &str,
        ) -> Result<(), UpdatePasswordError> {
            Ok(())
        }

        async fn is_active(&self, _user_id: uuid::Uuid) -> Result<bool, UpdatePasswordError> {
            Ok(true)
        }

        async fn set_user_active_by_id(
            &self,
            _user_id: uuid::Uuid,
            _active: bool,
        ) -> Result<(), PrincipalWriteError> {
            Ok(())
        }

        async fn delete_user_by_id(&self, _user_id: uuid::Uuid) -> Result<(), PrincipalWriteError> {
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

    struct UnusedPasswordResetService;

    #[async_trait::async_trait]
    impl PasswordResetService for UnusedPasswordResetService {
        async fn request_reset(&self, _email: &str) -> Result<(), String> {
            unreachable!("signup tests do not call password reset")
        }

        async fn confirm_reset(
            &self,
            _confirmation: &PasswordResetConfirmation,
        ) -> Result<(), String> {
            unreachable!("signup tests do not call password reset")
        }
    }

    #[tokio::test]
    async fn given_duplicate_email_when_signing_up_then_returns_validation_error() {
        init_test_env();
        // Given
        let pool = test_pool();
        let email_token_service = Arc::new(EmailTokenService {
            repository: Arc::new(EmailTokenOrmCollection::new(pool.clone())),
            hasher: Arc::new(Sha256TokenHasher),
            generator: Arc::new(OsRngOpaqueTokenGenerator),
        });
        let email_sender: Arc<dyn crate::domain::email_sender::EmailSender> =
            Arc::new(LogOnlyEmailSender);
        let auth_state = AuthState {
            use_cases: Arc::new(crate::application::auth_use_cases::AuthUseCases::new(
                Arc::new(PrincipalLoginService {
                    principal_repository: Arc::new(PrincipalOrmCollection::new(pool.clone())),
                    password_hasher: Arc::new(ArgonPasswordHasher),
                    tenant: Tenant::new("lifemancloud"),
                    terms_policy: Some(TermsPolicy::new(CURRENT_TERMS_VERSION)),
                }),
                Arc::new(PrincipalSignupService {
                    principal_repository: Arc::new(DuplicateRepository),
                    password_hasher: Arc::new(ArgonPasswordHasher),
                    email_token_service: email_token_service.clone(),
                    email_sender: email_sender.clone(),
                    app_public_base_url: Some("http://localhost:8081".to_string()),
                    tenant: Tenant::new("lifemancloud"),
                    terms_policy: Some(TermsPolicy::new(CURRENT_TERMS_VERSION)),
                }),
                Arc::new(PrincipalVerifyEmailService {
                    email_token_service,
                    principal_repository: Arc::new(PrincipalOrmCollection::new(pool.clone())),
                }),
                Arc::new(UnusedPasswordResetService),
                None,
                None,
                Tenant::new("lifemancloud"),
            )),
            pool,
            email_sender,
            app_public_base_url: Some("http://localhost:8081".to_string()),
        };
        let req = SignupRequestDto {
            email: "existing@example.com".to_string(),
            password: "password123".to_string(),
            accepted_terms_version: Some(CURRENT_TERMS_VERSION.to_string()),
        };

        // When
        let result = signup(State(auth_state), Json(req)).await;

        // Then
        assert!(result.is_err());
    }
}
