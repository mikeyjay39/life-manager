# API reference (agents)

Parent hub: [../../AGENTS.md](../../AGENTS.md). Routing diagrams: [../architecture.md](../architecture.md#http-routing).

## Endpoints

| Endpoint | Notes |
|----------|--------|
| `GET /api/health` | Returns `"up"` |
| `GET /api/version` | Build/git revision string |
| `POST /lifemancloud/api/v1/auth/login` | Body `{ username, password }`. `200 { token }` when the user accepted the current Terms version. Correct password but `terms_version` not current (also `NULL`) → `403 { error: "terms_acceptance_required", message: "You must accept the Terms of Service to continue.", current_terms_version, terms_token }` with no session `token`. Bad credentials → `401 unauthorized` (the password check comes first). See **Terms at login** below. |
| `POST /lifemancloud/api/v1/auth/terms/accept` | Header `Authorization: Bearer <terms_token>` (from the login `403`). Body `{ version }` (AcceptTermsRequest). Checks the token, that the user is still active, and that the token still matches the user's password and Terms state. Then it stores `terms_version` and `terms_accepted_at`, and returns `200 { token }` (LoginResponse). No, bad, or expired token, a session JWT, a token of another tenant, an inactive user, or a stale token → `401` with the same body as a failed login. A token is stale after a password change or after a successful accept. `version` not current → `400 terms_outdated` "The Terms of Service changed. Read and accept the current version.". Both errors change no row. A second accept with the same token → `401`. The user logs in again and gets `200` directly. |
| `GET /lifemancloud/api/v1/auth/terms` | No token. `200 { version, title, last_updated, draft, sections: [{ heading, body }] }` (TermsResponse). `last_updated` is `YYYY-MM-DD`. Sends `Cache-Control: no-store`. |
| `POST /lifemancloud/api/v1/auth/signup` | Body `{ email, password, accepted_terms_version }`. The tenant has a terms policy, so `accepted_terms_version` must equal the current version (`version` of `GET .../auth/terms`). Missing, empty, or whitespace value → `400 validation_error` "You must accept the Terms of Service.". Other version → `400 terms_outdated` "The Terms of Service changed. Read and accept the current version.". Both make no user and send no email. Create inactive user (email stored as `username`); stores `terms_version` and `terms_accepted_at`; issues `signup_verify` token; sends verify email via `EmailSender` with `{APP_PUBLIC_BASE_URL}/verify-email?token=...`; returns check-email message; no JWT. Send failure after insert rolls back the user and returns `503 service_unavailable`. |
| `POST /lifemancloud/api/v1/auth/verify-email` | Body `{ token }`. Sets `active=true` for a valid `signup_verify` token, then consumes it; returns success message; **no JWT**. Invalid/expired/used → `400 validation_error`. Server fault → `500`. |
| `POST /lifemancloud/api/v1/auth/password-reset/request` | Request password reset `{ email }`; always same generic success; mail only for active users (`APP_PUBLIC_BASE_URL` link) |
| `POST /lifemancloud/api/v1/auth/password-reset/confirm` | Confirm reset `{ token, new_password }`; updates hash; consumes one-time token |
| `GET /lifemancloud/api/v1/auth/protected` | Auth smoke test |
| `POST /test-tenant/api/v1/auth/login` | JWT login (test-tenant pilot). No Terms policy, so no `403`. |
| `GET /test-tenant/api/v1/auth/terms` | `404 not_found` with `Cache-Control: no-store`. test-tenant has no Terms. |
| `POST /test-tenant/api/v1/auth/terms/accept` | `404 not_found`. The route is mounted for every tenant, but test-tenant has no Terms. |
| `POST /test-tenant/api/v1/auth/signup` | Create inactive user (test-tenant pilot); same verify-email flow as lifemancloud. No terms policy: `accepted_terms_version` is optional and ignored; `terms_version` and `terms_accepted_at` stay `NULL`. |
| `POST /test-tenant/api/v1/auth/verify-email` | Same as lifemancloud verify-email (test-tenant pilot) |
| `POST /test-tenant/api/v1/auth/password-reset/request` | Password-reset request (test-tenant pilot) |
| `POST /test-tenant/api/v1/auth/password-reset/confirm` | Password-reset confirm (test-tenant pilot) |
| `GET /test-tenant/api/v1/auth/protected` | Auth smoke test (test-tenant pilot) |
| `POST /lifemancloud/api/v1/documents` | Multipart: `json` (CreateDocumentCommand) + optional `file` (accepted and ignored; not stored) |
| `POST /lifemancloud/api/v1/documents/json` | JSON body: CreateDocumentCommand with required `storage` (Proton Drive ref); no file/OCR — see [Proton upload workflow](../development_faq.md#upload-workflow) |
| `GET /lifemancloud/api/v1/documents/{id}` | Single document (owner only; other users receive 404) |
| `DELETE /lifemancloud/api/v1/documents/{id}` | Hard-delete owned document (204); other users / missing → 404. Proton Drive trash is client-side before this call when `storage` exists — see [delete workflow](../development_faq.md#delete-workflow) |
| `GET /lifemancloud/api/v1/documents` | List owned docs. `title` = keyset cursor (`title >` value). `title_contains` = case-insensitive substring on title. |
| `PUT /lifemancloud/api/v1/documents/json/{id}` | JSON body: UpdateDocumentCommand; optional `storage` replaces Proton ref; `storage: null` keeps existing |
| `PUT /lifemancloud/api/v1/documents/{id}` | Multipart: `json` (UpdateDocumentCommand) + optional `file` (accepted and ignored; not stored) |
| `POST /lifemancloud/api/v1/documents/extract` | JWT. Multipart with one part named `file` (PNG, JPEG, WebP, or PDF; the type comes from the file's magic number; HEIC/HEIF gets a 400). Returns ExtractDocumentResponseDto `{ fields, limits }`. `fields` is ExtractedDocumentFieldsDto `{ title, content, tags, issued_date, expire_date }`; `limits` is ExtractionLimitsDto after this request took its unit, so the client does not call GET `/extract/limits` again. In `fields`, each text field is trimmed or `null`, `title` ≤ 10 words, `content` ≤ 200 characters, `tags` lowercase and deduplicated, dates `YYYY-MM-DD` or `null`. Stores nothing. The provider is Cloudflare Workers AI. A PDF with embedded text goes as text. A scanned PDF goes as the JPEG image of each of its first `max_pdf_pages` pages; a PDF file is never sent. One daily unit is taken after the local checks pass; a provider failure keeps the unit. Statuses: 400 no `file` part, empty file, unsupported type, `"HEIC photos are not supported. Use JPEG or PNG."`, or `"Cannot read this PDF. Upload a photo of the page instead."` (unreadable, encrypted, or a scanned page that is not one JPEG image); 413 file larger than `max_file_bytes` (route body ceiling 25 MB); 429 `"You have no extractions left today."` (provider not called) or `"The shared extraction quota is used up. Try again later."` (Cloudflare 429 or daily neurons used up); 502 provider error or invalid response; 503 `CLOUDFLARE_ACCOUNT_ID` or `CLOUDFLARE_API_TOKEN` not set, or limits row missing; 504 provider timeout (30 s). 400, 413, the daily 429, and 503 do not change the usage count. Error bodies are ExtractDocumentErrorDto `{ error, message, limits? }`: the same `error` and `message` as other routes. Errors after the reserve (daily 429 with `remaining_today` 0, provider 429, 502, 504) add `limits` (ExtractionLimitsDto). Errors before the reserve (400, 413, 503) have no `limits` field. Workflow and privacy note: [Extract From File workflow](../development_faq.md#extract-from-file-workflow). |
| `GET /lifemancloud/api/v1/documents/extract/limits` | JWT. Returns ExtractionLimitsDto: `daily_limit_per_user`, `remaining_today` (for the user on the current UTC date, never below 0), `max_file_bytes`, `max_pdf_pages`. The backend reads the limits from the database on each request, so an owner change applies with no restart. Missing limits row → 503 `"Extraction is not configured"` and an error log line. See [Change document extraction limits](../development_faq.md#change-document-extraction-limits-owner-only). |
| `GET /lifemancloud/api/v1/documents/{id}/alerts` | JWT. `200` DocumentAlertsDto `{ document_id, enabled, lead_days }`. Each lead day is `{ lead_days, fired_at, dismissed_at, snoozed_until }` (RFC 3339 UTC or `null`), from the largest to the smallest. Alerts off → `enabled: false` and `[]`. Other user / missing Document → 404. |
| `PUT /lifemancloud/api/v1/documents/{id}/alerts` | JWT. Turns alerts on. Optional body EnableDocumentAlertsCommand `{ lead_days?: number[] }`; no body, `{}`, or `null` → 90, 60, 30, 7, 1. Lead times that are past are removed. `200` DocumentAlertsDto. Alerts that are on stay with no change. 400: no `expire_date`, every lead time past, invalid list (empty, duplicate, below 0, above 3650), or invalid JSON. Other user / missing Document → 404. |
| `DELETE /lifemancloud/api/v1/documents/{id}/alerts` | JWT. Turns alerts off (`204`), also when they are off. Other user / missing Document → 404. |
| `PUT /lifemancloud/api/v1/documents/{id}/alerts/lead-days/{n}` | JWT. Adds a lead day and returns `200` DocumentAlertsDto. A lead day that is there stays with no change (`200`, also when its date is past). 400: `n` below 0 or above 3650, or the reminder date is past (today is allowed). Alerts off, other user, or missing Document → 404. |
| `DELETE /lifemancloud/api/v1/documents/{id}/alerts/lead-days/{n}` | JWT. Removes a lead day and returns `200` DocumentAlertsDto. Removal of the last one deletes the Alert (`enabled: false`). 400: `n` below 0 or above 3650. Absent lead day, alerts off, other user, or missing Document → 404. |
| `GET /lifemancloud/api/v1/alerts` | JWT. `200` FiredAlertDto[] `{ alert_id, document_id, document_title, expire_date, days_left, lead_days, fired_at }`: one item for each lead day of the user that fired, is not dismissed, and is not snoozed now. Earliest `expire_date` first, then the smallest `lead_days`. `days_left` counts UTC calendar days and is negative after the date. |
| `POST /lifemancloud/api/v1/alerts/{alert_id}/lead-days/{n}/dismiss` | JWT. Dismisses a fired lead day (`204`). A second call is also `204`. 400: `n` below 0 or above 3650. Not fired, absent, or other user → 404. |
| `POST /lifemancloud/api/v1/alerts/{alert_id}/lead-days/{n}/snooze` | JWT. Body SnoozeAlertCommand `{ snoozed_until }` (RFC 3339). Hides the lead day until that time (`204`). 400: the time is not in the future, or `n` below 0 or above 3650. Not fired, dismissed, absent, or other user → 404. |
| `POST /lifemancloud/api/v1/health-members` | JSON: CreateHealthMemberCommand (`display_name` required, trimmed, max 100; optional `birth_date` YYYY-MM-DD, not future; optional `notes` max 2000). Creates `active=true`. JWT. No hard-delete in MVP. |
| `GET /lifemancloud/api/v1/health-members` | List owned HealthMembers. Query `include_inactive=true` to include deactivated (default false = active only). |
| `GET /lifemancloud/api/v1/health-members/{id}` | Single HealthMember (owner only; other users / missing → 404). Inactive still returned for owner. |
| `PUT /lifemancloud/api/v1/health-members/{id}` | JSON: UpdateHealthMemberCommand — `display_name` required. `birth_date` / `notes`: omit = keep, `null` = clear, value = set. Optional `active` for reactivate (`true`) or deactivate (`false`). Prefer POST deactivate for deactivate. Limits are Unicode characters (name max 100, notes max 2000). |
| `POST /lifemancloud/api/v1/health-members/{id}/deactivate` | Soft-deactivate (idempotent). Sets `active=false` and `deactivated_at`. Row remains; GET by id still works for owner. No hard-delete. |
| `POST /lifemancloud/api/v1/health-readings` | JSON: CreateHealthReadingCommand (`health_member_id`, `recorded_on` YYYY-MM-DD required, not future; optional **metric** vitals only — `height_cm`, `weight_kg`, `systolic_mm_hg`, `diastolic_mm_hg`, `heart_rate_bpm`, `notes` max 2000). No imperial fields. At least one metric or notes. Duplicate `(health_member_id, recorded_on)` → 400. Inactive member → 400. Other user's member → 404. JWT. Response includes optional computed `bmi` (not stored). |
| `GET /lifemancloud/api/v1/health-readings` | List readings for one owned HealthMember. Query `health_member_id` required. Optional inclusive `from` / `to` (YYYY-MM-DD); `from` > `to` → 400. Newest `recorded_on` first. MVP returns all matching rows (unbounded). |
| `PUT /lifemancloud/api/v1/health-readings/{id}` | JSON: UpdateHealthReadingCommand — replace mutable **metric** fields (`recorded_on` required, not future; optional vitals same as create, `notes` max 2000). `health_member_id` is immutable. At least one metric or notes. Changing `recorded_on` onto another reading's date for that member → 400. Missing / other user's id → 404. JWT. Does not require the member to be active. |
| `DELETE /lifemancloud/api/v1/health-readings/{id}` | Hard-delete owned reading (204). Missing / other user's id → 404. Delete twice → second 404. JWT. |
| `POST /lifemancloud/api/v1/doctor-visits` | JSON: CreateDoctorVisitCommand (`health_member_id`, `visited_on` YYYY-MM-DD required, not future; optional `provider_name` max 100, `reason` max 2000, `notes` max 2000). Text is trimmed. Blank becomes null. At least one of `provider_name`, `reason`, `notes` is required. Many visits on the same day are allowed. Inactive member → 400. Other user's member → 404. JWT. |
| `GET /lifemancloud/api/v1/doctor-visits` | List visits for one owned HealthMember. Query `health_member_id` required (missing → 400). Optional inclusive `from` / `to` (YYYY-MM-DD) on `visited_on`; `from` > `to` → 400. Newest `visited_on` first. MVP returns all matching rows (unbounded). |
| `GET /lifemancloud/api/v1/doctor-visits/{id}` | Single owned visit. Missing / other user's id → 404. JWT. |
| `PUT /lifemancloud/api/v1/doctor-visits/{id}` | JSON: UpdateDoctorVisitCommand — replace `visited_on` (required, not future) and optional text fields. Same validation as create. `health_member_id` is immutable. Inactive member → 400 (update checks the member, unlike health-readings). Missing / other user's id → 404. JWT. |
| `DELETE /lifemancloud/api/v1/doctor-visits/{id}` | Hard-delete owned visit (204). Allowed when the member is inactive. Missing / other user's id → 404. Delete twice → second 404. JWT. |
| `POST /lifemancloud/api/v1/cars` | JSON: CreateCarCommand (`make`, `model`, `year` required; optional `display_name`, `vin`, `license_plate`, `notes`, `insurance_document_id`, `registration_document_id`). Creates `active=true`. VIN when set: 17 chars A-HJ-NPR-Z0-9 (uppercased). License plate trimmed/uppercased. Year 1900–current+1. Duplicate VIN or plate for same user → 400. Document ids must be owned Documents. Optional `new_insurance_document` / `new_registration_document`: see **Embedded Document create** below. JWT. |
| `GET /lifemancloud/api/v1/cars` | List owned Cars. Query `include_inactive=true` to include deactivated (default false = active only). |
| `GET /lifemancloud/api/v1/cars/{id}` | Single Car (owner only; other users / missing → 404). Inactive still returned for owner. |
| `PUT /lifemancloud/api/v1/cars/{id}` | JSON: UpdateCarCommand — `make`, `model`, `year` required. Optional fields (`display_name`, `vin`, `license_plate`, `notes`): omit = keep, `null` = clear, value = set. `insurance_document_id` / `registration_document_id`: each PUT replaces the link; `null` or omitted = no link. Optional `active` for reactivate (`true`) or deactivate (`false`). Prefer POST deactivate for deactivate. Same VIN/plate uniqueness and Document ownership rules as create. Optional `new_insurance_document` / `new_registration_document` (see **Embedded Document create**); a Car removed during the write → 404. |
| `POST /lifemancloud/api/v1/cars/{id}/deactivate` | Soft-deactivate (idempotent). Sets `active=false` and `deactivated_at`. Row remains; GET by id still works for owner. |
| `DELETE /lifemancloud/api/v1/cars/{id}` | Hard-delete owned Car (204). Cascades owned `CarMaintenanceEvent` rows (`ON DELETE CASCADE`). Missing / other user's id → 404. Delete twice → second 404. JWT. |
| `POST /lifemancloud/api/v1/car-maintenance-events` | JSON: CreateCarMaintenanceEventCommand (`car_id`, `occurred_on` YYYY-MM-DD required, not future; `event_type` one of `oil_change`, `tire`, `brakes`, `service`, `repair`, `other`; optional `odometer_miles` >= 0, `cost_cents` >= 0, `title` max 100, `notes` max 2000, `document_id`). At least one of title, notes, odometer_miles, or cost_cents. Inactive Car → 400. Missing / other user's Car → 404. `document_id` must be an owned Document when set. Optional `new_receipt_document` (see **Embedded Document create**). JWT. |
| `GET /lifemancloud/api/v1/car-maintenance-events` | List events for one owned Car. Query `car_id` required (missing → 400). Optional inclusive `from` / `to` (YYYY-MM-DD) on `occurred_on`; `from` > `to` → 400. Optional `event_type` filter (invalid → 400). Newest `occurred_on` first. MVP returns all matching rows (unbounded). |
| `GET /lifemancloud/api/v1/car-maintenance-events/{id}` | Single owned event. Missing / other user's id → 404. JWT. |
| `PUT /lifemancloud/api/v1/car-maintenance-events/{id}` | JSON: UpdateCarMaintenanceEventCommand — replace mutable fields (`occurred_on` required, not future; `event_type` same enum as create; optional `odometer_miles` >= 0, `cost_cents` >= 0, `title` max 100, `notes` max 2000, `document_id`). At least one of title, notes, odometer_miles, or cost_cents. `car_id` is immutable and not accepted in the body. Update on inactive Car is allowed (history correction). `document_id` must be an owned Document when set. Optional `new_receipt_document` (see **Embedded Document create**). Missing / other user's id → 404. JWT. |
| `DELETE /lifemancloud/api/v1/car-maintenance-events/{id}` | Hard-delete owned event (204). Allowed when the Car is inactive. Missing / other user's id → 404. Delete twice → second 404. JWT. |

**Car ownership**

- Auth user owns `Car` (`user_id`). Document links store UUID refs only; application verifies owned Documents when set.
- VIN and license_plate uniqueness are per user when non-empty. Different users may share the same VIN or plate.
- Inactive cars stay queryable by id for the owner. List excludes inactive by default.
- Auth user owns `CarMaintenanceEvent` (`user_id` copied from Car on create). Create rejects inactive Cars. Update and delete stay allowed on inactive Cars. Optional `document_id` is a UUID ref; ownership is checked in the application layer on create and update.
- Hard-delete of a Car removes its maintenance events via FK cascade. Document rows stay; only UUID refs on the Car/event are removed with those rows.
- UI: manage Cars, maintenance history, and charts on the Car Manager screen (`CarScreen`), not on Home/Documents.
- UI create-from-Car (insurance, registration, maintenance receipt): the client sends no `POST /documents`. It sends the new Document in the Car or event write (`new_<role>_document`, see **Embedded Document create** below). Document and Car stay separate aggregates. No Car-scoped Document routes. UI workflow: [frontend/AGENTS.md](../../frontend/AGENTS.md#car-document-links-create-from-car). A linked insurance or registration Document can have alerts. The alerts belong to the Document, not to the Car.
- Alerts follow `expire_date`. An update that changes the date makes all lead days pending again. An update that clears the date, or `DELETE /documents/{id}`, deletes the Alert. Rules: [backend/AGENTS.md](../../backend/AGENTS.md#alerts).

**Embedded Document create (Car and maintenance writes)**

- Fields: `new_insurance_document` and `new_registration_document` on `POST /cars` and `PUT /cars/{id}`; `new_receipt_document` on `POST /car-maintenance-events` and `PUT /car-maintenance-events/{id}`. Each is a `CreateDocumentCommand` (`title`, `content`, optional `tags`, `issued_date`, `expire_date`, `storage`).
- JSON only. There is no file upload and no OCR on this path. `storage` is optional: a valid `proton_drive` ref (upload to Proton first), or `null` / omitted for a Document without a file. An invalid `storage` → 400. (`POST /documents/json` still requires `storage`.)
- Omit the field or send `null`: no new Document. The request keeps its old behavior.
- The server creates the Document (owner = JWT user) and links its id to the role. The response stays `CarDto` / `CarMaintenanceEventDto` with the new id in `insurance_document_id`, `registration_document_id`, or `document_id`. The client already has the Document data (picker or create form), so it does not need to read the Document again.
- A set id and a new Document for the same role → 400: `insurance_document_id` with `new_insurance_document`, `registration_document_id` with `new_registration_document`, or `document_id` with `new_receipt_document`. On `PUT /cars/{id}`, a `null` id with a new Document is allowed: the new Document is linked.
- One SQLite transaction holds the Document rows, tag rows, and the Car or event write. Any failure (duplicate VIN or plate, inactive Car, missing row) rolls back. No new Document or `document_tags` row stays. Car create uses a deferred transaction. Car update and both maintenance writes use `BEGIN IMMEDIATE`; maintenance create checks the active Car inside it.

**Health ownership and units**

- Auth user owns `HealthMember` (`user_id`). Readings and visits store `HealthMemberId` (plus denormalized `user_id` for auth). Call `HealthMember::ensure_active_for_write` before **creating** readings and before **creating or updating** doctor visits. Reading updates do not require an active member.
- Health does **not** share Document storage or Proton Drive refs.
- API vitals are **metric only**. UI imperial conversion is client-side (`frontend/lib/health/units.ts`); do not document or accept imperial fields on the backend API.
- UI: create/update/deactivate HealthMembers and manage doctor visits on the Health Manager screen (`HealthScreen`), not on Home/Documents.

Proton-backed file **preview, download, and trash** are client → Proton Drive only (web). There is no `GET .../documents/{id}/file` (or similar) on this API; see [Proton preview/download](../development_faq.md#preview-and-download-workflow) and [delete workflow](../development_faq.md#delete-workflow).

Ops endpoints stay at `/api/*`. The v1 product API is namespaced under `/lifemancloud/api/v1/*`.

### Router wiring

- `backend/src/lib.rs`: stateless `/api/health`, `/api/version`; `LifemancloudTenant::mount()` and `TestTenant::mount()` nest `/lifemancloud` and `/test-tenant` with per-tenant state
- `backend/libs/lifemancloud/src/lifemancloud_tenant.rs`: `LifemancloudTenant` implements `TenantMount`; `api_router()` nests `/api/v1` → `auth`, `documents`, `health-members`, `health-readings`, `doctor-visits`, `cars`, `car-maintenance-events`
- `backend/libs/test-tenant/src/test_tenant.rs`: `TestTenant` implements `TenantMount`; `api_router()` nests `/api/v1` → `auth` only (pilot)
- `backend/libs/common/server-host/`: `AppBootstrap` (build-time only) and `TenantMount` trait

### Gateway (prod)

Nginx proxies each tenant hostname to its mount path (see `nginx/tenants.prod.json` and `nginx/generated/tenant-servers.conf.template`) plus `/api` (health/version) to the backend. See `nginx/README.md`.

## Auth

Normal signup path: **email verification, then login**. Manual SQLite activation is an ops escape hatch only — see [development FAQ](../development_faq.md#user-signup-and-email-verification).

- Protected routes: `Authorization: Bearer <token>`
- Login rejects unknown credentials, inactive users (`active = false`), and principals whose `tenant` does not match the tenant mount (e.g. `lifemancloud`)
- Signup terms: the body has an optional `accepted_terms_version`. A tenant with a terms policy (lifemancloud) requires the current version. The check runs after email and password checks and before the insert.
  - Missing, empty, or whitespace-only value → `400 validation_error` with message "You must accept the Terms of Service.".
  - A value that is not the current version → `400 terms_outdated` with message "The Terms of Service changed. Read and accept the current version.". The body is TermsOutdatedError `{ error, message }`.
  - Both errors create no user row and send no email.
  - On success, the insert stores `auth_users.terms_version` (current version) and `auth_users.terms_accepted_at` (UTC now).
  - A tenant without a terms policy (test-tenant) ignores the field and stores `NULL` in both columns. Rows from before the migration also have `NULL`.
  - The lifemancloud Terms (version and text) come from `backend/libs/lifemancloud/src/lifemancloud_terms.json`. The server reads the file at startup and does not start if it is invalid. It is the only copy: the app and the e2e tests read `GET .../auth/terms`.
- Terms at login (tenants with a terms policy, today lifemancloud):
  - Login checks the password before the Terms version. A wrong password always gives `401`, so it shows nothing about the Terms state.
  - Correct password and an accepted version that is not current (or `NULL`) → `403 terms_acceptance_required` with `current_terms_version`, `terms_token`, and no session JWT. The client shows the Terms and calls `POST .../auth/terms/accept` with `Authorization: Bearer <terms_token>`. The frontend keeps only `{ termsToken }` in `AuthContext` React state (10-minute limit) and opens `/accept-terms`. That screen sends the version that it loaded from `GET .../auth/terms`. On `400 terms_outdated`, signup and accept load the Terms again and ask the user again; see [frontend/AGENTS.md](../../frontend/AGENTS.md).
  - The Terms token (`TermsAcceptanceToken` in `domain/jwt.rs`) is a JWT with `aud = "terms-acceptance"`, `sub`, `tenant`, `fpr`, and a 10-minute `exp`. It lets the client accept without keeping the password. `UnverifiedToken::verify_session` (used by `AuthUser`) rejects it, because `Validation::default()` rejects a token with an `aud`. Accept rejects a session JWT, because it has no `aud`.
  - `fpr` is a SHA-256 fingerprint of the user's password hash and accepted Terms version at login. Accept loads the active user by id and compares it (`TermsAcceptanceClaims::matches`). So the token works one time: a successful accept or a password change makes it stale. The fingerprint needs no stored token state.
  - Accept checks the token tenant against the mount tenant, then the active user and the fingerprint. All token failures give the same `401` body as a failed login.
  - Login and accept issue the same session JWT (`Jwt::issue`, 1 hour). There is no Terms claim in the JWT. The `AuthUser` extractor does not check Terms.
  - A JWT issued before a Terms version change works until it expires (1 hour). The next login gets `403`.
  - Credentials are only in the login JSON body, never in the URL. The password goes over the network one time. Login logs only the username; accept logs only the user id. Neither logs a token.
  - There is no rate limit on login or accept yet. Follow-up: #344.
  - Login `403` fields: `error` (`"terms_acceptance_required"`), `message`, `current_terms_version`, `terms_token`. Accept header: `Authorization: Bearer <terms_token>`. Accept body field: `version`. Accept `200` field: `token`.
  - The current version is `version` in `backend/libs/lifemancloud/src/lifemancloud_terms.json`. `GET .../auth/terms` serves it with the text. Steps to change it: [development FAQ](../development_faq.md#terms-of-service).
- Signup (`POST .../auth/signup`) accepts `{ email, password, accepted_terms_version? }`, stores the email in `auth_users.username`, inserts with `active = false`, issues a `signup_verify` token, and sends email via `EmailSender` with link `{APP_PUBLIC_BASE_URL}/verify-email?token=...`. Returns `201` with a check-email message (no JWT). Duplicate email → `400 validation_error`. If send fails after insert, the user (and tokens) are rolled back and the API returns `503 service_unavailable`.
- Verify (`POST .../auth/verify-email`) accepts `{ token }`, sets `active = true` for a valid `signup_verify` token, then consumes the token, and returns a success message (**no JWT**). Invalid, expired, or reused token → `400 validation_error` and activates no user. Server faults → `500 internal_error`. After verify, the user logs in with `POST .../auth/login`.
- Password reset request (`POST .../auth/password-reset/request`) accepts `{ email }` and always returns the same generic success message. Mail is sent only when an **active** user exists for that email on the tenant mount. Unknown, inactive, or wrong-tenant emails get the same success with no mail. Link path: `{APP_PUBLIC_BASE_URL}/reset-password?token=...` (do not hard-code the origin).
- Password reset confirm (`POST .../auth/password-reset/confirm`) accepts `{ token, new_password }` (min length same as signup). A valid `password_reset` token for a still-active user updates the password hash, consumes the token, and leaves `active` unchanged. Bad, expired, wrong-tenant, or inactive-user tokens return `400 validation_error` and do not change the hash.

### Auth email env

| Variable | Role |
|----------|------|
| `EMAIL_PROVIDER` | `log` (default), `capture` / `file` (e2e full-body sink), or `resend`. Prod uses `resend`. |
| `EMAIL_CAPTURE_DIR` | Directory for `CaptureFileEmailSender` `.eml` files. Required when provider is `capture` / `file`. |
| `RESEND_API_KEY` | Required when provider is `resend`. Do not put real keys in docs. |
| `EMAIL_FROM` | From address for Resend (domain must be verified). |
| `APP_PUBLIC_BASE_URL` | Public origin for verify/reset links. Required for signup (unset → `503`). Prod: `https://lifemancloud.com`. E2e sets the frontend origin so links open `/verify-email` and `/reset-password`. |

Ops checklist (Resend account, DNS verify, git-crypt env): [development FAQ](../development_faq.md#resend-ops-checklist-humans).

```mermaid
flowchart TD
  A[User submits /signup] --> B[POST .../auth/signup]
  B --> C[Validate email and password]
  C --> T{Tenant terms policy?}
  T -->|no| D[Hash password]
  T -->|yes, current version| D
  T -->|missing| X[400 validation_error]
  T -->|outdated| Y[400 terms_outdated]
  D --> E["INSERT auth_users active=false"]
  E --> F[Issue signup_verify token]
  F --> G[EmailSender send verify link]
  G -->|ok| H[201 check-email message]
  G -->|fail| I[Rollback user + 503]
  H --> J[User opens link / frontend]
  J --> K[POST .../auth/verify-email]
  K --> L[Activate then consume token]
  L --> M[Login succeeds]
```

```mermaid
flowchart TD
  R1[POST password-reset/request] --> R2{Active user for email?}
  R2 -->|yes| R3[Issue password_reset token]
  R3 --> R4[EmailSender with APP_PUBLIC_BASE_URL link]
  R4 --> R5[Generic success]
  R2 -->|no| R5
  C1[POST password-reset/confirm] --> C2{Token valid?}
  C2 -->|yes| C3[Update password hash + consume token]
  C3 --> C4[Success]
  C2 -->|no| C5[400 validation_error]
```

- **Ops escape hatch:** manual SQLite activation may still activate a pending user (agents do not run write SQL):

```bash
# Dev DB path from .dev.env
sqlite3 ./data/dev-test.db \
  "UPDATE auth_users SET active = 1 WHERE username = 'user@example.com';"
```

List pending signups:

```sql
SELECT username, tenant, created_at FROM auth_users WHERE active = 0;
```

- Backend auth crate: `backend/libs/auth/` builds `AuthState` via `AuthStateBuilder`; lifemancloud composes it into `LifemancloudState` and wires `FromRef` via `libs/lifemancloud/src/infrastructure/auth_integration.rs`
- Handlers receive `AuthUser` where required
- Frontend: `useAuth()` + `authenticatedFetch` from `frontend/lib/api/client.ts` — do not hard-code origins in components
- Frontend email flows (unauthenticated): `frontend/lib/auth/email-flows.ts` calls `POST .../auth/verify-email`, `.../password-reset/request`, and `.../password-reset/confirm`. Screens: `/verify-email`, `/forgot-password`, `/reset-password` (#219)

## Multipart document create

See [../development_faq.md](../development_faq.md) for Postman/examples.

## Frontend API base URL

Override order (`frontend/constants/config.ts`, `app.config.ts`):

1. `EXPO_PUBLIC_API_BASE_URL`
2. Expo `extra.apiUrl`

- **Dev:** usually `http://localhost:3000` (or host reachable from device/emulator)
- **Prod:** same origin as **gateway** — see [../../README.md](../../README.md)

- **Native (APK):** set the full origin of the prod hostname of the tenant, for example `https://lifemancloud.com` or `https://test-tenant.jeszenka.com`. An empty URL breaks native requests. See [Build an Android APK](../development_faq.md#build-an-android-apk-production).
### Frontend path convention

Import `apiV1` from `@/lib/api/client`. Example: `apiV1('/documents')` — do not hard-code `/api/v1` or `/lifemancloud` in components. The v1 prefix is set at runtime from the active tenant (`TenantProvider` → `configureApiClient`).

**Tenant resolution (frontend):** hostname or env maps to a tenant module in `frontend/lib/tenant/registry.ts`, which supplies `apiV1Prefix` (e.g. `/lifemancloud/api/v1`). This is separate from nginx routing but must stay aligned with backend `TenantMount::MOUNT_PATH`. Dev options: [../development_faq.md](../development_faq.md#multi-tenant-frontend-dev).

Device/emulator notes: [../development_faq.md](../development_faq.md).

### TypeScript DTOs

Request/response types for the v1 API are generated from Rust (`ts-rs`) into `frontend/lib/api/generated/`. Import via `@/lib/api/types`. Regenerate with `./backend/scripts/export_ts_bindings.sh` when backend DTOs change.
