# BACKEND PHASE 0 — INFRASTRUCTURE FOUNDATION

## Handoff Document

Date: December 12, 2026
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-0-infrastructure.md` v0.7 (approved by the owner, November 28, 2026) with the v0.7.1 erratum (one rule corrected to match the code; awaiting owner confirmation)
Record of every commit, review round and ruling: `docs/backend/BACKEND_MERGE_LOG.md`
Author: main session as Project Manager; built by the platform and test engineer subagents

---

# 1. SUMMARY

Phase 0 builds the platform every backend module stands on. It is merged into `backend` and has passed its gate on the laptop and on Replit.

What it provides:

- **Configuration and start-up** — frontend-only mode when no backend variables are set (the site still runs on mock data), full mode otherwise; secrets validated at start-up and removed from the process environment once used; production refuses test switches (`VITEST`) and plaintext connections to non-internal hosts.
- **Database access** — four roles (owner, `ledger_runtime`, `ledger_app`, `ledger_worker`) with column-level grants; a role self-check on every new connection; explicit pool settings, never a libpq fallback to the owner's credentials.
- **Unit of Work** — one transaction per use case, scoped to one company; audit entries and outbox events can only be written inside it, and a failed write rolls the whole action back even if module code swallowed the error; modules get an allowlisted query facade, module SQL that controls the transaction is refused, and a check before every COMMIT confirms the transaction, role and company are unchanged.
- **Audit log and event log** — append-only, protected by database triggers even against the owner (one known gap: OQ-20).
- **Transactional outbox and worker** — at-least-once delivery with idempotent subscribers, fencing, heartbeat, exponential backoff, dead letter after five failures, stale-lock recovery, release on stop; connection-class failures are released without counting, bounded by `OUTBOX_MAX_INFRA_RELEASES`.
- **Authentication primitives** — ES256 platform tokens and HS256 portal tokens, algorithm-pinned, 15-minute maximum age, no clock tolerance.
- **HTTP pipeline** — request IDs, security headers, the JSON error envelope, structured logging that never contains bodies, tokens, passwords, query strings or raw database error details.
- **Module, subscriber and port registries** — modules declare routes, audit and event types, subscribers and ports; the platform validates everything before listening; human-only ports refuse automated callers (D-17).
- **Gate test suite** — 434 tests (G0-03 … G0-51) proving each guarantee, plus a static boundary scanner and migration lint.

Size: 242 files changed under `server/`, `script/`, `migrations/` and root configuration (about 27,000 lines added); `server/platform/` 96 files, `server/tests/` 129 files (mostly the gate suite and scanner fixtures).

# 2. JOBS AND COMMITS

Every job ran on its own branch, every commit was checked by the PM, and every job passed three review rounds (correctness; security and doctrine; efficiency and quality) before merging. Full detail, with SHAs, in `BACKEND_MERGE_LOG.md`.

| Job | What | Merged |
|---|---|---|
| `phase-0-spec` / `phase-0-replit` | Specification v0.5 and the Replit amendment v0.6 | 5768030, 99746d9 |
| `phase-0-platform` | Platform layer: 9 planned commits plus about 40 review fixes | 03af379 |
| `phase-0-gate-tests` | Gate suite G0-03 … G0-51, scanner, migration lint | e3e1312 |
| `phase-0-fix-1` | Self-check refusal names the unexpected roles (found by G0-46(d)) | fc9fa54 |
| `phase-0-fix-2` | A database URL with no host names the missing part (found by G0-51(b)) | e8ca0fc |
| `phase-0-fix-3` | `VITEST` refused in production; bounded infrastructure releases; label-and-pattern test-role cleanup | cdce25e |
| `phase-0-gate-fix-1` | Gate update for fix-3 | 12cd298 |
| `phase-0-deps-1` | Security dependency updates (Replit's firewall refused vite 7.3.1) | 13e0f07 |
| `phase-0-amend-1` | Specification v0.7: describes the platform as built | 14e12ba |
| `phase-1-amend-1` | Phase 1 spec v0.7 alignment and Phase 0 v0.7.1 erratum | 42f5c51 |

# 3. FILES CREATED

- `server/platform/**` — config, db (client, unit of work, statement guard, tenant scope, default runner, drizzle compatibility patch), audit, events (outbox writer, worker, subscriber registry), auth, http, errors, logging, context, registry, process (start-up and crash handlers), system, testing, and the public surface `index.ts`.
- `server/worker.ts` — the worker entry point.
- `server/tests/**` — gate suite, harness, probe modules, boundary scanner and fixtures.
- `migrations/0000_platform_tables.sql`, `0001_platform_grants.sql`, `0002_platform_immutability.sql` and the drizzle journal.
- `vitest.config.ts`, `tsconfig.test.json`, `.env.example`.

# 4. FILES MODIFIED

- `server/index.ts` — now a thin call to `startApi`.
- `package.json`, `package-lock.json` — backend dependencies, scripts (`test`, `test:unit`, `test:db`, `test:gate`, `db:generate`, `db:migrate`, `dev:worker`, `start:worker`), and the security updates (vite 7.3.8, drizzle-orm 0.45.4).
- `drizzle.config.ts`, `script/build.ts` (second bundle `dist/worker.cjs`; client `.env*` and `VITE_` secret scan).
- Root `.replit` — "Start worker" workflow alongside the app.
- Deleted the Replit starter's `server/routes.ts`, `server/storage.ts`, `shared/schema.ts` and its request logger that printed response bodies.
- No frontend file changed (D-13).

# 5. TESTS ADDED

- Unit project: 29 files, 677 tests.
- Database project: 11 files, 216 tests (one is Linux-only: the worker's graceful SIGTERM shutdown).
- Gate project: 18 files, 434 tests, one or more per gate row G0-03 … G0-51, each with a control and, for the stronger tests, a mutation proof that it fails when the protection is removed.

# 6. VERIFICATION RESULTS

| Check | Result |
|---|---|
| `npm run check` (both TypeScript passes) | Clean |
| Full `npm test` on the laptop (local Postgres 16 mirror) | Unit 677/677, db 215 + 1 skipped (Linux-only), gate 434/434 |
| G0-01 build checks | Both bundles build; with an empty environment each exits 1 naming exactly its missing variables; with `VITEST=1` both exit 1 naming `VITEST`; no test-only code in either bundle |
| G0-02 frontend unchanged | 979/979 Playwright tests in frontend-only mode, on the matching Chromium build, after the vite update; timing within 15% of the pre-backend baseline |
| Replit gate (Replit's `ledger_test`, December 12) | Unit 677/677, db 216/216 including the SIGTERM test, gate 434/434; no test roles, processes or temp files left; role passwords cleared |
| `npm audit` | 22 advisories → 6 (0 critical) |

## 6.1 Not verified, or verified with limits

- The worker has not run as a long-lived production deployment; Replit's autoscale cannot host it (Phase 9 obligation).
- The Replit gate ran from a temporary checkout of `backend`; the The-Ledger-main workspace itself stays on `main`, which has none of this code yet.
- Remaining advisories: drizzle-kit → esbuild (moderate, dev-only, not in the bundles); zod 3.25.76 and zod-validation-error (high, reach production; fix is the zod 4 major — owner decision, see §8).

# 7. DOCTRINE COMPLIANCE

- **Audit Doctrine:** an audit entry is written in the same transaction as the change it records; a failed audit write cannot commit (G0-03, G0-04, G0-03(atomic)); audit rows cannot be updated, deleted or truncated by any role, including the owner (G0-45; gap OQ-20).
- **Approval Doctrine / Automation Rules:** human-only ports refuse system and subscriber callers before the implementation runs, and poison the unit (G0-47, D-17). No automation path in Phase 0 can create a financial record.
- **Job Attribution Doctrine:** audit entry types and events can be declared job-required; a missing job is refused (G0-05, G0-50).
- **Financial Integrity:** event payloads carry no financial amounts (OQ-07); logs never contain amounts, secrets or raw database detail (G0-27–G0-30, suite-wide secret sweep).
- **Tenant isolation:** every write is stamped with the unit's company; `app.company_id` is set per transaction and checked before COMMIT (G0-49).
- **RBAC:** role permissions are deliberately not enforced yet (roles redesign pending); tokens carry the role, and later phases check it.

# 8. OUTSTANDING WORK

## 8.1 Owner decisions

1. **Confirm Phase 0 v0.7.1** — one sentence of PS-18 corrected to match the merged code (which failures count as free outage retries). No code change.
2. **Approve Phase 1 v0.7** — Phase 1 aligned with Phase 0 as built; one decision, OQ1-19.
3. **OQ-20** — the owner's own database session can switch off the audit triggers (`session_replication_role = replica`). Decide before the first production data, at the latest before Phase 9 closes.
4. **zod 4 upgrade** — clears the last high advisory that reaches production; touches the whole app, frontend included. Separate job.

## 8.2 Obligations carried to later phases

Listed in full in the Phase 0 spec §4.10. The main ones:
- every phase: database functions callable by runtime roles must not change settings; module SQL stays single-statement; no `process.env` reads outside config;
- Phase 9: run `npm run db:migrate` before starting a production build (a production build exits on an unmigrated database by design); deploy the worker separately (Reserved VM or background worker); production roles and Secrets; restart back-off; alerting on repeated outbox releases; row-level security.

# 9. RECOMMENDED NEXT STEPS

1. Owner confirms Phase 0 v0.7.1 and approves Phase 1 v0.7.
2. Open the Phase 1 build jobs in the order the spec sets: A (platform additions PA-01 … PA-07) with D0 (harness stubs), then B (tenant module and script) with D1 (company fixtures) and C (company foreign keys), then D2 (Phase 1 gate tests).
3. Schedule the zod 4 upgrade as its own job before Phase 2 exposes login endpoints.
4. Keep Docker Desktop running on the laptop while agents work: the local test databases (`ledger_test`, `ledger_fix_test`, `ledger_pm_test`) live in its `ledger-pg` container.
