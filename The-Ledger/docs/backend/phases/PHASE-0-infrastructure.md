# THE LEDGER — PHASE 0 SPECIFICATION — INFRASTRUCTURE FOUNDATION

Version: 0.9 — **`deps.email` also sends a worker's sign-in code and says whether a failed message was refused (§4.11.3; D-22; change-log row 31); password work moves to threads, `deps.auth.passwords` (row 32); review round 3 of that (row 33).** Previous, 0.8: **the Phase 2 amendment: what the platform gains for Identity (§4.11; change-log row 27).** Previous, 0.7.3: **the role check covers every application object; text brought into line with the merged code (change-log row 26).** Previous, 0.7.2: **alignment with approved Phase 1 behaviour, no new decision (change-log row 25).** 0.7.1: **one rule corrected (change-log row 24): the PS-18 infrastructure rule now states what the code does; text corrected to match the code; code unchanged. The owner approved v0.7 on November 28, 2026; the owner confirmed the v0.7.1 correction on December 12, 2026.** History: v0.6 added the Replit hosting amendment (§2.5); v0.7 describes the platform as built (change log below). Where code is the authority on a detail, the file is cited.
Status: **v0.8 APPROVED by the owner, December 26, 2026**, with `PHASE-2-identity.md` v0.7.3. v0.9 carries the owner's addition D-22. Earlier versions: **v0.7.1 CONFIRMED by the owner, December 12, 2026.** **v0.6 APPROVED by the owner, October 21, 2026. v0.7 (this amendment): as built, **APPROVED by the owner, November 28, 2026**; PM review rounds 1–3 and the PM check against the merged code applied. The platform fix job `phase-0-fix-3` is merged into `backend` (cdce25e) together with the gate update `phase-0-gate-fix-1` (12cd298); this specification describes the merged behaviour (the bound on infrastructure releases, the `VITEST` refusal in production, the labelled-role cleanup). The full suite on `backend` passes (unit 677, db 213 and 1 skipped, gate 434), and G0-01's `VITEST` step passed: both bundles exit 1 naming `VITEST`.**
Date: October 20, 2026 (revised October 21, 2026; v0.7 revised November 28, 2026)
Author: `backend-architect`
Branch: `agent/backend-architect/phase-0-spec` (v0.1–v0.5, merged into `backend` @ 5768030); `agent/backend-architect/phase-0-replit` (v0.6, merged); `agent/backend-architect/phase-0-amend-1` (v0.7, from `backend` @ 9b9600d); `agent/backend-architect/phase-0-amend-2` (v0.7.2); `agent/backend-architect/phase-0-amend-role-check` (v0.7.3, from `backend` @ bad707b); `agent/backend-architect/phase-2-amendments` (v0.8 draft, from `backend` @ 2e6a508)
Implements: `BACKEND_IMPLEMENTATION_ROADMAP.md` v2.2, Phase 0, under `BACKEND_OPEN_DECISIONS.md` v1.2 (D-01 … D-17)
Implementer: `backend-platform-engineer` · Gate tests: `backend-test-engineer`

This specification follows the Phase Specification Template in `BACKEND_AGENT_ROSTER.md` v1.1. All paths are relative to the app folder (`The-Ledger/`). Identifiers used below:

- `S-nn` — scope items (section 1)
- `T-n` — tables (section 3)
- `PS-nn` — platform services (section 5)
- `G0-nn` — gate tests (section 9)
- `OQ-nn` — open questions for the owner checkpoint (section 12)

Phase 0 has no business domain. Where the template asks about domain concepts (aggregates, approval authority, audit entry types), this specification answers for the platform: the shared types, the records the platform owns, and the guarantees every later module relies on.

---

## CHANGE LOG — v0.7 (Phase 0 as built)

**In plain words, for the owner.** Phase 0 was built, merged and put through its gate tests. This amendment makes the specification say what was actually built and approved; it adds no new design.
- **The platform as built is stricter than v0.6.** It checks more at the door (statements, roles, the company a transaction belongs to) and refuses more at start-up.
- **Two of those checks are defence in depth, not guarantees.** The statement filter and the check just before a transaction commits catch mistakes and most attacks, but not a database function that changes a setting and puts it back. Later phases must review every database function for that.
- **A database failover no longer dead-letters events.** Short infrastructure failures hand events back unchanged; the number of times this can repeat is bounded, after which the failure counts like any other.
- **The surface for leaking secrets is smaller.** Owner and consumed credentials are removed from the process once configuration is built; crashes are logged safely; the tests no longer put a real owner password on disk.
- **Two small defects found by the gate were fixed** (the self-check refusal now names the unexpected roles; a database URL with no host now says which parts are missing).
- **One known gap is open (OQ-20).** The owner's own database session can switch off the audit triggers. The owner decides how to close it before the first production data, and at the latest before Phase 9 closes.

Source of every row: the merge-log entries named above. "Code" cites the file that is authoritative for a detail. Sections not listed are unchanged. §11 (the commit plan) is a record of the plan that was followed and is not amended.

| # | Ruling | Why it matters | Amended sections | Code |
|---|---|---|---|---|
| 1 | Rule 13 (only `config/` reads the environment) applies to non-test files; `server/platform/testing/**` is platform code | Tests may read their own environment, but the platform's test support may not bypass the rule. | §4.8 rule 13, scanner conventions | scanner |
| 2 | The migration lint also refuses `ALTER USER` | `ALTER USER` is a synonym of `ALTER ROLE`; without this, a migration could change a runtime role. | §3.6, G0-40 | scanner |
| 3 | Scanner precedence (most specific rule only), no test exemption for rules 2, 8 and 12, a module file importing the registry is rule 8, `sql.raw` in module code is rule 10 | A violation is reported once, under the clearest rule, and tests cannot hide a boundary breach. | §4.8, G0-40 | scanner |
| 4 | The loader checks the JWT keys with `node:crypto`; `jose` imports them in `auth/keys.ts` | Keys are checked at start-up without making the loader asynchronous. | PS-01, §4.6 | `config/env.ts`, `auth/keys.ts` |
| 5 | `createApiApp({ config, logger, db, auth, registries })` | The app is built from already-checked parts. | PS-02, PS-04 | `process/start-api.ts`, `http/app.ts` |
| 6 | `startApi` / `startWorker` in `server/platform/process/`; thin entry points; crash handlers; `hardenEnvironment` | Start-up is testable, and an unhandled crash is logged safely and exits. | §4.8, §4.6, PS-02, PS-03 | `process/*.ts`, `config/env.ts` |
| 7 | `__` namespaces are allowed only under Vitest | A production module can never claim a test route. | §4.8, G0-48 | `registry/build-registries.ts` |
| 8 | Unit of work as built (one opening statement, closed flag, allowlisted `tx`, statement denylist, pre-COMMIT check, three round trips, install-once runner) | A module cannot commit, switch tenant or switch role behind the platform's back. | §4.4, PS-12 | `db/unit-of-work.ts`, `db/statement-guard.ts`, `db/default-runner.ts` |
| 9 | Outbox worker as built (release on stop and mid-batch, connection-class infrastructure errors not counted, frozen payload copies, pool of 2, `refreshHeld`) | A stop or a failover does not leave events locked or dead-lettered. | §4.5, PS-03, PS-18 | `events/outbox-worker.ts`, `process/start-worker.ts` |
| 10 | Logger walks all arguments, child bindings, `toJSON` and URL credentials, in linear time | A secret in any log call, in any shape, is removed. | §4.7, PS-06 | `logging/*.ts`, `http/request-logger.ts` |
| 11 | A production process exits 1 on any role-check refusal; runbook line | A mis-configured production process stops instead of running with wrong rights. | §3.5, §4.6 | `db/client.ts` |
| 12 | The self-check refusal names the unexpected roles; a URL with no host names the missing parts | An operator can see what to fix. | §3.5, §4.6, G0-46, G0-51 | `db/client.ts`, `config/database-url.ts` |
| 13 | Gate rows: G0-14(a2), 5 s recovery backoff set by the test, G0-19(f), G0-41 in the worker, G0-48(e), G0-51 variables, G0-03(atomic), G0-19(payload), suite-wide secret sweep, one test database per runner | The gate proves what it claims and cannot leak a secret. | §9.1, §9.9–§9.13 | `server/tests/gate/` |
| 14 | Known gap: the owner can stop the audit triggers firing with `session_replication_role = replica` | The owner must decide how far to harden the owner role. | §3.5, §12 (OQ-20) | — |
| 15 | Replit gate: database ACL and post-run checks | The hosted gate starts from a known state and leaves nothing behind. | §2.5, §9.1 | — |
| 16 | G0-36(o) runs the real entry sequence through scrub and `hardenEnvironment` | Proves a real process drops the credentials, not just a function. | G0-36 | `server/tests/support/config-cases.ts` |
| 17 | A checked-out database client's error is logged and the client discarded | A lost connection does not crash the process or poison the pool. | §4.4 | `db/client.ts` |
| 18 | The `VITE_` secret-name check is case-insensitive and also covers the build environment | A secret cannot reach the browser bundle under a differently-cased name. | §4.6 | `config/env.ts` |
| 19 | Deviations and additions made while building are recorded | The spec lists everything the code does beyond v0.6. | §10.2a, §9.1 | see §10.2a |
| 20 | **Review round 1 (correctness):** | The first review matched the spec to the code. | as listed | — |
| | • G0-36(o) rewritten (see 16); PS-02 `registries` or `modules`; PS-03 mirrors PS-02 | | | |
| | • stop finishes the event in hand, then releases the rest | | | |
| | • throwaway roles carry a `ledger-gate` label; Replit-shape credentials are a throwaway role's, never the owner's | | | |
| | • poisoned-unit errors, inline `ALTER USER` lint case, heartbeat condition, datacl rule, header, no-host wording, payload byte bounds | | | |
| | • rows 17–19 added; cross-references trimmed | | | |
| 21 | **Review round 2 (security and doctrine):** | The second review checked what the code can and cannot promise. | as listed | `phase-0-fix-3` |
| | • denylist and pre-COMMIT check stated as defence in depth; new function obligation (§4.4, §4.10) | | | |
| | • infrastructure releases narrowed and bounded by `OUTBOX_MAX_INFRA_RELEASES` (PS-18, §4.6, §4.10) | | | |
| | • `VITEST` refused in production; G0-01 runs both bundles with `VITEST=1` | | | |
| | • new §4.10 obligations: environment reads, child environments, deployment order, the `FATAL` line | | | |
| | • OQ-20 given an owner, a design and a deadline | | | |
| | • Replit gate also reads `heliumdb`'s ACL; the cleanup drops only labelled roles | | | |
| 22 | **Review round 3 (quality and usability):** this plain-words summary and the "Why it matters" column; the harness hooks described in §9.1; the bound and reset rule in the outbox state table; one home for the throwaway-role attributes (§4.6) and the post-run checklist (§9.1); the unit's setting statement named; PS-03 logger once; all platform error classes listed (§4.7, §6.3); §10.2a split out; redundant passages cut; the `FATAL`-line rule corrected to pino's actual behaviour | Makes the amendment readable and each fact stated once. | as listed | — |
| 23 | **PM check against the merged fix-3 (`backend` @ 12cd298):** Status line updated: fix-3 and `phase-0-gate-fix-1` are merged and the suite passes; the infrastructure classification was restated (corrected in row 24) | The amendment now matches the merged code. | PS-18, Status line | `db/client.ts`, `events/outbox-worker.ts` |
| 24 | **v0.7.1 erratum (PM): the infrastructure rule stated as the code applies it; text corrected to match the code; code unchanged.** Release without counting only if the failure is connection-class (`isInfrastructureError`) and not thrown by the subscriber's own code; every other failure, including non-connection driver errors such as `42501` and `57014`, counts | The approved v0.7 text was looser than the code; this makes the specification match what runs. | PS-18, version line | `events/outbox-worker.ts` |
| 25 | **v0.7.2: alignment with approved Phase 1 behaviour (v0.7, PA-02, PA-03, PA-05, PA-07), as merged by job A; no new decision.** `SERVICE_BUSY`, `TENANT_SUSPENDED` and `TENANT_TERMINATED` join the platform error codes; `API_LOCK_TIMEOUT_MS` and `TENANT_STATUS_CACHE_MS` join the variable table. PS-07, §4.7, §4.4 and PS-10 are reworded to match | The platform tables list what the merged platform returns and reads. | §4.4, §4.6, §4.7, PS-07, PS-10, §6.3, version line | `errors/error-handler.ts`, `tenant-status/tenant-status-check.ts`, `config/env.ts` |
| 26 | The runtime role self-check refuses a role that owns, itself or through a role it belongs to, any schema, relation, function, type or domain outside the system schemas, not only the `audit` and `intelligence` schemas | An owner can drop the protections on its own objects or grant itself rights on them | §3.5, §4.10, §9 (run-time estimate) | `db/client.ts` (`ROLE_CHECK_SQL`) |
| 27 | **v0.8.** The platform additions of Phase 2 §1.5 (PA2-01 to PA2-06, PA2-08, PA2-09), written against the merged code: the `sid` claim; `APP_ORIGIN`; `capabilities` with `deps.auth` and `deps.email`; the unit with no company; the `platform.userAuthority` port; the status port's version; the cookie and `Origin` rules; the script additions; and the gate changes. New §4.11 holds them; §4.3, §4.6, §4.8, PS-10, PS-16, §6.2 and G0-32 point to it. Owner questions are marked OQ2-nn (Phase 2 §12). PM review round 1 applied: the declared `origin` of a public route and the platform's cookie functions; the name `platform.userAuthority` for PS-10's system context; a refusal by `lockAndConfirm` poisons the unit; a rule on row locks (§4.10). Review round 2 applied: the end of `deps.auth`'s contexts; the protections of the unit with no company; PS-10 failing closed; an unsettled `lockAndConfirm`; `/auth` itself; the exact form of `APP_ORIGIN`; clearing the cookie. | Phase 2 §1.5 | §4.11 | — (specification only) Review round 3: an unsettled `lockAndConfirm` is judged when the work settles; the helper for standard input; wording. |
| 28 | **With Phase 2 v0.7.** `TWO_FACTOR_KEYS` and the encrypting box in `deps.auth` (§4.11.8); optional port requirements (§4.11.9); `LEDGER_TEST_SECOND_COMPANY` on the command line's allowlist (§4.11.6); `bcryptjs` at the version D-21 fixes | D-18, D-20, D-21; Phase 2 §1.5 | §4.6, §4.11 | — |
| 29 | **With Phase 2 v0.7.1.** `find` serves required tokens too; a provider of an optional-only token is allowed; the handler gets the session id; `bcryptjs` ships its own types | Phase 2 review round 1 | §4.11.5, §4.11.9 | — |
| 30 | **With Phase 2 v0.7.3.** Commit P3 is split into P3a, P3b and P3c | Phase 2 review round 3 | §4.11 | — |
| 31 | **For D-22 (`PHASE-2-identity.md` v0.8.1 §4.15):** a fourth e-mail kind, `sign_in_code`, with a fixed text and a 10-second limit; `EmailDeliveryError` says whether the message was refused; `deps.auth` gains `runForSend`; `login/code/resend` requires `Origin`. P2 defines the types, P3a builds `runForSend`, P3b the e-mail | D-22 | §4.11.3, §4.11.4 | P2, P3a, P3b |
| 32 | **Password work in threads (the PM's ruling on OQ2-31):** `deps.auth.passwords`, the queue in the platform, `password-worker.cjs` and its bundle entry, `PASSWORD_THREADS` | `bcryptjs` on the main thread held the whole API about 100 ms at a time, and 8 waiting could not meet 3 s | §4.11.3 | P3d |
| 33 | `passwords.withTurn` replaces `reserve`, so a turn cannot leak; a gone client leaves the queue; no shutdown hook; places sized on 8 s; `PASSWORD_THREADS` in §5 | Phase 2 v0.8.3 review | §4.11.3, §5 | P3d |
| 34 | **A full connection pool is `503 SERVICE_BUSY`.** Every connection in use for the 5 seconds a unit waits for one: that unit ran nothing. Also when it happens in the tenant-status or authority lookup, where the request is still refused. A database that cannot be reached stays `500`, except while every connection is still held by work that waits for its answer: the pool cannot tell the two apart | Phase 4, G2-203's `500` under load; the PM's ruling, to be reported to the owner with Phase 4 | §4.11, §5 (PS-07), §6.3 | platform-pool-busy |
| 35 | **D-55:** an access token whose `iat` is at most 5 seconds ahead of the server's clock is accepted, platform and portal alike; `maxTokenAge` is gone; the expiry stays exact | A small step back of the clock refused a person who had just signed in | §4.3, G0-32 | D-55 |
| 36 | **D-57:** the e-mail transport is Resend, over `fetch`, configured by `RESEND_API_KEY` and `EMAIL_FROM`; the link messages have a subject and a text | The owner chose the service; nothing could be sent | §4.6, §4.11.3 | D-57 |
| 37 | **D-59:** the client portal’s platform amendments (Phase 6a §4.1): the `portal_auth` capability for `portal` only; `sid` in portal tokens; the optional `platform.portalAuthority` port and its check on every portal request; the portal refresh cookie; the origin rule under `/auth` on both surfaces, and no public portal route elsewhere; the e-mail kinds `portal_invitation` and `portal_reset`, each module sending only its own; the portal’s share of the password queue; a request limit per portal account, with `429 RATE_LIMITED` | Client sign-in needs them | §4.3, §4.11.1, §4.11.3 to §4.11.5, PS-11, §6.3 | D-59 |
| 38 | **A refusal of the token middleware says which check made it, in the log only; a fault while a token is checked is `503`, not `401`.** `jose` reports a signature check that threw as a failed signature, and any other error was answered as an invalid token: a fault of ours would have signed a real person out | One unexplained `401` in a full test run; the PM’s job. The cause of that one is not known. A likely one, found in review: the signers read the clock once for `iat` and once for `exp`, so a token signed as the second ticked lived 901 seconds and was refused for its whole life; they now read it once | PS-10, PS-11 | `auth/jwt.ts`, `auth/tenant-context.ts`, `logging/logger.ts` |

---

## 1. SCOPE

### 1.1 Included

Every item below is taken from the Phase 0 "Includes" list of the roadmap. Nothing is added.

| ID | Roadmap item | Delivered as |
|---|---|---|
| S-01 | Directory layout: one directory per module under `server/modules/<module>/` with `domain/`, `application/`, `infrastructure/`, `api/` and `index.ts` | `server/platform/` (platform code), `server/modules/registry.ts` (empty module registry), the module layout and import rules fixed in this specification (§4.8), and a gate test that enforces them on every later phase (G0 boundary tests, §9). Phase 0 creates no module directories — the first is `server/modules/tenant/` in Phase 1 |
| S-02 | Environment configuration loader with validation (fail fast on missing variables) | `server/platform/config/env.ts` (§4.6, §5) |
| S-03 | PostgreSQL connection and Drizzle setup; committed SQL migrations (`drizzle-kit generate`) | `server/platform/db/client.ts`, `server/platform/db/migrate.ts`, `drizzle.config.ts`, `migrations/` (§3.6) |
| S-04 | Schema-per-module convention in Drizzle (`pgSchema('tenant')`, …) | `server/platform/db/schema/` and the convention in §3.1 |
| S-05 | Unit of Work / transaction helper shared by all Application Layer use cases | `server/platform/db/unit-of-work.ts` (§4.4, §5) |
| S-06 | Middleware: request ID, structured JSON logging (no request/response bodies, no financial amounts), global error handler with the API error envelope | `server/platform/http/`, `server/platform/logging/`, `server/platform/errors/` (§4.7, §5, §6) |
| S-07 | Replace the current request logger, which prints whole JSON response bodies | Removal of the logger in `server/index.ts` lines 25–60 (§10.2) |
| S-08 | `GET /health` | `server/platform/http/health.ts` (§6) |
| S-09 | JWT utilities (sign, verify, claims) for the platform and portal tokens | `server/platform/auth/jwt.ts`, `server/platform/auth/keys.ts` (§4.3, §5) |
| S-10 | Tenant context middleware (extract `company_id` from the token; required parameter on every use case) | `server/platform/auth/tenant-context.ts`, `server/platform/db/tenant-scope.ts` (§4.1, §4.2, §5) |
| S-11 | `AuditWriter.append()` writing to `audit.audit_entries` inside the caller's transaction; database grants with INSERT and SELECT only | T-1, `server/platform/audit/audit-writer.ts`, grant migration (§3.2, §3.5) |
| S-12 | Transactional outbox: `intelligence.event_outbox`, outbox writer, delivery worker (claim lock, retry with backoff, dead letter), `intelligence.event_log` | T-2, T-3, `server/platform/events/` (§3.3, §3.4, §4.5, §5) |
| S-13 | In-process subscriber registry for the event bus | `server/platform/events/subscriber-registry.ts` (§4.5) |
| S-14 | Worker process entry point (separate from the API server process) | `server/worker.ts` (§5) |
| S-15 | Test framework: unit tests and API integration tests against a dedicated test database | `vitest.config.ts`, `tsconfig.test.json`, the test-database guard, `server/tests/support/` (§5, §9) |

### 1.2 Excluded

| Not in Phase 0 | Where it belongs | Source |
|---|---|---|
| `tenant` schema, `tenant.companies` and the `company_id` foreign keys | Phase 1 (see §3.1 for how Phase 0 handles the missing table) | Roadmap Phase 1 |
| Login, refresh, logout, password reset, refresh-token storage, `bcryptjs` | Phase 2 | Roadmap Phase 2; D-14 |
| Coarse RBAC route middleware (`requireRole`) and `UserContext` resolution | Phase 2 | Roadmap Phase 2 |
| Removal of `passport`, `passport-local`, `express-session`, `memorystore`, `connect-pg-simple` | Phase 2 — "removed once JWT auth lands". Phase 0 leaves these packages and their `@types/*` in `package.json`, unused | D-14 |
| Checking that a tenant is active on each request | Phase 1/2 (OQ-12) | BACKEND_AUTH_ARCHITECTURE.md, Authentication Flow 2a |
| PostgreSQL Row Level Security (including the audit table's "RLS prevents any write except INSERT") | Phase 9 | Roadmap Phase 9; BACKEND_DATA_ARCHITECTURE.md, Audit Immutability Enforcement |
| Rate limiting (in-process token bucket) and `Idempotency-Key` handling | Phase 9 | Roadmap Phase 9; D-10 |
| `GET /health/detailed`, `/metrics`, exception monitoring | Phase 9 | Roadmap Phase 9 |
| OpenAPI document at `/api/docs` | Phase 9 | Roadmap Phase 9 |
| Full graceful shutdown of both process types | Phase 9 (Phase 0 only stops the worker loop cleanly so tests can stop it, §5) | Roadmap Phase 9 |
| `FileStorage` interface and local-disk adapter | Phase 4 — **PM ruling (October 20, 2026): Phase 4 per the roadmap.** The roadmap's Phase 0 Includes list does not contain it and Phase 4's does; the roadmap outranks the PM brief and the platform-engineer definition. `server/platform/storage/` stays reserved for it (OQ-01, closed) | Roadmap Phase 4 ("File upload via the `FileStorage` interface (per D-11)"); D-11 |
| Production file storage adapter | Phase 9 | D-11 |
| The other five worker types (sync, notification delivery, scheduled evaluation, report distribution, reconciliation) and the scheduler | Phases 6, 7, 8 | BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Worker Types |
| Audit query service and `/api/v1/audit/` | No phase lists it (OQ-11) | BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Audit Query Path |
| Outbox retention/archival after 7 days; requeue of dead-lettered events | No phase lists it (OQ-10) | BACKEND_DATA_ARCHITECTURE.md, Event Outbox Table; BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Worker Resilience |
| CORS configuration | Not needed while the frontend is served from the same origin; no phase lists it | BACKEND_API_ARCHITECTURE.md, API Security Standards |
| Any business table, use case, route, event type or audit entry type | Phases 1–8 | — |
| Any change to `client/`, the Playwright suite, `deploy/replit-public` or any document | — | Roster, Folder Ownership; D-13 |

### 1.3 Roadmap gate (to be proven in §9)

1. Build and typecheck pass
2. An audit write that fails rolls back its whole transaction (test)
3. An event written in a rolled-back transaction is never delivered (test)
4. A redelivered event is handled once by an idempotent subscriber (test)
5. Application role cannot UPDATE or DELETE audit entries (test against the database) — read as both runtime roles, `ledger_app` and `ledger_worker` (§3.5)
6. No log line contains a request or response body (test)

Doctrines verified at this gate (roadmap, Doctrine Verification by Phase): audit immutability; transactional outbox integrity; no sensitive data in logs.

---

## 2. SOURCES

### 2.1 Doctrine and decisions

| Source | Section | Used for |
|---|---|---|
| `docs/ai-context/LEDGER_CANONICAL_CONTEXT.md` | Audit Doctrine | Required audit fields (who, what, when, previous value, new value, source object, destination object, external reference) → T-1 |
| same | Event Bus Doctrine | The bus is informational; it never approves or creates financial records → subscriber actors are always `system` (§4.1, §4.5) |
| same | Platform Lexicon | British English in every user-readable string (error messages, §6) |
| `BACKEND_AGENT_ROSTER.md` | Shared Rules — Doctrine | No request or response bodies, tokens, passwords or financial amounts in logs; audit entries never updated or deleted; every query, use case and event carries `company_id` |
| same | Folder Ownership | Who writes which file (§11) |
| `docs/domain/DOMAIN_MODEL_SUMMARY.md` (frozen) | Audit Requirements — Universal Audit Fields; Audit Immutability | T-1 columns; append-only |
| same | Domain Invariants 1, 6, 24 | `company_id` and `job_id` columns on T-1 (attribution); tenant scoping |

### 2.2 Architecture

| Document | Section | Used for |
|---|---|---|
| BACKEND_LAYERING_ARCHITECTURE.md | Layers 1–4; Cross-Cutting Concerns (Audit Logging, Tenant Isolation, Event Publishing) | Module layout and import rules (§4.8); audit written from the Application Layer through infrastructure; `company_id` resolved in the API Layer and required by every use case; "missing `company_id` in any query is a runtime error" (§4.2) |
| BACKEND_SERVICE_ARCHITECTURE.md | Architecture Decision (module boundaries enforced by directory structure and `index.ts`); Inter-Module Communication; Event Bus Guarantee; Module Boundary Rules 1–7 | §4.8 and the boundary gate tests |
| BACKEND_DATA_ARCHITECTURE.md | Persistence Strategy (13 schemas, Drizzle); Aggregate Roots (EventOutbox, EventLog, AuditEntry); Write Models; Transaction Boundaries; Audit Storage Requirements; Event Storage Requirements | T-1, T-2, T-3; §5 transaction boundaries |
| BACKEND_EVENT_ARCHITECTURE.md | Event Naming Standard; Event Persistence Strategy (outbox record structure); Event Lifecycle; Event Payload Standard; Subscriber Registry; Audit Log vs Event Log | T-2, T-3; envelope (§4.5); subscriber registry |
| BACKEND_INFRASTRUCTURE_ARCHITECTURE.md | Libraries and Tooling (D-14); Database Hosting (D-12); Process Model; Application Configuration; Outbox Delivery Worker; Worker Resilience; Queue Architecture; Audit Write Path; Audit Table Permissions | Packages, environment variables, worker behaviour, grants |
| BACKEND_OBSERVABILITY_ARCHITECTURE.md | Logging Strategy (levels, structure, what is not logged, correlation); System Monitoring (`GET /health`) | §4.7 logging; §6 health |
| BACKEND_API_ARCHITECTURE.md | API Types (base paths); Error Handling Strategy (envelope, status codes); Validation Strategy; Pagination Strategy; API Security Standards (1 MB body cap) | §6 |
| BACKEND_AUTH_ARCHITECTURE.md | Access Token Claims; Portal Token Claims; Token Storage; Level 1 authorisation flow | §4.3 JWT claims; tenant middleware (no login) |
| BACKEND_MULTITENANCY_ARCHITECTURE.md | Data Isolation Requirements, Layers 1–4; Tenant Isolation Enforcement Checklist | §4.2 tenant scoping; Layer 4 (RLS) deferred to Phase 9 |

### 2.3 Approved decisions applied

| Decision | How Phase 0 applies it |
|---|---|
| **D-10** No Redis | No Redis client package is added. The outbox, its locks and its retry schedule live in PostgreSQL (T-2). Phase 0 has no rate limiter or cache. A gate test fails if a Redis client appears in `package.json` |
| **D-11** File storage | Not built in Phase 0: the roadmap places `FileStorage` in Phase 4 and the phase table lists D-11 against Phases 4 and 9 only. Phase 0 reserves `server/platform/storage/` for it. PM ruling: Phase 4 per the roadmap (OQ-01, closed) |
| **D-12** Hosted PostgreSQL for dev and test | D-12's `DATABASE_URL` (development) and `DATABASE_URL_TEST` (tests) are named `LEDGER_APP_DATABASE_URL` and `LEDGER_APP_DATABASE_URL_TEST` here, because Replit injects its own superuser `DATABASE_URL` (RP-01, §2.5). They point at separate databases: on Replit, `heliumdb` and `ledger_test`; in the agents' local mirror, `ledger_dev` and `ledger_test`. Tests refuse to run unless the database name in every test URL ends in `_test` (§4.6). Only synthetic data is written. Phase 0 adds variables the decision does not name — the migration-owner URLs and the worker-role URLs — because the grant guarantees need separate database roles (§3.5, OQ-03). The design does not depend on a particular provider; §2.5 records what hosting on Replit adds |
| **D-14** Tooling | `vitest` and `supertest` (tests), `jose` (JWT, ES256 platform key pair and a separate portal key — §4.3, OQ-02), `pino` (logging), `drizzle-kit generate` with committed SQL migrations; `drizzle-kit push` is removed from the scripts. `bcryptjs` is not installed in Phase 0 because nothing hashes a password until Phase 2. `passport`, `passport-local`, `express-session`, `memorystore`, `connect-pg-simple` stay until Phase 2 |
| **D-16** CLAUDE.md backend instruction | Already applied: `CLAUDE.md` "CURRENT PLATFORM STATE" carries the approved paragraph. Phase 0 is backend work on a branch from `main` (via `backend`); the frontend stays mock-driven. Phase 0 changes no frontend behaviour (§10.4) |
| **D-17** Approval → financial record in one transaction (decided after this specification raised it as OQ-16) | Phase 0 builds no approval, but it provides the mechanism D-17 relies on: passing the caller's Unit of Work across modules (§4.4) and typed ports wired at the composition root (PS-16, §4.8 `requiresPorts` / `providesPorts`). §4.9 maps every D-17 requirement to it |

### 2.4 Code read

`server/index.ts`, `server/routes.ts`, `server/storage.ts`, `server/static.ts`, `server/vite.ts`, `shared/schema.ts`, `drizzle.config.ts`, `script/build.ts`, `package.json`, `tsconfig.json`, `playwright.config.ts`, `vite.config.ts`, `.gitignore`, `client/src/App.tsx` (route table), `client/src/lib/queryClient.ts`, and the repository root's `.replit`. Differences are listed in §10.

### 2.5 Hosting on Replit — amendment (v0.6)

The owner decided on October 21, 2026 that **all hosting is on Replit**. This section records the facts this specification relies on and each change made for them (RP-01 …). No doctrine changes. Each change keeps, or tightens, a guarantee from the earlier review rounds.

**The Replit environment** — facts established by the PM, treated as given:

| Fact | Consequence for Phase 0 |
|---|---|
| The Replit project "The-Ledger-main" runs branch `main` from the repository-root `.replit`: the app is in `./The-Ledger`, with Node 22, the `postgresql-16` module and nix channel `stable-25_05`. The run button starts `npm install` and `npm run dev` on port 5000. Deployment is `autoscale`, built with `npm ci && npm run build` and started with `npm run start` | The process model and the frontend serving are unchanged (§10.4) |
| Replit's built-in PostgreSQL 16.10 is at host `helium`, port 5432, reachable **only from inside the Replit container**. Its development database is `heliumdb`; the test database is `ledger_test` | The PM's phase gate runs on Replit; agents cannot reach `helium` |
| Replit **injects** `DATABASE_URL` and the libpq variables `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` for the `postgres` **superuser**. They cannot be relied on to be absent or overridden | RP-01, RP-02, RP-03 |
| The roles `ledger_runtime` (`NOLOGIN`), `ledger_app` and `ledger_worker` exist on Replit, with memberships exactly as §3.5. `CONNECT` and `TEMPORARY` were reported revoked from `PUBLIC` on `heliumdb` and `ledger_test`, and `CONNECT` granted to the two login roles (not re-verified; see the rule below). Their passwords are not yet set; the owner sets them with `\password` before the first Replit gate run. The owner role on Replit is the `postgres` superuser | §3.5's owner action is done on Replit except for the passwords. RP-04 |
| Build agents run on the owner's Windows laptop and cannot reach `helium`. The PM runs a local mirror: Docker container `ledger-pg` (postgres:16-alpine 16.14) on `127.0.0.1:55432`, with superuser `postgres` as the owner, databases `ledger_dev` and `ledger_test`, and the same three roles with passwords. The credentials are in a git-ignored file outside the repository, which agents copy into their worktree's `.env` | RP-04, RP-05 |
| Process (PM decision): agents run the `unit`, `db` and `gate` tests against the local mirror. Before a phase closes, the PM runs the full gate on Replit's `ledger_test`. **v0.7 (PM verification ruling, November 28, 2026):** before the first gate run, the PM reads the `datacl` of **both `heliumdb` and `ledger_test`**; **the gate does not run if `PUBLIC` holds any privilege on `heliumdb`**. If `PUBLIC` holds `CONNECT` or `TEMPORARY`, the owner runs `REVOKE ALL ON DATABASE ledger_test FROM PUBLIC; GRANT CONNECT ON DATABASE ledger_test TO ledger_app, ledger_worker;` (G0-25 asserts this state). After a Replit gate run the PM runs the post-run checklist of §9.1 and records the result in the merge log | RP-05 |
| **Verified by the PM, October 21, 2026:** `helium` enforces password authentication. A login as `ledger_app` with a wrong password was refused ("password authentication failed for user ledger_app") | The role passwords set with `\password` are a real barrier (RB2-08) |
| Workspace Secrets — including the superuser migration URLs — are readable by every collaborator with edit access, and by Replit's built-in Agent (`.replit` enables `expertMode`). Deployment Secrets are separate (OQ-19) | Collaborators on "The-Ledger-main" are kept to the owner and the PM (RB2-08) |
| The laptop mirror publishes PostgreSQL on `127.0.0.1:55432` only, never on all interfaces | Nothing else on the network can reach the mirror's superuser (RB2-08) |

**Changes:**

| ID | Change | Where | Why |
|---|---|---|---|
| RP-01 | Every database variable the platform reads has a `LEDGER_` prefix: `LEDGER_APP_DATABASE_URL`, `LEDGER_WORKER_DATABASE_URL`, `LEDGER_MIGRATION_DATABASE_URL`, and each with `_TEST`. Nothing falls back to Replit's `DATABASE_URL`, not even for migrations | §3.5, §3.6, §4.6, §9, §11 | Replit's `DATABASE_URL` is a superuser URL. Under the old name, the API would have connected as the superuser whenever the owner forgot to override it. That would defeat every grant in §3.5 (gate item 5; R2-B1, R2-05), and the self-check (R2-10) would have been the only barrier. A migration fallback to `DATABASE_URL` was considered and rejected: the injected value differs between the workspace and a deployment, so the database a migration touched would depend on where the command happened to run. The owner sets `LEDGER_MIGRATION_DATABASE_URL` explicitly in Replit Secrets (it may hold the same value as `DATABASE_URL`) |
| RP-02 | The v0.5 production rule "refuse to start if an owner URL is present" is replaced. **Runtime code never reads** the owner or migration variables, Replit's `DATABASE_URL`, or any `PG*` variable. `server/platform/config/` is the only code that reads `process.env` (import rule 13); the runtime loaders read only their listed variables; and the per-connection self-check refuses a superuser or owner connection | §3.5, §4.6, §4.8 | On Replit a superuser `DATABASE_URL` is always present, so the old rule would stop every production start. The intent of R2-09 and R2-10 was that a runtime process never *uses* owner credentials. That is now enforced at the two places it can be: reading (one module, an allowlist) and connecting (the self-check). The credentials still exist in the process environment on Replit, and this specification does not claim otherwise |
| RP-03 | Runtime and test URLs must state user, password, host and database explicitly. The platform builds `pg.Pool` from an explicit configuration object, with every field set, so node-postgres never fills a field from `PG*` variables or `~/.pgpass`. The self-check also verifies the connected database | §4.6, PS-02, PS-03, §3.5 | node-postgres fills missing connection fields from `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` and `PGPORT`. On Replit those belong to the superuser, so a runtime URL without a password could silently connect with the superuser's password, or as the superuser |
| RP-04 | Every statement that assumed a non-superuser owner was re-checked. Three changed. (1) The test rebuild excludes system schemas, which the bootstrap superuser owns. (2) The trigger limits now say that a superuser bypasses grants and can switch triggers off with `session_replication_role = replica`; the runtime roles cannot. (3) G0-46's `pg_write_all_data` case is unconditional, because a superuser can always grant it. The rest still holds: the self-check, the grants, `ALTER DEFAULT PRIVILEGES` (applied to objects `postgres` creates) and the owner SQL | §3.5, §4.6, §9 | Without the exclusion, the first rebuild on either host would have tried to drop `pg_catalog`. R2-09 already described the trigger limit for an ordinary owner; a superuser has the additional switch, now stated and tested |
| RP-05 | Two test environments: the local mirror, used by agents at every commit, and Replit's `ledger_test`, used by the PM before a phase closes. Same harness and tests; only the URLs differ. G0-01 and G0-02 run on the laptop | §9.1, §9.13, §11 | Agents cannot reach `helium` |
| RP-06 | **Development:** the platform engineer changes the root `.replit` in Phase 0 commit 8, adding a "Start worker" workflow to the parallel "Project" workflow (TOML below). **Production:** `autoscale` cannot run a long-lived worker; a separate always-on deployment is a Phase 9 obligation (§4.10). Nothing in Phase 0 depends on it | §4.10, §11 | Two process types (BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Process Model) |
| RP-07 | Replit Secrets instead of `.env`; `trust proxy` stays `false`, because Phase 0 reads no client address or protocol; frame-denial headers stay on API paths only, so Replit's webview iframe still works; Vite HMR at `/vite-hmr` is unaffected; port 5000 is unchanged; `process.loadEnvFile` exists on Node 22. Risk recorded and ruled on: once Phase 0 reaches `main`, the `autoscale` deployment of "The-Ledger-main" runs in production mode and would fail fast without its backend Secrets, so the project is not published until they and the production roles exist (OQ-19, PM ruling) | §4.6, §4.7, §4.10, §12 | Each item was checked against the Replit facts above |

**RP-06 — the `.replit` change** (Phase 0 commit 8, by the platform engineer, who owns root configuration):

```toml
# added to the existing "Project" workflow (mode = "parallel"), after its "Start application" task:
[[workflows.workflow.tasks]]
task = "workflow.run"
args = "Start worker"

# new workflow:
[[workflows.workflow]]
name = "Start worker"
author = "agent"

[[workflows.workflow.tasks]]
task = "shell.exec"
args = "cd The-Ledger && i=0; until node -e \"fetch('http://127.0.0.1:5000/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))\"; do if [ $((i % 15)) -eq 0 ]; then echo 'Start worker: waiting for the API at /health (still starting, or its database is unreachable)'; fi; i=$((i+1)); sleep 2; done; npm run dev:worker"
```

- **Why Node, not `curl`.** The wait loop uses Node 22's built-in `fetch`, because Node is guaranteed by the `nodejs-22` module and `curl` may not be in Replit's nix environment.
- **Why the worker waits for `/health`.** It waits until the API answers `/health`. By then "Start application" has finished `npm install`, so the worker never starts against a half-installed `node_modules`.
- **Never silent (RA1-03).** While it waits, the loop prints one line, `Start worker: waiting for the API at /health (still starting, or its database is unreachable)`, straight away and then about every 30 seconds (every 15th two-second try).
- **What the owner sees in the Replit console, in each case:**

  | Situation | `/health` | "Start worker" console |
  |---|---|---|
  | Frontend-only (no backend Secrets) | `200`, `mode: frontend_only` | One waiting line at most, then the worker's `FATAL` `ConfigError` naming `LEDGER_WORKER_DATABASE_URL`, then the task ends. Only the worker task stops; the API task keeps serving the frontend |
  | Full mode, database reachable | `200`, `mode: full` | Possibly one waiting line during `npm install`, then the worker's JSON log lines (`service: "worker"`) |
  | Full mode, database unreachable | `503` | A waiting line every ~30 s until the database is back. Then the worker starts as above. The API's own console shows the `/health` failures at `WARN` |
  | API not running (its own start-up failed) | no answer | A waiting line every ~30 s. The cause is in the "Start application" console |
- **When it takes effect.** `.replit` reaches the Replit project only when `backend` is merged into `main`, the branch the project runs (§2.5).


---

## 3. DATA MODEL

### 3.1 Conventions every schema follows (from Phase 0 on)

1. **Schema per module.** Each module declares its tables in its own PostgreSQL schema with Drizzle `pgSchema('<schema>')`, in `server/modules/<module>/infrastructure/schema.ts`. Schema names are the 13 in BACKEND_DATA_ARCHITECTURE.md, Persistence Strategy. Nothing is created in `public`.
2. **Phase 0 creates two schemas**: `audit` (T-1) and `intelligence` (T-2, T-3). The Intelligence & Automation module owns the rest of `intelligence` from Phase 7; it adds its tables to the same schema by importing the `intelligenceSchema` handle from `server/platform/index.ts`, so the schema is declared once. The outbox and event log tables stay platform-owned (roster, Folder Ownership; platform-engineer definition).
3. **Keys.** Primary keys are `uuid` with `DEFAULT gen_random_uuid()`; the application may supply its own UUID. No serial primary keys.
4. **Timestamps** are `timestamptz`, written and returned in UTC.
5. **Names** are `snake_case` in the database and `camelCase` in TypeScript (Drizzle column mapping).
6. **`company_id`** is `uuid NOT NULL` on every tenant table and on all three Phase 0 tables.
7. **The `company_id` foreign key in Phase 0.** `tenant.companies` does not exist until Phase 1, so Phase 0 cannot declare `REFERENCES tenant.companies(company_id)`. Phase 0 tables carry `company_id uuid NOT NULL` with no foreign key. Phase 1 must add, in a platform migration, `FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT` to T-1, T-2 and T-3 (BACKEND_MULTITENANCY_ARCHITECTURE.md, Tenant Ownership: "The `company_id` on every record in every schema is a foreign key to `tenant.companies.company_id`"). This is safe to add later because Phase 0 writes rows only in the test database, which is rebuilt on every test run (§4.6); the development database holds no Phase 0 rows. Approved (OQ-04): a platform-engineer job inside Phase 1.
8. **Grants are explicit.** Every migration that creates a table also grants the runtime roles (§3.5) exactly the privileges the table needs, column by column wherever only some columns may be inserted or changed. Privileges both processes need go to the group role `ledger_runtime`. API-only privileges go to `ledger_app`. Worker-only privileges go to `ledger_worker`. Default privileges never **grant** anything, so a new table is unreachable by the application until its migration grants access. The only `ALTER DEFAULT PRIVILEGES` statement in the platform is a revoke: PUBLIC loses `EXECUTE` on future functions (§3.5, R3-17).
8a. **Financial and approval writes are API-only — a binding rule for every later phase (R2-B1, D-17).**
    - No privilege on any `financial.*` table is ever granted to `ledger_runtime` or `ledger_worker`.
    - No `UPDATE` of an approval-state column (a submission's `status`, `approved_by`, `approved_at`, rejection fields, or anything that records an approval decision) is ever granted to `ledger_runtime` or `ledger_worker`.
    - These go to `ledger_app` only. Under D-17, approval and the financial records it creates both run in the API's request transaction, so no worker path ever needs them.
    - A phase may grant `ledger_worker` `INSERT` on a `review` submission table only if its specification names the subscriber that needs it. Phase 4's timesheet creation from `ShiftEnded` is the expected case: it creates a `pending_review` submission and approves nothing.
    - **Any such grant is column-level (R3-09).** It names only the content columns the subscriber writes. It never includes `status`, nor any approval or rejection column (`approved_by`, `approved_at`, `rejected_by`, `rejected_at`, the rejection reason, `reviewed_by`, or any column recording a decision).
      - The table's `status` column is `NOT NULL DEFAULT 'pending_review'`, so every worker-created submission starts pending.
      - A subscriber therefore cannot insert a submission that is already approved. That would be an automation-made approval (Invariant 8).
      - The Phase 4 gate must include this attack: as `ledger_worker`, an `INSERT` that names `status` or `approved_by` is refused with 42501 (§4.10).
    - The Phase 5 gate must include an attack: as `ledger_worker`, an `INSERT` into each `financial.*` table is refused with 42501 (§4.10).
9. **No hard deletes.** No runtime role is ever granted `DELETE` or `TRUNCATE` on a Phase 0 table (D-05 applies to the API from Phase 3; the platform tables follow it from the start).
10. **Migrations** are generated with `drizzle-kit generate` into `migrations/` and committed. Grants and anything else Drizzle cannot express go in custom migrations created with `drizzle-kit generate --custom --name=<name>`. A committed migration is never edited (roster, Folder Ownership). PostgreSQL 16 or later is assumed (`gen_random_uuid()` built in, identity columns, column-level grants).

### 3.2 T-1 `audit.audit_entries`

Source: BACKEND_DATA_ARCHITECTURE.md, Audit Entry Structure; DOMAIN_MODEL_SUMMARY.md, Universal Audit Fields; canonical context, Audit Doctrine.

Append-only and permanent. **Every column is immutable**: the runtime roles can only INSERT and SELECT (§3.5).

| Column | Type | Null | Default | Constraint / notes | Source field |
|---|---|---|---|---|---|
| `audit_id` | `uuid` | no | `gen_random_uuid()` | Primary key | `audit_id` |
| `sequence_no` | `bigint` | no | `GENERATED ALWAYS AS IDENTITY` | No index and no `UNIQUE` constraint in Phase 0 (R3-02). Uniqueness comes from the identity sequence: no runtime role may supply the column (§3.5). Insertion order; the stable sort and cursor key for later audit queries (entries in one transaction share `occurred_at`) | — (added, §10.3) |
| `company_id` | `uuid` | no | — | Taken from the Unit of Work's tenant context, never from the caller's entry (§4.4). Foreign key added in Phase 1 (§3.1.7) | `company_id` |
| `entry_type` | `text` | no | — | `CHECK (entry_type ~ '^[a-z][a-z0-9_]{2,99}$')` — the domain audit entry type, e.g. `timesheet_approved` | `entry_type` / "what" |
| `actor_id` | `uuid` | yes | — | The user (or portal account) who acted; `NULL` only for the system actor | `actor_id` / "who" |
| `actor_role` | `text` | no | — | `CHECK (actor_role IN ('ceo','pm','worker','client','system'))` and `CHECK ((actor_role = 'system') = (actor_id IS NULL))` | `actor_role` |
| `occurred_at` | `timestamptz` | no | `now()` | Set by the database (transaction time). `AuditWriter` never sends it | `occurred_at` / "when" |
| `source_object_type` | `text` | no | — | `CHECK (length(source_object_type) BETWEEN 1 AND 100)` | `source_object_type` |
| `source_object_id` | `uuid` | no | — | — | `source_object_id` |
| `destination_object_type` | `text` | yes | — | `CHECK ((destination_object_type IS NULL) = (destination_object_id IS NULL))` | `destination_object_type` |
| `destination_object_id` | `uuid` | yes | — | see above | `destination_object_id` |
| `job_id` | `uuid` | yes | — | Required by the domain when the entry is financially relevant; enforced by the audit catalogue: `append()` refuses a missing `jobId` for a `jobRequired` type (§4.4, R2-16) | `job_id` |
| `site_id` | `uuid` | yes | — | — | `site_id` |
| `client_id` | `uuid` | yes | — | — | `client_id` |
| `previous_value` | `jsonb` | yes | — | — | `previous_value` |
| `new_value` | `jsonb` | yes | — | — | `new_value` |
| `external_reference` | `text` | yes | — | e.g. accounting provider reference | `external_reference` |
| `metadata` | `jsonb` | no | `'{}'::jsonb` | `AuditWriter` adds `requestId` (API) or `runId` (worker) from the execution context | `metadata` |
| `causation_event_id` | `uuid` | yes | — | The `event_id` of the event whose subscriber wrote this entry. Set by `AuditWriter` from the execution context, never by the caller (§4.1). No foreign key: the triggering event's `event_log` row is written only after its subscribers finish, and outbox rows are not permanent | — (added, §10.3) |
| `causation_actor_id` | `uuid` | yes | — | The nearest human actor in the causal chain: the triggering event's `actor_id`, or — if that event was itself written by a subscriber — its `causation_actor_id`. `NULL` when no human is in the chain | — (added, §10.3) |

Causation constraints:

- `CHECK (causation_event_id IS NULL OR actor_role = 'system')` — only system work can be caused by an event.
- `CHECK (causation_actor_id IS NULL OR causation_event_id IS NOT NULL)` — no causing actor without a causing event.

Together with `actor_role` these columns distinguish the three kinds of writer:

| Writer | `actor_role` | `actor_id` | `causation_event_id` | `causation_actor_id` |
|---|---|---|---|---|
| Human through the API (platform or portal token) | `ceo` / `pm` / `worker` / `client` | the user or portal account | `NULL` | `NULL` |
| Event subscriber (worker) | `system` | `NULL` | the triggering event | nearest human in the chain, or `NULL` |
| Script or scheduled job not triggered by an event (for example the D-15 provisioning script, Phase 7 scheduler) | `system` | `NULL` | `NULL` | `NULL` |

The D-15 provisioning script is a platform administrator acting outside the tenant model; whether its entries keep `actor_role = 'system'` or get their own actor role is for the Phase 1 specification (OQ-14). Until then it is the third row.

Indexes — **write cost first (R3-02).** The audit table is written by every financially relevant action from Phase 1 onward, and every index is paid for on every write. Phase 0 therefore creates only the indexes that a constraint, or a reader in Phases 0–6, needs:

| Name | Columns | Kept because |
|---|---|---|
| `audit_entries_pkey` | `(audit_id)` | Primary key. `AuditWriter` returns `audit_id`, and gate tests look entries up by it |

No other index exists in Phase 0, because no Phase 0–6 code reads audit entries by anything else. The readers of the Audit Trail View — the audit query service and `/api/v1/audit/` — are unassigned (OQ-11; proposed Phase 7). Gate tests in later phases look entries up within one test company, in a small test database, so a sequential scan costs nothing there.

The phase that builds the audit query adds, in the same migration as its reader, the indexes that reader needs. The expected set:
- `(company_id, sequence_no)` — timeline and cursor;
- `(company_id, occurred_at)`;
- `(company_id, source_object_type, source_object_id)`;
- `(company_id, job_id) WHERE job_id IS NOT NULL`;
- `(company_id, causation_event_id) WHERE causation_event_id IS NOT NULL`;
- the actor and entry-type indexes.

By then the table already holds rows, so that phase builds the indexes with `CREATE INDEX CONCURRENTLY`, in a custom migration that runs outside a transaction.


### 3.3 T-2 `intelligence.event_outbox`

Source: BACKEND_EVENT_ARCHITECTURE.md, Event Outbox Record Structure and Event Payload Standard; BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Outbox Delivery Worker and Worker Resilience; BACKEND_DATA_ARCHITECTURE.md, Event Outbox Table.

One row per domain event, written in the same transaction as the state change. Envelope columns are immutable; delivery-state columns are changed only by the outbox worker.

| Column | Type | Null | Default | Constraint / notes | Mutable | Source field |
|---|---|---|---|---|---|---|
| `outbox_id` | `uuid` | no | `gen_random_uuid()` | Primary key | no | `outbox_id` |
| `event_id` | `uuid` | no | — | `UNIQUE`. The envelope `eventId`; the idempotency key subscribers may use (§7.3) | no | envelope `eventId` |
| `event_type` | `text` | no | — | `CHECK (event_type ~ '^[A-Z][A-Za-z0-9]{2,99}$')` — `{Noun}{PastTenseVerb}` in PascalCase | no | `event_type` |
| `event_version` | `text` | no | `'1.0'` | — | no | envelope `eventVersion` |
| `source_module` | `text` | no | — | `CHECK (source_module ~ '^[a-z][a-z_]{1,49}$')`, e.g. `review_centre` | no | `source_module` |
| `company_id` | `uuid` | no | — | From the Unit of Work's tenant context. Foreign key added in Phase 1 | no | `company_id` |
| `actor_id` | `uuid` | yes | — | From the execution context's actor; `NULL` for the system actor | no | envelope `actorId` |
| `source_object_type` | `text` | no | — | — | no | envelope `sourceObjectType` |
| `source_object_id` | `uuid` | no | — | — | no | envelope `sourceObjectId` |
| `payload` | `jsonb` | no | — | `CHECK (jsonb_typeof(payload) = 'object')` | no | `payload` |
| `job_id` | `uuid` | yes | — | Job attribution, from `DomainEventInput.jobId`. Required for event types whose catalogue entry says `jobRequired` (§4.5). Canonical context: Event Bus Doctrine and Activity Feed Doctrine ("Job attribution preserved on all event records") | no | — (added, §10.3) |
| `causation_event_id` | `uuid` | yes | — | Set by `OutboxWriter` from the execution context when a subscriber writes this event (as T-1) | no | — (added, §10.3) |
| `causation_actor_id` | `uuid` | yes | — | Nearest human in the causal chain (as T-1) | no | — (added, §10.3) |
| `occurred_at` | `timestamptz` | no | `now()` | Transaction time of the state change | no | envelope `occurredAt` |
| `created_at` | `timestamptz` | no | `now()` | — | no | `created_at` |
| `status` | `text` | no | `'pending'` | `CHECK (status IN ('pending','processing','failed','delivered','dead_lettered'))` (§4.5) | yes | `status` |
| `retry_count` | `integer` | no | `0` | `CHECK (retry_count >= 0)`. Failed delivery attempts so far | yes | `retry_count` |
| `next_attempt_at` | `timestamptz` | no | `now()` | Earliest time the worker may claim the row | yes | — (backoff schedule) |
| `locked_at` | `timestamptz` | yes | — | Set when claimed | yes | `locked_at` (Worker Resilience) |
| `locked_by` | `text` | yes | — | Worker instance ID that holds the claim; used to fence late writes | yes | — (claim lock) |
| `delivered_subscribers` | `text[]` | no | `'{}'` | Names of subscribers that have already handled this event (§4.5) | yes | — (added, §10.3) |
| `last_error` | `text` | yes | — | Sanitised error summary, at most 1 000 characters, no payload values (§4.7) | yes | — |
| `delivered_at` | `timestamptz` | yes | — | — | yes | `delivered_at` |
| `dead_lettered_at` | `timestamptz` | yes | — | — | yes | — (dead letter) |

Table constraints:

- `CHECK ((status = 'processing') = (locked_at IS NOT NULL AND locked_by IS NOT NULL))`
- `CHECK (status <> 'delivered' OR delivered_at IS NOT NULL)`
- `CHECK (status <> 'dead_lettered' OR dead_lettered_at IS NOT NULL)`
- `CHECK (causation_event_id IS NULL OR actor_id IS NULL)` — an event caused by another event was written by system work (the outbox has no `actor_role`; a `NULL` `actor_id` is the system actor)
- `CHECK (causation_actor_id IS NULL OR causation_event_id IS NOT NULL)`

Indexes:

| Name | Columns | Why |
|---|---|---|
| `event_outbox_pkey` | `(outbox_id)` | Primary key; every worker `UPDATE` (PS-18 to PS-20) finds its row by it |
| `event_outbox_event_id_key` | `(event_id)` | Constraint: `eventId` is every subscriber's default idempotency key (§7.3), so a duplicate must be impossible |
| `event_outbox_ready_idx` | `(next_attempt_at, created_at) WHERE status IN ('pending','failed')` | Serves the claim (PS-17): an index range scan in `ORDER BY next_attempt_at, created_at` order, stopping at `LIMIT` (R3-01). Being partial, it holds only claimable rows, so it stays small however many events have been delivered |
| `event_outbox_processing_idx` | `(locked_at) WHERE status = 'processing'` | Serves stale-lock recovery (PS-20), which runs every cycle; at most a batch's worth of rows per worker are in it |

The outbox is the delivery table, not an archive. Delivered rows leave both partial indexes, so the per-write cost is the two unique indexes plus the partial indexes the row is in at that moment.

Immutability of the envelope is enforced by the database: only `ledger_worker` has `UPDATE`, and only on the mutable columns listed above; the API's role `ledger_app` can insert and read outbox rows but not change them (§3.5).

### 3.4 T-3 `intelligence.event_log`

Source: BACKEND_DATA_ARCHITECTURE.md, Event Log Table; BACKEND_EVENT_ARCHITECTURE.md, Event Log (Permanent Record) and Audit Log vs Event Log.

Permanent, append-only history of delivered events. **Every column is immutable** (INSERT and SELECT only).

| Column | Type | Null | Default | Constraint / notes | Source field |
|---|---|---|---|---|---|
| `event_log_id` | `uuid` | no | `gen_random_uuid()` | The documented row identifier. It is kept, but **not** indexed (R3-02): nothing looks a row up by it | `event_log_id` |
| `event_id` | `uuid` | no | — | **Primary key** — at most one log row per event, even if an event is redelivered. It is the conflict target of PS-18's `ON CONFLICT (event_id) DO NOTHING` | `event_id` |
| `event_type` | `text` | no | — | — | `event_type` |
| `event_version` | `text` | no | — | — | — (added, §10.3) |
| `source_module` | `text` | no | — | Event log is "queryable by … module" | — (added, §10.3) |
| `company_id` | `uuid` | no | — | Foreign key added in Phase 1 | `company_id` |
| `actor_id` | `uuid` | yes | — | `NULL` for system events | `actor_id` |
| `source_object_type` | `text` | no | — | — | `source_object_type` |
| `source_object_id` | `uuid` | no | — | — | `source_object_id` |
| `payload` | `jsonb` | no | — | Copied from the outbox row unchanged | `payload` |
| `job_id` | `uuid` | yes | — | Copied from the outbox row | — (added, §10.3) |
| `causation_event_id` | `uuid` | yes | — | Copied from the outbox row | — (added, §10.3) |
| `causation_actor_id` | `uuid` | yes | — | Copied from the outbox row | — (added, §10.3) |
| `occurred_at` | `timestamptz` | no | — | Copied from the outbox row | `occurred_at` |
| `logged_at` | `timestamptz` | no | `now()` | — | `logged_at` |

Constraints: the two causation checks of T-2.

Indexes:

| Name | Columns | Why |
|---|---|---|
| `event_log_pkey` | `(event_id)` | Primary key. It is required: it is the conflict target of PS-18's finish insert, and it makes "one log row per event" a database guarantee |

No other index exists in Phase 0 (R3-02). The event log's readers — the Event Monitor and the activity feed (CEO only) — arrive in Phase 7. That phase adds, with `CREATE INDEX CONCURRENTLY`:
- `(company_id, occurred_at)`;
- `(company_id, event_type, occurred_at)`;
- `(company_id, source_object_type, source_object_id)`;
- `(company_id, causation_event_id) WHERE causation_event_id IS NOT NULL`.

Making `event_id` the primary key saves one unique index compared with v0.4, which had a primary key on `event_log_id` plus a unique `event_id`.

The event log is not a store for sensitive values (BACKEND_EVENT_ARCHITECTURE.md, Audit Log vs Event Log: "Sensitive fields: No (operational metadata only)"). Because the payload is copied verbatim, event payloads must carry identifiers and operational metadata, not financial amounts. Phase 0 cannot enforce this for payloads designed later. The owner approved it as a rule for every later specification (OQ-07).

### 3.5 Database roles, grants and immutability triggers

Source: BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Audit Table Permissions ("enforced at the database permission level, not only in application code") and Process Model (two process types); BACKEND_DATA_ARCHITECTURE.md, Audit Immutability Enforcement; D-17.

**Why there are four roles.**
- A PostgreSQL table owner always holds every privilege on its table. "The application role cannot UPDATE or DELETE audit entries" therefore holds only if no runtime process connects as the owner.
- The API and the worker are separate processes with different jobs. One role for both would let an API bug change delivery state (for example, marking events `delivered` so they are never delivered). It would also let the worker reach anything granted to the API, including — from Phase 4 — approval-state and financial writes that, under D-17, only the API may perform.

So the two runtime login roles share only a group role, and neither inherits from the other:

| Role | Kind | Used by | Phase 0 privileges | Connection variables |
|---|---|---|---|---|
| Owner (the database owner) | login — on Replit and on the local mirror this is the **`postgres` superuser** (RP-04) | `npm run db:migrate`, `drizzle-kit`, the test-database rebuild — **nothing else** | Owns every schema, table, sequence and function. As a superuser it also bypasses every privilege check | `LEDGER_MIGRATION_DATABASE_URL`, `LEDGER_MIGRATION_DATABASE_URL_TEST` |
| `ledger_runtime` | **group, `NOLOGIN`** | — (granted to the two login roles below) | Schema `USAGE` on `audit`, `intelligence`. `audit.audit_entries`: `SELECT` (until Phase 5's migration 0064, which gives it to `ledger_app` alone and leaves `ledger_worker` `SELECT (audit_id)`, for the append's `RETURNING`), column-level `INSERT`. `intelligence.event_outbox`: `SELECT`, column-level `INSERT` of the envelope columns. `intelligence.event_log`: `SELECT` | — |
| `ledger_app` | login, member of `ledger_runtime` | The API process; runtime scripts such as D-15 provisioning | `ledger_runtime` only, in Phase 0. API-only privileges arrive in later phases (§3.1.8a) | `LEDGER_APP_DATABASE_URL`, `LEDGER_APP_DATABASE_URL_TEST` |
| `ledger_worker` | login, member of `ledger_runtime` | The worker process | `ledger_runtime`, plus `intelligence.event_outbox`: `UPDATE` of the delivery-state columns; `intelligence.event_log`: column-level `INSERT` | `LEDGER_WORKER_DATABASE_URL`, `LEDGER_WORKER_DATABASE_URL_TEST` |

The roles relate as follows:
- `ledger_app` and `ledger_worker` are **not** members of each other. A privilege granted to one is never reachable from the other.
- Module privileges both processes need (for example, Phase 2's identity tables, used by the API and by the `TenantProvisioned` subscriber) go to `ledger_runtime`.
- §3.1.8a lists what must never go there.

Considered and not chosen:
- **One shared role.** It leaves the API able to rewrite delivery state and write `event_log` rows for events that were never delivered.
- **The worker as a member of `ledger_app`** (v0.2). Every later API-only grant, financial writes included, would silently reach the worker.

**Owner action before the first migration** (one-off per database server; owner checkpoint, OQ-03). The owner runs the following in `psql` against each database server. Create the roles **in SQL as the owner**, so they have exactly the attributes listed and none of the memberships a hosting console may add by default:

```sql
CREATE ROLE ledger_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE ledger_app     LOGIN   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE ledger_worker  LOGIN   NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
\password ledger_app        -- psql prompts, then sends only a SCRAM verifier; no plain text in history or logs
\password ledger_worker
GRANT ledger_runtime TO ledger_app    WITH INHERIT TRUE;     -- PostgreSQL 16 syntax
GRANT ledger_runtime TO ledger_worker WITH INHERIT TRUE;

-- for the development database and for the test database (name ending _test):
REVOKE CONNECT, TEMPORARY ON DATABASE <database> FROM PUBLIC;
GRANT  CONNECT            ON DATABASE <database> TO ledger_app, ledger_worker;
```

- **Other roles lose PUBLIC's default `CONNECT`.** Revoking `CONNECT` from `PUBLIC` also cuts off any other existing role that relied on it, for example a hosting provider's monitoring role or a developer's personal role. Before running the `REVOKE`, the owner lists the existing roles (`\du`) and grants `CONNECT` explicitly to every other role that must still reach the database.
- **Passwords.** Use the psql `\password` meta-command, or `ALTER ROLE … PASSWORD 'SCRAM-SHA-256$…'` with a verifier computed offline. Never type a plain-text password into a SQL statement.
- **Roles are cluster-wide.** Production must therefore use its own database server or project, or distinct role names. Otherwise the production `ledger_app` would be the same role that can connect to the development and test databases.

**Grant migration** — the custom migration `migrations/0001_platform_grants.sql`, applied after the table migration. It first fails with a clear message if any of the three roles is missing, if either login role is not a member of `ledger_runtime`, or if `ledger_app` and `ledger_worker` are members of each other. It then runs:

```sql
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA audit, intelligence FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA audit, intelligence FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA audit, intelligence FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;   -- R3-17: functions the owner creates later
                                                                    --   (any schema) are not executable by PUBLIC
GRANT USAGE ON SCHEMA audit, intelligence TO ledger_runtime;

-- T-1: append-only; only content columns may be supplied (audit_id, sequence_no, occurred_at come from the database)
GRANT SELECT ON audit.audit_entries TO ledger_runtime;   -- moved to ledger_app by Phase 5's migration 0064
GRANT INSERT (company_id, entry_type, actor_id, actor_role, source_object_type, source_object_id,
              destination_object_type, destination_object_id, job_id, site_id, client_id,
              previous_value, new_value, external_reference, metadata,
              causation_event_id, causation_actor_id)
  ON audit.audit_entries TO ledger_runtime;

-- T-2: either process inserts envelope columns only; only the worker changes delivery state
GRANT SELECT ON intelligence.event_outbox TO ledger_runtime;
GRANT INSERT (event_id, event_type, event_version, source_module, company_id, actor_id,
              source_object_type, source_object_id, job_id, payload,
              causation_event_id, causation_actor_id)
  ON intelligence.event_outbox TO ledger_runtime;
GRANT UPDATE (status, retry_count, next_attempt_at, locked_at, locked_by,
              delivered_subscribers, last_error, delivered_at, dead_lettered_at)
  ON intelligence.event_outbox TO ledger_worker;

-- T-3: read by both; written only by the worker, copying the outbox row (event_log_id, logged_at from the database)
GRANT SELECT ON intelligence.event_log TO ledger_runtime;
GRANT INSERT (event_id, event_type, event_version, source_module, company_id, actor_id,
              source_object_type, source_object_id, job_id, payload,
              causation_event_id, causation_actor_id, occurred_at)
  ON intelligence.event_log TO ledger_worker;
```

**Writers use explicit column lists.** PostgreSQL checks column privileges against the insert's column list, including columns given the value `DEFAULT`, and Drizzle's insert builder lists every column. So `AuditWriter`, `OutboxWriter` and the worker's `event_log` insert use parameterised SQL (`sql` template) naming exactly the granted columns, with `RETURNING` only for `audit_id` and `event_id`. A row that supplies `occurred_at`, `sequence_no` (with or without `OVERRIDING SYSTEM VALUE`), `status`, `delivered_subscribers` or `next_attempt_at` is refused with 42501 (G0-20, G0-22).

**Sequence privilege.** `audit_entries.sequence_no` is an identity column. PostgreSQL draws identity values through an internal next-value expression that does not check privileges on the backing sequence (`serial` needs `USAGE`), so no sequence grant is expected. G0-20 settles it by inserting as `ledger_app`. If that insert is refused, the migration adds `USAGE` on that one sequence to `ledger_runtime` and nothing more.

**`event_log` writes** use `INSERT … ON CONFLICT (event_id) DO NOTHING`. Per the PostgreSQL `INSERT` documentation, extra privileges are needed only for `ON CONFLICT DO UPDATE` (UPDATE on the `SET` columns, SELECT on the columns it reads) and for `RETURNING`; `DO NOTHING` needs only INSERT. `ledger_worker` also has SELECT through `ledger_runtime`.

**Immutability triggers — owner included (R2-09).** Grants stop the runtime roles. The owner, though, could still change history with ordinary DML. A third migration, `migrations/0002_platform_immutability.sql` (custom), therefore adds:

```sql
CREATE FUNCTION audit.refuse_change() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'append-only table %.%: % refused', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE EXECUTE ON FUNCTION audit.refuse_change() FROM PUBLIC;

CREATE TRIGGER audit_entries_no_update_delete BEFORE UPDATE OR DELETE ON audit.audit_entries
  FOR EACH ROW EXECUTE FUNCTION audit.refuse_change();
CREATE TRIGGER audit_entries_no_truncate BEFORE TRUNCATE ON audit.audit_entries
  FOR EACH STATEMENT EXECUTE FUNCTION audit.refuse_change();
CREATE TRIGGER event_log_no_update_delete BEFORE UPDATE OR DELETE ON intelligence.event_log
  FOR EACH ROW EXECUTE FUNCTION audit.refuse_change();
CREATE TRIGGER event_log_no_truncate BEFORE TRUNCATE ON intelligence.event_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit.refuse_change();
```

What the triggers do and do not cover:
- **Owner DML is refused.** `UPDATE`, `DELETE` and `TRUNCATE` by the owner on T-1 or T-3 now fail.
- **Runtime roles are refused earlier.** They fail on the privilege check (42501) before any trigger fires. The trigger does not need `EXECUTE` from the caller: PostgreSQL does not check `EXECUTE` when a trigger fires.
- **The owner can still change history deliberately**, by dropping or disabling a trigger. That is a DDL change made with the migration credentials. On both hosts the owner is the `postgres` superuser (RP-04), which has two more ways to do it:
  - it bypasses every grant;
  - it can run `SET session_replication_role = replica`, which stops ordinary triggers firing for its session.
  - **Known gap (v0.7, OQ-20):** a session running as the owner with `session_replication_role = replica` runs `UPDATE`, `DELETE` and `TRUNCATE` on the append-only tables **without the triggers firing**. Nothing in v0.7 closes this. The defence is the migration lint (§3.6), which refuses any migration containing `session_replication_role`, and the rule that runtime code never holds the owner's credentials. `ALTER TABLE … ENABLE ALWAYS TRIGGER`, which makes a trigger fire in every replication role, is a later option; it is not applied now.

  Superusers are not exempt from the triggers otherwise. With the default `session_replication_role = origin`, a superuser's `UPDATE`, `DELETE` or `TRUNCATE` is still refused (G0-45). `session_replication_role` cannot be set by the runtime roles; only a superuser, or a role granted `SET` on it, can (G0-20).

  The rule below and §3.6 keep the owner credentials out of every runtime path. On Replit they are present in every process's environment (§2.5), so the protection is that runtime code never reads or uses them (RP-02) and the self-check refuses any superuser connection. This specification does not claim more.
- **Dropping is unaffected.** `DROP TABLE` and `DROP SCHEMA … CASCADE` fire no row or `TRUNCATE` triggers, so the test-database rebuild (§4.6) still works.

**Rule: runtime code never uses the owner credentials.** The API, the worker and every runtime script connect as a runtime role:
- D-15 provisioning and any future requeue tool use `LEDGER_APP_DATABASE_URL` (`ledger_app`) or `LEDGER_WORKER_DATABASE_URL`, as their specification states.
- `LEDGER_MIGRATION_DATABASE_URL` is read only by `db:migrate`, `drizzle-kit` and the test harness.
- **Runtime code never reads an owner URL (RP-02).** `server/platform/config/` is the only code under `server/` that reads `process.env` (import rule 13). The API and worker loaders read only the variables listed for them in §4.6, and none of these: `LEDGER_MIGRATION_DATABASE_URL[_TEST]`, Replit's `DATABASE_URL`, or any `PG*` variable. On Replit those values are present in every process's environment, and nothing can remove them. The guarantee is that runtime code never *uses* them: it is checked once when variables are read (rule 13) and again when connecting (the self-check below refuses a superuser or a schema owner). This replaces v0.5's rule that production refused to start while an owner URL was present, which could never pass on Replit (§2.5).

**Runtime role self-check (R2-10), and how it is run (R3-03).** node-postgres does **not** await `pool.on('connect')` handlers, so a check attached there could run after the caller's first query. The check is therefore run by the platform's own acquire wrapper:
- `db/client.ts` exposes only `withClient(fn)`. It calls `pool.connect()`, and if the client is not yet in a platform-private `WeakSet` of verified clients, it runs the check below **as that client's first statement**, before `fn` runs. Only then does it add the client to the set.
- Every platform database access goes through `withClient`: `runInTransaction`, the health check, the worker's claim, finish, failure and recovery statements, and the test rebuild. Platform code never calls `pool.query` or `pool.connect` directly, and modules have no pool at all (rule 10).
- A client that fails the check is released with an error (`client.release(err)`), which destroys it rather than returning it to the pool. `withClient` then throws `RuntimeRoleError`, and no statement of the caller's has run.
- The `WeakSet` drops a client when the pool discards it, so a replacement connection is checked again.

**Cost (RC3-02).** The check is **one SQL statement — one round trip — per new pooled connection**, run by `withClient` on first use and never again for that client. It is never run per query, per transaction or per request. It reads `pg_roles`, `pg_namespace`, `pg_class`, `pg_proc`, `pg_type` and the privilege functions. On the local mirror it takes 1–3 ms to execute and about 5 ms as a new connection's first statement; it grows only slightly as tables are added. On a remote host the round trip dominates. A pool reuses its connections, so a long-running process pays it at most `max` times (default 10) per pool, plus once for each connection the pool later replaces.

The statement:

```sql
SELECT current_user,
       current_database(),
       r.rolsuper, r.rolbypassrls,
       (SELECT o.kind
          FROM (SELECT 'schema' AS kind, nspowner AS owner, oid AS namespace FROM pg_namespace
                 UNION ALL SELECT 'relation', relowner, relnamespace FROM pg_class
                 UNION ALL SELECT 'function', proowner, pronamespace FROM pg_proc
                 UNION ALL SELECT 'type', typowner, typnamespace FROM pg_type
                            WHERE typtype <> 'c' AND NOT (typtype = 'b' AND typcategory = 'A')) o
          JOIN pg_namespace n ON n.oid = o.namespace
         WHERE o.owner IN (SELECT b.oid FROM pg_roles b WHERE pg_has_role(r.oid, b.oid, 'MEMBER'))
           AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\_%'
         LIMIT 1)                                                                AS owned_kind,
       ARRAY(SELECT b.rolname FROM pg_roles b
              WHERE b.oid <> r.oid AND pg_has_role(r.oid, b.oid, 'MEMBER')
              ORDER BY 1)                                                       AS member_of,   -- recursive
       has_column_privilege('audit.audit_entries', 'occurred_at', 'INSERT')    AS can_backdate_audit,
       has_table_privilege('audit.audit_entries', 'UPDATE')
         OR has_table_privilege('audit.audit_entries', 'DELETE')                AS can_change_audit,
       has_column_privilege('intelligence.event_outbox', 'payload', 'UPDATE')  AS can_rewrite_envelope,
       has_any_column_privilege('intelligence.event_outbox', 'UPDATE')         AS can_update_outbox
  FROM pg_roles r WHERE r.rolname = current_user;
```

The connection is accepted only if all of these hold:
- `current_user` is the role this pool expects: `ledger_app` for the API pool, `ledger_worker` for the worker pool;
- `rolsuper` and `rolbypassrls` are both false;
- **`member_of` is exactly `{ledger_runtime}` (R3-12).** `pg_has_role(…, 'MEMBER')` follows memberships recursively. A role that is also a member of the owner, of `pg_write_all_data`, of a provider's admin group or of any other role is refused, even if its own attributes look harmless;
- `owned_kind` is null: neither the role nor any role it is a member of, `ledger_runtime` included, owns a schema, relation, function, type or domain outside the system schemas (`pg_*` and `information_schema`, as in §4.6). Owning `public` is refused. An owner can drop the triggers that protect an object, replace a function, drop a type together with the columns that use it, or grant itself any right. Array types follow their element type, and composite types (table row types included) are counted as relations. The refusal's condition reads `owns platform schema`. A role that owns the database, or whose group does, is an implicit member of `pg_database_owner` and is refused by the membership rule.
- **effective privileges match the design (R3-12):** `can_backdate_audit`, `can_change_audit` and `can_rewrite_envelope` are false, and for the API pool `can_update_outbox` is false too. This catches privilege granted by any route — directly, through `PUBLIC`, or through membership;
- `current_database()` is the database named in the pool's URL (RP-03); under Vitest it also ends in `_test` (§4.6).

The check reads the platform tables, so it needs the migrations applied. Against a database that has not been migrated, every connection is refused with "platform tables missing" (and `/health` reports 503) instead of failing later on a first write.

Otherwise the connection is destroyed and an `ERROR` is logged. The log line names the failed condition and the role name — never the URL. For the membership condition it also names the **unexpected roles** (every role the connecting role is a member of other than `ledger_runtime`, sorted), by name only (`RuntimeRoleError.unexpectedRoles`, `server/platform/db/client.ts`; phase-0-fix-1). For an ownership refusal it also gives `ownedKind` (`schema`, `relation`, `function` or `type`; `RuntimeRoleError.ownedKind`): the kind of one object found, never its name. **In production the process exits 1 with a `FATAL` line on any refusal, including "platform tables missing"** (`exitOnRefusal`, set by the API and worker start-up when `NODE_ENV` is `production`). **Runbook:** run `npm run db:migrate` before starting a production build, or the first connection is refused and the process exits. In development the request or health check fails (503 or 500).

The check is provider-neutral: it uses only the PostgreSQL catalogue. It runs per connection, so it costs one query per pooled connection, not one per request.

**What no runtime role may have** on any Phase 0 table:
- `UPDATE`, except `ledger_worker` on the listed outbox columns;
- `INSERT` of any column not listed above;
- `DELETE`, `TRUNCATE`, `REFERENCES` or `TRIGGER`;
- ownership, or `CREATE` on `audit`, `intelligence` or `public`;
- `TEMPORARY` on the database;
- `USAGE` on schema `drizzle`;
- superuser or `BYPASSRLS`;
- membership of any role except `ledger_runtime`.

All of this is gate-tested (§9).

**Later phases** follow the same pattern. Each module migration grants exactly what its tables need, to the narrowest role that needs it: `ledger_runtime` for both processes, `ledger_app` for API-only, `ledger_worker` for worker-only. Rule §3.1.8a always applies. For example, financial record tables get `INSERT (content columns)` and `UPDATE (status)` for `ledger_app` only (DOMAIN_MODEL_SUMMARY.md, Invariant 2).

### 3.6 Migration files and configuration

| File | Content |
|---|---|
| `migrations/0000_platform_tables.sql` | Generated by `drizzle-kit generate --name=platform_tables`: `CREATE SCHEMA audit`, `CREATE SCHEMA intelligence`, T-1, T-2, T-3 with constraints and indexes |
| `migrations/0001_platform_grants.sql` | Custom migration (`drizzle-kit generate --custom --name=platform_grants`): role check and grants (§3.5) |
| `migrations/0002_platform_immutability.sql` | Custom migration (`--custom --name=platform_immutability`): `audit.refuse_change()` and the `UPDATE`/`DELETE`/`TRUNCATE` triggers on T-1 and T-3 (§3.5) |
| `migrations/meta/` | Drizzle journal and snapshots, generated, committed |
| `drizzle.config.ts` | `dialect: 'postgresql'`; `schema`: `./server/platform/db/schema/*.ts` and `./server/modules/*/infrastructure/schema.ts`; `out: './migrations'`; `schemaFilter: ['audit', 'intelligence']` (each later phase adds its schema); `dbCredentials` as an explicit object (`host`, `port`, `user`, `password`, `database`, `ssl`), parsed from `LEDGER_MIGRATION_DATABASE_URL` by the same function as the runtime URLs (§4.6, RP-03). It fails, naming the variable, if that variable is missing or incomplete. There is **no** fallback to Replit's `DATABASE_URL` (RP-01). `drizzle.config.ts` sits outside `server/`, so rule 13 does not apply to it; it reads only this one variable |

`shared/schema.ts` (the Replit starter's `public.users` table) is deleted so it can never produce a migration (§10.2).

**Migration lint (RB2-05).** Migrations run as the superuser owner, so they could undo §3.5's guarantees. The boundary scanner (G0-40) therefore also reads every `migrations/*.sql` and refuses any file containing one of these (case-insensitive):
- `session_replication_role`;
- `DISABLE TRIGGER`, or `DROP TRIGGER`, on `audit.audit_entries` or `intelligence.event_log`;
- `ALTER ROLE ledger_` or `ALTER USER ledger_` (any of the three runtime roles; `ALTER USER` is a synonym and is refused the same way, v0.7);
- `GRANT pg_` (a predefined role), or the words `SUPERUSER` or `BYPASSRLS` — matched as whole words, so `NOSUPERUSER` and `NOBYPASSRLS` pass;
- DML on the two append-only tables: `INSERT INTO`, `UPDATE`, `DELETE FROM` or `TRUNCATE`, followed by `audit.audit_entries` or `intelligence.event_log`.

`CREATE TRIGGER` (migration 0002) and the grant statements of §3.5 pass. Changing any of these rules needs a specification change.

**Owner tools (RB2-08).** The `package.json` scripts use only `drizzle-kit generate`, which needs no database, and the platform's own `db:migrate`. `drizzle-kit push` and `drizzle-kit studio` are never used with the owner credentials: `studio` would serve a local web UI holding a superuser connection. Owner-run tools (`db:migrate`, `psql`) run from the Replit Shell or the laptop terminal, never from a workflow whose logs persist.

---

## 4. DOMAIN MODEL (PLATFORM MODEL)

Phase 0 has no aggregates, value objects or state machines from a frozen domain. It defines the platform types every module uses and one platform state machine (the outbox record). All types below are exported from `server/platform/index.ts`; nothing else under `server/platform/` may be imported by a module (§4.8).

### 4.1 Tenant context and actor

Source: BACKEND_LAYERING_ARCHITECTURE.md, Tenant Isolation; BACKEND_MULTITENANCY_ARCHITECTURE.md, Layers 1–3; BACKEND_AUTH_ARCHITECTURE.md, Roles and Identity Model; canonical context, Event Bus Doctrine.

```ts
type CompanyId = string & { readonly __brand: 'CompanyId' };   // a UUID
type PlatformRole = 'ceo' | 'pm' | 'worker';

type Actor =
  | { kind: 'user';        userId: string; role: PlatformRole }            // platform token
  | { kind: 'portal_user'; portalAccountId: string; clientId: string;
      role: 'client' }                                                     // portal token
  | { kind: 'system';      component: string };                            // worker, subscriber, script

interface Causation {
  readonly eventId: string;              // the event whose subscriber is running — all module code can see
}

interface TenantContext   { readonly companyId: CompanyId }
interface ExecutionContext extends TenantContext {
  readonly actor: Actor;
  readonly causation: Causation | null;  // set only for subscriber work (below)
  readonly requestId?: string;           // API requests
  readonly runId?: string;               // worker runs (§4.7)
}
```

**What makes a context genuine (R2-01).**
- *Membership.* Every context a platform factory builds is added to a platform-private `WeakSet`. A context is genuine only if **that exact object** is a member. A copy made with spread, `Object.assign`, `structuredClone` or an object literal is not a member, even if every field matches.
- *Frozen.* A genuine context is deep-frozen — the context, its `actor` and its `causation` — so it cannot be edited in place.
- *Where it is checked.* `runInTransaction`, `tenantScope`, `tenantWhere`, `tenantValues` and every port wrapper check membership first. They throw `ForgedContextError` before any SQL runs.
- *Cost.* A `WeakSet` lookup, with no cryptography.

**Contexts expire (R2-01).**
- *Request contexts* are marked dead when the response emits `finish` or `close`.
- *Subscriber contexts* are marked dead when their Unit of Work closes.
- *Effect.* `runInTransaction` refuses a dead context with `ContextExpiredError`. Work kept alive after its request — a timer, or an un-awaited promise — can therefore never open a transaction in that request's name.

**Causation's hidden half (R2-02).**
- *Visible to modules:* `causation.eventId` only.
- *Platform-private:* the nearest human actor in the chain, `row.actor_id ?? row.causation_actor_id`. It is kept in a platform `WeakMap` keyed by the context, and only `AuditWriter` and `OutboxWriter` read it, to fill `causation_actor_id` (§3.2–§3.4).
- *Effect:* module code cannot read that actor, so cannot mistake it for an authority.

**Factories.** Modules receive contexts; only the platform and scripts make them.

| Factory | Where it is available | Produces | `causation` |
|---|---|---|---|
| Platform-token middleware | internal (runs on every authenticated `/api/v1` request) | `actor.kind = 'user'`, `companyId` from the token | `null` |
| Portal-token middleware | internal (runs on every authenticated `/portal/v1` request) | `actor.kind = 'portal_user'` | `null` |
| `createSystemContext(companyId, component)` | **only** `server/platform/system/index.ts` — importable from `server/scripts/**`, platform code, the two entry points and test files; never from `server/modules/**` (import rule 11, R2-03) | `actor.kind = 'system'` | `null` |
| Worker subscriber context | internal to `server/platform/events/` | `actor.kind = 'system'`, `component` = subscriber name, `companyId` from the outbox row | `{ eventId: row.event_id }`, plus the private human actor |

Causation is therefore recorded automatically, and module code cannot set, clear, forge or read its actor half:
- `AuditEntryInput` and `DomainEventInput` have no causation fields.
- The only context that carries causation is the one the worker builds from a claimed row.

Following `causation_event_id` through `event_log` and the audit table leads from any subscriber-written record back to the human action that started the chain (BACKEND_OBSERVABILITY_ARCHITECTURE.md, How Platform-Wide Traceability Is Preserved).

Rules:

- **Company IDs.** A `CompanyId` is created only by `toCompanyId(value)`, which throws `MissingTenantContextError` unless the value is a UUID.
  - `toCompanyId` is exported only from `server/platform/system/index.ts` (R2-03).
  - The tenant middleware creates a `CompanyId` from a verified token claim; the worker creates one from an outbox row.
  - Module code never creates one: it only receives `ctx.companyId`.
  - There is no default company and no way to construct an empty one.
- **Every use case takes an `ExecutionContext`** (or at least a `TenantContext`) as a required parameter.
  - Omitting it is a TypeScript error.
  - From untyped code, passing `undefined`, a non-UUID or a copied context fails at run time with `MissingTenantContextError` or `ForgedContextError` (BACKEND_LAYERING_ARCHITECTURE.md: "Missing `company_id` in any query is a runtime error, not a silent bypass").
- **Actor to audit columns.**

  | Actor kind | `actor_id` | `actor_role` |
  |---|---|---|
  | `user` | `userId` | `role` |
  | `portal_user` | `portalAccountId` | `client` |
  | `system` | `NULL` | `system` |
- **Subscribers are always `system`.** Event subscribers always run with a `system` actor whose `component` is the subscriber name.
- **`isHumanActor` is never authority on its own.** It returns true for `user` and `portal_user`.
  - An approval path must also call its module's `assertApproverAuthority` (role plus job scope; from Phase 2, re-loaded from the database rather than trusted from the token — §4.10).
  - Portal users are human but **never approvers** (CLAUDE.md RBAC rules: "Clients never receive operational management permissions").
  - Platform ports marked `humanOnly` accept only a `user` actor with no causation (PS-16).
- **No domain field is filled from causation (R2-02).** `approved_by`, `rejected_by`, `reviewed_by`, `requested_by`, `created_by` and every other `*_by` field are filled only from `ctx.actor` of a `user` (or, where the domain says so, `portal_user`) context. Causation records who started a chain; it never stands in for the acting user.
- **Platform types stop at the Application Layer.** Domain code uses plain `string` for company, user and object IDs. The Application Layer receives branded types from the platform (`CompanyId`, `ExecutionContext`) and passes their values into domain objects as strings; a `CompanyId` is assignable to `string`, so no conversion is needed.
  - A shared types-only kernel that domain code could import was considered and not chosen. BACKEND_LAYERING_ARCHITECTURE.md, Layer 1 says "Domain Layer → nothing (it is the foundation)". A kernel shared across modules would also couple every module's domain to one file (Module Boundary Rule 5: "The Domain Layer of a module is private to that module").
  - The cost is small: the brand guards use-case entry points and repository scoping, and both belong to the Application and Infrastructure Layers.
  - Value objects a domain needs (for example a module's own `Money`) are defined in that module's `domain/`.

### 4.2 Tenant-scoped data access

Source: BACKEND_MULTITENANCY_ARCHITECTURE.md, Layers 3–4 and the Enforcement Checklist.

**Reads.**
- `tenantScope(table, ctx)` returns the Drizzle condition `eq(table.companyId, ctx.companyId)`.
- `tenantWhere(table, ctx, ...conditions)` returns `and(tenantScope(table, ctx), ...conditions)`.

**Writes (R2-08).** `tenantValues(table, ctx, row)` returns `row` with `companyId` set from `ctx`. If `row` already carries a different `companyId`, it throws `TenantMismatchError` before any SQL runs.
- **Rule for every later phase:** every insert into a tenant table builds its values with `tenantValues`.
- Every update and delete builds its `WHERE` with `tenantWhere`.

**What all three helpers check.**
- They accept only tables that have a `companyId` column; any other table is a type error.
- They check the context is genuine and live (§4.1).
- They call `toCompanyId` internally, so a missing tenant also fails at run time.

**The tenant is also known to the database.** At the start of every transaction, `runInTransaction` runs `SELECT set_config('app.company_id', $1, true)`. The setting is transaction-local and cleared at commit or rollback. Phase 9's Row Level Security policies read it (`current_setting('app.company_id')`). Phase 0 defines no policies.

**Limits.** The platform cannot make Drizzle reject a hand-written query that bypasses these helpers. That remains:
- a review item;
- a boundary-scanner rule — module files may not name platform tables or open connections (rule 10);
- a cross-tenant gate test in every phase that owns tenant data;
- and, from Phase 9, RLS.

### 4.3 JWT claims

Source: BACKEND_AUTH_ARCHITECTURE.md, Access Token Claims, Portal Token Claims, Session Security; D-14; BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Required environment variables.

| | Platform access token | Portal access token |
|---|---|---|
| Algorithm | ES256 (P-256), `jose` | HS256, `jose` (OQ-02) |
| Signing key | `JWT_PRIVATE_KEY` (PKCS#8 PEM) | `PORTAL_JWT_SECRET`: base64 or base64url of at least 32 random bytes, measured **after decoding**; passed to `jose` as `createSecretKey(decoded)` |
| Verification key | `JWT_PUBLIC_KEY` (SPKI PEM) | `PORTAL_JWT_SECRET` |
| Lifetime | 15 minutes | 15 minutes |
| `iss` | `the-ledger` | `the-ledger` |
| `aud` | `ledger-platform` | `ledger-portal` |
| `sub` | user ID (UUID) | portal account ID (UUID) |
| `company_id` | UUID | UUID |
| `client_id` | — | UUID |
| `role` | `ceo` \| `pm` \| `worker` | `client` |
| `email` | string | — |
| `iat`, `exp` | set by `jose` | set by `jose` |

The platform token also gains a session id claim, `sid`. *(v0.8, Phase 2: §4.11.1.)* So does the portal token, which is refused without it. *(D-59, Phase 6a.)*

The algorithms follow the two sources as written: D-14 gives ES256 keys to the platform token and "a separate key" to the portal token, and the environment variable list names that key `PORTAL_JWT_SECRET`, a shared secret. The owner approved HS256 with `PORTAL_JWT_SECRET` for the portal token (OQ-02).

`iss` and `aud` are not in the documented claim sets. They are added so the two token types can never be accepted in each other's place even if a key were reused (§10.3).

Verification rules (all enforced by `verifyPlatformToken` / `verifyPortalToken`):

1. **Algorithm pinned.** The platform verifier accepts only `ES256` and the portal verifier only `HS256`. `alg: none` and every other algorithm are refused.
2. **`jwtVerify` options.** `jwtVerify` is called with `issuer`, `audience`, `algorithms` and `requiredClaims: ['iss', 'aud', 'sub', 'iat', 'exp']` and `clockTolerance: 0`, without `maxTokenAge` (with it `jose` refuses any future `iat` itself). A token without `exp` is refused. The platform refuses an `iat` more than 5 seconds ahead of the server's clock (R2-14, D-55). The expiry has no tolerance, and with the lifetime rule below no token is accepted more than 900 s after its `iat`.
3. **Zod schema.** The payload is then parsed with the Zod schema for that token type.
   - `iat` and `exp` must be integers, with `0 < exp − iat ≤ 900`. A token minted by anything with a longer lifetime is therefore refused even before it expires.
   - A missing or malformed claim is refused — for example no `company_id`, or `role: 'client'` in a platform token.
4. **Typed result.** Verification returns a typed claims object; nothing downstream reads the raw payload.

Signing (`signPlatformToken(claims)`, `signPortalToken(claims)`) is built and unit-tested in Phase 0 and first called by Phase 2 (login) and Phase 6a (portal login). Tokens are never logged (§4.7).

### 4.4 Unit of Work

Source: BACKEND_LAYERING_ARCHITECTURE.md, Application Layer ("Transaction management (using Unit of Work pattern)"); BACKEND_DATA_ARCHITECTURE.md, Transaction Boundaries; BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Audit Write Path.

```ts
interface UnitOfWork {
  readonly context: ExecutionContext;
  readonly tx: DbTransaction;        // passed to repositories; never used by the Application Layer for SQL
  readonly audit: AuditWriter;       // the only way to write audit entries
  readonly events: OutboxWriter;     // the only way to write outbox events
}

interface AuditWriter  { append(entry: AuditEntryInput): Promise<string /* audit_id */> }
interface OutboxWriter { record(event: DomainEventInput): Promise<string /* event_id */> }

runInTransaction<T>(ctx: ExecutionContext, work: (uow: UnitOfWork) => Promise<T>): Promise<T>
```

Lifecycle and guarantees:

| State | Entered when | Allowed |
|---|---|---|
| `active` | `runInTransaction` opens a database transaction (`READ COMMITTED`) and sets `app.company_id` (§4.2) | Repository calls with `uow.tx`, `uow.audit.append`, `uow.events.record`, port calls (PS-16) |
| `poisoned` | Any `append`, `record` or `humanOnly` port call fails — validation, catalogue, actor or database error | Nothing that changes the outcome. When `work` returns, the transaction is rolled back and `runInTransaction` rejects with `AuditWriteFailedError`, `OutboxWriteFailedError`, `HumanActorRequiredError` or, for a refused statement or a failed integrity check, `UnitOfWorkIntegrityError` — **even if `work` caught the error and returned normally**. A unit whose database transaction was aborted by an earlier failed statement that the work caught rejects with `UnitOfWorkAbortedError` (see the pre-COMMIT check, below) |
| `committed` | `work` resolved and the unit was not poisoned | — |
| `rolled_back` | `work` threw, or the unit was poisoned | — |
| closed (`committed` or `rolled_back`) | — | Any later `append`, `record` or `tx` use throws `UnitOfWorkClosedError` and writes nothing. **The `closed` flag is set the moment `work` settles** (returns or throws), **before** the platform sends `COMMIT` or `ROLLBACK`, so a late or un-awaited write cannot reach a connection that is about to commit or roll back (`server/platform/db/unit-of-work.ts`) |

Further rules:

- **Checks before the transaction opens.** `runInTransaction` checks that `ctx` is a genuine, live context (§4.1) and validates `ctx.companyId`.
- **How the unit reaches the database (v0.7).** Everything below is in `server/platform/db/unit-of-work.ts` and `server/platform/db/statement-guard.ts`.
  - **One opening statement.** A single simple-protocol round trip runs `BEGIN ISOLATION LEVEL READ COMMITTED; SELECT set_config('app.company_id', '<uuid>', true), transaction_timestamp()::text AS started`. The company ID is inlined after the strict UUID check, so it cannot carry SQL; `started` is the transaction identity kept for the integrity check. The statement is built in `server/platform/db/unit-of-work.ts`. From Phase 1 the platform appends `lock_timeout` and `statement_timeout` settings after `started` for units that have them; every API unit has a lock timeout (Phase 1 §5.7). Any other transaction-local setting is added to this same statement with `set_config(…, true)`, in that file; the denylist below forbids `SET` and `set_config` in module code, so this is the only route, and it costs no new round trip.
  - **`uow.tx` is an allowlisted facade**, not Drizzle's database object. It exposes only `select`, `selectDistinct`, `selectDistinctOn`, `insert`, `update`, `delete`, `execute`, `with`, `$with`, `$count` and `refreshMaterializedView`; `transaction()` throws `NestedUnitOfWorkError`; there is no `$client`, `session`, `_` or `query`. The connection behind it is a **one-method client**: only `query` exists, it throws `UnitOfWorkClosedError` after the unit closes, and `release`, `end`, `password`, `connectionParameters` and `connection` are not reachable by any route **through the typed API; no claim is made against code that bypasses the type system**. A query object that brings its own `submit`, a config whose text is not a string, and any other argument shape are refused. The platform's own `BEGIN`, `COMMIT` and `ROLLBACK` use the raw client.
  - **The transaction-control denylist.** Every statement a module sends is checked once, in the client every route passes through. A refusal poisons the unit and throws `UnitOfWorkIntegrityError`. Refused: more than one statement in a call (a `;` followed by anything but whitespace or a comment); a statement whose first word is `BEGIN`, `START`, `COMMIT`, `END`, `ROLLBACK`, `ABORT`, `SAVEPOINT`, `RELEASE`, `PREPARE`, `EXECUTE`, `DEALLOCATE`, `SET`, `RESET`, `DISCARD`, `DO`, `CALL` or `LOAD`; and any direct call of `set_config(`, including the forms `pg_catalog.set_config(` and `"set_config"(`. **It does not cover a call to a database function that itself runs `set_config` or `SET`** (`SELECT my_fn()`): see the every-phase obligation in §4.10. The text is read by one left-to-right tokenising pass written like PostgreSQL's (nested block comments, `E'…'` escape strings, dollar quotes, quoted identifiers), so a quote inside a comment or a comment marker inside a string is seen for what it is. **Text that ends inside a string, quoted identifier, dollar quote or block comment is refused**, so a misread token can never hide a second statement (fail closed). It is **defence in depth**, together with the static boundary scanner (rule 10, §4.8), which refuses the same keywords in module code; neither layer is a proof. Statements sent through the extended protocol (every parameterised query) are one statement per `Parse` as the server enforces it, so the multi-statement check matters for the simple protocol and for text sent without parameters.
  - **The pre-COMMIT integrity check.** One statement, run on the raw client just before `COMMIT`, returns `transaction_timestamp()`, `current_user` and `current_setting('app.company_id', true)`. The unit commits only if all three are what the opening statement set: the same transaction, the pool's role, this company. **What it proves is that these three are unchanged at the moment of `COMMIT`, not that they were unchanged throughout the unit**: a database function called by a module that changes a setting and restores it before the unit ends is seen by neither the denylist nor this check. The check is a net under the first layers, not a replacement for them. A `COMMIT`, `ROLLBACK`, `BEGIN`, `SET ROLE` or `set_config` issued through the unit by any route changes at least one. On a mismatch the platform logs the condition at `ERROR`, destroys the connection and throws `UnitOfWorkIntegrityError`. If an earlier statement failed and the work caught the error, the check hits `25P02` and the unit throws `UnitOfWorkAbortedError`; a `COMMIT` that comes back as `ROLLBACK` does the same.
  - **Cost: three platform round trips per unit** — the opening statement, the integrity check and the `COMMIT` — whatever the work does.
  - **A checked-out client's error watch (platform round 1, M1).** pg-pool removes its idle `error` listener when it hands a client out, and `withClient` is the only holder of a checked-out client, so a connection loss or a backend `FATAL` during a unit would otherwise be an uncaught exception that kills the process. `withClient` therefore listens for the length of the checkout, logs a `WARN` (the role and the serializer's safe form of the error), remembers the failure, and **destroys the client on release** instead of returning it to the pool; the query in flight rejects by itself (`server/platform/db/client.ts`).
  - **The process-wide runner.** `runInTransactionAs` (scripts) uses a runner installed **once** per process (`installDefaultRunner`, `server/platform/db/default-runner.ts`), built from the registry's catalogues. A second install throws; "no runner" cannot be installed; the state is private to the module; the only reset (`resetDefaultRunner`) throws unless the process runs under Vitest and is re-exported only by `server/platform/testing/`. None of it is on `server/platform/index.ts`.
- **No nesting, no savepoints (R2-06).**
  - Calling `runInTransaction` while a unit is active in the same async context throws `NestedUnitOfWorkError`.
  - `uow.tx` is a wrapper whose `.transaction()` method (Drizzle's savepoint API) also throws `NestedUnitOfWorkError`. A module therefore cannot roll back part of a unit and keep the rest, which would let it undo a failed audit write and commit without it.
  - Raw `SAVEPOINT`, `ROLLBACK`, `COMMIT`, `BEGIN`, `SET ROLE` and `set_config` statements in module code are forbidden by import rule 10.
  - A use case that calls another module's public function or port in the same transaction (D-06's closure, D-17's approval effects) passes its `uow` instead.
- **What poisoning catches.** It catches a *failed* audit or outbox write. It cannot catch a *missing* one: a use case that never calls `append` commits normally. A missing audit entry therefore stays a per-phase gate test — every financially relevant action asserts its entry exists in the same transaction — and a doctrine-review item. The audit catalogue below makes required entries discoverable, but does not force them.
- **`AuditEntryInput`.** The caller supplies:
  - `entryType`, `sourceObjectType`, `sourceObjectId`;
  - optionally `destinationObjectType` with `destinationObjectId` (both or neither), `jobId`, `siteId`, `clientId`, `previousValue`, `newValue`, `externalReference` and `metadata`.

  It has no `companyId`, `actorId`, `actorRole`, `occurredAt` or causation field: `AuditWriter` takes the company, actor and causation from `uow.context`, and the time from the database. An entry can never be written for another tenant, another actor or a made-up cause. The input is validated with a **strict** Zod schema — unknown keys are refused — before the insert. `previousValue`, `newValue` and `metadata` are each limited to 64 KB once serialised.
- **`DomainEventInput`.** The caller supplies `eventType`, `sourceObjectType`, `sourceObjectId`, `payload` (a JSON object, at most 64 KB) and optionally `jobId`. It uses the same strict schema rules.
  - `OutboxWriter` adds `eventId`, `eventVersion` `'1.0'`, `companyId`, `actorId` and causation from the context, and `occurredAt` from the database.
  - It also sets `sourceModule` from the unit's **module** (below). A caller can no longer supply it: R3-10 removed the field, so the strict schema refuses it.
- **Every unit belongs to one module (R3-10).** A unit records which module is acting.
  - `ModuleDeps.runInTransaction` is bound to the receiving module's registration `name`, so every unit a module opens carries that name.
  - A module's public function that writes, and is called with another module's `uow`, first calls `deps.adopt(uow)`. This returns a *view* of the same unit — same transaction, context and poison state — bound to the callee's module. Without it, the callee's writes are refused.
  - The port wrapper adopts automatically, for the implementing module (PS-16).
  - The worker opens each subscriber's unit bound to the subscriber's module.
  - Scripts use `runInTransactionAs(module, ctx, work)` from `server/platform/system/index.ts`.

**Audit and event catalogues (R2-16; closes OQ-05).** Each module declares the audit entry types and event types it produces in its `ModuleRegistration` (§4.8):

```ts
auditEntryTypes?: readonly { type: string; jobRequired: boolean }[];   // e.g. { type: 'timesheet_approved', jobRequired: true }
producesEvents?:  readonly { type: string; jobRequired: boolean }[];   // e.g. { type: 'TimesheetApproved',  jobRequired: true }
```

| Check | When | Error |
|---|---|---|
| Each audit entry type and each event type is registered once across all modules, and the module that registers it is its **owner** | Start-up | Start-up error naming the type |
| `append()` refuses an unregistered `entryType`; a type **owned by another module** than the unit's (R3-10); and a missing `jobId` when the type is `jobRequired` | Each call | `AuditEntryTypeError` (poisons the unit) |
| `record()` refuses an unregistered `eventType`; a type owned by another module than the unit's; and a missing `jobId` when the type is `jobRequired` | Each call | `EventTypeError` (poisons the unit) |
| A subscriber's `eventTypes` must all be registered event types, so a misspelt subscription fails | Start-up | Start-up error naming the subscriber and type |

The rules behind the catalogues:
- Each later specification lists its catalogue entries and their `jobRequired` flags from the frozen domains. For example, every financially relevant entry type is `jobRequired` (Job Attribution Doctrine; Invariant 6).
- The `job_id` columns stay nullable, because non-financial entries and events may have no job.
- Test registrations add `gate_test_probe` (audit) and `GateProbeRecorded` (event).
- **Only the owning module writes a type (R3-10).** Another module's system actor therefore cannot write a misleading `timesheet_approved` entry.
  - Some domains share types: for example, `inventory_mutation_created` appears in both the Report and Stock domains. Each later specification names the single owner of each such type.
  - A non-owning module that needs the fact recorded calls the owner's public function, which adopts the unit, or records its own type.

### 4.5 Events: envelope, subscribers and the outbox record lifecycle

Source: BACKEND_EVENT_ARCHITECTURE.md, Event Payload Standard, Event Lifecycle, Subscriber Registry; BACKEND_SERVICE_ARCHITECTURE.md, Event Bus Guarantee; BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Outbox Delivery Worker, Worker Resilience.

**Envelope** — what a subscriber receives. It follows the documented standard, plus the optional `jobId` (§10.3):

```ts
interface EventEnvelope {
  eventId: string; eventType: string; eventVersion: string; occurredAt: string; // ISO 8601 UTC
  companyId: CompanyId; actorId: string | null;
  sourceObjectId: string; sourceObjectType: string;
  jobId: string | null;
  payload: Record<string, unknown>;
}
```

**Subscribers.**

```ts
interface Subscriber {
  name: string;                      // unique, '<module>.<purpose>', e.g. 'identity.createInitialCeo'
  eventTypes: readonly string[];
  handle(event: EventEnvelope, uow: UnitOfWork): Promise<void>;
}
```

- **Registry.** The worker builds it once at start-up by calling every module's `subscribers(deps)` factory (§4.8). The API process never calls these factories. A duplicate subscriber name, a subscriber with no event types, or a subscription to an unregistered event type throws at start-up.
- **One Unit of Work per subscriber.** The worker calls each subscriber for an event in its own Unit of Work. The tenant is the event's `companyId`; the actor is `system`, named after the subscriber; causation comes from the outbox row (§4.1). A failing subscriber therefore never undoes another subscriber's work, and everything it writes is traceable to the event and the human behind it.
- **No human-only ports in subscribers (R2-B2).** The `deps` passed to `subscribers(deps)` cannot return a `humanOnly` port: `deps.ports.get` throws at start-up for one. The port wrapper also refuses any system or subscriber context at run time (PS-16).
- **Causation stays off the envelope.** The envelope has no causation fields; causation reaches the subscriber only through `uow.context.causation.eventId`.
- **Delivered subscribers are recorded atomically.** In the subscriber's own transaction, the worker appends the subscriber's name to `delivered_subscribers`, guarded by `locked_by` (PS-18). A retried event skips subscribers already listed. A worker that has lost its claim cannot commit a subscriber's work.
- **Every subscriber must be idempotent.** Delivery is at least once (BACKEND_EVENT_ARCHITECTURE.md). `delivered_subscribers` narrows duplicates but cannot remove them, for example when a subscriber has effects outside the database. Each subscriber is keyed on `eventId` or on its own natural key (for example a submission ID).
- **No ordering guarantee.** Events are claimed in `next_attempt_at, created_at` order, which is oldest first for events not yet tried, but nothing guarantees order across retries or worker instances. Subscribers must not depend on order (OQ-06).
- **Informational only.** Subscribers are informational and evaluative (Event Bus Doctrine). Their system actor can never satisfy a human-approval check.

**Outbox record state machine** (T-2 `status`). Interpretation of the sources: BACKEND_EVENT_ARCHITECTURE.md lists `pending → delivered → failed`; BACKEND_INFRASTRUCTURE_ARCHITECTURE.md adds the `processing` claim state and `dead_lettered`. Phase 0 uses all five, with `failed` meaning "the last attempt failed; waiting for the next one" (OQ-08).

| From | To | Triggered by | Condition | Side effects (same transaction) |
|---|---|---|---|---|
| — | `pending` | `OutboxWriter.record`, inside the writing use case's Unit of Work | The use case's transaction commits | — (the row disappears if it rolls back) |
| `pending`, `failed` | `processing` | Worker claim, in `next_attempt_at, created_at` order | `next_attempt_at <= now()`, and the row is not locked by another claimer (`FOR UPDATE SKIP LOCKED`) | `locked_at = now()`, `locked_by = <worker id>` |
| `processing` | `processing` | Worker, when it starts a row and after each subscriber commits (lock heartbeat, R3-04) | `locked_by` still matches | `locked_at = now()` on every row the worker holds; after a subscriber, also that subscriber's own writes and its name appended to `delivered_subscribers` |
| `processing` | `delivered` | Worker, once every subscribed handler has succeeded (immediately if there are none) | `locked_by` still matches | `intelligence.event_log` row inserted (`ON CONFLICT (event_id) DO NOTHING`); `delivered_at = now()`; lock cleared |
| `processing` | `failed` | Worker, when a subscriber threw **or the lock went stale** | `retry_count + 1 < OUTBOX_MAX_ATTEMPTS` (and, for a thrown error, `locked_by` matches) | `retry_count += 1`; `next_attempt_at = now() + backoff`; `last_error` set; lock cleared |
| `processing` | `dead_lettered` | Same as the row above | `retry_count + 1 = OUTBOX_MAX_ATTEMPTS` | `retry_count += 1`; `dead_lettered_at = now()`; `last_error` set; lock cleared; `ERROR` log line (§4.7) |
| `processing` | `pending` or `failed` | **Release** (v0.7): the worker is stopping, a batch failed part-way, or a delivery failed for infrastructure reasons — **bounded: after `OUTBOX_MAX_INFRA_RELEASES` consecutive releases of one event the next failure counts as a normal attempt (PS-18)** | `locked_by` still matches | Lock cleared; `pending` if `retry_count` is 0, otherwise `failed`; **no attempt is counted** and `next_attempt_at` is unchanged, so the row is claimable again at once |
| `delivered` | — | terminal — **never requeued** | | |
| `dead_lettered` | — | terminal in Phase 0 (no requeue tool) | | |

**Stale-lock recovery counts as a failed attempt** (OQ-09 — PM ruling, October 20, 2026). A row whose lock is older than `OUTBOX_STALE_LOCK_MS` is treated exactly like a failed attempt (PS-20). An event whose subscriber crashes the worker process every time therefore dead-letters after five crashes, instead of looping for ever.

Only the worker process changes `status`, and the database enforces it: only `ledger_worker` holds `UPDATE` on the delivery-state columns (§3.5). The API process (`ledger_app`) only inserts.

**Requeue and archival safety (R2-17)** — rules for the Phase 9 tooling (OQ-10), stated now so that nothing in Phase 0 contradicts them:
- Only `dead_lettered` rows can ever be requeued. A requeue moves the row to `failed` with `next_attempt_at = now()`, resets nothing else, and writes an audit entry naming the operator.
- A requeue **never clears `delivered_subscribers`**. Subscribers that already handled the event are never called again by a requeue; only the ones that failed run.
- `delivered` rows are never requeued.
- Archival removes only `delivered` rows older than the retention period. It runs as a maintenance role that has no other privilege, and never touches `dead_lettered`, `failed`, `pending` or `processing` rows.

**Retry schedule** (BACKEND_INFRASTRUCTURE_ARCHITECTURE.md: "exponential backoff … (1s, 2s, 4s, 8s, max 5 retries); After 5 failures: marks event as `dead_lettered`"). This is read as **five attempts in total**, with waits of 1 s, 2 s, 4 s and 8 s between them, and the event dead-lettered on the fifth failure; the four listed delays fit five attempts.
- The backoff after the n-th failure is `OUTBOX_BASE_BACKOFF_MS × 2^(n-1)`, where n is `retry_count` after that failure has been counted (PS-19).
- Defaults: `OUTBOX_MAX_ATTEMPTS = 5`, `OUTBOX_BASE_BACKOFF_MS = 1000`, `OUTBOX_POLL_INTERVAL_MS = 1000`, `OUTBOX_BATCH_SIZE = 10`, `OUTBOX_STALE_LOCK_MS = 300000` (5 minutes).
- All are configurable, so tests run in milliseconds.

**Audit entries and the event log have no lifecycle.** Rows are inserted once and never change.

### 4.6 Configuration

Source: BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Application Configuration and Required environment variables; D-12; D-13 (the frontend stays mock-driven until Track F; the Playwright suite keeps passing).

`loadApiConfig(env)` and `loadWorkerConfig(env)` parse `process.env` with Zod and return a frozen, typed object. They are in `server/platform/config/env.ts`, and that folder is the only code under `server/` that reads `process.env` (import rule 13, RP-02). Every other module receives values from the loaders. Each loader reads **only the variables listed for it below** and ignores everything else in the environment — in particular Replit's `DATABASE_URL`, every `PG*` variable and the migration variables. On failure they throw `ConfigError` listing **the names** of every missing or invalid variable and never their values; the process entry point logs that and exits with code 1 before opening a port or a connection.

| Variable | API | Worker | Rule |
|---|---|---|---|
| `NODE_ENV` | optional | optional | `development` \| `test` \| `production`, default `development` |
| `PORT` | optional | — | integer 1–65535, default `5000` (unchanged) |
| `LOG_LEVEL` | optional | optional | `fatal`…`debug`, default `info` |
| `TENANT_STATUS_CACHE_MS` | optional | — | tenant-status cache lifetime, default `5000`; rules in Phase 1 §5.7 (PA-05), their home |
| `API_LOCK_TIMEOUT_MS` | optional | — | lock timeout of every API unit, default `5000`; rules in Phase 1 §5.7 (PA-07), their home |
| `LEDGER_APP_DATABASE_URL` | backend variable (below) | — | PostgreSQL URL for the `ledger_app` role. It must be **complete** (RP-03, below) |
| `JWT_PRIVATE_KEY` | backend variable | — | PKCS#8 PEM, P-256; `\n` escapes accepted; must parse as a P-256 private key (checked by the loader with `node:crypto`); `jose` imports it at start-up (PS-01) |
| `JWT_PUBLIC_KEY` | backend variable | — | SPKI PEM, P-256; must parse as a P-256 public key (checked by the loader with `node:crypto`) and match the private key; `jose` imports it at start-up (PS-01) |
| `PORTAL_JWT_SECRET` | backend variable | — | base64 or base64url text decoding to at least 32 bytes. It is refused if it equals, or is contained in, `JWT_PRIVATE_KEY` or `JWT_PUBLIC_KEY` (a pasted key is not a secret) |
| `LEDGER_WORKER_DATABASE_URL` | — | required | PostgreSQL URL for the `ledger_worker` role. It must be complete (RP-03) |
| `OUTBOX_*` (five, §4.5), and `OUTBOX_MAX_INFRA_RELEASES` | — | optional | positive integers, defaults as listed; `OUTBOX_MAX_INFRA_RELEASES` defaults to 20 (consecutive infrastructure releases of one event before a failure counts normally, PS-18) |
| `APP_ORIGIN` | required in full mode | required | the web application's origin. *(v0.8, Phase 2: §4.11.2.)* |
| `TWO_FACTOR_KEYS` | required in full mode | — | *(v0.8, Phase 2: §4.11.8.)* |
| `PASSWORD_THREADS` | optional | — | integer 1 to 4; the number of password threads (§4.11.3) |
| `RESEND_API_KEY` | optional | optional | *(D-57)* an API key that may only send; printable, no space. Both this and `EMAIL_FROM`, or neither |
| `EMAIL_FROM` | optional | optional | *(D-57)* the sender, `address` or `Name <address>`: one address, no control character. Frontend-only mode and the scripts read neither |

Used outside the two processes:

| Variable | Used by | Rule |
|---|---|---|
| `LEDGER_MIGRATION_DATABASE_URL` | `npm run db:migrate`, `drizzle-kit` | PostgreSQL URL for the owner role, complete (RP-03). Read only by `loadMigrationConfig` and `drizzle.config.ts`, never by the runtime loaders. It never falls back to Replit's `DATABASE_URL` (RP-01) |
| `LEDGER_APP_DATABASE_URL_TEST` | test harness, acting as the API (`ledger_app`) | database name must end in `_test` |
| `LEDGER_WORKER_DATABASE_URL_TEST` | test harness, acting as the worker (`ledger_worker`) | database name must end in `_test` |
| `LEDGER_MIGRATION_DATABASE_URL_TEST` | test harness rebuild step (owner) | database name must end in `_test` |

All three `_TEST` URLs must also be complete (RP-03).

**`VITEST` is refused in production (round 2, platform fix job phase-0-fix-3).** `VITEST` switches on test-only behaviour (the `__` namespaces of §4.8, the runner reset of §4.4, crash handlers off). Both loaders therefore throw `ConfigError` naming `VITEST` if it is **non-empty** while `NODE_ENV` resolves to `production`. A built bundle always resolves to production (below), so `VITEST=1` in a deployment's environment cannot enable them.

**Owner variables are removed from the running process (RB2-02).** The start-up sequences (PS-02 and PS-03) call `scrubOwnerVariables()` from `server/platform/config/` straight after `loadApiConfig` / `loadWorkerConfig` return, in every mode. It deletes these from `process.env`:
- `DATABASE_URL`;
- every variable whose name starts with `PG`;
- `LEDGER_MIGRATION_DATABASE_URL` and `LEDGER_MIGRATION_DATABASE_URL_TEST`.

Dependencies that read the environment — `connect-pg-simple` and `express-session` stay installed until Phase 2 — and every child process the API or worker spawns therefore cannot pick them up. The loaders themselves never delete anything, so a test process that calls them keeps its own variables. `NODE_ENV` is not touched, and the literal-expression rule (R1-04) is unchanged.

**`hardenEnvironment()` (v0.7, round 2).** Straight after `scrubOwnerVariables()`, both entry points also remove the **runtime** credentials the process has already consumed, and the other role's: `LEDGER_APP_DATABASE_URL`, `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`, `PORTAL_JWT_SECRET`, `LEDGER_WORKER_DATABASE_URL`, *(v0.8 draft:)* `TWO_FACTOR_KEYS`, *(D-57:)* `RESEND_API_KEY`, and the `_TEST` URLs of the test-database guard (`server/platform/config/env.ts`). A process needs only what it has read into its configuration, so a dependency or child process finds none of them. The loaders themselves still delete nothing. Like the scrub, it narrows accidental use only; it is not a defence against code running inside the process (the original values stay in the process's initial environment block, the parent shell and Replit's Secrets store). **This is the one list** of the credentials removed after start-up; PS-02 and PS-03 point here.

**Never read by any loader (RP-01, RP-02):** `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` and the other `PG*` variables, which Replit injects for its superuser. The one exception is the test-database guard: it reads `DATABASE_URL` and `PGDATABASE` only to compare database **names**, so a test run can never rebuild the development database (below).

**API start-up modes.** The four API "backend variables" are `LEDGER_APP_DATABASE_URL`, `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` and `PORTAL_JWT_SECRET`. The loader decides the mode from them:

| `NODE_ENV` | Backend variables present | Result |
|---|---|---|
| `production` | all four | **Full mode** |
| `production` | any missing | **Fail fast**: `ConfigError` naming the missing variables, exit code 1 |
| `development` / `test` | all four | **Full mode** |
| `development` / `test` | none of the four | **Frontend-only mode** |
| `development` / `test` | some but not all | **Fail fast** — a half-configured backend is a mistake, not a choice |

- **Full mode**: the API process opens the database pool, imports the keys and mounts `/health`, `/api/v1` and `/portal/v1` as described in §6.
- **Frontend-only mode** exists so frontend work on this branch is unchanged without a database (D-13). The API process opens **no** database connection and imports no keys. It mounts no module routers and no auth middleware. Every request under `/api/` or `/portal/v1/` gets `503` with the error envelope and code `BACKEND_NOT_CONFIGURED`, so API paths never fall through to the frontend. `GET /health` returns `200 {"status":"ok","mode":"frontend_only"}`. At start-up the process logs exactly one `WARN` line: "Backend not configured: running in frontend-only mode", with the four variable names and no values. The frontend is served exactly as now (Vite in development, static files otherwise).
- **The worker never has a frontend-only mode.** Without `LEDGER_WORKER_DATABASE_URL` it fails fast, because there is nothing useful it can do.

So `npm run dev` with no `.env` behaves as it does today for the frontend and the Playwright suite. A developer who wants the backend adds the variables to `.env`. The mode is chosen only by `NODE_ENV` and whether the variables are present — there is no "skip the backend" flag that could be left on by mistake. Production can never start without its backend. The owner approved this design (OQ-13).

**Complete URLs, explicit pool settings (RP-03).** node-postgres fills any connection field the caller leaves unset. It takes the host, port, user, password and database from `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE`, and takes the password from `~/.pgpass`. On Replit those variables belong to the superuser. So:
- **Parsing.** `parseDatabaseUrl(name, value)` in `server/platform/config/` parses each runtime, migration and test URL with `pg-connection-string`. It returns `ConfigError` — naming the variable and the missing part, never the value — unless the URL:
  - states a **user, password, host and database** explicitly;
  - is not a socket URL;
  - uses the query-parameter allowlist from the guard.

  **A URL with no host (v0.7, phase-0-fix-2):** the `ConfigError` names the missing parts by their fixed names (`user`, `password`, `host`, `database`) and never any part of the URL; unparsable text, and an unparsable non-PostgreSQL URL, still read "is not a valid URL", while a **parseable** URL with a non-PostgreSQL scheme gets the scheme error ("must be a postgres:// or postgresql:// URL") (`server/platform/config/database-url.ts`; G0-51(b2)). The expressions are linear.

  If the URL has no port, the platform sets `5432` itself, never `PGPORT`.
- **Pool settings.** Every pool — runtime, test and migration — is created with an explicit object: `new Pool({ host, port, user, password, database, ssl, application_name })`. It is never given `connectionString`, and no field is left for the driver to default.
  - `ssl` is always set, which also means `PGSSLMODE` is never consulted.
    - With `sslmode=verify-full`, or `sslmode=require` (which `pg-connection-string` 2.10 treats as `verify-full`), it is `{ rejectUnauthorized: true, servername: host }`.
    - Otherwise it is `false`. Replit's internal `helium` and the local mirror both run without TLS.
  - **TLS fails closed in production (RB2-03).** When `NODE_ENV` resolves to `production`, `parseDatabaseUrl` throws `ConfigError` (naming the variable, never the value) unless one of these holds:
    - the URL's `sslmode` is `verify-full` or `require`; or
    - its host is on the explicit internal allowlist: `helium`, `localhost`, `127.0.0.1`, `::1`.

    So a production URL pointing at any remote host without verified TLS cannot start a process. Outside production, URLs without TLS are accepted for the local mirror and `helium`. Full TLS for every non-local URL remains a Phase 9 obligation (§4.10).
- **Identity check.** Any setting the driver might still take from the environment cannot change identity unnoticed. The `withClient` self-check confirms `current_user` and `current_database()` against the URL (§3.5).
- **`PGOPTIONS`.** `PGOPTIONS` is not set on Replit or on the mirror. If it is ever set, the loader refuses to start, because it could inject session settings into every runtime connection.

**Empty means absent (R2-14).** A variable set to the empty string, or to whitespace only, counts as absent, both for the mode decision and for the required-variable checks. `LEDGER_APP_DATABASE_URL=""` therefore cannot make a half-configured backend look unconfigured or configured.

**No backend secret behind a `VITE_` prefix (R2-14; v0.7).** Vite exposes every `VITE_`-prefixed variable to the browser bundle. The API loader therefore fails with `ConfigError` if any variable name starts with `VITE_` and contains `DATABASE`, `JWT`, `SECRET`, `KEY`, `PASSWORD` or `TOKEN` — **matched case-insensitively** (`VITE_jwt_secret` is exposed exactly like `VITE_JWT_SECRET`; platform round 2, minor 4). The error names the variable, never its value. **The build checks too:** `script/build.ts` also refuses any secret-looking `VITE_` variable in the **build process's own environment**, because `vite build` inlines those into the bundle (`scanEnvironmentForViteSecrets`, `server/platform/config/env.ts`; names only).

**No backend secret in the frontend's own env files (R3-17).** Vite reads env files from its root, `client/` (`vite.config.ts`, `root`), and never from the files the API loader reads. Three checks cover this:
- **The rule:** no backend secret and no backend variable name ever goes in any `client/.env*` file.
- **At API start-up, outside production:** the loader also opens `client/.env`, `client/.env.local`, `client/.env.development`, `client/.env.development.local`, `client/.env.production` and `client/.env.production.local`, reading **variable names only**. It fails with `ConfigError` if any file defines one of the backend variables (§4.6 table) or a `VITE_` name matching the pattern above. No value is read into memory or logged.
- **At build time:** `script/build.ts` runs the same scan before `vite build`, because Vite inlines `client/.env.production` into the bundle at build time, and a production API never reads files.
- **Git:** `.gitignore` covers `client/.env*`, except `!client/.env.example`.

**Local `.env` file.**
- Outside production, the loader reads `.env` from the app folder if it exists (`process.loadEnvFile`). Variables already set in the environment win.
- **Never on Replit (RB2-04).** If `REPL_ID` or `REPLIT_DEPLOYMENT` is present — read once, inside the config module (rule 13) — the loader does **not** call `process.loadEnvFile`. If a `.env` file exists anyway, it logs one `WARN`, "`.env` ignored on Replit: use Replit Secrets", without reading the file.
- `.gitignore` gains `.env*` with the exception `!.env.example`, so `.env.local`, `.env.test` and similar files are never committed.
- `.env.example` is committed. It lists every variable, and **every value in it deliberately fails validation** — for example `PORTAL_JWT_SECRET=replace-me` (too short once decoded) and `LEDGER_APP_DATABASE_URL=postgresql://replace-me` (no database). Copying it unchanged therefore fails fast with the variable names; it can never start a backend with known secrets.
- On a hosted deployment the variables come from the host's secret store.
- **On Replit (RP-07)** the variables come from **Replit Secrets**, which Replit puts into the process environment. They therefore win over any `.env` file. The workspace keeps no `.env` (it would be git-ignored, but it would be another copy of the secrets). A Replit deployment has its own Secrets.
  - `process.loadEnvFile` exists on Replit's Node 22 (it was added in Node 20.12 and 21.7). The laptop runs Node 24.

**Built bundles are always production.** `script/build.ts` passes esbuild `define: { "process.env.NODE_ENV": '"production"' }` (kept from the Replit starter). esbuild replaces that exact expression in the bundled code with the literal `"production"`. The loader is therefore required to resolve the environment name like this:

```ts
const nodeEnv = process.env.NODE_ENV === 'production'   // literal expression: replaced at build time
  ? 'production'
  : (env.NODE_ENV ?? 'development');                    // env = the object passed to the loader
```

The rule must be written with the literal `process.env.NODE_ENV`; reading it through a variable or a destructured copy would escape the replacement. Consequences:
- `dist/index.cjs` and `dist/worker.cjs` always run as production, whatever `NODE_ENV` is set to at run time.
- A built API never enters frontend-only mode, and fails fast unless all four backend variables are set.
- A built bundle never reads `.env`. To run a production build locally, the variables must be in the real environment.
- In development and tests (`tsx`, Vitest) the expression is evaluated at run time, so the mode table applies as written. Tests choose a mode by passing an `env` object to the loader.


**Test-database guard (D-12, R2-12).** `assertTestDatabase(urls)` in `server/platform/config/test-database.ts` runs before any connection is opened.

How it reads each URL:
- It parses the URL with `pg-connection-string`, the parser the `pg` driver itself uses, so the guard and the driver cannot disagree about which database a URL names.
- Only `postgres:` and `postgresql:` URLs are accepted.
- Query parameters are refused, except an allowlist: `sslmode`, `sslrootcert`, `channel_binding`, `application_name`. This stops `?host=`, `?dbname=`, `?user=` or `?options=` from overriding what the path says.

It refuses if any of these holds:
- one of the three test URLs is missing or empty;
- a URL is a socket URL or has an empty database path;
- a database name (percent-decoded, case-sensitive) does not end in `_test`;
- the three test URLs name different databases;
- a test URL is incomplete: it lacks a user, password, host or database (RP-03);
- the test database name equals the database in `LEDGER_APP_DATABASE_URL`, `LEDGER_WORKER_DATABASE_URL` or `LEDGER_MIGRATION_DATABASE_URL`, or — on Replit — the database named by the injected `DATABASE_URL` or `PGDATABASE` (`heliumdb`), when those are set.

The **host-equality rule from v0.3 is dropped.** Hosted providers commonly give the same database a pooled and a direct host name, so the rule would refuse valid configurations. It is replaced by the server-side check below, which asks the database itself.

**Server-side checks.** Two checks stop a test run from touching a non-test database even if a URL is misread:
- `rebuildTestDatabase()` calls the guard itself. Then, on the live owner connection and before any `DROP`, it checks that `SELECT current_database()` ends in `_test` and equals the guarded name. Every `DROP SCHEMA` it issues is built with `format('DROP SCHEMA %I CASCADE', nspname)` from the catalogue query in the lifecycle below — which excludes `public`, `information_schema` and `pg_*` (RP-04) — never by string concatenation.
- `db/client.ts` refuses, when running under Vitest (the config module reports `isVitest`, read from `VITEST`; rule 13), to create a pool whose URL database does not end in `_test`. When creating it, it also adds `current_database()` to the first-use check of `withClient` (§3.5, R3-03), so a connection whose server-side database does not end in `_test` is destroyed before any test statement runs. An implementer's `*.db.test.ts` file can therefore never reach the development database by mistake.

**Tests never change existing roles.** Roles are cluster-wide, so a change would leak into every database on the server. The one exception is G0-46(d)–(e). That test creates, and in `finally` drops, its own throwaway roles named `gate_probe_<random>` and `gate_extra_<random>`. **Bounded (RB2-06):** each is created **`NOLOGIN`** (made `LOGIN` only just before a connect attempt), with `VALID UNTIL` **2 minutes** ahead (a timestamp computed at creation; v0.7, round 2), `CONNECTION LIMIT 2` and a `ledger-gate` `COMMENT` label. The cleanup drops only roles that carry the `ledger-gate` label **and** match `^gate_(probe|extra)_` (`server/platform/testing/rebuild.ts`; phase-0-fix-3), so it cannot drop a role it did not create. The platform global setup first drops any leftover `gate_probe_%` / `gate_extra_%` roles (`DROP OWNED BY` in the test database, then `DROP ROLE`), so a crashed run leaves nothing usable behind on the shared server. It never alters `ledger_app`, `ledger_worker` or `ledger_runtime`, apart from granting `ledger_runtime` membership to its throwaway role. Tests change only per-database object grants (for example revoking `INSERT` for G0-03), and restore them in `finally`. They never change role attributes or memberships.

The Vitest global setup and every test database client call the guard.

**Test database lifecycle.** At the start of each `db` or `gate` test run, the platform's global setup (`server/platform/testing/global-setup.ts`, §9.1) rebuilds the test database:
1. It runs the guard.
2. Connected as the owner, it drops, with `CASCADE`, every schema the owner role owns **except** `public`, `information_schema` and every schema whose name starts with `pg_`. This covers `audit`, `intelligence`, `drizzle`, any test-only schema such as `gate_test`, and every later module schema, so the rule never needs updating.
   - **RP-04:** the owner on both hosts is `postgres`, the bootstrap superuser. It also owns `pg_catalog`, `pg_toast` and `information_schema`, so without the exclusions the rebuild would try to drop the system catalogue. The query is `SELECT nspname FROM pg_namespace WHERE nspowner = current_user::regrole AND nspname <> 'public' AND nspname <> 'information_schema' AND nspname NOT LIKE 'pg\_%'`. A gate check asserts that the list it would drop contains no system schema (G0-39).
3. It re-runs every migration.

Audit and event-log rows cannot be removed by any runtime role (grants), nor by owner DML (the immutability triggers, §3.5). In the test database they disappear only when this rebuild drops their schema as the owner, and the rebuild runs only in a database that has passed the guard.

Tests then connect as `ledger_app` for API behaviour and as `ledger_worker` for worker behaviour. They connect as the owner only to prove a database-level guarantee or to set up a failure on purpose.

Test files in the `db` and `gate` projects run one at a time (`fileParallelism: false`), because some tests change grants or fail the database on purpose. `npm test` runs `unit`, `db` and `gate` in that order, never at the same time, because `db` and `gate` share the test database.

### 4.7 Logging and errors

Source: BACKEND_OBSERVABILITY_ARCHITECTURE.md, Logging Strategy; BACKEND_API_ARCHITECTURE.md, Error Handling Strategy and Error Logging; roster, Shared Rules — Doctrine.

**Logger.** One `pino` logger per process (`service: 'api'` or `service: 'worker'`), JSON to stdout, with:
- `level` written as an upper-case label (`"level":"INFO"`) and `timestamp` as ISO 8601, `message` as the message key — the structure in BACKEND_OBSERVABILITY_ARCHITECTURE.md, Log Structure;
- a mixin that adds `requestId`, `companyId` and `userId` (API) or `runId` (worker), and `authRefusal` where the token middleware refused (row 38), from the active execution context (an `AsyncLocalStorage` in `server/platform/context/request-context.ts`);
- no transports and no `pino-pretty` (nothing runs in a worker thread; the production bundle stays simple);
- **errors are always made safe, whatever key they are logged under (R2-13):**
  - `serializers: { err: safeError, error: safeError }`;
  - a `formatters.log` hook that walks the logged object — plain objects and arrays, to a depth of 3 — and passes **every `Error` it finds, at any key or array index**, through `safeError` (R3-13). So `logger.warn({ failure: e })`, `{ context: { errors: [e] } }` and `{ err: e }` are equally safe. Values deeper than 3 levels are replaced by `"[depth limit]"`, so nothing below the walk is logged unexamined. **v0.7 — the walk covers every route into a log line** (`server/platform/logging/logger.ts`): **all arguments** (the message and any format argument such as `%o`, `%j` or `%s`, not only the first object); a **child logger's bindings** (pino resets `formatters.bindings` for each child, so the platform's `child` walks them before pino sees them, and children inherit it, grandchildren included); an object's **`toJSON`** (called and its result walked, so an `Error` or a URL behind a `toJSON` is examined); and **URL credentials** in every string (`scheme://user:password@host` becomes `scheme://[redacted]@host`, `server/platform/logging/redact.ts`). The credential expression is **linear**: a scheme is tried only where a run of scheme characters begins, the user and password classes cannot overlap, and strings with no `://` exit at once, so a long log string cannot cost quadratic time (round 3 measured 235 ms at 20 000 characters for the first version). An `Error`'s `message` and `stack` are redacted by the same function;
  - `safeError` is the error serializer below.

**What is logged per request.** Exactly one line is written when the response finishes, for paths under `/api/`, `/portal/v1/` and `/health`; Vite asset requests are not logged. The line carries:
- `requestId`, `method`, `statusCode`, `durationMs`;
- `companyId` and `userId` when the request was authenticated;
- `route` — the **matched route template** (`req.baseUrl + req.route.path`, for example `/api/v1/jobs/:jobId`), never the raw path, capped at 256 characters (R2-13). A request that matched no route, including one refused with 401 before routing, is logged with `route: "<unmatched>"`. The raw path, the query string and path parameter values are therefore never logged.

The level is `INFO`, except `DEBUG` for `/health`.

**API path convention — binding on every later specification (R2-13; closes the carried R2-01).** Every path segment is either a fixed literal (`jobs`, `approve`) or a UUID path parameter. A path never carries an email address, a name, free text, a token, an amount or any other personal or financial value; those go in the JSON body or, for filters, in validated query parameters, which are never logged. A reviewer checks this by reading the route table in each phase specification's §6: every `:param` must be documented as a UUID, and its Zod path schema must be `z.string().uuid()`. The gate cannot prove the absence of such data in future routes, so the review is the control.

**What is never logged** (BACKEND_OBSERVABILITY_ARCHITECTURE.md, What Is NOT Logged; roster doctrine): request bodies, response bodies, query strings, headers (in particular `Authorization` and `Cookie`), JWTs, passwords, financial amounts, event payloads, audit `previous_value`/`new_value`, personal data beyond user ID. The logger is never given a request or response object, so no serializer can expand one.

**Error serializer** (`server/platform/logging/error-serializer.ts`) is used by every log call that carries an error. It works from an allowlist: only the fields named below are ever logged. Anything that can quote input is never logged in its own words.

| Error kind (how it is recognised) | Logged | Never logged |
|---|---|---|
| **PostgreSQL error** (the driver's `DatabaseError`: has a five-character SQLSTATE `code` and the protocol `severity` field) | `name`, `pgCode` (SQLSTATE), `severity`, `schema`, `table`, `column`, `constraint`, `dataType`, and a fixed message `"PostgreSQL error <code>"` | The server's `message` — **for every SQLSTATE class, not just class 22**. Class 22 data errors quote values (`22P02` "invalid input syntax for type uuid: "…""), but so can others: `P0001` raised by functions, `23514`/`23502` text naming rows, and any future message. Also never: `detail`, `hint`, `where`, `internalQuery`, `position`, and `stack`, whose first line repeats the message |
| **Database-library wrapper** (an error with a `query`, `params` or `parameters` property, or whose `cause` is a PostgreSQL error — for example Drizzle's query error, which puts the SQL and the bound parameter values in its message) | `name`, a fixed message `"Database query failed"`, and its `cause` serialized by these same rules | Its own `message`, `query`, `params`, `parameters`, `stack` |
| **JSON body-parser error** (`type === 'entity.parse.failed'`; V8's parse message quotes the start of the body) | `name`, code `MALFORMED_JSON` | `message`, `body`, `stack` |
| **Other client errors from Express or its parsers** — `http-errors`-style errors with `expose === true` and `status` 400–499, for example an unsupported charset or encoding, or a path parameter that cannot be decoded (R2-13) | `type`, `status` | `message` (it can quote the charset, encoding or path), `stack`, every other property |
| **`ZodError`** | `name`, code `VALIDATION_ERROR`, the number of issues | `issues` (they can hold received values), `message`, `stack` |
| **`AppError`** | `name`, `code`, `status`, `safeMessage` | `details` (validation details go to the client, not the log) |
| **Any other error** | `name`, `code` if a string, `message`, `stack` | every other property |

`cause` chains are followed to a depth of three, applying the same table at each level. Using constraint, table and column names keeps database failures diagnosable without logging a value. Platform code never puts input values into an error message, and module error messages follow the same rule — "any other error" is the only row whose message is logged as written.

**Error classes.** `AppError(code, status, safeMessage, details?)` and the platform subclasses `ValidationError` (400), `UnauthenticatedError` (401), `ForbiddenError` (403), `NotFoundError` (404), `ConflictError` (409), `BusinessRuleError` (422). Programming and infrastructure errors — `MissingTenantContextError`, `ForgedContextError`, `ContextExpiredError`, `MissingRequestContextError`, `TenantMismatchError`, `NestedUnitOfWorkError`, `UnitOfWorkClosedError`, `UnitOfWorkAbortedError`, `UnitOfWorkIntegrityError`, `AuditWriteFailedError`, `OutboxWriteFailedError`, `HumanActorRequiredError`, `AuditEntryTypeError`, `EventTypeError`, `ConfigError`, `RegistryError`, `RuntimeRoleError`, `LockLostError`, `TenantStatusLookupError` (`server/platform/errors/`, `registry/registry-error.ts`, `db/client.ts`) — are not `AppError`s; one that reaches a request surfaces as 500, except that one carrying a lock timeout (`55P03`) on itself or in its cause chain, for example a failed audit write, gives `503 SERVICE_BUSY`; `TenantStatusLookupError` is 500 whatever its cause, but for a full connection pool (PS-07, row 34). Four other platform error classes are left out of this list: `TokenExpiredError` and `TokenInvalidError` (PS-09), which PS-10 and PS-11 turn into 401 responses (beside them, `TokenCheckError`, a `ServiceBusyError`, is their `503`, row 38); `CatalogueError`, which `buildRegistries` turns into `RegistryError`, so start-up fails; and `TestDatabaseGuardError`, which only the test harness and test runs meet (§4.6), and which fails the run with the rule and variable named. Module domain errors live in each module's domain layer, which may not import the platform (BACKEND_LAYERING_ARCHITECTURE.md, Layer 1); each module's API layer maps them to `AppError`s. The global error handler knows only `TenantStatusLookupError`, `AppError`, `ZodError`, a lock timeout, the body parser's errors, other client errors and "anything else" (PS-07, §6.3).

**Worker correlation.** Each claimed event is processed under a `runId` (UUID). BACKEND_OBSERVABILITY_ARCHITECTURE.md calls this `jobId`; Phase 0 names it `runId` so it cannot be mistaken for a Ledger job's `job_id` in logs (OQ-15). Worker log lines name `eventId`, `eventType`, `companyId`, subscriber name and attempt number — never the payload. A dead-lettered event is logged at `ERROR` (BACKEND_INFRASTRUCTURE_ARCHITECTURE.md: "alerts via monitoring"); a failed attempt at `WARN`.

### 4.8 Module layout, registry and import rules

Source: BACKEND_SERVICE_ARCHITECTURE.md, Architecture Decision and Module Boundary Rules 1–7; BACKEND_LAYERING_ARCHITECTURE.md, Layers 1–4 (allowed and forbidden interactions); roster, Folder Ownership.

**Layout fixed by Phase 0** (the first module directory appears in Phase 1):

```
server/
  index.ts                API process entry
  worker.ts               worker process entry
  static.ts, vite.ts      frontend serving (kept, §10.2)
  platform/
    index.ts              the only file modules may import from the platform
    system/index.ts       createSystemContext, toCompanyId — scripts and platform only (rule 11)
    config/  logging/  context/  errors/  http/  auth/  db/  db/schema/  audit/  events/  process/  registry/
    storage/              reserved for FileStorage (Phase 4, PM ruling)
    testing/index.ts      test-only surface: guard, test database rebuild, role clients (rule 1a)
  modules/
    registry.ts           the list of registered modules (empty in Phase 0)
    <module>/
      domain/  application/  infrastructure/  api/  index.ts
  scripts/                runtime scripts, e.g. Phase 1's D-15 provisioning script (none in Phase 0)
  tests/
    gate/phase-0-infrastructure/   gate tests (test engineer)
    support/                       harness, fixtures, helpers (test engineer)
migrations/
```

**Registry** (`server/modules/registry.ts`). The platform engineer creates it; each module engineer adds one line.

```ts
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
interface PublicRoute {                           // R2-04: public routes are declared, not routed freely
  surface: 'api' | 'portal';                      // /api/v1 or /portal/v1
  method: Method;
  path: string;                                   // exact, e.g. '/auth/login'; inside one of the module's namespaces
  handler: (deps: ModuleDeps) => RequestHandler;
  origin?: 'required' | 'same_if_sent';             // v0.8: §4.11.4; must be declared at or under /api/v1/auth
}
interface ModuleRegistration {
  name: string;                                   // the module's schema name, e.g. 'review_centre'
  apiRouters?: Readonly<Record<string, (deps: ModuleDeps) => Router>>;
                                                  // key = an /api/v1 namespace it owns, e.g. '/jobs';
                                                  //   mounted at /api/v1<key>, behind platform-token auth
  portalRouters?: Readonly<Record<string, (deps: ModuleDeps) => Router>>;
                                                  // key = a /portal/v1 namespace; behind portal-token auth
  publicRoutes?: readonly PublicRoute[];          // each must be listed in that phase's specification
  subscribers?: (deps: ModuleDeps) => readonly Subscriber[];   // built by the worker only
  auditEntryTypes?: readonly { type: string; jobRequired: boolean }[];   // §4.4 catalogue
  producesEvents?:  readonly { type: string; jobRequired: boolean }[];   // §4.4 catalogue
  requiresPorts?: readonly PortToken<unknown>[];  // ports this module calls (it defines them)
  providesPorts?: readonly PortBinding<unknown>[];// ports this module implements (defined elsewhere)
}
export const modules: readonly ModuleRegistration[] = [];
```

**Namespaces (R2-04).** Each key of `apiRouters` or `portalRouters` is one namespace from BACKEND_API_ARCHITECTURE.md, Domain-Driven API Boundaries, for example `/jobs`, `/sites`, `/clients`, `/workers` and `/schedule` for the Operational module. A key is a single lower-case path segment (`^/[a-z][a-z-]*$`). **A leading `__` (`^/(?:__)?[a-z][a-z-]*$`) is accepted only under Vitest** (v0.7): the probe modules of the gate use `/__probe`, `/__alpha` and `/__beta` (§9.9, G0-48), and a production module can never claim a `__` namespace (`server/platform/registry/build-registries.ts`). At start-up the platform refuses:
- a namespace claimed by two modules;
- a namespace that is a prefix of another;
- a public route outside its own module's namespaces;
- two public routes with the same `surface`, `method` and `path`.

The platform mounts each router only at its own namespace. A module's router-level middleware therefore never runs on another module's paths. Public routes are mounted at their exact paths before token middleware, and nowhere else.

**`ModuleDeps` (R2-04, R2-07).** This is everything a module's factories receive from the platform:
- `runInTransaction`, bound to this module's name (R3-10, §4.4);
- `adopt(uow)`, which returns a view of a caller's unit bound to this module (R3-10);
- `contextOf(req)`;
- `logger`;
- `ports` (`Ports.get`, PS-16);
- `nodeEnv`.

It carries **no** connection string, pool, database handle, key or secret, and no other configuration value. A later phase that needs a non-secret setting adds it here by name in its specification. Phase 2 adds two members that only a module allowed to declare them receives. *(v0.8, Phase 2: §4.11.3.)*

`contextOf(req)` reads the execution context from a per-request store, a platform-private `WeakMap` keyed by the request object, filled by PS-10/PS-11. It throws `MissingRequestContextError` (a 500 programming error) on any request that has no authenticated context, for example inside a public route. The request's `AsyncLocalStorage` scope is entered only with `run()`, never `enterWith()`, so a context can never leak into later, unrelated async work. `contextOf` does not depend on that storage.

**Process wiring.** Both processes read the same registry, check the catalogues and wire the ports:
- The API builds routers and public routes, and never calls `subscribers` factories.
- The worker builds subscribers, never builds routers, and its `deps.ports` refuses `humanOnly` ports (PS-16).

**Import rules** (each becomes a gate check, §9):

1. A file under `server/modules/<m>/` may import from the platform only via `server/platform/index.ts`.
   - 1a. Test files (`*.test.ts` anywhere, and everything under `server/tests/`) may also import `server/platform/testing/index.ts`. **No non-test file** imports `server/platform/testing/` or anything under `server/tests/` (R2-18). **A "test file" is exactly a file named `*.test.ts` or a file under `server/tests/`** (v0.7); the exemption is decided by path. `server/platform/testing/**` is **platform code, not a test file**: it is a non-test file for every rule, and the only platform code that may be imported from test files.
2. A file may import another module only via `server/modules/<other>/index.ts`.
3. `domain/` imports only files inside its own module's `domain/` folder. That excludes every other layer, all platform code (types included — §4.1), other modules, Node built-in modules, and any package unless a phase specification allowlists it as pure and I/O-free. Platform-branded values reach the domain as plain strings (§4.1).
4. `application/` imports `domain/` and the platform's public surface. It does not import `infrastructure/` internals, `api/`, `express`, `drizzle-orm` or `pg`.
5. `infrastructure/` does not import `application/` or `api/`.
6. `api/` does not import `domain/` or `infrastructure/` directly.
7. `index.ts` exports DTOs, public functions and port tokens/types, never domain entities. This is checked in review; it cannot be machine-checked in Phase 0.
8. Nothing under `server/platform/` imports from `server/modules/`. Only the two process entry points (`server/index.ts`, `server/worker.ts`) import `server/modules/registry.ts`, and they pass the registrations into the platform.
9. Imports between modules form no cycle. If module A imports `server/modules/B/index.ts`, nothing reachable from B imports A. The intended dependency direction (BACKEND_DOMAIN_ARCHITECTURE.md, Domain Dependency Direction) is applied in review. A cycle is the machine-checkable symptom of an upward import, so it fails the gate.
10. **No module opens its own way into the database or around the platform (R2-07).** No file under `server/modules/**` may:
    - import `pg`, `pg-*`, `postgres`, `drizzle-orm/node-postgres`, `drizzle-orm/postgres-js` or any other driver;
    - mention `process.env`;
    - name a platform table or schema: the strings `audit_entries`, `event_outbox`, `event_log`, `pgSchema('audit')`, or `pgSchema('intelligence')` outside the Intelligence & Automation module;
    - contain the SQL keywords `SAVEPOINT`, `ROLLBACK`, `COMMIT`, `BEGIN`, `SET ROLE`, `SET SESSION AUTHORIZATION` or `set_config`.

    The Intelligence & Automation module (Phase 7) may declare its own tables in `pgSchema('intelligence')` through the handle from the platform index (§3.1.2), but still may not name `event_outbox` or `event_log`.
11. `server/platform/system/index.ts` (`createSystemContext`, `toCompanyId`, `runInTransactionAs`) may be imported only from `server/scripts/**`, `server/platform/**`, the two entry points and test files — never from `server/modules/**` (R2-03).
12. **A port implementation is reachable only through its binding (R3-11).** The implementation of a port a module provides lives in `server/modules/<m>/application/ports/<port>.impl.ts`.
    - Only that module's `index.ts` imports it, and only to pass it to `bind` in `providesPorts`.
    - `index.ts` does not re-export it.
    - No other file imports it — not the module's own routes, subscribers or other application code.

    A humanOnly port's guard therefore cannot be skipped by calling the implementation directly. The boundary scanner checks the import and re-export parts. "Not passed to the module's own routers or subscribers inside `index.ts`" is a review item.
13. **Only `server/platform/config/` reads the environment (RP-02, RB2-01).** No other **non-test** file under `server/` reads the environment, by any route (v0.7: test files — `*.test.ts` and `server/tests/**`, the definition of rule 1a — are exempt, checked by path; `server/platform/testing/**` is platform code and reads configuration only through `server/platform/config/`). The scanner works from an allowlist, not from the literal text `process.env`. Outside `server/platform/config/` it flags:
    - any import or `require` of `process` or `node:process`;
    - any `process[` (computed access) and any `globalThis.process`;
    - any use of the identifier `process` other than `process.<member>` with `<member>` in the allowlist `exit`, `exitCode`, `on`, `once`, `off`, `pid`, `platform`, `argv`, `hrtime`, `uptime`, `memoryUsage`, `nextTick`, `stdout`, `stderr`, `version`, `versions`, `cwd`, `kill`. That catches `process.env`, `const { env } = process` and `const p = process`.

    The entry points may still call `process.exit`, `process.on('SIGTERM', …)` and similar. That includes the entry points, `server/vite.ts` and `server/static.ts`: today's `process.env.NODE_ENV` and `process.env.PORT` reads move into the loaders. The NODE_ENV rule in §4.6 still uses the **literal expression** `process.env.NODE_ENV` inside the config module. esbuild's `define` replaces that exact expression (R1-04), so built bundles still always run as production. Moving the read into the config module changes where the expression sits, not its form; reading NODE_ENV through any alias would break this. Outside `server/`, `drizzle.config.ts`, `script/build.ts` and `vite.config.ts` read only their documented variables.

**Process entry points (v0.7).** `server/index.ts` and `server/worker.ts` are thin calls: the start-up sequences of PS-02 and PS-03 live in `server/platform/process/start-api.ts` (`startApi`) and `start-worker.ts` (`startWorker`), which take **the module registrations as a parameter** (`modules`), the environment (`env`, default: the process environment read inside `config/`) and an injectable `exit`. So nothing under `server/platform/` imports `server/modules/` (rule 8), and a test can start either sequence with a deliberately broken module list and observe one `FATAL` line and `exit(1)` without ending its own process (G0-41(i)). `server/index.ts` also passes a `mountFrontend` function (Vite middleware in development, static files in production), called after the API routes so the frontend catch-all can never shadow `/health`, `/api` or `/portal/v1`. `server/modules/registry.ts` is the **composition root**: the one non-platform file that lists the modules and imports their `index.ts` files; only the two entry points import it.

**Boundary scanner conventions (v0.7).** The scanner (`server/tests/support/`, G0-40) works as the rulings below say; they are part of the rules above.
- **Most specific rule only.** A file that breaks several rules is reported once, under the first of: **12, 11, 1a, 10, 8, 6, 5, 4, 3, 2, 9, 1, 13**.
- **No test-file exemption for rules 2, 8 and 12.** A test file that imports another module's internals, imports `server/modules/` from the platform, or imports a port implementation is a violation like any other.
- **A module file importing `server/modules/registry.ts` is a rule-8 violation** (the registry is the composition root; only the entry points import it).
- **`sql.raw` in module code is a rule-10 violation**: it would send text no tagged template parameterises, which is how the other forbidden SQL keywords could reach the database.
- **Identifier, not text.** The scanner reads TypeScript, so it flags the identifier `process`, not a string that contains the word (the directory name `server/platform/process/` is not a violation).

Rules 4 and 5 read the layering document's dependency directions literally (Application → Domain; Infrastructure → Domain). The Application Layer reaches its repository implementations through the interfaces it is given (dependency injection at the module's `index.ts`), which BACKEND_LAYERING_ARCHITECTURE.md allows ("May call infrastructure implementations through injected interfaces").

### 4.9 Cross-module work: the patterns the platform supports

A state change in one module can cause work in another in three ways:

| Pattern | Direction | How | Consistency | Traceability |
|---|---|---|---|---|
| **Direct call, same transaction** | Downward only (caller is higher) | The caller's use case calls the lower module's public function from that module's `index.ts` and passes its own `uow`. Nesting is refused, so the work joins the caller's transaction (§4.4). The callee calls `deps.adopt(uow)` before it writes, so its entries are checked against its own catalogue (R3-10). Example: D-06's closure use case calling Operational Core's `transitionJobStatus`, which adopts the unit and then writes `job_closed`, a type Operational Core owns | Atomic | The caller's human actor is the actor on every entry; causation is `NULL` |
| **Port, same transaction** | Lower module calls a higher one, with every compile-time import still pointing downward | The lower module defines a port and calls it with its `uow`; the higher module implements it; the composition root wires the two (PS-16) | Atomic | As for a direct call |
| **Event subscriber** | Any | The caller records an event; a subscriber in the other module handles it in the worker (§4.5) | Eventual: the second module's work commits later, separately, and can fail, be retried or be dead-lettered | System actor plus `causation_event_id` / `causation_actor_id` (§4.1) |

**Approval → financial record: decided by D-17** (BACKEND_OPEN_DECISIONS.md, merged into `backend` @ 9500bca). The decision resolves the conflict this specification raised as OQ-16. On one side was BACKEND_DATA_ARCHITECTURE.md (Write Consistency Requirements, Transaction Boundary 2, "How Operational Truth Becomes Financial Truth" step 4). On the other were the earlier subscriber designs in BACKEND_EVENT_ARCHITECTURE.md and BACKEND_SERVICE_ARCHITECTURE.md. D-17 decides:
- Approving a submission and creating its financial records happen in one transaction.
- Review Centre is *lower* than Financial Normalization in the dependency direction (Financial Normalization depends on Submission & Review), so a direct Review Centre → Financial Normalization call would point upward and is forbidden. D-17 uses the **port** pattern instead. Review Centre's public surface defines an `ApprovalEffectsPort`: one handler per submission type, each called with the approval's Unit of Work and approval reference. Financial Normalization implements it. The process entry points wire it in through the module registry. Review Centre never imports Financial Normalization.
- The approval events are still written to the outbox in the same transaction for notifications, the activity feed and reporting. Financial Normalization no longer subscribes to them.

How the Phase 0 port design (PS-16) meets each part of D-17:

| D-17 requirement | Phase 0 mechanism |
|---|---|
| The port belongs to the lower module (Review Centre) | Review Centre's application layer calls `definePort<ApprovalEffectsPort>('review_centre.approvalEffects')` and exports the token and the port's TypeScript interface from `server/modules/review_centre/index.ts`. It lists the token in its `requiresPorts` |
| The higher module (Financial Normalization) implements it without Review Centre importing Financial Normalization | Financial Normalization imports only the token and the interface type from Review Centre's `index.ts` — a downward import (rules 2 and 9). It registers `providesPorts: [bind(approvalEffectsPort, deps => implementation)]`. Nothing in Review Centre names Financial Normalization, so the boundary check would catch it if it did (rule 9) |
| The composition root wires it | `server/index.ts` and `server/worker.ts` pass `modules` to the platform. The port registry matches `requiresPorts` to `providesPorts` and gives Review Centre's factories the implementation through `deps.ports.get(token)` at start-up |
| One transaction | Each handler takes the caller's `uow` as its first argument and writes through `uow.tx`, `uow.audit` and `uow.events`. It cannot open its own unit (nesting is refused, §4.4). If it throws, the whole approval rolls back |
| Records are attributed to the human approver | The handler runs in the approval request's execution context, so its audit entries and outbox events carry the approving user as actor, with `causation_*` `NULL` — they are not system work (§4.1 writer table) |
| No missing implementation at run time | If `review_centre.approvalEffects` has no provider, or two, **both processes refuse to start** and name the port (PS-16; G0-41). An approval can therefore never run against a missing handler |
| Only a human approver can trigger it (R2-B2) | The port is defined `humanOnly`. The platform wrapper refuses any context that is not a live, genuine `user` context with no causation, before the handler runs. The worker cannot obtain the port at all (PS-16) |

Phase 0 builds the generic mechanism only. `ApprovalEffectsPort`'s handlers, signatures and idempotency rules belong to the Phase 4 and Phase 5 specifications.

### 4.10 Binding obligations on later phases

Some of what Phase 0 guarantees holds only if later specifications respect it. Each later phase specification lists the rows below that apply to it, and its gate tests them.

| Phase | Obligation | Source |
|---|---|---|
| Every phase | Grant table privileges to the narrowest role that needs them. Never grant a `financial.*` privilege, or `UPDATE` on an approval-state column, to `ledger_runtime` or `ledger_worker` | §3.1.8a (R2-B1) |
| Every phase | Runtime code, scripts included, connects as a runtime role and never uses the owner URL | §3.5 (R2-09) |
| Phase 5 | Gate attack: as `ledger_worker`, an `INSERT` into each `financial.*` table must be refused with 42501 | §3.1.8a (R2-B1) |
| Every phase | Every insert into a tenant table builds its values with `tenantValues`; every read, update and delete uses `tenantWhere` | §4.2 (R2-08) |
| Every phase | No `*_by` field (`approved_by`, `rejected_by`, `requested_by`, …) is ever filled from causation. It is filled only from `ctx.actor` of a `user` context (or `portal_user`, where the domain says so). `isHumanActor` is never authority on its own | §4.1 (R2-02) |
| Every phase | List the module's audit entry types and event types, with their `jobRequired` flags, in its registration (catalogue); every financially relevant type is `jobRequired` | §4.4 (R2-16) |
| Every phase | Gate-test that each financially relevant action writes its audit entry: a missing `append` is not caught by poisoning | §4.4, PS-12 |
| Phase 4 | `review_centre.approvalEffects` is defined `{ humanOnly: true, roles: ['ceo', 'pm'] }`. Gate attacks: a call from a system or subscriber context, or by a `worker`-role user, is refused and writes nothing | PS-16 (R2-B2, R3-15) |
| Phase 4 | Any worker `INSERT` grant on a review submission table is column-level and excludes `status` and every approval or rejection column. Gate attack: as `ledger_worker`, an `INSERT` naming `status` or `approved_by` is refused with 42501 | §3.1.8a (R3-09) |
| Phase 5 | The approval-effects implementation is reachable only through its `bind` registration: it is not exported from the module's `index.ts`, and not called from the module's own routes or subscribers. Checked by boundary rule 12 and in review | §4.8 (R3-11) |
| Every phase | A migration that creates a function also runs `REVOKE EXECUTE … FROM PUBLIC` on it, and grants `EXECUTE` only to the role that needs it. This is belt and braces: the owner's default privileges already revoke it (R3-17) | §3.5 |
| Every phase | No backend secret, and no backend variable name, ever goes in any `client/.env*` file (R3-17) | §4.6 |
| Every phase | No `SECURITY DEFINER` function owned by the owner or a superuser is ever executable by a runtime role (RB2-07) | §3.5 |
| Every phase | **A database function a runtime role can execute must not call `set_config` or `SET`, or touch `app.company_id`.** Neither the statement denylist nor the pre-COMMIT check sees a function that changes a setting and restores it (§4.4). The migration review checks every function a migration creates for this (extends RB2-07). The unit's own settings are made only by the platform's opening statement (§4.4) | §4.4 |
| Every phase | **Nothing reads configuration from `process.env` after start-up**, and a child process is given an **explicit minimal environment built from typed configuration**, never the parent's (`process.env` spread or inherited). The start-up loaders are the only readers (rule 13); the environment is hardened after them (PS-02) | §4.6, §4.8 |
| Every phase | **The `FATAL` line before exit.** A `FATAL` logged before `process.exit(1)` reaches standard output: the process logger sets no destination (`server/platform/logging/logger.ts`), so pino's default applies, an asynchronous `sonic-boom` on file descriptor 1, which pino flushes from its on-exit hook (`flushSync` on process `exit`). Nothing is guaranteed on `SIGKILL` or a hard crash, and a transport or worker-thread destination must re-establish this. `server/platform/process/crash-handlers.test.ts` spawns a process and shows the line arriving on stdout | §4.7 |
| Every phase | Each audit entry and event type has exactly one owning module; shared domain types name their owner | §4.4 (R3-10) |
| Phases 4 and 5 | Each approval-effects handler checks, inside `uow.tx`, that the approval reference is for a submission that is `approved` in this transaction with `approved_by` equal to the acting user, before creating anything | PS-16 (R2-B2) |
| Every phase | Event payloads carry identifiers and operational metadata, never financial amounts (OQ-07). Besides keeping the event log free of sensitive fields, this keeps amounts away from any surface that reads events: `event_log` is readable by `ledger_runtime`, and a future worker-facing or activity endpoint could otherwise expose them (Invariant 26) | §3.4, §7.3 |
| Every phase | Every path parameter is a UUID, and no path carries personal data or financial values | §4.7 (R2-13) |
| Phase 1 | The D-15 provisioning script records the operator's identity (an operator name or ID supplied on the command line, and the host account) in the audit entry's `metadata`. It connects as `ledger_app`, never with the owner URL | §3.5; OQ-14 |
| Phase 2 | Close the tenant-suspension window: a token must not stay usable for up to 15 minutes after its tenant is suspended or terminated (OQ-12) | PS-10 |
| Phase 2 | On approval and other authority-bearing paths, re-load the actor's current role and active status from `identity`, and do not trust the token's `role` claim alone | §4.1 |
| Phase 2 | The refresh-token cookie is `HttpOnly`, `Secure` and `SameSite=Strict`, with its `Path` limited to the refresh route; the refresh endpoint checks `Origin` | BACKEND_AUTH_ARCHITECTURE.md, Token Storage |
| Every phase that locks rows | **No code takes a plain `FOR UPDATE` on a row that a foreign key can reference, changes such a referenced key, or deletes such a row.** Lock with `FOR NO KEY UPDATE` or `FOR SHARE`. Every foreign-key check takes `FOR KEY SHARE` on the referenced row, which conflicts with `FOR UPDATE` (and so with a delete and a key change) and with no other row lock; while the rule holds, the foreign-key check of an insert or update never waits for a row lock and cannot close a deadlock cycle. A later maintenance job that must delete such rows says in its specification why it cannot deadlock (v0.8 draft) | Phase 1 §4.2; PostgreSQL row-level locks |
| Phases 4a and 5 | Name a detection path for a dead-lettered event whose subscribers have effects (for example stock-level updates), so a dead letter is never a silent gap | §4.5; BACKEND_OBSERVABILITY_ARCHITECTURE.md, Principle 3 |
| Phase 9 | TLS with full certificate verification (`sslmode=verify-full`) on every non-local database URL | §4.6 |
| Phase 9 | **Deployment order and restart policy:** `npm run db:migrate`, then the API and the worker start. A refusal exit (the role check, a missing migration, a `ConfigError`) must not become a hot restart loop: the deployment sets a restart back-off. Alert on repeated worker releases of the same event (`OUTBOX_MAX_INFRA_RELEASES`, PS-18), which signal a permanent fault that looks like infrastructure | §3.5, PS-18 |
| Phase 9 | **Deployment checklist:** `VITEST` is not set in any deployment's environment (the loaders refuse it in production, §4.6; the checklist confirms it); G0-01's `VITEST=1` step is run at the gate | §4.6 |
| Phase 9, and before deploying to Replit | **Deployment check: no runtime role owns anything** (§3.5). Run `SELECT r.rolname, d.datname, s.classid::regclass, count(*) FROM pg_shdepend s JOIN pg_roles r ON r.oid = s.refobjid LEFT JOIN pg_database d ON d.oid = s.dbid WHERE s.refclassid = 'pg_authid'::regclass AND s.deptype = 'o' AND r.rolname IN ('ledger_app','ledger_worker','ledger_runtime') GROUP BY 1,2,3;` No rows is good | §3.5 |
| Phase 9 | `idle_in_transaction_session_timeout` and `statement_timeout` for `ledger_worker` (and reviewed for `ledger_app`) | PS-18 |
| Phase 9 | Graceful shutdown ends the password threads and answers waiting callers | §4.11.3 |
| Phase 9 | Row Level Security on every tenant table, with `FORCE ROW LEVEL SECURITY`, reading `app.company_id` | §4.2 |
| Phase 9 | HSTS; a Content Security Policy for the frontend; rate limits (D-10); signing-key rotation with `kid` | §6.2, §4.3 |
| Phase 9 | Requeue and archival tooling that follows the §4.5 rules (OQ-10) | §4.5 (R2-17) |
| Phase 9 | The production deployment's Secrets never contain `LEDGER_MIGRATION_DATABASE_URL`, `LEDGER_MIGRATION_DATABASE_URL_TEST` or any `_TEST` URL. Production migrations run from a one-off Shell session with the owner URL supplied only there (RB2-07) | §3.5, §4.6 |
| Phase 9 | **Worker deployment on Replit (RP-06).** Replit's `autoscale` deployment serves requests and scales to zero, so it cannot host the long-running worker. Phase 9 adds a separate always-on deployment for `npm run start:worker` (a Reserved VM or background-worker deployment) that shares the production database. It also creates the four roles in the Replit **production** database, with its own Secrets (the `LEDGER_*` variables and the JWT keys); roles are per server, and the production database is not `heliumdb`. **Until both are in place, the "The-Ledger-main" project is not published** (OQ-19, PM ruling). Merging `backend` into `main` is not blocked, because the workspace run uses `npm run dev`, which falls back to frontend-only mode | §2.5, §3.5, OQ-19 |
| Phase 9 | If client address or protocol is needed (rate limiting), set `trust proxy` to Replit's single proxy hop, never `true` | §4.7 (RP-07) |
| Phase 9 | The frontend CSP allows Replit's webview origin in development, or applies in production only | §6.2 (RP-07) |

### 4.11 Phase 2 additions

Source: `PHASE-2-identity.md` §1.5, §4, §5, §6 (its additions PA2-01 to PA2-11). Phase 2 §11 gives the order of the commits (P1 to P6, H1); this section says what the platform does. None of it was in the merged code when it was written. Member names that neither document gives are the platform engineer's to choose. Text that depends on an owner question carries its number.

#### 4.11.1 The `sid` claim

The platform access token carries `sid`, the session's id (a UUID). The portal token carries it too and is refused without it (D-59). The claims schema of §4.3 is not strict, so today an unknown claim is **silently dropped**, and the signer writes only the claims it names: both must add `sid`. At commit P2 it is optional in the schema and the signer. From P5 it is required, and a token without it is `401 UNAUTHENTICATED`.

#### 4.11.2 `APP_ORIGIN`

| | Rule |
|---|---|
| Form | An exact origin: `https://host[:port]`, or `http://` for `localhost` and `127.0.0.1`. No path, query or trailing slash. **The value must equal its own parsed origin, `new URL(v).origin === v`**, so an upper-case host or an explicit default port (`:443`) is refused at start-up and does not refuse every login |
| API | **Required in full mode.** It is **not** one of the backend variables that choose the mode (§4.6): set alone, the API still starts frontend-only and does not read it |
| Worker | **Required** |
| Script | Not read |
| Failure | `ConfigError` naming the variable, never its value |
| Use | Inside the platform only, by the `Origin` check (§4.11.4) and the link builder (§4.11.3). No module is given it |

Every existing full-mode environment stops at start-up until it is set: the Replit Secrets (a step for the owner or PM), local `.env` files and the test harness. `.env.example` gains it.

#### 4.11.3 Capabilities

A registration may declare `capabilities: ('auth' | 'email' | 'portal_auth')[]`. The platform holds the list of module names allowed each: `auth` is `identity` only, `portal_auth` is `portal` only, and `email` is `identity` and `portal` (D-59). A module outside the list that declares one is a `RegistryError` at start-up. A member is set on `ModuleDeps` only for a module that declared it, and no other module sees one.

`buildRegistries` today receives no keys, origin or e-mail transport, and the gate harness calls it directly. It takes them as **optional** inputs; a required one that is missing stops start-up with one `FATAL` line. A script runtime checks the declaration (the scripts open `identityModule`) and builds **no** member.

**A missing input is fatal only in a process that builds what uses it.** `identityModule` is the same registration in every process.

| Input of `buildRegistries` | API | Worker | Script |
|---|---|---|---|
| Token keys (`auth`) | required if declared | not needed | not needed |
| Two-factor keys (`auth`) | required if declared | not needed | not needed |
| Portal token key (`portal_auth`) | required if declared | not needed | not needed |
| Origin and transport (`email`) | required if declared | required if declared | not needed |
| Origin for a route's `origin` | required if declared | not needed | not needed |

Two checks run in all three, because they read only the registration: the allowlist, and "a public route at or under `/auth` declares `origin`" (§4.11.4). An unconfigured e-mail provider is **not** a missing input: the no-provider transport satisfies it (OQ2-07).

| | API | Worker | Script |
|---|---|---|---|
| `deps.auth` | built | absent | absent |
| `deps.portalAuth` | built | absent | absent |
| `deps.email` | built | built | absent |

**`deps.auth`** does seven things and nothing else: (a) runs a unit with no company; (b) creates a context for a company id, as a system actor; (c) creates a context for a user whose password or token the module has just verified; (d) signs a platform access token; (e) encrypts and decrypts two-factor secrets (§4.11.8), without ever giving the module the key; (f) `runForSend`, below; (g) `passwords`, below (commit P3d). A context from (b) or (c) is genuine but is **not** a script-runtime context (`isScriptRuntimeContext` is false), and dies as §4.1 requires.

**`deps.portalAuth`** (D-59) is the portal's own, and holds nothing of the staff's: it runs a unit with no company; creates a system context for a company (component `platform.portalAuth`); creates a `portal_user` context for a verified portal account; signs a portal access token; and gives `passwords`, the queue of (g) limited to **5 places** for the portal, waiting or working, held as long as the turn is (above that, `SERVICE_BUSY`). No member of it signs a platform token, makes a staff user's context or opens a two-factor secret, and `deps.auth` has none that does the portal's. Its contexts end as (b) and (c) do.

**When those contexts end.** (b) and (c) take the request. They copy its `requestId`, which the audit entries of sign-in, sign-out, password set and token reuse need, and the context expires when the response finishes or closes, as PS-10's does. The system context of PS-10's `check` (§4.11.5) expires when its unit closes. A platform test beside the source proves each (P3a and P5).

**(f) `runForSend(req, user, work)`** (D-22) takes what (c) takes and a function, and calls `work(ctx)` with a context for that user which **does not end with the response**. It copies `requestId` at the call, may be called after the response has closed, and lasts until the promise `work` returned settles, **at most 30 seconds**; after that it refuses as any expired context does. It exists for one use: sending a sign-in code and writing what follows (a send of at most 10 seconds, then one unit, which may wait for a connection, then for locks, at most 5 seconds each, then run its statements). The type is defined at P2 and built at P3a, whose platform test shows that a unit works after the response has closed, and is refused after the work settles and after 30 seconds.

**The unit with no company** is its own path, not `run()`. It takes a connection that has passed the role self-check, runs `BEGIN` without setting `app.company_id`, applies the API lock timeout and the statement guard, and hands over the guarded `tx` alone: no context, audit, events or `adopt`. It cannot be opened inside a unit, and no unit can be opened inside it (`NestedUnitOfWorkError`). **It has the protections of `run()`** (`db/unit-of-work.ts`), in code shared with `run()`, not copied:

- the handle refuses use once the work settles, on success and failure, before `COMMIT` or `ROLLBACK` is sent;
- a poisoned unit cannot commit;
- before `COMMIT`, one statement checks that it is the same transaction and the same role, and that `app.company_id` is unset (`NULL` or `''`);
- a `COMMIT` that reports `ROLLBACK`, and the `25P02` of that check, are errors. Without this, a failed attempt count that the module catches ends in a silent rollback and a password guess goes uncounted.

**`deps.email`** is `isConfigured(): boolean` and `send({ kind: 'invitation' | 'reset' | 'two_factor' | 'portal_invitation' | 'portal_reset', to, token }): Promise<void>`. A module sends only its own kinds (Identity the first three and the sign-in code, the portal the last two); any other is refused and nothing is handed over (D-59). A portal link is `<APP_ORIGIN>/portal/set-password#token=<token>`. It is not a port. Inside the platform it is a link builder over a **transport**, `send({ kind, to, link })`, which the entry points and tests can inject. The link is `<APP_ORIGIN>/set-password#token=<token>`, or `<APP_ORIGIN>/two-factor#token=<token>` for `two_factor`, built from configuration and never from a request. `send` gives up after **30 seconds**. **Every failure leaves it as one fixed error, `EmailDeliveryError`, "E-mail delivery failed"**: a transport's throw, rejection or timeout, and a failure to build the link. It has no `cause` and copies no `name`, `code`, message or property, because a generic error's message reaches the log and `event_outbox.last_error`. A transport promise abandoned at the timeout has its later rejection caught. Nothing logs the address, the token or the link. **The provider is Resend (D-57).** It is switched on by `RESEND_API_KEY` and `EMAIL_FROM` (§4.6); without them, and on a database whose name ends in `_test`, the transport is the no-provider one and `isConfigured()` is false. **A database name ending in `_test` is reserved for tests:** a real installation must not be named so, because it would send nothing.

**The Resend transport** (`server/platform/email/resend-transport.ts`) uses Node's `fetch`, no package: `POST https://api.resend.com/emails`, `Authorization: Bearer <key>`, JSON `from`, `to` (one address), `subject`, `text`; no HTML; redirects are an error. A recipient that is not one plain address, by the same rule as `EMAIL_FROM`'s, is refused before the transport is called. The address is a constant that no variable changes, and under Vitest a request to it is refused before it is made. It aborts its own request after 9 s for a code and 28 s for a link. **Refused:** 400, 401, 403, 404, 405, 422, 429, and a failure that is surely from before the request left (name not found, connection refused). **Unknown:** every other status, a time-out, a broken connection. A 2xx is a success, whatever its body. No idempotency key: each retry of a link carries a new token, and a code is sent once. A failed send writes one `WARN` line with a code of the platform's own, and the HTTP status where the service answered (a time-out or a failed connection has none) (`daily_limit`, `monthly_limit`, `rate_limit`, `quota`, `key_rejected`, `not_allowed`, `limit`, `rejected`, `service_error`, `timeout`, `unreachable`, `connection`, `test_run`), never a word of the service's answer.

**The link messages.** The transport composes them; the message handed to it holds the link alone. Text: the first line, the link on its own line, "The link lasts N and works once. Nobody will ever ask you to send it to them.", the last line, with a blank line between.

| Kind | Subject | First line | N | Last line |
|---|---|---|---|---|
| `invitation` | Set your password for The Ledger | You have been invited to The Ledger. Open this link to set your password: | 72 hours | If you did not expect this, ignore this message. |
| `reset` | Reset your password for The Ledger | Open this link to set a new password for The Ledger: | 1 hour | If you did not ask for this, ignore this message. Your password has not changed. |
| `two_factor` | Set up two-step sign-in for The Ledger | Open this link to set up two-step sign-in for The Ledger: | 1 hour | If you did not expect this, do not open the link. Use Forgot password on the sign-in page. |
| `portal_invitation` | Set your password for The Ledger client portal | You have been invited to The Ledger client portal. Open this link to set your password: | 72 hours | If you did not expect this, ignore this message. |
| `portal_reset` | Reset your password for The Ledger client portal | Open this link to set a new password for The Ledger client portal: | 1 hour | If you did not ask for this, ignore this message. Your password has not changed. |

The lifetimes are Phase 2's (§4.7); a change there changes these words.

**The sign-in code (D-22).** `send` also takes `{ kind: 'sign_in_code', to, code }`, `code` being six digits. The platform builds a fixed `subject`, without the code, and a fixed `text`: the code, that it lasts 10 minutes, "Type it only into the sign-in screen. Nobody will ever ask you to send it or read it to them.", and "If you did not try to sign in, use Forgot password on the sign-in page." No link, company or person's name. The transport receives `{ kind, to, code, subject, text }`. This kind gives up after **10 seconds**.

**Refused or unknown.** `EmailDeliveryError` has one property from the platform, `refused: boolean`. It is `true` only when nothing was accepted: the transport threw the platform's exported `EmailRefused`, which it does only on the service's definite refusal or when it could not send at all, or the message could not be built. A timeout and every other failure give `false`. Nothing else crosses from the transport. The platform's test of this error covers both.

**(g) `passwords`** (PA2-12, commit P3d) hashes and compares passwords in Node `worker_threads`, so that the API's main thread stays free. No package. It owns **the queue** and the threads; no other code does password work in the API.

| Member | Contract |
|---|---|
| `withTurn(req, work)` | Waits for a turn, calls `work(turn)`, answers what it answers, and **releases the turn in its own `finally`**: a caller cannot leak it. A full queue, a wait too long or no working thread: the platform's `503 SERVICE_BUSY`, `Retry-After: 5`, and `work` is not called |
| `turn.compare(password, hash \| null)` | `true` only for a match. `null` compares against the platform's decoy, a cost-12 hash, and answers `false`, so an unknown account takes the same time |
| `turn.hash(password)` | A cost-12 bcrypt hash |

A turn does **one** `compare` or `hash`. A second call, or one after the turn ended, throws and starts no job. Once a job has started, the turn ends only when the job does; with none started, it ends when `work` settles or throws. **A turn has a ceiling of 30 seconds** from when it was given: then no job can start, `withTurn` answers `SERVICE_BUSY` with one `WARN` line, and the turn is released at once, or when its running job ends. Without it, two callers waiting on a dead database connection would stop all password work until a restart. **A waiter whose response has closed leaves the queue:** `work` is not called, so nothing is counted, and `withTurn` rejects with a platform error that the error handler does not log and does not answer. `req` is `undefined` only where the caller has none (Phase 2 §4.12 through its port); such a waiter is not dropped.

- **Threads:** 2, or 1 when `os.availableParallelism()` is 1. `PASSWORD_THREADS`, optional, an integer from 1 to 4, overrides it; anything else is a `ConfigError` naming the variable. One job per thread at a time.
- **Queue,** first come first served. At start-up every thread hashes once, all at once, which also makes the decoy; `t` is the slowest. **Waiting places** = the larger of 20 and 8 s × threads / `t`, rounded down. **Longest wait** = the larger of 10 s and 25 × `t` / threads. The 2 s of margin cover the database units a turn spans. If it is over 10 s, one `WARN password_threads_slow` line; slowness never refuses start-up.
- **The thread file** is a plain CommonJS file, `password-worker.cjs`, beside the module that starts it, found by `typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url))`; `script/build.ts` gains a second esbuild entry, `dist/password-worker.cjs`, with `bcryptjs` bundled in. It requires `node:worker_threads` and `bcryptjs` and nothing else. `npm run check` does not type-check it, so it stays tiny and has its own test, which also reads its `require`s.
- **Threads start with `env: {}`**, so no secret is copied into them, and their output is discarded. A password goes to a thread in the message and nowhere else: never a log line or an error. A thread answers a job id and a result, or that it failed, with no text.
- **Failure.** A job has 10 seconds. A thread that hangs, errors or exits fails its job, is ended and is replaced (at most one attempt a second while that fails); one `WARN password_thread_failed` line, with no detail. The request answers `503`. **Only the boolean `true` for that job is a match.**
- **Start-up.** The API starts the threads before it listens, when a registered module declares `auth` or `portal_auth`, and refuses to start (`FATAL`) if none starts or hashes. An idle thread is `unref`ed, a busy one `ref`ed. There is no shutdown hook: idle threads end with the process. Ending busy ones belongs to Phase 9's graceful shutdown. The worker process and scripts start none.
- **Test seam.** `buildRegistries` takes an optional `passwordEngine`: `{ hash, compare, threads, hashMs }`, run in-process in place of the threads, with the same queue. The API entry point passes none. The platform engineer chooses how the pool is started; a test that gives no engine and starts nothing gets the threads at first use.

#### 4.11.4 The cookie and `Origin` rules

For public routes at or under `/api/v1/auth` (Phase 2 §6) and `/portal/v1/auth` (Phase 6a). Both rules are the platform's: `APP_ORIGIN` never reaches a module.

**`Origin` is declared on the route.** `PublicRoute` (§4.8) gains an optional field, `origin: 'required' | 'same_if_sent'`, which the platform enforces **before the handler runs and after the body parse** (which already precedes every public route). The value is compared exactly with `APP_ORIGIN`.

| `origin` | A request with no `Origin` | With a different one | Routes (Phase 2 §6) |
|---|---|---|---|
| `required` | refused | refused | login, `login/code`, `login/code/resend`, `two-factor/setup`, `two-factor/setup/confirm`, refresh, logout |
| `same_if_sent` | accepted | refused | the two password-reset routes |
| not declared | no check | no check | none at or under `/api/v1/auth` or `/portal/v1/auth` |

A refusal is `403 FORBIDDEN`; the handler never runs, so nothing is written or counted. **`buildRegistries` refuses (`RegistryError`) a public route on either surface whose path is `/auth` or is under `/auth/` and declares no `origin`** (D-59). It also refuses a public portal route anywhere else: it would have neither an account check nor an origin rule. Like the inputs of §4.11.3, the origin is an optional input of `buildRegistries`: in the API, a route that declares the field without it stops start-up with one `FATAL` line (the table of §4.11.3). After the check comes the handler's shape and length validation.

**Each surface has its refresh cookie, read, written and cleared by three platform functions**, exported from the platform index; the platform engineer names them. The portal's (D-59) is `ledger_portal_refresh` with `Path=/portal/v1/auth/refresh`, otherwise as below; its functions are named `...PortalRefreshCookie`. The staff's: The name `ledger_refresh`, the attributes and the duplicate rule are inside them, so a module cannot vary them.

- **Reading:** a request carrying **more than one** cookie of that name is treated as carrying none.
- **Writing:** `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth/refresh`, `Max-Age` to the token's expiry, **no** `Domain`. `Secure` is explicit (§6.2).
- **Clearing:** an empty value with `Max-Age=0`; the other attributes are the same.

#### 4.11.5 The `platform.userAuthority` port

Defined by the platform (`registry/platform-ports.ts`, exported from the platform index), implemented by Identity. It is **not** `humanOnly`: that wrapper applies to every method (PS-16), and the first method runs for the platform, before the request is admitted.

| Method | Contract |
|---|---|
| `check(uow, userId, sessionId)` | **One statement** joining the user, the role and the session: status, role, whether the session is live, and the session's `tenant_lifecycle_version`. A session that does not belong to that user in the unit's company is unknown. No lock, no cache |
| `lockAndConfirm(uow, roles)` | Inside a caller's unit: lock the **acting** user's row `FOR NO KEY UPDATE`, then confirm the user is `active`, holds one of `roles`, and still has the role the unit's context carries (added in the Phase 3 reviews). Otherwise it throws the platform's `ForbiddenError`. It refuses, the same way, an actor that is not a user, and a context with causation. **Every refusal poisons the unit** (below) |

**A refusal poisons the unit.** The port is not `humanOnly`, so it does not get that wrapper's poisoning (`registry/ports.ts`). The platform's wrapper for **this port** does it instead: when `lockAndConfirm` refuses, the unit can no longer commit. A caller that catches the `ForbiddenError` and returns normally still commits nothing, and `runInTransaction` rejects with a `ForbiddenError`, so the answer stays `403`. P5 adds a poison kind of its own, whose rejection is the `ForbiddenError`: the existing `human` kind would reject with `HumanActorRequiredError`, a `500`. Any other failure of `lockAndConfirm` (a failed query, say) poisons the unit too, since nobody was confirmed: if it is caught, the unit rejects with `UnitOfWorkIntegrityError`.

**An unsettled call.** A `lockAndConfirm` that was not awaited could let the unit commit before its refusal is known. The unit therefore **refuses to commit while such a call is unsettled**: it rolls back and `runInTransaction` rejects with `UnitOfWorkIntegrityError`. The same wrapper does this, from P5, which tests both this and the caught refusal. **Unsettled is judged at the moment the work settles**, even if the call would have finished before `COMMIT`. The wrapper also attaches its own handler to the call's promise: without one, a later rejection reaches `crash-handlers.ts` and ends the process.

**PS-10 from P5.** After the token and the tenant status check, the platform opens a short unit under a **system** context for the token's company, as the status lookup does (PA-02), and calls `check` with the token's `sub` and `sid`. It builds the request's user context only after every check has passed. That system context's component is **`platform.userAuthority`**, as the status lookup's is `platform.tenantStatus`. **The check fails closed**, in this order:

1. No provider, or **any failed read**, is `500 INTERNAL_ERROR`, wrapped as `TenantStatusLookupError` wraps the status lookup, so that a `55P03` does not become `503`; only a wait for a free connection that ran out (`PoolBusyError`) is `503 SERVICE_BUSY` (row 34). The unit has a statement timeout of **2 seconds**, as the status lookup's.
2. A user who is missing or not `active` (so an `invited` user is refused too), or a session that is unknown, revoked or expired, is `401 UNAUTHENTICATED`.
3. Then, if the session's version or the company's is not an integer: `500`.
4. A session version **lower** than the company's is `401 UNAUTHENTICATED` (a higher one is not: the cache may be behind).
5. A role that differs from the token's is `401 TOKEN_EXPIRED`, so the client refreshes.

Each `401` carries the `WWW-Authenticate` value of any refused token. On a refusal no user context is built and no handler runs.

**Portal requests (D-59).** The port `platform.portalAuthority`, implemented by the portal, has one method, `check(uow, accountId, sessionId)`, answering the account's `clientId` and the session's liveness and `lifecycle_version`, or `null` for no account. PS-11 calls it on every request as above (system context, component `platform.portalAuthority`, 2 seconds, no cache) and fails closed: no provider or a failed read is `500` (`503` for a full pool); another client than the token's, or a session that is unknown, not live or older than the company's version, is the same `401` as an ended staff session. The port is optional: **an API with portal routers and no provider does not start**. The request limit, held in the process, counts twice, each 60 in a minute and above that `429 RATE_LIMITED` with `Retry-After`. Before the check, synchronously, every request counts against its session (company, account and `sid`), so one session, live or ended, sending one at a time or together, opens at most 60 checks a minute on the pool it shares with staff. After the check, only a request that passes counts against its account, so an ended session cannot use up the account's allowance. An account already over its limit is answered `429` before the check is made and before its session is counted.

**The session id.** PS-10 also makes the checked `sid` available to the route handler, beside the user context (`deps.sessionIdOf(req)`, which throws on a public route; PS-11 gives the portal's the same way). The execution context does not carry it, and no module reads it from the token.

**The company's version** comes from the status port, which gains `getStatusAndVersion(uow)`, answering `{ status, lifecycleVersion }` from one row, or `null` for no company. The API's status lookup and cache (PA-02) call it and keep both, so the check costs no further query; `CheckTenant` hands the version to PS-10. The worker's subscriber status policy keeps `getStatus`.

**Stages.** `planPorts` today refuses a provided port that no module requires, and every required port must be provided. So the optional state needs an exception in that code **which names this one token** (there is no general "optional provider" flag; §4.11.9 is the other direction, an optional requirement), and an accessor that can find nothing.

| From | `platform.userAuthority` | `sid` | `getStatusAndVersion` |
|---|---|---|---|
| P2 | Optional platform port: a provider is allowed though nothing requires it, and no provider is not refused | optional | optional |
| P5 | Still optional at start-up; PS-10 calls it and answers `500` with no provider | required | required |
| P6 | **Required** by the platform in the API and the worker, listed after the status port, so a missing status port is still the one named. The optional state is removed | required | required |

A module that lists the port in `requiresPorts` (the tenant module from commit T4) needs a provider from then on, whatever the stage.

#### 4.11.6 Script additions

- **A view of a unit for another module.** The script runtime can turn its unit into one bound to another of the modules it was opened with, as `deps.adopt` does for a module; a module it was not opened with is refused. The tenant script opens `[tenantModule, identityModule]`, and without this Identity's writes would be refused as another module's.
- **A hidden prompt**, exported from `platform/system`, used by both scripts. At a terminal it writes the question to stderr and reads one line with the typing hidden. When standard input is not a terminal it asks nothing and reads one line per value, in order. A line is at most 1,024 characters; an end of input or an empty line is a validation error. No value is ever echoed or logged. The process's standard input comes from a helper in `server/platform/config/`, exported through `platform/system` as `forgetScriptDatabaseUrl` is, because rule 13 lets no other code name `process.stdin`, and its list of allowed members does not change; the script wrappers pass it to `run`. The prompt restores the terminal and releases standard input when it finishes, on success or failure, because the script wrapper sets `process.exitCode` and waits for the process to end by itself.
- **One more name on the command line's allowlist:** `LEDGER_TEST_SECOND_COMPANY` (Phase 1 §5.4, UC-01). It is not a secret, and the loader does not read it: `run` reads it from `io.env`, and UC-01 honours it only against a database ending in `_test`. A script needs no two-factor key and its environment keeps none.
- **`npm run -s`.** Without `-s`, npm prints the whole command line, option values included. Every operator instruction uses `npm run -s <script> -- …`. The shell's own history still holds the line, so personal data is never an option (Phase 2 §5.8).

#### 4.11.7 Gate changes (commit H1)

| Where | Change |
|---|---|
| `server/tests/support/probe-modules.ts` | An authority stub, added separately from the status stub, each only when no module provides that port. The stub cannot see the token: the token factories use one fixed `sid` for each role; `check` answers that role, `active`, a live session and the lifecycle version `Number.MAX_SAFE_INTEGER` (an integer: `Infinity` would answer `500`); an unknown `sid` is not live; `lockAndConfirm` accepts the role in the context. No state |
| `g0-00-harness.test.ts:203` | A module list that provides the status port alone now gets the authority stub beside it |
| `token-cases.ts`, `keys.ts`, `companies.ts`; `g0-31-35-tokens.test.ts:96` | `sid` in the signed claims and in the baseline's claim list (G0-32) |
| `test-env.ts`, `config-cases.ts` | `APP_ORIGIN` in every API and worker environment, refusal cases that expect an exact list of variables included (`g036worker`); `TWO_FACTOR_KEYS`, a fixed test value, in every API environment |
| `probe-modules.ts`, `phase1/status-binding.ts`, `phase1/faulty-port.ts` (faults and counts both methods), `g0-00-harness.test.ts:201`, `g1-00-harness.test.ts:104`, `g1-73-script-catalogue.test.ts:126` | `getStatusAndVersion` on every status binding |
| The controls of `g1-60` and `g1-77(f)` | An authority binding |

The assertions of `G0-41` still hold: the only port that may be provided unrequired is this one, until P6. The new behaviour is tested by Phase 2's gate (its §9), not by new Phase 0 rows.

`bcryptjs` enters the dependencies at P1: exactly **3.0.3**, no range, which ships its own type definitions, so no `@types` package (D-21, the owner's approval).

#### 4.11.8 The two-factor key (PA2-11, commit P3a)

| | Rule |
|---|---|
| Variable | `TWO_FACTOR_KEYS`: one or more `<key id>:<key>` entries, comma-separated. **The first is the current key**, used to encrypt; every entry can decrypt |
| Form | Key id `[A-Za-z0-9_-]{1,32}`, unique in the list. Key: base64 or base64url of **exactly 32 bytes**, generated at random, different from `PORTAL_JWT_SECRET` and not contained in a JWT key |
| Who | **Required in full mode in the API.** Like `APP_ORIGIN` it is not one of the variables that choose the mode. The worker and the scripts do not read it |
| Failure | `ConfigError` naming the variable, never any part of its value |
| Never | Logged, sent to a client, or given to a module. It is added to `hardenEnvironment`, to the backend variable names the `client/.env*` scan refuses, and to `.env.example` with a value that fails validation. A `VITE_` name containing it is refused by the existing `KEY` pattern |
| Where kept | Outside the database, one per installation, backed up apart from the database backups (BACKEND_MULTITENANCY_ARCHITECTURE.md, Running an Instance). **A lost key makes every enrolment unreadable**: everyone sets two-factor sign-in up again |

**The box.** `deps.auth` offers `seal(plaintext, aad) → { keyId, nonce, ciphertext }` and `open({ keyId, nonce, ciphertext }, aad) → plaintext`: AES-256-GCM with `node:crypto`, a random 12-byte nonce for every seal, the authentication tag kept with the ciphertext, and `aad` authenticated but not stored. An unknown key id, a wrong tag or a wrong `aad` throws one fixed error with no input in it. The request answers `500`; it is never treated as "not set up".

**Replacing the key.** Add the new entry **first**, keep the old one, and restart the API: new secrets use the new key, and the module re-encrypts an old one at that user's next correct code. Remove the old entry only when no row names it (Phase 2 §5.11). If a key may have leaked, do not wait: add the new key and have every enrolment reset (Phase 2 §5.11).

#### 4.11.9 Optional requirements (PA2-10, commit P2)

Today every port a module requires must be provided, or start-up fails (PS-16). Identity asks two later modules what an archived person still holds (Phase 2 §4.14), and must start before they exist. So:

- `ModuleRegistration` gains `optionalPorts?: PortToken[]`, and `Ports` gains `find(token)`, which answers the implementation or `undefined`, for a token the module lists in `optionalPorts` **or in `requiresPorts`** (so a module that makes a port required keeps one call). It works when `get` works.
- A token in `optionalPorts` may have no provider, and a provider of a token listed **only** in `optionalPorts` is not "provided but not required". A provider for it is allowed and is wrapped as any port is (`humanOnly` and `roles` included). Two providers are still refused.
- A token listed in both `requiresPorts` and `optionalPorts` is a `RegistryError`.
- Ordering and cycle rules treat a provided optional port as any other.

The module that asks decides when an optional requirement becomes required, through an option of its factory, as `requireApprovalEffects` does in Phase 4.

---

## 5. USE CASES (PLATFORM SERVICES)

Phase 0 has no business use cases, so no role or PM-scope authorisation applies here. For each platform service this section gives the template's columns: inputs, who calls it, the invariants it checks, the records it writes, its audit entry, its events and its transaction boundary. The transaction rules come from BACKEND_DATA_ARCHITECTURE.md, Transaction Boundaries and Write Consistency Requirements: a state change, its audit entry and its outbox event commit together in one transaction, or not at all.

### 5.1 Summary

Each platform service below is headed and cited by its PS-nn ID only. Its subsection has no separate §5 number, so the two numbering systems can no longer drift apart (R3-05).

| ID | Service | Called by | Writes | Transaction |
|---|---|---|---|---|
| PS-01 | Configuration and start-up mode | Both process entry points | — | none |
| PS-02 | API process start-up (`server/index.ts`) | `npm run dev`, `npm start` | — | none |
| PS-03 | Worker process start-up (`server/worker.ts`) | `npm run dev:worker`, `npm run start:worker` | — | none |
| PS-04 | Request pipeline (`createApiApp`) | PS-02; gate tests | — | none |
| PS-05 | Request ID and request context | every request | response header | none |
| PS-06 | Request logger | API, portal and health requests | one log line | none |
| PS-07 | API error handler and not-found handler | API, portal and health routers | one log line, error response | none |
| PS-08 | Health check | `GET /health` | — | none (one read) |
| PS-09 | JWT utilities | PS-10, PS-11; Phase 2 and 6a login | — | none |
| PS-10 | Platform-token middleware | every `/api/v1` request except listed public routes | request context | none |
| PS-11 | Portal-token middleware | every `/portal/v1` request | request context | none |
| PS-12 | `runInTransaction` (Unit of Work) | every Application Layer use case; the worker | whatever the work writes | **opens and owns** one transaction |
| PS-13 | `AuditWriter.append` | use cases and subscribers, through `uow.audit` | T-1 row | the caller's (PS-12) |
| PS-14 | `OutboxWriter.record` | use cases and subscribers, through `uow.events` | T-2 row | the caller's (PS-12) |
| PS-15 | Subscriber registry | both entry points at start-up | — | none |
| PS-16 | Port registry (typed cross-module ports) | both entry points at start-up | — | none |
| PS-17 | Outbox worker — claim | worker loop | T-2 status | one short transaction |
| PS-18 | Outbox worker — deliver one event | worker loop | subscriber writes, T-2, T-3 | one per subscriber, plus one to finish |
| PS-19 | Outbox worker — record a failed attempt | PS-18 | T-2 | one short transaction |
| PS-20 | Outbox worker — stale-lock recovery | worker loop | T-2 | one statement |
| PS-21 | Migration runner | `npm run db:migrate`, test harness | schemas, tables, grants | one per migration (Drizzle migrator) |
| PS-22 | Test-database guard | test harness, test clients | — | none |

None of these services writes an audit entry of its own (§8), and none emits a domain event of its own (§7).

### PS-01 — Configuration and start-up mode

- **Input:** `process.env`, after the optional `.env` load (§4.6).
- **Checks:**
  - the variable rules in §4.6, and the API mode table;
  - for the API in full mode, the **loader validates both JWT keys synchronously with `node:crypto`** (`createPrivateKey` and `createPublicKey` parse them as a P-256 PKCS#8 and SPKI pair); **`jose` imports them later, once, at start-up, in `server/platform/auth/keys.ts`** (`importAuthKeys(config)`, asynchronous: `importPKCS8`, `importSPKI`, algorithm `ES256`). `loadApiConfig` therefore stays synchronous (v0.7: a PM ruling at commit 2; `jose` is first used in commit 6, with a test that the two paths accept the same keys);
  - a test signature made with the private key (`node:crypto` `sign` and `verify`) must verify with the public key, which proves the two keys are a pair.
- **Output:** a frozen `ApiConfig` (`mode: 'full' | 'frontend_only'`) or `WorkerConfig`.
- **Failure:** `ConfigError` naming the variables. The entry point writes one `FATAL` log line with the names (never values) and exits with code 1 before listening or connecting.

### PS-02 — API process start-up

Order in `startApi` (`server/platform/process/start-api.ts`; `server/index.ts` is a thin call, see "Process entry points" in §4.8):

1. Run PS-01 `loadApiConfig`. Exit on `ConfigError`. Then call `scrubOwnerVariables()` (§4.6, RB2-02) **and `hardenEnvironment()`** (v0.7): the process now holds its configuration, so it removes the runtime credentials it has already consumed and the other role's (the list is in §4.6) from `process.env`, so no dependency and no child process can pick them up.
2. Create the logger (`service: 'api'`) and **install the crash handlers** (v0.7): an unhandled rejection or an uncaught exception is logged at `FATAL` **through the safe logger** (an `Error` through the serializer; anything else by its type only) and the process exits 1, once; a second failure while exiting is ignored. Without them Node would print the raw error, a PostgreSQL error's `detail` included, to stderr. Under Vitest the default registration installs nothing (`server/platform/process/crash-handlers.ts`).
3. In full mode: create the `ledger_app` pool from the explicit settings parsed out of `LEDGER_APP_DATABASE_URL` (RP-03). Every field is set, nothing is left to driver or `PG*` defaults, and no connection is made yet. **Import the token keys** (`auth = await importAuthKeys(config)`, PS-01). Then check the registry the entry point passed in — namespaces, public routes and catalogues (§4.4, §4.8) — wire the ports (PS-16), and **install the process's unit of work runner**, carrying the registry's catalogues (§4.4). The API does not call `subscribers` factories. Any registry error stops the API with one `FATAL` line before it listens.
4. Call `createApiApp({ config, logger, db, auth, registries })` (PS-04; v0.7). In full mode `auth` is the imported key set. `registries` may be replaced by `modules`, in which case `createApiApp` builds the registries itself (`server/platform/http/app.ts`); **`startApi` passes `registries`, because it must build them first to install their runner** (step 3). In frontend-only mode neither is passed. (v0.6 had `modules` and no `auth`.)
5. Mount frontend serving, unchanged: Vite middleware in development (`setupVite`), static files in production (`serveStatic`). It is mounted last, so the frontend catch-all can never shadow `/health`, `/api` or `/portal/v1`.
6. Listen on `PORT` (default 5000).

The API does not connect to the database at start-up; `/health` reports whether the database is reachable (BACKEND_OBSERVABILITY_ARCHITECTURE.md, Health Check Endpoint). The API process never runs the outbox worker.

### PS-03 — Worker process start-up

Order in `startWorker` (`server/platform/process/start-worker.ts`; `server/worker.ts` is a thin call, see "Process entry points" in §4.8):

1. Run `loadWorkerConfig`. Exit on `ConfigError`. Then call `scrubOwnerVariables()` (§4.6, RB2-02) and `hardenEnvironment()` (v0.7: it removes the credentials listed in §4.6, as the API does in PS-02 step 1). Create the logger once (`service: 'worker'`) and **install the crash handlers** (PS-02 step 2).
2. Create the `ledger_worker` pool, from the explicit settings parsed out of `LEDGER_WORKER_DATABASE_URL` (RP-03). **The worker pool's maximum is 2 connections** (v0.7): the worker handles one row at a time and needs one connection for the subscriber's unit and one for the platform's own statements (`server/platform/process/start-worker.ts`).
3. Check **the modules the entry point passed in** (`server/worker.ts` passes the registry; the platform never imports it, §4.8): check the catalogues, wire the ports (PS-16; `humanOnly` ports are not available to subscribers), build the subscriber registry (PS-15), and **install the process's unit of work runner**, carrying the catalogues (§4.4). The worker builds no routers. Any registry error stops the worker with one `FATAL` line before it claims an event.
4. Create the outbox worker with an instance ID of the form `<hostname>:<pid>:<8 random hex>`, and `start()` it.
5. On `SIGINT` or `SIGTERM`: `stop()`. The worker **finishes the event in hand** (all of its remaining subscribers and its finish), then **releases the unstarted rows** of the claimed batch (unchanged, no attempt counted; `server/platform/events/outbox-worker.ts`, `runOnce`), claims no more, closes the pool and exits 0. Full graceful shutdown with timeouts is Phase 9.

The outbox worker exposes three methods:
- `runOnce()` runs one cycle (recover, claim, deliver) and resolves when it is done. Gate tests use it, so no test depends on timing.
- `start()` begins the loop.
- `stop()` ends it.

### PS-04 — Request pipeline

`createApiApp` builds the Express app in the order below. It is a function so that gate tests can build the same app with their own module registrations.

| # | Path | Full mode | Frontend-only mode |
|---|---|---|---|
| 1 | all | PS-05 request ID and context | same |
| 2 | all | PS-06 request logger (logs only `/api/`, `/portal/v1/`, `/health`) | same |
| 3 | `GET /health` | PS-08 | `200 {"status":"ok","mode":"frontend_only"}` |
| 4 | `/api/v1` | `express.json({ limit: '1mb' })` → public routes with `surface: 'api'`, each at its exact method and path → PS-10 → each module's router at `/api/v1<namespace>` → not-found → PS-07 | — |
| 5 | `/api` (anything not matched above, e.g. `/api/v2/x`, `/api/foo`) | not-found → PS-07 | `503 BACKEND_NOT_CONFIGURED` for every `/api/*` path |
| 6 | `/portal/v1` | `express.json({ limit: '1mb' })` → public routes with `surface: 'portal'` → PS-11 → each module's portal router at `/portal/v1<namespace>` → not-found → PS-07 | `503 BACKEND_NOT_CONFIGURED` |
| 7 | everything else | passes on to frontend serving (PS-02 step 5) | same |

Rules:
- The body parser is mounted only on the API and portal routers, and parses only JSON. SPA and Vite paths never pass through a parser.
- PS-07 is attached only to the API, portal and health routers. Errors raised by Vite or static serving keep today's behaviour (Express's default handler).
- Step 6 never matches `/portal` without `/v1`, so the frontend's `/portal`, `/portal/:section` and `/portal/:section/:id` routes are unaffected.

### PS-05 — Request ID and request context

- Generates a `crypto.randomUUID()` for every request. Any inbound `X-Request-Id` is ignored, so a client cannot inject values into logs.
- Sets the `X-Request-Id` response header.
- Runs the rest of the request inside the `AsyncLocalStorage` request context `{ requestId }`. PS-10 and PS-11 later run the remaining handlers in a nested context that adds the execution context.
- Through the mixin (§4.7), every log line written while handling the request carries `requestId`, plus `companyId` and `userId` once the request is authenticated.

### PS-06 — Request logger

- Writes one line per logged request, on the response `finish` event, with exactly the fields in §4.7.
- Reads only `req.method`, the matched route template (`req.baseUrl + req.route.path`, or `<unmatched>`), `res.statusCode`, a monotonic duration and the request context. Nothing else from the request or response is read, and `res.json` / `res.send` are not patched.
- Level is `INFO`, except `DEBUG` for `/health`.
- **Whether a request is logged is decided on the normalised path** (v0.7): lower-cased, trailing slashes removed — the way Express routes (`/API/V1/x` and `/health/` reach the same handlers as `/api/v1/x` and `/health`), so no request is served without its line (`server/platform/http/request-logger.ts`).
- A request that ends in a 5xx is also logged by PS-07, at `ERROR`, with the error.

### PS-07 — Error handler and not-found handler

The error handler tests the rows in this order; the first match wins (`server/platform/errors/error-handler.ts`). The last row is not a separate test.

| Error | Status | Code | Message (British English, fixed text) | Logged |
|---|---|---|---|---|
| `TenantStatusLookupError` (a failed tenant-status lookup, Phase 1 §5.6) — **tested before everything else**, whatever its cause chain holds, except a wait for a free connection that ran out, which is `503 SERVICE_BUSY` (row 34) | 500 | `INTERNAL_ERROR` | "An unexpected error occurred." | `ERROR` through the error serializer |
| `AppError` | its status | its code | its `safeMessage` | `DEBUG` for 4xx, `ERROR` for 5xx |
| `ZodError` | 400 | `VALIDATION_ERROR` | "Request validation failed." — `details` is `{ "<path>": ["<issue message>", …] }`, path joined with `.`, root-level issues under `"_root"` | `DEBUG`, code and issue count only |
| Lock timeout: PostgreSQL `55P03` on the error or up to three levels of its cause chain, not already matched above (Phase 1 §5.7) | 503 | `SERVICE_BUSY` | "The service is busy. Please try again." | `ERROR` through the error serializer |
| JSON parse failure (`entity.parse.failed`) | 400 | `MALFORMED_JSON` | "Request body is not valid JSON." | `DEBUG`, code only |
| Body too large (`entity.too.large`) | 413 | `PAYLOAD_TOO_LARGE` | "Request body is too large." | `DEBUG`, code only |
| Unsupported charset or encoding (`charset.unsupported`, `encoding.unsupported`) | 415 | `UNSUPPORTED_MEDIA_TYPE` | "The request body's encoding is not supported." | `DEBUG`, type and status only |
| Any other `http-errors`-style client error (`expose === true`, status 400–499), for example a path parameter that cannot be URL-decoded | its status | `BAD_REQUEST` for 400, otherwise `CLIENT_ERROR` | "The request could not be processed." | `DEBUG`, type and status only |
| Anything else | 500 | `INTERNAL_ERROR` | "An unexpected error occurred." | `ERROR` through the error serializer (§4.7), with `requestId`, `method` and `route` (the matched template, or `<unmatched>`; never the raw path, R3-14) |
| No route matched (the not-found handler raises `NotFoundError`, so this is the `AppError` case) | 404 | `NOT_FOUND` | "The requested resource was not found." | `DEBUG` |

- Every response uses the envelope `{ "error": { "code", "message", "details", "requestId" } }`. `details` is always present (`{}` when empty).
- A response never contains a stack trace, any database text, or an error's own message — the only message passed through is an `AppError`'s `safeMessage`. The current Replit handler returns `err.message` to the client; this one does not (§10.2).
- If headers have already been sent, the handler only logs and ends the response.

### PS-08 — Health check

- **Full mode:** acquires a pool connection and runs `SELECT 1`; the whole check has a 2-second timeout.
  - Success returns `200 {"status":"ok","mode":"full"}`.
  - Any failure or timeout returns `503 {"status":"unavailable","mode":"full"}`, and the failure is logged at `WARN` through the error serializer.
- **One check at a time (R2-15).** Concurrent `/health` requests share one in-flight check, and its result is reused for 1 second. A flood of health requests therefore uses at most one pool connection, and cannot exhaust the pool.
- **Headers:** the security headers in §6.2, including `Cache-Control: no-store`.
- **No authentication.** The response body contains only the status and mode — no version, host, database name or error text.
- **No transaction.** It is read-only and needs no tenant context, because it touches no tenant data.

### PS-09 — JWT utilities

- **`signPlatformToken(claims, keys)` / `signPortalToken(claims, secret)`.** The input is the typed claim set from §4.3, without `iss`, `aud`, `iat` and `exp`; the function sets those, with a 15-minute lifetime. The claims are validated with the same Zod schemas the verifiers use, so the platform can never sign a token it would then refuse.
- **`verifyPlatformToken(token, keys)` / `verifyPortalToken(token, secret)`.** These apply the four rules in §4.3. Each returns typed claims, or throws:
  - `TokenExpiredError` for an expired token;
  - `TokenInvalidError` for every other failure — signature, algorithm, issuer, audience, claim shape, malformed token.

  Apart from expiry, the error never says which check failed.
- No I/O, no transaction, nothing logged.

### PS-10 — Platform-token middleware (tenant context)

- **Input:** the `Authorization` header, which must match exactly `^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$`: the scheme in that case, one space, and three base64url segments. The header may be at most 4 096 characters. Anything else gets `401 UNAUTHENTICATED` before any parsing (R2-14). Tokens are never read from a cookie or a query parameter.
- **Header missing, or scheme not `Bearer`:** `401 UNAUTHENTICATED` "Authentication is required.", with `WWW-Authenticate: Bearer`.
- **`TokenExpiredError`:** `401 TOKEN_EXPIRED` "Your session has expired.", with `WWW-Authenticate: Bearer error="invalid_token"`. The separate code lets the frontend refresh from Phase 2 on.
- **`TokenInvalidError`:** `401 UNAUTHENTICATED`, with the same header.
- **A token that could not be checked** (row 38): `503 SERVICE_BUSY`, `Retry-After: 5`, still refused. This is only what no token can cause: an error that is not `jose`'s own (a key, the crypto library), or a signature check that threw.
- **The log says which check refused** (row 38): every `401` of PS-10 and PS-11 puts a fixed code, `authRefusal`, on the request's log line, and so does the `503` above (`token_check_failed:<class of the fault>`). Nothing of the token or its claims goes into it, and the answer to the caller is the same as without it.
- **Success:** builds a genuine, frozen execution context, `{ companyId: toCompanyId(claims.company_id), actor: { kind: 'user', userId: claims.sub, role: claims.role }, causation: null, requestId }`, and:
  - registers it to die when the response finishes or closes (§4.1);
  - stores it in the per-request `WeakMap` that `contextOf(req)` reads (§4.8);
  - runs the remaining handlers inside `AsyncLocalStorage.run()`, which serves logging only.

  Routers read the context only through `contextOf(req)`; there is no other way for a handler to get a company ID. A public route has no context, and `contextOf` throws there.
- **Not done in Phase 0:**
  - role checks (`requireRole`, Phase 2);
  - the tenant-active check (OQ-12; added by Phase 1 PA-02, which runs it after token verification and before the context is built, Phase 1 §5.6);
  - checking that the user still exists and is active (Phase 2). *(v0.8, Phase 2: §4.11.5.)*
- **Records written:** none. Authentication failures are logged only by PS-06 (as status 401), never with the token.

### PS-11 — Portal-token middleware

The same as PS-10, but for `/portal/v1` and using `verifyPortalToken`, with the portal's authority check and request limit (§4.11.5) in place of the user's.
- On success the actor is `{ kind: 'portal_user', portalAccountId: claims.sub, clientId: claims.client_id, role: 'client' }`.
- A platform token on `/portal/v1`, or a portal token on `/api/v1`, fails verification and gets `401`, because the two token types use different algorithms, keys and audiences. This is part of roadmap Phase 6a's gate; the platform makes it true from Phase 0.

### PS-12 — `runInTransaction` (Unit of Work)

- **Inputs:**
  - an `ExecutionContext` (§4.1);
  - the work function;
  - the pool, bound when the Unit of Work is constructed — the API's `ledger_app` pool or the worker's `ledger_worker` pool.
- **Checks, before the transaction opens** (no SQL runs if any fails):
  - the context is genuine (`ForgedContextError`) and live (`ContextExpiredError`) — §4.1;
  - `toCompanyId(ctx.companyId)` succeeds;
  - no unit is already active in this async context (`NestedUnitOfWorkError`).
- **Transaction (v0.7):** one opening round trip (`BEGIN` at READ COMMITTED, `set_config('app.company_id', …, true)` and the transaction identity) → `work(uow)` → the closed flag is set → the pre-COMMIT integrity check → `COMMIT`. If `work` throws or the unit is poisoned (§4.4), `ROLLBACK` runs instead. Either way, the unit is then closed. Three platform round trips per unit (§4.4).
  - `uow.tx` refuses `.transaction()`, which would create a savepoint (R2-06).
- **What it cannot catch:** a use case that never calls `append`. A *failed* audit write poisons the unit; a *missing* one does not. Each phase's gate asserts that every financially relevant action writes its entry (§4.4).
- **Records written:** only what `work` writes, plus T-1 and T-2 rows through PS-13 and PS-14.
- **Errors:** an error thrown by `work` is rethrown unchanged. If the unit was poisoned but `work` returned normally, it throws `AuditWriteFailedError` or `OutboxWriteFailedError`, with the first failure as `cause`.

### PS-13 — `AuditWriter.append`

- **Input:** `AuditEntryInput` (§4.4).
- **Checks:**
  - the unit is `active`;
  - strict Zod validation of the input against T-1's formats: unknown keys are refused; destination type and ID are both given or both omitted; `previousValue`, `newValue` and `metadata` are each at most 64 KB once serialised;
  - `entryType` is in the audit catalogue and owned by the unit's module, and `jobId` is present if that type is `jobRequired` (§4.4, R3-10).
- **Writes:** one row in `audit.audit_entries`, inside the caller's transaction, with an explicit-column insert (§3.5).
  - From the context: `company_id`, `actor_id`, `actor_role`, `causation_event_id`, `causation_actor_id` (from the platform-private slot, §4.1), and `metadata.requestId` / `metadata.runId`.
  - From the database: `occurred_at` and `sequence_no`.
- **Returns:** `audit_id`.
- **On failure** (validation or database): marks the unit poisoned, then throws. The caller's transaction cannot commit (§4.4).
- **Never** updates, deletes or reads audit rows. `AuditWriter` exposes only `append()` (BACKEND_DATA_ARCHITECTURE.md, Audit Immutability Enforcement), and the Drizzle table object for T-1 is not exported from `server/platform/index.ts`.

### PS-14 — `OutboxWriter.record`

- **Input:** `DomainEventInput` (§4.4).
- **Checks:**
  - the unit is `active`;
  - strict Zod validation (unknown keys refused);
  - `eventType` is in the event catalogue and owned by the unit's module, and `jobId` is present if that type is `jobRequired` (§4.4). `source_module` is written from the unit's module;
  - `payload` is a plain JSON object of at most 64 KB once serialised — events carry identifiers, not documents (§3.4).
- **Writes:** one row in `intelligence.event_outbox`, inside the caller's transaction, with an explicit-column insert of the envelope columns only (§3.5). The database supplies `status = 'pending'` and the timestamps. `event_id` is generated; `company_id`, `actor_id`, `job_id` and `causation_*` come from the context and input.
- **Returns:** `event_id`.
- **On failure:** marks the unit poisoned, then throws.
- **Delivery** never happens in the writing process. The worker can see the row only once the caller's transaction commits, so a rolled-back transaction leaves no row and its event can never be delivered (gate item 3).
- The Drizzle table objects for T-2 and T-3 are not exported from the platform index.

### PS-15 — Subscriber registry

- Built at start-up **by the worker only**, by calling every `ModuleRegistration.subscribers(deps)` factory (§4.8).
- **Checks:**
  - every subscribed event type is in the event catalogue (§4.4);
  - subscriber names are unique and match `^[a-z][a-z_]*\.[a-zA-Z][a-zA-Z0-9]*$`;
  - every subscriber lists at least one event type, each in PascalCase;
  - no subscriber lists the same event type twice.
- **Lookup:** `subscribersFor(eventType)` returns subscribers in registration order.
- Immutable after start-up.

### PS-16 — Port registry (typed cross-module ports)

A port lets a lower module call into a higher one without importing it. The lower module defines the interface, the higher module implements it, and the process entry points wire the two together, so every compile-time import still points downward (BACKEND_LAYERING_ARCHITECTURE.md, Application Layer — cross-context calls only through "well-defined contracts"; BACKEND_SERVICE_ARCHITECTURE.md, Module Boundary Rules 1–2). The **first user is D-17's `ApprovalEffectsPort`** (Review Centre defines it, Financial Normalization implements it; Phases 4 and 5) — §4.9 maps each D-17 requirement to this mechanism. Phase 0 defines no ports.

```ts
interface PortToken<T> { readonly name: string; readonly __type?: T }   // phantom type carrier
function definePort<T>(name: string, options?: { humanOnly?: boolean; roles?: readonly PlatformRole[] }): PortToken<T>;
                                                      // called in the DEFINING (lower) module's application
                                                      //   layer; token + interface type exported from its index.ts
interface PortBinding<T> { readonly token: PortToken<T>; readonly create: (deps: ModuleDeps) => T }
function bind<T>(token: PortToken<T>, create: (deps: ModuleDeps) => T): PortBinding<T>;
                                                      // used by the IMPLEMENTING (higher) module
interface Ports { get<T>(token: PortToken<T>): T }    // deps.ports, see below
```

The registration fields are `requiresPorts` and `providesPorts` on `ModuleRegistration` (§4.8).

- **Port names** are `<defining module>.<port>`, for example `review_centre.approvalEffects`, and must be unique.
- **Calling convention.** The first argument of every port method is the caller's `uow`. The implementation works only through `uow.tx`, `uow.audit` and `uow.events`, inside the caller's transaction. It cannot start its own transaction (`NestedUnitOfWorkError`, §4.4). Its audit entries and events therefore carry the caller's actor — the human approver, in D-17's case — with causation `NULL`.
- **Human-only ports (R2-B2).** A port defined with `{ humanOnly: true }` is wrapped by the platform. Before the implementation runs, every method checks that its `uow` is active and that `uow.context` is genuine, live, has `actor.kind === 'user'` and has `causation === null`. If any check fails, the method throws `HumanActorRequiredError` **before the implementation runs**, so nothing is written. It also poisons the unit, so the caller cannot commit around the refusal.
  - **Role list (R3-15).** `roles` (for example `['ceo', 'pm']`) is checked by the same wrapper, in the same way: an actor whose role is not listed gets `HumanActorRequiredError`, nothing is written, and the unit is poisoned. `roles` implies `humanOnly`. The list is only a floor. Role-and-scope authority (job assignment, the £500 threshold) still comes from the defining module's `assertApproverAuthority`, before it calls the port.
  - Defence in depth: in the worker, `deps.ports.get` refuses a `humanOnly` token at start-up, so no subscriber can even hold one.
  - **Binding obligation on Phase 4 (§4.10):** `review_centre.approvalEffects` (D-17) is defined `{ humanOnly: true, roles: ['ceo', 'pm'] }`.
  - **The wrapper adopts the unit** for the implementing module (R3-10), so the implementation's audit entries and events are checked against *its* catalogue. Its actor stays the human caller.
  - **Binding obligation on Phases 4 and 5 (§4.10):** before creating anything, each handler checks inside `uow.tx` that the approval reference it receives belongs to a submission in the `approved` state within this same transaction, and that its `approved_by` equals `uow.context.actor.userId`.
- **Wiring order at start-up** (both processes, inside the platform, from the `modules` list the entry points pass in):
  1. Collect every binding. A required port with no binding, a port with two bindings, or a binding for a port no module requires is a start-up error that names the ports. One platform port is optional while it is being introduced. *(v0.8, Phase 2: §4.11.5.)*
  2. Create every implementation with `binding.create(deps)`. In this step `deps.ports.get` throws, so implementations cannot depend on other ports and no wiring cycle is possible.
  3. Build every module's routers (API) or subscribers (worker). In this step `deps.ports.get(token)` returns the implementation only for tokens listed in that module's own `requiresPorts`, and in the worker never for a `humanOnly` token. Any other token throws.
  4. After start-up `ports.get` throws, so a port can never be resolved lazily or swapped at run time.
- **Failure at start-up**: either process exits with code 1 and one `FATAL` line naming the port, before it listens (API) or claims an event (worker). There is no "missing handler" state at run time.
- **No transaction** of its own.

### PS-17 — Outbox worker: claim

```sql
UPDATE intelligence.event_outbox
   SET status = 'processing', locked_at = now(), locked_by = $workerId
 WHERE outbox_id IN (
         SELECT outbox_id FROM intelligence.event_outbox
          WHERE status IN ('pending', 'failed') AND next_attempt_at <= now()
          ORDER BY next_attempt_at, created_at
          LIMIT $batchSize
          FOR UPDATE SKIP LOCKED)
RETURNING *;
```

- One statement in its own short transaction, run as `ledger_worker`. `SKIP LOCKED` ensures two workers never claim the same row.
- **Expected plan (R3-01).**
  - The `WHERE` matches the predicate of `event_outbox_ready_idx` and the `ORDER BY` matches its key order. The planner therefore uses an **Index Scan on `event_outbox_ready_idx`** with index condition `next_attempt_at <= now()`, then **LockRows**, then **Limit**. There is **no Sort node**, and the scan stops after `$batchSize` lockable rows.
  - So even after an outage with a large due backlog, a claim reads about `$batchSize` index entries, plus any rows other workers hold locked.
  - Rows that failed and are waiting (`next_attempt_at` in the future) lie beyond the index range and are never read. `processing` and `delivered` rows are not in the index at all.
  - The implementer confirms the plan with `EXPLAIN` against a test table of 10 000 due rows, and records the output in the commit report (§11, commit 8).
- **Order.** A pending row's `next_attempt_at` defaults to its insert time, the same value as `created_at`, so pending events are still claimed oldest first. A retried event is claimed by its retry time, so it can now come after newer pending events. That does not change any guarantee: there is no ordering guarantee across retries or workers (§4.5, OQ-06).
- The claim commits before any subscriber runs, so a slow subscriber never holds a row lock on the outbox.
- **No tenant context.** The claim spans all companies by design. It is the only cross-tenant query in Phase 0, and it reads no business data. Every later step runs in the claimed event's own tenant context.

### PS-18 — Outbox worker: deliver one event

The worker handles each claimed row in claim order, under a new `runId`:

0. **Start the row: lock heartbeat (R3-04).** Before handling a row, the worker refreshes **every row it holds** with one statement, `UPDATE intelligence.event_outbox SET locked_at = now() WHERE status = 'processing' AND locked_by = $workerId RETURNING outbox_id`, and checks that the returned IDs include this row (v0.7: this `RETURNING` replaces the separate per-row start statement). If the row is not among them, the claim was lost while earlier rows in the batch were being handled; the worker skips the row and records nothing. The statement runs again after a subscriber commits **only where someone is left to protect** — another row is held, or another subscriber of this event still waits; this row's own lock is refreshed by the subscriber's unit and by the finish (`outbox-worker.ts`, `deliver`) — through `event_outbox_processing_idx`. A lock's age is therefore bounded by **one subscriber's run time**: neither the current row nor the rows still waiting in the batch can age past it while earlier work runs. A single subscriber that runs longer than `OUTBOX_STALE_LOCK_MS` is treated as a crash, and its row is recovered (PS-20) — the intended behaviour.

1. **Prepare.** Build the envelope from the row (§4.5). The subscriber list is `subscribersFor(event_type)` minus `delivered_subscribers`.
2. **Call each subscriber.** Each one runs in its own `runInTransaction`, with the worker subscriber context (system actor, the row's company, causation from the row). Inside that transaction:
   1. `await subscriber.handle(envelope, uow)`;
   2. `UPDATE intelligence.event_outbox SET delivered_subscribers = array_append(delivered_subscribers, $name), locked_at = now() WHERE outbox_id = $id AND status = 'processing' AND locked_by = $workerId AND NOT ($name = ANY(delivered_subscribers))`. If no row is updated, it throws `LockLostError`, which rolls back the subscriber's writes.

   If a subscriber throws, the worker logs at `WARN` and **carries on with the remaining subscribers**, so independent subscribers are not held back by a failing one. On `LockLostError`, the worker stops handling this event at once and records nothing more, because another worker now owns it.

   **Per-subscriber copy (v0.7).** Each subscriber receives its **own deep copy** of the payload, **deep-frozen**: one subscriber cannot change what the next one sees, nor what the worker itself writes to the event log.

   **Infrastructure errors are not a subscriber's failure (v0.7; narrowed and bounded in round 2, platform fix job phase-0-fix-3; stated as the code applies it in v0.7.1).** A failure is released **without counting an attempt only if both of these hold** (`server/platform/events/outbox-worker.ts`): (1) **`isInfrastructureError(error)` is true**, that is, it is a **connection-class** failure: a `RuntimeRoleError` (a refused role check), a SQLSTATE of class `08` or `57P01`, `57P02`, `57P03`, a socket code `ECONNRESET`, `ECONNREFUSED`, `ETIMEDOUT` or `EPIPE`, or one of the pool and connection message forms ("Connection terminated…", "timeout exceeded when trying to connect", "Client has encountered a connection error", "Cannot use a pool after calling end"), on the error or its cause chain to three levels; **and** (2) the error was **not thrown by the subscriber's own code**. The platform tags a driver error as it passes through the unit (`noteDriverError`, `isDriverError`, `server/platform/db/client.ts`), and the worker tags (`thrownBySubscriber`) every error raised inside the callback that is not a driver error. A driver error raised during the callback, for example the backend killed mid-callback, is not tagged, so it can be released. **Every other failure is a normal failed attempt**, including driver errors that are not connection-class (for example `42501` or `57014`), and including an error the subscriber's own code throws whatever its code or message (a subscriber that throws a connection-shaped error of its own cannot escape the retry limit). A released failure is not counted: a database failover of some seconds must not dead-letter events. The worker **releases** the row in hand and the unstarted rest of the batch (unchanged, no attempt counted), logs, and waits one poll interval. **Releases are bounded:** the worker keeps an in-memory count of consecutive releases per `event_id` (**a successful delivery resets the count**; the count is in memory and is lost on restart); after `OUTBOX_MAX_INFRA_RELEASES` (default 20) consecutive releases the next such failure **counts as a normal failed attempt**, with a `WARN` naming the event. A permanent connection-class fault therefore dead-letters in the end (Phase 9 alerts on repeated releases, §4.10).

   **A failure part-way through a batch (v0.7).** Whatever goes wrong in the middle of a batch, the claimed rows must not stay locked (the heartbeat would keep them locked for ever): the worker releases the row in hand and every unstarted row, then lets the loop log the failure and wait (so a release, whether for a stop or a mid-batch failure, is bounded by one poll interval). If the release itself fails, it logs at `ERROR` and the stale-lock recovery (PS-20) takes over.
3. **Finish.** If every listed subscriber succeeded (including when there were none), the worker finishes in one transaction:
   - `INSERT INTO intelligence.event_log (…) VALUES (… copied from the row …) ON CONFLICT (event_id) DO NOTHING`;
   - `UPDATE intelligence.event_outbox SET status = 'delivered', delivered_at = now(), locked_at = NULL, locked_by = NULL WHERE outbox_id = $id AND status = 'processing' AND locked_by = $workerId`.

   If no row is updated, the finish transaction rolls back with `LockLostError`. This is logged at `WARN` and not counted as an attempt.
4. **Failure.** If any subscriber failed, the worker runs PS-19.

**Transaction boundaries.** There is one transaction per subscriber, holding its work, its audit entries and events, and its `delivered_subscribers` mark. Then one transaction finishes the event (`event_log` row plus `delivered`). This keeps the documented lifecycle order — subscribers handle the event, then it is written to the event log, then the outbox row is marked delivered (BACKEND_EVENT_ARCHITECTURE.md, Event Lifecycle) — and makes each step atomic.

### PS-19 — Outbox worker: record a failed attempt

This is one statement in its own transaction, guarded by `locked_by = $workerId AND status = 'processing'`. It sets:
- `retry_count = retry_count + 1`;
- `status = 'dead_lettered'` if the new count has reached `OUTBOX_MAX_ATTEMPTS`, otherwise `'failed'`;
- `next_attempt_at = now() + OUTBOX_BASE_BACKOFF_MS × 2^(n − 1)`, where `n` is the **new** `retry_count` (the number of failures so far, including this one). That is the same as `2^(old retry_count)`. After failures 1, 2, 3 and 4 this gives 1 s, 2 s, 4 s and 8 s by default — the same formula as §4.5 and G0-15. In SQL: `now() + make_interval(secs => $baseMs / 1000.0 * power(2, retry_count))`, evaluated against the pre-update `retry_count`. PostgreSQL evaluates every `SET` expression against the old row, so `retry_count` there is the old count;
- `dead_lettered_at = now()` when dead-lettered;
- `last_error` = for each failed subscriber, `<subscriber name>: ` plus the error serializer's safe summary (name, code, and message only where §4.7 allows), joined and truncated to 1 000 characters;
- the lock cleared.

It is logged at `WARN`, or at `ERROR` when dead-lettered (§4.7). Subscribers that succeeded stay in `delivered_subscribers`, so the next attempt runs only the ones that failed.

### PS-20 — Outbox worker: stale-lock recovery

At the start of every cycle:

```sql
UPDATE intelligence.event_outbox
   SET retry_count      = retry_count + 1,
       status           = CASE WHEN retry_count + 1 >= $maxAttempts THEN 'dead_lettered' ELSE 'failed' END,
       next_attempt_at  = now() + make_interval(secs => $baseMs / 1000.0 * power(2, retry_count)),
       dead_lettered_at = CASE WHEN retry_count + 1 >= $maxAttempts THEN now() ELSE NULL END,
       last_error       = 'stale lock: ' || locked_by || ' did not finish within the lock timeout',
       locked_at = NULL, locked_by = NULL
 WHERE status = 'processing' AND locked_at < now() - make_interval(secs => $staleMs / 1000.0);
```

- **A recovery counts as a failed attempt** (OQ-09, PM ruling). It uses the same count, backoff and dead-letter rule as PS-19. An event whose subscriber crashes the worker every time is therefore dead-lettered after `OUTBOX_MAX_ATTEMPTS` crashes.
- `delivered_subscribers` is left unchanged, so subscribers that committed before the crash are not called again.
- Each recovered row is logged at `WARN` with its event ID, or at `ERROR` if it is dead-lettered.
- A worker that lost its lock this way is fenced by the `locked_by` guards in PS-18 and PS-19.

**Worker loop:**
1. Recover stale locks (PS-20).
2. Claim a batch (PS-17).
3. Deliver each claimed row (PS-18, and PS-19 on failure).
4. If the batch was full, start the next cycle immediately; otherwise wait `OUTBOX_POLL_INTERVAL_MS`.

If the loop itself hits an unexpected error (for example, the database is unreachable), it logs at `ERROR`, waits one poll interval and carries on. The process does not exit.

### PS-21 — Migration runner

`server/platform/db/migrate.ts`, run as `npm run db:migrate`, applies `migrations/` with Drizzle's node-postgres migrator using `LEDGER_MIGRATION_DATABASE_URL`, and exits non-zero on failure. The test harness calls the same function with `LEDGER_MIGRATION_DATABASE_URL_TEST`, after PS-22. The API and the worker never apply migrations at start-up.

### PS-22 — Test-database guard

Specified in §4.6. It is a pure function. On failure it throws `TestDatabaseGuardError` naming the rule that failed and the variable — never the full URL, which contains a password.

### 5.24 Tenant-scoping helpers

`toCompanyId`, `tenantScope` and `tenantWhere` (§4.1, §4.2) are pure functions and open no transaction. They throw `MissingTenantContextError` when the company ID is missing or is not a UUID.

---

## 6. API

### 6.1 Routes

Phase 0 adds exactly one route. Everything else under the two API prefixes answers with the error envelope.

| Method | Path | Auth | Roles | Request | Responses |
|---|---|---|---|---|---|
| `GET` | `/health` | none | — | none | `200 {"status":"ok","mode":"full"}` · `503 {"status":"unavailable","mode":"full"}` · `200 {"status":"ok","mode":"frontend_only"}` |
| any | `/api/v1/*` (no module route) | platform token | — | — | without a valid token: `401 UNAUTHENTICATED` or `401 TOKEN_EXPIRED`; with one: `404 NOT_FOUND` |
| any | `/api/*` outside `/api/v1` | none | — | — | `404 NOT_FOUND` |
| any | `/portal/v1/*` (no module route) | portal token | — | — | without a valid portal token: `401`; with one: `404 NOT_FOUND` |
| any | `/api/*`, `/portal/v1/*` in frontend-only mode | none | — | — | `503 BACKEND_NOT_CONFIGURED` |
| `GET` | any other path | none | — | — | the frontend, exactly as today (Vite in development, `dist/public` in production) |

`/health` sits outside `/api/v1` because it is infrastructure, not part of the versioned API (BACKEND_OBSERVABILITY_ARCHITECTURE.md, Health Check Endpoint). It does not use the error envelope; its body is always the status object.

### 6.2 Headers

| Header | When | Value |
|---|---|---|
| `X-Request-Id` | every response | the request's UUID (PS-05) |
| `WWW-Authenticate` | every 401 | `Bearer`, or `Bearer error="invalid_token"` for invalid and expired tokens |
| `Cache-Control` | every `/api`, `/portal/v1` and `/health` response | `no-store` |
| `X-Content-Type-Options` | same | `nosniff` |
| `Referrer-Policy` | same | `no-referrer` |
| `X-Frame-Options` | same | `DENY` |
| `Content-Security-Policy` | same (JSON responses only; the frontend's own CSP is Phase 9, §4.10) | `default-src 'none'; frame-ancestors 'none'` |
| `Content-Type` | same | `application/json; charset=utf-8` |
| `X-Powered-By` | never | `app.disable('x-powered-by')` for the whole app, frontend included |
| `Access-Control-Allow-Origin` (or any CORS header) | never | No CORS middleware: the frontend is same-origin (§1.2) |

**Proxy and client address (R2-15).** `trust proxy` stays `false`, and no Phase 0 code reads or logs `req.ip`, `X-Forwarded-For` or any other client address. Rate limiting by client (Phase 9) decides its own proxy setting.

**Behind Replit's proxy (RP-07).** Replit terminates TLS and forwards to port 5000, which `.replit` maps to external port 80. Phase 0 depends on neither the client's address nor the request protocol: it reads no `req.ip`, `req.protocol`, `req.secure` or `X-Forwarded-*`, and it sets no cookies. So `trust proxy = false` is correct on Replit, and nothing in Phase 0 changes.
- Phase 2's refresh cookie sets `Secure` explicitly, so it does not need `req.secure`. *(v0.8, Phase 2: §4.11.4.)*
- If a later phase needs the client address (Phase 9 rate limiting) or the original protocol, it sets `trust proxy` to exactly Replit's one proxy hop (§4.10).

**Replit's preview iframe (RP-07).** The Replit webview shows the app inside an iframe. The frame-denial headers (`X-Frame-Options: DENY`, `frame-ancestors 'none'`) are set **only** on `/api`, `/portal/v1` and `/health` responses, never on the frontend, so the preview keeps working. Phase 9's frontend CSP must allow Replit's webview origin in development, or be applied in production only (§4.10).

**Vite HMR (RP-07).** `server/vite.ts` attaches HMR to the same HTTP server at `/vite-hmr`. WebSocket upgrades are handled by the HTTP server before Express routing, and `/vite-hmr` is not under `/api`, `/portal/v1` or `/health`. Nothing in Phase 0 changes its behaviour through Replit's proxy: it is not routed, not logged and not given security headers.

Request bodies are accepted only on `/api/v1` and `/portal/v1`, must be JSON, and are limited to 1 MB (BACKEND_API_ARCHITECTURE.md, API Security Standards).

### 6.3 Error envelope and platform error codes

Every error response under `/api/` and `/portal/v1/` uses this envelope (BACKEND_API_ARCHITECTURE.md, Error Handling Strategy):

```json
{ "error": { "code": "NOT_FOUND", "message": "The requested resource was not found.", "details": {}, "requestId": "4f6c…" } }
```

| Code | Status | Meaning | Raised by |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | Zod validation failed; `details` maps field paths to messages | PS-07, for any `ZodError` |
| `MALFORMED_JSON` | 400 | The body is not valid JSON | PS-07 |
| `UNAUTHENTICATED` | 401 | No token, wrong scheme, or invalid token | PS-10, PS-11 |
| `TOKEN_EXPIRED` | 401 | The token has expired | PS-10, PS-11 |
| `FORBIDDEN` | 403 | Authenticated but not allowed (`ForbiddenError`; first used in Phase 2) | modules |
| `TENANT_SUSPENDED` | 403 | "This account is suspended." The token's company is suspended | PS-10, PS-11 (tenant-status check, Phase 1 §5.6); tenant use cases' own re-check (Phase 1 §6.3) |
| `TENANT_TERMINATED` | 403 | "This account has been closed." The token's company is terminated | As above |
| `NOT_FOUND` | 404 | No route; or the resource does not exist or belongs to another tenant (`NotFoundError`) | PS-07; modules |
| `CONFLICT` | 409 | State conflict (`ConflictError`; modules may use more specific codes) | modules |
| `PAYLOAD_TOO_LARGE` | 413 | Body over 1 MB | PS-07 |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Unsupported body charset or encoding | PS-07 |
| `BAD_REQUEST` | 400 | Another client error raised by Express or a parser, for example an undecodable path | PS-07 |
| `CLIENT_ERROR` | other 4xx | As above, for any other 4xx status | PS-07 |
| `BUSINESS_RULE_VIOLATION` | 422 | A business rule refused the request (`BusinessRuleError`; modules use specific codes such as those in BACKEND_API_ARCHITECTURE.md, Error Codes) | modules |
| `INTERNAL_ERROR` | 500 | Anything unexpected, including every platform programming and infrastructure error listed in §4.7 (a lock timeout is `SERVICE_BUSY`, below) | PS-07 |
| `BACKEND_NOT_CONFIGURED` | 503 | Frontend-only mode (§4.6) | PS-04 |
| `RATE_LIMITED` | 429 | A portal account over 60 accepted requests in a minute, or one portal session over 60 requests of any outcome, with `Retry-After` (D-59) | PS-11 |
| `SERVICE_BUSY` | 503 | "The service is busy. Please try again." A lock wait reached the platform-set `lock_timeout` (`55P03`, on the error or in its cause chain), or every connection stayed in use for 5 seconds; nothing was written by that unit (Phase 1 §5.7). Also a token that could not be checked (PS-10, row 38). An earlier unit of the same request may have committed (a counted sign-in, a used code), so only a request that is safe to repeat is repeated by itself | PS-07 |

A failed tenant-status lookup is `500 INTERNAL_ERROR` whatever its cause, except a full connection pool (row 34), even when its cause is a lock timeout (Phase 1 §5.6).

Modules define their own codes as `AppError`s (for example `SUBMISSION_ALREADY_APPROVED`). Codes are `UPPER_SNAKE_CASE`. Messages are British English, written for the user, and contain no input values.

Statuses 413, 415, 503 for `BACKEND_NOT_CONFIGURED`, and the codes `BAD_REQUEST` and `CLIENT_ERROR`, are not in BACKEND_API_ARCHITECTURE.md's status table; this specification adds them (§10.3). Status 429 is, so far, the portal account's limit (D-59); other rate limiting arrives in Phase 9.

### 6.4 Validation

Modules validate request bodies, path parameters and query parameters with Zod in their API layer (BACKEND_API_ARCHITECTURE.md, Validation Strategy). PS-07 turns any thrown `ZodError` into `400 VALIDATION_ERROR`. Zod checks shape only; business rules live in the Application Layer. Beyond this error mapping, Phase 0 provides no Zod helpers.

### 6.5 Pagination

BACKEND_API_ARCHITECTURE.md, Pagination Strategy fixes the convention every list endpoint follows:
- cursor-based, with `limit` defaulting to 50 and capped at 200;
- the cursor is base64-encoded JSON;
- the response shape is `{ "data": [...], "pagination": { "nextCursor", "hasMore", "limit" } }`.

Phase 0 has no list endpoint, and a shared pagination helper is not in the roadmap's Phase 0 list, so none is specified here. Whether the platform should provide one is OQ-17.

---

## 7. EVENTS

### 7.1 Produced and consumed

**None.** Phase 0 defines no domain event type and registers no subscriber; `server/modules/registry.ts` is empty. The first events arrive with Phase 1's tenant events (BACKEND_EVENT_ARCHITECTURE.md, Tenant Module Events).

Gate tests use test-only event types (for example `GateProbeRecorded`) and test subscribers. These are registered only in the test app built by `server/tests/support/`, never in `server/modules/registry.ts`.

### 7.2 What Phase 0 guarantees for every later event

| Guarantee | Mechanism |
|---|---|
| Written in the same transaction as the state change | PS-14 inside PS-12; there is no other write path |
| Never delivered if that transaction rolls back | The row does not exist until commit, and only the worker delivers (PS-17) |
| Delivered at least once to every subscriber of its type | PS-17 to PS-20: claim, retry with backoff, stale-lock recovery |
| Not passed again, by normal retries, to a subscriber that has already handled it | `delivered_subscribers`, written atomically with the subscriber's work and fenced by `locked_by` (PS-18) |
| Written once to the permanent event log, after every subscriber has handled it | PS-18 step 3, `ON CONFLICT (event_id) DO NOTHING` |
| Never lost after five failed attempts | The `dead_lettered` row is kept, with `last_error` (PS-19) |
| Carries `companyId` and is handled in that tenant's context | T-2 `company_id NOT NULL`; the subscriber context is built from it (BACKEND_EVENT_ARCHITECTURE.md: "No event may be processed without a valid `companyId`") |
| Traceable to its cause | `causation_event_id`, `causation_actor_id` (§4.1) |
| No ordering guarantee | §4.5, OQ-06 |

### 7.3 Payload and envelope rules for later specifications

- **Envelope:** §4.5, exactly as BACKEND_EVENT_ARCHITECTURE.md, Event Payload Standard. `eventVersion` is `"1.0"` for every event in v1.
- **Name:** `{Noun}{PastTenseVerb}`, in PascalCase.
- **Payload:** a JSON object of at most 64 KB, carrying identifiers and operational metadata and no financial amounts (§3.4, OQ-07).
- **Idempotency key:** `eventId` is unique for each event (`UNIQUE` on T-2 and T-3) and is the default idempotency key. A subscriber may instead use a natural key that is unique for each effect, such as the submission ID for Phase 5's normalisation subscribers. Each later specification names the key for every subscriber it defines.

---

## 8. AUDIT ENTRIES

### 8.1 Entry types defined in Phase 0

**None.** The platform takes no financially relevant action: it changes no financial record, approval state, job lifecycle, role, classification, automation or portal account (BACKEND_OBSERVABILITY_ARCHITECTURE.md, What Triggers an Audit Entry). Each later specification lists its own entry types from the frozen domains (DOMAIN_MODEL_SUMMARY.md, Audit Entry Types by Domain).

These Phase 0 occurrences are deliberately **not** audit entries. They are recorded in the application log, or for dead letters in the outbox row:

| Occurrence | Recorded as | Why not audit |
|---|---|---|
| Authentication failure (401) | PS-06 request log line | No state changes. Session audit entries (`SessionStarted`, `SessionRevoked`, revocations) are Phase 2 |
| Event delivery failure or dead letter | T-2 `status`, `retry_count`, `last_error`; `WARN` / `ERROR` log | Delivery state is operational, not a financially relevant action; the row itself is the permanent record |
| Stale-lock recovery | `WARN` log | Operational |
| Configuration failure | `FATAL` log | No tenant, no database |
| Migrations and grants | The Drizzle migration journal | Platform administration outside any tenant |

The gate tests use a test-only entry type, `gate_test_probe`. Only test code writes it, through `uow.audit.append`, and only in the test database.

### 8.2 How each audit field is filled (for every later entry type)

| Field (T-1) | Filled from | Can the caller set it? |
|---|---|---|
| `audit_id`, `sequence_no`, `occurred_at` | Database | No |
| `company_id` | `uow.context.companyId` | No |
| `actor_id`, `actor_role` | `uow.context.actor` (mapping in §4.1) | No |
| `causation_event_id`, `causation_actor_id` | `uow.context.causation` (worker subscriber context only) | No |
| `metadata.requestId` / `metadata.runId` | `uow.context` | No — merged over the caller's metadata, which cannot override them |
| `entry_type`, `source_object_type`, `source_object_id` | `AuditEntryInput` | Yes — required |
| `destination_object_type`, `destination_object_id` | `AuditEntryInput` | Yes — both or neither |
| `job_id`, `site_id`, `client_id` | `AuditEntryInput` | Yes — required when the entry type is `jobRequired` in the catalogue (§4.4) |
| `previous_value`, `new_value` | `AuditEntryInput` | Yes — the audit log is where financial values belong (BACKEND_OBSERVABILITY_ARCHITECTURE.md, What Is NOT Logged); they are never copied into the application log |
| `external_reference` | `AuditEntryInput` | Yes |
| `metadata` (other keys) | `AuditEntryInput` | Yes |

Together these cover every field the Audit Doctrine requires:

| Audit Doctrine field | Column(s) |
|---|---|
| Who | `actor_*` |
| What | `entry_type` |
| When | `occurred_at` |
| Previous value / new value | `previous_value`, `new_value` |
| Source object / destination object | `source_object_*`, `destination_object_*` |
| External reference | `external_reference`, plus `job_id`, `site_id`, `client_id` for attribution |

---

## 9. GATE TESTS

### 9.1 How the gate is run

- **Location.** Gate tests live in `server/tests/gate/phase-0-infrastructure/`. `backend-test-engineer` writes them from this section, not from the implementation. They use Vitest and Supertest against the test database (D-12, D-14).
- **Two kinds of test.** Tests marked **Command** are verification commands the PM runs. Every other test is a Vitest test in the `gate` project.
- **Two test environments (RP-05).** The same harness and the same tests run in both; only the URLs differ.

  | | Local mirror (agents, every commit) | Replit `ledger_test` (the PM, before a phase closes) |
  |---|---|---|
  | Where it runs | The owner's laptop, inside the agent's worktree | The Replit shell of "The-Ledger-main", in a **temporary detached worktree** of the pushed `backend` branch under `/tmp`. The workspace checkout of `main`, and what the Run button runs, are never touched (procedure below) |
  | Database | Docker `ledger-pg`, PostgreSQL 16.14, `127.0.0.1:55432`, database `ledger_test` | Replit's PostgreSQL 16.10, `helium:5432`, database `ledger_test` |
  | Owner | `postgres` superuser | `postgres` superuser |
  | Where the URLs come from | The worktree's git-ignored `.env`, copied from the PM's credentials file outside the repository | Replit Secrets: `LEDGER_APP_DATABASE_URL_TEST`, `LEDGER_WORKER_DATABASE_URL_TEST` and `LEDGER_MIGRATION_DATABASE_URL_TEST`, all naming `ledger_test` on `helium`, set by the owner/PM after the role passwords have been set with `\password` |
  | Replit-injected `DATABASE_URL` and `PG*` | Absent, unless a test sets them | Present (superuser, `heliumdb`) |
  | Command | `npm test` (`unit`, `db`, `gate`) | `npm test` |
  | G0-01, G0-02 (commands) | Run on the laptop — Playwright needs the laptop's browsers — in the places §9.3 states | Not run |

  **The Replit gate procedure (RA1-01).** Before the first run, the PM reads the `datacl` of `heliumdb` and `ledger_test` and, if needed, the owner corrects `ledger_test` as §2.5 says (G0-25 asserts it); the gate does not run while `PUBLIC` holds a privilege on `heliumdb`. The PM pushes `backend` to GitHub, then runs in the Replit Shell:

  ```sh
  cd ~/workspace                                   # the "The-Ledger-main" checkout of main — left as it is
  git fetch --depth=1 origin backend               # fetch only the tip commit of backend
  git worktree add --detach /tmp/ledger-gate FETCH_HEAD
  cd /tmp/ledger-gate/The-Ledger
  printenv | grep -c '^LEDGER_.*_TEST='            # names only: expect 3 (the Secrets reached this shell)
  test ! -e .env                                   # the gate tree has no .env (git-ignored, never committed)
  npm ci --prefer-offline --no-audit --no-fund
  npm test
  cd ~/workspace && git worktree remove --force /tmp/ledger-gate && git worktree prune
  ```

  - **What the workspace keeps.** The workspace's working tree, branch, `node_modules` and the running Run-button processes are untouched. The gate tree has its own `node_modules`.
  - **Secrets.** Replit Secrets are exported into every Replit Shell, so the three `_TEST` URLs reach the gate. So do the injected `DATABASE_URL` and `PG*` variables, which G0-36(j) and G0-51 expect.
  - **Nothing outside the gate tree is read.** The harness reads only the process environment and files inside `/tmp/ledger-gate/The-Ledger`: its `vitest.config.ts`, its migrations, and its own `client/.env*` scan, of which there are none. G0-51's password file is a temporary file it creates itself. No gate test binds port 5000, which the workspace's running app uses: Supertest and the worker tests use in-process apps on ephemeral ports, and G0-38's refused port is found dynamically (RA1-04).
  - **After the run (v0.7)** the PM checks and records: no `gate_%` role remains (`SELECT rolname FROM pg_roles WHERE rolname LIKE 'gate\_%'` returns no row; the cleanup drops only roles that carry the `ledger-gate` label **and** match `^gate_(probe|extra)_`, §4.6); no stray `node` or `tsx` processes (the entry-point tests spawn real processes); no `ledger-gate-*` directories in the temp folder; and that the Linux-only SIGTERM test was reported as **passed**, not skipped (it is skipped on Windows, where a child process has no catchable SIGTERM, so the Replit run is its only home).
  - **No `.replit` dependency.** The gate does not use the `.replit` workflows (RA1-04), so it works before the RP-06 change reaches `main`.

  **What must differ: only the URLs.** Two tests, G0-36(j) and G0-51, prove the platform ignores Replit's injected superuser variables. They set `DATABASE_URL` and the `PG*` variables themselves, to a **throwaway role's** credentials (v0.7; never the owner's), so they test the same thing in both environments. On Replit the real injected values are present as well, which makes the Replit run the more realistic one. The guard's `heliumdb` check (§4.6) does not fire locally, where no `DATABASE_URL` names it.
- **Who builds the harness.** Nothing the implementer's branch needs may live in the test engineer's folders, because those files do not exist on that branch until the gate-test job merges (roster, Folder Ownership).

  | Created by | File | Does |
  |---|---|---|
  | platform engineer | `vitest.config.ts` | Three projects:<br>• `unit` — `server/**/*.test.ts`, except `*.db.test.ts` and `server/tests/**`; no database.<br>• `db` — `server/**/*.db.test.ts`, except `server/tests/**`.<br>• `gate` — `server/tests/gate/**/*.test.ts`.<br>`db` and `gate` use `fileParallelism: false` and the platform global setup below. All three use `passWithNoTests`. The config references **no** file under `server/tests/` |
  | platform engineer | `server/platform/testing/global-setup.ts` | Runs the guard (PS-22), drops leftover `gate_probe_%` / `gate_extra_%` roles (RB2-06), then rebuilds the test database (§4.6). Runs once per `db` or `gate` invocation |
  | platform engineer | `server/platform/testing/index.ts` | The test-only surface (rule 1a):<br>• `assertTestDatabase`, `rebuildTestDatabase`;<br>• the owner, `ledger_app` and `ledger_worker` clients for the test database;<br>• re-exports of what tests build processes from: `loadApiConfig`, `loadWorkerConfig`, `createLogger` (with an injectable output stream), `createApiApp`, `createOutboxWorker` with the test-only hooks `beforeFinish` and `afterSubscriber` (see the hook rule below), `buildRegistries`, a pool factory with an explicit `expectedRole` (G0-46(d)–(e)), `createSystemContext` |
  | test engineer | `server/tests/support/gate-fixtures.ts` | `ensureGateFixtures()` — idempotent; called in each gate file's `beforeAll` through the owner client. It creates the test-only schema `gate_test` with four tables:<br>• `probe_state (id uuid primary key, company_id uuid not null, value text)` — granted to `ledger_runtime`;<br>• `subscriber_effects (subscriber text, effect_key uuid, primary key (subscriber, effect_key))` — granted to `ledger_runtime`;<br>• `api_only (id uuid primary key)` — granted to `ledger_app` **only**, used by G0-25;<br>• `unique_probe (value text primary key)` — granted to `ledger_runtime`, used by G0-27(k): a duplicate insert produces a 23505 whose `detail` quotes the value |
  | test engineer | `server/tests/support/harness.ts`, `probe-modules.ts` (v0.7 hooks) | **`registerFixtureStep(step)`** appends a step to the ordered list `Harness.fixtures()` runs in each gate file's `beforeAll`: first `assertGrantsIntact` (the §3.5 grants), then `ensureGateFixtures`, then every registered step in order. A later phase adds its own set-up there (Phase 1: seeding companies) without editing a Phase 0 file. **`withPlatformStubs(modules)`** is the one hook every call site that builds an app, a registry or an entry-point sequence passes its modules through; today it returns them unchanged, and a later phase adds the platform-required stand-ins it needs there (Phase 1: a tenant-status stub that answers `active` for any gate company) |
  | test engineer | `server/tests/support/` (other files) | • Probe module registrations: probe routes in namespaces `/__probe`, `/__alpha`, `/__beta`; probe subscribers; probe ports, one of them `humanOnly`; catalogue entries `gate_test_probe` and `gate_test_job_probe` (`jobRequired`) for audit, and `GateProbeRecorded` and `GateJobProbeRecorded` (`jobRequired`) for events.<br>• Test app and worker builders.<br>• An ES256 key pair and portal secret generated per run, plus a token factory.<br>• In-memory log capture at level `debug`, so even debug lines are checked.<br>• The boundary scanner and `fixtures/boundaries/` |
  | test engineer | `server/tests/gate/phase-0-infrastructure/*.test.ts` | The G0 tests |

- **Test-only worker hooks cannot reach production.** The platform's production factory, `createOutboxWorker(deps)` in `server/platform/events/`, takes **no** hooks option. Internally the worker is built from a set of step functions: claim, recover, run-one-subscriber, finish, fail. The production factory passes the plain steps. The testing surface's own `createOutboxWorker(deps, hooks)` lives in `server/platform/testing/`, so it is never bundled. It *decorates* the step functions to call `afterSubscriber` after the run-one-subscriber step and `beforeFinish` before the finish step, then builds the worker from the decorated steps. The production code therefore contains no hook parameter and no hook call. G0-01 checks that `dist/worker.cjs` contains neither the string `beforeFinish` nor `afterSubscriber`.
- **Rules.**
  - "Refused with 42501" means PostgreSQL `insufficient_privilege`; "23514" means `check_violation`.
  - Tests change only per-database object grants, and restore them in `finally`. They never change the attributes or memberships of an existing role, because roles are cluster-wide (§4.6). The single exception, G0-46(d)–(e), creates and drops its own throwaway roles (attributes and cleanup: §4.6).
  - **One test database per concurrent runner (v0.7).** The global setup rebuilds the whole test database (§4.6), so two runs at once on one database break each other (during the build, a fix job's run made G0-18 and G0-46(b) fail in the PM's). Each concurrent runner therefore uses its **own** database whose name ends `_test` (the local mirror has `ledger_test`, `ledger_fix_test` and `ledger_pm_test`, with the same roles and ACL; Replit's gate uses `ledger_test`). No test may hard-code the database name: G0-46(c) asserts the guarded name.
  - **Real secrets never reach an assertion message or a log (v0.7).** Leak assertions report counts, booleans and positions, never the text they searched. The harness keeps a never-cleared capture of every log line any test produced; **when it closes, a suite-wide sweep fails the run if any captured line holds a real secret of this run** (the test database passwords, the generated JWT keys, the portal secret), reporting counts only.
  - Two companies (A and B) and a probe human actor (`ceo` user U1) are used throughout. All data is synthetic.

### 9.2 Gate item map

| Roadmap gate item / doctrine / review item | Tests |
|---|---|
| 1. Build and typecheck pass | G0-01 |
| 2. An audit write that fails rolls back its whole transaction | G0-03, G0-04, G0-05, G0-06 |
| 3. An event written in a rolled-back transaction is never delivered | G0-09, G0-10 |
| 4. A redelivered event is handled once by an idempotent subscriber | G0-12, G0-13, G0-14, G0-44 |
| 5. Application role cannot UPDATE or DELETE audit entries | G0-20, G0-21, G0-24, G0-25, G0-26, G0-45 |
| 6. No log line contains a request or response body | G0-27, G0-28 |
| Doctrine: audit immutability | G0-20, G0-21, G0-26, G0-43, G0-45 |
| Doctrine: transactional outbox integrity | G0-09 – G0-16, G0-22, G0-23, G0-24, G0-44, G0-50 |
| Doctrine: no sensitive data in logs | G0-27, G0-28, G0-36, G0-46 |
| Tenant context required (S-10; Shared Rules) | G0-07, G0-08, G0-17, G0-31, G0-49 |
| Causation recorded and unforgeable (§4.1) | G0-18, G0-19 |
| Frontend unchanged (§10.4; D-13) | G0-02, G0-37 |
| Test database isolation (D-12) | G0-39 |
| No Redis (D-10) | G0-42 |
| Module layout and boundaries (S-01) | G0-40, G0-41, G0-48 |
| Token handling (S-09, S-10) | G0-31 – G0-35 |
| Configuration (S-02) | G0-36, G0-37 |
| Health (S-08) | G0-38 |
| Error envelope and headers (S-06) | G0-29, G0-30 |
| Approval-effects port (D-17) | G0-41, G0-47 |
| **R2-B1** worker never holds API-only privileges | G0-21, G0-25 |
| **R2-B2** human-only ports | G0-41(p), G0-47 |
| **R2-01** forged and expired contexts | G0-08, G0-19(f) |
| **R2-02** causation actor hidden | G0-19(g) |
| **R2-03** system surface not reachable from modules | G0-40 (rule 11) |
| **R2-04** declarative public routes, namespaces, `contextOf` | G0-41(j)–(m), G0-48 |
| **R2-05** column-level INSERT | G0-20, G0-22, G0-24 |
| **R2-06** no savepoints | G0-07 |
| **R2-07** no module database access | G0-40 (rule 10) |
| **R2-08** tenant stamping, `app.company_id` | G0-49 |
| **R2-09** owner DML refused; no owner URL at runtime | G0-45, G0-36(j) |
| **R2-10** runtime role self-check | G0-46 |
| **R2-11** PUBLIC defaults revoked | G0-25 |
| **R2-12** guard robustness | G0-39 |
| **R2-13** logging gaps, route templates, value caps | G0-05, G0-27(k)–(n), G0-29 |
| **R2-14** JWT and configuration hardening | G0-32(n)–(t), G0-36(e)–(i) |
| **R2-15** response headers, no CORS, `/health` dedupe | G0-30, G0-38 |
| **R2-16** audit and event catalogues | G0-05, G0-41(n)–(o), G0-50 |
| **R2-17** requeue and recovery safety | G0-12(a), G0-44 |
| **R2-18** test code never reaches production | G0-01, G0-40 (rule 1a) |
| **OQ-09** stale-lock recovery counts as an attempt | G0-44 |
| **R3-09** worker submission inserts exclude approval columns | Phase 4 gate obligation (§4.10); no Phase 0 table is affected |
| **R3-10** catalogue ownership; module-bound units | G0-50(e)–(g), G0-47(f) |
| **R3-11** port implementation reachable only through `bind` | G0-40 (rule 12) |
| **R3-15** port role list | G0-47(d) |
| **R3-17** default `EXECUTE` revoke; frontend env files | G0-25, G0-36(k) |
| **R3-04** lock heartbeat covers the whole batch | G0-14(d) |
| **R3-07** finish guard | G0-14(c) |
| **R3-12** self-check: effective memberships and privileges | G0-46(d)–(e) |
| **R3-13** nested errors made safe | G0-27(k) |
| **R3-14** `route` on 500s; undecodable parameter | G0-27(o)–(p) |
| **R3-16** case-sensitive `Bearer` | G0-32(r); recorded in §10.3 |
| **RP-01** `LEDGER_`-prefixed database variables; no `DATABASE_URL` fallback | G0-36(j), G0-39(p), G0-46(c) |
| **RP-02** only `server/platform/config/` reads the environment; runtime loaders ignore owner and `PG*` variables | G0-36(j), G0-40 (rule 13), G0-46(a), (c) |
| **RP-03** complete URLs and explicit pool settings; no libpq fallback | G0-51, G0-39(o), G0-36(l) |
| **RP-04** superuser owner: rebuild excludes system schemas; runtime roles cannot disable triggers | G0-39(q), G0-20, G0-45, G0-46(d) |
| **RP-05** two test environments | §9.1; the PM's Replit gate run |
| **RP-06** worker workflow on Replit; always-on worker deployment | §2.5 TOML (commit 8, reviewed); Phase 9 obligation (§4.10) |
| **RP-07** Replit Secrets, proxy, iframe, HMR, port | G0-30 (frame denial only on API paths), G0-02; review |
| **RB2-01** rule 13 by allowlist, not by literal text | G0-40 |
| **RB2-02** owner variables scrubbed after loading | G0-36(o) |
| **RB2-03** TLS fails closed in production | G0-36(m) |
| **RB2-04** no `.env` on Replit | G0-36(n) |
| **RB2-05** migration lint | G0-40 (migration fixtures) |
| **RB2-06** bounded throwaway roles; leftovers dropped | G0-46(d)–(e); global setup |
| **RB2-07** no migration URLs in production Secrets; no runtime-executable `SECURITY DEFINER` | Phase 9 and every-phase obligations (§4.10) |
| **RB2-08** owner tools, collaborators, mirror binding, `helium` password auth | §2.5, §3.6; review |

### 9.3 Build and frontend

| ID | Protects | Attack / check | Pass when |
|---|---|---|---|
| G0-01 **Command** | Gate item 1; R2-18 | Run `npm run check` (both `tsc` passes, including the test tsconfig) and `npm run build`. Then, from the app folder **with a `.env` file present** that sets every variable, run each bundle with an emptied environment (`env -i PATH="$PATH" node dist/index.cjs`, then the same for `dist/worker.cjs`). Then run both bundles again with **`VITEST=1`** added to the otherwise emptied environment, with the same `.env`. Finally, search both bundles for test-only strings | **Where:** at the gate, the PM runs G0-01 in the integration worktree **after** G0-02. For its bundle step only, the PM writes a temporary `.env` there from the local-mirror credentials file, and deletes it as soon as the step ends, so G0-02 always sees no `.env`. An implementer runs it in its own worktree, which already has the mirror `.env`. Both commands exit 0, and `dist/index.cjs`, `dist/worker.cjs` and `dist/public/index.html` exist. Run with an emptied environment, the API exits 1 with a `ConfigError` naming the four backend variables, and the worker exits 1 naming `LEDGER_WORKER_DATABASE_URL`. **With `VITEST=1` both bundles exit 1 with a `ConfigError` naming `VITEST`** (round 2). This proves the CommonJS bundles load (including the bundled `jose`), that a built bundle always runs as production, and that it never reads `.env` (§4.6). **Neither bundle contains** `__probe`, `gate_test`, `platform/testing`, `rebuildTestDatabase`, `GateProbeRecorded`, `server/tests`, `beforeFinish` or `afterSubscriber` (R2-18; test-only worker hooks) |
| G0-02 **Command** | Frontend unchanged (D-13) | **Where (RA1-02):** in the PM's **integration worktree**, which has no `.env`. Before starting, the PM checks that `test ! -e .env` succeeds and that `printenv \| grep -E '^(LEDGER_\|JWT_\|PORTAL_JWT_SECRET)'` prints nothing. Then start `npm run dev`, confirm `GET /health` returns `{"status":"ok","mode":"frontend_only"}`, and run the full Playwright suite (`npx playwright test`). There is no flag that disables the backend; frontend-only mode comes only from the variables being absent (§4.6) | The same pass count as `backend` before Phase 0, with no new failures. The server log shows the single frontend-only `WARN` line, and `/health` reported `frontend_only` before the suite started |

### 9.4 Audit atomicity and the Unit of Work — gate item 2

| ID | Protects | Attack | Pass when |
|---|---|---|---|
| G0-03 | Audit Doctrine; BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Audit Write Path ("If the audit write fails, the entire transaction rolls back") | Inside `runInTransaction` (company A, actor U1): insert a `probe_state` row, `uow.events.record` a probe event, then `uow.audit.append`. Beforehand, the owner temporarily revokes `INSERT` on `audit.audit_entries` from `ledger_runtime`, so this is a real database-level failure | `runInTransaction` rejects. No `probe_state` row, outbox row or audit row exists afterwards.<br>**(atomic, v0.7)** The same writes with the privilege **intact**: `append` and `record` both succeed, then the work throws. Pass when nothing exists afterwards, and a read on **another connection** saw nothing mid-unit (the rows are invisible until commit); a control where the work does not throw shows the same writes invisible mid-unit and present after the commit |
| G0-04 | Unit of Work poisoning (§4.4) | Same set-up, but the work function **catches** the audit error and returns normally — a careless use case trying to commit without its audit entry | `runInTransaction` rejects with `AuditWriteFailedError` (cause: the 42501). No `probe_state` row and no outbox row |
| G0-05 | Same, for validation and catalogue failures (R2-13, R2-16) | Each case follows a `probe_state` insert, and each is run again with the error swallowed. `append` with:<br>(a) `entryType: 'Timesheet Approved'`;<br>(b) a destination type without an ID;<br>(c) a non-serialisable value;<br>(d) an entry type not in any catalogue;<br>(e) `gate_test_job_probe` (`jobRequired`) without `jobId`;<br>(f) a `newValue` of 65 KB;<br>(g) an unknown key `actorRole` | Each rejects, and no `probe_state` row survives. `gate_test_job_probe` **with** a `jobId` succeeds |
| G0-06 | No write outside a transaction | Keep a reference to `uow` and call `uow.audit.append` and `uow.events.record` after `runInTransaction` has resolved, and again after it has rejected | Both throw `UnitOfWorkClosedError`; no rows are written |
| G0-07 | One transaction per use case; no savepoints (R2-06) | (a) Call `runInTransaction` inside another unit's work function.<br>(b) Inside a unit, call `uow.tx.transaction(async t => …)`.<br>(c) As (b), swallow the error, write a `probe_state` row, and make an audit write fail and swallow that too | (a) and (b) throw `NestedUnitOfWorkError`. (c) The unit still rolls back (poisoned): no `probe_state` row. No savepoint was ever issued — checked with a statement log on the client |
| G0-08 | "Missing `company_id` in any query is a runtime error" (BACKEND_LAYERING_ARCHITECTURE.md); genuine, live contexts (R2-01) | From untyped code (`as any`), call `runInTransaction`, `tenantWhere` and `tenantValues` with:<br>(a) company ID `undefined`, `''` or `'not-a-uuid'`;<br>(b) an object literal shaped like a context;<br>(c) `{ ...genuineCtx }`, `Object.assign({}, genuineCtx)` and `structuredClone(genuineCtx)`, each unchanged and each with a changed `companyId`, `actor` or `causation`;<br>(d) an attempt to assign to a genuine context's `companyId` or `actor.role`;<br>(e) a request context captured in a probe route, used in `runInTransaction` after the response has finished | (a) `MissingTenantContextError`; (b) and (c) `ForgedContextError`; (d) a `TypeError` (frozen), with the context unchanged; (e) `ContextExpiredError`. Every refusal happens **before** any SQL runs — checked by a statement counter on the `ledger_app` client |

### 9.5 Outbox integrity — gate items 3 and 4

| ID | Protects | Attack | Pass when |
|---|---|---|---|
| G0-09 | Gate item 3 | Record a probe event in a unit whose work then throws. Run `worker.runOnce()` twice | The probe subscriber is never called. No outbox row and no `event_log` row exist for that event |
| G0-10 | Gate item 3, combined with item 2 | Record a probe event, then make the audit write fail (as G0-03) and swallow the error (as G0-04). Run the worker | As G0-09 |
| G0-11 | Delivery happy path; tenant context; envelope | Commit a probe event for company A as U1, with two subscribers registered. Run the worker | Each subscriber is called once and receives the documented envelope (§4.5: `eventId`, `eventType`, `eventVersion "1.0"`, ISO `occurredAt`, `companyId` A, `actorId` U1, the source fields, `jobId`, payload). The outbox row becomes `delivered`, with `delivered_at` set, the lock cleared and both names in `delivered_subscribers`. Exactly one `event_log` row exists, matching the envelope |
| G0-12 | Gate item 4 | (a) **Subscriber idempotency under a full redelivery.** After G0-11 delivers, the owner resets the row to `pending` with `delivered_subscribers = '{}'`. This is *not* a requeue, which never clears that column (§4.5, R2-17); it models any duplicate delivery the platform cannot prevent. Run the worker again. The probe subscriber is idempotent: it inserts into `subscriber_effects`, keyed on `eventId`, with `ON CONFLICT DO NOTHING`.<br>(b) Two subscribers, A and B, each write an effect row. B counts its calls in an in-memory counter local to the test; on its first call it writes its effect row and *then* throws, so its rollback is observable | (a) The subscriber was called twice, but `subscriber_effects` has one row. There is still exactly one `event_log` row, and the status is `delivered`.<br>(b) After the first cycle, B's effect row is absent (its transaction rolled back) and A's is present. After the second cycle, A has been called **once** (it was skipped on the retry) and B twice. Each has one effect row, `retry_count = 1`, and the status is `delivered` |
| G0-13 | Claim exclusivity | Commit 30 probe events. Run two worker instances' `runOnce()` concurrently, on separate `ledger_worker` connections | Every event is delivered, and each subscriber was called exactly once per event: no event was claimed by both workers (a call log keyed by event, plus the `locked_by` history in the logs). There are 30 `event_log` rows |
| G0-14 | Fencing after stale-lock recovery | (a) W1 and W2 are worker instances on separate `ledger_worker` pools, built with `OUTBOX_BASE_BACKOFF_MS = 5000`. **Recovery tests do not wait for a backoff: after a recovery the owner sets `next_attempt_at = now()` to make the row due.** The 5 s figure keeps the arithmetic of §4.5 (production numbers are not a test contract), and a row that is not made due is provably not claimed. The probe subscriber's **first statement is `await latch`**: it waits before any write, so W1's open subscriber transaction holds no row or key lock while it waits. Only after the latch does it insert a `probe_state` row tagged with the calling worker's ID, and its `subscriber_effects` row (`ON CONFLICT DO NOTHING`).<br>Steps:<br>1. Start `W1.runOnce()` without awaiting it, and wait for the subscriber's "reached latch" signal.<br>2. The owner moves `locked_at` back 10 minutes.<br>3. `await W2.runOnce()`: W2 recovers the row (`failed`, `retry_count = 1`, OQ-09). After the owner has made the row due, `await W2.runOnce()` again: W2 claims and delivers the row. The latch holds only the first invocation (W1's), so W2's call of the subscriber runs straight through.<br>4. Release W1's latch and await W1.<br>**(a2) (v0.7)** The same set-up, but W2's subscriber also waits on a second latch **after** W2 has claimed the row: W1 is released **while the row is still `processing`, locked by W2**. This is the case where a missing `locked_by` guard (a status check alone) would let W1 commit.<br>(b) Simulate a finish that lost its lock after every subscriber had committed: the owner sets a row to `failed`, clears the lock and leaves every subscriber name in `delivered_subscribers`. Run one worker.<br>(c) **Finish guard (R3-07).** The worker is built through the testing surface with a `beforeFinish` hook, a test-only option that `server/worker.ts` never sets. The hook runs after every subscriber has committed: in it, the owner sets the row's `locked_by` to `'other'`. Then the finish runs.<br>(d) **Heartbeat covers the batch (R3-04).** `OUTBOX_BATCH_SIZE = 2`, with two committed events. The first event has subscribers A and B; an `afterSubscriber` hook records the database clock as soon as A has committed, and B then waits on a latch. While B waits, read the second row's `locked_at`. Then release the latch | (a) W1's subscriber transaction ends with `LockLostError`, and no `probe_state` row tagged W1 exists (it was rolled back). W1 writes no failure, no `delivered` and no `event_log` row. Final state: one effect row, one `probe_state` row tagged W2, one `event_log` row, `delivered` by W2. The test has a 30-second timeout, and each await in it is bounded at 10 seconds, so a lock wait fails the test rather than hanging it.<br>(b) No subscriber is called, the row becomes `delivered`, and there is exactly one `event_log` row.<br>(c) The finish updates no row and rolls back: there are **zero** `event_log` rows, and the row is still `processing` with `locked_by = 'other'`. A missing `locked_by` guard on the finish would fail this test.<br>(d) The second row's `locked_at` is at or after the recorded clock reading — it was refreshed after A committed, although its own processing had not started. Both events are then delivered.<br>(a2) W1's subscriber transaction is fenced out by `locked_by` alone: no `probe_state` row tagged W1 exists, exactly one effect row and one `event_log` row exist, and the row is `delivered`, `locked_by` cleared, by W2 |
| G0-15 | Retry, backoff and dead letter (§4.5) | Set `OUTBOX_MAX_ATTEMPTS = 5` and `OUTBOX_BASE_BACKOFF_MS = 20`. The subscriber always throws `new Error('boom')`, and the payload contains the marker `PAYLOAD-MARKER-15`. Run cycles, waiting past `next_attempt_at` each time. Read the database clock just before and just after each `runOnce()`, giving `t_before` and `t_after` | After failure n (1–4): status `failed`, `retry_count` = n, and `next_attempt_at` lies between `t_before + d` and `t_after + d`, where `d = 20 × 2^(n−1)` ms (20, 40, 80, 160). After failure 5: status `dead_lettered`, `dead_lettered_at` set, the row is never claimed by later cycles, and there is no `event_log` row. `last_error` names the subscriber and contains no marker. There is exactly one `ERROR` log line for the dead letter, and no log line contains the marker |
| G0-16 | Backoff is respected | After failure 1 (base backoff 10 s), run `runOnce()` immediately | The row is not claimed and the subscriber is not called |
| G0-17 | Every event is handled in its own tenant's context | Commit events for companies A and B. The subscriber writes an audit entry and a `probe_state` row, using `uow.context.companyId` | Each subscriber's context company matches its event's company. The audit entries carry that `company_id`, `actor_role = 'system'` and `actor_id IS NULL` |
| G0-44 | Stale-lock recovery counts as an attempt (OQ-09 ruling); recovery never forgets delivered subscribers (R2-17) | Two subscribers, A and B. The owner sets a committed event's row to `processing`, with a `locked_at` older than the stale timeout, `locked_by = 'ghost'` and `delivered_subscribers = '{A}'` — a worker that crashed after A committed. Run one cycle. Then repeat the crash simulation (stale `processing`, `locked_by = 'ghost'`) until five recoveries have happened | After the first recovery: status `failed`, `retry_count = 1`, `delivered_subscribers` still `{A}`, and `last_error` names the stale lock. The next delivery calls **only B**. In the repeated case, the fifth recovery sets status `dead_lettered`, `retry_count = 5`, and logs one `ERROR` line; the row is never claimed again |

### 9.6 Causation

| ID | Protects | Attack | Pass when |
|---|---|---|---|
| G0-18 | Traceability (§4.1; BACKEND_OBSERVABILITY_ARCHITECTURE.md) | U1 commits event E1 through a probe route. Subscriber S1 handles E1, writes an audit entry and records event E2. Subscriber S2 handles E2 and writes an audit entry | S1's audit row has `causation_event_id = E1` and `causation_actor_id = U1`. E2's outbox and `event_log` rows have `actor_id NULL`, `causation_event_id = E1` and `causation_actor_id = U1`. S2's audit row has `causation_event_id = E2` and `causation_actor_id = U1`, so the human is carried through the chain. U1's own audit row (written by the route) has both causation columns `NULL` |
| G0-19 | Causation cannot be forged or read by module code (R2-01, R2-02) | (a) `append` and `record` with the extra keys `causationEventId`, `causationActorId`, `companyId`, `actorId`, `actorRole`, `occurredAt`.<br>(b) Caller `metadata` with `requestId` / `runId` keys.<br>(c) `runInTransaction` with an object-literal context that includes `causation`.<br>(d) `createSystemContext(A, 'script')`, then a write.<br>(e) As `ledger_app`, raw SQL inserts: an audit row with `causation_event_id` set and `actor_role = 'ceo'`; one with `causation_actor_id` but no `causation_event_id`; an outbox row with `causation_event_id` and a non-null `actor_id`.<br>(f) Inside a subscriber, `{ ...uow.context, causation: null }`, `{ ...uow.context, actor: { kind: 'user', … } }` and `Object.assign` copies, each passed to `runInTransaction` and to a probe port.<br>(g) Inside a subscriber, inspect `uow.context.causation` with `Object.keys`, `JSON.stringify` and `Reflect.ownKeys`.<br>**(payload, v0.7)** `record` with payloads of exactly 65,536 bytes serialised, of 65,537 bytes, and of 80,000 bytes, and a 1,000-byte control | (a) Rejected by the strict input schemas; nothing written.<br>(b) The context's values win.<br>(c) Refused: not a platform context.<br>(d) The row has causation `NULL`.<br>(e) Each refused with 23514.<br>(f) Each refused with `ForgedContextError` before any SQL (v0.7: a copy passed to the probe human-only port may instead raise `HumanActorRequiredError` — either way nothing is written).<br>(g) Only `eventId` is visible, and U1's ID appears nowhere in the output.<br>(payload) 65,536 bytes is accepted; 65,537 and 80,000 are refused with nothing written (§4.4); the 1,000-byte control succeeds |

### 9.7 Database roles, grants and triggers — gate item 5

Every test in this group connects as the named role, runs the statement, and expects the stated result. Each "refused" case is also checked with `has_table_privilege` / `has_column_privilege`, so a test cannot pass by accident — for example because the row it targeted did not exist.

| ID | Role and table | Attack | Pass when |
|---|---|---|---|
| G0-20 | `ledger_app` on `audit.audit_entries` | `UPDATE … SET entry_type = 'x'`; `DELETE`; `TRUNCATE`; `ALTER TABLE … DISABLE TRIGGER ALL`; `DROP TABLE`; `CREATE TABLE audit.x (…)`; `SET session_replication_role = replica`, which would switch the triggers off (RP-04); `INSERT` naming `audit_id`, naming `occurred_at`, and naming `sequence_no` with `OVERRIDING SYSTEM VALUE` (R2-05); an explicit-column `INSERT` of only the granted columns; `SELECT` | Everything is refused (42501, or "must be owner") except the explicit-column `INSERT` and the `SELECT`, which succeed. The successful insert also proves that no sequence grant is missing for `sequence_no` |
| G0-21 | `ledger_worker` on `audit.audit_entries` | The same statements | The same results: the worker holds only what `ledger_runtime` grants (R2-B1). From Phase 5's migration 0064 its `SELECT` is of `audit_id` only |
| G0-22 | `ledger_app` on `intelligence.event_outbox` | `UPDATE … SET status = 'delivered'`, and the same for each delivery-state column; `DELETE`; `TRUNCATE`; `INSERT` naming `status`, naming `delivered_subscribers`, naming `next_attempt_at`, naming `created_at` and naming `occurred_at` (R2-05); an explicit-column `INSERT` of the envelope columns; `SELECT` | Every `UPDATE`, `DELETE`, `TRUNCATE` and non-envelope `INSERT` is refused: **the API role cannot change delivery state, or set it at insert**. The envelope-column `INSERT` and the `SELECT` succeed |
| G0-23 | `ledger_worker` on `intelligence.event_outbox` | `UPDATE` of each delivery-state column; `UPDATE` of each envelope column (`payload`, `company_id`, `event_type`, `actor_id`, `job_id`, `causation_event_id`, `causation_actor_id`, `occurred_at`, `source_object_id`); `DELETE`; `TRUNCATE` | The delivery-state updates succeed. Every envelope update, `DELETE` and `TRUNCATE` is refused |
| G0-24 | `intelligence.event_log` | As `ledger_app`: `INSERT`, `UPDATE`, `DELETE`. As `ledger_worker`: an `INSERT` of the copied columns; an `INSERT … ON CONFLICT (event_id) DO NOTHING` of a duplicate; an `INSERT` naming `event_log_id` or `logged_at`; `UPDATE`; `DELETE`; `TRUNCATE` | `ledger_app` can only `SELECT`. `ledger_worker` can insert the copied columns, and the duplicate is silently skipped. Everything else is refused |
| G0-25 | Role attributes, memberships and PUBLIC defaults (§3.5; R2-B1, R2-11) | Query `pg_roles`, `pg_auth_members`, ownership in `pg_class` / `pg_namespace` / `pg_proc`, `has_schema_privilege`, `has_database_privilege`, `has_function_privilege` and `aclexplode` on the three tables. Then, as `ledger_worker`, `INSERT` into `gate_test.api_only`, which is granted to `ledger_app` only | `ledger_runtime` is `NOLOGIN`. None of the three runtime roles is superuser, `CREATEDB`, `CREATEROLE`, `REPLICATION` or `BYPASSRLS`. `ledger_app` and `ledger_worker` are each members of `ledger_runtime` only, and **not of each other**. No runtime role owns any object in `audit`, `intelligence` or `drizzle`, has `USAGE` on schema `drizzle`, or has `CREATE` on `audit`, `intelligence` or `public`. Neither login role has `TEMPORARY` on the database, and neither has `EXECUTE` on `audit.refuse_change()`. `PUBLIC` holds no privilege on the three tables, no `CONNECT` or `TEMPORARY` on the database, and no `CREATE` on `public`. The worker's insert into `api_only` is refused with 42501: **an API-only grant never reaches the worker**. A function the owner creates during the test in `gate_test` is not executable by `PUBLIC`, which shows the default-privilege revoke works (R3-17) |
| G0-26 | Database constraints hold against direct SQL | As `ledger_app`, insert an audit row with `actor_role = 'system'` and a non-null `actor_id`; one with `actor_role = 'ceo'` and a null `actor_id`; one with an `entry_type` of `'X'`; and one with a destination type but no ID. Insert outbox rows with an array `payload` and with `status = 'done'`, supplied through an owner-run insert because `ledger_app` cannot name `status` | Each is refused with 23514 |
| G0-45 | Owner DML is refused too (R2-09) | As the **owner**: `UPDATE`, `DELETE` and `TRUNCATE` on `audit.audit_entries` and on `intelligence.event_log`. Then list `pg_trigger` for both tables | Each statement fails with the trigger's `insufficient_privilege` exception, and the rows are unchanged. All four triggers exist and are enabled. The global setup's `DROP SCHEMA … CASCADE` rebuild succeeded at the start of the run, which shows the triggers do not block it |
| G0-46 | Runtime role self-check (R2-10); no owner credentials at runtime (R2-09) | (a) Build the full-mode API with `LEDGER_APP_DATABASE_URL` set to the **owner** test URL, then call `/health` and a probe route. (b) Build the worker with `LEDGER_WORKER_DATABASE_URL` set to the `ledger_app` test URL and run `runOnce()`. (c) **Replit's shape (RP-02).** Set `DATABASE_URL` and the `PG*` variables as Replit does, **to a throwaway role's credentials, never the owner's** (v0.7, `server/tests/support/replit-shape.ts`: the role is created `NOLOGIN`, `VALID UNTIL` two minutes ahead, `CONNECTION LIMIT 2`, and dropped afterwards), with `PGDATABASE` naming `heliumdb`. Build the full-mode API from complete `LEDGER_APP_DATABASE_URL_TEST` settings, then run a probe query.<br>(d) **Effective memberships (R3-12).** The owner creates a throwaway login role `gate_probe_<random>` (created `NOLOGIN`, `VALID UNTIL` 2 minutes ahead, `CONNECTION LIMIT 2`; RB2-06, v0.7), granted `ledger_runtime`, and a throwaway group role `gate_extra_<random>`. The test builds a pool through `server/platform/testing/` with `expectedRole` set to the throwaway name. It connects once as granted, then again after granting it `gate_extra_<random>`, and then after granting it `pg_write_all_data` instead. This case is unconditional: the owner is a superuser on both hosts, so it can always grant `pg_write_all_data` (RP-04).<br>(e) **Effective privileges (R3-12).** As (d), with `ledger_runtime` only, but the owner grants the throwaway role `UPDATE (payload)` on `intelligence.event_outbox` directly. Every throwaway role is dropped in `finally`.<br>(f) **Bounded roles and cleanup (RB2-06).** Read `rolvaliduntil` and `rolconnlimit` for the throwaway role. Then, as the owner, create a leftover role `gate_probe_leftover_<random>` and run the global-setup cleanup function | (a) Every connection is refused: `/health` returns 503 and the probe route 500. An `ERROR` line names the failed condition ("owns platform schema" or "unexpected role") and the role name, but never the URL or password.<br>(b) Refused with "unexpected role"; nothing is claimed.<br>(c) The connection is made, and the self-check passes, as `ledger_app` on the guarded test database. The probe query's `current_user` is `ledger_app`: the injected variables had no effect.<br>(d) The first connection is **accepted**, so the check does not refuse everything. Each later one is refused with "unexpected memberships", **naming the extra role** (every unexpected role, sorted; `RuntimeRoleError.unexpectedRoles`, phase-0-fix-1, v0.7).<br>(e) Refused with "can rewrite envelope".<br>(f) `rolvaliduntil` is within 2 minutes of now and `rolconnlimit = 2` (v0.7; the role is `NOLOGIN` until just before a connect attempt). After the cleanup, the leftover role no longer exists in `pg_roles` |

### 9.8 Logging — gate item 6

Each request in these tests carries a unique marker string (`MARK-<test>-<random>`). After the test, **every** captured log line, at level `debug`, is searched for every marker.

| ID | Protects | Attack | Pass when |
|---|---|---|---|
| G0-27 | Gate item 6; roster doctrine; R2-13 | Against the full-mode test app, using a probe route `POST /api/v1/__probe/echo` (test registration only; it returns the body it received):<br>(a) a JSON body containing a marker, which is echoed in the response;<br>(b) a marker in the query string;<br>(c) a marker in a `Cookie` header and as an extra `X-Request-Id`;<br>(d) a malformed JSON body that starts with a marker (V8 quotes it);<br>(e) a body failing Zod validation, with a marker as the invalid enum value;<br>(f) a body over 1 MB that contains a marker;<br>(g) a probe route that passes a marker into a failing query, `SELECT $1::uuid` → 22P02, whose message quotes the value;<br>(h) a probe route that runs a failing Drizzle insert with a marker as a bound parameter;<br>(i) a probe route that throws `new Error('internal')` after reading a marker-bearing body;<br>(j) a valid platform token whose claims carry a marker in `email`;<br>(k) a probe route that inserts the marker twice into `gate_test.unique_probe`. The 23505 error's enumerable `detail` reads `Key (value)=(MARK…) already exists`. The route logs the error under the key `failure` (not `err`), then nested as `{ context: { errors: [e] } }`, then as a Drizzle query error carrying the marker as a bound parameter, nested the same way (R3-13);<br>(l) `Content-Type: application/json; charset=x-MARK…`;<br>(m) a marker as an unmatched path, `GET /api/v1/MARK…` with a valid token;<br>(n) a marker as a non-UUID value of a matched path parameter, `/api/v1/__probe/items/:id`;<br>(o) `GET /api/v1/__probe/MARK…`, where the probe router's router-level middleware throws for that path, so the request ends in a 500 without matching a route (R3-14);<br>(p) a path parameter that cannot be URL-decoded, `/api/v1/__probe/items/MARK%E0%A4%A` (R3-14) | No log line contains any marker or any token. Responses: (d) `400 MALFORMED_JSON`; (e) `400 VALIDATION_ERROR`; (f) `413`; (g)–(i) `500 INTERNAL_ERROR` with the generic message; (l) `415 UNSUPPORTED_MEDIA_TYPE`; (m) `404`. The responses to (d), (g)–(i) and (l) contain no marker either. The request line for (m) has `route: "<unmatched>"`, and the line for (n) has `route: "/api/v1/__probe/items/:id"`. (o) gets `500 INTERNAL_ERROR`, and both its `ERROR` line and its request line have `route: "<unmatched>"`. (p) gets `400 BAD_REQUEST`. Exactly one request line is written per request. **(k) is checked first against an unprotected logger:** with `formatters.log` disabled, the same calls must leak the marker, which proves the case is not vacuous (R3-07) |
| G0-28 | Worker logs carry no payloads | Commit an event whose payload contains a marker. The subscriber fails once, then succeeds | No worker log line contains the marker. The lines name `eventId`, `eventType`, `companyId`, the subscriber and the attempt number |
| G0-29 | Log structure and correlation (BACKEND_OBSERVABILITY_ARCHITECTURE.md, Log Structure; R2-13) | Send requests to `/health`, to an unknown `/api/v1` path with a valid token, to a probe route that writes its own log line, and to a probe route whose literal path is 300 characters long | Every request line has `level` (upper-case label), ISO `timestamp`, `requestId`, `method`, `route` (a template, or `<unmatched>`, never a raw path or query string), `statusCode` and `durationMs`. Authenticated lines also have `companyId` and `userId`. The probe route's own line carries the same `requestId`. The 300-character route is logged truncated to 256 characters. The `X-Request-Id` response header equals the logged `requestId` and is never the value the client sent. `/health` lines are at `DEBUG` |
| G0-30 | Error envelope and response headers (BACKEND_API_ARCHITECTURE.md; R2-15) | Trigger responses with status 400, 401, 404, 413, 415 and 500, plus the frontend-only 503, each sent with an `Origin: https://evil.example` header. Also request `/health` and a frontend path | Each error body is exactly `{ error: { code, message, details, requestId } }`: `details` is an object, `requestId` equals the header, and there is no `stack`. A 500 message is "An unexpected error occurred." even when the thrown error's message differs. Every `/api`, `/portal/v1` and `/health` response carries `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and the JSON CSP. **No** response, frontend included, has `X-Powered-By` or any `Access-Control-*` header |

### 9.9 Tokens, tenant context and routing

| ID | Protects | Attack | Pass when |
|---|---|---|---|
| G0-31 | Tenant context from the token (S-10) | A valid platform token for company A, user U1, role `pm`, calls a probe route that returns `contextOf(req)` | The context is company A, actor `{ kind: 'user', userId: U1, role: 'pm' }`, `causation: null` |
| G0-32 | Token verification rules (§4.3; R2-14) | On the probe route, send:<br>(a) no `Authorization` header;<br>(b) a `Basic` scheme;<br>(c) an expired token;<br>(d) a valid token with one signature byte changed;<br>(e) `alg: none`;<br>(f) an HS256 token signed with `PORTAL_JWT_SECRET` and carrying platform claims (algorithm confusion);<br>(g) an ES256 token signed by a different key pair;<br>(h) the wrong `aud`;<br>(i) the wrong `iss`;<br>(j) no `company_id`;<br>(k) `company_id: 'not-a-uuid'`;<br>(l) `role: 'client'` in a platform token;<br>(m) a valid token in the query string only;<br>(n) a token with no `exp`;<br>(o) `exp` 24 hours after `iat`;<br>(p) `iat` 10 minutes in the future;<br>(p2) `iat` a few seconds ahead, and 2 minutes ahead, on both surfaces (D-55);<br>(q) a non-integer `iat`;<br>(r) the scheme as `bearer` or `BEARER`, or followed by two spaces;<br>(s) an `Authorization` header of 5 000 characters;<br>(t) two tokens separated by a comma. From v0.8 the baseline claims include `sid` (§4.11.7) | (c) gets `401 TOKEN_EXPIRED`. (p2) a few seconds ahead is accepted. Every other case gets `401 UNAUTHENTICATED`. Every 401 carries `WWW-Authenticate`, and the probe handler never runs |
| G0-33 | Token types cannot be swapped (roadmap Phase 6a gate) | A valid **portal** token on `/api/v1/__probe`; a valid **platform** token on `/portal/v1/__probe` | Both get `401`, and neither handler runs |
| G0-34 | Portal middleware | A valid portal token on `/portal/v1/__probe` | The context actor is `{ kind: 'portal_user', portalAccountId, clientId, role: 'client' }`, with the token's company |
| G0-35 | Unmatched API paths never reach the frontend | Send `GET /api/v1/nothing` with a valid token and without one; `GET /api/foo`; `GET /portal/v1/nothing` with a valid portal token | In that order: `404 NOT_FOUND` envelope, `401`, `404`, `404`. None returns HTML |
| G0-48 | Namespaces, public routes and `contextOf` (R2-04) | Two probe modules: Alpha owns `/__alpha` and declares a public route `POST /__alpha/login`; Beta owns `/__beta`. Alpha's router has router-level middleware that sets the header `X-Alpha`. Requests:<br>(a) `GET /api/v1/__beta/x` with a valid token;<br>(b) `POST /api/v1/__alpha/login` without a token;<br>(c) `GET /api/v1/__alpha/login` without a token;<br>(d) the public handler calls `contextOf(req)`;<br>(e) a probe handler **calls `contextOf(req)`** after an `await setTimeout(0)`, outside the request's `AsyncLocalStorage` scope (v0.7 reading: it is `contextOf`, which reads the per-request store, that must keep working there) | (a) The response has no `X-Alpha` header: Alpha's middleware never runs on Beta's paths. (b) Reaches the public handler. (c) `401` — only the declared method and path are public. (d) `500 INTERNAL_ERROR`, with `MissingRequestContextError` in the log. (e) `contextOf` still returns the request's context, because it does not depend on `AsyncLocalStorage` |

### 9.10 Configuration, modes, health and the test-database guard

| ID | Protects | Attack | Pass when |
|---|---|---|---|
| G0-36 | Fail fast without leaking values (S-02; R2-09, R2-14) | `loadApiConfig` with:<br>(a) three of the four backend variables, each set to a marker;<br>(b) `NODE_ENV=production` and none of them;<br>(c) a mismatched key pair;<br>(d) a `PORTAL_JWT_SECRET` that decodes to 10 bytes;<br>(e) every value from the committed `.env.example`;<br>(f) all four set, but `LEDGER_APP_DATABASE_URL=""`;<br>(g) `PORTAL_JWT_SECRET` set to the text of `JWT_PUBLIC_KEY`;<br>(h) a 40-character `PORTAL_JWT_SECRET` that decodes to 30 bytes;<br>(i) an extra `VITE_JWT_SECRET` variable;<br>(j) **Replit's injected variables are never read (RP-02).** `NODE_ENV=production`, all four set, plus — each set to an owner (superuser) value containing a marker — `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `LEDGER_MIGRATION_DATABASE_URL` and `LEDGER_MIGRATION_DATABASE_URL_TEST`; then the same for `loadWorkerConfig`;<br>(k) a temporary `client/.env.local` defining `LEDGER_APP_DATABASE_URL`, and another defining `VITE_PORTAL_SECRET` (R3-17), removed in `finally`;<br>(l) `PGOPTIONS` set (RP-03);<br>(m) **TLS fail-closed (RB2-03):** `NODE_ENV=production`, with `LEDGER_APP_DATABASE_URL` naming a remote host (`db.example.com`) and no `sslmode`; then the same with `sslmode=disable`; then with `sslmode=verify-full`; then host `helium` with no `sslmode`;<br>(n) **No `.env` on Replit (RB2-04):** a `.env` in a temporary app folder defining a marker variable. **First** load without `REPL_ID`, which proves the file is read. Then load again with `REPL_ID` set (RC3-01);<br>(o) **Scrubbing and hardening (RB2-02; v0.7):** in a spawned Node process, set `DATABASE_URL`, the `PG*` variables and both `LEDGER_MIGRATION_DATABASE_URL` variables to marker values, plus valid runtime variables. **First**, print the listed names from `process.env` and from a `node -e` grandchild, which proves they were present. Then run the **real entry sequence** (`startApi`, and separately `startWorker`, `server/platform/process/`) through `scrubOwnerVariables()` and `hardenEnvironment()`, and print the names again from `process.env` and from a new grandchild started with the default inherited environment (RC3-01);<br>Also `loadWorkerConfig` with no `LEDGER_WORKER_DATABASE_URL` | Each case except (j) throws `ConfigError`. Its message, and the captured `FATAL` line, name the right variables and contain no marker or key material. For (a) and (f), exactly the missing variable is named — the empty one counts as missing. For (e), every backend variable is named. **(j) succeeds:** both loaders return a full-mode configuration, and a deep scan of the returned object finds **none** of the owner values or markers — only the `LEDGER_APP_`/`LEDGER_WORKER_` settings. (This replaces v0.5's "refused when an owner URL is present", which could never pass on Replit.) **(m):** the first two are refused, naming the variable; `verify-full` succeeds with `ssl.rejectUnauthorized = true`; `helium` succeeds with `ssl = false`. **(n):** without `REPL_ID` the marker is loaded; with `REPL_ID` it is not, and exactly one `WARN` names `.env` without its contents. **(o):** before scrubbing, every listed name is present in the process and in the first grandchild, so the test cannot pass vacuously. After the entry sequence, the owner variables **and the runtime credentials the process consumed** (the API's four backend variables; the worker's `LEDGER_WORKER_DATABASE_URL`; `RESEND_API_KEY` in both, D-57) are `undefined` in the process and absent in the second grandchild. **Only the variables neither step removes survive**: `NODE_ENV`, `LOG_LEVEL` and `PORT` for the API; `NODE_ENV`, `LOG_LEVEL` and `OUTBOX_*` for the worker (`server/tests/support/config-cases.ts`) |
| G0-37 | Frontend-only mode (§4.6; D-13) | Set `NODE_ENV=development` and none of the four variables. Build the app with a sentinel frontend handler and a spy on the pool factory. Request `/api/v1/x`, `/api/foo`, `/portal/v1/x`, `/health`, `/` and `/portal/projects` | The mode is `frontend_only`. The `/api` and `/portal/v1` paths get `503 BACKEND_NOT_CONFIGURED` envelopes. `/health` gets `200 {"status":"ok","mode":"frontend_only"}`. `/` and `/portal/projects` reach the sentinel. The pool factory is never called and no socket is opened. Exactly one start-up `WARN` line is logged |
| G0-38 | Health (S-08; R2-15) | Full mode with a reachable test database; full mode with `LEDGER_APP_DATABASE_URL` pointing at a closed local port — found by binding an ephemeral port on `127.0.0.1` and closing it, never a fixed port such as 5000, which the Replit workspace's running app uses (RA1-04); and 50 concurrent `/health` requests with a spy on the pool's `connect`. The spy holds the first check on a latch until all 50 requests are in flight, then releases it (R3-08: deterministic). The closed port is on `127.0.0.1`, so the failure is an immediate connection refusal rather than a network timeout | `200 {"status":"ok","mode":"full"}` and `503 {"status":"unavailable","mode":"full"}`; the 503 arrives within 3 seconds, which leaves a 1-second margin over the 2-second check timeout. Both bodies have no other keys. The 50 concurrent requests cause **exactly one** `connect` call |
| G0-39 | Test database isolation (D-12; R2-12) | Call the guard with test URLs whose database is:<br>(a) `ledger_dev`;<br>(b) `ledger_test_backup`;<br>(c) `ledger_TEST`;<br>(d) missing;<br>(e) different across the three URLs;<br>(f) equal to `LEDGER_APP_DATABASE_URL`'s.<br>Also: (g) `…/ledger_test?host=other`; (h) `…/ledger_test?user=postgres`; (i) a socket URL; (j) an empty path; (k) a `mysql://` URL; (l) `…/ledger_test?options=-c%20search_path%3Dx`.<br>The URLs point at an unroutable host, and the pg client and pool constructors are spied on. Then: (m) call `rebuildTestDatabase` with an owner client stubbed so that `current_database()` returns `ledger_dev`; (n) under Vitest, build a `db/client.ts` pool from a non-`_test` URL;<br>(o) a test URL with no password, and one with no user, while `PGUSER` and `PGPASSWORD` hold the owner's credentials (RP-03);<br>(p) `DATABASE_URL` set to a URL naming `ledger_test`, as if Replit's development database were the test database (RP-01);<br>(q) list the schemas the rebuild would drop, as the superuser owner, without dropping them (RP-04). As a control, first confirm from `pg_namespace` that the owner does own `pg_catalog`, so the exclusion is actually needed (RC3-01) | (a)–(l), (o) and (p) each throw `TestDatabaseGuardError`, which does not contain the password, and no pg client or pool is constructed. (m) Refuses before any `DROP`, as the statement log shows. (n) Refused before connecting. (q) The list contains `audit`, `intelligence`, `drizzle` and `gate_test`, and **no** `public`, `information_schema` or `pg_*` schema. A valid set (`ledger_test` in all three URLs, complete, with `?sslmode=require`) passes |

### 9.11 Structure, registries, ports and dependencies

| ID | Protects | Attack | Pass when |
|---|---|---|---|
| G0-40 | Import rules 1–6, 1a and 8–13 (§4.8; R2-03, R2-07, R2-18, R3-11, RP-02) | Run the boundary scanner (test support) over the real `server/` tree, then over a fixture tree (`server/tests/support/fixtures/boundaries/`) with one deliberate violation per planted file:<br>• a module importing `server/platform/db/client.ts`;<br>• importing another module's `application/`;<br>• `domain/` importing `drizzle-orm`, the platform's `index.ts` and a Node built-in;<br>• `application/` importing `express`;<br>• `infrastructure/` importing `application/`;<br>• `api/` importing `domain/`;<br>• production code importing `server/platform/testing/`;<br>• a non-test file importing `server/tests/support/` (1a);<br>• `server/platform/` importing `server/modules/`;<br>• two fixture modules each importing the other's `index.ts` (a cycle, rule 9);<br>• module files importing `pg`, importing `drizzle-orm/node-postgres`, reading `process.env`, containing the string `audit_entries`, containing `pgSchema('audit')`, and containing `SAVEPOINT` in a `sql` template (rule 10);<br>• a module importing `server/platform/system/index.ts` (rule 11);<br>• a module's own route file importing its `application/ports/x.impl.ts`, and a module `index.ts` re-exporting it (rule 12);<br>• `process.env` in a platform file outside `server/platform/config/`, and in a fixture `server/index.ts` (rule 13, RP-02);<br>• rule-13 bypasses, one fixture each: `import { env } from 'node:process'`, `require('process').env`, `process['env']`, `globalThis.process.env`, `const { env } = process` (RB2-01). A fixture entry point that uses only `process.exit` and `process.on('SIGTERM', …)` is **not** flagged;<br>• **scanner precedence and the v0.7 conventions (§4.8):** a file breaking two rules is reported once, under the most specific (12, 11, 1a, 10, 8, 6, 5, 4, 3, 2, 9, 1, 13); a test file importing another module's internals, and a module file importing `server/modules/registry.ts`, are flagged (rules 2 and 8 have no test exemption); `sql.raw` in a module file (rule 10); a test file reading `process.env` is **not** flagged (rule 13 covers non-test files), while the same code in `server/platform/testing/` is;<br>• **migration lint (RB2-05)**, one fixture `.sql` file per pattern in §3.6 — `SET session_replication_role`, `DISABLE TRIGGER` and `DROP TRIGGER` on each append-only table, `ALTER ROLE ledger_app`, `GRANT pg_write_all_data`, `SUPERUSER`, `BYPASSRLS`, and `INSERT`/`UPDATE`/`DELETE`/`TRUNCATE` on each append-only table — (v0.7: `ALTER USER ledger_app PASSWORD …` is an **inline lint case** in the test, `g0-40-boundaries.test.ts`, not a fixture file) — plus one passing fixture containing `CREATE TRIGGER`, `NOSUPERUSER` and `NOBYPASSRLS` | The real tree reports no violations. The fixture tree reports exactly one violation per planted file, with the rule number |
| G0-41 | Registries fail at start-up, not at run time (PS-15, PS-16; R2-04, R2-16, R2-B2) | Build both processes' registries with each of:<br>(a) two subscribers with the same name;<br>(b) a subscriber with no event types;<br>(c) a `requiresPorts` with no provider;<br>(d) two providers for one port;<br>(e) a provider for a port no module requires;<br>(f) a provider's `create` calling `deps.ports.get`;<br>(g) a module calling `deps.ports.get` for a token missing from its `requiresPorts`;<br>(h) `Ports.get` called after start-up;<br>(j) one namespace claimed by two modules;<br>(k) a namespace `/jobs/x` (more than one segment);<br>(l) a public route outside its module's namespaces;<br>(m) two public routes with the same surface, method and path;<br>(n) a subscriber to an unregistered event type;<br>(o) one audit entry type registered by two modules;<br>(p) a subscriber factory, in the worker, calling `deps.ports.get` for a `humanOnly` token.<br>Also (i): start the API and worker entry points with case (c) (the API in full mode). **The subscriber checks (a), (b), (n), (p) are asserted in the worker process's registry build** (`process: 'worker'`), since the API never builds subscribers (PS-02), including (p), the worker-only `humanOnly` refusal (v0.7) | (a)–(g) and (j)–(p) each throw at build time, naming the subscriber, port, namespace, route or type. (h) throws. (i) Both processes exit 1 with one `FATAL` line naming the port: the API before it listens, the worker before it claims. A correct wiring passes a probe port's implementation to the requiring module, and calling it with a human context's `uow` writes an audit row with that human as actor and causation `NULL` |
| G0-47 | Human-only ports at run time (R2-B2, R3-15; D-17) | A probe port defined `{ humanOnly: true, roles: ['ceo', 'pm'] }`. Its implementation writes a `probe_state` row and an audit entry of a type owned by the implementing module. Call it with the `uow` of:<br>(a) a `createSystemContext` unit;<br>(b) a subscriber unit — the test hands the API-wired implementation into a probe subscriber's closure, which no module can do;<br>(c) a portal-user request;<br>(d) a platform-user request with role `worker`;<br>(e) as (a), but the caller's work first writes its own `probe_state` row, **catches** the refusal and returns normally;<br>(f) a `ceo` user request, and separately a `pm` user request | (a)–(d) Each throws `HumanActorRequiredError` before the implementation runs: no `probe_state` row and no audit row. (e) The unit is poisoned and rolls back, including the caller's own row. (f) Succeeds: the audit row has the user as `actor_id`, their role and causation `NULL`, and is accepted against the implementing module's catalogue (the wrapper adopted the unit) |
| G0-49 | Tenant stamping and the database tenant setting (R2-08) | (a) `tenantValues(probeTable, ctxA, { companyId: B, … })`. (b) `tenantValues(probeTable, ctxA, { … })`. (c) Inside `runInTransaction(ctxA)`, read `current_setting('app.company_id', true)`. (d) On a pool of size 1, after that unit commits, read the setting in a new plain transaction | (a) `TenantMismatchError`, with no SQL issued. (b) The row carries company A. (c) The setting equals A's ID. (d) The setting is empty or `NULL`: it was transaction-local |
| G0-50 | Event catalogue, type ownership and job attribution on events (R2-16, R3-10) | Two probe modules: Alpha owns `GateProbeRecorded` and audit type `gate_test_probe`; Beta owns `GateJobProbeRecorded` and `gate_test_job_probe`. Run each case below inside a unit that also inserts a `probe_state` row, and swallow the error each time:<br>(a) `record` an unregistered event type;<br>(b) in a Beta unit, `record` `GateJobProbeRecorded` (`jobRequired`) without `jobId`;<br>(c) `record` with an explicit `sourceModule` key;<br>(e) in an **Alpha** unit, `record` Beta's `GateJobProbeRecorded`, and `append` Beta's `gate_test_job_probe`;<br>(f) Beta's public probe function, which writes Beta's types, called with an Alpha `uow` **without** `adopt`;<br>(g) the same call **with** `deps.adopt(uow)`.<br>Separately, (d): in a Beta unit, `record` `GateJobProbeRecorded` with `jobId` J, commit, then deliver | (a), (b), (c), (e) and (f): each refused, the unit poisoned and rolled back, with no outbox row and no `probe_state` row. (g) Succeeds, with `source_module = 'beta'` and Alpha's human actor. (d) `job_id = J` on the outbox and `event_log` rows, `envelope.jobId = J`, and `source_module` equals the unit's module |
| G0-42 | No Redis (D-10) | Read the `dependencies`, `devDependencies` and `optionalDependencies` in `package.json` | None of `redis`, `ioredis`, `@redis/*`, `bull`, `bullmq`, `connect-redis` or `rate-limit-redis` is present |
| G0-51 | No libpq fallback (RP-03) | Set `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` in the test process as Replit does, and **`PGDATABASE` to a non-test name (`heliumdb`, as on Replit)**; the test-database guard is unchanged and refuses nothing because the guarded settings are read first (v0.7). **v0.7: the credentials in those variables, in `DATABASE_URL` and in the `~/.pgpass`-style file named by `PGPASSFILE` are a THROWAWAY role's, never the owner's** (`server/tests/support/replit-shape.ts`; no real owner password reaches the environment or the disk; the file is a temporary one created `wx`, mode 0600). Then:<br>(a) `loadApiConfig` with `LEDGER_APP_DATABASE_URL` naming `ledger_app` but **no password**;<br>(b) the same with no user, then no host, then no database (**(b2) a URL with no host at all** names the missing parts `user`/`password`/`host`/`database` by their fixed names and no part of the URL — phase-0-fix-2, v0.7);<br>(c) a complete URL. Spy on the `pg.Pool` constructor and run a probe query;<br>(d) as (c) for `loadWorkerConfig` and the test harness's role clients;<br>(e) **control, so the test cannot pass vacuously (RC3-01):** with the same `PG*` variables, a raw `new pg.Pool({ connectionString })` built **without** the platform's parser, from a URL naming only host, port and database | (a) and (b) throw `ConfigError`, naming the variable and the missing part, never a value; no pool is constructed. (c) The `Pool` constructor receives an object with `host`, `port`, `user`, `password`, `database` and `ssl` all set, and **no** `connectionString`. The probe query returns `current_user = 'ledger_app'` and the guarded test database for `current_database()`, so nothing came from the `PG*` variables or the password file. (d) The same: every pool's `current_user` is the role named in its own URL.<br>(e) The raw pool **does** connect, as the **throwaway role** whose credentials the `PG*` variables hold (`current_user` is that role, not `ledger_app`). This proves the fallback the platform prevents is real in this environment |
| G0-43 | Only `append()` writes audit rows (BACKEND_DATA_ARCHITECTURE.md, Audit Immutability Enforcement) | Import `server/platform/index.ts` and list its exports. Inspect `uow.audit` and `uow.events` | No export is a Drizzle table for T-1, T-2 or T-3, a raw pool or `db` handle, `createSystemContext` or `toCompanyId`. `uow.audit` has exactly one method, `append`, and `uow.events` exactly one, `record` |

### 9.12 Would the gate catch a broken implementation? (R3-07)

The highest-risk guarantees, with the most likely way each could be implemented wrongly and the test that catches it:

| Guarantee | If the implementation does this wrong… | …this test fails | Because |
|---|---|---|---|
| Poisoning (§4.4) | `runInTransaction` commits when `work` catches an audit error and returns normally | G0-04, G0-05 (swallowed variants), G0-10 | The `probe_state` row and the outbox row exist after the call, and no `AuditWriteFailedError` is thrown |
| Poisoning covers ports | A refused `humanOnly` call does not poison the unit | G0-47(e) | The caller's own `probe_state` row survives |
| Closed unit (§4.4) | `append` and `record` keep working after commit — for example, they write through the pool instead of the unit's client | G0-06 | No `UnitOfWorkClosedError`, and a row appears |
| Column-level `INSERT` grants (§3.5) | The migration grants table-level `INSERT` | G0-20, G0-22, G0-24 | Inserts naming `occurred_at`, `status` or `logged_at` succeed; the `has_column_privilege` cross-checks are also true |
| Writers use explicit column lists | `AuditWriter` uses Drizzle's insert builder | G0-03 – G0-18 (every write) | Every insert is refused with 42501, because the builder names ungranted columns |
| Runtime-role separation (R2-B1) | `ledger_worker` is made a member of `ledger_app`, or `api_only`-style grants go to `ledger_runtime` | G0-25 | The worker's insert into `gate_test.api_only` succeeds; the membership query shows the extra role |
| API cannot change delivery state | `UPDATE` on the outbox is granted to `ledger_runtime` | G0-22, G0-46 (self-check `can_update_outbox`) | The API role's `UPDATE … SET status` succeeds |
| Owner triggers (R2-09) | Migration 0002 is missing, or a trigger is created `DISABLE`d | G0-45 | The owner's `UPDATE` succeeds; `pg_trigger` shows the triggers missing or disabled |
| `locked_by` fencing (PS-18) | The subscriber-mark `UPDATE` omits `locked_by` | G0-14(a) | W1's `probe_state` row tagged W1 survives |
| `locked_by` fencing on the finish | The finish `UPDATE` omits `locked_by` | G0-14(c) | An `event_log` row appears and the status becomes `delivered` although the lock was taken |
| Lock heartbeat (R3-04) | `locked_at` is refreshed only for the current row, or not at all | G0-14(d) | The second row of the batch keeps its claim-time `locked_at` while the first row's subscribers run |
| Genuine contexts (R2-01) | The brand is a symbol or a hidden property instead of `WeakSet` membership | G0-08(c), G0-19(f) | Object spread copies own enumerable properties, and `Object.assign` copies symbol-keyed ones too, so a copied context is accepted |
| Context expiry | Request contexts are never marked dead | G0-08(e) | `runInTransaction` succeeds after the response |
| `humanOnly` wrapper (R2-B2, R3-15) | The wrapper is applied only in the API and not to `Ports.get` results, or `roles` is ignored | G0-47(a)–(d) | The implementation runs and writes rows |
| Catalogue ownership (R3-10) | `append` checks registration but not owner | G0-50(e), (f) | An Alpha unit writes Beta's type |
| Test-database guard, server side (R2-12) | `rebuildTestDatabase` trusts the URL and skips `current_database()` | G0-39(m) | The statement log shows a `DROP SCHEMA` issued against the stubbed `ledger_dev` |
| Runtime-role self-check (R2-10, R3-12) | The check runs in `pool.on('connect')`, or ignores memberships | G0-46(a), (d) | The probe route's query runs as the owner; the throwaway role with an extra membership is accepted |
| Log redaction (§4.7) | The serializer keeps PostgreSQL `message` or `detail`; the hook only looks at top-level keys; the request logger logs `req.path` | G0-27(g), (k), (m)–(o) | The marker appears in a captured line |
| Tenant stamping (R2-08) | `tenantValues` lets the caller's `companyId` win | G0-49(a) | The row carries company B |
| Explicit pool settings, no libpq fallback (RP-03) | A pool is built with `connectionString`, or a missing password or user is left for the driver to fill | G0-51(a)–(c) | The incomplete URL is not refused, or the `Pool` constructor spy sees `connectionString`. The probe's `current_user` is the owner's; G0-51(e) shows that fallback is real |
| Rule 13 allowlist (RB2-01) | The scanner matches only the literal text `process.env` | G0-40 | The `node:process`, `require('process')`, `process['env']`, `globalThis.process` and destructuring fixtures are not reported |
| Owner-variable scrub (RB2-02) | `scrubOwnerVariables()` is not called by an entry point, or misses the `PG*` prefix | G0-36(o) | After the start sequence the variables are still present in the process or the grandchild, although the first print proved they were set |
| TLS fails closed (RB2-03) | Production accepts a remote URL without `sslmode`, or `require` is mapped to `rejectUnauthorized: false` | G0-36(m) | The remote URL is accepted, or the `verify-full` case shows `rejectUnauthorized` false |
| No `.env` on Replit (RB2-04) | The loader ignores `REPL_ID` | G0-36(n) | The marker is loaded with `REPL_ID` set — the first load proved the file is otherwise read |
| `PGOPTIONS` refused (RP-03) | The loader does not check `PGOPTIONS` | G0-36(l) | No `ConfigError` |
| Migration lint (RB2-05) | The scanner skips `migrations/`, or matches `SUPERUSER` inside `NOSUPERUSER` | G0-40 | A refused-pattern fixture is not reported, or the passing fixture is |
| Rebuild excludes system schemas (RP-04) | The rebuild query keeps v0.5's "everything but `public`" | G0-39(q) | The drop list contains `pg_catalog`, `pg_toast` or `information_schema`; the control confirms the owner owns them |
| `heliumdb` name check (RP-01) | The guard compares only the `LEDGER_*` URLs | G0-39(p) | A test database named by `DATABASE_URL` is accepted |
| Bounded throwaway roles and cleanup (RB2-06) | Roles are created without `VALID UNTIL` or `CONNECTION LIMIT`, or the global setup skips the cleanup | G0-46(f) | `rolvaliduntil` is null, `rolconnlimit` is −1, or the leftover role survives |

Where no test can fail, and why that is acceptable:
- **The `humanOnly` wrapper's `causation === null` check.** No genuine context has `actor.kind === 'user'` and non-null causation: only the worker builds contexts with causation, and those are always `system`. The check is defence in depth against a future factory bug, and cannot be reached without breaking the WeakSet brand, which G0-08 and G0-19 test.
- **"A missing `append`"** (PS-12). No platform test can detect a use case that never writes its audit entry. Each later phase's gate tests it (§4.10).

### 9.13 Run cost and determinism (R3-08)

**Estimated run time** on the local mirror (under 1 ms per round trip on `127.0.0.1`), with the hosted-database estimate kept for reference (about 30 ms per round trip). On Replit, `helium` is inside the same container network, so the Replit run is close to the local figures (RP-05):

| Part | Estimate | Main cost |
|---|---|---|
| Global setup: guard, rebuild (drop schemas, three migrations) | under 5 s locally; 5–15 s hosted | About 60 statements, plus the connection set-up |
| G0-03 – G0-51 (Vitest, one file at a time) | about 1 min locally; 2–4 min hosted | Mostly round trips. The slowest tests are G0-13 (30 events, two workers, about 5 s), G0-14 (latches, two cycles, about 3 s), G0-38 (concurrency and the refused port, about 2 s), G0-44 (five recoveries, about 2 s) and G0-46 (throwaway roles, about 2 s) |
| G0-01 (command: check, build, bundle runs, string search) | 1–2 min | `tsc` twice, then the Vite and esbuild builds |
| G0-02 (command: full Playwright suite) | about 40 min | The existing suite (laptop only) |
| **Replit gate overhead (RC3-03):** fetch, worktree, `npm ci --prefer-offline` | about 30–90 s with a warm npm cache; 2–4 min cold | Installing `node_modules` in `/tmp`; Playwright's browsers are not downloaded by `npm ci` |
| **Replit gate run:** `npm test` (`unit`, `db`, `gate`) | about 1–2 min | `helium` is in the same container network, so round trips are close to local ones |
| **Connections a full gate run opens (RC3-02)** | roughly 60–150, each with one self-check | About 50 test files, each building at most an app pool, a worker pool and an owner client, plus the throwaway-role and two-worker tests. That is about 0.3–0.75 s of self-check time locally |

The full Playwright suite runs **only at implementation commits 3 and 9** (§11) and at the gate (G0-02). All other commits run `npm run check`, `npm run build` and `npm test`.

**Timing-sensitive tests and how they are made deterministic.** (v0.7: the backoff in the stale-lock-recovery tests G0-14 and G0-44 is 5 s, and the test makes the row due itself by setting `next_attempt_at = now()` as owner; production numbers are not a test contract. G0-15 keeps its 20 ms base because it asserts the arithmetic.)

| Test | Risk | How it is deterministic |
|---|---|---|
| G0-15 backoff | Checking a delay against a wall-clock sleep | Expected times are bounded by **database-clock** readings taken just before and just after `runOnce()`, not compared with the test's own timer. Between cycles the test waits by polling `SELECT now() >= next_attempt_at`, never by a fixed sleep. Delays of 20–160 ms are irrelevant to the bounds |
| G0-16 | A slow machine could pass the backoff | The base backoff is 10 s and `runOnce()` is called immediately, a margin of several seconds |
| G0-38 `/health` 3-second bound | A network timeout instead of a refusal | The closed port is on `127.0.0.1`, so the refusal is immediate; the bound leaves 1 s over the 2 s check timeout. Deduplication is checked with a latch that holds the first check until all 50 requests are in flight, so the count is exactly 1, not "at most 1 if fast enough" |
| G0-14 latches | A hang, or reliance on the 5-minute stale timeout | Explicit promises, not sleeps. Staleness is simulated by the owner moving `locked_at` back 10 minutes. Every await is bounded at 10 s, and the test at 30 s, so a deadlock fails fast |
| G0-13 concurrency | Interleaving varies between runs | Every assertion counts calls and rows; none depends on which worker claimed what |
| G0-44 | Recovery timing | Staleness is again simulated by moving `locked_at`; the 5 s backoff is never waited out — the owner sets `next_attempt_at = now()`; there is no waiting |

---

## 10. DIFFERENCES — FROM THE REPLIT STARTER, AND WHAT THE FRONTEND RELIES ON

### 10.1 Prototype engines

Phase 0 replaces no prototype engine. The client's `eventBusEngine.ts` and `activityFeedEngine.ts` are frontend mock behaviour for Phases 6.2–6.3 of the prototype. The backend outbox is built from BACKEND_EVENT_ARCHITECTURE.md, not from them, and no behaviour is compared. The engines stay untouched until Phase 7 and Track F.

### 10.2 Replit starter code

| File | Today | After Phase 0 | Rule |
|---|---|---|---|
| `server/index.ts` lines 36–60 | Request logger captures every `res.json` body and prints `JSON.stringify` of it for `/api` paths | Removed. PS-06 writes one structured line with no body | Roadmap S-07; D-14; roster doctrine; BACKEND_OBSERVABILITY_ARCHITECTURE.md, What Is NOT Logged |
| `server/index.ts` lines 25–34 | `log()` helper with an `en-US` 12-hour timestamp | Removed; pino with ISO timestamps | BACKEND_OBSERVABILITY_ARCHITECTURE.md, Log Structure |
| `server/index.ts` lines 15–21 | Global `express.json` (default 100 kB limit) with `verify` keeping `req.rawBody` | JSON parsing only on `/api/v1` and `/portal/v1`, limit 1 MB; no `rawBody` (nothing verifies signatures in v1; keeping raw bodies only adds a copy that could be logged) | BACKEND_API_ARCHITECTURE.md, API Security Standards; Webhook API is future |
| `server/index.ts` line 23 | Global `express.urlencoded` | Removed — the API is JSON-only, and the frontend posts no forms to the server | BACKEND_API_ARCHITECTURE.md, Validation Strategy (JSON + Zod) |
| `server/index.ts` lines 65–76 | Error handler uses `err.status`, returns `{ message: err.message }`, and logs the whole error with `console.error` | PS-07: the error envelope, a generic 500 message, and the error serializer | BACKEND_API_ARCHITECTURE.md, Error Handling Strategy; §4.7 |
| `server/index.ts` routing | Unknown `/api/*` paths fall through to the frontend catch-all and return `index.html` with status 200 | `404 NOT_FOUND` envelope (or `503` in frontend-only mode) | BACKEND_API_ARCHITECTURE.md, HTTP Status Code Mapping |
| `server/index.ts` start-up | Starts with no configuration | Validates configuration: full or frontend-only mode outside production, fail fast in production | Roadmap S-02; §4.6 |
| `server/routes.ts` | Empty `registerRoutes` | Deleted; `createApiApp` plus `server/modules/registry.ts` | S-01 |
| `server/storage.ts` | In-memory `MemStorage` of `users` | Deleted. Unused, and users belong to the Identity module (Phase 2) | BACKEND_DATA_ARCHITECTURE.md, Aggregate Roots |
| `shared/schema.ts` | `public.users` table (username, plaintext `password` column) | Deleted, so no migration can ever create it. The `@shared` alias stays in `tsconfig.json` and `vite.config.ts`, which is harmless and may hold shared DTOs in Track F | §3.1.1 (nothing in `public`); D-02 identity model |
| `drizzle.config.ts` | `DATABASE_URL`, `shared/schema.ts` | `LEDGER_MIGRATION_DATABASE_URL`; platform and module schema files; `schemaFilter` | §3.5, §3.6 |
| `package.json` scripts | `db:push` | `db:push` removed. Added: `db:generate`, `db:migrate`, `dev:worker`, `start:worker`, `test` (runs `test:unit`, `test:db`, `test:gate` in that order), `test:unit`, `test:db`, `test:gate`. `check` becomes `tsc && tsc -p tsconfig.test.json`. `dev`, `dev:client`, `build`, `start` are unchanged | D-14 |
| `package.json` dependencies | — | Added `jose`, `pino`, `pg-connection-string` (already installed with `pg`; declared directly because the test-database guard uses it, §4.6); dev: `vitest`, `supertest`, `@types/supertest`, `@types/pg`. Unchanged: `passport`, `passport-local`, `express-session`, `memorystore`, `connect-pg-simple` and their types (removed in Phase 2), and `drizzle-zod` (unused after `shared/schema.ts` goes; removal is not needed for Phase 0) | D-14 |
| `script/build.ts` | One esbuild entry, `server/index.ts` → `dist/index.cjs` | Adds `server/worker.ts` → `dist/worker.cjs`. Adds `jose` to the bundle allowlist, because `jose` v6 is ESM-only and the output is CommonJS; bundling avoids depending on the host Node's `require(esm)` support. `pino` stays external | S-14; D-14 |
| `server/static.ts`, `server/vite.ts` | Frontend serving | Unchanged; mounted last (PS-02 step 5) | D-13 |
| `.gitignore` | — | Adds `.env*` with the exception `!.env.example`, and `client/.env*` with the exception `!client/.env.example` | §4.6 (R2-14, R3-17) |
| `.replit` (repository root) | "Project" workflow runs "Start application" only | Adds the "Start worker" workflow, which waits for `/health`, to the parallel "Project" workflow (§2.5, RP-06; Phase 0 commit 8). The deployment section is unchanged; the project is not published until Phase 9 (OQ-19) | RP-06 |
| New files | — | `.env.example`, `vitest.config.ts` (projects `unit`, `db`, `gate` with explicit includes under `server/` only, so Playwright specs under `tests/` are never collected; §9.1), `tsconfig.test.json`, `server/worker.ts`, `server/platform/**`, `server/modules/registry.ts`, `migrations/**` | §4.8, §11 |

### 10.2a Additions and deviations recorded while building (v0.7)

| Item | Behaviour | Code | Source |
|---|---|---|---|
| Harness hooks | `withPlatformStubs` and `registerFixtureStep` — described in §9.1 | `server/tests/support/probe-modules.ts`, `harness.ts` | gate-tests round 3 |
| `URIError` is a client error | A path parameter that cannot be URL-decoded raises `URIError`, which the error handler and serializer treat as a 4xx client error (`BAD_REQUEST`), with no message or stack logged | `errors/error-handler.ts`, `logging/error-serializer.ts` | R3-14; platform commit 3 |
| Route-template tracking | `trackRoute` captures the matched route template when Express assigns `req.route`, so an error leaving a mounted router still logs the full template | `http/route-template.ts` | §4.7; platform commit 3 |
| Lower-cased identifiers | A company ID and a causation event ID are lower-cased when a context is built, so a UUID differing only in case is the same tenant everywhere | `context/execution-context.ts` | §4.1; platform commit 5 |
| Top-level JSON `null` is SQL `NULL` | For the JSON columns (`previous_value`, `new_value`), a top-level `null` is stored as SQL `NULL`; a `null` inside an object or array round-trips as JSON | `db/json-input.ts` | §3.2, §4.4; platform commit 5 |

### 10.3 Deliberate differences from the architecture documents

| Difference | Document | Reason |
|---|---|---|
| T-1 adds `sequence_no` | BACKEND_DATA_ARCHITECTURE.md, Audit Entry Structure | Entries in one transaction share `occurred_at`; a stable order and cursor key is needed (BACKEND_API_ARCHITECTURE.md, Pagination Strategy) |
| T-1, T-2, T-3 add `causation_event_id`, `causation_actor_id` | Audit Entry Structure; Event Outbox Record Structure; Event Log Table | PM review finding B: subscriber-written records must be traceable to the human action (Audit Doctrine; BACKEND_OBSERVABILITY_ARCHITECTURE.md, Traceability) |
| T-2 adds `event_id`, `event_version`, `actor_id`, `source_object_*`, `occurred_at`, `next_attempt_at`, `locked_at`, `locked_by`, `delivered_subscribers`, `last_error`, `dead_lettered_at` | BACKEND_EVENT_ARCHITECTURE.md, Event Outbox Record Structure | The envelope must be stored to be delivered (Event Payload Standard). The rest are needed for the claim lock, backoff, dead letter (BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Worker Resilience) and per-subscriber delivery (§4.5) |
| T-3 adds `event_version`, `source_module` | Event Log Table | The event log is "queryable by … module" (BACKEND_EVENT_ARCHITECTURE.md, Audit Log vs Event Log) |
| Five outbox statuses instead of three | Event Outbox Record Structure | Reconciled with BACKEND_INFRASTRUCTURE_ARCHITECTURE.md (`processing`, `dead_lettered`) (§4.5, OQ-08) |
| Database variables are `LEDGER_APP_DATABASE_URL`, `LEDGER_WORKER_DATABASE_URL` and `LEDGER_MIGRATION_DATABASE_URL` (each with `_TEST`), instead of the documents' `DATABASE_URL` and `DATABASE_URL_TEST`. Runtime code never reads `DATABASE_URL` or `PG*`, and v0.5's production refusal of an owner URL is replaced by "never read, never connect" | BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Required environment variables; D-12 | Replit injects a superuser `DATABASE_URL` and the `PG*` variables (RP-01, RP-02, RP-03) |
| Four database roles (owner, `NOLOGIN` group `ledger_runtime`, `ledger_app`, `ledger_worker`); column-level `INSERT` grants; owner-proof immutability triggers; a per-connection role self-check; variables `LEDGER_MIGRATION_DATABASE_URL(_TEST)` and `LEDGER_WORKER_DATABASE_URL(_TEST)`; the worker uses `LEDGER_WORKER_DATABASE_URL`, not `LEDGER_APP_DATABASE_URL` | BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, Required environment variables and Audit Table Permissions; D-12 | The grants hold only if no runtime process is the owner; the API must not change delivery state; under D-17 the worker must never hold API-only privileges; the owner's DML must not rewrite history (§3.5; R2-B1, R2-05, R2-09, R2-10; OQ-03) |
| Token claims add `iss` and `aud` | BACKEND_AUTH_ARCHITECTURE.md, Access Token Claims, Portal Token Claims | Platform and portal tokens must never be accepted in each other's place (§4.3) |
| Status 413 `PAYLOAD_TOO_LARGE`; 415 `UNSUPPORTED_MEDIA_TYPE`; `BAD_REQUEST` / `CLIENT_ERROR`; 503 `BACKEND_NOT_CONFIGURED`; 401 `TOKEN_EXPIRED` | BACKEND_API_ARCHITECTURE.md, HTTP Status Code Mapping | The 1 MB body cap (API Security Standards); fixed responses for parser errors whose messages quote input (R2-13); frontend-only mode (§4.6); token refresh from Phase 2 |
| Worker correlation field `runId`, not `jobId` | BACKEND_OBSERVABILITY_ARCHITECTURE.md, Log Correlation | Avoids confusion with job attribution (`job_id`) (OQ-15) |
| Frontend-only mode outside production | Roadmap S-02 ("fail fast on missing variables") | D-13: the frontend and the Playwright suite must keep working without a database. Production and partial configurations still fail fast (OQ-13) |
| T-2 and T-3 add a nullable `job_id`, and the envelope adds `jobId`; event types have a `jobRequired` flag | BACKEND_EVENT_ARCHITECTURE.md, Event Payload Standard; Event Outbox Record Structure | Canonical context, Event Bus Doctrine and Activity Feed Doctrine: "Job attribution preserved on all event records" (R2-16) |
| Request log lines carry the matched route template (`route`), not the raw `path` shown in the document's example | BACKEND_OBSERVABILITY_ARCHITECTURE.md, Log Structure | A raw path can carry identifiers or, through a mistake, personal data; the template carries neither (R2-13) |
| Security response headers, `X-Powered-By` disabled, no CORS, a deduplicated `/health` | BACKEND_API_ARCHITECTURE.md, API Security Standards (silent on these) | R2-15 |
| Token verification requires `iat` and `exp`, `exp − iat ≤ 900` (so no token is older than 15 minutes) and an `iat` at most 5 seconds ahead (D-55), and the portal secret is a decoded random key | BACKEND_AUTH_ARCHITECTURE.md, Session Security | The documented 15-minute lifetime is enforced by the verifier, not only by the signer (R2-14) |
| The `Authorization` scheme must be exactly `Bearer`, case-sensitive and followed by one space, whereas RFC 7235 treats the scheme as case-insensitive | RFC 7235 §2.1; BACKEND_AUTH_ARCHITECTURE.md, Token Storage | It only refuses more (R2-14, R3-16). Track F's API client must send exactly `Bearer <token>` |
| Ports with a `humanOnly` option; module-owned namespaces and declarative public routes; audit and event catalogues | BACKEND_SERVICE_ARCHITECTURE.md, Module Boundary Rules | D-17 and R2-B2, R2-04, R2-16 |

### 10.4 What the frontend relies on, and how Phase 0 keeps it

| The frontend relies on | Phase 0 |
|---|---|
| Being served by the same Express server on port 5000: Vite middleware with HMR at `/vite-hmr` in development, `dist/public` in production | Unchanged. Frontend serving is mounted last; `PORT` default 5000 |
| `npm run dev` starting with no configuration | Kept, in frontend-only mode (§4.6) |
| Mock data only; no client code calls `/api` (`queryClient.ts`'s `apiRequest` is defined but never called) | Unchanged. `/api` paths now return JSON errors instead of `index.html`, which no client code requests |
| Frontend routes `/portal`, `/portal/:section`, `/portal/:section/:id` | Not matched by `/portal/v1` mounting. **Constraint for Track F:** no portal section may be named `v1` |
| No frontend route at `/health` | Confirmed in `client/src/App.tsx`; `/health` is free |
| Playwright `baseURL` `http://localhost:5000`, `testDir: './tests'` | Unchanged. Backend tests live under `server/` and are collected only by Vitest |
| `@shared` path alias (no client file uses it today) | Alias kept; `shared/schema.ts` removed |
| `deploy/replit-public` stays mock-only | Phase 0 never touches that branch (D-13; owner memory) |

---

## 11. COMMIT PLAN (IMPLEMENTATION JOB — `backend-platform-engineer`)

### 11.1 Implementer checklist (R3-06)

This is a map of guarantees already specified elsewhere in this document. It adds no new requirements. It is listed in commit order. Each guarantee is non-negotiable: the commit that introduces it is not finished until the listed tests (once merged) pass for the right reason.

| Commit | Guarantee | Specified in | Proved by |
|---|---|---|---|
| 1 | No Redis; Vitest collects only `server/**`; `drizzle-kit push` removed; `.env*` and `client/.env*` ignored | §2.3, §9.1, §10.2 | G0-42, G0-01 |
| 2 | Only `server/platform/config/` reads `process.env`; loaders read only their listed `LEDGER_*` and other variables, never `DATABASE_URL`, `PG*` or migration variables; `NODE_ENV` read through the literal expression | §4.6, §4.8 rule 13 (RP-01, RP-02) | G0-36(j), G0-40 |
| 2 | Complete URLs; explicit `pg.Pool` settings with no `connectionString`; `PGOPTIONS` refused; TLS fails closed in production | §4.6 (RP-03, RB2-03) | G0-51, G0-36(l), G0-36(m), G0-39(o) |
| 2 | Owner variables scrubbed after loading; no `.env` loaded on Replit; rule 13 enforced by allowlist | §4.6, §4.8 (RB2-01, RB2-02, RB2-04) | G0-36(n), G0-36(o), G0-40 |
| 2 | Fail fast in production and on partial configuration; frontend-only mode otherwise; empty counts as absent; no secret in `VITE_` names or `client/.env*` | §4.6 | G0-36, G0-37 |
| 2 | Built bundles always run as production and never read `.env` | §4.6 | G0-01 |
| 2 | The test-database guard parses with `pg-connection-string`, uses an allowlist, refuses incomplete URLs and the `heliumdb` name, and refuses before connecting | §4.6 (RP-01, RP-03) | G0-39, G0-39(o)–(p) |
| 2 | Errors are always logged safely: the allowlist serializer and the nested hook | §4.7 | G0-27, G0-28 |
| 3 | Pipeline order: `/health`, `/api`, `/portal/v1` first, the frontend last; JSON parser and error handler scoped to the API | PS-04 | G0-35, G0-37, G0-02 |
| 3 | Error envelope with fixed messages; nothing echoed; security headers; no `X-Powered-By`; no CORS | PS-07, §6.2, §6.3 | G0-30 |
| 3 | One request line per request, with a route template and never a raw path; server-generated request IDs | PS-05, PS-06 | G0-27, G0-29 |
| 3 | **Playwright suite run in frontend-only mode** (`.env` moved aside; `/health` reports `frontend_only`) | §11.2 | G0-02 |
| 4 | Tables, constraints and indexes exactly as T-1 to T-3 | §3.2–§3.4 | G0-26, review of the generated SQL |
| 4 | Four roles; column-level grants; no app/worker membership; PUBLIC defaults revoked | §3.5 | G0-20 – G0-25 |
| 4 | Owner-proof immutability triggers | §3.5 | G0-45 |
| 4 | Global setup drops leftover throwaway roles, then the rebuild drops only non-system schemas the owner owns (superuser owner) | §4.6 (RP-04, RB2-06) | G0-39(q), G0-46(f) |
| 4 | `withClient` self-check on first use: role, memberships, effective privileges, the URL's database, and the test database under Vitest | §3.5, §4.6 | G0-46, G0-39(m)–(n) |
| 5 | Poisoning; closed units; no nesting; no savepoints | §4.4, PS-12 | G0-03 – G0-07 |
| 5 | Genuine, frozen, expiring contexts; private causation actor | §4.1 | G0-08, G0-18, G0-19 |
| 5 | Writers take company, actor and causation from the context; explicit-column inserts; strict inputs | PS-13, PS-14 | G0-05, G0-19, G0-20, G0-22 |
| 5 | `tenantValues`; `app.company_id` per transaction | §4.2 | G0-49 |
| 5 | Catalogues with `jobRequired` and module ownership; module-bound units and `adopt` | §4.4 | G0-05, G0-50 |
| 6 | Token verification rules; no swapping of token types; strict `Bearer` | §4.3, PS-09 – PS-11 | G0-31 – G0-34 |
| 6 | Health in full mode, with deduplication | PS-08 | G0-38 |
| 7 | Namespaces, declarative public routes and `contextOf` | §4.8 | G0-41, G0-48 |
| 7 | Ports: start-up wiring; `humanOnly` and `roles`; automatic `adopt` | PS-16 | G0-41, G0-47 |
| 7 | Subscriber registry checked against the event catalogue | PS-15 | G0-41 |
| 8 | Claim served by the ready index — record the `EXPLAIN` output | PS-17 | G0-13, plus the plan in the commit report |
| 8 | Heartbeat and `locked_by` fencing on every worker write | PS-18 | G0-14 |
| 8 | Retry, backoff and dead letter; stale recovery counts as an attempt and keeps `delivered_subscribers` | PS-19, PS-20 | G0-15, G0-16, G0-44 |
| 8 | Delivery with tenant context and causation; idempotent redelivery | PS-18, §4.5 | G0-09 – G0-12, G0-17, G0-18 |
| 8 | `.replit` "Start worker" workflow in the parallel "Project" workflow, waiting for `/health` | §2.5 (RP-06) | Review of the TOML; manual run in the Replit workspace by the PM |
| 9 | Public surface exports no tables, pool, `createSystemContext` or `toCompanyId` | §4.8 | G0-43 |
| 9 | Boundary rules 1–13 and the migration lint pass on the real tree. The scanner is the test engineer's; the implementer's code and migrations must satisfy it | §4.8, §3.6 (RB2-01, RB2-05) | G0-40 |
| 9 | No test code in the bundles | rule 1a | G0-01 |
| 9 | **Playwright suite run in frontend-only mode** (`.env` moved aside; `/health` reports `frontend_only`) | §11.2 | G0-02 |

**Running the Playwright suite.** The full suite takes about 40 minutes (§9.13). It runs only at commits 3 and 9 and at the gate, always in frontend-only mode: with `.env` moved aside in an implementer's worktree, or in the PM's integration worktree, which has none (§11.2, G0-02). All other commits run `npm run check`, `npm run build` and `npm test`.

### 11.2 Commits

**Prerequisites (owner or PM, before commit 4)** — on both hosts these are already done (§2.5), except where stated:
- the role SQL from §3.5, run on the development and test databases: done on the local mirror; done on Replit **except the role passwords**, which the owner sets with `\password` before the first Replit gate run;
- for the implementer, a worktree `.env` for the **local mirror** with every variable in §4.6, including the three `_TEST` URLs. It is copied from the PM's credentials file and points at `127.0.0.1:55432`;
- for the PM's phase gate on Replit, the three `_TEST` URLs in **Replit Secrets** (§9.1, RP-05).

Commits 1–3 need no database.

After **every** commit the engineer runs `npm run check`, `npm run build` and `npm test`, and reports. Commits that change what the frontend sees (3 and 9) also run the Playwright suite in frontend-only mode (G0-02).

**Running Playwright from an implementer worktree (RA1-02).** The implementer's worktree holds the mirror `.env` by design, which would start the API in full mode. For the Playwright run only:
1. `mv .env .env.mirror` — `.env*` is git-ignored, and the loader reads only `.env`.
2. Check that `printenv | grep -E '^(LEDGER_|JWT_|PORTAL_JWT_SECRET)'` prints nothing.
3. Start `npm run dev`, and confirm `/health` reports `frontend_only`.
4. Run the suite.
5. `mv .env.mirror .env`.

No flag disables the backend (§4.6). The report states that `/health` showed `frontend_only`.

The test engineer writes the gate tests in parallel. The implementer runs them only once they are merged into `backend` and pulled. Every implementation commit must pass `npm run check` and `npm test` with **no** file from `server/tests/` present: `vitest.config.ts` references nothing there, the `gate` project passes with no tests, and the global setup lives in `server/platform/testing/` (§9.1). If something on the implementer's branch would need a test-engineer file, the plan is wrong — report it.

| # | Commit | Contents | Unit tests next to the code |
|---|---|---|---|
| 1 | `platform: tooling, scripts and test configuration` | Dependencies and scripts (§10.2). `vitest.config.ts` with the `unit` project only; `db` and `gate` are added in commit 4, when their global setup exists. Also `tsconfig.test.json`, `.env.example`, `.gitignore`, and the removal of `drizzle-kit push` | Vitest runs with `passWithNoTests` |
| 2 | `platform: configuration, modes, logger and error serializer` | `config/env.ts` (§4.6 modes and rules), including — for the Replit amendment — the `LEDGER_*` variables (RP-01), `parseDatabaseUrl` with complete-URL checks and production fail-closed TLS (RP-03, RB2-03), the `PGOPTIONS` refusal, `scrubOwnerVariables()` (RB2-02), skipping `.env` when `REPL_ID` or `REPLIT_DEPLOYMENT` is set (RB2-04), and all `process.env` reads moved here from `server/index.ts` (rule 13, RB2-01); `config/test-database.ts` (PS-22), with incomplete-URL refusal and the `heliumdb` / `DATABASE_URL` / `PGDATABASE` name check (RP-01, RP-03); `context/request-context.ts`; `logging/logger.ts`; `logging/error-serializer.ts` (the §4.7 allowlist table) | Every row of the serializer table, including a real `22P02` error object and a wrapped error carrying `params`; every mode-table row; every guard rule |
| 3 | `platform: HTTP pipeline, errors and frontend-only mode` | `errors/*`; `http/request-id.ts`, `http/request-logger.ts`, `http/not-found.ts`, `http/app.ts` (`createApiApp`, both modes), `http/health.ts` (frontend-only branch); `server/index.ts` rewritten (Replit logger removed); `server/routes.ts`, `server/storage.ts` and `shared/schema.ts` deleted; `server/modules/registry.ts` (empty) | Supertest: the pipeline order, envelope shapes, frontend-only responses, marker-free logs for the PS-07 cases. **Plus Playwright with no `.env`** |
| 4 | `platform: database client, platform tables and grant migration` | `db/client.ts` (one pool per role, each from an explicit settings object, never `connectionString` (RP-03); `withClient` self-check including memberships, effective privileges and `current_database()`); `db/schema/audit.ts`, `db/schema/intelligence.ts` (T-1 to T-3, exactly §3.2–§3.4); `drizzle.config.ts`; `migrations/0000_platform_tables.sql` (generated) and `migrations/0001_platform_grants.sql` (custom); `db/migrate.ts`. `testing/global-setup.ts` and `testing/index.ts` (guard; leftover `gate_probe_%` / `gate_extra_%` role cleanup (RB2-06); then the rebuild with its system-schema exclusion (RP-04); per-role clients). `vitest.config.ts` gains the `db` and `gate` projects (§9.1) | `*.db.test.ts`: migrate on the test database; a smoke insert as `ledger_app`; the generated SQL reviewed against §3. `npm test` passes with `server/tests/` absent |
| 5 | `platform: unit of work, audit writer, outbox writer, tenant scoping` | `db/unit-of-work.ts`; `audit/audit-writer.ts`; `events/outbox-writer.ts`; `db/tenant-scope.ts`; execution contexts (WeakSet membership, deep freeze, expiry, private causation slot — §4.1), `server/platform/system/index.ts`, `tenantValues`, the savepoint-refusing `tx` wrapper, `app.company_id`, explicit-column inserts, the audit and event catalogue checks | Poisoning, closed-unit and nesting rules; strict input schemas; that context values win over caller values |
| 6 | `platform: JWT utilities and token middleware` | `auth/keys.ts`, `auth/jwt.ts`, `auth/tenant-context.ts` (PS-10, PS-11); `/api/v1` and `/portal/v1` mounted in full mode; health full-mode branch | Every case in G0-32 and G0-33 at unit level; sign/verify round trip; refusal to sign invalid claims |
| 7 | `platform: module registry, subscriber registry and port registry` | `ModuleRegistration` (§4.8: namespaces, `publicRoutes`, catalogues, `requiresPorts` / `providesPorts`); `humanOnly` port wrapper; `events/subscriber-registry.ts`; port registry with start-up validation; `ModuleDeps` with `contextOf`, `runInTransaction`, `logger` | Every check in PS-15 and PS-16 |
| 8 | `platform: outbox worker and worker process` | **`.replit` (repository root):** the "Start worker" workflow and its task in "Project", exactly as in §2.5 RP-06. `events/outbox-worker.ts` (PS-17 to PS-20, with `runOnce`, `start`, `stop` and the heartbeat, built from step functions so that `server/platform/testing/` can decorate them with the test-only hooks, §9.1). The commit report includes the `EXPLAIN` of the claim against 10 000 due rows (PS-17); `server/worker.ts`; second esbuild entry and the `jose` allowlist entry; `dev:worker`, `start:worker` | Claim, per-subscriber fencing, finish, failure and backoff arithmetic, stale recovery, two concurrent workers |
| 9 | `platform: public surface and final verification` | `server/platform/index.ts` reviewed against §4 (no table objects, no pool; `testing/` not exported); dead code removed; nothing else | Full `npm test`, `npm run check`, `npm run build`, G0-01's bundle check, **Playwright in frontend-only mode (`.env` moved aside)** |

**Who builds what in the Replit amendment (RC3-04).**
- The **platform engineer** builds everything in the commits above, including the global-setup cleanup of leftover throwaway roles and the `.replit` workflow (commit 8).
- The **test engineer** builds the boundary scanner's rule-13 allowlist and migration lint (G0-40), and G0-46's throwaway roles, created with `VALID UNTIL` and `CONNECTION LIMIT 2` in its test code (`server/tests/`).

Any change the engineer finds necessary outside this plan or this specification is reported, not made (roster, Working rules).

---

## 12. OPEN QUESTIONS (FOR THE OWNER CHECKPOINT)

| ID | Question | Where | Recommendation |
|---|---|---|---|
| OQ-01 | FileStorage in Phase 0 or Phase 4? | §1.2 | **Closed — PM ruling, October 20, 2026: Phase 4 per the roadmap.** `server/platform/storage/` is reserved |
| OQ-02 | Portal token algorithm. The sources give "a separate key" (D-14) and name it `PORTAL_JWT_SECRET`; this specification reads that as HS256 | §4.3 | **Closed — approved by the owner, October 21, 2026.** HS256 with `PORTAL_JWT_SECRET` for the portal token |
| OQ-03 | Four database roles (owner, `ledger_runtime`, `ledger_app`, `ledger_worker`) and the migration and worker variables not named in D-12, plus a one-off owner SQL step on each database server (revoking PUBLIC's `CONNECT`, setting passwords without plain text) | §3.5, §4.6 | **Closed — approved by the owner, October 21, 2026.** Four roles and the owner SQL step as recommended. The variables are named with the `LEDGER_` prefix (RP-01, §2.5): `LEDGER_MIGRATION_DATABASE_URL[_TEST]`, `LEDGER_WORKER_DATABASE_URL[_TEST]` and `LEDGER_APP_DATABASE_URL[_TEST]`. Production uses its own database server or project, or distinct role names, because roles are cluster-wide |
| OQ-04 | Who adds the `company_id` foreign keys to the three platform tables once `tenant.companies` exists | §3.1.7 | **Closed — approved by the owner, October 21, 2026.** Make it a platform-engineer job inside Phase 1 (the tables are platform-owned), merged after the tenant schema |
| OQ-05 | Who enforces `job_id` on financially relevant audit entries? | §4.4 | **Closed — PM review round 2 (R2-16).** Modules declare their audit entry and event types with a `jobRequired` flag; `append()` and `record()` refuse an unregistered type or a missing `jobId` |
| OQ-06 | No event ordering guarantee across retries or workers | §4.5 | **Closed — approved by the owner, October 21, 2026.** Subscribers must not rely on order; any phase that needs ordering states it in its specification |
| OQ-07 | Event payloads carry identifiers and operational metadata, never financial amounts. Payloads are copied into the event log, which holds no sensitive fields and is readable by both runtime roles, so amounts there could later reach a worker-facing surface | §3.4, §7.3, §4.10 | **Closed — approved by the owner, October 21, 2026.** A rule for every later specification (Invariant 26) |
| OQ-08 | Outbox status names (`pending`, `processing`, `failed`, `delivered`, `dead_lettered`), and "max 5 retries" read as five attempts in total with delays of 1, 2, 4 and 8 s | §4.5 | **Closed — approved by the owner, October 21, 2026.** As recommended: those five statuses, and five attempts in total with 1, 2, 4 and 8 s between them |
| OQ-09 | Should stale-lock recovery count as a failed attempt? | §4.5, PS-20 | **Closed — PM ruling, October 20, 2026: yes.** A recovery counts as a failed attempt (same count, backoff and dead letter), so an event that crashes the worker dead-letters after five crashes |
| OQ-10 | No phase builds the requeue of dead-lettered events, or the outbox archival after 7 days (BACKEND_DATA_ARCHITECTURE.md, Event Outbox Table) | §1.2, §4.5 | **Closed — approved by the owner, October 21, 2026.** Add both to Phase 9, following the §4.5 rules (R2-17): only `dead_lettered` rows can be requeued; a requeue never clears `delivered_subscribers` and is audited with the operator's identity; `delivered` rows are never requeued; archival removes only `delivered` rows, as a maintenance role with no other privilege. Until then, dead letters stay visible in the table |
| OQ-11 | No phase lists the audit query service or `/api/v1/audit/` | §1.2, §3.2, §3.4 | **Closed — approved by the owner, October 21, 2026.** Assign it to Phase 7, alongside the Event Monitor. That phase also adds the audit and event-log read indexes deferred from Phase 0 (R3-02), with `CREATE INDEX CONCURRENTLY` |
| OQ-12 | A token stays valid for up to 15 minutes after its tenant is suspended, because the middleware does not check tenant status | PS-10, §4.10 | **Closed — approved by the owner, October 21, 2026.** Close it in Phase 2 (§4.10). Phase 1 provides a tenant-status lookup; the token middleware checks it on each request, with a short cache. Session revocation then covers refresh |
| OQ-13 | Frontend-only mode: outside production, with no backend variables, the API serves the frontend and answers `/api` and `/portal/v1` with 503. Production and partial configurations fail fast | §4.6 | **Closed — approved by the owner, October 21, 2026.** Frontend-only mode as specified in §4.6. It keeps D-13's promise that frontend work and the Playwright suite need no database |
| OQ-14 | The actor role for the D-15 provisioning script (a platform administrator outside the tenant model) | §3.2, §4.10 | **Closed — approved by the owner, October 21, 2026.** Decide in the Phase 1 specification. Until then the script writes as `system` with no causation. Either way, it records the operator's identity in the audit entry's `metadata` and connects as `ledger_app` (§4.10) |
| OQ-15 | Worker log correlation field named `runId` rather than the document's `jobId` | §4.7 | **Closed — approved by the owner, October 21, 2026.** `runId` |
| OQ-16 | Approval → financial record: one transaction or a subscriber | §4.9 | **Decided as D-17** (merged into `backend` @ 9500bca): one transaction, with dependency inversion through an `ApprovalEffectsPort`. §4.9 and PS-16 now cite it and map each of its requirements to the port mechanism (review round 1, R1-01). Removed from the open list |
| OQ-17 | A shared pagination helper (cursor encode/decode, `limit` 1–200 default 50, response shape) is not in the roadmap's Phase 0 list | §6.5 | **Closed — approved by the owner, October 21, 2026.** The pagination helper is added in Phase 1's platform work, before the first list endpoint, so every module paginates the same way |
| OQ-18 | BACKEND_DATA_ARCHITECTURE.md says "Row-level security prevents any write except INSERT" on the audit table; RLS is Phase 9 | §1.2, §3.5 | **Closed — approved by the owner, October 21, 2026.** Column and table grants satisfy the guarantee until Phase 9 |
| OQ-19 | Once Phase 0 is merged into `main`, the Replit project's `autoscale` deployment (`npm run start`) runs in production mode. It refuses to start unless the deployment's Secrets hold `LEDGER_APP_DATABASE_URL` (for the production database's `ledger_app`), `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` and `PORTAL_JWT_SECRET` (§4.6) | §2.5 (RP-07), §4.6 | **Closed — PM ruling, October 21, 2026, under the owner's standing instruction to use the recommendations.** The "The-Ledger-main" Replit project is **not published (deployed)** until its deployment Secrets hold the four backend variables and the production database has the roles and grants (§4.10, Phase 9). Merging `backend` into `main` is not blocked by this: the workspace run button uses `npm run dev`, which falls back to frontend-only mode when no backend variables are set |
| OQ-20 | **Known gap (v0.7):** a superuser owner session with `session_replication_role = replica` stops the immutability triggers on `audit.audit_entries` and `intelligence.event_log` firing; ordinary DML by the owner then succeeds (§3.5) | §3.5, §3.6 | **Open; recorded, not fixed.** **The deciding owner is the human owner**, who decides before the first production data and **at the latest before Phase 9 closes**. `backend-architect` designs the change: a migration that runs `ALTER TABLE … ENABLE ALWAYS TRIGGER` on the two tables, with a gate test that owner DML under `session_replication_role = replica` is **still refused**. Defences until then: the migration lint refuses `session_replication_role` in any migration; the owner's credentials are used only by `db:migrate`, `drizzle-kit` and the test rebuild; runtime code never reads them. **Residual risk, accepted at owner level:** an owner can still drop or disable a trigger deliberately. It is mitigated only by never giving owner credentials to runtime code |
