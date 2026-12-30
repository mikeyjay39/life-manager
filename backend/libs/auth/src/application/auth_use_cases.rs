use std::sync::Arc;

use crate::domain::tenant::Tenant;
use crate::domain::{
    login_service::LoginService, password_reset_service::PasswordResetService,
    signup_service::SignupService, terms_acceptance_service::TermsAcceptanceService,
    terms_document::TermsDocument, verify_email_service::VerifyEmailService,
};

#[derive(Clone)]
pub struct AuthUseCases {
    pub login_service: Arc<dyn LoginService>,
    pub signup_service: Arc<dyn SignupService>,
    pub verify_email_service: Arc<dyn VerifyEmailService>,
    pub password_reset_service: Arc<dyn PasswordResetService>,
    /// None for tenants without Terms of Service. Then the accept route gives 404.
    pub terms_acceptance_service: Option<Arc<dyn TermsAcceptanceService>>,
    /// None for tenants without Terms of Service. Then GET /terms gives 404.
    pub terms: Option<Arc<TermsDocument>>,
    pub tenant: Tenant,
}

impl AuthUseCases {
    pub fn new(
        login_service: Arc<dyn LoginService>,
        signup_service: Arc<dyn SignupService>,
        verify_email_service: Arc<dyn VerifyEmailService>,
        password_reset_service: Arc<dyn PasswordResetService>,
        terms_acceptance_service: Option<Arc<dyn TermsAcceptanceService>>,
        terms: Option<Arc<TermsDocument>>,
        tenant: Tenant,
    ) -> Self {
        AuthUseCases {
            login_service,
            signup_service,
            verify_email_service,
            password_reset_service,
            terms_acceptance_service,
            terms,
            tenant,
        }
    }
}
