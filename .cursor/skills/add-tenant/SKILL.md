---
name: add-tenant
description: >-
  Add a new product tenant to Lifemancloud (backend TenantMount, frontend
  registry, nginx TLS routing, committed generated nginx config). Use when
  adding a tenant, second tenant, multitenancy pilot, or prod subdomain like
  foo.jeszenka.com. Requires DNS A record already configured by the user.
disable-model-invocation: true
---

# Add tenant

End-to-end workflow for a new prod tenant. **The user creates the DNS A record manually** before invoking this skill.

## Prerequisites (user — manual)

1. DNS **A record**: `<tenant-id>.jeszenka.com` → prod server public IP
2. Confirm resolution: `dig +short <hostname>` returns the server IP

If DNS is missing, stop and tell the user to add the record first.

## Inputs (ask once)

| Field | Default | Notes |
|-------|---------|-------|
| `tenant_id` | — | kebab-case, matches mount path `/<tenant_id>` |
| `display_name` | derived from id | Shown in UI |
| `hostname` | `<tenant_id>.jeszenka.com` | Prod subdomain |
| `scope` | `auth-only` | `auth-only` or `full` (documents API + UI) |

## Checklist

Copy and track progress:

```text
- [ ] DNS resolves for <hostname>
- [ ] nginx/tenants.prod.json — new entry
- [ ] Backend — TenantMount crate wired in backend/src/lib.rs
- [ ] Backend — separate DB env var (TEST_TENANT_DATABASE_URL pattern: file:./data/<tenant-id>.db)
- [ ] Frontend — tenants/<id>/meta.ts (include prod hostname + .localhost)
- [ ] Frontend — config.ts, screens/, registry.ts, modules.ts
- [ ] Frontend — config.ts sets `hasTerms` (`true` only when the backend serves Terms for the tenant)
- [ ] Frontend — new item in app-variants.json (unique androidPackage and scheme)
- [ ] Frontend — new APK profile in eas.json
- [ ] ./scripts/generate-nginx-tenant-servers.sh — commit output
- [ ] Tests — backend integration + frontend resolve.test.ts
- [ ] Docs — api.md, architecture.md, development_faq.md, backend/AGENTS.md
- [ ] Remind user: build the APK after deploy and back up the new keystore
- [ ] Remind user: merge/deploy runs provision-tenant-tls on server; cron renews certs
```

## Step-by-step

### 1. Registry

Add to [`nginx/tenants.prod.json`](nginx/tenants.prod.json):

```json
{
  "id": "<tenant_id>",
  "hostname": "<hostname>",
  "mountPath": "/<tenant_id>",
  "scope": "auth-only"
}
```

Only **one** tenant may have `"default": true` (`lifemancloud`). That tenant’s cert is used on the nginx catch-all `default_server` (unknown Host / IP-only → `444`); named tenant vhosts are not `default_server`.

### 2. Backend

Follow existing patterns:

| Scope | Reference |
|-------|-----------|
| `auth-only` | [`backend/libs/test-tenant/`](backend/libs/test-tenant/) |
| `full` | [`backend/libs/lifemancloud/`](backend/libs/lifemancloud/) |

Wire mount in [`backend/src/lib.rs`](backend/src/lib.rs). Add workspace member in [`backend/Cargo.toml`](backend/Cargo.toml).

Env var naming: `<TENANT_ID_UPPER>_DATABASE_URL` or reuse `TEST_TENANT_DATABASE_URL` pattern — add to `.dev.env`, `.test.env`, `.prod.env`.

### 3. Frontend

Mirror [`frontend/tenants/test-tenant/`](frontend/tenants/test-tenant/) or `lifemancloud` for `full` scope.

**Required in `meta.ts`:**

```ts
hostnames: ['<hostname>', '<tenant_id>.localhost'],
mountPath: '/<tenant_id>',
apiV1Prefix: '/<tenant_id>/api/v1',
```

Register in [`frontend/lib/tenant/registry.ts`](frontend/lib/tenant/registry.ts) and [`frontend/lib/tenant/modules.ts`](frontend/lib/tenant/modules.ts).

#### Android APK

Add an item to [`frontend/app-variants.json`](../../../frontend/app-variants.json) with these fields: `tenantId`, `name` (equal to `displayName`), `scheme`, `androidPackage`, `icon`, `androidAdaptiveIcon`, `splashImage`, `cameraPermission`.

Add a profile to [`frontend/eas.json`](../../../frontend/eas.json):

```json
"<tenant_id>-apk": {
  "android": { "buildType": "apk" },
  "env": {
    "EXPO_PUBLIC_API_BASE_URL": "https://<hostname>",
    "EXPO_PUBLIC_TENANT": "<tenant_id>"
  }
}
```

- The package id and the scheme must be unique.
- Do not change a package id after a release.
- Tests fail when a registered tenant has no variant or no profile.
- Each package id has its own keystore. The owner must back up each one.
- The first build of a new package id asks to generate a keystore. The EAS free plan has a monthly build limit.
- The owner builds the APK. See [Build an Android APK](../../../docs/development_faq.md#build-an-android-apk-production).

### 4. Generate nginx (local — commit output)

```bash
./scripts/generate-nginx-tenant-servers.sh
```

Commits [`nginx/generated/tenant-servers.conf.template`](nginx/generated/tenant-servers.conf.template). **Do not hand-edit** the generated file.

The script validates hostnames against frontend `meta.ts` and `mountPath === /<id>`.

### 5. Tests and docs

- Backend: integration tests for auth isolation (see [`backend/tests/test_tenant_auth_tests.rs`](backend/tests/test_tenant_auth_tests.rs))
- Frontend: extend [`frontend/lib/tenant/resolve.test.ts`](frontend/lib/tenant/resolve.test.ts) for hostname and `?tenant=`
- Update agent docs per hub definition of done

### 6. Deploy (server — automatic)

[`scripts/deploy-prod-lightsail.sh`](scripts/deploy-prod-lightsail.sh) runs [`scripts/provision-tenant-tls.sh`](scripts/provision-tenant-tls.sh) before gateway recreate. That issues missing Let's Encrypt certs (separate cert per hostname).

Renewal: host cron (not in repo):

```cron
0 0 * * * certbot renew --webroot -w /home/ec2-user/lifemancloud/nginx/certbot/webroot --quiet && docker exec lifemancloud_gateway nginx -s reload
```

Requires `LETSENCRYPT_EMAIL` in `.prod.env`.

## Hard rules

- Never run `generate-nginx-tenant-servers.sh` only on the server — output must be committed from local/CI dev machine.
- Never hand-edit `nginx/generated/tenant-servers.conf.template`.
- Do not commit or push unless this skill’s steps require it (see [AGENTS.md](../../../AGENTS.md)).
- Never run a command that uploads to Expo or EAS (`eas build`, `eas update`, `eas submit`, `eas env:push`, `eas secret`, `expo publish`).
- Do not run `certbot` locally; provisioning is server-only at deploy.

## Additional resources

- TLS and tenant routing: [reference.md](reference.md)
