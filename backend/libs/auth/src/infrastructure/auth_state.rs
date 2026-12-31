use std::sync::Arc;

use deadpool_diesel::sqlite::Pool;

use crate::domain::tenant::Tenant;
use crate::{
    application::{
        auth_use_cases::AuthUseCases, principal_login_service::PrincipalLoginService,
        principal_password_reset_service::PrincipalPasswordResetService,
        principal_signup_service::PrincipalSignupService,
        principal_terms_acceptance_service::PrincipalTermsAcceptanceService,
        principal_verify_email_service::PrincipalVerifyEmailService,
    },
    domain::account_email_reader::AccountEmailReader,
    domain::email_sender::EmailSender,
    domain::email_token_service::EmailTokenService,
    domain::jwt_secret::jwt_secret,
    domain::terms_acceptance_service::TermsAcceptanceService,
    domain::terms_document::TermsDocument,
    domain::terms_policy::TermsPolicy,
    infrastructure::{
        argon_password_hasher::ArgonPasswordHasher,
        auth_user_seeder::ensure_default_admin_user,
        db::run_migrations,
        email_config::EmailConfig,
        email_sender_factory::build_email_sender,
        email_token_orm_collection::EmailTokenOrmCollection,
        principal_orm_collection::PrincipalOrmCollection,
        sha256_token_hasher::{OsRngOpaqueTokenGenerator, Sha256TokenHasher},
    },
};

#[derive(Clone)]
pub struct AuthState {
    pub(crate) use_cases: Arc<AuthUseCases>,
    pub pool: Arc<Pool>,
    /// Outbound email port (log, capture, or Resend). Cloned into signup and password-reset use cases.
    pub(crate) email_sender: Arc<dyn EmailSender>,
    /// Public app base URL for email links (`APP_PUBLIC_BASE_URL`).
    #[allow(dead_code)]
    pub(crate) app_public_base_url: Option<String>,
}

impl AuthState {
    /// The configured outbound email adapter, for the emails of the tenant.
    pub fn email_sender(&self) -> Arc<dyn EmailSender> {
        self.email_sender.clone()
    }

    pub fn account_email_reader(&self) -> Arc<dyn AccountEmailReader> {
        Arc::new(PrincipalOrmCollection::new(self.pool.clone()))
    }
}

pub struct AuthStateBuilder {
    terms: Option<TermsDocument>,
}

impl AuthStateBuilder {
    pub fn new() -> Self {
        Self { terms: None }
    }

    /// Publishes the Terms, and makes signup, login, and Terms accept require their version.
    /// Tenants without Terms skip this.
    pub fn with_terms(mut self, terms: TermsDocument) -> Self {
        self.terms = Some(terms);
        self
    }

    /// Composes auth use cases, email tokens, and the configured email sender.
    ///
    /// ```text
    /// AuthStateBuilder::build
    ///         |
    ///         +--> jwt_secret / migrations / admin seed
    ///         |
    ///         +--> EmailConfig::from_env --> build_email_sender
    ///         |         |                         |
    ///         |         +-- log ----------------> LogOnlyEmailSender
    ///         |         +-- capture/file -------> CaptureFileEmailSender
    ///         |         +-- resend -------------> ResendEmailSender
    ///         |
    ///         +--> EmailTokenService (SHA-256 hasher + ORM)
    ///         |
    ///         +--> terms document? --yes--> TermsPolicy (its version)
    ///         |                    \--no---> None
    ///         |
    ///         +--> terms policy? --yes--> PrincipalTermsAcceptanceService
    ///         |                  \--no---> None (accept route gives 404)
    ///         |
    ///         +--> AuthUseCases { login (+ terms policy?), signup (+ terms policy?),
    ///         |                   verify_email, password_reset, terms_acceptance?,
    ///         |                   terms document? (none: GET /terms gives 404) }
    ///         |
    ///         +--> AuthState { use_cases, email_sender, app_public_base_url }
    /// ```
    pub async fn build(self, tenant: Tenant, pool: Arc<Pool>) -> anyhow::Result<AuthState> {
        jwt_secret()?;
        run_migrations(pool.as_ref()).await?;
        ensure_default_admin_user(&pool, &tenant).await?;
        let email_config = EmailConfig::from_env()?;
        let email_sender = build_email_sender(&email_config)?;
        let app_public_base_url = email_config.app_public_base_url;
        let principal_repository = Arc::new(PrincipalOrmCollection::new(pool.clone()));
        let password_hasher = Arc::new(ArgonPasswordHasher);
        let email_token_service = Arc::new(EmailTokenService {
            repository: Arc::new(EmailTokenOrmCollection::new(pool.clone())),
            hasher: Arc::new(Sha256TokenHasher),
            generator: Arc::new(OsRngOpaqueTokenGenerator),
        });
        let terms = self.terms.map(Arc::new);
        let terms_policy = terms
            .as_ref()
            .map(|terms| TermsPolicy::new(terms.version()));
        let terms_acceptance_service = terms_policy.clone().map(|policy| {
            Arc::new(PrincipalTermsAcceptanceService {
                principal_repository: principal_repository.clone(),
                policy,
            }) as Arc<dyn TermsAcceptanceService>
        });
        Ok(AuthState {
            use_cases: Arc::new(AuthUseCases::new(
                Arc::new(PrincipalLoginService {
                    principal_repository: principal_repository.clone(),
                    password_hasher: password_hasher.clone(),
                    tenant: tenant.clone(),
                    terms_policy: terms_policy.clone(),
                }),
                Arc::new(PrincipalSignupService {
                    principal_repository: principal_repository.clone(),
                    password_hasher: password_hasher.clone(),
                    email_token_service: email_token_service.clone(),
                    email_sender: email_sender.clone(),
                    app_public_base_url: app_public_base_url.clone(),
                    tenant: tenant.clone(),
                    terms_policy,
                }),
                Arc::new(PrincipalVerifyEmailService {
                    email_token_service: email_token_service.clone(),
                    principal_repository: principal_repository.clone(),
                }),
                Arc::new(PrincipalPasswordResetService {
                    principal_repository,
                    password_hasher,
                    email_token_service,
                    email_sender: email_sender.clone(),
                    app_public_base_url: app_public_base_url.clone(),
                    tenant: tenant.clone(),
                }),
                terms_acceptance_service,
                terms,
                tenant,
            )),
            pool,
            email_sender,
            app_public_base_url,
        })
    }
}

impl Default for AuthStateBuilder {
    fn default() -> Self {
        Self::new()
    }
}
