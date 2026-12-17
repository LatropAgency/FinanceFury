# Project rules — Capital (FinanceFury)

Rules for contributors and coding agents working in this repository. They are binding; when a change conflicts with them, fix the change or update the docs **deliberately** in the same commit.

## 0. Docs align with every change (mandatory)

**Every change to functionality, behavior, parameters, config, or data model must update the docs in the same commit:**

| What changed | Update |
|---|---|
| User-visible feature (screen, control, flow) | `docs/functionality.md` |
| Architecture, components, data model, routing | `docs/architecture.md` |
| Sync behavior, constants, thresholds, env params | `docs/sync-architecture.md` (+ README config tables) |
| New/renamed/removed parameter or constant | The parameter tables in the docs above |
| Stack, setup, env variables, ports | `README.md` |
| Project conventions themselves | This file |

Docs are part of the deliverable, not follow-up work. A feature commit without its doc update is incomplete.

## 1. Product requirements (invariants)

- **No live broker API integrations.** Broker data comes from Finam CSV import and manual entry only.
- **Price fetching must never require manual user entry.** Every instrument with an auto source (MOEX/OKX/CBR) is covered by boot auto-refresh; manual price is an escape hatch for uncovered instruments only.
- **Dividend forecasts derive from the user's own dividend operations.** No announced-share-dividend feeds.
- **Money-as-string invariant.** All amounts are decimal strings (`"533.00"`); arithmetic goes through `@core/domain/decimal` helpers only — never `Number` math on money, never floating-point literals.
- **Single user, no server-side persistence.** State lives in IndexedDB (Dexie `capital-app`); Drive holds only end-to-end-encrypted snapshots.
- Snowball Income parity is delivered in phases; Vue PWA (`frontend-vue/`) is the current app, React mirror (`frontend/`) is deferred.

## 2. Code conventions

- **Shared core:** stack-agnostic code (db schema, records, domain math, drive/sync/crypto) lives in `frontend/src` and is imported via the `@core` alias. Vue-specific code lives in `frontend-vue/src`. Don't duplicate domain logic in the Vue app.
- **i18n:** every user-facing string goes through `t()` with keys in **both** `frontend-vue/src/i18n/locales/ru.ts` and `en.ts` in the same change. No hardcoded UI text.
- **Quotes:** route market data through the quote proxy — `/quotes/*` in dev (vite proxy), absolute `VITE_PROXY_URL` in production. MOEX **requires** the proxy (Russian Trusted Root CA is not in browser trust stores); OKX/CBR only work as a direct-fetch fallback because they echo CORS. Never add a new direct upstream fetch. See `quote-proxy/README.md`.
- **Dexie schema changes:** bump `SCHEMA_VERSION` in `frontend/src/db/schema.ts` and handle migration; record types live in `db/records.ts`.
- **UI style:** Konsta components + Tailwind utilities; accent blue-600; editors are bottom sheets; destructive actions confirm via `window.confirm`; fixed bottom tabbar reserves ~5rem + safe-area inset.
- **Errors surface in the UI** (inline banners/sheets) — no unhandled promise rejections, no silent failures.
- Minimal, surgical edits that match surrounding style; no drive-by refactors.

## 3. Verification pipeline

For non-trivial changes, in order:

1. **Scout** — locate files/signatures/constraints (read-only)
2. **Build** — minimal edits, primary agent
3. **Typecheck + tests** — `npx vue-tsc --noEmit` and `npx vitest run` in `frontend-vue/` (run only relevant tests; 57+ tests must pass)
4. **Reviewer** — audit the diff for logic bugs/regressions before commit
5. **Live verification** — the dev app at **localhost:5174** in the user's Chrome (real data lives there — see §4)
6. **Docs** — update per §0, then commit

Commit style: conventional commits (`feat(scope):`, `fix(scope):`, …) on branch `dev`, pushed to `origin dev`. Quote commit messages with single quotes in zsh — backticks trigger command substitution.

## 4. Real-data safety

The user's Chrome profile holds **real data** (Finam account + BTC). Never clear the Dexie DB, never run destructive restore tests against it without explicit confirmation. Inject disposable test rows with `test-` prefixed ids and clean them up after verification.

## 5. Environment

- Dev/testing origin: **port 5174** (registered in the Google OAuth client) — `npm run dev` in `frontend-vue/`
- `frontend-vue/.env.local` is gitignored: `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_SECRET`, `VITE_SKIP_DRIVE`, `VITE_PROXY_URL=/quotes`
- Production builds require an **absolute** `VITE_PROXY_URL` (deployed `quote-proxy`, see `render.yaml`)
- Legacy `backend/` + `frontend/` (React) are reference implementations; `frontend/src` remains the shared core — changes there affect the Vue app

## 6. Docs map

| Doc | Contents |
|---|---|
| `README.md` | Overview, stack, quick start, env config, repo layout |
| `docs/functionality.md` | Detailed per-screen functionality, params, requirements |
| `docs/architecture.md` | Components, data model, routing, formulas, constants |
| `docs/sync-architecture.md` | Quote fetching, Drive backup/restore, parameters, legacy |
| `quote-proxy/README.md` | Proxy routes, TLS trade-off, deployment |
| `docs/drive-sync-fix-plan.md`, `docs/ux-review-and-change-plan.md` | Historical, reference only |