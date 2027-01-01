# lifemancloud e2e harness

Top-level Playwright suite for headless Chromium against **docker-dev**.

## Scripts

From `e2e/`, prefer the wrapper for a full local run:

```bash
./run-e2e.sh                 # headless (same as CI); always stack:down on exit
./run-e2e.sh --headed        # visible browser when DISPLAY works
./run-e2e.sh --headed car/happy-path.spec.ts
./run-e2e.sh --debug         # Playwright inspector
./run-e2e.sh --ui            # Playwright UI mode
./run-e2e.sh --keep-stack    # leave Compose up after tests
./run-e2e.sh --skip-install  # skip npm ci / playwright:install
```

Playwright Test has **no** `--slow-mo` CLI flag. Use `--debug`, `--headed`,
or `launchOptions.slowMo` in `playwright.config.ts` when you need delay.

Manual steps (same flow as the wrapper / CI):

```bash
npm ci
npm run playwright:install   # downloads Chromium (local + CI)
npm run stack:up             # generate .e2e.env, build, start lifemancloud_dev + frontend_dev
npm run stack:wait           # wait/retry GET /api/health and FRONTEND_URL
npm run test:e2e             # run Playwright
npm run stack:down           # remove containers, volumes, and images of the Compose project
```

## Chromium

Install browsers with `npm run playwright:install` in `e2e/`.
CI runs the same command before tests.
Chromium is **not** stored in git.
Host OS libs: `npx playwright install-deps` when Chromium fails to launch.

## Mail / auth (#259)

- `EMAIL_PROVIDER=capture` (`file` alias) — full message bodies under
  `EMAIL_CAPTURE_DIR` (bind-mounted `backend/data/...`). Never Resend.
  Not body-redacted `log`. Extract verify/reset links from the `.eml` files.
- `APP_PUBLIC_BASE_URL` = e2e frontend origin (`/verify-email`, `/reset-password`).
- Ephemeral user helper: `helpers/auth.ts` `createEphemeralUser()` —
  `GET /auth/terms` + signup API + capture verify link + verify API (shared by
  manager stories).
- Auth UI stories: `tests/auth-signup-verify.spec.ts`,
  `tests/auth-password-reset.spec.ts`, `tests/auth-terms-gate.spec.ts`.
- Login Terms gate (#342) uses the seeded admin (`helpers/env.ts`
  `adminCredentials()`). The admin is the only user with `NULL` accepted Terms,
  because each signup must send the current version. The spec accepts the Terms
  for the admin, so it passes one time for each e2e database (serial, no retries).
  The e2e SQLite file can stay after `stack:down`; a second local run on the
  same file gets `200` or `401` at the first step. CI starts with a new file.
- Terms version: specs read it from `GET /auth/terms`
  (`helpers/auth.ts` `fetchCurrentTermsVersion()`). `helpers/terms-route.ts`
  makes the page load an old version, to test `400 terms_outdated`.
- Documents Manager happy path (#255): `documents/documents-happy-path.spec.ts`
  (seed via multipart API, no Proton; `:visible` / `visible=true` locators).
- `scripts/activate-user.sh` (SQLite `active=1`) is retired; do not use it.

## Shared UI helpers

`helpers/ui.ts` holds helpers shared across manager and smoke specs:

- `visibleLabel` — Expo web visible control
- `signInToHub` / `signInAs` — login → manager hub
- `screenshotProof` — proof PNG under artifacts dir
- `utcYmd` — UTC `YYYY-MM-DD` for form dates

Prefer these over copy-paste locals in new scenarios.

## Suite map

| Area | Spec path | Notes |
|------|-----------|--------|
| Smoke | `tests/smoke.spec.ts` | Sign-in to manager hub (#254) |
| Auth UI | `tests/auth-signup-verify.spec.ts`, `tests/auth-password-reset.spec.ts` | Capture mail (#259). Signup: Terms checkbox blocks submit with no `POST /auth/signup`, Terms link opens `/terms`, checked signup sends `accepted_terms_version` and reaches the hub (#341). A version change with the form open gives `terms_outdated`, a clear checkbox, and kept fields (#419) |
| Auth Terms gate | `tests/auth-terms-gate.spec.ts` | Seeded admin (NULL Terms): API login gives `403 terms_acceptance_required` with no token; accept of an old version shows the current Terms and asks again (#419); UI sign in, `/accept-terms`, "I accept", hub (#342). Changes the admin row, so serial with no retries |
| Health | `health/happy-path.spec.ts` | Member, reading, visit (#256) |
| Documents | `documents/documents-happy-path.spec.ts` | Open + edit seeded doc (#255) |
| Car | `car/happy-path.spec.ts` | Create, maintenance, edit, deactivate, delete (#257) |
| Car Document links | `car/document-links.spec.ts` | Create-from-Car insurance, registration and receipt; pick an existing Document (epic #298). Shared Car helpers: `car/ui.ts` |
| Documents live extract | `documents/extract-from-file-live.spec.ts` | Real Cloudflare Workers AI, one request each run (#330, #316). Needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`; skipped locally without them, fails in CI without them. It also checks the extractions-left hint (20 → 19). The 19 comes from the POST body, with no extra provider request and no limits GET after the extract (#333). Fixture: [`fixtures/README.md`](fixtures/README.md) |

Playwright `testMatch` includes `tests/**`, `health/**`, `documents/**`, and `car/**`.

Agent overview: [docs/agents/testing.md](../docs/agents/testing.md). Live branch UI proof still uses [`.cursor/skills/manual-test/`](../.cursor/skills/manual-test/); prefer this suite for shared manager coverage.

## Run the live extract test locally

`documents/extract-from-file-live.spec.ts` is the only spec that calls
`POST /documents/extract`. Do not add the call to other specs. It sends one
real Cloudflare Workers AI request for each run, and it has `retries: 0`. It reads `limits`
from the POST body `{ fields, limits }`. It checks that the form hint shows
that count, and that the page sends no `GET /documents/extract/limits` after
the extract.

```bash
export CLOUDFLARE_ACCOUNT_ID=<your account id>   # generate-env.sh writes both to .e2e.env
export CLOUDFLARE_API_TOKEN=<your dev token>
./run-e2e.sh documents/extract-from-file-live.spec.ts
```

With manual steps, export both before `bash scripts/up.sh`. An empty
`CLOUDFLARE_AI_MODEL` means the backend default. Each run uses about 7 of the
10,000 free neurons a day. A "Cloudflare quota" failure (HTTP 429) means that
the neurons are used up. Do not run the test again until they reset (00:00
UTC). In CI, the values come from the GitHub Actions secrets
`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`.

The test reads the usage count with a read-only SELECT (`helpers/db.ts`).
It reads `E2E_DB_PATH` on the host first. When that file is missing (the
Docker daemon resolves the `backend/data` bind mount on its own side), it
copies the DB out of `lifemancloud_dev` with `docker compose exec` and
queries the copy. The mail helpers use the same fallback (`helpers/docker.ts`).

## Parallel runs

`scripts/generate-env.sh` sets a unique `COMPOSE_PROJECT_NAME`, ports, and
capture subdirectory from `GITHUB_RUN_ID` (or the local PID). Alloy is not
started for e2e. Stack images build locally on the runner or host (no ECR).

`stack:down` removes the containers, the named volumes, and the local images of
the project in `.e2e.env`. The SQLite files in `backend/data` (bind mount) and
the Docker build cache stay. `--keep-stack` keeps all of these items until you
run `npm run stack:down`. A second `stack:up` overwrites `.e2e.env`. Then
`stack:down` finds only the newest run. Do not set `COMPOSE_PROJECT_NAME` to the
name of a different stack (for example `lifemancloud`). `stack:down` deletes the
volumes of that project.

## Artifacts

Do not commit PNG screenshots or captured `.eml` files. Playwright writes
failure screenshots under `test-results/` (gitignored). On CI failure, download
Actions artifact `e2e-playwright-<run_id>-<attempt>` (`e2e/test-results/` and
`e2e/playwright-report/`). Capture mail lives under `backend/data/` (gitignored).
