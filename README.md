# Lifemancloud

## Dev Container
The dev container contains all dependencies needed and mounts your neovim config. You can build and run the app
from there as well run the integration tests.

Scripts live in [`dev-container/`](dev-container/). They resolve their own directory, so run them from the repo root.

- **Build** (includes host user/GID args, `--network=host`, and `--no-cache`):
```bash
./dev-container/build-image.sh
```

- **Run** and connect to the container:
```bash
./dev-container/run.sh
```

## How to run

### Full stack (`build_and_start_app.sh`)

From the repository root (not inside the dev container if you rely on host Docker):

```bash
./build_and_start_app.sh <test | dev | docker-dev | prod> [--build-image] [--device]
```

This starts `backend/start_backend.sh` and `frontend/start_frontend.sh` in parallel (except **docker-dev**, which runs only the backend script and serves the frontend from Docker). Each script receives the same profile. Compose and the backend load variables from `.<profile>.env` at the repo root (for example `.prod.env`). The **docker-dev** profile uses the same **`.dev.env`** file as **dev**.

| Profile | Backend | Frontend | Docker Compose (`docker-compose.yml`) |
|--------|---------|----------|----------------------------------------|
| **prod** | Rust server in container `lifemancloud` | Static app in container `frontend`; users normally hit **`gateway`** | `lifemancloud`, `frontend`, `gateway`, `alloy` |
| **dev** | **`cargo run`** on the host (see `APP_PORT`) | **`npx expo start`** on the host (default Expo port **8080**) | *(none — `frontend_dev` is stopped on startup)* |
| **docker-dev** | **`cargo run`** in container `lifemancloud_dev` (source baked into image; images rebuilt on every start) | Expo in container **`frontend_dev`** | `lifemancloud_dev`, `frontend_dev`, `alloy` |
| **test** | `cargo build` only; the API is **not** started by these scripts; **no** Compose services are started | Expo on the host (same as dev) | *(none)* |

**Phone testing (dev):** `./build_and_start_app.sh dev --device` serves the app to Expo Go on your LAN. See [Test on a phone](docs/development_faq.md#test-on-a-phone-expo-go).
**Android APK (prod):** an EAS build gives a standalone APK that uses the prod backend. Each tenant has one APK profile. See [Build an Android APK](docs/development_faq.md#build-an-android-apk-production).

**Ports (defaults)** — override `APP_PORT` / service ports in `.<profile>.env`, or set Compose variables (for example `NGINX_PORT`) when invoking Docker Compose. For **parallel worktrees** on **dev**, `./build_and_start_app.sh dev` writes gitignored **`.env.tilt.ports`** (`APP_PORT=3000+N`, `FRONTEND_PORT=8080+N`) so stacks do not share **3000** / **8080** — see [docs/development_faq.md](docs/development_faq.md#parallel-worktrees-manual-test).

| Port / setting | What uses it |
|----------------|----------------|
| **`APP_PORT`** (default **3000**) | Backend HTTP: host process in **dev**, published by **`lifemancloud_dev`** in **docker-dev**, published by container **`lifemancloud`** in **prod**. |
| **`NGINX_PORT`** (default **80**) | Host port for **`gateway`** in **prod** (`/` → frontend, `/lifemancloud/api` → v1 API, `/api` → health/version). Often the main browser URL. |
| **`FRONTEND_PORT`** (default **8080**) | Host port for the **`frontend`** container in **prod** (direct access; prefer **`gateway`** for one origin). Same variable maps **`frontend_dev`** (Expo in Docker) in **docker-dev**. Host Expo in **dev**. |

### Grafana Cloud logs (prod and docker-dev)

The **`alloy`** service (**prod** and **docker-dev** profiles) ships Docker logs from the **`lifemancloud`** Compose project to [Grafana Cloud Loki](https://grafana.com/products/cloud/logs/). It also ships the host journal of [`lifemancloud-backup.service`](tools/backup/README.md). Query logs in your Grafana Cloud stack (**Explore** → Loki); there is no log UI on the gateway. For the backup email alerts, see [`tools/backup/alerts/README.md`](tools/backup/alerts/README.md).

Add these to **`.prod.env`** and/or **`.dev.env`** (both git-crypt):

```bash
GRAFANA_LOKI_URL=https://logs-prod-XXX.grafana.net/loki/api/v1/push
GRAFANA_LOKI_USERNAME=<instance-id>
GRAFANA_CLOUD_API_KEY=<access-policy-token>
GRAFANA_LOKI_ENVIRONMENT=prod         # use local in .dev.env for docker-dev
```

Obtain Loki credentials from Grafana Cloud → **Connections** → **Loki** (or the Docker integration wizard). Set **`GRAFANA_LOKI_ENVIRONMENT`** to **`prod`** in **`.prod.env`** and **`local`** in **`.dev.env`** so local and prod logs are easy to filter. Example Explore queries (use the same value you set in **`GRAFANA_LOKI_ENVIRONMENT`**):

- `{environment="prod", service="lifemancloud"}`
- `{environment="prod", service="gateway"} |= "error"`
- `{environment="prod", service="lifemancloud-backup"}`
- `{environment="local", service="lifemancloud_dev"}`

Config: [`observability/loki-ship.alloy`](observability/loki-ship.alloy) (baked into the **`alloy`** image via [`observability/Dockerfile`](observability/Dockerfile); rebuild after editing: `docker compose --env-file .dev.env --profile docker-dev build alloy`).

**Verify Alloy is shipping logs**

1. **Config loaded** — Alloy logs should mention `loki.source.docker` / `loki.write` on startup (not only `http` / `cluster`):

   ```bash
   docker compose --env-file .dev.env --profile docker-dev logs alloy | rg 'loki\\.|error|level=error'
   ```

2. **Config file is a file inside the container** (not a directory left from an old bind mount):

   ```bash
   docker exec lifemancloud_alloy head -3 /etc/alloy/config.alloy
   ```

3. **Metrics** — with the stack running, check counters ( **`loki_write_sent_entries_total`** should increase after app containers log):

   ```bash
   curl -s http://127.0.0.1:12345/metrics | rg 'loki_write_(sent|dropped)_entries_total'
   ```

   If **`loki_write_dropped_entries_total`** increases or **`sent`** stays at 0, check Alloy logs for 401/403 (bad token) or URL errors.

4. **Grafana Explore** — pick the **Loki** data source for your Cloud stack, set time range to **Last 15 minutes**, and query using your **`GRAFANA_LOKI_ENVIRONMENT`** value, e.g. `{environment="local", service="lifemancloud_dev"}`.

5. **Common failures in Alloy logs** — `docker compose ... logs alloy`:
   - **`timestamp too old`** — Alloy replayed old Docker log files; rebuild **`alloy`** after pulling (config drops lines older than 14d). One-time fix: `docker volume rm lifemancloud_alloy_data` then recreate **`alloy`** so positions reset after the drop stage is in place.
   - **`401` / `403`** — wrong **`GRAFANA_LOKI_USERNAME`** or **`GRAFANA_CLOUD_API_KEY`**.
   - **`max entry size '262144' bytes exceeded`** — a log line exceeded Grafana Cloud's 256 KiB limit (common with **`RUST_BACKTRACE=full`** or huge debug output). Config drops lines over 240 KiB before push. Rebuild **`alloy`**: `docker compose --env-file .dev.env --profile docker-dev build alloy && docker compose --env-file .dev.env --profile docker-dev up -d --force-recreate alloy`.

If an old bind mount left **`observability/config.alloy`** as a **directory** on the host, remove it before recreating Alloy:

```bash
rm -rf observability/config.alloy observability/grafana observability/loki-config.yaml
docker compose --env-file .dev.env --profile docker-dev up -d --force-recreate alloy
```

The Compose file is **`docker-compose.yml`** at the repo root; its header comments describe gateway routing and **`EXPO_PUBLIC_API_BASE_URL`**. For **prod**, `start_backend.sh` runs `docker compose build` for `lifemancloud`, `gateway`, and `frontend` before `up` when **`--build-image`** is passed so nginx templates stay in sync with the repo. **docker-dev** always rebuilds `lifemancloud_dev` and `frontend_dev` before `up`.

**Dev note:** Use **dev** for host `cargo run` + host Expo, or **docker-dev** for both in Docker (same **`.dev.env`**). Switching profiles stops the other workflow’s containers and frees ports.

**Prod note:** `frontend/start_frontend.sh` exits immediately in prod and docker-dev; the UI is served from Docker.

Architecture diagrams (workspace layout, routing, deployment): [`docs/architecture.md`](docs/architecture.md).

To move an existing prod server from the old infrastructure names, use the [rename runbook](docs/runbooks/rename-prod-to-lifemancloud.md).

More detail on API URLs and mobile: [`docs/development_faq.md`](docs/development_faq.md).

### Backend app only
```bash
cd backend && cargo run
```

Uses `APP_PORT` from your environment (see `.dev.env` at the repo root for profile defaults, or `backend/.env` for bare `cargo run`).

### Document extraction (Cloudflare Workers AI)

`POST /lifemancloud/api/v1/documents/extract` reads Document form fields through Cloudflare Workers AI (see [docs/agents/api.md](docs/agents/api.md)). Workers AI does not train on the content and does not keep it (#316). The backend reads these variables at startup:

| Variable | Default | Use |
|----------|---------|-----|
| `CLOUDFLARE_ACCOUNT_ID` | not set | Cloudflare account ID (32 hex characters). |
| `CLOUDFLARE_API_TOKEN` | not set | API token from the "Workers AI" token template. When it or the account ID is not set or blank, extraction is off and the endpoint returns 503. Keep it in the git-crypt env files only. The docker-dev e2e stack reads both from the environment (CI: Actions secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`). The backend never logs the token. |
| `CLOUDFLARE_AI_MODEL` | `@cf/google/gemma-4-26b-a4b-it` | Workers AI model id. The model must accept images and `response_format` `json_schema`. |
| `CLOUDFLARE_API_BASE_URL` | `https://api.cloudflare.com/client/v4` | API base URL. Integration tests set it to a wiremock server. |

The prod token is in the git-crypt `.prod.env` file. The owner manages it. Do not turn on AI Gateway logging or caching for this account: they store content. The extract file leaves the Proton boundary and goes to Cloudflare. See [Extract From File workflow](docs/development_faq.md#extract-from-file-workflow).

## Example API calls

```bash
# Health check
curl --location 'http://127.0.0.1:3000/api/health'

# Get a document by UUID
curl --location 'http://127.0.0.1:3000/lifemancloud/api/v1/documents/550e8400-e29b-41d4-a716-446655440000'

# Create a document
curl -X POST -H "Content-Type: multipart/form-data" \
  -F "json={\"title\":\"MYTEST\",\"content\":\"this is an example\"}" \
  -F "file=@README.md" \
  'http://127.0.0.1:3000/lifemancloud/api/v1/documents'
```


## Installation

### Diesel

See this tutorial: https://diesel.rs/guides/getting-started

Install the Diesel command-line interface for SQLite:

```bash
cargo install diesel_cli --no-default-features --features sqlite
```

Set up the database and run migrations:

```bash
cd backend
export DATABASE_URL=./data/test.db
diesel setup
diesel migration run
cd libs/auth
diesel migration run --config-file diesel.toml
```

The server and integration tests also apply both migration sets automatically on startup.

## Domain status

#### Document Manager (shipped)
* Store documents owned by the auth user (Proton Drive file refs on web)
* **UI:** create, list, preview, and delete live on the **Document Manager** screen (`DocumentManagerScreen`); Home is the manager hub only
* **Expiry alerts (shipped):** the user turns them on for each Document that has an expiry date. Each lead day that becomes due shows in the **Alerts** list and in the menu badge, and the app sends a reminder email. Design: [docs/architecture.md](docs/architecture.md#document-expiry-alerts)
* **Not shipped:** alerts for Cars and Health ([#376](https://github.com/mikeyjay39/lifemancloud/issues/376)), default lead days that the user can set ([#377](https://github.com/mikeyjay39/lifemancloud/issues/377)), and email opt-out and push notifications ([#378](https://github.com/mikeyjay39/lifemancloud/issues/378))

### Health Manager (epic #104 — shipped MVP)
* **Shipped:** `HealthMember` create / update / soft-deactivate (no hard-delete MVP); `HealthReading` create / list / update / delete; `DoctorVisit` create / list / update / delete; Health Manager screen with members, vitals, charts, and doctor visits
* **Units:** backend and API store **metric only** (`height_cm`, `weight_kg`, …). The UI may show imperial; conversion is **client-side** before POST/PUT. Do not send imperial fields to the API.
* **Ownership:** the auth user owns `HealthMember` rows (`user_id`). `HealthReading` and `DoctorVisit` store `HealthMemberId` (and denormalized `user_id` for auth). They do **not** share Document storage or Proton refs.
* **UI:** HealthMembers, vitals, charts, and doctor visits are managed on the **Health Manager** screen (`HealthScreen`), not on Home/Documents. Routes: [docs/agents/api.md](docs/agents/api.md).

### Location Manager (planned)
* Integrate with Google's "find my device" feature to show location of everyone on a map

### Car Manager (epic #121 — shipped MVP)
* **Shipped:** `Car` create / update / soft-deactivate / hard-delete; `CarMaintenanceEvent` create / list / update / delete; Car Manager screen with Cars, maintenance history, and charts (odometer, event types, cost)
* **Ownership:** the auth user owns `Car` rows (`user_id`). `CarMaintenanceEvent` stores `CarId` (and denormalized `user_id` for auth). Hard-delete of a Car cascades its events (FK `ON DELETE CASCADE`).
* **Document links:** optional UUID refs only (`insurance_document_id`, `registration_document_id` on Car; `document_id` on events). Document stays a separate aggregate. No shared storage or Proton refs on Car rows.
* **Create-from-Car (epic #298):** create insurance / registration / maintenance-receipt Documents from Car Manager, or pick existing ones. The Car or event Save creates the Document and links it in one transaction. A ConfirmDialog shows before a create replaces a link. Inactive Cars cannot create Documents. Agent UX notes: [frontend/AGENTS.md](frontend/AGENTS.md#car-document-links-create-from-car).
* **UI:** Cars, maintenance, and charts are managed on the **Car Manager** screen (`CarScreen`), not on Home/Documents. Routes: [docs/agents/api.md](docs/agents/api.md).
* **Out of scope (MVP):** fuel/MPG. A linked insurance or registration Document can have [expiry alerts](#document-manager-shipped). A Car has no alert of its own ([#376](https://github.com/mikeyjay39/lifemancloud/issues/376)).

### Receipt Manager (planned)
* Upload and store receipts. Possibly parsing info such as vendor name, date, and amount from
the receipt image

```mermaid
---
title: Aggregates (Lifemancloud)
---

flowchart TD
  U[auth user_id]
  U --> D["Document\n(metadata + optional Proton)"]
  D -. "optional" .-> A["Alert\n(expiry lead days)"]
  U --> HM[HealthMember]
  HM --> HMid[HealthMemberId]
  HMid --> HR["HealthReading\n(metric vitals, SQLite)"]
  HMid --> DV["DoctorVisit\n(SQLite diary)"]
  U --> C[Car]
  C --> Cid[CarId]
  Cid --> CME["CarMaintenanceEvent\n(SQLite diary)"]
  C -. "optional UUID refs" .-> D
  CME -. "optional document_id" .-> D
```

Document, Health, and Car do **not** share storage. Health and Car rows live in SQLite only. Document links from Car are UUID refs only.

## License

Copyright (c) 2026 Michael Jeszenka. All rights reserved.

This repository is public for portfolio purposes. You may view the code, but
you may not copy, modify, distribute, or use it without prior written
permission. See [LICENSE](LICENSE) for the full terms.
