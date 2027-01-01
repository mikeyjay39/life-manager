# Testing (agents)

Parent hub: [../../AGENTS.md](../../AGENTS.md).

Match CI: [`.github/workflows/main.yml`](../../.github/workflows/main.yml).

**Triggers:** `pull_request` runs unit, integration, backup, and gateway tests when the PR is ready (path filters apply). The **`e2e-tests`** job runs when the PR **base** is `main` (and on **push to `main`**). Story PRs into a feature branch do not get Actions e2e; workers dry-run locally. On **push to `main`**, after unit, integration, backup, gateway, and e2e pass, CI builds and pushes prod images to ECR only when their directories changed (`backend/` → `lifemancloud-backend`, `frontend/` → `lifemancloud-frontend`, `nginx/` → `lifemancloud-gateway`, `observability/` → `alloy`), then always deploys on Lightsail via SSH. The `path-filter` job is push-skipped; test and deploy jobs use `always()` plus explicit `needs.*.result == 'success'` so a skipped `path-filter` does not skip ECR/Lightsail. Sequence diagram: [architecture.md — CI deploy to AWS](../architecture.md#ci-deploy-to-aws-merge-to-main).

**Manual Lightsail relaunch:** workflow [`.github/workflows/deploy-lightsail.yml`](../../.github/workflows/deploy-lightsail.yml) (`workflow_dispatch`). Use **Actions → Deploy Lightsail → Run workflow** to pull `main` and redeploy existing `:latest` images without running tests or rebuilding ECR.

**deliver-feature story PRs:** base is the feature branch, so Actions does not run. Workers must run the unit and integration commands below locally inside **pr-review-loop** (see [`.cursor/skills/deliver-feature/`](../../.cursor/skills/deliver-feature/)).

## Commands

**Gateway redirect (real nginx in Docker, CI job `gateway-tests`):** checks that each old hostname redirects with the same path and query, still answers ACME, and clears browser storage, and that the committed nginx template is up to date. It runs when `nginx/**`, the generator, a tenant `meta.ts`, `scripts/tests/**`, or the workflow file changes, and on each push to `main`.

```bash
scripts/tests/nginx-redirect.test.sh
```

**Backup tool (bats in Docker, CI job `backup-tests`):** covers the snapshot, the upload (local folder and `rclone serve s3`), the restore round trip (`run-backup.sh`, then `restore.sh`, with a temporary key and no R2), `install.sh`, and the alert queries (`tools/backup/alerts/*.logql`) on a local Loki. It runs when `tools/backup/**` or the workflow file changes, and on each push to `main`. See [../../tools/backup/README.md](../../tools/backup/README.md).

```bash
docker build --target test tools/backup
```

**Frontend (Vitest):**

```bash
cd frontend && npm ci && npm run test:run
npm run lint   # if frontend changed
```

`frontend/eas-upload.test.ts` fails when a secret file can get into the EAS upload, so the CI `frontend` path filter also includes `.easignore` and `.gitattributes`.

**Playwright e2e (top-level `e2e/`, CI job `e2e-tests`):** owns `@playwright/test` under `e2e/` (not Vitest). Boots **docker-dev** (`lifemancloud_dev` + `frontend_dev` only). Images build on the runner (or local host); do **not** pull ECR for e2e. Mail: `EMAIL_PROVIDER=capture` (`file` is an alias) with a unique `EMAIL_CAPTURE_DIR` under `backend/data/` — never Resend; not body-redacted `log`. Read verify/reset links from the captured `.eml` files. `APP_PUBLIC_BASE_URL` is the e2e frontend origin. Alloy/Grafana are optional and skipped. Unique `COMPOSE_PROJECT_NAME` / ports / capture path per run. Wait/retry on `GET /api/health` (`up` / `"up"`) and the frontend URL before tests.

Chromium: run `npm run playwright:install` in `e2e/` (local and CI). Browsers are **not** committed in git.

On failure, CI uploads Actions artifact `e2e-playwright-<run_id>-<attempt>` from `e2e/test-results/` and `e2e/playwright-report/`. Do not commit PNGs or captured `.eml`.

```bash
cd e2e && ./run-e2e.sh          # preferred local wrapper (headless; tears down on exit)
# or: ./run-e2e.sh --headed     # visible browser when DISPLAY works
cd e2e && npm ci && npm run playwright:install
npm run stack:up && npm run stack:wait
npm run test:e2e
npm run stack:down   # also removes the volumes and images of the run
```

Details: [../../e2e/README.md](../../e2e/README.md). Auth e2e (#259): `createEphemeralUser()` reads the Terms version from `GET /auth/terms`, signs up, reads the captured verify link, and verifies via API; UI specs cover signup/verify and password-reset. Login Terms gate: `e2e/tests/auth-terms-gate.spec.ts` (#342) uses the seeded admin (NULL Terms): API login `403`, then an accept with an old version (`400 terms_outdated`, the screen loads the Terms again), then a UI sign in, accept, hub. The signup spec also covers `terms_outdated`; `helpers/terms-route.ts` makes the page load an old version. It accepts the Terms for the admin, so it passes one time for each e2e database (the SQLite file can stay after `stack:down`; CI starts with a new one). Health: `e2e/health/happy-path.spec.ts` (#256). Documents: `e2e/documents/` (#255). Car: `e2e/car/happy-path.spec.ts` (#257) — create, maintenance, edit, deactivate, and delete. Car Document links: `e2e/car/document-links.spec.ts` (epic #298) — create-from-Car insurance, registration and receipt, and pick an existing Document. Documents live extract: `e2e/documents/extract-from-file-live.spec.ts` (#330) sends one real Cloudflare Workers AI request for each run. It needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`: it skips locally without them and fails in CI without them. To run it locally, export both before the stack starts, then run `./run-e2e.sh documents/extract-from-file-live.spec.ts`. The spec reads `limits` from the POST body `{ fields, limits }`, checks the form hint, and checks that no `GET /documents/extract/limits` follows the extract. No other spec may call `POST /documents/extract`. See the e2e README suite map.

**Playwright (manual-test skill):** `playwright` remains a frontend devDependency for [`.cursor/skills/manual-test/`](../../.cursor/skills/manual-test/). Fetch Chromium with `cd frontend && npm run playwright:install`. For shared manager coverage, prefer the top-level `e2e/` suite; keep the skill for live branch proof.

**Backend unit:**

```bash
./backend/scripts/write_rev.sh
cargo test --lib --workspace --manifest-path backend/Cargo.toml
```

**TypeScript DTO export** (CI also checks generated output is committed):

```bash
./backend/scripts/export_ts_bindings.sh
git diff --exit-code -- frontend/lib/api/generated/
```

**Backend integration** (Docker via testcontainers — `backend/tests/common/`):

```bash
./backend/scripts/write_rev.sh
cd backend && cargo test --test '*'
```

**Rust formatting** (CI job `backend-unit-tests` runs this check before the tests):

```bash
cargo fmt --all --manifest-path backend/Cargo.toml -- --check
```

**Optional Rust check** (installed in CI; CI does not run it):

```bash
cargo clippy --workspace --manifest-path backend/Cargo.toml --all-targets -- -D warnings
```

## Layout

- Frontend: co-locate `*.test.tsx` next to components (Vitest)
- Backend unit: `#[cfg(test)]` in modules (e.g. `document_handler.rs`)
- Backend integration: `backend/tests/*_tests.rs`
- Headless e2e: top-level `e2e/` (Playwright + docker-dev; CI job `e2e-tests`)

## Ignored tests

Some tests can use `#[ignore]`. Normal `cargo test --test '*'` **does not run** them unless `--ignored`. Do not assume they passed.

## BDD / Gherkin style

Add behavior-focused unit tests for new features whenever possible. Use **Given / When / Then** via test names, Arrange–Act–Assert, and/or comments. Reuse **Given\*** fixtures or setup helpers.

**Frontend example (Vitest):**

```typescript
it('given no token when rendering then shows sign-in message', () => {
  // Given
  mockUseAuth.mockReturnValue(defaultAuth({ token: null }));
  // When
  render(<DocumentList />);
  // Then
  expect(screen.getByText('Sign in to see your documents.')).toBeTruthy();
});
```

**Backend example (Rust):**

```rust
#[tokio::test]
async fn test_get_document() {
    // Given
    let GivenUserAndDocuments { auth_user, document1_id, .. } = given_user_and_documents().await;
    // When
    let response = get_document(auth_user, State(...), Path(document1_id)).await;
    // Then
    assert_eq!(response.status(), StatusCode::OK);
}
```

See [../../backend/AGENTS.md](../../backend/AGENTS.md) and [../../frontend/AGENTS.md](../../frontend/AGENTS.md) for stack-specific patterns and example files.
