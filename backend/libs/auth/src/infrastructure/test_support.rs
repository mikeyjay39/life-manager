//! Helpers for integration tests in `backend/tests/` and auth unit tests.
//!
//! Compile-time guard: this module is only built when `cfg(test)` (auth unit tests)
//! or the `test-support` feature is enabled. The production `auth` dependency must
//! omit that feature so these helpers are not in the release binary.

use std::sync::Arc;

use anyhow::Context;
use chrono::{NaiveDateTime, Utc};
use deadpool_diesel::sqlite::Pool;
use diesel::{ExpressionMethods, OptionalExtension, QueryDsl, RunQueryDsl, SelectableHelper};
use uuid::Uuid;

pub use super::log_only_email_sender::LogOnlyEmailSender;

use crate::domain::tenant::Tenant;
use crate::{
    domain::{
        auth_password_hasher::AuthPasswordHasher, email_token_purpose::EmailTokenPurpose,
        email_token_service::EmailTokenService,
    },
    infrastructure::{
        argon_password_hasher::ArgonPasswordHasher,
        auth_user_entity::{AuthUserEntity, NewAuthUserEntity},
        email_token_orm_collection::EmailTokenOrmCollection,
        sha256_token_hasher::{OsRngOpaqueTokenGenerator, Sha256TokenHasher},
    },
    schema::auth_users,
};

pub async fn insert_auth_user(
    pool: &Arc<Pool>,
    username: &str,
    password: &str,
    tenant: &str,
    active: bool,
) -> anyhow::Result<Uuid> {
    let user_id = Uuid::new_v4();
    let hasher = ArgonPasswordHasher;
    let new_user = NewAuthUserEntity {
        id: user_id.to_string(),
        username: username.to_string(),
        password_hash: hasher.hash_password(password)?,
        tenant: tenant.to_string(),
        active,
        created_at: Utc::now().naive_utc(),
        terms_version: None,
        terms_accepted_at: None,
    };

    let conn = pool
        .get()
        .await
        .context("Failed to get database connection from pool")?;
    conn.interact(move |conn| {
        diesel::insert_into(auth_users::table)
            .values(&new_user)
            .execute(conn)
    })
    .await
    .map_err(|err| anyhow::anyhow!("Failed to insert auth user: {err:?}"))?
    .context("Database error inserting auth user")?;

    Ok(user_id)
}

pub async fn set_user_active(pool: &Arc<Pool>, username: &str, active: bool) -> anyhow::Result<()> {
    let username = username.to_string();
    let conn = pool
        .get()
        .await
        .context("Failed to get database connection from pool")?;
    conn.interact(move |conn| {
        diesel::update(auth_users::table.filter(auth_users::username.eq(username)))
            .set(auth_users::active.eq(active))
            .execute(conn)
    })
    .await
    .map_err(|err| anyhow::anyhow!("Failed to update auth user active flag: {err:?}"))?
    .context("Database error updating auth user active flag")?;
    Ok(())
}

pub async fn get_user_id_by_username(
    pool: &Arc<Pool>,
    username: &str,
) -> anyhow::Result<Option<Uuid>> {
    let username = username.to_string();
    let conn = pool
        .get()
        .await
        .context("Failed to get database connection from pool")?;
    let entity = conn
        .interact(move |conn| {
            auth_users::table
                .filter(auth_users::username.eq(username))
                .select(AuthUserEntity::as_select())
                .first::<AuthUserEntity>(conn)
                .optional()
        })
        .await
        .map_err(|err| anyhow::anyhow!("Failed to look up auth user: {err:?}"))?
        .context("Database error looking up auth user")?;

    match entity {
        Some(row) => Ok(Some(
            Uuid::parse_str(&row.id).context("Stored auth user id is not a UUID")?,
        )),
        None => Ok(None),
    }
}

/// Marks a user as having accepted a Terms version now (test setup only).
pub async fn set_terms_acceptance(
    pool: &Arc<Pool>,
    username: &str,
    version: &str,
) -> anyhow::Result<()> {
    let username = username.to_string();
    let version = version.to_string();
    let conn = pool
        .get()
        .await
        .context("Failed to get database connection from pool")?;
    conn.interact(move |conn| {
        diesel::update(auth_users::table.filter(auth_users::username.eq(username)))
            .set((
                auth_users::terms_version.eq(Some(version)),
                auth_users::terms_accepted_at.eq(Some(Utc::now().naive_utc())),
            ))
            .execute(conn)
    })
    .await
    .map_err(|err| anyhow::anyhow!("Failed to set terms acceptance: {err:?}"))?
    .context("Database error setting terms acceptance")?;
    Ok(())
}

/// Reads the stored Terms version and acceptance time for a username (test assertions only).
pub async fn get_terms_acceptance(
    pool: &Arc<Pool>,
    username: &str,
) -> anyhow::Result<(Option<String>, Option<NaiveDateTime>)> {
    let username = username.to_string();
    let conn = pool
        .get()
        .await
        .context("Failed to get database connection from pool")?;
    let terms = conn
        .interact(move |conn| {
            auth_users::table
                .filter(auth_users::username.eq(username))
                .select((auth_users::terms_version, auth_users::terms_accepted_at))
                .first::<(Option<String>, Option<NaiveDateTime>)>(conn)
        })
        .await
        .map_err(|err| anyhow::anyhow!("Failed to read terms acceptance: {err:?}"))?
        .context("Database error reading terms acceptance")?;
    Ok(terms)
}

/// Issues a fresh signup_verify token for tests (replaces any unused token).
pub async fn issue_signup_verify_token(
    pool: &Arc<Pool>,
    user_id: Uuid,
    tenant: &str,
) -> anyhow::Result<String> {
    let service = EmailTokenService {
        repository: Arc::new(EmailTokenOrmCollection::new(pool.clone())),
        hasher: Arc::new(Sha256TokenHasher),
        generator: Arc::new(OsRngOpaqueTokenGenerator),
    };
    service
        .issue(
            user_id,
            &Tenant::new(tenant),
            EmailTokenPurpose::SignupVerify,
        )
        .await
        .map_err(|err| anyhow::anyhow!("Failed to issue signup_verify token: {err:?}"))
}

/// Returns true when an unused signup_verify token exists for the user.
pub async fn has_unused_signup_verify_token(
    pool: &Arc<Pool>,
    user_id: Uuid,
) -> anyhow::Result<bool> {
    use crate::schema::auth_email_tokens;

    let user_id = user_id.to_string();
    let purpose = EmailTokenPurpose::SignupVerify.as_str().to_string();
    let conn = pool
        .get()
        .await
        .context("Failed to get database connection from pool")?;
    let count = conn
        .interact(move |conn| {
            auth_email_tokens::table
                .filter(auth_email_tokens::user_id.eq(user_id))
                .filter(auth_email_tokens::purpose.eq(purpose))
                .filter(auth_email_tokens::consumed_at.is_null())
                .count()
                .get_result::<i64>(conn)
        })
        .await
        .map_err(|err| anyhow::anyhow!("Failed to count email tokens: {err:?}"))?
        .context("Database error counting email tokens")?;
    Ok(count > 0)
}

/// Issue a raw `password_reset` token for integration/confirm tests.
pub async fn issue_password_reset_token(
    pool: &Arc<Pool>,
    user_id: Uuid,
    tenant: &str,
) -> anyhow::Result<String> {
    let service = EmailTokenService {
        repository: Arc::new(EmailTokenOrmCollection::new(pool.clone())),
        hasher: Arc::new(Sha256TokenHasher),
        generator: Arc::new(OsRngOpaqueTokenGenerator),
    };
    service
        .issue(
            user_id,
            &Tenant::new(tenant),
            EmailTokenPurpose::PasswordReset,
        )
        .await
        .map_err(|err| anyhow::anyhow!("Failed to issue password-reset token: {err:?}"))
}

/// Read the stored password hash for a username (test assertions only).
pub async fn get_password_hash(pool: &Arc<Pool>, username: &str) -> anyhow::Result<String> {
    let username = username.to_string();
    let conn = pool
        .get()
        .await
        .context("Failed to get database connection from pool")?;
    let hash = conn
        .interact(move |conn| {
            auth_users::table
                .filter(auth_users::username.eq(username))
                .select(auth_users::password_hash)
                .first::<String>(conn)
        })
        .await
        .map_err(|err| anyhow::anyhow!("Failed to read password hash: {err:?}"))?
        .context("Database error reading password hash")?;
    Ok(hash)
}

/// Count unused password-reset tokens for a user (integration assertions).
pub async fn count_unused_password_reset_tokens(
    pool: &Arc<Pool>,
    user_id: Uuid,
) -> anyhow::Result<i64> {
    use crate::schema::auth_email_tokens;
    use diesel::dsl::count_star;

    let user_id_str = user_id.to_string();
    let purpose = EmailTokenPurpose::PasswordReset.as_str().to_string();
    let conn = pool
        .get()
        .await
        .context("Failed to get database connection from pool")?;
    let count = conn
        .interact(move |conn| {
            auth_email_tokens::table
                .filter(auth_email_tokens::user_id.eq(user_id_str))
                .filter(auth_email_tokens::purpose.eq(purpose))
                .filter(auth_email_tokens::consumed_at.is_null())
                .select(count_star())
                .first::<i64>(conn)
        })
        .await
        .map_err(|err| anyhow::anyhow!("Failed to count tokens: {err:?}"))?
        .context("Database error counting tokens")?;
    Ok(count)
}
