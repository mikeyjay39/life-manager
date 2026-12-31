mod application;
mod domain;
pub mod infrastructure;
mod router;
mod schema;

pub use domain::account_email_reader::AccountEmailReader;
pub use domain::email_message::EmailMessage;
pub use domain::email_sender::{EmailSendError, EmailSender};
pub use domain::email_token::{EmailTokenError, EmailTokenRecord, NewEmailToken};
pub use domain::email_token_purpose::EmailTokenPurpose;
pub use domain::email_token_repository::EmailTokenRepository;
pub use domain::email_token_service::EmailTokenService;
pub use domain::opaque_token_hasher::{OpaqueTokenGenerator, OpaqueTokenHasher};
pub use domain::principal::PrincipalReadError;
pub use domain::tenant::Tenant;
pub use domain::terms_document::{TermsDocument, TermsSection};
pub use infrastructure::auth_state::{AuthState, AuthStateBuilder};
pub use infrastructure::auth_user::AuthUser;
pub use infrastructure::email_token_orm_collection::EmailTokenOrmCollection;
pub use infrastructure::sha256_token_hasher::{OsRngOpaqueTokenGenerator, Sha256TokenHasher};
#[cfg(any(test, feature = "test-support"))]
pub use infrastructure::test_support;
pub use router::auth_router;
