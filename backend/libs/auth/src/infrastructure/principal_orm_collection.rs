use std::sync::Arc;

use async_trait::async_trait;
use backend_utils::EmailAddress;
use chrono::Utc;
use deadpool_diesel::sqlite::Pool;
use diesel::{ExpressionMethods, OptionalExtension, QueryDsl, RunQueryDsl, SelectableHelper};
use uuid::Uuid;

use crate::domain::tenant::Tenant;
use crate::{
    domain::{
        account_email_reader::AccountEmailReader,
        principal::{
            CreateUserError, Principal, PrincipalReadError, PrincipalRepository,
            PrincipalWriteError, UpdatePasswordError,
        },
        terms_policy::TermsAcceptance,
    },
    infrastructure::auth_user_entity::{AuthUserEntity, NewAuthUserEntity},
    schema::auth_users,
};

#[derive(Clone)]
pub struct PrincipalOrmCollection {
    pub pool: Arc<Pool>,
}

impl PrincipalOrmCollection {
    pub fn new(pool: Arc<Pool>) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl PrincipalRepository for PrincipalOrmCollection {
    async fn get_principal(&self, username: &str) -> Option<Box<dyn Principal>> {
        let conn = match self.pool.get().await {
            Ok(conn) => conn,
            Err(e) => {
                tracing::error!("Failed to get database connection from pool: {}", e);
                return None;
            }
        };

        let username_for_query = username.to_string();
        let result = conn
            .interact(move |conn| {
                auth_users::table
                    .filter(auth_users::username.eq(username_for_query))
                    .filter(auth_users::active.eq(true))
                    .select(AuthUserEntity::as_select())
                    .get_result(conn)
            })
            .await;

        return match result {
            Ok(r) => match r {
                Ok(entity) => Some(Box::new(entity)),
                Err(_) => {
                    tracing::warn!("No active user found with username: {}", username);
                    None
                }
            },
            Err(e) => {
                tracing::error!("Database error: {}", e);
                None
            }
        };
    }

    async fn get_principal_by_id(
        &self,
        user_id: Uuid,
    ) -> Result<Option<Box<dyn Principal>>, PrincipalReadError> {
        let user_id_str = user_id.to_string();
        let conn = self.pool.get().await.map_err(|e| {
            tracing::error!("Failed to get database connection from pool: {}", e);
            PrincipalReadError::Database
        })?;

        let entity = conn
            .interact(move |conn| {
                auth_users::table
                    .filter(auth_users::id.eq(user_id_str))
                    .filter(auth_users::active.eq(true))
                    .select(AuthUserEntity::as_select())
                    .first(conn)
                    .optional()
            })
            .await
            .map_err(|e| {
                tracing::error!("Database interact error: {}", e);
                PrincipalReadError::Database
            })?
            .map_err(|e| {
                tracing::error!("Failed to read user {user_id}: {}", e);
                PrincipalReadError::Database
            })?;

        Ok(entity.map(|entity| Box::new(entity) as Box<dyn Principal>))
    }

    async fn create_user(
        &self,
        username: &str,
        password_hash: &str,
        tenant: &Tenant,
        active: bool,
        terms_acceptance: Option<&TermsAcceptance>,
    ) -> Result<Uuid, CreateUserError> {
        let user_id = Uuid::new_v4();
        let new_user = NewAuthUserEntity {
            id: user_id.to_string(),
            username: username.to_string(),
            password_hash: password_hash.to_string(),
            tenant: tenant.as_str().to_owned(),
            active,
            created_at: Utc::now().naive_utc(),
            terms_version: terms_acceptance.map(|terms| terms.version.clone()),
            terms_accepted_at: terms_acceptance.map(|terms| terms.accepted_at),
        };

        let conn = self.pool.get().await.map_err(|e| {
            tracing::error!("Failed to get database connection from pool: {}", e);
            CreateUserError::Database
        })?;

        let result = conn
            .interact(move |conn| {
                diesel::insert_into(auth_users::table)
                    .values(&new_user)
                    .execute(conn)
            })
            .await
            .map_err(|e| {
                tracing::error!("Database interact error: {}", e);
                CreateUserError::Database
            })?;

        match result {
            Ok(_) => Ok(user_id),
            Err(diesel::result::Error::DatabaseError(
                diesel::result::DatabaseErrorKind::UniqueViolation,
                _,
            )) => Err(CreateUserError::DuplicateUsername),
            Err(e) => {
                tracing::error!("Failed to insert auth user: {}", e);
                Err(CreateUserError::Database)
            }
        }
    }

    async fn update_password(
        &self,
        user_id: Uuid,
        password_hash: &str,
    ) -> Result<(), UpdatePasswordError> {
        let password_hash = password_hash.to_string();
        let user_id_str = user_id.to_string();

        let conn = self.pool.get().await.map_err(|e| {
            tracing::error!("Failed to get database connection from pool: {}", e);
            UpdatePasswordError::Database
        })?;

        let rows = conn
            .interact(move |conn| {
                diesel::update(auth_users::table.filter(auth_users::id.eq(user_id_str)))
                    .set(auth_users::password_hash.eq(password_hash))
                    .execute(conn)
            })
            .await
            .map_err(|e| {
                tracing::error!("Database interact error: {}", e);
                UpdatePasswordError::Database
            })?
            .map_err(|e| {
                tracing::error!("Failed to update password hash: {}", e);
                UpdatePasswordError::Database
            })?;

        if rows == 0 {
            return Err(UpdatePasswordError::NotFound);
        }
        Ok(())
    }

    async fn is_active(&self, user_id: Uuid) -> Result<bool, UpdatePasswordError> {
        let user_id_str = user_id.to_string();
        let conn = self.pool.get().await.map_err(|e| {
            tracing::error!("Failed to get database connection from pool: {}", e);
            UpdatePasswordError::Database
        })?;

        let active = conn
            .interact(move |conn| {
                auth_users::table
                    .filter(auth_users::id.eq(user_id_str))
                    .select(auth_users::active)
                    .first::<bool>(conn)
                    .optional()
            })
            .await
            .map_err(|e| {
                tracing::error!("Database interact error: {}", e);
                UpdatePasswordError::Database
            })?
            .map_err(|e| {
                tracing::error!("Failed to read user active flag: {}", e);
                UpdatePasswordError::Database
            })?;

        Ok(active.unwrap_or(false))
    }

    async fn set_user_active_by_id(
        &self,
        user_id: Uuid,
        active: bool,
    ) -> Result<(), PrincipalWriteError> {
        let user_id = user_id.to_string();
        let conn = self.pool.get().await.map_err(|e| {
            tracing::error!("Failed to get database connection from pool: {}", e);
            PrincipalWriteError::Database
        })?;

        let updated = conn
            .interact(move |conn| {
                diesel::update(auth_users::table.filter(auth_users::id.eq(user_id)))
                    .set(auth_users::active.eq(active))
                    .execute(conn)
            })
            .await
            .map_err(|e| {
                tracing::error!("Database interact error: {}", e);
                PrincipalWriteError::Database
            })?
            .map_err(|e| {
                tracing::error!("Failed to update auth user active flag: {}", e);
                PrincipalWriteError::Database
            })?;

        if updated == 0 {
            return Err(PrincipalWriteError::NotFound);
        }
        Ok(())
    }

    async fn delete_user_by_id(&self, user_id: Uuid) -> Result<(), PrincipalWriteError> {
        let user_id = user_id.to_string();
        let conn = self.pool.get().await.map_err(|e| {
            tracing::error!("Failed to get database connection from pool: {}", e);
            PrincipalWriteError::Database
        })?;

        let deleted = conn
            .interact(move |conn| {
                diesel::delete(auth_users::table.filter(auth_users::id.eq(user_id))).execute(conn)
            })
            .await
            .map_err(|e| {
                tracing::error!("Database interact error: {}", e);
                PrincipalWriteError::Database
            })?
            .map_err(|e| {
                tracing::error!("Failed to delete auth user: {}", e);
                PrincipalWriteError::Database
            })?;

        if deleted == 0 {
            return Err(PrincipalWriteError::NotFound);
        }
        Ok(())
    }

    async fn record_terms_acceptance(
        &self,
        user_id: Uuid,
        acceptance: &TermsAcceptance,
    ) -> Result<(), PrincipalWriteError> {
        let user_id = user_id.to_string();
        let version = acceptance.version.clone();
        let accepted_at = acceptance.accepted_at;
        let conn = self.pool.get().await.map_err(|e| {
            tracing::error!("Failed to get database connection from pool: {}", e);
            PrincipalWriteError::Database
        })?;

        let user_id_clone = user_id.clone();

        let updated = conn
            .interact(move |conn| {
                diesel::update(auth_users::table.filter(auth_users::id.eq(user_id)))
                    .set((
                        auth_users::terms_version.eq(Some(version)),
                        auth_users::terms_accepted_at.eq(Some(accepted_at)),
                    ))
                    .execute(conn)
            })
            .await
            .map_err(|e| {
                tracing::error!("Database interact error: {}", e);
                PrincipalWriteError::Database
            })?
            .map_err(|e| {
                tracing::error!("Failed to record terms acceptance: {}", e);
                PrincipalWriteError::Database
            })?;

        if updated == 0 {
            tracing::error!(
                "Failed to record terms acceptance for user {}: user not found",
                user_id_clone
            );
            return Err(PrincipalWriteError::NotFound);
        }
        Ok(())
    }
}

#[async_trait]
impl AccountEmailReader for PrincipalOrmCollection {
    async fn email_of(&self, user_id: Uuid) -> Result<Option<EmailAddress>, PrincipalReadError> {
        let user_id = user_id.to_string();
        let conn = self.pool.get().await.map_err(|e| {
            tracing::error!("Failed to get database connection from pool: {}", e);
            PrincipalReadError::Database
        })?;

        let username = conn
            .interact(move |conn| {
                auth_users::table
                    .filter(auth_users::id.eq(user_id))
                    .filter(auth_users::active.eq(true))
                    .select(auth_users::username)
                    .first::<String>(conn)
                    .optional()
            })
            .await
            .map_err(|e| {
                tracing::error!("Database interact error: {}", e);
                PrincipalReadError::Database
            })?
            .map_err(|e| {
                tracing::error!("Failed to read the account name: {}", e);
                PrincipalReadError::Database
            })?;

        // An account name such as `admin` is not an address, so there is no email.
        Ok(username.and_then(|name| EmailAddress::parse(&name).ok()))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Once;

    use crate::{
        domain::principal::PrincipalRepository,
        infrastructure::{
            auth_user_seeder::ensure_default_admin_user,
            db::{fresh_test_pool, run_migrations},
            test_support::{insert_auth_user, set_user_active},
        },
    };

    use super::*;

    fn init_test_env() {
        static INIT: Once = Once::new();
        INIT.call_once(|| unsafe {
            std::env::set_var("ADMIN_USERNAME", "admin");
            std::env::set_var("ADMIN_PASSWORD", "password");
        });
    }

    #[tokio::test]
    async fn given_seeded_admin_when_getting_principal_then_returns_user() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        ensure_default_admin_user(&pool, &Tenant::new("lifemancloud"))
            .await
            .expect("seed admin");
        let repository = PrincipalOrmCollection::new(pool);

        // When
        let principal = repository
            .get_principal("admin")
            .await
            .expect("Seeded admin should exist");

        // Then
        assert_eq!(principal.tenant(), Tenant::new("lifemancloud"));
        assert!(!principal.password_hash().is_empty());
    }

    #[tokio::test]
    async fn given_unknown_username_when_getting_principal_then_returns_none() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        ensure_default_admin_user(&pool, &Tenant::new("lifemancloud"))
            .await
            .expect("seed admin");
        let repository = PrincipalOrmCollection::new(pool);

        // When
        let principal = repository.get_principal("nobody").await;

        // Then
        assert!(principal.is_none());
    }

    #[tokio::test]
    async fn given_inactive_user_when_getting_principal_then_returns_none() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        insert_auth_user(&pool, "inactive", "password", "lifemancloud", false)
            .await
            .expect("insert user");
        let repository = PrincipalOrmCollection::new(pool);

        // When
        let principal = repository.get_principal("inactive").await;

        // Then
        assert!(principal.is_none());
    }

    #[tokio::test]
    async fn given_deactivated_admin_when_getting_principal_then_returns_none() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        ensure_default_admin_user(&pool, &Tenant::new("lifemancloud"))
            .await
            .expect("seed admin");
        set_user_active(&pool, "admin", false)
            .await
            .expect("deactivate admin");
        let repository = PrincipalOrmCollection::new(pool);

        // When
        let principal = repository.get_principal("admin").await;

        // Then
        assert!(principal.is_none());
    }

    #[tokio::test]
    async fn given_active_user_when_getting_principal_by_id_then_returns_user() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let user_id = insert_auth_user(&pool, "user@example.com", "password", "lifemancloud", true)
            .await
            .expect("insert user");
        let repository = PrincipalOrmCollection::new(pool);

        // When
        let principal = repository
            .get_principal_by_id(user_id)
            .await
            .expect("read user")
            .expect("Active user should exist");

        // Then
        assert_eq!(principal.user_id(), user_id);
        assert_eq!(principal.tenant(), Tenant::new("lifemancloud"));
    }

    #[tokio::test]
    async fn given_inactive_user_when_getting_principal_by_id_then_returns_none() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let user_id = insert_auth_user(&pool, "inactive", "password", "lifemancloud", false)
            .await
            .expect("insert user");
        let repository = PrincipalOrmCollection::new(pool);

        // When
        let principal = repository.get_principal_by_id(user_id).await;

        // Then
        assert!(matches!(principal, Ok(None)));
    }

    #[tokio::test]
    async fn given_accounts_when_reading_email_then_only_active_email_names_have_one() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let mut user_ids = Vec::new();
        for (name, active) in [
            ("user@example.com", true),
            ("gone@example.com", false),
            ("admin-name", true),
        ] {
            let user_id = insert_auth_user(&pool, name, "password", "lifemancloud", active)
                .await
                .expect("insert user");
            user_ids.push(user_id);
        }
        user_ids.push(Uuid::new_v4());
        let reader = PrincipalOrmCollection::new(pool);

        // When
        let mut emails = Vec::new();
        for user_id in user_ids {
            emails.push(reader.email_of(user_id).await.expect("read email"));
        }

        // Then
        let active = EmailAddress::parse("user@example.com").ok();
        assert_eq!(emails, [active, None, None, None]);
    }

    #[tokio::test]
    async fn given_unknown_user_id_when_getting_principal_by_id_then_returns_none() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let repository = PrincipalOrmCollection::new(pool);

        // When
        let principal = repository.get_principal_by_id(Uuid::new_v4()).await;

        // Then
        assert!(matches!(principal, Ok(None)));
    }

    #[tokio::test]
    async fn given_new_user_when_creating_user_then_inserts_inactive_row() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let repository = PrincipalOrmCollection::new(pool.clone());

        // When
        repository
            .create_user(
                "signup@example.com",
                "hashed-password",
                &Tenant::new("lifemancloud"),
                false,
                None,
            )
            .await
            .expect("create_user should succeed");

        // Then
        let principal = repository.get_principal("signup@example.com").await;
        assert!(principal.is_none());

        set_user_active(&pool, "signup@example.com", true)
            .await
            .expect("activate user");
        let principal = repository
            .get_principal("signup@example.com")
            .await
            .expect("activated user should exist");
        assert_eq!(principal.tenant(), Tenant::new("lifemancloud"));
    }

    #[tokio::test]
    async fn given_terms_acceptance_when_creating_user_then_stores_version_and_time() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let repository = PrincipalOrmCollection::new(pool.clone());
        let accepted_at = chrono::NaiveDate::from_ymd_opt(2026, 12, 1)
            .and_then(|date| date.and_hms_opt(10, 0, 0))
            .expect("valid date");
        let terms = TermsAcceptance {
            version: "2026-12-01".to_string(),
            accepted_at,
        };

        // When
        repository
            .create_user(
                "terms@example.com",
                "hashed-password",
                &Tenant::new("lifemancloud"),
                false,
                Some(&terms),
            )
            .await
            .expect("create_user should succeed");

        // Then
        let stored =
            crate::infrastructure::test_support::get_terms_acceptance(&pool, "terms@example.com")
                .await
                .expect("read terms");
        assert_eq!(stored, (Some("2026-12-01".to_string()), Some(accepted_at)));
    }

    #[tokio::test]
    async fn given_existing_user_when_recording_terms_acceptance_then_stores_version_and_time() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let user_id = insert_auth_user(&pool, "accept@example.com", "pw", "lifemancloud", true)
            .await
            .expect("insert user");
        let repository = PrincipalOrmCollection::new(pool.clone());
        let accepted_at = chrono::NaiveDate::from_ymd_opt(2026, 12, 1)
            .and_then(|date| date.and_hms_opt(10, 0, 0))
            .expect("valid date");
        let terms = TermsAcceptance {
            version: "2026-12-01".to_string(),
            accepted_at,
        };

        // When
        repository
            .record_terms_acceptance(user_id, &terms)
            .await
            .expect("record terms acceptance");

        // Then
        let stored =
            crate::infrastructure::test_support::get_terms_acceptance(&pool, "accept@example.com")
                .await
                .expect("read terms");
        assert_eq!(stored, (Some("2026-12-01".to_string()), Some(accepted_at)));
        let principal = repository
            .get_principal("accept@example.com")
            .await
            .expect("user should exist");
        assert_eq!(principal.terms_version(), Some("2026-12-01"));
    }

    #[tokio::test]
    async fn given_unknown_user_id_when_recording_terms_acceptance_then_returns_not_found() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let repository = PrincipalOrmCollection::new(pool);
        let terms = TermsAcceptance {
            version: "2026-12-01".to_string(),
            accepted_at: Utc::now().naive_utc(),
        };

        // When
        let result = repository
            .record_terms_acceptance(Uuid::new_v4(), &terms)
            .await;

        // Then
        assert_eq!(result, Err(PrincipalWriteError::NotFound));
    }

    #[tokio::test]
    async fn given_duplicate_username_when_creating_user_then_returns_duplicate_error() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        insert_auth_user(&pool, "dup@example.com", "password", "lifemancloud", false)
            .await
            .expect("insert user");
        let repository = PrincipalOrmCollection::new(pool);

        // When
        let result = repository
            .create_user(
                "dup@example.com",
                "other-hash",
                &Tenant::new("lifemancloud"),
                false,
                None,
            )
            .await;

        // Then
        assert_eq!(
            result,
            Err(crate::domain::principal::CreateUserError::DuplicateUsername)
        );
    }

    #[tokio::test]
    async fn given_existing_user_when_updating_password_then_hash_changes() {
        init_test_env();
        // Given
        let pool = fresh_test_pool();
        run_migrations(pool.as_ref()).await.expect("run migrations");
        let user_id =
            insert_auth_user(&pool, "pw@example.com", "oldpassword", "lifemancloud", true)
                .await
                .expect("insert user");
        let repository = PrincipalOrmCollection::new(pool.clone());
        let before =
            crate::infrastructure::test_support::get_password_hash(&pool, "pw@example.com")
                .await
                .expect("hash before");

        // When
        repository
            .update_password(user_id, "new-hash-value")
            .await
            .expect("update password");

        // Then
        let after = crate::infrastructure::test_support::get_password_hash(&pool, "pw@example.com")
            .await
            .expect("hash after");
        assert_ne!(before, after);
        assert_eq!(after, "new-hash-value");
    }
}
