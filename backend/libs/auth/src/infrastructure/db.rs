use anyhow::Context;
use deadpool_diesel::sqlite::Pool;
use diesel_migrations::{EmbeddedMigrations, MigrationHarness, embed_migrations};

// `embed_migrations!` does not see a new migration folder in an incremental build.
// Edit this file when you add one, for example `2026-12-29-000000_rename_tenant_to_lifemancloud`.
const MIGRATIONS: EmbeddedMigrations = embed_migrations!("migrations/");

pub async fn run_migrations(pool: &Pool) -> anyhow::Result<()> {
    let conn = pool.get().await.context("Failed to get DB connection")?;
    conn.interact(|conn_inner| conn_inner.run_pending_migrations(MIGRATIONS).map(|_| ()))
        .await
        .map_err(|err| anyhow::anyhow!("Failed to run auth migrations interact: {err:?}"))?
        .map_err(|err| anyhow::anyhow!("Failed to run pending auth migrations: {err}"))?;
    Ok(())
}

#[cfg(test)]
pub fn fresh_test_pool() -> std::sync::Arc<Pool> {
    use deadpool_diesel::sqlite::{Manager, Runtime};
    use std::sync::Arc;

    let mgr = Manager::new(":memory:".to_string(), Runtime::Tokio1);
    Arc::new(
        Pool::builder(mgr)
            .max_size(1)
            .build()
            .expect("Failed to create test pool"),
    )
}

#[cfg(test)]
pub fn test_pool() -> std::sync::Arc<Pool> {
    use std::sync::OnceLock;

    static POOL: OnceLock<std::sync::Arc<Pool>> = OnceLock::new();
    POOL.get_or_init(fresh_test_pool).clone()
}

#[cfg(test)]
mod tests {
    use diesel::connection::SimpleConnection;
    use diesel::migration::Migration;
    use diesel::sqlite::Sqlite;
    use diesel::{QueryableByName, RunQueryDsl, SqliteConnection};

    use super::*;

    const RENAME_VERSION: &str = "20261229000000";

    #[derive(QueryableByName)]
    struct TextRow {
        #[diesel(sql_type = diesel::sql_types::Text)]
        value: String,
    }

    /// Every column of every row as text, so a test sees each change.
    fn snapshot(conn: &mut SqliteConnection) -> Vec<String> {
        diesel::sql_query(
            "SELECT quote(id) || quote(username) || quote(password_hash) || ' tenant=' || tenant
                 || ' ' || quote(active) || quote(created_at) || quote(terms_version)
                 || quote(terms_accepted_at) AS value
             FROM auth_users
             UNION ALL
             SELECT quote(id) || quote(user_id) || ' tenant=' || tenant || ' ' || quote(purpose)
                 || quote(token_hash) || quote(expires_at) || quote(consumed_at)
                 || quote(created_at) AS value
             FROM auth_email_tokens
             ORDER BY value",
        )
        .load::<TextRow>(conn)
        .expect("snapshot")
        .into_iter()
        .map(|row| row.value)
        .collect()
    }

    fn renamed(rows: &[String]) -> Vec<String> {
        let mut rows: Vec<String> = rows
            .iter()
            .map(|row| row.replace(" tenant=life-manager ", " tenant=lifemancloud "))
            .collect();
        rows.sort();
        rows
    }

    fn next_pending_version(conn: &mut SqliteConnection) -> String {
        let pending: Vec<Box<dyn Migration<Sqlite>>> = conn
            .pending_migrations(MIGRATIONS)
            .expect("pending migrations");
        pending
            .first()
            .expect("the rename migration is pending")
            .name()
            .version()
            .to_string()
    }

    fn insert_legacy_rows(conn: &mut SqliteConnection) {
        conn.batch_execute(
            "
            INSERT INTO auth_users (id, username, password_hash, tenant, active, created_at,
                                    terms_version, terms_accepted_at)
            VALUES
                ('u1', 'a@example.com', 'hash-1', 'life-manager', 1, '2026-01-01 00:00:00',
                 '2026-01-01', '2026-01-02 00:00:00'),
                ('u2', 'b@example.com', 'hash-2', 'test-tenant', 0, '2026-01-01 00:00:00',
                 NULL, NULL);
            INSERT INTO auth_email_tokens (id, user_id, tenant, purpose, token_hash, expires_at,
                                           consumed_at, created_at)
            VALUES
                ('t1', 'u1', 'life-manager', 'password_reset', 'token-1',
                 '2027-01-01 00:00:00', NULL, '2026-01-01 00:00:00'),
                ('t2', 'u2', 'test-tenant', 'signup_verify', 'token-2',
                 '2027-01-01 00:00:00', '2026-01-02 00:00:00', '2026-01-01 00:00:00');
            ",
        )
        .expect("insert legacy rows");
    }

    async fn with_legacy_rows(test: impl FnOnce(&mut SqliteConnection) + Send + 'static) {
        let pool = fresh_test_pool();
        let conn = pool.get().await.expect("pool connection");
        conn.interact(|conn| {
            while next_pending_version(conn) != RENAME_VERSION {
                conn.run_next_migration(MIGRATIONS)
                    .expect("earlier migration");
            }
            insert_legacy_rows(conn);
            test(conn);
        })
        .await
        .expect("interact");
    }

    #[tokio::test]
    async fn given_legacy_rows_when_migrated_then_only_the_tenant_of_life_manager_rows_changes() {
        with_legacy_rows(|conn| {
            let before = snapshot(conn);

            conn.run_next_migration(MIGRATIONS).expect("rename up");

            assert_eq!(snapshot(conn), renamed(&before));
        })
        .await;
    }

    #[tokio::test]
    async fn given_migrated_rows_when_reverted_then_life_manager_returns_and_test_tenant_stays() {
        with_legacy_rows(|conn| {
            let before = snapshot(conn);
            conn.run_next_migration(MIGRATIONS).expect("rename up");

            conn.revert_last_migration(MIGRATIONS).expect("rename down");

            assert_eq!(snapshot(conn), before);
        })
        .await;
    }
}
