# Backend — agent instructions

Hub: [../AGENTS.md](../AGENTS.md) (**Critical Rules** and **Do not assume** apply). API: [../docs/agents/api.md](../docs/agents/api.md). Tests: [../docs/agents/testing.md](../docs/agents/testing.md).

Update this file and the hub when backend conventions change.

## Layout

```
backend/
  src/                    # mikeyjay-server binary (lib.rs, main.rs, build_info)
  libs/
    common/
      server-host/        # AppBootstrap, TenantMount trait (composition only)
    auth/                 # JWT login, auth_router
      src/schema.rs       # Generated: regenerate from a throwaway DB (see Diesel / SQLite); never hand-edit
      migrations/         # Author SQL here; agents apply it only to a throwaway DB
    lifemancloud/
      src/lifemancloud_tenant.rs  # LifemancloudTenant (TenantMount impl)
      src/domain/           # By aggregate: alert/, car/, document/, health/
      src/application/      # By aggregate: alert/, car/, document/, health/
      src/infrastructure/ # By aggregate: alert/, car/, document/, health/ + shared/
      src/schema.rs       # Generated: regenerate from a throwaway DB (see Diesel / SQLite); never hand-edit
      migrations/         # Author SQL here; agents apply it only to a throwaway DB
    test-tenant/
      src/test_tenant.rs  # TestTenant (TenantMount impl, auth-only pilot)
      src/infrastructure/ # TestTenantState, own DB pool (TEST_TENANT_DATABASE_URL)
  tests/                  # Integration tests
```

Rust **edition 2024** (`Cargo.toml`).

## Workspace crates

| Crate | Role |
|-------|------|
| **`mikeyjay-server`** | HTTP server binary; stateless top-level routes; mounts tenant routers |
| **`server-host`** | `AppBootstrap` + `TenantMount` trait (build-time composition, not Axum state) |
| **`backend-utils`** | Shared HTTP helpers (`AppError` / `AppResult`) and value objects such as `EmailAddress` (`libs/common/backend-utils`) |
| **`auth`** | Shared authentication (`libs/auth/`); `EmailSender` port with log / capture / Resend adapters via `EMAIL_PROVIDER`. Test helpers: feature `test-support` (or `cfg(test)`); do not enable on the prod binary dep |
| **`lifemancloud`** | Primary tenant crate: domain logic, Diesel/SQLite, Document + Alert + Health + Car APIs |
| **`test-tenant`** | Second tenant (pilot): auth-only API; own SQLite pool via `TEST_TENANT_DATABASE_URL` |

`mikeyjay-server` depends on `server-host` + `lifemancloud` + `test-tenant`. New product tenants implement `TenantMount` in their own crate; shared auth stays in `auth`.

**Naming:** Cargo package `mikeyjay-server`, library crate `lifemancloud`, binary artifact `lifemancloud` (see `[[bin]]` in root `Cargo.toml`).

## Layer rules

Applies within **`libs/lifemancloud/src/`**:

| Layer | May import |
|-------|------------|
| `domain` | `domain` only |
| `application` | `domain`, `application` |
| `infrastructure` | any layer |

New features: `domain` / `application` first, then `infrastructure/<aggregate>/` (see `infrastructure/document/`). Platform adapters (DB pool, HTTP client, `app_state`) live under `infrastructure/shared/`.

**Repository traits** live in `domain/<aggregate>/`, one for each aggregate. Other ports of a use case (writers, write models, readers, the scanner, the outbox) live in `application/<aggregate>/`.

In-memory `<Aggregate>Collection` repositories (for example `CarCollection`, `DocumentCollection`) are test fakes of the repository port. Define each one in a `#[cfg(test)] pub(crate) mod tests` at the end of its port file, `domain/<aggregate>/<aggregate>_repository.rs`. Tests in any layer import it from there, for example `crate::domain::car::car_repository::tests::CarCollection`. Do not put them in their own module files or in product code. Product code uses the `*OrmCollection` adapters.

Domain, application, and infrastructure feature modules live under flat aggregate folders (`…/alert`, `…/car`, `…/document`, `…/health`). Import as `crate::<layer>::<aggregate>::<module>::…` (for example `crate::domain::health::health_member::HealthMember`, `crate::application::car::create_car_command::CreateCarCommand`, `crate::infrastructure::health::health_member_handler::…`). The car and document domain aggregate roots re-export their primary types at `crate::domain::car::…` and `crate::domain::document::…`.

## Auth crate layers

`libs/auth/src/` follows the same layer rule as `libs/lifemancloud/src/`.

- `domain/`: ports and traits (`LoginService`, `SignupService`, `PrincipalRepository`, ...), domain objects (`LoginCredentials`, `SignupCommand`, `Jwt`, `TermsAcceptanceToken`, `TermsDocument`), and `TermsPolicy`. No serde or ts-rs DTOs.
- `application/`: use-case implementations of the domain service traits (`Principal*Service`). They use only domain ports.
- `infrastructure/`: handlers, adapters, and the `*_api_types.rs` DTOs. A request DTO that maps to a domain object has `into_domain()`. A request DTO with one field can pass that field to the service. Success messages live in the response DTO constructors. A 4xx user message is a constant next to the code that returns it (for example `TERMS_OUTDATED_MESSAGE` in `domain/terms_policy.rs`).
- `PrincipalLoginService::login` checks the password, then that the principal belongs to the mount tenant, then the Terms (tenants with a policy). It returns `LoginOutcome::SignedIn` or `LoginOutcome::TermsAcceptanceRequired` with the Terms token. Every credential failure is `LoginFailure::InvalidCredentials`, which the handler maps to 401.
- `Tenant` (`domain/tenant.rs`, re-exported as `auth::Tenant`) is the tenant value object. Use it in domain, application, `AuthUser`, and `AuthStateBuilder::build`. Diesel entities keep `String` and map at the boundary. The JWT claim stays a JSON string (`serde(transparent)`).
- Session JWTs: `Jwt::issue` and `UnverifiedToken::verify_session` in `domain/jwt.rs`. Do not decode a session JWT anywhere else.
- Integration tests: the seeded `admin` of the lifemancloud tenant has accepted the current Terms (`accept_terms_for_seeded_admin` in `tests/common/setup.rs`). Only `tests/terms_tests.rs` uses a user without Terms.

## Auth email (port)

- Domain port: `EmailSender` + `EmailMessage` in `libs/auth/src/domain/`
- `EmailMessage.to` is `backend_utils::EmailAddress` (parse once at the use-case boundary)
- Adapters in `libs/auth/src/infrastructure/`: `LogOnlyEmailSender` (default; body redacted in logs), `CaptureFileEmailSender` (`EMAIL_PROVIDER=capture` or `file`; full body on disk for e2e), `ResendEmailSender`
- Env (no hard-coded domain): `EMAIL_PROVIDER` (`log` \| `capture` \| `file` \| `resend`, default `log`), `EMAIL_CAPTURE_DIR` (required for capture), `RESEND_API_KEY`, `EMAIL_FROM`, `APP_PUBLIC_BASE_URL`
- `AuthStateBuilder` loads config and stores `email_sender` + `app_public_base_url` on `AuthState`
- Do not log `RESEND_API_KEY`; log adapter redacts body content; capture writes full bodies under `EMAIL_CAPTURE_DIR` (do not commit)
- `EmailProvider::Resend { api_key, email_from }` holds Resend credentials (non-optional on that variant)
- `EmailProvider::Capture { capture_dir }` holds the capture sink path

## Auth Terms of Service

- Domain: `TermsPolicy` (`libs/auth/src/domain/terms_policy.rs`) holds the current Terms version of a tenant. A tenant without a policy (test-tenant) has no Terms.
- `TermsDocument` (`domain/terms_document.rs`) holds the version and text. Give it to `AuthStateBuilder::with_terms`. The builder makes the `TermsPolicy` from its version, so login, signup, accept, and `GET /terms` use one version.
- lifemancloud reads the document from `libs/lifemancloud/src/lifemancloud_terms.json` with `lifemancloud_terms()`. An invalid file makes `LifemancloudStateBuilder::build` fail, so the server does not start. Do not put the version in Rust code or tests.
- The JSON file is the only copy of the Terms. The app and the e2e tests read `GET /auth/terms`.
- `GET /auth/terms` is public and sends `Cache-Control: no-store`. A tenant without Terms gets `404`.
- Signup and accept return `AcceptedTermsError` (`infrastructure/accepted_terms_error.rs`). It gives `400 terms_outdated` for a version that is not current. Do not add this code to `AppError`.
- Accept use case: `TermsAcceptanceService` port with the `PrincipalTermsAcceptanceService` implementation (`libs/auth/src/domain/`).
- Login checks the password with `LoginService::login`. Accept checks a `TermsAcceptanceToken` (`domain/jwt.rs`, `aud = "terms-acceptance"`), never a password. Both issue the session token with `Jwt::issue`. Do not copy the JWT code, and never let `AuthUser` accept a Terms token.
- Routes, the login `403` body, and the accept fields: [../docs/agents/api.md](../docs/agents/api.md#auth). Steps to change the Terms: [../docs/development_faq.md](../docs/development_faq.md#terms-of-service).

## API wiring

- `backend/src/lib.rs`: stateless `/api/health`, `/api/version`; nest tenants via `TenantMount::mount`. It sets up tracing before the mounts.
- Background jobs: a tenant starts them in `TenantMount::start_background_jobs` (default: none). `mount` calls it. `mount_with_state` does not, so integration tests control the work.
- `backend/libs/lifemancloud/src/lifemancloud_tenant.rs`: `LifemancloudTenant` implements `TenantMount`; builds `LifemancloudState` (own DB pool) and calls `.with_state()` on the nested router
- `backend/libs/lifemancloud/src/lifemancloud_tenant.rs` → `api_router()`: nest `/api/v1` → `auth`, `documents`, `health-members`, `health-readings`, `doctor-visits`, `cars`, `car-maintenance-events`, `alerts`. `documents` merges `document_router()` and `document_alert_router()` (`infrastructure/alert/alert_router.rs`)
- Public v1 paths: `/lifemancloud/api/v1/...` — see [../docs/agents/api.md](../docs/agents/api.md)
- Per feature: `*_router.rs`, `*_handler.rs`, `*_state.rs` (handler state via `FromRef<LifemancloudState>`)
- Health API: metric vitals only; no imperial request fields. Ownership: auth `user_id` on `HealthMember`; readings/visits reference `HealthMemberId`.
- Car API: auth `user_id` on `Car`; events reference `CarId`. Optional Document links are UUID refs only (owned Documents). Hard-delete of a Car cascades events.
- Cross-aggregate writes: when one request must write two aggregates atomically (for example a Car and its new Documents), add a write-only **use-case port** in `application/<aggregate>/` (`CarDocumentsWriter`, `CarMaintenanceEventDocumentsWriter`) with a Diesel adapter that runs one transaction. Do not make one repository write another aggregate. When each update and delete of an aggregate must also change another one, give it a write model port (`DocumentWriteModel`) and remove those methods from its repository. Share connection-level SQL functions (`insert_document_with_tags`, `insert_car`, `update_car`, `insert_maintenance_event`, `update_maintenance_event`) between the repository and the adapter. SQLite adapter tests use `infrastructure/shared/sqlite_test_support.rs`.

## Alerts

An Alert holds the lead days for one expiry date of one user. Today each Alert belongs to one Document. Diagrams: [../docs/architecture.md](../docs/architecture.md#document-expiry-alerts). Routes and status codes: [../docs/agents/api.md](../docs/agents/api.md).

### Tables

| Table | Holds | Key |
|-------|-------|-----|
| `alerts` | `user_id`, `created_at`. No subject column | `id` |
| `document_alerts` | The link from an Alert to its Document | `alert_id` (primary key), `document_id` (unique) |
| `alert_lead_days` | One lead time: `fired_at`, `dismissed_at`, `snoozed_until` | `(alert_id, lead_days)` |
| `alert_deliveries` | One sent message for each channel (today only `email`) | `(alert_id, lead_days, channel)` |

A delete of an `alerts` row cascades to the other three tables.

### Rules

- **Third normal form.** Do not copy a Document column, such as the title or the expiry date, into an alert table.
- **No stored due date.** `LeadDays::due_on(expire_on)` calculates it. Dates are UTC calendar days.
- **No status column.** `AlertLeadDay::state` derives the state from the three timestamps.
- **One link table for each subject.** Do not add a subject id or a subject type to `alerts`.
- **A new date resets.** When the calendar day of `expire_date` changes, all lead days become pending again and the deliveries go. The lead day list does not change.
- **Clear-date deletes the Alert.** No Alert stays without an expiry date.
- **Document updates and deletes go through `DocumentWriteModel`.** The cascade from `documents` removes only the link row. Thus `DocumentRepository` has no update or delete method. `ExpiryChange` (`domain/alert/expiry_change.rs`) compares the new date with the stored date, in the write transaction.
- **One reminder at a time.** `AlertLeadDay::select_due_reminders` (`domain/alert/alert_lead_day.rs`) fires only the smallest due lead time. It retires larger due lead times that are pending: it sets `fired_at` and `dismissed_at`.
- **No title in logs.** The job logs ids, counts, and error kinds only. The email adapters log the subject, so the Document title is only in the body.

### Ports and adapters

| Port | Adapter (`infrastructure/`) | Use |
|------|---------|-----|
| `DocumentAlertRepository` (`domain/alert/`) | `DocumentAlertOrmCollection` | Routes: read, turn on or off, lead days, dismiss, snooze |
| `FiredAlertReader` (`application/alert/`) | `DocumentAlertOrmCollection` | Fired list, which joins Alerts and Documents |
| `DocumentWriteModel` (`application/document/`) | `DocumentOrmWriteModel` | Document update and delete, in one transaction with the Alert |
| `DueAlertScanner` (`application/alert/`) | `DueAlertOrmScanner` | Fire and retire, in one `BEGIN IMMEDIATE` transaction |
| `ReminderEmailOutbox` (`application/alert/`) | `ReminderEmailOrmOutbox` | List pending emails, send one, record it |

The email step also uses `EmailSender` and `AccountEmailReader` from the `auth` crate ([Auth email](#auth-email-port)).

### Job

- `spawn_alert_job` (`infrastructure/alert/alert_job.rs`) runs `RunAlertScan` at start and then each `SCAN_INTERVAL` (1 hour).
- `RunAlertScan` fires the due lead days. Then `SendReminderEmails` sends one email for each fired lead day that has no `email` delivery, is not dismissed, and whose Document does not expire before today. A snoozed lead day also gets its email.
- The job starts only through `TenantMount::mount`. `mount_with_state` does not start it. An integration test runs one scan with `LifemancloudState::run_alert_scan`.

### SQLite lock risk in the email step

SQLite has no row lock. `ReminderEmailOrmOutbox` takes the write lock, checks the reminder, sends, and records the delivery in one `BEGIN IMMEDIATE` transaction. All other writers wait while the provider answers.

- `SEND_TIMEOUT` (4 s) must stay below `busy_timeout` (5 s, `create_connection_pool_from_url`). If it does not, other writes fail with `SQLITE_BUSY`.
- After each send, the adapter waits 150 ms (`WRITER_GAP`), so a writer that waits can get the lock.
- A timeout stops the email step. The other reminders wait for the next scan.
- A failed send records no delivery, so the next scan sends again. The user can get a duplicate email after a timeout or a failed commit.

### Add alerts to a new aggregate

1. **Link table.** Add `<subject>_alerts` with `alert_id` as the primary key and a unique subject id. Both columns are foreign keys with `ON DELETE CASCADE`.
2. **Sync rule.** Add a write model port, as `DocumentWriteModel`. In one transaction, it resets the Alert on a new date and deletes the Alert on a cleared date.
3. **Delete rule.** A delete of the subject must also delete the Alert in the same transaction. The cascade removes only the link row.
4. **Due-date query.** Read the due date of the new subject in the scanner (`load_alerts_to_scan`), the fired list (`load_fired_alerts`), and the email outbox (`load_pending`). All three join `document_alerts` today.
5. **API routes and UI.** `FiredAlertDto` and the email text name a Document. Change them for the new subject.
6. **Terms check.** See **Terms of Service** in the [hub](../AGENTS.md#before-changing-code).

## Document extraction (ports)

- Domain ports in `domain/document/`: `DocumentExtractor` (`document_extractor.rs`) and `PdfReader` (`pdf_reader.rs`). Test fakes (`FakeDocumentExtractor`, `FakePdfReader`) are at the end of each port file.
- Use case: `application/document/extract_document_fields_command.rs` (validate → prepare source → reserve unit → extract → normalize). `ExtractionMediaType::detect` uses magic numbers.
- The command returns `ExtractDocumentFieldsOutput { fields, limits }` or `ExtractDocumentFieldsFailure { error, limits }`. It builds `limits` from the row it loaded and the count that `reserve` returns (no extra query). `limits` is `None` for a failure before the reserve. The handler returns `ApiResult<ExtractDocumentResponseDto, ExtractDocumentError>` (`AppResult` / `ApiResult` take an error type that defaults to `AppError`). `ExtractDocumentError` (`infrastructure/document/document_extraction_error.rs`, `From<ExtractDocumentFieldsFailure>` and `From<AppError>`) writes `ExtractDocumentErrorDto { error, message, limits? }` with the status, code, and message from `AppError::parts()`. `limits` is in the body only after the reserve. Other routes keep the plain `AppError` body.
- `ExtractionSource` is `Text` (embedded PDF text) or `Images` (one uploaded image, or the page JPEGs of a scanned PDF). A PDF file never goes to the provider. `PdfReader::page_jpegs` returns the `DCTDecode` stream of each of the first `max_pdf_pages` pages, and refuses a page that is not exactly one JPEG image. HEIC/HEIF uploads get a 400 (`media_type::is_heif`): the provider cannot read them.
- Adapters in `infrastructure/shared/`: `CloudflareDocumentExtractorAdapter` + `CloudflareConfig` (`cloudflare_document_extractor_adapter.rs`) and `LopdfPdfReader` (`pdf_reader_adapter.rs`). PDF work runs in `spawn_blocking`. The adapter sends `chat_template_kwargs.enable_thinking: false`: with reasoning on, calls are slower than the 30 s timeout and use more neurons.
- `HttpClient::post_json` (`http_client.rs`) is the outbound HTTP port. Request headers can hold API keys: do not log them.
- Env: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (either unset → `document_extractor: None` → 503), `CLOUDFLARE_AI_MODEL`, `CLOUDFLARE_API_BASE_URL`. Integration tests point the base URL at a wiremock server (`tests/document_extract_tests.rs`). Provider error details hold the status and the Cloudflare error code only, never the Cloudflare error message: it can repeat document text.
- Logs: one line for each request with user_id, media type, size, page count, path, latency, and status. Never log the extracted text, the file bytes, or the key.
- Limits live in the database, not in env or code: `document_extraction_limits` (one row, read on each request). Per-user daily usage is in `document_extraction_usage`. Only the owner changes the limits ([../docs/development_faq.md](../docs/development_faq.md#change-document-extraction-limits-owner-only)).
- Workflow sequence and the Proton privacy note: [../docs/development_faq.md](../docs/development_faq.md#extract-from-file-workflow).

## TypeScript DTO codegen (ts-rs)

Rust is the source of truth for **HTTP contract types** (request/response DTOs). Annotate those structs with `#[derive(TS)]` and `#[ts(export, export_to = "...")]`, then export via `export_typescript_bindings` tests.

| Crate | Annotated types | Output |
|-------|-----------------|--------|
| `auth` | `LoginRequestDto`, `LoginResponseDto` in `infrastructure/login_api_types.rs`; `SignupRequestDto`, `SignupResponseDto` in `infrastructure/signup_api_types.rs`; `VerifyEmailRequestDto`, `VerifyEmailResponseDto` in `infrastructure/verify_email_api_types.rs`; the four password-reset DTOs in `infrastructure/password_reset_api_types.rs`; `AcceptTermsRequestDto`, `TermsAcceptanceRequiredDto`, `TermsResponseDto`, `TermsSectionDto`, `TermsOutdatedErrorDto` in `infrastructure/terms_api_types.rs`. Each `#[ts(rename = "...")]` keeps the TS name without the `Dto` suffix. | `frontend/lib/api/generated/auth/` |
| `lifemancloud` | Document DTOs in `infrastructure/document/`; Alert DTOs in `infrastructure/alert/alert_api_types.rs`; HealthMember / HealthReading / DoctorVisit DTOs in `infrastructure/health/`; Car / CarMaintenanceEvent DTOs in `infrastructure/car/` | `frontend/lib/api/generated/lifemancloud/` |

**Do not** export domain aggregates (e.g. `Document` with `user_id`) or server-only types (e.g. JWT `Claims`).

Regenerate and commit TypeScript after changing API structs:

```bash
./backend/scripts/export_ts_bindings.sh
```

CI runs the same export tests and fails if `frontend/lib/api/generated/` is stale.

## Diesel / SQLite

- Bundled SQLite (`libsqlite3-sys`); `DATABASE_URL` (lifemancloud) and `TEST_TENANT_DATABASE_URL` (test-tenant pilot) from `.<profile>.env` at the repo root
- Agents: author `libs/lifemancloud/migrations/*.sql` and `libs/auth/migrations/*.sql`. Never hand-edit `libs/*/src/schema.rs`. Regenerate it with `diesel migration run` on a throwaway SQLite file only. Never use `data/*.db` or a `DATABASE_URL` from an env file. The `[print_schema]` section of each `diesel.toml` writes `schema.rs`. Run the auth line only when an auth migration changed:

  ```bash
  tmp=$(mktemp -d)
  diesel migration run --database-url "$tmp/schema.db" --config-file diesel.toml
  (cd libs/auth && diesel migration run --database-url "$tmp/auth.db" --config-file diesel.toml)
  rm -f "$tmp"/*.db
  rmdir "$tmp"
  ```

- The auth `diesel.toml` sets `patch_file = "src/schema.patch"`. Diesel applies the patch after it prints the schema. The patch maps `auth_users.active` (an SQLite `INTEGER` column) to `Bool`, because the code reads it as `bool`. If a new auth migration moves the `active` line, regenerate the patch from the new Diesel output.
- User applies migrations per [../README.md](../README.md)
- A migration that rebuilds a table (SQLite cannot change a column type in place) uses `metadata.toml` with `run_in_transaction = false`, and runs `PRAGMA foreign_keys = OFF` before its own `BEGIN` and `PRAGMA foreign_keys = ON` after its `COMMIT`. The server runs migrations on a connection with foreign keys on, so `DROP TABLE` of a parent would delete its `ON DELETE CASCADE` children. Example: [`2026-11-27-000000_align_column_types_with_schema`](libs/lifemancloud/migrations/2026-11-27-000000_align_column_types_with_schema/), with its row-preservation test in `libs/lifemancloud/tests/align_column_types_migration_tests.rs`.
- The daily extraction reserve (`infrastructure/document/document_extraction_orm_collection.rs`) is one atomic upsert in the Diesel DSL: `insert_into(..).values(..).on_conflict(..).do_update().set(..).filter(count.lt(limit)).returning(count)`. The upsert `filter` needs `diesel::query_dsl::methods::FilterDsl` in scope.
- `create_connection_pool_from_url` sets `PRAGMA foreign_keys = ON` and `PRAGMA busy_timeout = 5000` on each pooled connection. Concurrent writers wait for the lock instead of failing with `SQLITE_BUSY`.

## Tests

- **Unit:** `#[cfg(test)]` in modules — `Given*` fixtures, `#[tokio::test]`, BDD-style names ([../docs/agents/testing.md](../docs/agents/testing.md))
- **Integration:** `tests/*_tests.rs` — `serial_test::serial`, `traced_test`, testcontainers (`tests/common/`)
- Always `./backend/scripts/write_rev.sh` before backend test runs (see testing doc for commands)

## Examples

| Task | File |
|------|------|
| Handler + unit tests + ASCII sequence diagram | `libs/lifemancloud/src/infrastructure/document/document_handler.rs` (`create_document` doc comment — see hub **Definition of done**) |
| Router | `libs/lifemancloud/src/infrastructure/document/document_router.rs` |
| Integration | `tests/documents_tests.rs` |
| HealthMember handler + diagram | `libs/lifemancloud/src/infrastructure/health/health_member_handler.rs` |
| HealthMember router | `libs/lifemancloud/src/infrastructure/health/health_member_router.rs` |
| HealthMember integration | `tests/health_members_tests.rs` |
| HealthReading handler + diagram | `libs/lifemancloud/src/infrastructure/health/health_reading_handler.rs` |
| HealthReading router | `libs/lifemancloud/src/infrastructure/health/health_reading_router.rs` |
| HealthReading integration | `tests/health_readings_tests.rs` |
| DoctorVisit handler + diagram | `libs/lifemancloud/src/infrastructure/health/doctor_visit_handler.rs` |
| DoctorVisit router | `libs/lifemancloud/src/infrastructure/health/doctor_visit_router.rs` |
| DoctorVisit integration | `tests/doctor_visits_tests.rs` |
| Car handler + diagram | `libs/lifemancloud/src/infrastructure/car/car_handler.rs` |
| Car router | `libs/lifemancloud/src/infrastructure/car/car_router.rs` |
| Car integration | `tests/cars_tests.rs` |
| CarMaintenanceEvent handler + diagram | `libs/lifemancloud/src/infrastructure/car/car_maintenance_event_handler.rs` |
| CarMaintenanceEvent router | `libs/lifemancloud/src/infrastructure/car/car_maintenance_event_router.rs` |
| CarMaintenanceEvent integration | `tests/car_maintenance_events_tests.rs` |
| Multitenancy pilot | `tests/test_tenant_auth_tests.rs`, `libs/test-tenant/` |
| Auth email tokens (issue / find_valid / consume; hash only) | `libs/auth/src/domain/email_token_service.rs`, `libs/auth/src/infrastructure/email_token_orm_collection.rs`, migration `libs/auth/migrations/2026-11-10-000000_create_auth_email_tokens/` |
