# Architecture

Overview of the Lifemancloud stack: backend workspace layout, HTTP routing, production deployment, and how dev/test/prod profiles differ.

## Backend workspace

The backend is a Cargo workspace. The **`mikeyjay-server`** binary crate wires Axum routes and depends on library crates under **`backend/libs/`**. Integration tests live in **`backend/tests/`** and exercise the assembled app.

```mermaid
flowchart TB
  subgraph backend["backend/"]
    bin["mikeyjay-server (binary)\nsrc/lib.rs, src/main.rs"]
    subgraph libs["libs/"]
      host["server-host\nAppBootstrap, TenantMount"]
      auth["auth\nJWT login, auth middleware"]
      lm["lifemancloud tenant\nLifemancloudState, own DB pool"]
      tt["test-tenant pilot\nTestTenantState, own DB pool"]
    end
    tests["tests/ (integration)"]
  end

  bin --> host
  bin --> lm
  bin --> tt
  lm --> host
  lm --> auth
  tt --> host
  tt --> auth
  tests --> bin
  tests --> auth
  tests --> lm
  tests --> tt
```

| Crate | Role |
|-------|------|
| **`mikeyjay-server`** | HTTP server entrypoint; stateless top-level routes (`/api/health`, `/api/version`); mounts tenant routers |
| **`server-host`** | Composition-only `AppBootstrap` and `TenantMount` trait — not Axum state |
| **`auth`** | Authentication router and JWT helpers; mounted under each tenant's `/api/v1/auth` |
| **`lifemancloud`** | Primary tenant crate: domain logic, Diesel/SQLite, Document + Alert + Health + Car APIs; owns `LifemancloudState` and `DATABASE_URL` pool |
| **`test-tenant`** | Second tenant (pilot): auth-only API; owns `TestTenantState` and `TEST_TENANT_DATABASE_URL` pool |

Each tenant crate implements `TenantMount`, builds its own state (including DB pool and migrations), and registers `.with_state()` on its nested router only. The parent router has no global Axum state.

Diesel migrations and schema live in **`backend/libs/lifemancloud/`** (see **`backend/diesel.toml`**) and **`backend/libs/auth/`** (see **`backend/libs/auth/diesel.toml`**). Lifemancloud startup runs lifemancloud migrations on its pool; auth migrations run when `AuthStateBuilder` builds auth state for that tenant.

## Tenant domain boundaries

Multitenancy is **composition-based**: each product tenant is a separate Rust crate implementing `TenantMount`, with its own SQLite file, state builder, and API router. Only **`auth`** is shared across tenants today; domain aggregates and tenant UI are not inherited automatically.

| Layer | Shared? | Where |
|-------|---------|-------|
| Auth (login, JWT, `auth_users`) | Yes | `backend/libs/auth/` — mounted per tenant |
| Domain aggregates (Document, Alert, HealthMember, HealthReading, DoctorVisit, Car, CarMaintenanceEvent) | No (today) | `backend/libs/lifemancloud/` only |
| Tenant UI (documents + Alerts + Health Manager + Car Manager) | No (today) | `frontend/tenants/lifemancloud/` only |

```mermaid
flowchart LR
  subgraph shared["Shared libs"]
    authCrate["auth"]
  end
  subgraph tenants["Tenant crates"]
    lm["lifemancloud\nauth + documents + alerts + health + car"]
    tt["test-tenant\nauth only"]
  end
  authCrate --> lm
  authCrate --> tt
```

### Alert domain (lifemancloud)

| Aggregate | Owner | Notes |
|-----------|-------|--------|
| **Alert** | Auth `user_id` | Lead days for one expiry date. A link table connects it to its subject. Today the only subject is a Document. See [Document expiry alerts](#document-expiry-alerts). |

### Health domain (lifemancloud)

| Aggregate | Owner | Notes |
|-----------|-------|--------|
| **HealthMember** | Auth `user_id` | Create / update / soft-deactivate (no hard-delete MVP). Inactive members stay readable by owner. |
| **HealthReading** | Same user; refs `HealthMemberId` | Metric vitals only on the API. Reject **create** when the member is inactive (updates do not require active). Separate from Document. |
| **DoctorVisit** | Same user; refs `HealthMemberId` | Reject **create and update** when the member is inactive. Same Health Manager screen; no Document link. |

**Units policy:** the backend stores metric fields only. Imperial display and conversion live in the frontend (`frontend/lib/health/units.ts` and the Health reading form). Do not add imperial fields to the HTTP API.

**UI:** manage HealthMembers, readings, charts, and doctor visits on `HealthScreen` (lifemancloud only).

### Car domain (lifemancloud)

| Aggregate | Owner | Notes |
|-----------|-------|--------|
| **Car** | Auth `user_id` | Create / update / soft-deactivate / hard-delete. Optional `insurance_document_id` / `registration_document_id` are UUID refs to owned Documents only. Inactive cars stay readable by owner. |
| **CarMaintenanceEvent** | Same user; refs `CarId` | Reject **create** when the Car is inactive. Update and delete stay allowed on inactive Cars. Optional `document_id` is a UUID ref to an owned Document. Hard-delete of a Car cascades events (`ON DELETE CASCADE`). |

**Document coupling:** store UUID refs only. Do not import Document tables or handlers into Car domain code beyond ownership checks at the application boundary.

**UI:** manage Cars, maintenance history, and charts on `CarScreen` (lifemancloud only). Not on Home/Documents.

**Rules:**

- Adding a tenant does **not** copy lifemancloud routes or UI. The new crate must explicitly wire the routes and state it needs (see `lifemancloud_tenant.rs` vs `test_tenant.rs`).
- A `full` entry in [`nginx/tenants.prod.json`](../nginx/tenants.prod.json) means “mirror lifemancloud when authoring the tenant by hand” — not automatic inclusion of documents. See [nginx/README.md](../nginx/README.md#tenantsprodjson-fields) for which registry fields nginx actually reads.
- Procedural checklist for new tenants: [`.cursor/skills/add-tenant/SKILL.md`](../.cursor/skills/add-tenant/SKILL.md).

## HTTP routing

In production, browsers hit the **gateway** (nginx). The gateway forwards API traffic to the Rust server and static assets to the frontend container. In dev, the Expo app usually talks directly to the backend on **`APP_PORT`**.

```mermaid
flowchart LR
  subgraph client["Client"]
    fe["Expo frontend\ntenant apiV1Prefix"]
  end

  subgraph gateway["nginx gateway (prod)"]
    loc1["/lifemancloud/api/*"]
    loc1b["/test-tenant/api/*"]
    loc2["/api/health, /api/version"]
    loc3["/ → static frontend"]
  end

  subgraph server["mikeyjay-server (Axum)"]
    r1["/lifemancloud\nLifemancloudTenant::mount()"]
    r1b["/test-tenant\nTestTenant::mount()"]
    r2["/api/v1\nauth + documents + alerts + health + car\n.with_state(LifemancloudState)"]
    r2b["/api/v1\nauth only\n.with_state(TestTenantState)"]
    r3["/api/health, /api/version\n(stateless top-level)"]
  end

  fe -->|"same-origin /lifemancloud/api/v1/..."| loc1
  fe -->|"same-origin /test-tenant/api/v1/..."| loc1b
  loc1 --> r1 --> r2
  loc1b --> r1b --> r2b
  loc2 --> r3
```

### Route map

| Public path | Handler |
|-------------|---------|
| `/lifemancloud/api/v1/auth/login` | `auth` crate — login |
| `/lifemancloud/api/v1/auth/terms` | `auth` crate — public: the current Terms |
| `/lifemancloud/api/v1/auth/terms/accept` | `auth` crate — accept the current Terms and get a JWT |
| `/lifemancloud/api/v1/documents` | `lifemancloud` — list / create documents |
| `/lifemancloud/api/v1/documents/{id}` | `lifemancloud` — get document by UUID |
| `/lifemancloud/api/v1/documents/extract` | `lifemancloud` — read Document fields from a file through Cloudflare Workers AI |
| `/lifemancloud/api/v1/documents/extract/limits` | `lifemancloud` — extraction limits and units left today |
| `/lifemancloud/api/v1/documents/{id}/alerts` | `lifemancloud` — get / turn on / turn off the alerts of a Document |
| `/lifemancloud/api/v1/documents/{id}/alerts/lead-days/{n}` | `lifemancloud` — add / remove a lead day |
| `/lifemancloud/api/v1/alerts` | `lifemancloud` — list fired alerts |
| `/lifemancloud/api/v1/alerts/{alert_id}/lead-days/{n}/dismiss` | `lifemancloud` — dismiss a fired lead day |
| `/lifemancloud/api/v1/alerts/{alert_id}/lead-days/{n}/snooze` | `lifemancloud` — snooze a fired lead day |
| `/lifemancloud/api/v1/health-members` | `lifemancloud` — list / create HealthMembers |
| `/lifemancloud/api/v1/health-members/{id}` | `lifemancloud` — get / update HealthMember |
| `/lifemancloud/api/v1/health-members/{id}/deactivate` | `lifemancloud` — soft-deactivate |
| `/lifemancloud/api/v1/health-readings` | `lifemancloud` — list / create HealthReadings (metric) |
| `/lifemancloud/api/v1/health-readings/{id}` | `lifemancloud` — update / delete HealthReading |
| `/lifemancloud/api/v1/doctor-visits` | `lifemancloud` — list / create DoctorVisits |
| `/lifemancloud/api/v1/doctor-visits/{id}` | `lifemancloud` — get / update / delete DoctorVisit |
| `/lifemancloud/api/v1/cars` | `lifemancloud` — list / create Cars |
| `/lifemancloud/api/v1/cars/{id}` | `lifemancloud` — get / update / delete Car |
| `/lifemancloud/api/v1/cars/{id}/deactivate` | `lifemancloud` — soft-deactivate Car |
| `/lifemancloud/api/v1/car-maintenance-events` | `lifemancloud` — list / create CarMaintenanceEvents |
| `/lifemancloud/api/v1/car-maintenance-events/{id}` | `lifemancloud` — get / update / delete CarMaintenanceEvent |
| `/test-tenant/api/v1/auth/login` | `auth` crate — login (test-tenant pilot) |
| `/test-tenant/api/v1/auth/protected` | `auth` crate — auth smoke test (test-tenant pilot) |
| `/api/health` | Top-level — liveness |
| `/api/version` | Top-level — git commit |

Full request/response notes: [agents/api.md](agents/api.md). The v1 API prefix is resolved at runtime from the active tenant module (`frontend/lib/tenant/` → `configureApiClient`). Ops endpoints stay at **`/api/*`** so health checks do not move when product APIs are namespaced.

**Proton document upload (web):** file bytes go to Proton Drive from the browser; the backend stores metadata only via `POST /documents/json`. Sequence and trust-boundary diagrams: [development_faq.md — Proton upload workflow](development_faq.md#upload-workflow).

## Document expiry alerts

A user turns alerts on for one Document. An hourly job in the lifemancloud server fires the lead days that are due. Then it sends the reminder emails. The rules are in [backend/AGENTS.md](../backend/AGENTS.md#alerts). The routes are in [agents/api.md](agents/api.md). The UI is in [frontend/AGENTS.md](../frontend/AGENTS.md#document-expiry-alerts-ui). The parts that did not ship are in [README.md](../README.md#document-manager-shipped).

### Tables

The diagram shows only the `documents` columns that the alerts use.

```mermaid
erDiagram
  alerts ||--o| document_alerts : "linked by"
  documents ||--o| document_alerts : "has"
  alerts ||--o{ alert_lead_days : "has"
  alert_lead_days ||--o{ alert_deliveries : "sent as"

  alerts {
    TEXT id PK
    TEXT user_id
    TIMESTAMP created_at
  }
  document_alerts {
    TEXT alert_id PK, FK
    TEXT document_id FK, UK
  }
  alert_lead_days {
    TEXT alert_id PK, FK
    INTEGER lead_days PK
    TIMESTAMP fired_at
    TIMESTAMP dismissed_at
    TIMESTAMP snoozed_until
  }
  alert_deliveries {
    TEXT alert_id PK, FK
    INTEGER lead_days PK, FK
    TEXT channel PK
    TIMESTAMP sent_at
  }
  documents {
    TEXT id PK
    TEXT user_id
    TEXT title
    TIMESTAMP expire_date
  }
```

### Job and email step

```mermaid
sequenceDiagram
  participant Server as TenantMount mount
  participant Job as alert job
  participant Scan as RunAlertScan
  participant DB as SQLite
  participant Mail as EmailSender

  Server->>Job: start_background_jobs (spawn_alert_job)
  loop at start, then each hour
    Job->>Scan: execute
    Scan->>DB: BEGIN IMMEDIATE (DueAlertOrmScanner)
    Scan->>DB: load alerts that have a date and a pending lead day
    Scan->>DB: fire the smallest due lead day if it is pending
    Scan->>DB: retire larger due lead days that are pending
    Scan->>DB: COMMIT
    Scan->>DB: load fired lead days that still need an email
    loop each reminder
      Scan->>DB: read the account email address
      alt no address
        Note over Scan: skip
      else has address
        Scan->>DB: BEGIN IMMEDIATE (ReminderEmailOrmOutbox)
        Scan->>DB: check that the reminder is still pending
        alt no longer pending
          Scan->>DB: COMMIT with no send
        else pending
          Scan->>Mail: send (limit 4 s)
          alt sent
            Scan->>DB: INSERT alert_deliveries
            Scan->>DB: COMMIT
          else error or timeout
            Scan->>DB: ROLLBACK
            Note over Scan: a later scan sends again. A timeout also stops this email step.
          end
        end
        Note over Scan: pause 150 ms
      end
    end
  end
```

## Auth and Terms of Service

Tenants with a Terms policy (today lifemancloud) gate signup and login on the current Terms version. The test-tenant has no Terms. The JWT has no Terms claim. API detail: [agents/api.md](agents/api.md#auth). Steps to change the Terms: [development_faq.md](development_faq.md#terms-of-service).

```mermaid
sequenceDiagram
  actor U as User
  participant FE as Frontend
  participant API as Backend auth
  participant DB as auth_users

  FE->>API: GET .../auth/terms
  API-->>FE: {version, title, last_updated, draft, sections}
  U->>FE: Sign up and tick the Terms checkbox
  FE->>API: POST .../auth/signup {email, password, accepted_terms_version}
  API->>DB: INSERT terms_version, terms_accepted_at
  API-->>FE: 201 check-email message (no JWT)

  U->>FE: Log in
  FE->>API: POST .../auth/login {username, password}
  alt Terms version is current
    API-->>FE: 200 {token}
  else Terms version is old or NULL
    API-->>FE: 403 terms_acceptance_required {current_terms_version, terms_token} (no session JWT)
    Note over FE: Keep only the terms_token (10 minutes) in AuthContext memory.<br/>Open the /accept-terms screen.
    FE->>API: GET .../auth/terms
    API-->>FE: {version, text}
    U->>FE: Accept the Terms
    FE->>API: POST .../auth/terms/accept Bearer terms_token {version}
    API->>DB: SELECT active (user still active?)
    API->>DB: UPDATE terms_version, terms_accepted_at
    API-->>FE: 200 {token}
    Note over FE: Store the JWT. Clear the terms_token.
  end
```

## Production deployment

Compose **prod** profile runs three main app services and an **`alloy`** log shipper.

```mermaid
flowchart TB
  browser["Browser / mobile"]
  gateway["gateway (nginx)\n:NGINX_PORT"]
  frontend["frontend (static Expo web)\n:FRONTEND_PORT"]
  api["lifemancloud (Rust API)\n:APP_PORT"]
  db[("SQLite\nbackend/data")]
  alloy["alloy (log shipper)"]
  grafanaCloud["Grafana Cloud Loki"]
  workersAi["Cloudflare Workers AI (external)"]
  resend["Resend email (external)"]

  browser --> gateway
  gateway -->|"/"| frontend
  gateway -->|"/lifemancloud/api, /test-tenant/api, /api"| api
  api --> db
  api -->|"HTTPS, document extract only"| workersAi
  api -->|"HTTPS, account and reminder emails"| resend
  gateway -->|"stdout"| alloy
  frontend -->|"stdout"| alloy
  api -->|"stdout"| alloy
  alloy -->|"HTTPS push"| grafanaCloud
  operator["operator"]
  grafanaCloud -->|"email alert"| operator
  timer["systemd timer (host)\ndaily 09:00 UTC"]
  backup["lifemancloud-backup.service (host)"]
  journal[("host journal")]
  r2["Cloudflare R2 (external)"]
  timer --> backup
  db -->|"read-only snapshot"| backup
  backup -->|"HTTPS, encrypted files"| r2
  backup -->|"stdout"| journal
  journal -->|"read-only mount"| alloy
```

The backup service runs on the host, not in Compose. See [tools/backup/README.md](../tools/backup/README.md). To restore a database on the operator workstation and install it on the server, see [tools/backup/RESTORE.md](../tools/backup/RESTORE.md). The email alerts for a failed or missing backup are in [tools/backup/alerts/README.md](../tools/backup/alerts/README.md).

The backend calls Cloudflare Workers AI only for `POST /documents/extract`. The image, the scanned page images, or the PDF text leave the Proton boundary. See [development_faq.md — Extract From File workflow](development_faq.md#extract-from-file-workflow).

The backend sends email through Resend when `EMAIL_PROVIDER=resend`. The other providers are for development and tests: see [backend/AGENTS.md](../backend/AGENTS.md#auth-email-port).

Log UI is hosted by Grafana Cloud (14-day retention on free tier), not proxied through the gateway. Set **`GRAFANA_LOKI_URL`**, **`GRAFANA_LOKI_USERNAME`**, **`GRAFANA_CLOUD_API_KEY`**, and **`GRAFANA_LOKI_ENVIRONMENT`** in **`.prod.env`** (and **`.dev.env`** for local **docker-dev** testing). See [`README.md`](../README.md#grafana-cloud-logs-prod-and-docker-dev).

The **`alloy`** log shipper also runs under the **docker-dev** profile (same config; **`GRAFANA_LOKI_ENVIRONMENT=local`** in **`.dev.env`**).

The prod frontend build defaults to an empty **`EXPO_PUBLIC_API_BASE_URL`**, so the browser uses same-origin paths (via the gateway). Override with a full origin when the API is on another host (e.g. physical devices on the LAN).

See **`docker-compose.yml`** header comments and **`nginx/generated/tenant-servers.conf.template`** (generated from **`nginx/tenants.prod.json`**) for proxy rules. Regenerate with **`./scripts/generate-nginx-tenant-servers.sh`** — see **`nginx/README.md`**.

### CI deploy to AWS (merge to `main`)

Workflow: [`.github/workflows/main.yml`](../.github/workflows/main.yml). Pull requests whose **base** is **`main`** run tests only. PRs into other base branches do not start this workflow. A push to **`main`** runs tests (the backup tool tests included), then builds and pushes each prod image to ECR only when its source tree changed (`backend/**`, `frontend/**`, `nginx/**`, `observability/**`); Lightsail deploy always runs after that job. Deploy jobs use `always()` and require each test job `result == success`, because `path-filter` is skipped on push and must not skip ECR/Lightsail.

**Manual relaunch:** [`.github/workflows/deploy-lightsail.yml`](../.github/workflows/deploy-lightsail.yml) — **Actions → Deploy Lightsail → Run workflow**. It SSHs to Lightsail, `git pull origin main`, and runs [`scripts/deploy-prod-lightsail.sh`](../scripts/deploy-prod-lightsail.sh) (pulls existing ECR `:latest`; does not rebuild images or run tests).

```mermaid
sequenceDiagram
  participant Dev as Developer
  participant GH as GitHubActions
  participant ECR as AmazonECR
  participant LS as Lightsail

  Dev->>GH: merge to main
  GH->>GH: frontend, backend, integration, e2e, backup tests
  GH->>GH: paths-filter backend frontend nginx observability
  opt backend changed
    GH->>ECR: push lifemancloud-backend latest and sha
  end
  opt frontend changed
    GH->>ECR: push lifemancloud-frontend latest and sha
  end
  opt gateway changed
    GH->>ECR: push lifemancloud-gateway latest and sha
  end
  opt alloy changed
    GH->>ECR: push alloy latest and sha
  end
  GH->>LS: SSH git pull and deploy-prod-lightsail.sh
  LS->>ECR: docker compose pull prod images
  LS->>LS: docker compose up -d prod profile
  LS->>LS: force-recreate gateway no-deps
  LS->>LS: sudo tools/backup/install.sh (last step)
```

Each image has a default ECR URL in [`docker-compose.yml`](../docker-compose.yml). A `LIFEMANCLOUD_*_IMAGE` variable overrides it. To move an existing server to these names, use the [rename runbook](runbooks/rename-prod-to-lifemancloud.md). The deploy script is [`scripts/deploy-prod-lightsail.sh`](../scripts/deploy-prod-lightsail.sh). The gateway is always recreated after `up -d` so nginx re-resolves fresh upstream container IPs (avoids 502 when only backend/frontend images change).

## Dev, test, and prod profiles

**`build_and_start_app.sh`** and **`backend/start_backend.sh`** select a profile; each loads **`.<profile>.env`** at the repo root (**`docker-dev`** loads **`.dev.env`**).

```mermaid
flowchart TB
  subgraph dev["dev profile"]
    dev_be["Backend: cargo run on host\n:APP_PORT (3000)"]
    dev_fe["Frontend: npx expo start on host\n:8080"]
    dev_url["API URL: http://localhost:3000"]
    dev_be --- dev_fe
    dev_fe --> dev_url
  end

  subgraph dockerDev["docker-dev profile"]
    dd_compose["Compose: docker-dev profile"]
    dd_be["lifemancloud_dev\ncargo run + baked source"]
    dd_fe["frontend_dev\nExpo development target"]
    dd_env[".dev.env"]
    dd_compose --> dd_be
    dd_compose --> dd_fe
    dd_env --> dd_compose
    dd_fe -->|"EXPO_PUBLIC_API_BASE_URL"| dd_be
  end

  subgraph test["test profile"]
    test_be["Backend: cargo build only\n(no server started)"]
    test_fe["Frontend: Expo on host"]
    test_compose["Compose: none"]
  end

  subgraph prod["prod profile"]
    prod_gw["Entry: gateway :NGINX_PORT (80)"]
    prod_fe["frontend container (static)"]
    prod_be["lifemancloud container\n:APP_PORT"]
    prod_url["API URL: same origin as gateway\n(relative /lifemancloud/api/v1/...)"]
    prod_gw --> prod_fe
    prod_gw --> prod_be
    prod_fe --> prod_url
  end
```

| Profile | Backend | Frontend | Compose services | Typical API base |
|---------|---------|----------|------------------|------------------|
| **dev** | Host **`cargo run`** | Host Expo | *(none)* | `http://localhost:3000` |
| **docker-dev** | Container **`lifemancloud_dev`** | Container **`frontend_dev`** | `lifemancloud_dev`, `frontend_dev`, `alloy` | `http://localhost:3000` |
| **test** | **`cargo build`** only | Host Expo | *(none)* | N/A (integration tests spin up the app) |
| **prod** | Container **`lifemancloud`** | Container **`frontend`** via **`gateway`** | `lifemancloud`, `frontend`, `gateway`, `alloy` | Same origin as gateway (empty **`EXPO_PUBLIC_API_BASE_URL`**) |

More detail: [`README.md`](../README.md) (how to run), [`development_faq.md`](development_faq.md) (API URLs, mobile, TLS).
