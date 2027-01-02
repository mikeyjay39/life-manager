# Lifemancloud — agent instructions

Personal/family life-management app. **Documents**, **Health Manager**, and **Car Manager** ship today; more domains are planned (see [README.md](README.md)).

## Monorepo

| Path | Stack | Agent doc |
|------|--------|-----------|
| `backend/` | Rust (Axum, Diesel/SQLite) | [backend/AGENTS.md](backend/AGENTS.md) |
| `frontend/` | Expo / React Native (Vitest) | [frontend/AGENTS.md](frontend/AGENTS.md) |
| `e2e/` | Playwright headless e2e (docker-dev CI) | [e2e/README.md](e2e/README.md), [docs/agents/testing.md](docs/agents/testing.md) |
| `tools/` | Operations tooling (Docker + Bash); new operations tooling goes here | [tools/backup/README.md](tools/backup/README.md) |
| `dev-container/` | Docker dev environment (Rust, nvim, cursor-cli) | [README.md](README.md#dev-container) |
| Root | Docker Compose, orchestration scripts | [README.md](README.md) |

**Reference docs:** [docs/agents/api.md](docs/agents/api.md) · [docs/agents/testing.md](docs/agents/testing.md)

**Document selection in forms:** use the searchable `DocumentPickerModal` with a caller-owned authorized list. Confirm applies the link; dismiss keeps the form unchanged. Remove clears only the UUID reference. See `frontend/AGENTS.md`.

**Cursor skills:** [`.cursor/skills/deliver-feature/`](.cursor/skills/deliver-feature/) (boss: feature branch + story workers → story PRs left for human merge; feature→main PR unmerged; story **pr-review-loop** runs local unit + integration tests) · [`.cursor/skills/manual-test/`](.cursor/skills/manual-test/) (dev stack + live branch proof; optional base branch) · [`.cursor/skills/open-pr/`](.cursor/skills/open-pr/) (PR vs main + summary body + manual-test proof) · [`.cursor/skills/add-tenant/`](.cursor/skills/add-tenant/) (new prod tenant) · [`.cursor/skills/raise-gh-enhancement/`](.cursor/skills/raise-gh-enhancement/) (epic + story sub-issues from a feature idea)

**Claude Code skills:** [`.claude/skills/raise-gh-enhancement/`](.claude/skills/raise-gh-enhancement/) (same workflow as the Cursor skill; run `/raise-gh-enhancement <feature>`). Keep both versions in sync.

**Cursor rules (when editing matching files):** `.cursor/rules/rust-backend.mdc`, `.cursor/rules/frontend-react.mdc`, `.cursor/rules/dev-stack-limits.mdc`

## Docs to read first

| Doc | Use for |
|-----|---------|
| [README.md](README.md) | Run profiles, ports, Compose, Diesel setup, domain diagram |
| [docs/development_faq.md](docs/development_faq.md) | Multipart uploads, git-crypt, local HTTP / devices |
| [docs/todos.md](docs/todos.md) | Planned work — do not implement unless asked |
| [docs/architecture.md](docs/architecture.md) | Workspace layout, HTTP routing, deployment diagrams |
| [docs/agents/api.md](docs/agents/api.md) | HTTP routes, auth, API base URL |
| [docs/agents/testing.md](docs/agents/testing.md) | CI commands, BDD examples, top-level `e2e/` Playwright |
| [frontend/README.md](frontend/README.md) | Frontend setup |
| [frontend/AGENTS.md](frontend/AGENTS.md#manager-ux-conventions) | Manager UX conventions (layout, form-vs-results, tokens, type, chrome, feedback, lists, focus, locale) |

## Critical Rules

These override everything else in agent docs.

### Git

**Default: read-only.** Agents do not stage, commit, or push in ordinary coding work.

**OK always:** `git status`, `git diff`, `git log`, `git show`, `git branch` (list), `git rev-parse`, `git describe`, `git fetch`.

**Skill exception:** when the user invokes a Cursor skill that needs git write (for example [`.cursor/skills/open-pr/`](.cursor/skills/open-pr/) or [`.cursor/skills/deliver-feature/`](.cursor/skills/deliver-feature/)), that skill run may use `git add`, `git commit`, and `git push -u origin HEAD` as the skill states. **deliver-feature** must **not** merge story PRs into the feature branch (or any stacked base), and must not merge the feature branch into `main`. Follow the skill’s own git guardrails.

**Never run unless the user explicitly asks in the current message:** `git push --force`, `git reset --hard`, `git clean -fd`, `git rebase` / `git cherry-pick` onto shared history, `git commit --amend` of a commit you did not just create, `git config` (set/unset), delete or rename a published branch, merge to `main`.

Humans never force-push `main`. Prefer a PR over committing directly on `main`.

### Database (read-only for agents)

**Never run** write SQL or migration-apply CLI (`INSERT`…`REPLACE`, `diesel migration run`, `diesel database reset`, write `sqlite3`, etc.) on a real database. Real databases include `backend/data/*.db` and any `DATABASE_URL` from an env file.

**Exception (regenerate `schema.rs`):** agents may run `diesel migration run` and `diesel print-schema` with `--database-url` set to a new SQLite file in a temp folder (`mktemp -d`). Delete the temp folder after with `rm -f` and `rmdir`; the repo permission settings block `rm -rf`. If a guard also blocks `rm` on a variable path, use the literal path that `mktemp -d` printed. Steps, from `backend/`:

```bash
tmp=$(mktemp -d)
diesel migration run --database-url "$tmp/schema.db" --config-file diesel.toml
(cd libs/auth && diesel migration run --database-url "$tmp/auth.db" --config-file diesel.toml)
rm -f "$tmp"/*.db
rmdir "$tmp"
```

The `[print_schema]` section of each `diesel.toml` writes `schema.rs` again after the migrations. Run the auth line only when an auth migration changed.

**OK:** `SELECT`, read-only Diesel inspect (`diesel migration list`, `diesel print-schema`), **authoring** `backend/libs/lifemancloud/migrations/*.sql` and `backend/libs/auth/migrations/*.sql`, **`cargo test`** / **`cargo run`** (app/test harness owns DB). Details: [backend/AGENTS.md](backend/AGENTS.md).

### Parallel workers (max 3)

When you coordinate multiple implementers ([`.cursor/skills/deliver-feature/`](.cursor/skills/deliver-feature/), control-agent, parallel worktrees, or similar):

- Keep at most **3 active workers** at once.
- Queue further issues until a worker finishes or stops.
- **Active** means a tmux / `cursor-agent` session that is still implementing. Plan-only or idle-blocked sessions do not count.

Host `dev` full-stack limits are separate: see [`.cursor/rules/dev-stack-limits.mdc`](.cursor/rules/dev-stack-limits.mdc) and [docs/development_faq.md](docs/development_faq.md#parallel-worktrees-manual-test).

## Do not assume

Do not guess requirements, config, or intent. Read repo/docs first; if still unclear, **stop and ask** — do not invent behavior.

## Operations to avoid

Unless the user explicitly asks in the current message:

- `./build_and_start_app.sh prod`, prod Compose on real hosts, [scripts/deploy-prod-lightsail.sh](scripts/deploy-prod-lightsail.sh)
- git-crypt changes without user guidance ([docs/development_faq.md](docs/development_faq.md))

Run/test/deploy details: [README.md](README.md). CI on `main`: tests → ECR → Lightsail; humans never force-push `main`.

## Scope

- Do not implement [docs/todos.md](docs/todos.md) unless asked.
- Respect domain aggregates in [README.md](README.md) (Document, Alert, HealthMember, HealthReading, DoctorVisit, Car, CarMaintenanceEvent, etc.).
- Car form Document links use the shared searchable picker, not an inline document library. Remove clears the link only. See [frontend/AGENTS.md](frontend/AGENTS.md) for the caller/modal contract.

## Before changing code

- Small, focused diffs; match surrounding code.
- **Update agent docs** in the same change when workflows/conventions change ([AGENTS.md](AGENTS.md), stack `AGENTS.md`, `docs/agents/*`, `.cursor/rules/*.mdc`).
- Do not hand-edit `backend/libs/*/src/schema.rs`. Regenerate it from a throwaway database (see **Database** above).
- Do not edit: `backend/rev.txt`, `backend/target/`, `frontend/node_modules/`.
- No secrets in commits; see git-crypt in development FAQ.
- **Terms of Service:** Change the Terms only when the change is necessary to keep the owner legally protected. A new feature alone is not a reason. The change is necessary when the current Terms do not cover a new third party that receives user data, a new collection or use of personal data, or a significant change to liability. When you change the Terms text, bump the terms version. The test-tenant has no Terms. See [how to change the Terms](docs/development_faq.md#terms-of-service).

## Definition of done

- [ ] Layer/layout rules ([backend/AGENTS.md](backend/AGENTS.md), [frontend/AGENTS.md](frontend/AGENTS.md))
- [ ] Tests per [docs/agents/testing.md](docs/agents/testing.md) when behavior changed
- [ ] **ASCII workflow diagrams** — new multi-step workflows (orchestration across layers, services, or non-trivial branching) include an ASCII UML diagram as a code comment on the entry point (handler, use case, screen/hook). Use a **sequence** diagram for call/message order; **activity** for branches/steps; both only when both help. Example: [`create_document` in `document_handler.rs`](backend/libs/lifemancloud/src/infrastructure/document/document_handler.rs). When changing existing workflows: update an existing diagram if the flow changed materially; add one if missing and non-trivial; skip trivial one-step CRUD.
- [ ] Agent docs updated if workflows changed
- [ ] Terms of Service checked; text and version updated if the change needs it ([how to bump](docs/development_faq.md#terms-of-service))
- [ ] User told if they must apply migrations or change env

## When unsure

See **Do not assume**. Use [docs/agents/api.md](docs/agents/api.md), stack `AGENTS.md`, and nearby `*_tests.rs` / `*.test.tsx`. Ask before large or ambiguous changes.
