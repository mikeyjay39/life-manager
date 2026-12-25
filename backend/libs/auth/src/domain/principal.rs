use async_trait::async_trait;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::domain::tenant::Tenant;
use crate::domain::terms_policy::TermsAcceptance;

/**
 * Represents the authenticated user in the system.
 */
pub trait Principal: Sync + Send {
    fn user_id(&self) -> Uuid;
    fn tenant(&self) -> Tenant;
    fn password_hash(&self) -> &str;
    /// The Terms version the user accepted. None when the user never accepted Terms.
    fn terms_version(&self) -> Option<&str>;

    /// Changes when the password or the accepted Terms version changes. The password hash is an
    /// argon2 PHC string with a random salt, so this digest gives nothing to brute-force.
    fn credential_fingerprint(&self) -> String {
        let mut hasher = Sha256::new();
        hasher.update(self.password_hash().as_bytes());
        hasher.update(b"\n");
        hasher.update(self.terms_version().unwrap_or_default().as_bytes());
        format!("{:x}", hasher.finalize())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CreateUserError {
    DuplicateUsername,
    Database,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UpdatePasswordError {
    NotFound,
    Database,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PrincipalReadError {
    Database,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PrincipalWriteError {
    NotFound,
    Database,
}

/**
 * Port for principal repository operations.
 */
#[async_trait]
pub trait PrincipalRepository: Sync + Send {
    async fn get_principal(&self, username: &str) -> Option<Box<dyn Principal>>;

    /// The active user with this id. `Ok(None)` when no active user has the id.
    async fn get_principal_by_id(
        &self,
        user_id: Uuid,
    ) -> Result<Option<Box<dyn Principal>>, PrincipalReadError>;

    /// Inserts a user and returns the new user id.
    /// `terms_acceptance` is None for tenants without a terms policy.
    async fn create_user(
        &self,
        username: &str,
        password_hash: &str,
        tenant: &Tenant,
        active: bool,
        terms_acceptance: Option<&TermsAcceptance>,
    ) -> Result<Uuid, CreateUserError>;

    /// Replace the password hash for a user id. Does not change `active`.
    async fn update_password(
        &self,
        user_id: Uuid,
        password_hash: &str,
    ) -> Result<(), UpdatePasswordError>;

    /// True when a user row exists and `active` is true.
    async fn is_active(&self, user_id: Uuid) -> Result<bool, UpdatePasswordError>;

    /// Sets `active` for a user by id.
    async fn set_user_active_by_id(
        &self,
        user_id: Uuid,
        active: bool,
    ) -> Result<(), PrincipalWriteError>;

    /// Deletes a user by id. Callers must remove dependent rows first.
    async fn delete_user_by_id(&self, user_id: Uuid) -> Result<(), PrincipalWriteError>;

    /// Sets terms_version and terms_accepted_at for a user id.
    async fn record_terms_acceptance(
        &self,
        user_id: Uuid,
        acceptance: &TermsAcceptance,
    ) -> Result<(), PrincipalWriteError>;
}

#[cfg(test)]
#[derive(Debug, Clone)]
pub(crate) struct TestPrincipal {
    pub user_id: Uuid,
    pub tenant: Tenant,
    pub password_hash: String,
    pub terms_version: Option<String>,
}

#[cfg(test)]
impl TestPrincipal {
    /// A user of `tenant` with no accepted Terms.
    pub fn new(tenant: &str) -> Self {
        Self {
            user_id: Uuid::new_v4(),
            tenant: Tenant::new(tenant),
            password_hash: "hash".to_string(),
            terms_version: None,
        }
    }
}

#[cfg(test)]
impl Principal for TestPrincipal {
    fn user_id(&self) -> Uuid {
        self.user_id
    }

    fn tenant(&self) -> Tenant {
        self.tenant.clone()
    }

    fn password_hash(&self) -> &str {
        &self.password_hash
    }

    fn terms_version(&self) -> Option<&str> {
        self.terms_version.as_deref()
    }
}
