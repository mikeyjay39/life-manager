# Development FAQ

## How do I send a post request containing a file and json with postman?
[See this](https://www.baeldung.com/postman-upload-file-json)

## Example of Postman request with file and json
![pre request script](./img/post_screenshot1.png)
![body form data](./img/post_screenshot2.png)

## Running Tests
### Integration Tests
```bash
cargo test --test '*'
```

### Unit Tests
```bash
cargo test --lib
```

### TypeScript DTO export (ts-rs)

After changing Rust API DTOs (`LoginRequest`, `SignupRequest`, `DocumentDto`, `CreateDocumentCommand`, etc.):

```bash
./backend/scripts/export_ts_bindings.sh
```

Commit the updated files under `frontend/lib/api/generated/` with the Rust changes.

## Secrets and Encryption
See [git-crypt](https://github.com/AGWA/git-crypt?tab=readme-ov-file#using-git-crypt)

Recommend adding users with their own gpg key:
```bash
git-crypt add-gpg-user USER_ID
```

After cloning the repo, unlock and set up worktree support with:
```bash
scripts/setup-git-crypt.sh ~/lifemancloud-symmetric.key
```
NOTE: key is stored in my password manager

The script runs `git-crypt unlock`. Then it sets the git-crypt filters to read the key of the main checkout. Without this step, `git worktree add` (and `wt`) fails on `.dev.env`, because git-crypt 0.8 looks for the key in the git dir of each worktree. Run the script again after a `git-crypt lock` and `unlock`.

## Docker Compose profiles and ports

Root-level **`docker-compose.yml`** groups services under Compose **profiles** (**`dev`**, **`docker-dev`**, **`prod`**, **`test`**). **`build_and_start_app.sh`** (and **`backend/start_backend.sh`**) pass **`--profile <profile>`** and **`--env-file .<profile>.env`** ( **`docker-dev`** uses **`.dev.env`** ) so variables like **`APP_PORT`** apply consistently.

| Profile | Compose services | Typical host ports (see env / Compose defaults) |
|---------|------------------|--------------------------------------------------|
| **prod** | `lifemancloud`, `frontend`, `gateway`, `alloy` | **`NGINX_PORT`** → **`gateway`** (default **80**); **`APP_PORT`** → API container (default **3000**); **`FRONTEND_PORT`** → static **`frontend`** container (default **8080**) |
| **dev** | *(none via `build_and_start_app.sh`)* | Backend on host **`APP_PORT`** via **`cargo run`**; host Expo on **`FRONTEND_PORT`**. Defaults **3000** / **8080**. Parallel worktrees: **`scripts/allocate-dev-ports.sh`** writes **`.env.tilt.ports`** (`3000+N` / `8080+N`) so stacks do not collide. |
| **docker-dev** | `lifemancloud_dev`, `frontend_dev`, `alloy` | **`APP_PORT`** → **`lifemancloud_dev`** (default **3000**); **`FRONTEND_PORT`** → **`frontend_dev`** / Expo (default **8080**) |
| **test** | *(none)* | **`start_backend.sh`** skips **`docker compose`** for this profile |

Orchestration summary: see **[`README.md`](../README.md)** (`build_and_start_app.sh`, containers vs host processes, and **prod** gateway entry). Grafana Cloud log shipping (**`alloy`**): **[`README.md` — Grafana Cloud logs](../README.md#grafana-cloud-logs-prod-and-docker-dev)**. Architecture diagrams: **[`architecture.md`](architecture.md)**.

## Local HTTP (API URL)

The backend listens on plain HTTP (see **`APP_PORT`**, default **`3000`**). For **dev**, local Expo on the host talks to **`EXPO_PUBLIC_API_BASE_URL`** (set in **`.env.tilt.ports`** for parallel slots, else usually **`http://localhost:3000`**). For **prod**, browsers should use the **`gateway`** origin (default **`http://localhost`** if **`NGINX_PORT`** is **80**) — set **`EXPO_PUBLIC_API_BASE_URL`** to that same origin when building the prod frontend, or `http://localhost:<NGINX_PORT>` if you changed **`NGINX_PORT`**. Override with **`EXPO_PUBLIC_API_BASE_URL`** or Expo **`extra.apiUrl`** whenever the API is on another host or port.

### Parallel worktrees (manual-test)

Before you pull the rename to Lifemancloud, stop your dev stacks. The claim folder and the port env variables have new names, so new code does not see the claims of old code.

At most **2** concurrent host **`dev`** full stacks may run on one machine. `scripts/allocate-dev-ports.sh` enforces this (default **`LIFEMANCLOUD_MAX_PARALLEL_DEV_STACKS=2`**). A third new stack fails until you remove a worktree or its claim file. Restart of a stack that already owns a claim is allowed. Raise the env only for a rare local need; keep the default at 2. Agent policy: [`.cursor/rules/dev-stack-limits.mdc`](../.cursor/rules/dev-stack-limits.mdc).

Two **`dev`** stacks need different host ports. From each worktree root:

```bash
./scripts/allocate-dev-ports.sh   # or let build_and_start_app.sh dev do it
./build_and_start_app.sh dev
grep -E '^(APP_PORT|FRONTEND_PORT)=' .env.tilt.ports
```

Re-run with **`--force`** only when you need a new slot for the **same** worktree. **`--force`** does not bypass the parallel cap. Do not commit **`.env.tilt.ports`**. Slot claims live under **`$XDG_CACHE_HOME/lifemancloud/dev-port-claims`** (or **`~/.cache/...`**) so two worktrees do not take the same free ports during a long **`cargo build`**. A foreign claim is held while the claiming worktree directory exists. Remove the worktree (or the claim file) to free the slot. Host **`dev`** start scripts load **`.env.tilt.ports`**; Compose profiles do not.

- **Android Emulator:** reverse the **slot** API port from **`.env.tilt.ports`** (not always 3000):

```bash
set -a && . .env.tilt.ports && set +a
adb reverse "tcp:${APP_PORT}" "tcp:${APP_PORT}"
# Use EXPO_PUBLIC_API_BASE_URL / http://localhost:${APP_PORT}
```

- **Physical devices:** see [Test on a phone (Expo Go)](#test-on-a-phone-expo-go).

**Quick check**

```bash
set -a && . .env.tilt.ports && set +a   # after allocate / build_and_start_app.sh dev
# Ops endpoints
curl -v --max-time 8 "http://localhost:${APP_PORT}/api/health"

# v1 API (dev: direct to backend; prod: use gateway origin + same path)
curl -v --max-time 8 "http://localhost:${APP_PORT}/lifemancloud/api/v1/documents"
```

### Frontend base URL

See `frontend/constants/config.ts` for resolution order (`EXPO_PUBLIC_API_BASE_URL` → `extra.apiUrl` → default).

### Multi-tenant frontend (dev)

The web bundle resolves the active tenant at runtime. Production uses the page hostname (subdomain or custom domain) mapped in `frontend/lib/tenant/registry.ts`. Native builds use `EXPO_PUBLIC_TENANT`.

**Localhost options (use any or combine):**

1. **Default tenant (simplest):** no extra setup — plain `http://localhost:8080` resolves to `lifemancloud`.
2. **Env override:** `EXPO_PUBLIC_DEFAULT_TENANT=lifemancloud` (web localhost / `127.0.0.1`) or `EXPO_PUBLIC_TENANT=lifemancloud` (native).
3. **Query param (web):** `http://localhost:8080?tenant=lifemancloud` or `?tenant=test-tenant`
4. **Fake subdomain:** add to `/etc/hosts` then browse the subdomain:
   ```text
   127.0.0.1 lifemancloud.localhost
   127.0.0.1 test-tenant.localhost
   ```
   `lifemancloud.localhost` and `test-tenant.localhost` are registered in `frontend/lib/tenant/registry.ts`.

Prod TLS uses **separate Let's Encrypt certs per tenant hostname** (see `nginx/tenants.prod.json`). After adding a tenant:

1. Add DNS A record: `<tenant-id>.jeszenka.com` → server IP  
2. Use the **add-tenant** Cursor skill (`.cursor/skills/add-tenant/`)  
3. Deploy — `scripts/provision-tenant-tls.sh` runs on the server before gateway restart  

Regenerate committed nginx locally: `./scripts/generate-nginx-tenant-servers.sh`

Example with host Expo + direct backend:

```bash
cd frontend
EXPO_PUBLIC_DEFAULT_TENANT=lifemancloud EXPO_PUBLIC_API_BASE_URL=http://localhost:3000 npm run web
# test-tenant pilot:
EXPO_PUBLIC_DEFAULT_TENANT=test-tenant EXPO_PUBLIC_API_BASE_URL=http://localhost:3000 npm run web
# or: http://localhost:8080?tenant=test-tenant
```

JWT storage is scoped per tenant (`auth_token.<tenant-id>`) so switching tenants in dev does not reuse the wrong session.

## Test on a phone (Expo Go)

```bash
./build_and_start_app.sh dev --device
```

The script points Metro and the API at your LAN IP address. The browser on `localhost` still works.

1. Install Expo Go for SDK 54. On Android, use [expo.dev/go](https://expo.dev/go?sdkVersion=54&platform=android&device=true). The iOS App Store version supports only the newest SDK; see [version mismatch](https://docs.expo.dev/troubleshooting/expo-go-version-mismatch/).
2. Connect the phone to the same network as the computer. Turn off VPNs.
3. Run the `sudo ufw allow ...` command that the script prints, if your host has a firewall. Delete the rule when you do not test on a phone.
4. In the phone browser, open the `Phone check` URL. It shows `packager-status:running`.
5. In Expo Go, enter the `exp://` URL that the script prints.

- If the script finds the wrong address, set it: `DEV_LAN_IP=192.168.1.10 ./build_and_start_app.sh dev --device`.
- After a dependency change, run `npm ci` in `frontend/`.
- The dev backend holds your dev database and the admin user. Use `--device` only on a network that you trust.

Expo Go has a fixed set of native modules. A native module that is not in this set does not work in Expo Go. The document scanner is not in this set. In Expo Go, Scan Document takes a plain camera photo with no crop. To use such a module, install the [development build](#test-on-a-phone-development-build).

## Test on a phone (development build)

A development build is a debug Android app of this project. It contains the native modules of the project. It loads the JavaScript from the dev server on your computer.

| Profile | App name | Scheme | Package id |
|---|---|---|---|
| `development` | Lifemancloud Dev | `lifemancloud-dev` | `com.lifemancloud.dev` |

Android can install it next to the production APK. `EXPO_PUBLIC_DEV_BUILD=true` selects this identity.

### Build with EAS cloud

1. Go to the frontend folder: `cd frontend`.
2. Install the dependencies: `npm ci`.
3. Log in: `npx eas-cli login`.
4. Check the upload list: `npx vitest run eas-upload.test.ts`.
5. Start the build: `npx eas-cli build --platform android --profile development`.
6. On the first build, eas-cli asks to generate a new Android keystore. Answer yes.
7. Wait for the build. Then [install the APK on the phone](#install-on-a-phone).

### Build on your computer

You need JDK 17, the Android SDK, and a phone with USB debugging.

1. Go to the frontend folder: `cd frontend`.
2. Install the dependencies: `npm ci`.
3. Connect the phone with USB.
4. Build and install the app: `EXPO_PUBLIC_DEV_BUILD=true EXPO_PUBLIC_TENANT=lifemancloud npx expo run:android --device --no-bundler`.

This command makes the folder `frontend/android/`. Git ignores it. The command can also change the scripts in `frontend/package.json`. Do not commit that change.

`--no-bundler` is necessary. The dev server of this command does not have the API address for a phone.

### Open the app against the dev stack

1. In the repository root, start the stack: `./build_and_start_app.sh dev --device`.
2. Prepare the network as in [Test on a phone (Expo Go)](#test-on-a-phone-expo-go), steps 2 to 4.
3. Open Lifemancloud Dev on the phone.
4. Enter the `Development build` URL that the script prints.

### When to build again

- Build again after a change of a native dependency, a config plugin, or `app.json`.
- For a build on your computer, first delete `frontend/android/`. Without this step, the build keeps the old native config.
- A JavaScript change needs no new build. Restart the dev stack to load the change.

### iOS

The development build is not set up for iOS. It needs a paid Apple Developer account, an `ios.bundleIdentifier`, and a registered device. Until then, use Expo Go on iOS with the plain camera.

Vitest and CI do not build native code. Only a build and a test on a phone can show a native problem.

## Build an Android APK (production)

Build a standalone APK. It uses the prod backend of one tenant. It needs no Expo Go and no dev server.

Each tenant has exactly one APK profile:

| Tenant | Profile | App name | Package id | API origin |
|---|---|---|---|---|
| `lifemancloud` | `production-apk` | Lifemancloud | `com.lifemancloud` | `https://lifemancloud.com` |
| `test-tenant` | `test-tenant-apk` | Test Tenant | `com.lifemancloud.testtenant` | `https://test-tenant.jeszenka.com` |

The `development` profile is not an APK profile of a tenant. It has its own package id and keystore. See [Test on a phone (development build)](#test-on-a-phone-development-build).

Config:

- The profiles are in `frontend/eas.json`.
- `frontend/app-variants.json` is the variant list. It has the app name, scheme, Android package id, icons, splash image, and camera text of each tenant.
- `frontend/app.config.ts` selects the variant with `EXPO_PUBLIC_TENANT`. It ignores spaces around the value. An empty or missing value selects `lifemancloud`.
- An unknown tenant id stops the config with an error. The error names the id and the known tenant ids.
- A native build or run must set `EXPO_PUBLIC_TENANT`. `EXPO_PUBLIC_DEFAULT_TENANT` changes only the runtime tenant, not the app identity.
- All tenants are in the bundle of each APK. The profile selects the active tenant.
- All tenants use one EAS project and one Expo slug.
- Only the development build registers the `exp+lifemancloud` link scheme. `app.config.ts` turns it off for each other build. Without this, Android asks which app opens the link.
- Do not change a package id after a release. Android installs a new package id as a different app.
- A native build needs the full origin in `EXPO_PUBLIC_API_BASE_URL`. An empty value works only on web behind the gateway.
- `frontend/eas-config.test.ts` and `frontend/app.config.test.ts` guard these values.
- `.easignore` limits the EAS upload to `frontend/`. It also excludes env, key, cert, and keystore files, and `certs/` folders. Keep it. Without it, EAS uploads the decrypted env files.
- `frontend/eas-upload.test.ts` guards the upload.
- Do not add a second `.easignore`.
- Do not set `EAS_NO_VCS` or `EAS_PROJECT_ROOT`. They change which files EAS uploads, and the test does not cover that.

### Build (EAS cloud)

The build runs on Expo servers. You do not need Java or the Android SDK.

1. Create a free Expo account. The free plan has a monthly build limit. Each tenant APK uses one build.
2. Go to the frontend folder: `cd frontend`.
3. Install the dependencies: `npm ci`.
4. Log in: `npx eas-cli login`.
5. Check the upload list: `npx vitest run eas-upload.test.ts`. Do this on the machine and checkout that you build from. CI does not have your local secret files.
6. Start the build of one tenant: `npx eas-cli build --platform android --profile <profile>`.
   - Lifemancloud: `npx eas-cli build --platform android --profile production-apk`.
   - Test Tenant: `npx eas-cli build --platform android --profile test-tenant-apk`.
7. On the first build of a new package id, eas-cli asks to generate a new Android keystore. Answer yes.
8. Back up the new keystore.
9. Wait for the build. Copy the APK download link.

### Keystores

Each package id has its own keystore. EAS stores the keystores. An update must use the same keystore as the installed app.

The owner must back up **each** keystore:

1. Run `npx eas-cli credentials`.
2. Select Android, then the profile of the tenant.
3. Download the keystore and its passwords.
4. Keep the backup out of the repo.

The EAS project id is in `expo.extra.eas.projectId` in `frontend/app.json`. If you use a different Expo account, replace it.

The slug of the EAS project must be the same as `expo.slug`, which is `lifemancloud`. You cannot change the slug of an EAS project. To use a different slug, make a new EAS project and replace `projectId`. A new project has no keystore.

### Install on a phone

1. Download the APK on the phone, or copy it to the phone.
2. Open the APK file.
3. Allow installs from this source when Android asks.
4. Tap Install.
5. Open the app.

### Checks

For each APK:

- Log in against prod.
- Confirm that the tenant is the tenant of the profile.
- Confirm that requests succeed. Native requests send no browser `Origin`, so CORS does not apply.

For `lifemancloud`, also scan a document with the camera. Confirm that the scanner finds the page edges and lets you adjust the crop. The permission text comes from the tenant variant in `frontend/app-variants.json`.

For `test-tenant`, also do these checks:

- Confirm that requests go to `https://test-tenant.jeszenka.com/test-tenant/api/v1`.
- Confirm that no Terms step shows.

For two apps on one phone, install both APKs. Then confirm that both apps are there with different names.

### Add an APK for a new tenant

1. Add an item in `frontend/app-variants.json`. Use a unique package id and a unique scheme.
2. Add a profile in `frontend/eas.json`.
3. In `frontend/`, run `npm run test:run`.
4. Check the config: `EXPO_PUBLIC_TENANT=<id> npx expo config --type public`.
5. The owner builds the APK and backs up the new keystore.

Out of scope: Play Store release (AAB, signing key, listing) and iOS builds.


## User signup and email verification

Email verification is the **normal** activation path. New users sign up from the UI (`/signup`). The backend stores them as **inactive** (`auth_users.active = 0`), sends a verify link, and login returns 401 until the user completes verify-email. API detail: [agents/api.md](./agents/api.md#auth).

```mermaid
flowchart TD
  A[User submits /signup] --> B[POST .../auth/signup]
  B --> C[Validate email and password]
  C --> D[Hash password]
  D --> E["INSERT auth_users active=false"]
  E --> F[Issue signup_verify token]
  F --> G[EmailSender send verify link]
  G -->|ok| H[201 check-email message]
  G -->|fail| I[Rollback user + 503]
  H --> J["User opens /verify-email?token=..."]
  J --> K[POST .../auth/verify-email]
  K --> L[Activate then consume token]
  L --> M[Login succeeds]
```

Password reset uses the same mail stack: `/forgot-password` → `POST .../auth/password-reset/request`, then `/reset-password` → `POST .../auth/password-reset/confirm`.

### Auth email env vars

Set these in git-crypt `.<profile>.env` (for example `.dev.env`, `.prod.env`). Do **not** put real API keys in docs or commits outside git-crypt.

| Variable | Role |
|----------|------|
| `EMAIL_PROVIDER` | `log` (default; prints mail to logs, body redacted), `capture` / `file` (full body to `EMAIL_CAPTURE_DIR` for e2e), or `resend` (HTTPS send). Prod uses `resend`. |
| `EMAIL_CAPTURE_DIR` | Required when `EMAIL_PROVIDER` is `capture` or `file`. Adapter creates the directory if missing. Do not commit captured files. |
| `RESEND_API_KEY` | Resend secret. Required when `EMAIL_PROVIDER=resend`. Never log it. |
| `EMAIL_FROM` | From address that Resend accepts for the verified domain (for example `noreply@lifemancloud.com`). |
| `APP_PUBLIC_BASE_URL` | Public app origin for links in mail. **Required for signup** even with `EMAIL_PROVIDER=log` (unset → signup `503`). Prod: `https://lifemancloud.com`. E2e / deep-link tests use the frontend origin. |

Local stacks can keep `EMAIL_PROVIDER=log` so mail is written to logs instead of Resend. You must still set `APP_PUBLIC_BASE_URL`; signup builds the verify link from it before send. E2e uses `capture` so Playwright can read verify/reset links.

### Resend ops checklist (humans)

Agents do not create Resend accounts or change DNS. A human does these steps before prod mail is reliable:

1. Create a Resend free account.
2. Add the domain `lifemancloud.com` in Resend. Publish the SPF, DKIM, and related DNS records that Resend shows. Add these records in Cloudflare.
3. **Verify DNS in Resend** after propagation. The owner must confirm in Resend that the status of `lifemancloud.com` is verified. Check the status again after each DNS change.
4. Set `EMAIL_FROM` (address on that domain), `RESEND_API_KEY`, and `EMAIL_PROVIDER=resend` in git-crypt `.prod.env` (and `.dev.env` when you want real sends from a local stack).
5. Set `APP_PUBLIC_BASE_URL=https://lifemancloud.com` for prod so verify and reset links hit the public app.
6. After pull, apply both migration sets when you use the Diesel CLI. Agents regenerate `schema.rs` only from a throwaway DB; the human applies migrations to real databases. From `backend/`: `diesel migration run`, then `cd libs/auth && diesel migration run --config-file diesel.toml`. See [README.md](../README.md). The server also applies both sets on startup for each tenant pool, so a restart after deploy is enough for Resend readiness when you do not run Diesel by hand.

### Ops escape hatch (SQLite activation)

Use manual SQLite activation **only** when email cannot activate a pending user (mail down, bad DNS, lost token). It is not the normal path. Agents must not run write SQL or migrations; a human applies activation locally.

```bash
# Pending signups (dev DB from .dev.env)
sqlite3 ./data/dev-test.db \
  "SELECT username, tenant, created_at FROM auth_users WHERE active = 0;"

# Activate a user (use the email they signed up with — stored as username)
sqlite3 ./data/dev-test.db \
  "UPDATE auth_users SET active = 1 WHERE username = 'user@example.com';"
```

**Tenant theme overrides:** add or edit the optional `theme` block in `tenants/<id>/meta.ts` (e.g. `light: { tint: '#336699' }`). Reload the web app or restart Expo to pick up meta changes. Combine with `?tenant=<id>` when testing multiple tenants on localhost.

See `frontend/AGENTS.md` for layout conventions (`tenants/<id>/` vs shared code) and theme hooks.

## Terms of Service

The lifemancloud tenant has Terms of Service. The test-tenant has no Terms. Each user accepts the current Terms version at signup and at login. API detail: [agents/api.md](./agents/api.md#auth).

Change the Terms if a change adds a feature, a new third-party service (for example AI, OCR, storage, email), new collection or use of personal data, or a significant change to liability. Small fixes, refactors, and test-only changes do not need a Terms change.

### How to change the Terms and bump the version

The only copy of the Terms is `backend/libs/lifemancloud/src/lifemancloud_terms.json`. The app and the e2e tests read the version and text from `GET /auth/terms`.

1. Edit the Terms text in the JSON file.
2. Set a new `version` string.
3. Set `last_updated` to the date of the change.
4. Keep `draft: true` until the owner reviews the text. Set `draft: false` only after the owner review.
5. If you change a heading, or if `draft` is `true`, update the tests in `backend/libs/lifemancloud/src/lifemancloud_terms.rs`.
6. Deploy the backend. All users must accept the new Terms at the next login. A JWT from before the change works until it expires (1 hour).

No new APK is necessary. An APK from before this change is the exception. It has its own copy of the Terms, so build and install one new APK.

An open app loads the Terms again when signup or accept returns `400 terms_outdated`. Then the user reads and accepts the new version.

The 2026-12-31 text (page detection and crop) has `draft: true`. It waits for the owner review. The app shows a draft banner until then.

To see who accepted which version, read `auth_users.terms_version` and `auth_users.terms_accepted_at`. Use `SELECT` only:

```bash
sqlite3 ./data/dev-test.db \
  "SELECT username, tenant, terms_version, terms_accepted_at FROM auth_users;"
```

## Change document extraction limits (owner only)

The backend reads the document extraction limits from the single row in `document_extraction_limits` (`id = 1`). It reads the row on each request. A change applies on the next request, with no rebuild or restart. The migration seeds these values: 20 units each user each day, 10485760 bytes (10 MB), and 5 PDF pages.

| Column | Meaning |
|--------|---------|
| `daily_limit_per_user` | Extraction units that one user can use on one UTC date. `0` is a kill switch: it blocks all extraction. |
| `max_file_bytes` | Largest file that extraction accepts, in bytes. Must be more than 0. |
| `max_pdf_pages` | Largest number of PDF pages that extraction accepts. Must be more than 0. |
| `updated_at` | Time of the last change. Set it when you change a value. |

Per-user usage is in `document_extraction_usage` (`user_id`, `usage_date` as `YYYY-MM-DD` UTC, `count`). A new UTC date starts a new count. When you lower the limit below a count, `remaining_today` is 0 for that user.

Only the owner changes the limits. Agents must not run this SQL. Use the database of the profile that you change (example: dev DB from `.dev.env`):

```bash
sqlite3 ./data/dev-test.db \
  "UPDATE document_extraction_limits SET daily_limit_per_user = 30, updated_at = CURRENT_TIMESTAMP WHERE id = 1;"
```

If the row is missing, `GET /documents/extract/limits` returns 503 "Extraction is not configured" and the backend writes an error log line. To restore the seed values, insert the row again:

```bash
sqlite3 ./data/dev-test.db \
  "INSERT INTO document_extraction_limits (id, daily_limit_per_user, max_file_bytes, max_pdf_pages, updated_at) VALUES (1, 20, 10485760, 5, CURRENT_TIMESTAMP);"
```

## Extract From File workflow

The **Extract From File** button on `DocumentCreateForm` reads an image or PDF and fills the empty form fields. It works in create mode and draft mode, on web and native, with or without Proton. On native devices, the **Scan Document** button scans one or more pages and sends them the same way. The extract file or scan is not the attached file, and the backend does not store it. The user checks the fields and then submits the form with the normal create flow.

The edit form of an existing document (`DocumentList`) has the same two buttons and the same rules. It uses the same hook, `useDocumentExtraction`. It fills empty fields at once. It fills tags only when the tags field is empty. The extract file or scan never replaces the attached file. The list reads the extraction limits once, when it mounts. Close, cancel, save, or open of another document resets the banner and deletes the scan.

A filled field with a different extracted value is not replaced at once. The edit form opens the overwrite modal (`extraction-overwrite-modal.tsx`). The modal lists each changed field with a Before and an After value. All rows start checked. The user clears the rows to keep and taps **Replace selected**. **Cancel**, Escape on web, and native back close the modal and change nothing. The modal does not list a field when the extracted value is empty, or equal to the form value (after trim), or, for tags, differs only in order or letter case. The extraction already used one daily unit when the request ends, so cancel does not give the unit back. While the modal is open, Save, both extract buttons, and the Escape of the document modal are disabled. Close, cancel, save, or open of another document drops the proposal. The create form never opens this modal.

### Scan Document

`captureScan` (`frontend/lib/document-scan/`) gets the camera permission first. Then it opens the system document scanner (`react-native-document-scanner-plugin`: Google ML Kit on Android, Apple VisionKit on iOS). The scanner finds the page edges, crops each photo on the device, and lets the user adjust the crop.

- One page: the app sends the JPEG that the scanner returns.
- More pages: the app makes each page smaller, compresses it as JPEG, and makes one PDF with `pdf-lib`. Each PDF page has one JPEG and no text. The app sends one request, so the scan uses one daily unit.
- When the user cancels the scanner, the app sends no request and opens no camera.
- When the scanner is missing (Expo Go) or fails, the app takes one plain camera photo with `expo-image-picker`. It has no crop.
- When camera permission is denied, the app shows the permission message and opens no scanner.
- When the app cannot build the PDF, it shows an error banner and sends no request.

#### Page limit and compression

- The page limit is `max_pdf_pages` from the extraction limits. The app sends only the first pages and shows a notice with the number of pages that it did not send. When the limits request failed, the app sends all pages, and the server applies its limit.
- Android stops the scanner at the limit. iOS ignores the limit, so the app removes the extra pages.
- The app has two compression levels: a long edge of 2000 px at JPEG quality 0.7, then 1400 px at 0.5. It uses the second level only when the PDF is larger than `max_file_bytes`. It never makes a page larger.
- When the PDF is still too large, the app shows the size message and sends no request.

`backend/tests/resources/app_scan_3_pages.pdf` is a PDF that the app code made. A frontend test and a backend test use it, so the two sides stay in agreement. To write it again, run this command in `frontend/`:

```bash
UPDATE_SCAN_PDF_FIXTURE=1 npx vitest run lib/document-scan/scan-pdf.test.ts
```

### Sequence

```mermaid
sequenceDiagram
  participant User
  participant Form as DocumentCreateForm
  participant Scanner as Document scanner
  participant Camera as Device camera
  participant Device as Device storage
  participant Backend as Lifemancloud API
  participant DB as SQLite
  participant CF as Cloudflare Workers AI

  Form->>Backend: GET /documents/extract/limits (on mount)
  Backend->>DB: read limits row + today's usage
  Backend-->>Form: ExtractionLimitsDto
  alt Extract From File
    User->>Form: Extract From File (image or PDF)
  else Scan Document (native)
    User->>Form: Scan Document
    Form->>Scanner: captureScan (page limit, file size limit)
    alt scanner returns one page
      Scanner-->>Form: cropped JPEG
    else scanner returns more pages
      Scanner-->>Form: cropped JPEGs
      Form->>Form: keep the first max_pdf_pages, compress, make one PDF
      Form->>Device: delete the page files
    else scanner is missing or fails
      Form->>Camera: take a photo
      Camera-->>Form: full JPEG
    end
  end
  Form->>Form: check max_file_bytes, remaining_today
  Form->>Backend: POST /documents/extract (multipart file)
  Backend->>Backend: validate type and size (HEIC/HEIF: 400)
  Backend->>Backend: prepare source (image, PDF text, or JPEG of each scanned page up to max_pdf_pages)
  Backend->>DB: reserve one daily unit (429 when none left)
  Note over Backend,CF: Image bytes or PDF text leave the Proton boundary
  Backend->>CF: ai/run Gemma 4, json_schema, no reasoning (HTTPS)
  CF-->>Backend: JSON fields
  Backend->>Backend: normalize fields
  Backend-->>Form: ExtractDocumentResponseDto { fields, limits }
  Form->>Form: mergeExtractedFields (fill empty fields only)
  Form->>Form: update remaining_today from limits (no second GET)
  Form->>Form: show the notice when pages were not sent
  opt Extract file or scan (native)
    Form->>Device: deleteCachedFile(uri)
  end
  User->>Form: Submit
  Form->>Backend: normal create flow (POST /documents or /documents/json)
```

### Picker cache cleanup

On native devices, the file picker, the camera, and the document scanner put each file on the device. The app deletes these copies with `deleteCachedFile(uri)` from `lib/cached-file`. Use these rules:

- `deleteCachedFile` deletes a file only when its uri is under `Paths.cache.uri`. A file outside the cache belongs to the user, so the app keeps it.
- A missing file is success. A delete failure logs `console.warn` and does not throw.
- The scanner can write outside the cache: iOS writes to the Documents folder. `captureScan` moves that file into the cache, so `deleteCachedFile` can delete it.
- `captureScan` deletes the pages over the limit at once. It deletes the other page files and the compressed copies when the PDF is built or fails.
- The PDF or the single JPEG is deleted when the extract request ends, and on reset and unmount.
- When the app stops during a scan, or the iOS scanner fails after it wrote a page, a file can stay on the device.
- On web, `deleteCachedFile` does nothing, because the web picker makes no cache file.
- The Extract From File copy is deleted when the extract request ends. This covers success, HTTP error, thrown error, and size check failure.
- A picked file that arrives after a reset or unmount is deleted at once, and no request goes out.
- The attached file is owned by `usePickedFile`. It is deleted on replace (a different uri), Clear, successful save or submit, cancel, close, and unmount.
- The same uri again does not delete the file.
- A failed submit keeps the attached file. The retry sends the same file. On web, the retry reuses the earlier Proton upload (`uploadedProtonFileRef`).

### Privacy (Proton boundary)

- The extract image (or the text of a PDF, or the page images of a scanned PDF) leaves the Proton boundary. The backend sends it to Cloudflare Workers AI.
- Cloudflare does not use Workers AI content to train models, and it does not keep the content after the request ("zero data retention"). Cloudflare keeps only metadata such as the model, token counts, and latency. See the [Workers AI data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/) page.
- Keep AI Gateway logging and caching off for this account. When they are on, Cloudflare stores the content.
- The scan leaves the Proton boundary like any extract file. The app deletes the scan file from the device after use.
- Page detection and crop run on the device. Google ML Kit can send device and usage data to Google.
- The backend does not store the extract file or the extracted text. It does not log them.
- The attached file of the Document still follows the [Proton upload workflow](#upload-workflow) on web.

### Limits

The form sends `GET /documents/extract/limits` on mount only. After an extraction, it takes the limits from the POST body. Errors after the reserve (429, 502, 504) also contain `limits`.

The daily units, the file size limit, and the PDF page limit are in the database. Only the owner changes them. See [Change document extraction limits (owner only)](#change-document-extraction-limits-owner-only). API statuses: [agents/api.md](agents/api.md).

## Proton Drive (experimental, web only)

Lifemancloud can upload document files **directly to Proton Drive** from the **Expo web** build (desktop or mobile browser). The native Expo app still uses the backend multipart upload path without Proton.

- **Connect:** Document Manager (**Documents** menu or Home hub tile) → **Proton Drive (experimental)** panel. You log in to Proton in the browser; credentials stay client-side only (never sent to the Lifemancloud backend).
- **Upload flow:** Connect Proton → create a document with title/content → attach a file → submit. The file is encrypted and uploaded via `@protontech/drive-sdk`; metadata (Proton node IDs) is saved via `POST /lifemancloud/api/v1/documents/json`.
- **Preview / download:** Open a Proton-backed document in the list modal (web). Preview tries an SDK thumbnail first; if none exists, it downloads and decrypts the file in the browser (images/PDF inline; other types show a file card). **Download** saves the decrypted file via the same Drive SDK path. There is **no** Lifemancloud backend download endpoint — bytes stay client ↔ Proton.
- **Delete:** Document modal → **Delete** → confirm. If the document has a Proton `storage` ref, trash the Drive file first (requires Proton connected on web), then `DELETE /lifemancloud/api/v1/documents/{id}`. Documents without storage are DB-only deletes. See [delete workflow](#delete-workflow).
- **OCR:** Skipped for Proton-backed uploads in v1 — enter title and content manually.
- **Dependencies:** `@protontech/drive-sdk`, `@protontech/crypto` (see `frontend/lib/proton-drive/`).
- **Status:** Proton’s SDK is preview-only; a breaking crypto migration is expected late 2026 / early 2027. Personal/non-commercial use only per Proton’s SDK terms.
- **Migration:** After pulling backend changes, run `diesel migration run` for the new document storage columns.

### Upload workflow

The file **never reaches the Lifemancloud backend**; only Proton node IDs and document metadata are saved in SQLite. Encrypted file bytes go straight to Proton Drive from the browser.

Uploads go to the `lifemancloud` folder in **My files**. If only the old `life-manager` folder exists, the next upload renames it. Stored file links do not change. If the rename fails, the upload fails and the app creates no folder. If both folders exist, the app uses `lifemancloud` and does not change the old folder.

The session storage key also changed. The app removes the old Proton tokens, so you must connect Proton again.

#### Sequence (web, Proton connected)

```mermaid
sequenceDiagram
  participant User
  participant Form as DocumentCreateForm
  participant ProtonLib as proton-drive
  participant SDK as ProtonDriveSDK
  participant DriveAPI as drive-api.proton.me
  participant Backend as Lifemancloud API
  participant DB as SQLite

  User->>Form: Submit title, content, file
  Form->>Form: assetToFile(pickedFile)
  Note over Form,DriveAPI: File bytes stay in browser. Encrypted upload goes to Proton only
  Form->>ProtonLib: uploadToLifemancloudFolder(file)
  ProtonLib->>SDK: getMyFilesRootFolder / ensure lifemancloud folder
  SDK->>DriveAPI: volume and folder metadata
  ProtonLib->>SDK: getFileUploader + uploadFromFile
  SDK->>DriveAPI: encrypted file blocks
  SDK-->>ProtonLib: shareId, nodeId, filename
  ProtonLib-->>Form: storage ref
  Note over Form,Backend: Backend receives JSON only (no file in request body)
  Form->>Backend: POST /documents/json (metadata + storage ref)
  Backend->>DB: save document row + storage columns
  Backend-->>Form: 201 DocumentDto
  Form-->>User: success
```

#### Trust boundaries (web vs native)

```mermaid
flowchart TB
  subgraph browser ["Expo web browser"]
    Connect["ProtonConnectPanel\nSRP auth + key unlock"]
    Upload["Encrypt + upload file bytes\nvia drive-sdk"]
    Meta["POST /documents/json\nJSON metadata + storage ref\nno file attachment"]
  end
  subgraph proton ["Proton cloud"]
    AccountAPI["account.proton.me"]
    DriveAPI["drive-api.proton.me\nstores encrypted file"]
  end
  subgraph lm ["Lifemancloud backend"]
    API["create_document_json"]
    DB["SQLite documents\nstorage ref columns only"]
  end
  Connect --> AccountAPI
  Upload -->|"file bytes"| DriveAPI
  Meta -->|"no file bytes"| API --> DB
  Native["Native iOS/Android"] --> Multipart["POST /documents\nmultipart file to backend"]
  Multipart --> API
```

### Preview and download workflow

Opening a Proton-backed document in the list modal (web, Proton session required) loads a preview and offers Download. File bytes never hit the Lifemancloud API.

If Proton’s SDK reports a post-download **signature/manifest verification** issue (`IntegrityError` with `isDownloadCompleteWithSignatureIssues()`), Lifemancloud still uses the decrypted bytes for preview/download and logs a console warning. Block decryption already succeeded in that case; the SDK documents this as a client-handled path.

#### Sequence (web, Proton connected)

```mermaid
sequenceDiagram
  participant User
  participant Modal as DocumentListModal
  participant ProtonLib as proton-drive
  participant SDK as ProtonDriveSDK
  participant DriveAPI as drive-api.proton.me

  User->>Modal: Open document with storage ref
  Modal->>ProtonLib: resolveProtonPreview(shareId, nodeId)
  ProtonLib->>SDK: iterateThumbnails
  alt thumbnail available
    SDK-->>ProtonLib: thumbnail bytes
    ProtonLib-->>Modal: image preview
  else no thumbnail
    ProtonLib->>SDK: getFileDownloader + downloadToStream
    SDK->>DriveAPI: encrypted blocks
    SDK-->>ProtonLib: decrypted file
    ProtonLib-->>Modal: image or PDF preview or file card
  end
  User->>Modal: Download
  Modal->>ProtonLib: downloadProtonFile if needed then triggerBrowserDownload
  ProtonLib-->>User: browser save as filename
```

### Delete workflow

Deleting a document is owner-only (same as get/update). Lifemancloud hard-deletes the SQLite row (`document_tags` cascade). Proton file removal is client-side only.

- **With Proton `storage`:** Confirm → require Proton session (web) → `trashNodes` (Drive trash; missing/already-trashed counts as success) → `DELETE .../documents/{id}` (204). If Proton trash fails for another reason, the Lifemancloud row is left intact.
- **Without storage:** Confirm → `DELETE` only (works on native).
- **Blocked:** Proton-backed delete when Proton is not connected, or on native (use web + Proton).

#### Sequence (web, Proton-backed document)

```mermaid
sequenceDiagram
  participant User
  participant Modal as DocumentListModal
  participant Confirm as ConfirmDialog
  participant ProtonLib as proton-drive
  participant SDK as ProtonDriveSDK
  participant API as Lifemancloud API
  participant DB as SQLite

  User->>Modal: Delete
  Modal->>Confirm: show confirm
  User->>Confirm: confirm
  alt not connected
    Modal-->>User: block connect Proton first
  else connected
    Modal->>ProtonLib: trashProtonFile shareId nodeId
    ProtonLib->>SDK: trashNodes
    Note over ProtonLib: missing or already trashed equals success
    Modal->>API: DELETE /documents/id
    API->>DB: delete owned row
    API-->>Modal: 204
    Modal-->>User: close modal refresh list
  end
```

### TLS in production

HTTPS is not terminated inside the Rust server. Put Nginx, Caddy, or another reverse proxy in front if you need TLS; point the frontend’s API URL at the HTTPS origin clients use.

## Old name exceptions

The old names of the product are `life-manager`, `life_manager`, `LifeManager`, `Life Manager`, and `lifemanager`. They stay only in these places. Each one is a stored value, an external value, or history. Do not add a place for a different reason.

| Where | Why | When to remove |
|---|---|---|
| Auth migration `2026-12-29-000000_rename_tenant_to_lifemancloud`, its test in `backend/libs/auth/src/infrastructure/db.rs`, and `backend/tests/legacy_tenant_tests.rs` | History and its tests | Never |
| `nginx/tenants.prod.json` and `nginx/generated/tenant-servers.conf.template` | The old hostname redirects to the new one | When the owner stops the old domain |
| `frontend/lib/proton-drive/constants.ts` | Old Proton Drive folder, old session storage key, and the Proton app version name | Folder and storage key: after all users upload one time. App version: after a live test |
| `.dev.env`, `.prod.env` | The files are encrypted. Only the owner edits them | When the owner removes the unused lines |
| `docs/runbooks/rename-prod-to-lifemancloud.md` | The steps name the old server values | After the move is complete |
| This file | This section and the [Proton Drive](#proton-drive-experimental-web-only) folder note name the old values | When the other exceptions are gone |

Local worktree folders, agent memory, and old run records also keep the old path. They are not in the repo.
