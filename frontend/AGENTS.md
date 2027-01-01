# Frontend — agent instructions

Hub: [../AGENTS.md](../AGENTS.md) (**Critical Rules** and **Do not assume** apply). API / URLs: [../docs/agents/api.md](../docs/agents/api.md). Tests: [../docs/agents/testing.md](../docs/agents/testing.md).

Update this file and the hub when frontend conventions change.

## Layout

| Path | Role |
|------|------|
| `app/` | Expo Router shell (`(tabs)/`, `login.tsx`, `signup.tsx`, `verify-email.tsx`, `forgot-password.tsx`, `reset-password.tsx`, `_layout.tsx`) — routes are shared across tenants |
| `components/` | Shared UI; co-locate `*.test.tsx` |
| `components/ui/` | Shared primitives: `button.tsx`, `status-bar-inset.tsx` (keeps screens with `AppMenuBar` below the native status bar), `icon-button.tsx` (icon-only secondary button; the label is the accessible name and the tooltip, which shows on web hover or keyboard focus and on a touch long press), manager layout/form/list/feedback helpers (see **Manager UX conventions**), `confirm-dialog.tsx`, `date-picker.tsx` / `date-picker.web.tsx`, `field-label.tsx`, `checkbox.tsx` (role `checkbox` + `accessibilityState.checked`; label sits next to the box so a link in it does not toggle), `text-input.tsx` / `text-input.web.tsx` (editable web keeps real `input`/`textarea` for Vimium; locked web fields use `View`+`Text`). Web focus helpers (`web-focus-ring.ts`, `web-form-enter-submit.ts`) — #201 |
| `components/auth/` | Shared auth UI (`login-form.tsx`, `signup-form.tsx`, `verify-email-panel.tsx`, `forgot-password-form.tsx`, `reset-password-form.tsx`) |
| `lib/terms/` | `fetch-terms.ts` (`GET /auth/terms` and body check); `terms-test-utils.ts` (test fixtures) |
| `lib/auth/` | Token storage plus unauthenticated email flows (`email-flows.ts`: verify / password-reset request+confirm) |
| `contexts/` | `AuthContext` (tenant-scoped token + login), `TermsContext` (server Terms), `ProtonConnectContext` (web Proton Drive session) |
| `hooks/` | Top-level hooks (not under `components/`). `use-web-escape-close.ts` — web Escape closes ConfirmDialog / manager Modals (#201; import `@/hooks/use-web-escape-close`) |
| `lib/tenant/` | Tenant registry, resolution, `TenantProvider`, `useTenant()` |
| `lib/proton-drive/` | Web-only Proton Drive SDK integration (`index.web.ts`); native stub in `index.ts` |
| `lib/document-scan/` | Native camera capture and manual crop of one or more pages (`captureScan`, expo-image-picker and expo-image-manipulator). The caller gives a `cropPage` callback and the limits. One page is a JPEG. More pages are one PDF with one JPEG on each page (`pdf-lib`). `maxPages` is `max_pdf_pages` from the extraction limits, never a constant; `null` (limits not known) means one page. `captureScan` deletes each file that it does not return. `crop-geometry.ts` has the pure rectangle math. `index.web.ts` returns `unsupported`. Use `isScanAvailable()` to check support. |
| `lib/cached-file/` | `deleteCachedFile(uri)` deletes a file only when it is under the app cache folder (`Paths.cache`). A missing file is success. A failure logs `console.warn` and does not throw. `index.web.ts` does nothing. |
| `lib/tenant/theme/` | Theme types, defaults, typography scale (`typography.ts`), `mergeTenantTheme()`, `TenantThemeProvider` |
| `lib/api/` | `client.ts` — `apiFetch`, `authenticatedFetch`, `apiV1`; `types.ts` — generated API DTOs |
| `lib/api/generated/` | ts-rs output from Rust — **do not hand-edit** (see `generated/README.md`) |
| `lib/health/` | Shared Health helpers: `units.ts` (metric/imperial preference + **client-side** conversion; API stays metric-only), `chart-series.ts` (readings → chart points) |
| `lib/car/` | Shared Car helpers: `chart-series.ts` (maintenance events → odometer / cost / event_type chart series; miles only; USD from `cost_cents`) |
| `lib/format/` | Shared locale display helpers: `display.ts` (dates, USD from `cost_cents`, integers). Locale follows device/browser; wire format stays `YYYY-MM-DD` / cents. |
| `tenants/<id>/` | Tenant-owned screens, components, and `config.ts` |
| `constants/` | `theme.ts` — `defaultColors` / product `Fonts` (web sans stack); `config.ts` — `API_BASE_URL` |

Use `@/` path alias (`tsconfig.json`).

**Convention:** code under `tenants/<id>/` is tenant-specific; everything else in `components/`, `contexts/`, and `lib/` (except `lib/tenant/`) is shared.

## Multi-tenant

- Each tenant exports a `TenantModule` from `tenants/<id>/config.ts` (mirrors backend `TenantMount`).
- Register hostnames and mount metadata in `lib/tenant/registry.ts`.
- Each registered tenant also needs one item in `app-variants.json`. It sets the native app identity. `app.config.ts` selects the item with `EXPO_PUBLIC_TENANT`. `app.config.test.ts` guards the list.
- Do not use the `@/` alias in `app.config.ts`. Expo cannot resolve it.
- `TenantProvider` resolves the active tenant at bootstrap (hostname on web, env on native) and configures the API client prefix.
- `useTenant()` exposes `tenant.displayName`, `tenant.screens.Home`, optional `tenant.screens.Documents`, optional `tenant.screens.Health`, optional `tenant.screens.Car`, optional `tenant.screens.Alerts`, and `tenant.apiV1Prefix`.
- **Home** is the manager hub (icon tiles only). Document create/list/Proton live under **Document Manager** (`screens.Documents`), not on Home.
- Optional `screens.Documents` / `Health` / `Car` register manager routes (lifemancloud; test-tenant omits them).
- Optional `screens.Alerts` adds the **Alerts** menu item with a badge. It is not a manager: keep it out of `LIFEMANCLOUD_MANAGERS`, which also makes the hub tiles. Without it, the app sends no `/alerts` request.
- Hub tiles and `AppMenuBar` manager links both read `tenants/lifemancloud/manager-registry.ts` (`LIFEMANCLOUD_MANAGERS`) for labels/icons/routes. Shared icon chrome: see **Icons (menu and hub)** under Manager UX. Hub may show Coming soon; the menu lists only registered managers. Always keep **Home** and **Log Out**. Documents label is **Documents**.
- test-tenant has no optional screens → menu is **Home** + **Log Out** only.
- Required `hasTerms` in `config.ts` turns on the **Terms of Service** link on login/signup (`TermsLink`), the server load for `/terms`, signup and accept, and the signup Terms checkbox. It must agree with the backend (`true` only when `GET /auth/terms` serves Terms). lifemancloud is `true`; test-tenant is `false` (no link, no Terms request; `/terms` shows a fallback).
- `/terms` shows the server Terms. `TermsProvider` (`contexts/TermsContext.tsx`, mounted in `app/_layout.tsx`) holds one shared copy in React state only, never in device storage. `useTermsOnVisit()` sends a new request on each mount; `useTerms()` reads the shared state and `reload`. `fetchTerms` (`lib/terms/fetch-terms.ts`) calls `GET /auth/terms` with no token and checks the body. `TermsLoadStatus` (`components/terms/terms-load-status.tsx`) shows loading, or the error with **Retry**. `/terms` is public whether logged in or not (`app/_layout.tsx` guard).
- Signup and accept use the server Terms; the app has no compiled copy. Both screens call `useTermsOnVisit()`. `SignupForm` gets `terms={tenant.hasTerms ? termsLoader : undefined}`; then submit needs the checkbox ("You must accept the Terms of Service.") and `signup()` sends the loaded version as `accepted_terms_version`. The checkbox is disabled until the Terms load. The form keeps the accepted version, not a boolean, so a new version shows a clear box. On `400 terms_outdated` (`termsOutdated` in the result), the form clears the box, calls `reload`, and keeps the fields. Do not unmount the form during a load. A tenant without Terms shows no checkbox, sends no Terms request, and sends no such key.
- Login Terms gate: a login `403 terms_acceptance_required` keeps `{ termsToken }` in `AuthContext` React state only (never storage, URL or route params; cleared after `TERMS_PENDING_TIMEOUT_MS`, 10 minutes, the same as the server token lifetime). The client never keeps the password. `app/login.tsx` opens `/accept-terms` (`components/terms/accept-terms-screen.tsx`), which calls `acceptTerms` with the version from `useTermsOnVisit()` and does not compare it with any other version. **I accept** is disabled until the Terms load; **Sign out** stays enabled. That sends `Authorization: Bearer <termsToken>` and `{ version }`. The Terms token is not a session token: do not store it or use it for other calls. 200 stores the JWT like login; `400 terms_outdated` keeps the pending login, and the screen loads the Terms again and shows a notice above the text; another 400 or a network error also keeps it; 401 clears the pending login and sets `isSignInAgainRequired` in `AuthContext`, so `/login` shows "Sign in again." until the next login. Do not use a URL flag for this: the route guard can replace the URL before the login screen reads it. The route decision is the pure `resolveAuthRedirect` in `lib/auth/route-guard.ts`: while pending, only `accept-terms`, `terms` and `login` stay open; with no pending login, `accept-terms` goes to `/login`.
- Follow-up: if the menu bar gets crowded with more managers, consider compact overflow; do not add a hamburger in MVP unless needed.
- Local dev options: [../docs/development_faq.md](../docs/development_faq.md#multi-tenant-frontend-dev).

## Tenant theme and branding

Provider order: `TenantProvider` → `TenantThemeProvider` → `AuthProvider` → `TermsProvider` → `ProtonConnectProvider` → `FiredAlertsProvider` (see `app/_layout.tsx`).

**Proton Drive:** `lib/proton-drive/` is resolved to `index.web.ts` on web and `index.ts` (no-op) on native. Document file uploads on web require an active Proton session; native keeps multipart POST to `/documents`. Preview and download of Proton-backed files are also web-only (SDK thumbnail, then full-file download fallback); there is no backend download route — see [development_faq.md](../docs/development_faq.md#preview-and-download-workflow).

Optional `theme` block on `tenants/<id>/meta.ts` — all fields optional; unspecified values use app defaults from `lib/tenant/theme/defaults.ts`:

- **Colors:** `theme.light` / `theme.dark` partial overrides merged over `defaultColors` (includes semantic tokens `surface`, `border`, `muted`, `success`, `warning`, `danger`; unspecified keys keep defaults)
- **Copy:** `theme.copy.loginSubtitle`, `theme.copy.homeTitleSuffix`
- **Assets:** `theme.assets.logo`, `theme.assets.headerImage` (`require()` tenant assets from `tenants/<id>/assets/` or shared `@/assets/images/`)
- **Header:** `theme.headerBackground` for parallax screens (Home hub and login branding). Manager pages use quiet chrome — see below.

**UI convention:** do not import `Colors` directly — use `useColorPalette()` or `useThemeColor()`. Use `useTenantBranding()` for copy and assets. Prefer `components/ui/button.tsx` for CTAs (`primary` | `secondary` | `destructive` | `outline`). For filled tint buttons, use `palette.onTint` for label text and spinners. Form labels: `field-label.tsx` (`required` adds an asterisk; accessible name is label + `, required`). Optional dates: `date-picker.tsx` (`YYYY-MM-DD` or `''`; web `input type="date"`).

Light/dark **mode** is resolved by `useColorScheme()` (`hooks/use-color-scheme.ts` / `.web.ts`). On web, browser `prefers-color-scheme` wins; React Native/OS is the fallback when the browser reports no preference. Native uses OS `Appearance` only.

| Hook / helper | Use for |
|------|---------|
| `useColorPalette()` | Current scheme palette (`tint`, `onTint`, `background`, `text`, `surface`, `border`, `muted`, `success`, `warning`, `danger`, …) |
| `useThemeColor(props, name)` | Themed text/view color with optional per-mode overrides |
| `ThemedText` / `typeStyle(role)` | Product type roles (`pageTitle`, `sectionTitle`, `body`, `meta`) + `Fonts.sans` |
| `useTenantBranding()` | Resolved copy, assets, header background |
| `useNavigationTheme()` | React Navigation theme (primary = tenant tint) |

Tests: wrap UI under test with `TenantThemeTestProvider` + `defaultResolvedTheme` (or a merged theme from `mergeTenantTheme()`).

## Manager UX conventions

Shared patterns for Documents, Health, and Cars. Prefer these over one-off screen styles. Do not invent new layout or feedback APIs when a shared helper already exists.

**Screens that use the pattern today:** `DocumentManagerScreen`, `HealthScreen`, `CarScreen` (and their panels under `tenants/lifemancloud/components/`).

### Layout primitives

Do not invent per-screen width or full-bleed CTA stretch.

`MANAGER_CONTENT_MAX_WIDTH` is **960** (`manager-layout.ts`). Documents, Health, and Cars all share that content max width via `ManagerPageContent`. Do not set a per-screen `maxWidth` (or other content-column override) on manager bodies. Prod serves this token only from the `lifemancloud-frontend` image; a `main` push must change `frontend/**` so CI rebuilds that image.

| Primitive | Role |
|-----------|------|
| `ManagerScrollView` | Quiet manager shell: sticky `AppMenuBar`, compact `ManagerPageHeader`, no parallax image |
| `ManagerPageContent` | Centers the body (`MANAGER_CONTENT_MAX_WIDTH` = 960); spaces children with `MANAGER_CONTENT_GAP` |
| `ManagerSection` | Section chrome + optional toolbar (`primaryAction` filled Add; `secondaryActions` outline; `toolbarExtra` for switches). Title leading/LTR |
| `ManagerPageHeader` | `pageTitle` role; subtitle uses `meta` |
| `ManagerCta` | Wraps `Button`; caps width by default (`fullWidth` opt-in) |

Stack sections as direct children of `ManagerPageContent`. Do not add per-screen `marginBottom` between sections. Prefer `ManagerSection` over one-off headers. Density tokens live in `manager-layout.ts` (`MANAGER_CONTENT_MAX_WIDTH`, `MANAGER_CONTENT_GAP`, `MANAGER_SECTION_PADDING`, `MANAGER_PAGE_PADDING_Y`, dense list tokens). Home may keep `ParallaxScrollView` + header assets, but wrap the body in `ManagerPageContent` so width centering matches managers.

### Quiet chrome

Manager pages omit parallax header images. Use `ManagerScrollView` + compact `ManagerPageHeader`. Keep section borders quiet (`palette.icon`). Home hub and login may keep branded parallax headers.

### Form vs results

`ManagerFormVsResults` keeps results as the default focus. Collapse create until Add. When `itemCount` is 0, show empty copy with one primary Add. Support `create` / `edit` on the same form surface. Cancel collapses. Keep `mode` on `create`/`edit` when validation fails so the form stays open.

Adopted on: Health vitals and doctor visits (#185); Document create (#187); Car maintenance (`car-maintenance-panel.tsx`, #186).

### Semantic color tokens

Use palette keys from `useColorPalette()`: `surface`, `border`, `muted`, `success`, `warning`, `danger`, plus `tint` / `onTint` / `text` / `background` / `icon`. Do not hard-code status reds or greens. Tenant `theme.light` / `theme.dark` may override; unspecified keys keep `defaultColors`. Control outlines use `border` (≥3:1 vs surface).

### Typography

Use `ThemedText` roles `pageTitle`, `sectionTitle`, `body`, `meta` (legacy aliases `title` / `subtitle` / `default` still work). Page titles outrank section titles. Scale and product sans: `lib/tenant/theme/typography.ts` (`Fonts.sans`).

### Dense data lists

Prefer `ManagerDataList` / `ManagerDataListRow` for history and results rows (health readings/visits, car maintenance). Hairline rows; aligned columns on wide viewports. Below `MANAGER_DATA_STACK_BELOW`, stack cells under the leading date. Secondary fields use `ThemedText` `meta` (muted). Keep row actions reachable. Document table (`document-grid.tsx`) shares the same padding tokens and meta typography for non-title cells.

Inside the shared page width, dense lists may give primary text columns a higher `flex` weight so titles stay readable (for example Car maintenance Title via `CAR_MAINTENANCE_LIST_COLUMN_FLEX`). Keep using `ManagerDataList` / `ManagerDataListRow`; do not invent a separate list layout API or a wider page column for one screen.

### Loading skeletons

Use `ManagerListSkeleton` for initial empty→loading lists on Documents, Health, and Cars. Keep button `loading` spinners for submit actions. Do not invent per-screen placeholder rows.

### Sticky filter chrome

Use `ManagerStickyFilterChrome` for filter controls that should stay under `AppMenuBar` while the list scrolls (`APP_MENU_BAR_STICKY_OFFSET` in `manager-layout.ts`). Web is sticky; native is best-effort. Omit the chrome when there are no filter children. Page body keeps `overflow: visible` in `manager-scroll-view.tsx`. Adopted on: Document title search (`document-list.tsx`); Car maintenance type chips (`car-maintenance-panel.tsx`).

### Selection clarity

Use `createManagerPickerChipStyles` for HealthMember and Car pickers (tint border, left accent, tinted surface). Place `ManagerSelectionContext` near dependent sections (vitals, visits, charts, maintenance) so users see `Selected: Name` or clear empty copy without opening the picker alone.

**Document links in forms:** do not render the full Document list inline. Show **Choose document** for an empty link, or its name with **Change** and **Remove**. Remove clears only the UUID field, never the Document. `tenants/lifemancloud/components/document-picker-modal.tsx` provides the searchable modal. The caller supplies its authorized `DocumentDto[]`, loading/error/retry state, and selected id; it retains newly created DTOs locally so names and metadata remain available. The modal stages a choice; only **Select document** calls `onSelect(DocumentDto)`. The caller applies the id and closes. Cancel, Close, Escape, and native back call `onClose` without applying. Gate form submit and parent Escape while the modal is open; close it when the Car or form changes. Metadata uses existing DTO dates and optional storage filename/MIME type only.

### Feedback

Prefer `manager-feedback.tsx` (`ManagerFeedbackBanner` + `useManagerFeedback`) for create/update success and form/API errors. Brief success banners auto-clear. Errors stay until dismiss or the user fixes the cause. Error copy uses `palette.danger`.

### Icons (menu and hub)

Hub tiles and `AppMenuBar` share `IconSymbol` names from `manager-registry.ts`. Shared sizes and active/Coming-soon chrome live in `manager-nav-chrome.ts` (`MANAGER_MENU_ICON_SIZE`, `MANAGER_HUB_ICON_SIZE`; menu active = tint weight + soft tint fill; hub Coming soon stays quieter). Do not invent per-screen icon sizes for the same glyph set.

### Destructive confirms

Prefer `confirm-dialog.tsx` over `Alert.alert` / `window.confirm` (themed, blurred backdrop, works on web). Keep `ConfirmDialog` for destructive confirms. Delete/deactivate **triggers** use `outline` (not the primary section CTA). The ConfirmDialog confirm control uses `destructive` (fills from `palette.danger`).

Also use `ConfirmDialog` before create-from-Car replaces a selected Document link (insurance, registration, or maintenance receipt). Cancel keeps the current link. Confirm opens create. Titles: "Replace linked document?" (Cars) and "Replace receipt document?" (maintenance). Confirm label is **Replace** (not destructive fill). Pick-existing remains a direct form selection.

### Extraction overwrite confirm

The edit form of a Document uses `extraction-overwrite-modal.tsx` after an extraction. The modal lists each non-empty field whose extracted value differs. The tags After value is the union of the current and extracted tags, so no tag is lost. The modal sits inside the document `Modal`, because iOS can refuse a second sibling `Modal`. Each row has a checkbox (default on), a Before value, and an After value. **Replace selected** applies the checked rows. **Cancel**, Escape on web, and native back close the modal and change nothing. The banner then says what happened. **Replace selected** is disabled when no row is checked. The modal says that the extraction already used one daily unit. While the modal is open, disable Save, both extract buttons, and the parent modal Escape. The create form never overwrites: it fills empty fields only and opens no modal.

### Car Document links (create-from-Car)

Car Manager links a Document to a Car or a maintenance event in two ways: pick an existing Document, or create a new one. For the write itself, see **Embedded Document create in Car and maintenance writes** in the table below. Do not add Car-only Document API routes. Document stays a separate aggregate; Car and events store UUID refs only.

| Link | Pick existing | Create-from-Car | When the link is written | Prefill |
|------|---------------|-----------------|--------------------------|---------|
| Insurance (`insurance_document_id`) | `DocumentPickerModal` on create/edit Car | **Create insurance document** in the create/edit Car form, or on active Car detail. `DocumentCreateForm` opens in a modal | Form: Car Save sends the draft as `new_insurance_document`. Detail: one `PUT /cars/{id}` at form Submit | Title `{carLabel} insurance`, tags `insurance` |
| Registration (`registration_document_id`) | Same as insurance | **Create registration document**, same places as insurance | Same as insurance, with `new_registration_document` | Title `{carLabel} registration`, tags `registration` |
| Maintenance receipt (`document_id` on event) | `DocumentPickerModal` on Add/Edit event | **Create receipt** (active Car; event form open). `DocumentCreateForm` opens inline | Event Save sends the draft as `new_receipt_document` | Title `{carLabel} receipt`, tags `receipt` |

The form shows a draft as `(new)` until Save. A failed Save keeps the draft, so the user can try again. There is no pending-link or Retry link state, because the API creates and links the Document in one transaction.

Each `PUT /cars/{id}` replaces both links. Thus the detail PUT sends the current link of the other role together with the new draft.

Inactive Cars: show linked titles. Hide all create-from-Car controls (insurance, registration, receipt). Car detail has no Edit for an inactive Car. Maintenance edit on an inactive Car can still pick an existing receipt Document. A linked insurance or registration Document can have [expiry alerts](#document-expiry-alerts-ui). The user controls them on the Document. Do not add Car-side expiry UI here.

### Document expiry alerts (UI)

Only a tenant with `screens.Alerts` has the Alerts screen and the badge (lifemancloud). Backend rules: [../backend/AGENTS.md](../backend/AGENTS.md#alerts).

- **Switch:** **Remind me before it expires** is in the read view of the Document modal. It is disabled until the alert state loads. Without an expiry date, it stays disabled and a hint shows.
- **Lead days:** each one is a chip. The user can remove it, or add a number from 0 to 3650. Removal of the last chip turns alerts off, so a `ConfirmDialog` asks first.
- **Clear-date dialog:** the app asks at Save, not on a field change. It asks when the expiry date is now empty and the Document has alerts, or when the app does not know the alert state. Cancel puts the saved date back and sends no request.
- **Shared context:** `FiredAlertsProvider` holds one fired list for the badge and the screen. It loads again when the session or the path changes, when the app becomes active, and after dismiss or snooze. It also loads again after a Document update, a Document delete, or an alert change in the Document modal. There is no timer. A failed load keeps the old rows and shows the error.
- **Badge:** the **Alerts** menu item shows the number of rows in the list, or `99+`. One Document can have more than one row, one for each fired lead day.
- **Alerts screen:** each row has **Open Document**, **Dismiss**, **Snooze until tomorrow** (24 hours from now), and **Snooze 1 week**.

### Web keyboard and focus

Convention (#201): interactive controls show a visible tint focus ring on web (`webFocusRingStyle` on `Button`, menu items, hub tiles, web `TextInput`, web date fields). `ConfirmDialog` and other manager Modals close on Escape via `useWebEscapeClose` (cancel path; does not confirm). Manager forms: `ManagerFormVsResults` `onEnterSubmit` (and Document create) use capture-phase Enter submit so fields that stopPropagation still submit. Multiline: Enter inserts a newline; Ctrl/Cmd+Enter submits. Gate `onEnterSubmit` with the same disabled/loading rules as the Save button. When a `Modal` contains a dialog, give it no `onRequestClose` on web: react-native-web calls it on the Escape `keyup`, after the dialog closed on the `keydown` (`document-list.tsx`). Native keeps existing press behavior. Modules: `components/ui/web-focus-ring.ts`, `components/ui/web-form-enter-submit.ts`, `hooks/use-web-escape-close.ts`.

### Locale date and number formatting

For manager lists and read-only detail views, prefer `lib/format/display.ts` — `formatDisplayDate`, `formatUsdFromCents`, `formatDisplayInteger`, `DISPLAY_EMPTY`. Locale follows the device/browser (`navigator.language`, then `Intl`); pass an explicit locale in tests. Wire/API values stay `YYYY-MM-DD` and cents. Do not build ad-hoc `$` strings or raw `toLocaleDateString` in manager rows. Car cost currency stays USD; grouping/symbol follow locale. Empty/missing values use the shared em dash (`DISPLAY_EMPTY`). Action accessibility labels may keep wire ISO dates for stable targeting.

## Terms of Service

- The lifemancloud Terms live only in `backend/libs/lifemancloud/src/lifemancloud_terms.json`. The app reads them from `GET /auth/terms` (type `TermsResponse` from `lib/api/types.ts`). test-tenant has no Terms.
- `draft: true` shows a draft banner on the Terms text. Keep it `true` until the owner reviews the text. Set `draft: false` only after that review.
- `TermsContent` (`components/terms/terms-content.tsx`) shows the Terms. The public `/terms` page and the `/accept-terms` screen both use it.
- Keep only the Terms token of a pending login in `AuthContext` React state. Never keep the password after the login request. Never put the Terms token in storage, logs, URLs, or route params.
- Steps to change the Terms: [../docs/development_faq.md](../docs/development_faq.md#terms-of-service). Signup and login behavior: see **Multi-tenant** above.

## API and auth

- Base URL and device notes: [../docs/agents/api.md](../docs/agents/api.md)
- Native APK builds use `eas.json`. Each tenant has exactly one APK profile: `production-apk` (`lifemancloud`) and `test-tenant-apk` (`test-tenant`). Keep the full prod origin of the tenant there, not an empty URL. `eas-config.test.ts` guards this.
- Each package id has its own keystore. The owner must back up each one. See [Build an Android APK](../docs/development_faq.md#build-an-android-apk-production).
- The root `.easignore` controls the EAS upload. `eas-upload.test.ts` guards it against secret files.
- Agents must never run a command that uploads to Expo or EAS (`eas build`, `eas update`, `eas submit`, `eas env:push`, `eas secret`, `expo publish`).
- `API_BASE_URL` — server origin (e.g. `http://localhost:3000` in dev, empty for same-origin prod)
- Build API paths with `apiV1('/documents')` from `@/lib/api/client` — prefix comes from the active tenant via `configureApiClient`
- Do not hard-code `/lifemancloud` or `/api/v1` in components
- `authenticatedFetch` from `@/lib/api/client` — not raw `fetch` with hard-coded hosts
- API DTO types: import from `@/lib/api/types` (generated from Rust via ts-rs)
- `useAuth()` from `@/contexts/AuthContext`; 401/403 → `handleUnauthorized`
- JWT tokens are stored per tenant (`auth_token.<tenant-id>`)

## Tests

- Vitest + Testing Library; mock `AuthContext` and `@/lib/api/client` (see existing `*.test.tsx`)
- Wrap components that call `useTenant()` or `useAuth()` with `TenantTestProvider` + `AuthProvider` as needed
- BDD-style names and Given/When/Then comments: [../docs/agents/testing.md](../docs/agents/testing.md)

```bash
cd frontend && npm ci && npm run test:run
npm run lint
```

**Vitest** stays the frontend unit suite (`npm run test:run` above). It does not run Playwright.

**Playwright (manual-test skill):** frontend `playwright` devDependency for [manual-test](../.cursor/skills/manual-test/). `npm run playwright:install` downloads Chromium (not committed in git). Keep the skill for live branch proof.

**Playwright CI e2e:** top-level [`e2e/`](../e2e/) owns `@playwright/test` and the `e2e-tests` CI job — see [e2e/README.md](../e2e/README.md) and [docs/agents/testing.md](../docs/agents/testing.md). Prefer that suite for shared Documents / Health / Car coverage.

## Workflow diagrams

Multi-step UI flows (auth → fetch → render, wizards, tenant resolution, etc.) follow the hub [**Definition of done**](../AGENTS.md#definition-of-done): add an ASCII UML sequence or activity diagram as a comment on the orchestrating component or hook. Canonical backend example: [`document_handler.rs`](../backend/libs/lifemancloud/src/infrastructure/document/document_handler.rs) (`create_document`).

## Examples

| Task | Files |
|------|--------|
| Tenant config | `tenants/lifemancloud/meta.ts` (hostnames, API prefix, optional `theme`) |
| Document scan (camera, crop, PDF) | `lib/document-scan/`: `index.ts` (entry and flow diagram), `scan-session.ts` (page loop and cleanup), `camera-photo.ts`, `photo-crop.ts`, `crop-geometry.ts`, `page-compressor.ts`, `scan-pdf.ts`, `scan-pdf-file.ts`, `scan-jpeg-file.ts`, `scan-cache-file.ts`, `compression-levels.ts`, `index.web.ts`, and their tests. After a change of `scan-pdf.ts`, write the backend fixture again: `UPDATE_SCAN_PDF_FIXTURE=1 npx vitest run lib/document-scan/scan-pdf.test.ts`. Callers: `use-document-extraction.ts` (`cropSession`, `decideCrop`), `scan-crop-modal.tsx`, and `document-extract-controls.tsx` (all in `tenants/lifemancloud/components/`). Keep `ScanCropModal` inside `DocumentExtractControls`: it must be inside the `Modal` of the host form, because iOS can refuse a sibling `Modal`. |
| Picker cache cleanup | `lib/cached-file/index.ts`, `index.web.ts`, and their tests. Callers: `use-document-extraction.ts` and `use-picked-file.ts` (`tenants/lifemancloud/components/`). |
| Alerts screen and badge | `tenants/lifemancloud/screens/AlertsScreen.tsx`, route `app/(tabs)/alerts.tsx`, `fired-alerts-context.tsx` (one list for the badge and the screen; `useFiredAlerts()`), `alert-display.ts`, API calls in `components/document-alerts-api.ts`. **Open Document** passes `documentId` to the Document Manager route, which opens it with `GET /documents/{id}` |
| Document expiry reminders | `document-alerts-control.tsx` (switch, lead day chips, last-chip ConfirmDialog), `use-document-alerts.ts` (state changes only after the server confirms), `document-alerts-api.ts`, `document-alerts-utils.ts` (all in `tenants/lifemancloud/components/`); used by the read view of `document-list.tsx`, which asks at Save before it clears the expiry date |
| Extraction overwrite modal | `tenants/lifemancloud/components/extraction-overwrite-modal.tsx`, `extraction-overwrite-modal.test.tsx`; pure logic `planEditExtraction` / `applyExtractionOverwrites` in `document-create-form-utils.ts`; used by `document-list.tsx` |
| Tenant theme merge | `lib/tenant/theme/merge-theme.ts`, `TenantThemeContext.tsx` |
| Shared login / signup | `components/auth/login-form.tsx`, `components/auth/signup-form.tsx`, `app/login.tsx`, `app/signup.tsx` |
| Verify / forgot / reset password UI | `components/auth/verify-email-panel.tsx`, `forgot-password-form.tsx`, `reset-password-form.tsx`; routes `app/verify-email.tsx`, `forgot-password.tsx`, `reset-password.tsx`; API helpers `lib/auth/email-flows.ts` (#219) |
| Manager UX conventions (docs) | This file — **Manager UX conventions** (layout, form-vs-results, tokens, type, quiet chrome, feedback, dense lists, skeletons, sticky filters, selection, icons, destructive confirms, Car Document links / create-from-Car, focus, locale) |
| Manager layout primitives | `components/ui/manager-scroll-view.tsx`, `manager-page-header.tsx`, `manager-page-content.tsx`, `manager-section.tsx`, `manager-cta.tsx`, `manager-layout.ts` |
| Dense manager data lists | `components/ui/manager-data-list.tsx` (+ test); history rows in `health-reading-panel.tsx`, `doctor-visit-panel.tsx`, `car-maintenance-panel.tsx`; shared tokens also in `document-grid.tsx` |
| Sticky filter chrome | `components/ui/manager-sticky-filter-chrome.tsx` (+ test); Document title search; Car maintenance type chips; `APP_MENU_BAR_STICKY_OFFSET` |
| Manager form vs results | `components/ui/manager-form-vs-results.tsx` (+ test); compose with `ManagerSection` / `ManagerCta` |
| Manager selection clarity | `components/ui/manager-selection.ts` + `manager-selection-context.tsx`; HealthMember/Car pickers and dependent panels |
| Manager success/error feedback | `components/ui/manager-feedback.tsx` (+ test); Documents/Health/Cars create and update flows |
| Manager list loading skeletons | `components/ui/manager-list-skeleton.tsx` (+ test); initial empty→loading lists (keep button `loading` for submit) |
| Web keyboard and focus | `components/ui/web-focus-ring.ts`, `components/ui/web-form-enter-submit.ts`, `hooks/use-web-escape-close.ts` (#201); Button / menu / hub / fields / ConfirmDialog |
| Locale date/number display | `lib/format/display.ts` (`formatDisplayDate`, `formatUsdFromCents`, `formatDisplayInteger`, `DISPLAY_EMPTY`); dense lists and read-only detail (#202) |
| Destructive confirms | `components/ui/confirm-dialog.tsx`; outline triggers + `destructive` confirm; Documents/Health/Cars delete/deactivate |
| Home hub (manager launcher) | `tenants/lifemancloud/screens/HomeScreen.tsx` + `manager-registry.ts` + `manager-nav-chrome.ts` + `components/manager-hub-tile.tsx`; route `app/(tabs)/index.tsx`. Icon tiles only (Documents/Health/Cars); Coming soon when screen not registered; no create/list/Proton on Home. |
| Shared manager menu | `components/app-menu-bar.tsx` + `manager-registry.ts` + `manager-nav-chrome.ts` (`resolveRegisteredManagerMenuItems`). Home + registered managers + Log Out; shared active tint fill/weight from path. |
| Document Manager (create/list) | `tenants/lifemancloud/screens/DocumentManagerScreen.tsx`, route `app/(tabs)/documents.tsx`, menu via registry (**Documents**). Distinct sections: Proton setup, create (`ManagerFormVsResults` + inline `DocumentCreateForm`), and document list. Preview/delete stay on the list. Not on Home. |
| Health Manager screen | `tenants/lifemancloud/screens/HealthScreen.tsx`, route `app/(tabs)/health.tsx`, menu via registry (Health). Owns HealthMembers, vitals, charts, and doctor visits (not Home/Documents). |
| Car Manager screen | `tenants/lifemancloud/screens/CarScreen.tsx`, route `app/(tabs)/car.tsx`, menu via registry (Cars). Cars panel + maintenance panel + charts (not Home/Documents). |
| Cars on Car Manager | `tenants/lifemancloud/components/car-panel.tsx` + `car-panel-utils.ts` (create / update / deactivate / reactivate / delete + ConfirmDialog; pick-existing document links; create insurance/registration Document as a draft (see **Embedded Document create in Car and maintenance writes**); saved-Car detail sends one `PUT /cars/{id}` with `new_<role>_document` and the current link of the other role, on an active Car only; ConfirmDialog before replace; form create sets field only until Save; include-inactive; selected Car for maintenance; pure helpers stay in utils so charts/maintenance do not import DocumentCreateForm) |
| Maintenance on Car Manager | `tenants/lifemancloud/components/car-maintenance-panel.tsx` + `car-maintenance-form-utils.ts` (`ManagerFormVsResults` collapsed create / Add event on demand; create / edit / delete + ConfirmDialog; dollars→`cost_cents`; receipt Choose/Change opens `DocumentPickerModal`, never an inline library; Remove clears only the link; **Create receipt** uses `DocumentCreateForm` draft mode (`onDraft`) with title/tag prefill and replace ConfirmDialog; the form holds the draft (shown as `(new)`) and Save sends it as `new_receipt_document` in the one event POST/PUT, with no `POST /documents`; a failed Save keeps the draft; after a successful Save, the receipt is built from the draft and the response `document_id` (`documentFromDraft`, no `GET /documents/{id}`) and added to the library through `document-list-merge`; newest-first history; create disabled when no/inactive Car; `onEventsChanged` refreshes charts) |
| Document link selection | `document-picker-modal.tsx`: caller supplies authorized Documents and loading/error/retry state; modal search and staged choice reset on open; only Select document applies a link; dismissal preserves form values. Use existing Document storage/date metadata. Parent closes the picker on Car/form changes and blocks Save while open. |
| Car charts | `tenants/lifemancloud/components/car-charts-panel.tsx` + `lib/car/chart-series.ts` (`react-native-gifted-charts` LineChart / BarChart; odometer miles, event_type counts, cost USD; empty states; optional miles-since-oil callout) |
| HealthMembers on Health | `tenants/lifemancloud/components/health-member-panel.tsx` (create / update / deactivate / reactivate + picker; ConfirmDialog; no hard-delete MVP) |
| Health readings form + history | `tenants/lifemancloud/components/health-reading-panel.tsx` (`ManagerFormVsResults`; metric/imperial UI; convert then POST/PUT **metric-only**; delete + ConfirmDialog; history list; `onReadingsChanged` refreshes charts) |
| Doctor visit diary | `tenants/lifemancloud/components/doctor-visit-panel.tsx` + `doctor-visit-form-utils.ts` (`ManagerFormVsResults`; create / edit / delete + ConfirmDialog; selected active HealthMember) |
| Health charts | `tenants/lifemancloud/components/health-charts-panel.tsx` + `lib/health/chart-series.ts` + `lib/health/units.ts` (`react-native-gifted-charts` for Expo RN + web) |
| Health unit helpers (shared) | `lib/health/units.ts` (conversions, display formatters, `loadUnitPreference` / `saveUnitPreference`; locale default US/LR/MM → imperial when no saved pref) — never send imperial fields to the API. Distinct from `lib/format/display.ts` list/date/money display |
| Document list + tests (Document Manager) | `tenants/lifemancloud/components/document-list.tsx`, `document-list.test.tsx` (includes delete + ConfirmDialog); used by `DocumentManagerScreen`. The edit form has **Extract From File** and **Scan Document** (native only). They fill empty fields at once, with tags only when the tags field is empty. A filled field with a different extracted value opens `ExtractionOverwriteModal` (Before / After, `planEditExtraction` in `document-create-form-utils.ts`). Neither button changes the attached file (`pickedFile`). The list reads the extraction limits on mount and again on each edit open, because the create form has its own count. After `extraction.reset()`, `extracting` is false (Save works) and `busy` stays true (the extract buttons stay disabled) until the old request ends. A stale response still updates the limits. The edit form calls `extraction.reset()` and drops the overwrite proposal on close, cancel, save, and open of another document. The attached-file cache copy (`usePickedFile`) is deleted on replace, Clear, successful save, cancel, close, and unmount. A failed save keeps it. The Extract From File copy is deleted when the extract flow ends |
| Created Documents in a GET /documents result | `tenants/lifemancloud/components/document-list-merge.ts` — pure `mergeCreatedDocuments` / `pruneCreatedDocuments` for panels that create Documents while a document-list GET can be in flight. The panel owns a monotonic sequence counter (create finish → `createdSequence`; GET start → `getStartedSequence`) and its stale form/Car guards. Prune only after a successful GET. `parseDocumentDto` lives in `document-create-form-utils.ts` |
| Embedded Document create in Car and maintenance writes | Shared pattern. `car-panel.tsx` uses it for insurance / registration. `car-maintenance-panel.tsx` uses it for the receipt. `DocumentCreateForm` runs in draft mode (`onDraft`): it sends no `POST /documents`. The draft stays in the form field, marked new, until Save. Save sends **one** write (`POST`/`PUT /cars`, `POST`/`PUT /car-maintenance-events`) with `new_<role>_document` (`CreateDocumentCommand`; Proton `storage` ref on web, else `null`). The API creates the Document and writes the owner in one DB transaction, so there is no pending-link or retry state. Never send a set `<role>_document_id` with `new_<role>_document` (400). A failed write keeps the draft for a retry, and the next Submit reuses the Proton upload. After success, build each new Document from its draft and the role id in the response (`documentFromDraft` in `document-create-form-utils.ts`, no `GET /documents/{id}`), and record it with the `document-list-merge.ts` helpers |
| Proton preview in modal (Document Manager) | `tenants/lifemancloud/components/document-proton-preview.tsx` (web; SDK thumb then download fallback) |
| Document create form + tests (Document Manager) | `tenants/lifemancloud/components/document-create-form.tsx`, `document-create-form.test.tsx`; create mode: `onDocumentCreated` receives `DocumentDto` (id + title); draft mode: `onDraft(CreateDocumentCommand)` sends no request, keeps the form open if its promise rejects, and offers a file only on web with Proton. On web the Proton upload runs at form Submit, so a draft that is never saved leaves its file in Proton Drive with no Document; optional `initialTitle` / `initialTags` prefills; **Extract From File** (create and draft mode, web and native; logic in `use-document-extraction.ts` and markup in `document-extract-controls.tsx`, both shared with the edit form in `document-list.tsx`) posts an image or PDF to `POST /documents/extract` and fills only empty fields (`mergeExtractedFields` in `document-create-form-utils.ts`; tags fill as a union with `initialTags` while unchanged). The extract file never becomes the attached file. **Scan Document** (native only; `@/lib/document-scan`) takes a camera photo of each page, shows the crop screen (`scan-crop-modal.tsx`, with **Add page** below `max_pdf_pages`), and sends the confirmed pages as one file (JPEG, or PDF for more pages) to the same endpoint. It uses one daily unit and the same limits. The scan is never the attached file. The form deletes the scan file after the request, and on reset, submit, and unmount. The form deletes the attached-file cache copy (`usePickedFile`) on replace, Clear, successful submit, reset, and unmount. It keeps the copy after a failed submit, so a retry works. The Extract From File copy is deleted when the extract flow ends. The form reads `GET /documents/extract/limits` on mount only. After an extraction it takes the limits from the POST body (`ExtractDocumentResponseDto.limits`, or the `limits` field of a 429/502/504 error body) and sends no second GET; it disables the button at `remaining_today` 0, checks `max_file_bytes` before upload, and keeps the button enabled when the limits request fails. Never hard-code the limits: they live in the database. Extraction works without Proton; the backend reads the fields through its `DocumentExtractor` port (Cloudflare Workers AI). See [Extract From File workflow](../docs/development_faq.md#extract-from-file-workflow); Document Manager builds the success banner; reused by Car Manager (`car-panel.tsx`, `car-maintenance-panel.tsx`) in draft mode |
| API client | `lib/api/client.ts` |
| Tenant resolution | `lib/tenant/resolve.ts`, `lib/tenant/TenantContext.tsx` |
