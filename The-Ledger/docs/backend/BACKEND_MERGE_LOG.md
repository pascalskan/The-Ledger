# THE LEDGER — BACKEND MERGE LOG

Maintained by: the Project Manager (main session)
Branch: `backend` (GitHub) — the "main" of the theoretical GitHub
Process: `docs/backend/BACKEND_AGENT_ROSTER.md` (v1.1), The Job Lifecycle

---

## PURPOSE

This is the record of the theoretical GitHub. Every job assigned to a subagent, every commit the PM checked, every review round, every merge into `backend` and every notification sent is written here. Every agent reads it at the start of a job, so later agents know what earlier agents built.

Only the PM edits this file.

---

## JOB INDEX

| Job | Phase | Agent | Branch | Status | Merge SHA |
|---|---|---|---|---|---|
| phase-1-spec | 1 Tenant | backend-architect (new instance) | agent/backend-architect/phase-1-spec | Merged — approved by owner Oct 25, 2026 | f3a4ef1 |
| phase-0-platform | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0 | Merged | 03af379 |
| phase-0-amend-2 | 0 Infrastructure | backend-architect | agent/backend-architect/phase-0-amend-2 | Merged | ea59770 |
| phase-1-migrate-test | 1 Tenant | backend-platform-engineer | agent/backend-platform-engineer/phase-1-migrate-test | Merged | 1972d42 |
| phase-1-company-fk | 1 Tenant | backend-platform-engineer | agent/backend-platform-engineer/phase-1-company-fk | Merged | 681981e |
| phase-1-fixtures | 1 Tenant | backend-test-engineer | agent/backend-test-engineer/phase-1-fixtures | Merged | 26405fa |
| phase-1-amend-1 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-1 | Merged | 312267f |
| phase-1-amend-2 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-2 | Merged | a3e7241 |
| phase-1-amend-3 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-3 | Merged | 9990512 |
| phase-1-amend-4 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-4 | Merged | bda5e85 (spec v0.7.4, 76387ed, read by the PM) |
| phase-1-gate | 1 Tenant | backend-test-engineer | agent/backend-test-engineer/phase-1-gate | Merged | 1f3fc2f |
| phase-1-tenant | 1 Tenant | backend-module-engineer | agent/backend-module-engineer/phase-1-tenant | Merged | a4f7016 |
| phase-1-entry-points | 1 Tenant | backend-platform-engineer | agent/backend-platform-engineer/phase-1-entry-points | Merged | a4f7016 (in job B) |
| phase-0-role-check | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-role-check | Merged | 1e59503 |
| phase-2-spec | 2 Identity | backend-architect | agent/backend-architect/phase-2-spec | Merged | f0e402c |
| phase-2-amendments | 2 Identity | backend-architect | agent/backend-architect/phase-2-amendments | Reviews complete; unmerged until the owner approves Phase 2 | — |
| phase-3-spec | 3 Operational | backend-architect (new instance) | agent/backend-architect/phase-3-spec | Merged | 8fee9a3 |
| phase-4-spec | 4 Review Centre | backend-architect (new instance) | agent/backend-architect/phase-4-spec | Merged | 247676f |
| phase-4a-spec | 4a Inventory & Asset | backend-architect (new instance) | agent/backend-architect/phase-4a-spec | Merged | 9c34f1d |
| phase-5-spec | 5 Financial Normalization | backend-architect (new instance) | agent/backend-architect/phase-5-spec | Merged as a draft (7759216); waits for the owner's answers | 3 |
| phase-1-policy | 1 Tenant | backend-test-engineer | agent/backend-test-engineer/phase-1-policy | Merged | f1371ee (in job A) |
| phase-1-stub | 1 Tenant | backend-test-engineer | agent/backend-test-engineer/phase-1-stub | Merged | f1371ee (in job A) |
| phase-1-platform | 1 Tenant | backend-platform-engineer | agent/backend-platform-engineer/phase-1-platform | Merged | f1371ee |
| phase-1-amend-1 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-1 | Merged — approved by owner Dec 12, 2026 | 42f5c51 |
| phase-0-deps-1 | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-deps-1 | Merged | 13e0f07 |
| phase-0-gate-fix-1 | 0 Infrastructure | backend-test-engineer | agent/backend-test-engineer/phase-0-gate-fix-1 | Merged | 12cd298 |
| phase-0-fix-3 | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-fix-3 | Merged | cdce25e |
| phase-0-amend-1 | 0 Infrastructure | backend-architect | agent/backend-architect/phase-0-amend-1 | Merged — approved by owner Nov 28, 2026 | 14e12ba |
| phase-0-fix-2 | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-fix-2 | Merged | e8ca0fc |
| phase-0-fix-1 | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-fix-1 | Merged | fc9fa54 |
| phase-0-gate-tests | 0 Infrastructure | backend-test-engineer | agent/backend-test-engineer/phase-0 | Merged | e3e1312 |
| phase-0-replit | 0 Infrastructure | backend-architect | agent/backend-architect/phase-0-replit | Merged | 99746d9 |
| phase-0-spec | 0 Infrastructure | backend-architect | agent/backend-architect/phase-0-spec | Merged — approved by owner Oct 21, 2026 | 5768030 |

Status values: **Open** (assigned, commits in progress) → **In review** (review rounds running) → **Merged** → or **Abandoned** (with reason).

---

## ENTRY TEMPLATE

Copy this block for each job, newest at the top of the Entries section.

```
### <job> — <agent> — <status>

Phase: <n> <module>
Branch: agent/<agent>/<job>   (from backend @ <sha>)
Specification: docs/backend/phases/<file>

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness | | | |
| 2 | Security and doctrine | | | |
| 3 | Efficiency and quality | | | |

Verification on merge: npm run check / build / unit / gate — <results>
Merge: <merge sha> into backend on <date>
Public surface changed: <exports, events, routes, tables>
Notified: <agents and what they were told>
Follow-ups: <anything deferred, with owner>
```

---

## ENTRIES

### phase-1-spec — backend-architect (new instance) — Merged (approved by owner)

Phase: 1 Tenant Module
Branch: agent/backend-architect/phase-1-spec   (from backend @ 359fa02)
Specification: docs/backend/phases/PHASE-1-tenant.md (to be written)
Assigned October 21, 2026, while Phase 0 is being built (owner asked for parallel progress). Includes the Phase 1 platform work decided in Phase 0: company_id foreign keys on the platform tables (OQ-04) and the shared pagination helper (OQ-17). Owner checkpoint required before implementation.
Handover (October 24, 2026): the first instance stopped at a usage limit on October 21 before writing anything. A new Sonnet instance restarts the job on the same worktree and branch.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 17a5767 | docs(backend): Phase 1 spec sections 1-4 (scope, sources, data model, domain model) | Accepted, continue (with notes for commit 2) | Notes: lifecycle row lock must be FOR NO KEY UPDATE (FOR UPDATE would block every tenant FK check); INV-1 wording vs plans exception; FK checks need no REFERENCES grant; enforce 'tenant-cli' literal location (INV-11 forgery path); audit entry for configuration change records previous/new values per Audit Doctrine, events field names only; OQ1-11 decided by PM — job D adds companies A/B fixture helper and updates Phase 0 gate fixtures, job C merges only after that and with the Phase 0 gate suite green; updated_by FK as Phase 2 obligation |
| 2 | 0f477c0 | docs(backend): Phase 1 spec v0.2 - use cases, API, events, audit; PM review points 1-7 | Accepted, continue (with notes for commit 3) | Points 1–7 applied. Notes: now() is transaction start, so statusChangedAt cannot order lifecycle events — add companies.lifecycle_version (+1 per transition, trigger-enforced) and order by it; one trim-before-validate/store/compare rule for all text inputs; Phase 7 obligation on showing script operator/hostAccount/reason to the tenant CEO; G1 race, staleness, fail-closed, forged-cursor, padded no-op and 403-before-400 cases required in §9 |
| 3 | d416622 | docs(backend): Phase 1 spec v0.3 - gate tests, prototype differences, commit plans, open questions | Accepted — job complete, review rounds start | Commit-2 notes applied: lifecycle_version (+1, trigger-enforced) orders lifecycle events; clock_timestamp() after lock; one trim rule; Phase 7 operator-metadata obligation; G1-01…G1-72 incl. the eight required race/edge cases. Jobs A → B → D1 → C → D2 |
| 4 | 0ebcaff | docs(backend): Phase 1 spec v0.4 - review round 1 (correctness) | Round 1 answer | See review rounds |
| 5 | 7cac8fc | docs(backend): Phase 1 spec v0.5 - review round 2 (security and doctrine) | Round 2 answer | See review rounds |
| 6 | 211c8ba | docs(backend): Phase 1 spec v0.6 - review round 3 (efficiency and quality) | Round 3 answer | See review rounds |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer; PM-verified, PG claims tested on local 16.14) | 3 blockers (Drizzle inserts vs column grants; script has no catalogue; Phase 0 gate red after job A), 6 majors (TRUNCATE trigger/SQLSTATE, terminal state in shared fixtures, FK convention vs rule 7, no test catches FOR UPDATE, in-process scrub, job sequencing), 11 minors (incl. locale-dependent [[:cntrl:]]). PM decisions: sql-template inserts; opener takes [tenantModule]; new job D0 stub port lands with A; later-module FKs by custom migration plus generic catalogue gate test | 0ebcaff (v0.4): all 20 fixed, none disputed; G1-73…G1-76 added; six jobs A, D0, B, D1, C, D2 | Passed (PM re-checked: locale-independent character class verified on PG 16.14; no stray control characters in the file) |
| 2 | Security and doctrine (independent Sonnet reviewer) | 0 blockers, 4 majors (non-HTTP tenant enforcement by convention; regex DoS from 1 MB body; operator metadata in tenant-visible audit; script keeps JWT/worker secrets), 12 minors. PM decisions: PA-06 required subscriber tenantStatusPolicy ('active_only'|'any', no default) enforced by the worker; length-before-pattern; metadata.platformAdmin reserved key with Phase 7 redaction gate; script env allowlist; admin functions in tenant/admin.ts with branded script contexts; worker column-level SELECT on configurations; retention triggers; ISO 4217 list; lock_timeout 5 s | 7cac8fc (v0.5): all 16 fixed, none disputed; PA-06 (§5.8), G1-77 added; job A gains A5 | Passed (PM checked structure intact after the agent's §5.8 reinsertion) |
| 3 | Efficiency and quality (independent Sonnet reviewer) | 6 majors (A/D0 circular per-commit checks; B4 uses types registered in B5; oversized commits; script imports vs roster; rule 13 in the wrapper; OQ1-08 vs PA-06), 16 minors, 7 nits. PM decisions: A4a → D0a → A4b/c with PM-directed sibling-branch merge; catalogue in B4; split A2/A3/A4/B2/B4; keep admin.ts and amend roster (OQ1-18); loadCliEnvironment; 2 s status-lookup deadline; PA-06 memo/skip/rate-limit; joined getTenantContext; lock_timeout + 503 SERVICE_BUSY on UC-06; latches instead of sleeps; suite-wide log-marker hook | 211c8ba (v0.6): all 29 fixed, none disputed; 77 gate tests (G1-69 retired into G1-24), FB and SC tables; six jobs with stepwise A/D0 checks | Passed (PM checked: every cited G1 ID defined, no stray characters, all 12 sections present) |


Merged into backend at f3a4ef1 (October 25, 2026) after three review rounds. Owner approval (October 25, 2026): the owner approved the Phase 1 Tenant specification v0.6 and all PM-recommended answers to OQ1-01 … OQ1-18 as written. Applied: spec status APPROVED; roster v1.3 (OQ1-18 script imports and PM-directed sibling-branch merges; agent definitions updated). Next: open jobs A, D0, B, D1, C, D2 once Phase 0 is merged into backend.
### phase-0-platform — backend-platform-engineer — Merged

Phase: 0 Infrastructure Foundation
Branch: agent/backend-platform-engineer/phase-0   (from backend @ 359fa02)
Specification: docs/backend/phases/PHASE-0-infrastructure.md v0.6 (approved)
Assigned October 21, 2026. Nine-commit plan, spec §11.2. Local .env (git-ignored) points at the Docker mirror ledger-pg; local development JWT keys generated by the PM.
Handover (October 24, 2026): the first instance stopped at a usage limit on October 21 with uncommitted work and no commits. Per the owner's direction that all subagents run on Sonnet, a new Sonnet instance takes over the same worktree and branch, reviews the leftover work against the specification, and continues the commit plan.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 535a668 | platform: tooling, scripts and test configuration | Accepted, continue | Leftover work reviewed and kept; npm ci clean; check covers tests; unit project only, nothing from server/tests referenced; .env.example fails validation by design. Scripts that need later files deferred to commits 4 and 8 (accepted). |
| 2 | bf35351 | platform: configuration, modes, logger and error serializer | Accepted, continue | PM re-ran: check passes, 137/137 unit tests; no process.env outside platform/config in non-test files; TLS fail-closed per RB2-03. Rulings: loadApiConfig stays synchronous using node:crypto key checks (jose in commit 6 with a same-keys test); build.ts client .env scan kept in commit 2; AppError early ok; WARN when sslrootcert is present (commit 3/4); startup LOG_LEVEL fix in commit 3. Test engineer told the config interfaces |
| 3 | b675296 | platform: HTTP pipeline, errors and frontend-only mode | Accepted, continue | PM re-ran: check clean, 184/184. Frontend-only Playwright 971/979, the 8 load flakes passed on a single-worker rerun (979/979); run on Chromium 1234 junctioned for the expected 1223 — accepted for this check only, the G0-02 gate run uses the lockfile's browser. Accepted: URIError client-error fix to commit-2 code; trackRoute route template; interim states to be closed by commits 4/6/7. Fix in commit 4: drizzle.config.ts still points at the deleted shared/schema.ts |
| 4 | 54c8f30 | platform: database client, platform tables and grant migration | Accepted, continue | PM re-ran: check clean; unit 205/205, db 41/41; no process.env outside config (incl. drizzle.config.ts). 0001/0002 SQL read and match §3.5. Ruling for the test engineer (pass with the pull instruction): G0-51 reads guarded settings first and sets PG* owner credentials with PGDATABASE a non-test name (heliumdb), guard unchanged; createTestPools() is an accepted extra helper. ledger_dev to be migrated by the PM at phase verification |
| 5 | fb76fb4 | platform: unit of work, audit writer, outbox writer, tenant scoping | Accepted, continue (hardening in commit 6) | PM re-ran: check clean; unit 266/266, db 95/95; no process.env outside config. Beyond-spec items accepted (UnitOfWorkAbortedError, expireContextWhenClosed, early adoptUnit/HumanActorRequiredError, lower-cased ids, top-level JSON null = SQL NULL with a nested-null round-trip test). Condition: installDefaultRunner becomes install-once (no undefined), reset only in testing/, never on the module surface. migrate test keeps a strict check on platform-owned schemas. Test-engineer call shapes to pass with the pull instruction |
| 6 | a703658 | platform: JWT utilities and token middleware | Accepted, continue | PM re-ran: check clean; unit 340/340, db 100/100; algorithm pinned, maxTokenAge 15m, clockTolerance 0. Closes the /health 503 and no-token 404 interim states; commit-5 hardening done (install-once). Rulings: createApiApp gains `auth` (async key import) — deviation from PS-02, accepted; runner reset made structural in commit 7 (holder unexported, reset throws unless isVitest); production exit on unmigrated DB is correct — runbook note 'db:migrate before start'. Commit 7 must install the runner with registry catalogues |
| 7 | c14f0c2 | platform: module registry, subscriber registry and port registry | Accepted, continue | PM re-ran: check clean; unit 399/399, db 113/113; no process.env outside config. All interim states closed; runner carries registry catalogues; reset structural (throws outside Vitest). Rulings: `__` namespaces allowed only under Vitest (spec note at next amendment); entry-point seam approved for commit 8 (startApi/startWorker in platform taking modules, injected exit, spawned smoke tests); modules/registry.ts is the composition root, repointed to platform/index.ts in commit 9 |
| 8 | f9e746c | platform: outbox worker and worker process | Accepted, continue | PM re-ran: check clean; unit 410/410, db 142/142; no process.env outside config. .replit diff matches RP-06; claim EXPLAIN uses event_outbox_ready_idx with LockRows/Limit, no sort (R3-01). Entry-point seam (startApi/startWorker) with in-process G0-41(i). Rulings: single-process spawn accepted, PM checks for orphans on Replit; SIGTERM test skipIf(win32) so the Linux gate covers it; G0-41(i) API case runs in full mode (tell test engineer); commit-9 Playwright check may use the junctioned Chromium, authoritative G0-02 is the PM's with the matching browser after owner OK |
| 9 | c24d6e7 | platform: public surface and final verification | Accepted — job complete, review rounds start | server/platform/index.ts surface with allowlist test (14 values, 26 types; no tables, pools, system or testing exports); registry.ts repointed; G0-43 keys; shutdown tests (SIGTERM Linux-only) |
| 9a | 836cfde | platform: make two commit-9 tests prove what they claim | Accepted | Test files only. PM re-ran final tree: check clean; unit 420/420; db 143 pass + 1 skipped (Linux SIGTERM); gate 0 files. Frontend-only Playwright on chromium 1223: 970/979, 9 cold-load flakes pass at 1 worker (979/979). Rule: server/platform/process/ name kept — the scanner flags the identifier, not string literals; G0-40 confirms after the pull |

October 25, 2026: with the owner's permission, the PM ran `npx playwright install chromium` (Playwright 1.60.0): chromium-1223 and chromium_headless_shell-1223 are now installed in the default ms-playwright folder. Commit 9's check and the G0-02 sign-off run use the expected browser; the junction workaround is retired.

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer; PM verified both majors in code) | 0 blockers; 2 majors (checked-out pg client has no 'error' listener → process crash on connection loss; mid-batch throw leaves claimed rows locked and heartbeated forever); 6 minors (humanOnly by caller token; uow.tx.$client leak; production exit on refusal; finish ROLLBACK failure; stop() flag; maxTokenAge → TOKEN_EXPIRED). PM rulings: connection-class/RuntimeRoleError in a subscriber = loop-level failure, release without counting; m3 kept as §3.5 says (exit 1 in production), runbook covers db:migrate; release-on-stop ratified as a deviation | 7aebe86 (+eda3633 test fix), 7f72656, d8b8ba1, f62887c, f57c192: all fixed with tests (M1 regression test fails on the old code); m3 acknowledged | Passed (PM re-ran f57c192: check clean; unit 451/451; db 173 + 1 skipped) |
| 2 | Security and doctrine (independent Sonnet reviewer; PM verified majors 1–2 in code) | 3 majors (closed flag set after COMMIT/ROLLBACK lets late writes autocommit; uow.tx._.session.client still reaches the raw client — release/password/raw COMMIT; six serializer bypasses), 4 minors (VITE_ checks weaker than Vite; case-insensitive /API not logged; no unhandled-rejection handler; shared mutable payload + other-role secrets left in env), 1 spec residual (raw tx.execute → scanner flags sql.raw, test engineer). PM rulings: closing flag before COMMIT/ROLLBACK; allowlisted tx facade + pre-COMMIT integrity check (transaction_timestamp, current_user, app.company_id); bindings/args/toJSON/URL walk; per-process env hardening accepted beyond spec | 844235d, 2405853, f531726, fb2b3cf, 821b112, e89e3fb, df4191e, 038a878, 9740a02: all fixed with tests (M1, M3, m7a fail on old code); pre-COMMIT check costs one statement per unit; tx facade + one-method client + transaction-control denylist | Passed (PM re-ran 9740a02: check clean; unit 566/566; db 222 + 1 skipped; build clean) |
| 3 | Efficiency and quality (independent Sonnet reviewer; PM reproduced both majors in node) | 2 majors (quadratic URL-credential regex on every log string — 235 ms at 20k chars; transaction-control denylist bypassed by nested delimiters — three COMMIT bypasses reproduced), 7 minors (double scan; 4 round trips per unit; 2 redundant outbox statements per row; duplicated transaction pattern; Error message/stack not redacted; dead code and duplication; sleeps in tests), 2 nits. PM rulings: linear regex with early return; single tokenising pass plus refusal of multi-statement module SQL; BEGIN+set_config in one statement with asserted UUID literal; refreshHeld RETURNING; withTransaction helper; worker pool max 2 | 2579303…1ac58e4 (16 commits): all 11 fixed; hand-written PostgreSQL-style tokenizer with nested comments and multi-statement refusal; 3 platform round trips per unit; 16 statements per 2-subscriber event (was 20) | PM re-ran (unit 632/632, db 199 + 1 skipped) and probed the guard with 31 inputs: one bypass left (E''' escape strings) — follow-up requested (E-string tokenising + fail closed on unterminated tokens); 33ccefa fixed it — PM re-probed (E-string bypasses refused, legitimate E-strings allowed), unit 651/651, db 199 + 1 skipped, build and bundle-string scan clean | Passed |


Merged into backend at 03af379 (October 26, 2026) after three review rounds; merged code is identical to 33ccefa outside docs. Notified: backend-test-engineer (pull instruction with all accumulated rulings and interfaces). Follow-ups for phase verification: a Vitest 'something prevents the main process from exiting' warning after the test run (open handle to find); the Linux-only SIGTERM test and orphan check run first on the Replit gate; runbook note 'npm run db:migrate before starting a production build'; fold into the Phase 0 spec at its next amendment: rule-13 test-file ruling, ALTER USER lint, `__` namespaces only under Vitest, G0-51 PGDATABASE, createApiApp auth, startApi/startWorker seam, release-on-stop, pre-COMMIT integrity check, multi-statement refusal.
### phase-0-deps-1 — backend-platform-engineer — Merged

Phase: 0 Infrastructure Foundation (security dependency updates; Replit's package firewall refused vite 7.3.1)
Branch: agent/backend-platform-engineer/phase-0-deps-1   (from backend @ 0f84717)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | f6916a6 | deps: npm audit fix, vite to 7.3.8 | Accepted | No --force; vite range ^7.3.7 |
| 2 | 33d1b44 | deps: drizzle-orm 0.45.4 | Accepted (process slip: committed before the db run) | db:generate reports no changes; migrations byte-identical (SHA-256) |
| 3 | 9868d02 | platform: take drizzle 0.45's DrizzleQueryError wrapper off again | Accepted | db/drizzle-compat.ts patches PgPreparedQuery.queryWithCache to rethrow the cause (0.39 semantics); also keeps 'Failed query: <sql>' text away from callers |
| 4 | 9b070e2 | deps: cross-spawn 7.1.2 via npm audit fix | Accepted | Clears the critical advisory |
| 5 | 33afdac | test: guard db/drizzle-compat against a drizzle upgrade | Accepted | Patch marker + original 22P02 DatabaseError through uow.tx; both fail with the patch import removed |

npm audit: 22 (1 critical, 14 high, 6 moderate, 1 low) → 6 (0 critical, 2 high, 4 moderate). Remaining: drizzle-kit → @esbuild-kit → esbuild (moderate, dev-only, not in the bundles; the "fix" is a downgrade); zod 3.25.76 and zod-validation-error (high, reach production; fix is the zod 4 major — owner decision, mitigated by the 1 MB body limit and 64 KB JSON caps). PM re-ran the full suite on ledger_pm_test: unit 677/677, db 215 + 1 skipped, gate 434/434. Review (PM, inline): correctness — versions confirmed by npm ls, migrations unchanged; security — advisories cleared, the compat patch reduces leakage; quality — guard test pins the patch. Merged into backend at 13e0f07 (December 5, 2026). G0-02 re-run on the new vite (backend @ feaa384, chromium 1223, frontend-only, /health frontend_only, one WARN): 979/979, 0 failures, 1,521 s — within 15% of the 1,485 s baseline. Passed. - REPLIT GATE PASSED (December 12, 2026), The-Ledger-main Shell driven by the PM through Chrome (owner authorised), backend @ 616bc66 (code identical to the current head; later commits are docs only): temporary detached worktree of origin/backend; npm ci passed Replit's package firewall; throwaway role passwords generated in the Shell (never seen or typed by the PM), cleared afterwards. Results on Replit's ledger_test: unit 29 files 677/677; db 11 files 216/216 — the Linux-only SIGTERM test RAN and passed ("graceful shutdown of the real worker file > SIGTERM: exit code 0, 'worker stopped' logged, and the worker's database connections are closed"); gate 18 files 434/434. Post-run checks: ledger_app / ledger_worker / ledger_runtime have no password; no gate_% roles; no stray server/(index|worker).ts processes; no ledger-gate-* temp dirs; temporary worktree removed; workspace git status clean.
- PHASE 0 GATE: PASSED on the laptop (G0-01, G0-02, full suite) and on Replit. Remaining to close Phase 0: handoff document, CURRENT_DEVELOPMENT_STATE and CLAUDE.md platform-state update, owner confirmation of Phase 0 v0.7.1.

### phase-1-tenant — backend-module-engineer — Merged

Phase: 1 Tenant — job B (tenant module, migrations and script)
Branch: agent/backend-module-engineer/phase-1-tenant   (from backend @ 877fc8d)
Pauses: D1 and C branch from B2c; the platform engineer's entry-points follow-up branches from B5.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | e6d785e | tenant: domain model (B1) | Accepted | PM read the code against §4.1, §4.2 and the CHECKs of §3; check and unit 993/993 re-run. Accepted choices: tests sit beside domain/ (import rule 3), NUL and unpaired surrogates refused, strict snake_case plan keys. Follow-up asked: hostAccount refuses control characters. With the owner: currencies starting with X that are real money (XAF, XOF, XCD, XCG, XPF) and the non-X fund codes; the list stays as written until answered |
| 2 | 58039fb | tenant: host account character rule | Accepted | The follow-up asked on B1 |
| 3 | e2ffe76 | tenant: schema and tables migration (B2a) | Accepted | PM compared the SQL with §3.1 to §3.4 and re-ran all suites: unit 995, gate 436, db 300 passed, 2 failed. Both failures are migrate.db.test.ts assuming that only Phase 0 migrations exist; fixed in phase-1-migrate-test, to be merged before anyone branches from B2c. For the next Phase 1 spec amendment: §3.1.9 says every free-text CHECK refuses the forbidden characters, but §3.4 leaves them out for contact_email and website (the value objects refuse them) |
| 4 | 28113b0 | tenant: grants migration (B2b) | Accepted | Matches §3.5 line by line. PM ran it merged with phase-1-migrate-test: unit 995, db 337 + 1 skipped, gate 436, all green; two extra grants added by the PM were both caught |
| 5 | 7dcc512 | tenant: rules and seed migrations (B2c) | Accepted | PM read both migrations against §3.6 and §3.2 and ran them merged with phase-1-migrate-test and the G1 tests: unit 995, db 408 + 1 skipped, gate 603 passed; the only 7 gate failures need job C. Confirmed trigger names that §3.6 leaves open: `companies_enforce_rules`, `subscriptions_immutable_columns`, `configurations_immutable_columns` (add to the next spec amendment). The database rules alone do not order a configuration update against a suspension, so B4b and B4c must prove their row locks |
| 6 | 975d63d | tenant: repositories (B3) | Accepted | PM read the code and tests against §3.5, §4.2 and §5. Run merged with jobs C, D1 and the G1 tests: check, unit 995, db 438 + 1 skipped, gate 673 passed; the one failure (G1-24) waits for the script. On termination the two times are separate clock reads and may differ by microseconds: accepted |
| 7 | 6026297 | Merge of `backend` (e152a81) into the module branch | Accepted | Brings in spec v0.7.1 and the migration test fix; no expected db failures remain |
| 8 | 01d9490 | tenant: catalogue registration (B4.0) | Accepted, fix requested | Merged with job C, one of its tests fails: it writes audit and outbox rows for a company that doesn't exist (the test, not the module). Fix requested before B4b |
| 9 | ea0d22f | tenant: authority checks and ProvisionTenant (B4a) | Accepted, change requested | PM read the code and tests. Run merged with job C and the committed G1 tests: check, unit 1035, db 477 passed + 1 skipped + the 1 failure above, gate 716 passed; the one gate failure (G1-24) waits for the script. A demo flag of the wrong type must be refused, because the flag can't be changed later |
| 10 | bb34779 | tenant: real currencies only (after 1cd7509, a merge of `backend`) | Accepted | 155 codes, as spec v0.7.2; a stored retired code is still readable |
| 11 | 2cf1c53 | tenant: refuse a demo flag of the wrong type; test companies exist | Accepted | The two changes asked for after ea0d22f |
| 12 | 07043ed | tenant: lifecycle use cases (B4b) | Accepted | With 5bf4157 and a4d861e (tests only). An upper-case or padded confirmation stays refused |
| 13 | 1883087 | tenant: plan and configuration use cases (B4c) | Accepted | PM read the services and the G1-33 tests. a4d861e run merged with job C and phase-1-gate: check, unit 1044, db 562 + 1 skipped, gate 745 passed and 1 failed (G1-24, needs the script). An empty update is refused as `configuration`, `required` |
| 14 | dadd985 | tenant: context queries and status lookup (B4d) | Accepted | PM read the queries against §4.5 and UC-08 to UC-12 |
| 15 | 81176c4 | tenant: status port and public surface (B5) | Accepted | With c575af7 (merge of `backend`) and 8f88f85 (tests). One platform test fails as expected, because the worker now has its port: fixed by phase-1-entry-points. 8f88f85 run by the PM with job C, phase-1-gate and 13 held files: gate 925 passed, 5 failed (4 need the B6 route, 1 is G1-24) |
| 16 | 2548403, 0ac2d31 | tenant: configuration API (B6), and its tests | Accepted | PM read the router and schema against §6; the API layer asks the value objects through the application layer, so no rule is written twice. 8a018ef merges phase-1-entry-points. Run by the PM with job C, phase-1-gate and the 27 held files that need no script: gate 999 passed, 1 failed (G1-24, needs the script) |
| 17 | 056a3de, 103086b | tenant: provisioning script (B7), and its tests | Accepted, one fix asked for | PM read the script against §5.4. Run by the PM with `backend`, job C, phase-1-gate and all 42 held files: check, unit 1106, db 732, gate 1124 passed and 2 failed (G1-58: the INFO start line names the command, which G1-70 forbids; the test is right). G1-24 passes for the first time. An independent review of the whole module follows, then B8 |
| 18 | 717c935 | tenant: the script's start line names no command | Accepted | Run by the PM with `backend`, job C, phase-1-gate and the 42 held files: gate 1126 passed, none failed. Independent review of the whole module (Sonnet): isolation, authority, audit and leaks sound; one major: overlapping configuration updates can hold off a suspension past its 5 s limit. PM decision: UC-06 locks the configuration row first, then the company. This and the small fixes go to B8; spec wording to the architect (v0.7.4) |
| 19 | 04a681b, 4c94155 | tenant: configuration updates queue on their own row first; review fixes | Accepted | PM read the lock change and its tests; run in 86a7666 (phase-1-gate row 16). c74038d merges `backend` |
| — | c74038d | Final verification (B8), no code change | Accepted — job complete | The engineer ran check, build, unit, db and gate, and every command by hand against its own development database: provision, show, suspend, reactivate, change-plan, terminate. Operators should use `npm run -s tenant -- …`: without `-s`, npm prints the whole command line, company name and reason included. For the handoff and the next spec amendment |

### phase-1-migrate-test — backend-platform-engineer — Merged

Phase: 1 Tenant — migrate.db.test.ts no longer assumes that only Phase 0 migrations exist
Branch: agent/backend-platform-engineer/phase-1-migrate-test   (from backend @ 7be5afc)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 901cfe6 | platform: migration test allows module migrations | Accepted (round 1) | PM ran it with the real tenant migrations: green. Round 2: compare the whole journal, and name the test that catches an unexpected trigger in each schema |
| 2 | 4023351 | platform: migration test compares the whole journal | Accepted (round 2) | Also checks that journal times only rise, because Drizzle silently skips a migration dated before the last one applied. PM ran it with the tenant migrations: db 337 + 1 skipped. Round 3: cover drizzle's own table again and explain stray objects in public |
| 3 | 7965baf | platform: migration test covers drizzle's triggers and explains strays | Accepted | Merged as 1972d42 after three rounds. PM verified the merged tree: check, unit 873, db 270 + 1 skipped, gate 436 |

For job C and every later migration: a migration generated on a branch must have a later journal time than the ones merged before it, or an existing database skips it.
Later platform job (changes Phase 0 §3.5): the role self-check should refuse a runtime role that owns any non-system schema; today it looks at audit and intelligence only.

### phase-1-company-fk — backend-platform-engineer — Merged

Phase: 1 Tenant — job C (PA-04 foreign keys); merged only after jobs B and D1
Branch: agent/backend-platform-engineer/phase-1-company-fk   (from 7dcc512, with backend merged in)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 92a7002 | platform: test companies for the platform db tests | Accepted | §11.4 names one commit for job C; the PM asked for two, so that the test set-up is checked green without the keys |
| 2 | 5691b08 | platform: company_id foreign keys on the platform tables (PA-04) | Accepted | Round 1: PM ran it merged with D1 (36ff683) and the G1 tests: check, unit 995, db 409 + 1 skipped, gate 673 passed, G1-11, G1-12 and G1-76 included; the one failure (G1-24) waits for the script. On its own branch the Phase 0 gate fails as planned until D1 |
| — | 5691b08 | Round 2 (security and doctrine), no code change | Accepted | Reported by the engineer from one-off scripts: inserts never wait behind a lifecycle command; neither runtime role can drop, disable or defer the keys; an API client sees no row value. `ledger_dev` holds 0 rows in the three tables. **Before migrating any Replit database, count the rows in the three tables:** the migration fails cleanly and rolls back if a row names a missing company, and on a database without the tenant tables any existing row blocks it. Round 3 follows once jobs B and D1 are merged |
| — | 5691b08 | Round 3 (efficiency and quality), no code change | Accepted — job complete | By the PM after merging jobs B and D1: `0007` has the latest journal time, merges without conflict, and passes in 86a7666 |

### phase-1-fixtures — backend-test-engineer — Merged

Phase: 1 Tenant — job D1 (seedCompany)
Branch: agent/backend-test-engineer/phase-1-fixtures   (from 7dcc512, with backend merged in)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 36ff683 | tests: seedCompany helper registered as a fixture step | Accepted | Round 1: PM ran it merged with job C (5691b08) and the G1 tests: check, unit 995, db 409 + 1 skipped, gate 673 passed; the one failure (G1-24) waits for the script |
| — | 36ff683 | Round 2 (security and doctrine), no code change | Accepted | Each check of `seedCompany` was broken in turn and a test failed; no gate file depends on an unseeded company; adds about 1 s to the gate |
| 2 | 531ad16 | tests: say when gateIds must be called (with 649c075, unused exports removed) | Accepted | Round 3 (efficiency and quality). Complete; merges right after job B, whose tables it needs |

### phase-1-amend-1 — backend-architect — Merged

Phase: 1 Tenant — spec v0.7.1: clarifications found by jobs B and D2, as ruled by the PM
Branch: agent/backend-architect/phase-1-amend-1   (from backend)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | babbc41 | docs(backend): Phase 1 spec v0.7.1 — clarifications from jobs B and D2 | Changes requested | Round 1: PM read the whole diff; the rulings are correct and no approved rule changed. Accepted: `checkProvisionInput`, the fixed codes and exit codes, the order of the `started` line. Requested: name the option in usage and validation lines, let test files import `admin.ts` (G1-24), correct the Status line and the change-log row |
| 2 | c761fed | docs(backend): Phase 1 spec v0.7.1 — round 1 changes | Accepted | Round 2: all four changes made. The architect re-read §5.4 as the engineer building the script. PM rulings for round 3: the wrapper removes the database URL from the environment before `run` starts; return values of `change-plan` and `show`; a bad stored value is an internal error, never `InvalidValueError` |
| 3 | a620521 | docs(backend): Phase 1 spec v0.7.1 — round 2 changes | Accepted | Round 3: PM read the diff; all seven rulings are in and the cross-references agree. Merged as 312267f |

### phase-1-amend-2 — backend-architect — Merged

Phase: 1 Tenant — spec v0.7.2: real currencies only
Branch: agent/backend-architect/phase-1-amend-2   (from backend)
Decision (December 25, 2026): the owner left the currency question to the PM. The list becomes real currencies only: XAF, XOF, XPF, XCD and XCG are added; BOV, CHE, CHW, CLF, COU, MXV, USN, UYI and UYW are removed (155 codes). Reason: a company's currency can't be changed after provisioning (INV-10), so a wrong choice would be permanent. No migration changes

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | aa92de9 | docs(backend): Phase 1 spec v0.7.2 — real currencies only | Accepted | Round 1: PM read the diff and compared the 155 codes with ISO 4217 List One (published 2026-09-17): all are on it, and every code left out is one the rule excludes. Round 2 asked for a wording fix and for what happens when ISO retires a code |
| 2 | 7e6dff7 | docs(backend): Phase 1 spec v0.7.2 — round 1 changes | Accepted | Round 2: a retired code stays stored and readable; no other backend document states a currency rule. Round 3: PM checked the final text against the repository code, which already returns the stored code as it is. Merged as a3e7241 |

### phase-1-amend-3 — backend-architect — Merged

Phase: 1 Tenant — spec v0.7.3: PM rulings that clarify the text; no new decision for the owner
Branch: agent/backend-architect/phase-1-amend-3   (from backend @ 1c234d5)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | ff5c675 | docs(backend): Phase 1 spec v0.7.3 — text rule, log and bundle rows | Accepted | Round 1: PM read the diff; the gap found was what an empty PATCH body returns |
| 2 | 67eebd0 | docs(backend): Phase 1 spec v0.7.3 — an empty PATCH body | Accepted | Round 2 (security and doctrine): nothing loosened beyond the two rulings on G1-71 and G1-72 |
| 3 | bd00990 | docs(backend): Phase 1 spec v0.7.3 — message for an empty change | Accepted | Round 3 (consistency): a second fixed message for the path `body`; NUL and unpaired surrogates added to G1-47. Merged as 9990512 |

### phase-1-entry-points — backend-platform-engineer — Merged

Phase: 1 Tenant — the entry-point tests run the real worker, now that the tenant module binds the status port
Branch: agent/backend-platform-engineer/phase-1-entry-points   (from phase-1-tenant @ 8f88f85; merged into it before B8)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 89f203a | platform: entry-point tests run the real worker | Accepted | Round 1. The real API and worker start in full mode with the tenant module; the worker stops cleanly. Run by the PM with job C and phase-1-gate: check, unit 1045, db 599, gate 827 passed and 1 failed (G1-24). Rounds 2 and 3 asked for: no secret in a failure message; waits instead of a fixed pause. The API has no clean stop yet: stays in Phase 9 |
| 2 | a92224b | platform: entry-point tests never print a secret | Accepted | Rounds 2 and 3. Every secret in a child's environment is taken out of what a failure prints; a wait for an open connection replaces the fixed pause. Complete: the module engineer merges it into phase-1-tenant before B8 |

### phase-0-role-check — backend-platform-engineer — Merged

Phase: 0 Infrastructure — the runtime role self-check refuses a role that owns any application schema, relation or function, not only `audit` and `intelligence` (§3.5)
Branch: agent/backend-platform-engineer/phase-0-role-check   (from backend)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 3fd9f60 | platform: refuse a runtime role that owns any application object | Accepted | Round 1. The old check let a role own `public`, any module schema, `intelligence.event_log` or the function behind the immutability triggers. Run by the PM with phase-1-tenant (8a018ef), job C and phase-1-gate: check, unit 1099, db 673, gate 827 passed and 1 failed (G1-24). Rounds 2 and 3 asked for: types and domains, the database itself, a simpler way to carry the kind to the log. The §3.5 wording goes to the architect. **Before deploying to Replit:** run the ownership query from the agent's report there; a runtime role that owns anything would stop the process |
| 2 | 57c77db | platform: the role check covers types and the database itself | Accepted — job complete | Rounds 2 and 3. Types and domains now count; owning the database was already refused by the membership rule, and is now tested; the kind travels on `RuntimeRoleError`. Merged as 1e59503. Run by the PM on `backend` after the merge: check clean, unit 877, db 292 (1 skipped on Windows), gate 436. Also with phase-1-tenant, job C and phase-1-gate: unit 1100, db 681, gate 827 passed and 1 failed (G1-24). The §3.5 wording is in the Phase 0 spec v0.7.3 (architect, 8fc47a9, branch agent/backend-architect/phase-0-amend-role-check, read by the PM and merged as 7c6f7ae) |

### phase-2-amendments — backend-architect — Reviews complete, waiting for the owner

Phase: 2 Identity — the Phase 0 and Phase 1 amendments that Phase 2 §1.5 needs. **Drafts: unmerged until the owner approves Phase 2.**
Branch: agent/backend-architect/phase-2-amendments   (from backend @ 2e6a508)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | c885c03 | docs(backend): Phase 0 spec - amendment for Phase 2 (draft) | Changes requested (round 1) | New §4.11. Checked against the merged registry code |
| 2 | b0f3b3c | docs(backend): Phase 1 spec - amendment for Phase 2 (draft) | Changes requested (round 1) | New §9.17 for the gate changes |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (PM) | The agent reported seven gaps between the merged code and Phase 2 §11. PM decisions: the module tests that replace four gate cases land in T1, **before** H3 removes the gate copies; the `planPorts` exception names one token only; `PublicRoute` declares an `origin` rule that the platform enforces, and an `/auth` route without one is refused at start-up; the system context is `platform.userAuthority`; a `lockAndConfirm` refusal poisons the unit; the reason why no lock cycle arises is corrected (foreign keys take `FOR KEY SHARE`). The build-order corrections go into a Phase 2 v0.6.1 draft; no owner question changes | 6593956 and a260821 (v0.6.1 draft). The agent also found that T2's key would break three gate calls before H3 removes them | Accepted |
| 2 | Security and doctrine (independent Sonnet reviewer, on a260821) | No blocker, 4 should fix, 6 minor: I9 breaks a test that pins the module registry; `deps.auth` contexts have no end and no request id; the unit with no company lacks four of `run()`'s protections; the refusal is not tested where it is built. All ten accepted. PM adds `getDisplayNames` for Phase 3 | 88a545f; the agent put PS-10's refusals in a fixed order, so that a missing user stays `401` | Accepted |
| 3 | Efficiency, wording and the effects of round 2 (independent Sonnet reviewer, on 88a545f), and G1-03 (found by the Phase 3 architect) | 1 major (P5 breaks the platform's own tests, repaired only at P6), 16 minor; G1-03 pins the whole migration list. Cost: one more unit, four round trips, on every signed-in request; accepted | 9847e56. A search for every other pinned list found eight more test files; each now has a commit | Accepted. PM decisions: standard input through a helper in `platform/config/`; at P5 the active-company case of `entry-points.db.test.ts` is **not dropped**: it asserts that the request is refused (`500`, then `401` from I9) until P6 restores the `200`. Written in b967140, with `listActiveUsers(uow, { roles, afterUserId, limit })` for Phase 3's lists of workers and managers (gate row G2-150); the PM read it and accepts it. Then 15451a8: `getUserContexts` for Phase 4a (G2-151), read and accepted |

### phase-5-spec — backend-architect — Merged as a draft

Phase: 5 Financial Normalization Module — specification, written while Phases 2 to 4a wait for the owner
Branch: agent/backend-architect/phase-5-spec   (from backend, after the Phase 4a merge)
Briefed December 25, 2026: sections 1 to 4 first, then review.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 90f026f, e191a72, e08c6d4, 7ed4e23, 98fd207, 66b44f9 | Phase 5 spec sections 1 to 4 and the open questions | Accepted, continue | PM read all of it against CORRECTION, TIMESHEET, EXPENSE and JOB. PM decisions: OQ5-11 to 18 as recommended. For the owner: OQ5-01 to 10. Changed: no margin is shown for a job with no invoiced line; the client names the correction count it saw; "not yet exported" instead of "unpaid"; a list of corrections made after an export |
| 2 | 0e4c476 … 8b9fd1e | v0.3: sections 5 to 12 | Accepted for review | PM read sections 5 to 12. OQ5-19 and OQ5-20 decided as recommended |
| 3 | 5984f0e … b6923a6 | v0.4: round 1 corrections | Accepted | PM read the diff |
| 4 | … 58ba2ff | v0.5: round 2 corrections | Accepted | PM read the diff. PM decision: the password check at an export is a function Identity exports, built in part 5.5; no new platform port, and the Phase 2 specification does not change |
| 5 | a2dc0c1 … 8a3d5d0 | v0.6: round 3 corrections | Accepted | PM read the diff |
| 6 | e2b67f0 | v0.6.1: the password check as a port that Identity owns | Accepted | The architect showed that plain functions would need hidden module state; the PM changed the decision. Still no platform file and no change to Phase 2 |

Review rounds
| Round | Focus | Reviewer | Findings | Outcome |
|---|---|---|---|---|
| 1 | Correctness | Independent Sonnet agent | 1 blocker, 4 major, 17 minor: a per-use equipment record could not be cancelled; a client recharge returned to the full amount; an export could take an entry voided while it waited; more than 200 jobs in a file failed; no test took a real correction to a stock level | All accepted, corrected in v0.4 |
| 2 | Security and doctrine | Independent Sonnet agent | 5 major, 8 minor: one approval could make two pay entries; status could disagree with the corrections; own money refused only in code; no password at an export; two protections with no test | All accepted, corrected in v0.5. New owner question OQ5-21 |
| 3 | Efficiency and wording | Independent Sonnet agent | 8 major, 22 minor, wording: formats and cursors not stated, an index that could not exist, two confusing names, rows of the owner's table not true to the text | Accepted but one (platform file ownership), corrected in v0.6 |

**Merged 7759216 on December 25, 2026 as a draft. No SQL, test or build was run: documents only.** Open for the owner: OQ5-01 to 10 and OQ5-21 (§12, last table, in plain words). No Phase 5 code before Phases 2 to 4a are built and this document is approved. In the same step the PM changed one phrase in Phase 4 §4.5 (`asset_elsewhere`: "assigned elsewhere now").

### phase-4a-spec — backend-architect — Merged as a draft

Phase: 4a Inventory & Asset Module — specification, written while Phases 2 to 4 wait for the owner
Branch: agent/backend-architect/phase-4a-spec   (from backend, after the Phase 4 merge)
Briefed December 25, 2026: sections 1 to 4 first, then review.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 30abf19, dd3f5b2, 5c3e56c, f4bedd7 | Phase 4a spec sections 1 to 4 and the open questions | Accepted, continue | PM read all of it. PM decisions: OQ4a-05 to 19 as recommended. For the owner: OQ4a-01 to 04. Added: who set a price, and a list of recent price changes for the CEO; what a quantity overflow does. New functions asked of Phases 2 and 3, four changes asked of Phase 4 (OQ4a-17, 18) |
| 2 | 9f23ab7, 8a16957, 148a0e0, a011047 | Phase 4a spec v0.2: sections 5 to 12 | Job finished, review rounds start | PM read all of it. PM decisions: OQ4a-20 (`applied` in the approval's answer), 21 (two price lists), 22 (Phase 3 drops `listJobIdsBySite`), 23 and 24 as recommended |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer, on a011047) | No blocker, 9 major, 12 minor: usage lost when a company is suspended, a deadlock between opposite transfers, races that answer `500`, gate rows that could not pass. PM decisions: the usage subscribers declare `any` (Phase 1's rule amended in 6a29cba, Phase 2's copy in 4920ca2); a transfer locks the item; a discontinued item may be replenished | 962aa3b, 11c903d (v0.3) | Accepted |
| 2 | Security and doctrine (independent Sonnet reviewer, on 11c903d) | No blocker, 8 should fix, 5 minor. No path found across companies or to a level change without a movement. Found: movements audited without the level before and after; a made-up outbox event; another PM's equipment taken through maintenance; a loss hidden on paper; cursors showing a shared counter (Phases 3 and 4 checked: none there). PM decisions: Phase 5 adds foreign keys to its records; the CEO lists movements made by people | da7b987, 47314d9 (v0.4) | Accepted |
| 3 | Efficiency, wording and the effects of round 2 (independent Sonnet reviewer, on 47314d9) | 5 major, about 18 minor: the opening-count advice gave wrong stock, the owner's table misstated two alternatives, missing shapes, closed places listed as short. PM decisions: drop `seq`, the list cap and `completion_restricted` | 382eefa, 11dad66 (v0.5) | Accepted — job complete, merged as a draft in 9c34f1d. **Waiting for the owner's four answers (OQ4a-01 to 04); no Phase 4a code before Phases 2 to 4 are built** |

After the reviews: 4b7e3a2 (v0.6), merged in 38d8fa4: the movement kind `correction` and its subscriber (§4.16), built in Phase 5 part 5.4, not in 4a. Read by the PM; it is reviewed again with Phase 5's three rounds.
From Phase 5's rounds 1 and 2: cc23778 (v0.6.1) and 514d6c4 (v0.6.2), read by the PM and merged (8fdc9ac, 46cd608).

### phase-4-spec — backend-architect — Merged as a draft

Phase: 4 Review Centre Module — specification, written while Phases 2 and 3 wait for the owner
Branch: agent/backend-architect/phase-4-spec   (from backend, after the Phase 3 merge)
Briefed December 25, 2026: sections 1 to 4 first, then review. The input includes the obligations that Phase 3 leaves to Phase 4 (Phase 3 §1.5).

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 6b95d3d, 6a0ea9b, 54daed8, d09d101 | Phase 4 spec sections 1 to 4 and the open questions | Accepted, continue | PM read all of it. PM decisions: OQ4-02 to 05, 08 to 10, 12 to 16 and 18 to 26 as recommended. For the owner: OQ4-01, 06, 07, 11, 17. Changed: a cost or an issue is accepted from anyone who was ever assigned to the job, and flagged, because a phone with a wrong clock would otherwise lose it |
| 2 | 1b309c5, e3363db, 6d3b832, 11d7459 | Phase 4 spec v0.2: sections 5 to 12 | Job finished, review rounds start | PM decisions: OQ4-27 (`getLastRemoval`), 28 (no audit entry for a file that arrives later; the approval lists the files present) and 29 (`deps.fileStorage`) as recommended |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer, on 11d7459) | No blocker, 4 major, 15 minor. All four majors are ways to lose a worker's hours or costs without a word. Approval order, PostgreSQL behaviour, locks, money and port wiring found sound. PM decisions: cancelling warns like closing; approve carries `seenFileIds`, so nobody approves a file they were not shown | ca44e4c, 23d2740 (v0.3) | Accepted. OQ4-30: `close` also carries the acknowledged losses into `job_closed` |
| 2 | Security and doctrine (independent Sonnet reviewer, on 23d2740) | No blocker, 8 should fix, 7 minor. No path found to a financial record without an authorised person, to money for a worker, or across companies. Found: a CEO-only cost sent afresh under the limit went unseen; an empty answer from the effects port was accepted; decided content could grow by insert; rejecting was not covered by the rule on approving. PM decisions: rule 5 covers opening, approving and rejecting; one `reviewToken` proves what the reviewer was shown; only a CEO cancels a job with losses | 149472d, 154ce1a (v0.4) | Accepted. An item must be opened before it is approved |
| 3 | Efficiency, wording and the effects of round 2 (independent Sonnet reviewer, on 154ce1a) | 5 major, about 20 minor: three gate rows against the rules, a review token that two engineers could build differently, analytics over the whole history, flags read per row, photos lost without a warning. PM decision: approving one of several same-day costs does not make the others stale | d0c22fe, 23208f4 (v0.5) | Accepted — job complete, merged as a draft in 247676f. **Waiting for the owner's six answers (OQ4-01, 06, 07, 09, 11, 17) and OQ3-35; no Phase 4 code before Phases 2 and 3 are built** |

After the reviews: b23fda0 (v0.6, for Phase 4a), merged in 0a9af08. A report line is refused only for an unknown id (follows the owner's OQ4a-02); five flags for the reviewer, in the review token; names, status and a suggested location in the detail; `stockLocations` on approval; `ApprovalRefused` separates a refusal by the effects port from a fault. Read and accepted by the PM. Then a2e9ba6 (v0.7), merged in 779c88c: the answer to a report approval carries `applied`, the locations and prices really used, checked line by line and stored nowhere in this module.

### phase-3-spec — backend-architect — Merged as a draft

Phase: 3 Operational Module — specification, written while Phase 2 waits for the owner (the owner asked on December 25, 2026 to move straight on)
Branch: agent/backend-architect/phase-3-spec   (from backend @ 2e6a508)
Briefed December 25, 2026: sections 1 to 4 first, then review. What a project manager may see or do goes to the owner as a question (roles redesign pending). Everything that depends on an unapproved Phase 2 answer is marked.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | ba59264, 2c4958c, cc24d23, cbb25af | Phase 3 spec sections 1 to 4, and two fixes | Accepted, continue | PM read all of it. PM decisions: the PM questions OQ3-07 to OQ3-31 and OQ3-33 as recommended (OQ3-29 is answered in Phase 2); OQ3-32 (which rate prices a late shift) goes to the owner. D-06's technical wording recorded in BACKEND_OPEN_DECISIONS. Added: a PM may approve hours or a price they set themselves (an obligation of Phase 4); how a repeated create is recognised |
| 2 | 09e703d … cf9dc56 | Phase 3 spec v0.2: sections 5 to 12 | Job finished, review rounds start | PM decisions: the repeat rule (§4.11), `createOperationalModule` with `exposeClosurePort`, the `/workers/me` routes, the 62-day limit, `ShiftEnded` without `ShiftStarted` for a completed record, and C3-13 (the reason for cancelling an active job stays in the audit entry, as JOB_DOMAIN requires) as proposed. Eight questions for the owner |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer, on cf9dc56) | 1 blocker (two different answers for a worker's late shift), 8 major, 9 minor. Locks, closure and events found sound. PM decisions: one rule for the assignment a shift belongs to, without a time allowance; clashes are worker-and-job pairs; the creating PM may name another PM | 384a6fa, b951a24 (v0.3) | Accepted, with the agent's six readings |
| 2 | Security and doctrine (independent Sonnet reviewer, on b951a24) | 1 blocker (a PM could take over any client by adding a site to it), 6 should fix, 7 minor. Tenant isolation, the path to `closed` and worker invisibility of money found sound. PM decisions: a PM adds sites only for clients in their change scope; a PM sees no base rates; nobody acts on their own pay, a CEO included; exact insert columns | 92ce7ed, 206bf73, a967c49 (v0.4) | Accepted. Follow-up: UC3-14 joins the own-pay refusal |
| 3 | Efficiency, wording and the effects of round 2 (independent Sonnet reviewer, on a967c49) | 9 major, 14 minor: lists by role that Identity did not export, missing indexes, no sort keys, refusal codes, an owner's table without the alternatives | 35d76f8, 0a9d0ae (v0.5) | Accepted — job complete, merged as a draft in 8fee9a3. **Waiting for the owner's eight answers and approval; no Phase 3 code before Phase 2 is built and both are approved** |

After the reviews: 0c31cea and d16a7af (v0.6), merged in 115be0f. Phase 4 needs `listManagedJobIds`, `wasEverAssigned`, `getJobContexts`, a composite key on `shifts`, and a pending check when a `draft` or `scheduled` job is cancelled (JOB_DOMAIN requires it). `wasAssigned` is removed. Read and accepted by the PM. Then ed292fa (`getLastRemoval`) and 425fb12 (cancelling a job warns about rejected or withdrawn work that it would lose: `lossesForJob`, `409 UNRESOLVED_LOSSES`), merged in 022bf97. Then 3a6edcb (closing records the acknowledged losses), 04ae8b8 and 6660b10 (only a CEO cancels a job with losses, a new owner question OQ3-35; `overrideRemovedBy` also names whoever dropped an override by re-assigning the worker), merged in 3c8046c. Then 3c601b0 (an open shift is answered with its end and rate empty; `shiftEnded` is called after the shift row is written). Then 06e02c8 (v0.7: `lockSiteForUse`, `getSiteContexts`, `listOpenShifts`, `listJobIdsBySite` for Phase 4a), merged in d10264b.

### phase-2-spec — backend-architect — Merged

Phase: 2 Identity Module — specification, written while Phase 1 is finished (the owner asked on December 25, 2026 to keep moving)
Branch: agent/backend-architect/phase-2-spec   (from backend)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 35aa11f | docs(backend): Phase 2 spec sections 1-4 (scope, sources, data model, domain model) | Accepted, continue (with nine notes for commit 2) | PM read all of it. PM decisions: every OQ2 question marked PM as recommended, including OQ2-06 (the provisioning script creates the first CEO in the provisioning transaction, instead of a `TenantProvisioned` subscriber). For the owner with the finished specification: OQ2-01 (one address signs in to one company), OQ2-02 (no reactivation; a leaver's address is freed) and the e-mail provider. Notes: personal data on the command line; erasure; where the link's token sits; a bounded queue for password work; lock order at refresh |
| 2 | 987bf2d | docs(backend): Phase 2 spec v0.2 - use cases, API, events, audit; PM review points 1-9 | Accepted, continue (with five notes for commit 3) | PM decisions: OQ2-28 to OQ2-35 as recommended. For the owner: the retention and erasure policy (OQ2-27). Notes: a deadlock between two CEOs revoking each other's sessions; 429 instead of a silent 202 for a repeated invitation; the e-mail sent inside an open transaction; overlapping attempts; upgrading Phase 1 companies. `bcryptjs` is still to be measured (PA2-07) |
| 3 | 8060133, bed2cfd | docs(backend): Phase 2 spec v0.3 - gate tests, prototype differences, commit plan | Accepted — job complete, review rounds start | The five notes are answered; PM decisions: OQ2-36 to OQ2-38 as recommended. `idle_in_transaction_session_timeout` is 0 on the local mirror (checked by the PM); Replit still to check |

PM to do before Phase 2 is built: the owner's approval, `bcryptjs` included (it is a download); the Phase 0 and Phase 1 specification amendments (§1.5); on Replit, the hidden-typing check (§5.8), the timeout above and the new variable `APP_ORIGIN`.

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer) | 5 blockers, 6 major, a group of minors: port wiring between steps 2 and 9, a tenant test without `sid`, gate G1-24, `drizzle.config.ts`, e-mail as a port; most in the commit plan. Data model, grants and lock order found sound. PM decisions: an optional state for `userAuthority` until P6; e-mail as a `ModuleDeps` member; `lockAndConfirm` throws `ForbiddenError` | All answered in dd728a4 and b551d6f (v0.4); one disagreement, on the grant for `company_guards`, accepted | Accepted. PM decisions: OQ2-39 as recommended; G2-68 is a module test, because a gate file cannot import a module's internals |
| 2 | Security and doctrine (independent Sonnet reviewer) | No blocker, 5 major, 7 minor: sign-out with a rotated cookie, no operator recorded for script actions, an address in a transport error, no way to recover a CEO, addresses held by a terminated company. No cross-company read or write found. PM decisions: 14 points sent; three new owner questions (CEO recovery, address release, password re-entry for CEO changes) | All 14 points answered in 152ceab (v0.5) | Accepted. One follow-up from the PM: a stranger's reset requests must not use up a CEO's invitations, so the link counter is split (070dd97, v0.5.1, accepted) |
| 3 | Efficiency and wording, and the effects of round 2 (independent Sonnet reviewer, on 152ceab) | No blocker, 4 major (the owner table can be misread and is incomplete in places; the throttle can be read two ways), 19 minor. PM decision added: every lock on a user row is `FOR NO KEY UPDATE`, so a user's own requests can't hold off their deactivation | All 23 answered in ddd2363 (v0.6) | Accepted — job complete, merged as f0e402c. The PM checked in PostgreSQL that locks follow the sort order. **Waiting for the owner's approval; no Phase 2 code before it** |

### phase-1-gate — backend-test-engineer — Merged

Phase: 1 Tenant — job D2 (G1 gate tests, written from the specification in parallel with job B)
Branch: agent/backend-test-engineer/phase-1-gate   (from backend @ 877fc8d)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 5f2852f | tests: Phase 1 gate harness additions | Accepted | Probe list route, subscribers, faulty port, race helpers, spawned CLI, table FB, G1-24 rules; the harness app now gets API_LOCK_TIMEOUT_MS. PM re-ran everything: check, unit 873, db 270 + 1 skipped, gate 486 (436 Phase 0 unchanged) |
| 2 | fd99604 | tests: close two gaps in the G1-24 rules and sweep tokens from logs | Accepted; follow-up asked | Follow-up: check logs after every test, not only when a harness closes; the script SQL rule misses lower case (PM finding) |
| 3 | d661bae | tests: per-test log sweep and lower-case SQL rule | Accepted | Answers the follow-up; no change to vitest.config.ts |
| 4 | c944bc2 | tests: G1 schema, grants and rules gate (G1-01 … G1-12, G1-76) | Accepted | Written from the spec only. Red on its own branch until B2c and job C are merged, as expected |
| 5 | 7c07e74 | tests: exact tenant privilege matrix and CHECK behaviour | Accepted | PM ran the branch merged with B2a and B2b: 60 of the 102 waiting tests pass unchanged; the other 42 need the seeded plan, the triggers or the PA-04 keys |
| 6 | 00bc25a | tests: G1-05 UPDATE cases | Accepted | Rows 6 to 8 run by the PM merged with B2c and `backend`: gate 662 passed; 7 failures need job C, 1 (G1-24) needs the script |
| 7 | e2e8a39 | tests: G1-24 boundaries; exact revoke and statement spy | Accepted | — |
| 8 | 42bdbd2 | tests: the rollback check proved on a real unit | Accepted | G1-13 … G1-23 and G1-25 … G1-27 are written but held back until B4a, because their imports don't exist yet |
| 9 | 9e50ba0 | tests: freshCompany is a thin wrapper over seedCompany | Accepted | — |
| 10 | dd4830e | tests: status cache bounds, configuration values, lock timeout and subscriber status policy | Accepted | G1-32(a), G1-36(c)(d), G1-77(c)–(g), G1-78(b)(c). PM ran it merged with B3 and job C: gate 716 passed; the one failure (G1-24) waits for the script. The rest of G1-13 … G1-39, G1-74, G1-77(a)(b) and G1-78(a) is written but held back until the module's public files exist, and has never run. G1-77 must run again with `tenantModule` after B5 |
| 11 | 93f03e1, 98d4dc5 | tests: columns accept what the text rule accepts; currency and demo flag are frozen (with d4f35ef and a merge of `backend`) | Accepted | The database side of G1-47, G1-51 and G1-53. The rest of G1-40 … G1-54 is held. Run by the PM against bb34779 with job C: gate 741 passed with two held files added; every provision case of G1-23 passes, 46 cases wait for later admin functions, 1 (G1-24) for the script. PM rulings: a lone surrogate and NUL are refused; the last e-mail label has at least two code points |
| 12 | f37302e, 2e347a5, 495332b, 730a79c | tests: PM rulings in the text oracle; child processes run in an empty folder; the platform's parts of G1-55, G1-60 and G1-73 | Accepted | The rest of G1-55 … G1-63, G1-73 and G1-75 is held (41 held files in all). Run by the PM with job C, the module at 1883087 and nine held files: gate 832 passed, 11 failed (10 need `show`, 1 is G1-24, which needs the script) |
| 13 | 0b1034c, a88c5d1, a9e178c, 0b377da | tests: the suite-wide log sweep, pagination, the bundle scan | Accepted | Round 1 complete: every G1 row has a test or a command (42 held files). Run by the PM with job C and the module at a4d861e: check, build and bundle scan clean, gate 819 passed and 1 failed (G1-24, needs the script). Round 2 asked for: compare every sentence of §9 with the test bodies. Wording of G1-70, G1-71 and G1-72 goes to phase-1-amend-3 |
| 14 | cf5a5b9 | tests: tighten Phase 1 gate tests against what section 9 says (after 2a0df1b, a merge of `backend`) | Accepted | Round 2: every sentence of §9 compared with the test bodies; about 30 rows tightened, 21 held files changed. Run by the PM with job C, the module at 8f88f85 and the 27 held files that need no script: gate 952 passed, 48 failed (47 need the B6 routes, 1 is G1-24). Round 3 (efficiency and quality) follows once the routes and the script exist, so that every held file can run |
| 15 | 68c00aa to 3c7d11a | tests: the 42 held files in six groups; UC-01 and UC-06 cases; shared helpers; clean-up | Accepted | Round 3 (efficiency and quality). Two tests that passed by luck and one loose check corrected; five breaks of the script each fail a named test; gate time 218 s to 196 s |
| 16 | 86a7666 | tests: G1-79 queued configuration updates do not delay a suspension | Accepted — job complete | Fails on the old lock order, passes on the new. The PM ran 86a7666, which holds `backend`, phase-1-tenant (c74038d) and job C: check, unit 1106, db 735, gate 1133 passed and none failed, build and bundle scan ok, nothing changed under `client/`, `tests/` or `.replit` |
| — | 1f3fc2f | **All Phase 1 jobs merged into `backend`** in the order B, D1, C, D2 | Verified | `backend` differs from the tested 86a7666 only in two documents. Playwright 979/979 in frontend-only mode on 86a7666. The handoff is written. Replit, December 25, on 624cdd8: check, build, unit 1106, db 735 (SIGTERM test included), gate 1133, bundle scan ok; nothing left behind. **The Phase 1 gate is closed** |

PM rulings: `gate_test.probe_list` accepted for paging. `buildRegistries` is allowed in any platform file, because the merged API and worker use it (G1-24's sentence needs correcting in the next Phase 1 spec amendment). The `assertPlatformAdministrator` fake-context test belongs to the module engineer's unit tests (B4a), with the brand check stubbed. For the next Phase 1 spec amendment: G1-12(b) also needs job C, because the `event_log` key comes from PA-04.

### phase-0-amend-2 — backend-architect — Merged

Phase: 0 Infrastructure — §6.3 error table and variable list aligned with Phase 1 job A; no new decision
Branch: agent/backend-architect/phase-0-amend-2   (from backend @ 877fc8d)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 9ca99fa | docs(backend): align Phase 0 error table with Phase 1 job A | Accepted; one follow-up commit asked | v0.7.2: §6.3 gains SERVICE_BUSY, TENANT_SUSPENDED and TENANT_TERMINATED; §4.6 gains both variables. PM checked wording against the code. Review question 1: PS-07's table and §4.7's class list still describe the old behaviour, and is anything else in the file now false? |
| 2 | a2dddf8 | docs(backend): PS-07 and error classes match Phase 1 job A | Accepted; final round open | Answers round 1: PS-07 rows in the handler's order with the lock-timeout and status-lookup rows; §4.7, §6.3, §4.4 and PS-10 reworded. PM checked each passage against the code. Left as they are, PM agrees: §4.10's Phase 2 obligation, the OQ-12 row. Final round: four error classes outside errors/, and proof that a 503 always means the unit rolled back |
| 3 | 54b40fe | docs(backend): complete the error class list | Accepted | Four classes outside errors/ explained in §4.7; small clarity fixes. The SERVICE_BUSY promise is confirmed from the code: a failed append or record poisons the unit, which then always rolls back, even if the module catches the error (PM checked unit-of-work.ts, unit-state.ts, client.ts, audit-writer.ts) |

Merged as ea59770 after three rounds. Docs only; no tests run.

### phase-1-policy — backend-test-engineer — Merged (in job A)

Phase: 1 Tenant — job D0b (tenantStatusPolicy on the Phase 0 probe subscribers)
Branch: agent/backend-test-engineer/phase-1-policy   (from job A's commit A5a, 528250b; merged into job A's branch when accepted)
Scope note: §1.5 names probe-modules.ts only; the PM adds the `sub` helper of g0-41-registries.test.ts (a helper, not an assertion), which also builds subscribers.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| D0b | af2f356 | tests: declare tenantStatusPolicy on the Phase 0 probe subscribers | Accepted; job A told to merge it | 'any' in the probe subscriber factory and the g0-41 `sub` helper; no Phase 0 assertion edited; the engineer checked that every G0-41 refusal still fires for its own reason. PM re-ran on ledger_pm_test (tree includes A5a): check clean, unit 868/868, db 252 + 1 skipped, gate 436/436 |

### phase-1-stub — backend-test-engineer — Merged (in job A)

Phase: 1 Tenant — job D0a (harness stub for platform.tenantStatus)
Branch: agent/backend-test-engineer/phase-1-stub   (from job A's commit A4a, 057abc5; merged into job A's branch when accepted)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| D0a | ccc6f4e | tests: stub platform.tenantStatus binding in the Phase 0 harness | Accepted; job A told to merge it | withPlatformStubs appends gate_tenant_stub (active for any company) only when no module provides the port; two harness smoke tests; no Phase 0 assertion edited. PM read the diff and re-ran on ledger_pm_test: check clean, unit 811/811, db 245 + 1 skipped, gate 436/436 |

### phase-1-platform — backend-platform-engineer — Merged

Phase: 1 Tenant — job A (platform additions PA-01 … PA-07)
Branch: agent/backend-platform-engineer/phase-1-platform   (from backend @ 1d978f7, in the platform engineer's fix worktree; .env → ledger_fix_test). Briefed December 12, 2026; Docker engine unresponsive at briefing, so A1–A2b (unit-only) first
Specification: docs/backend/phases/PHASE-1-tenant.md v0.7 (approved), §11.1 commits A1 … A6. D0a (test engineer) branches from A4a; A4b/A4c are checked after A merges D0a; D0b follows A5a.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| A1 | 96ab575 | platform: pagination helper (PA-01) | Accepted, continue | parsePageQuery/encodeCursor/decodeCursor/buildPage per §5.5, canonical cursors, never echoed; G1-64…67 at unit level (G1-68 in D2). PM re-ran: check clean, unit 732/732. Rulings: empty cursor= is absent; leading zeros in limit accepted |
| A2a | a1801b1 | platform: script configuration loader (PA-03) | Accepted, with a fix | loadScriptConfig reads only LEDGER_APP_DATABASE_URL, NODE_ENV, LOG_LEVEL (+ VITEST refusal in production); explicit pool settings. PM re-ran: check clean, unit 740/740. Fix requested: keep the PGOPTIONS refusal (defence in depth; drop the readsPgOptions flag) |
| A2a-fix | ff09153 | platform: script configuration loader refuses PGOPTIONS too (PA-03) | Accepted | Flag removed; test added |
| A2b | a3bf3c3 | platform: tenant-status cache setting (PA-05) | Accepted; hold before A3a | TENANT_STATUS_CACHE_MS strict parse 0–60000, default 5000; worker/script ignore it. PM re-ran: check clean, unit 760/760. db/gate run owed (Docker engine down); A3a needs the database |
| A3a | 3474e53 | platform: script runtime opener (PA-03) | Accepted, continue | Owed db/gate run at a3bf3c3 cleared (db 215 + 1 skipped, gate 434). openScriptRuntime with the 'script' process kind (no port wiring, no factories), eager role check at open, runner installed once, pool closed on any failure. PM read the code and re-ran on ledger_pm_test: check clean, unit 760/760, db 228 + 1 skipped, gate 434/434. Open item: G1-73(g) closes in A4a (platform accessor throws RegistryError for 'script') |
| A3b | fbe2048 | platform: script context brand and lock timeout (PA-03) | Accepted, continue | WeakSet brand (runtime.createContext, isScriptRuntimeContext); lock/statement timeout unit options (safe integer 1–60000, appended after `started`, platform callers only); 5 s script default that cannot be switched off; 55P03 → 503 SERVICE_BUSY, message "The service is busy. Please try again." approved. PM read the diff and re-ran on ledger_pm_test: check clean, unit 762/762, db 241 + 1 skipped, gate 434/434. For the next Phase 0 spec amendment: add SERVICE_BUSY to the §6.3 error table |
| A3b2 | d9c51c7 | platform: API default lock timeout (PA-07) | Accepted, continue | API_LOCK_TIMEOUT_MS strict parse (untrimmed), 1–60000, default 5000; only startApi supplies it; platform callers may override; module-facing call cannot (G1-78(c) runtime check); held row lock → 503 then 200 (G1-78(b)). PM read the diff and re-ran on ledger_pm_test: check clean, unit 782/782, db 245 + 1 skipped, gate 434/434 |
| A3c | 6539898 | platform: script TLS rule, CLI environment and root configuration (PA-03) | Accepted, continue to A4a then hold | TLS for every non-local host in any NODE_ENV; loadCliEnvironment keeps exactly the §5.4 allowlist; forgetScriptDatabaseUrl; crash handlers and createScriptLogger exported through system/; `tenant` package.json entry (no placeholder: fails until job B adds server/scripts/tenant.ts); schemaFilter gains 'tenant'. PM read the diff and re-ran on ledger_pm_test: check clean, unit 804/804, db 245 + 1 skipped, gate 434/434. For job B's wrapper, call order: createScriptLogger + installCrashHandlers (exit 4) → loadCliEnvironment (ConfigError: exit 2) → openScriptRuntime → forgetScriptDatabaseUrl |
| A4a | 057abc5 | platform: tenant-status port token and registry extension (PA-02, OQ1-08) | Accepted; one small fix before A4b | tenantStatusPort exported; platform recorded as a requirer in api and worker; Registries.platformPorts.tenantStatus() returns the wrapped implementation, undefined when unbound, throws RegistryError in script (G1-73(g) closed). PM read the diff and re-ran on ledger_pm_test: check clean, unit 811/811, db 245 + 1 skipped, gate 434/434 with no stub. PM finding: PLATFORM_REQUIRER = "platform" is also a valid module name, so a module called "platform" with an unprovided required port would not be refused — reserve the name |
| A4a-fix | 687c22f | platform: reserve the module name "platform" | Accepted; hold for D0a | RegistryError in all three process kinds, before port wiring; the unprovided-port case is tested. PM re-ran check and unit; db/gate come with A4b |
| merge D0a | d727fd4 | Merge branch 'agent/backend-test-engineer/phase-1-stub' | Accepted | PM-directed sibling merge; only the two harness files changed |
| A4b | 62797e2 | platform: tenant-status cache (PA-02) | Accepted, continue | Lifetime from lookup start, single flight above 0, nothing cached or shared at 0, 10,000 entries LRU, failures never cached; lookup is one unit with a 2 s statement timeout and fails closed. PM confirmed one rule beyond the text: a caller does not join a lookup that started a whole lifetime ago (follows from the §5.6(3) staleness bound). Not wired yet. PM read the diff and re-ran on ledger_pm_test: check clean, unit 826/826, db 248 + 1 skipped, gate 436/436. For A4c, PM asked that every lookup failure be 500, including 55P03 (otherwise mapped to 503 by A3b) |
| A4c | cbc95a4 | platform: token-middleware status check (PA-02) | Accepted, continue | Check after token verification and before any context, on both surfaces, one cache per process; §5.6(4) table exact; every lookup failure is 500 (TenantStatusLookupError tested first, incl. 55P03 and pool failure); API and worker refuse to start in full mode with the port unbound. PM read the production diff and re-ran on ledger_pm_test: check clean, unit 858/858, db 252 + 1 skipped, gate 436/436. PM asked for the bad-token no-lookup cases on /portal/v1 too (tests-only commit). **Tracked:** (1) with the production registry empty, the real API and worker refuse full mode until job B registers tenantModule; (2) at that commit the PM directs the platform engineer to remove the refusal case in process/entry-points.db.test.ts, point BOUND_WORKER back at server/worker.ts and delete testing/stub-worker-entry.ts, so the real worker file's full-mode start is covered again; (3) add TENANT_SUSPENDED, TENANT_TERMINATED and SERVICE_BUSY to the Phase 0 §6.3 table at its next amendment |
| A4c-tests | 9ffce26 | platform tests: no status lookup for a bad token on either surface (PA-02) | Accepted | Missing, malformed, forged, expired and other-surface tokens on both surfaces |
| A5a | 528250b | platform: required tenantStatusPolicy on subscribers (PA-06) | Accepted; hold for D0b | Required 'active_only' or 'any'; registry refuses a missing or unknown value naming the subscriber; no worker change. PM re-ran unit 868/868 and both type checks: the only errors are in server/tests/ (probe-modules.ts, g0-41-registries.test.ts line 46). db and gate follow D0b |
| merge D0b | af2f356 | (fast-forward) | Accepted | PM-directed sibling merge; tree identical to the one the PM verified |
| A5b | eada1bd | platform: worker honours tenantStatusPolicy (PA-06) | Accepted, continue to A6 | Status read in deliver, its own unit, before any subscriber unit; memoised per batch; skipped when no pending active_only subscriber needs it; inactive or missing company = recorded as delivered, not called, INFO rate-limited; a failed read is never a skip (connection-class: released uncounted within the bound; anything else: counted attempt, `any` still runs once). PM read the diff and all of deliver, and re-ran on ledger_pm_test: check clean, unit 871/871, db 264 + 1 skipped, gate 436/436. PM asked for a 57014 worker test in A6. PM runs Playwright on the A6 commit |
| A6 | 7a94609 | platform: final verification for Phase 1 additions | Accepted as a commit; review rounds open | 57014 worker test; every new export has a spec reference; test helpers shared; tenantStatus() no longer admits undefined; frontend-only start checked by the engineer. PM re-ran on ledger_pm_test: check clean, unit 871/871, db 265 + 1 skipped, gate 436/436. Playwright on this commit is being run by the PM |

Review round 1 — correctness (whole branch diff, PM): three findings sent.
- R1-1: createApiApp's fallback buildRegistries passes no defaultLockTimeoutMs (startApi does).
- R1-2: encodeCursor can return a cursor over 1,024 characters, which decodeCursor refuses.
- R1-3: comment on tenantStatusCacheSchema says a leading space is refused; it is trimmed, as PA-05 allows.
- For the test engineer (D1/D2): the gate harness's API buildRegistries must pass config.apiLockTimeoutMs, or G1-78 cannot be tested through it.

Round 1 closed by c825b09 (three fixes with tests). PM re-ran on ledger_pm_test: check clean, unit 873/873, db 266 + 1 skipped, gate 436/436. Playwright on 7a94609 (frontend-only, 3 workers, separate worktree without .env): 979/979, 0 flaky, 1,439 s; /health reported frontend_only.

Review round 2 — security and doctrine (PM): no defect found. The PM broke 15 protections one at a time in a separate worktree (status decision, fail-closed, cache lifetime, CLI allowlist, TLS rule, unbound port, 55P03 leak, script brand, worker skip and fence, memo, lock-timeout override, zero timeout, cursor keys); the tests caught all 15. One item sent.
- R2-1: test that a client disconnecting during the status lookup leaves nothing written (expired context), because A4c widened that window.
- For jobs B and D2: a CLI spawned from Vitest must get an environment without VITEST, or the crash handlers are not installed and the exit-4 case fails for the wrong reason.

Round 2 closed by b9068b8 (test only): the late handler's unit is refused with ContextExpiredError, nothing is written; a waiting client writes. PM re-ran on ledger_pm_test: check clean, unit 873/873, db 268 + 1 skipped, gate 436/436. Decision: do not add an early stop before the router; revisit if a handler gains a side effect outside a unit, or if the log noise shows up.

Review round 3 — efficiency and quality (PM): three items sent.
- R3-1: pin the round trips of the status check by test (miss, hit, lifetime 0).
- R3-2: redundant guard in error-handler.ts.
- R3-3: a job name left in a test comment.

Round 3 closed by d31a9e6. The status check costs four round trips on a miss (opening, port query, integrity check, COMMIT), one more for the role check on a new connection, and none on a hit, as §5.6(2) says.

Merged as f1371ee (--no-ff) after three rounds. The merged tree equals d31a9e6 outside docs. PM ran on the merged tree, ledger_pm_test: check clean, unit 873/873, db 270 + 1 skipped, gate 436/436. Bundles built from d31a9e6: both exit 1 with a ConfigError on an emptied environment, with and without VITEST=1; no test-only strings. Playwright ran on 7a94609, not on d31a9e6: later production changes (a comment, the full-mode fallback in app.ts, encodeCursor, one error-handler condition) are not on the frontend-only path.

Hand-over to other jobs
- Job B: when tenantModule is registered (B5), the platform engineer branches from that commit, removes the refusal case and stub-worker-entry.ts, and B merges it before B8. Every mutating route must do all its writes in ONE unit of work, because 503 SERVICE_BUSY promises that nothing was written.
- Jobs D1/D2: the harness's API buildRegistries passes config.apiLockTimeoutMs; a spawned CLI gets an environment without VITEST.

### phase-1-amend-1 — backend-architect — Merged (approved by owner)

Phase: 1 Tenant (spec alignment v0.7 with the owner-approved Phase 0 v0.7)
Branch: agent/backend-architect/phase-1-amend-1   (from backend @ 5bb37df)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 9c1b72a | docs(backend): Phase 1 spec v0.7 - aligned with Phase 0 v0.7 as built | Accepted — review rounds start | Seven impacts applied (timeouts via the unit's opening statement; install-once runner with a 'script' process kind; start-api/start-worker and registry/* as extension points; PA-06 own short unit on the worker pool; CLI env built independently of hardenEnvironment; harness hooks; scanner fixtures SC-13–16) plus alignment (infra-error rule and bound in G1-77, VITEST, test DB per runner, trigger-function obligation, crash handlers). Forced changes flagged for the owner: OQ1-19 (failed PA-06 status read is an infrastructure release, not a counted attempt), OQ1-20 (unhandled script crash exits 1, not 4) |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness against Phase 0 v0.7 and the code (independent Sonnet reviewer; PM verified finding 1 in outbox-worker.ts) | 2 majors (OQ1-19/G1-77(d) copied Phase 0's loose PS-18 prose — the code frees only connection-class failures not thrown by subscriber code; the 'script' ProcessKind would fail planPorts), 6 minors (install-once vs in-process run tests; unbounded unit-timeout option; startApi/startWorker take modules; ports accessor for the platform; crash-handler export and logger Service; withPlatformStubs conditional), notes (OQ1-20 not forced; cache-miss wording). PM rulings: Phase 0 erratum v0.7.1 (PS-18 stated as the code applies it; no behaviour change; owner to confirm); OQ1-19 narrowed to connection-class failures; OQ1-20 withdrawn — keep exit 4 via an injected exit; timeout option 1–60000 ms, platform callers only | 020b31c (Phase 0 v0.7.1 erratum: PS-18 as the code applies it) + 6bb01f1 (all 9 fixed; OQ1-20 withdrawn, exit 4 kept) + 6fbb2f2 (PM decision PA-07: API_LOCK_TIMEOUT_MS default 5000 on every API unit, so UC-06 keeps its approved 5 s limit; the interim OQ1-20 removed) | Passed |
| 2 | Security and doctrine (independent Sonnet reviewer) | 0 majors, 7 minors (pin fixed-arity forModule; drop raw-client timeout path; strict integer interpolation; 'script' kind calls no factories and ports.get throws, scanner reachability rule; installRunner tests-only; script deletes LEDGER_APP_DATABASE_URL after the pool opens; crash handlers installed first, exit 2 kept for caught config errors). Erratum confirmed to match the code exactly. PM: all accepted | 396f532: all 7 applied | Passed |
| 3 | Quality and usability (independent Sonnet reviewer) | 4 majors (A4a start-up refusal would turn the Phase 0 gate red before D0a — moved to A4c; A3a and A3b/A3b2 cite tests needing job B; job C dependency circular — C branches from B2c), minors (owner summary must say what the owner decides incl. confirming Phase 0 v0.7.1; stale status line; single statement of the 1–60000 rule), nits | 47bd4ea: all applied (A4a without start-up refusal, moved to A4c; probe module in A3a; G1-78(a) in D2; C from B2c; owner 'You are asked to' line; one home for the timeout rule) | Passed |

Merged into backend at 42f5c51 (December 12, 2026). Owner approval (December 12, 2026): "Approve both" — the owner approved PHASE-1-tenant.md v0.7 including OQ1-19, and confirmed the PHASE-0-infrastructure.md v0.7.1 erratum. Next: open the Phase 1 build jobs (A with D0, then B with D1 and C, then D2).

### phase-0-fix-3 — backend-platform-engineer — Merged

Phase: 0 Infrastructure Foundation (fix from the v0.7 amendment's security review)
Branch: agent/backend-platform-engineer/phase-0-fix-3   (from backend @ 7d008f5, in the fix worktree)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | e15419a | platform: refuse VITEST in a production process | Accepted | Loaders refuse non-empty VITEST when the baked NODE_ENV is production; bundles exit 1 naming VITEST |
| 2 | 9e2fb04 | platform: only the platform's own failures are free releases, and bound them | Accepted | Driver/unit-machinery errors only are infrastructure; errors thrown from inside the subscriber callback count; OUTBOX_MAX_INFRA_RELEASES (default 20), success resets, in memory; 11 new db tests fail on the old code |
| 3 | 35a70c0 | platform: drop leftover gate roles only when they carry the ledger-gate label | Accepted | Label AND pattern; unlabelled and look-alike labels survive; GATE_ROLE_LABEL exported |

PM re-ran on ledger_pm_test: unit 677/677, db 213 + 1 skipped; no server/tests change. Expected gate failure G0-46(f) until phase-0-gate-fix-1 (test engineer told to sibling-merge fix-3). Review rounds (PM, inline): correctness — matches the brief and the v0.7 spec (success resets the count; spec agrees); security — VITEST cannot weaken a production bundle; the free-release path cannot be triggered from module code; quality — small, tested. Passed.

phase-0-gate-fix-1 (a05eec0, 4a0da88 sibling merge of fix-3, 33a7d48): G0-46(f) leftover role labelled with GATE_ROLE_LABEL; unlabelled-role control; no other test needed changing; two gate runs 434/434.

Merged into backend: fix-3 at cdce25e, gate-fix-1 at 12cd298 (November 28, 2026). PM re-ran full npm test on backend (ledger_pm_test): unit 677/677, db 213 + 1 skipped, gate 434/434. G0-01 VITEST step: `env -i … VITEST=1 node dist/index.cjs` exits 1 naming VITEST (+ the four backend variables); dist/worker.cjs exits 1 naming VITEST (+ LEDGER_WORKER_DATABASE_URL). Spec v0.7 check against the code: one correction sent (driver-raised errors during a subscriber's own statement are infrastructure).

### phase-0-amend-1 — backend-architect — Merged (approved by owner)

Phase: 0 Infrastructure Foundation (spec amendment v0.7)
Branch: agent/backend-architect/phase-0-amend-1   (from backend @ 9b9600d)
Why: fold every behaviour-changing ruling made during the Phase 0 build (merge-log entries phase-0-platform, phase-0-gate-tests, phase-0-fix-1, phase-0-fix-2) into the approved Phase 0 specification before the phase is closed; the amendment goes to the owner as a change to an approved document.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 00d4990 | docs(backend): Phase 0 spec v0.7 - describe the platform as built and approved | Accepted — review rounds start | All 15 items folded with a v0.7 change-log table; §11 commit plan left as the historical record. PM check: createApiApp takes modules OR registries (http/app.ts:25-30, 84-85), so v0.7 must state both. Phase 1 impacts listed by the architect (lock/statement timeouts via the platform's own client or opening statement; install-once runner in openScriptRuntime; start-api/start-worker and registry/* as the extension points; worker pool max 2; loadCliEnvironment vs hardenEnvironment; harness hooks; scanner precedence) → a Phase 1 spec amendment follows |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness against code and merge log (independent Sonnet reviewer) | 5 majors (stale G0-36(o) row contradicting hardenEnvironment; createApiApp modules-or-registries; stop finishes the event in hand, not the subscriber; COMMENT is a label, cleanup is by name pattern; G0-51/G0-46(c)/§9.1 still say owner credentials instead of a throwaway role), 9 minors, 4 missing rulings (client error watch; case-insensitive VITE_ checks + build-env scan; §10.2 additions; stale change-log cross-refs) | 47a9707: all 18 fixed, none disputed; change-log rows R1 and 16–19 | Passed (PM checked the §3.2 citation for top-level JSON null) |
| 2 | Security and doctrine (independent Sonnet reviewer) | 0 majors, 7 minors: pre-COMMIT check overstated (defence in depth; functions that set and restore settings unseen); infrastructure releases unbounded and classifiable by subscriber-thrown errors; VITEST read at run time in production bundles; unstated obligations (no late process.env reads, deploy order and restart back-off, FATAL flush); OQ-20 owner/timing; Replit heliumdb datacl and label-based role cleanup; wording. PM: code gaps → platform fix job phase-0-fix-3 (VITEST refused in production; infra classification + OUTBOX_MAX_INFRA_RELEASES bound; cleanup requires label AND pattern) and test job phase-0-gate-fix-1 (label the G0-46(f) leftover role; unlabelled-role control); spec wording to the architect | d90a3c8: all 7 written (R2 row). PM check of item 4(iii): pino 10.4.0 default destination is an ASYNC SonicBoom on fd 1 (sync=false) with pino's on-exit hook calling flushSync on process 'exit', so a FATAL logged before process.exit(1) is written, but not on SIGKILL; the spec's 'synchronous writing to fd 1' is to be corrected in round 3. The infra-release count reset rule is to be checked against fix-3 | Passed (with the pino correction carried into round 3) |
| 3 | Quality and usability (independent Sonnet reviewer) | 2 majors (change log not readable for the owner: no 'why', run-on review rows; harness hooks described only in §10.2), 8 minors (release bound missing from §4.5 and mis-cited; stale 'entry points scrub'; opening-statement extension point hard to find; PS-03 logger twice; §4.7 error list out of date; self-reference; 'three tables' vs four; duplicated Replit/throwaway-role text), nits + the PM's pino correction (async SonicBoom with on-exit flushSync, not synchronous) | c391d11: all done, none disputed (owner summary + 'Why it matters' column; harness hooks in §9.1; release bound in §4.5; single homes; §10.2a; cuts) | Passed, subject to a final PM check of the spec against phase-0-fix-3's code once fix-3 merges (release-count reset rule) |

Follow-up commits: 47a9707 (round 1), d90a3c8 (round 2), c391d11 (round 3), 35a61d3 (merge backend), 20de163 (PM check against the merged fix-3: driver-raised errors during a subscriber's statement are infrastructure; status line). Merged into backend at 14e12ba (November 28, 2026). Owner approval (November 28, 2026): "Approve v0.7" — the owner approved PHASE-0-infrastructure.md v0.7 as written, including OQ-20 left open for the owner's decision before the first production data and at the latest before Phase 9 closes.

## PHASE 0 VERIFICATION (PM) — November 28, 2026

- Integration worktree on backend @ 9b9600d, npm ci: `npm run check` clean; `npm test` on ledger_pm_test: unit 671/671, db 200 + 1 skipped (Linux-only SIGTERM), gate 18 files 433/433, zero todo; no 'prevents the main process from exiting' warning.
- Local ledger_dev migrated (3 migrations; audit and intelligence schemas present).
- G0-02 criterion fixed BEFORE running: both runs at the suite's workers=3, sequential on this laptop, Playwright 1.60.0 / chromium 1223; pass = equal test count, and every first-pass failure of the Phase 0 run passes on a --workers=1 rerun, and the Phase 0 run's duration is within 15% of the baseline's. Baseline = pre-Phase-0 commit 359fa02 (detached worktree). G0-02 results:
  - Baseline 359fa02: 979/979, 0 failures, 1,485 s (run at 00:32).
  - Phase 0 backend: 979/979, 0 failures, 2,743 s (run at 13:46); /health {"status":"ok","mode":"frontend_only"} before the suite; exactly one WARN ("Backend not configured", naming the four variables); no .env, no backend variables.
  - The duration criterion (≤ +15%) was missed on the full runs, so the PM ran an A/B on the same six heavy doctrine files (107 tests), alternating builds back to back: baseline 231 s and 230 s (one flake in round 1), Phase 0 218 s and 230 s. No difference between builds: the full-run gap was machine load (afternoon vs overnight). G0-02 PASSED on equal count, zero failures and the A/B timing evidence.
- G0-01 (after G0-02, temporary .env copied from the mirror and deleted at once): check exit 0; build exit 0; dist/index.cjs, dist/worker.cjs, dist/public/index.html present; empty environment: API exit 1 with one FATAL naming LEDGER_APP_DATABASE_URL, JWT_PRIVATE_KEY, JWT_PUBLIC_KEY, PORTAL_JWT_SECRET; worker exit 1 with one FATAL naming LEDGER_WORKER_DATABASE_URL; no test-only string in either bundle. G0-01 PASSED. (A first attempt mis-pathed its output files; it was discarded and re-run.) The VITEST=1 bundle step joins G0-01 after phase-0-fix-3.
- Replit pre-run check (November 28, 2026; owner authorised the PM to work in The-Ledger-main via Chrome): read-only query in the Replit Shell. heliumdb and ledger_test datacl = {postgres=CTc/postgres, ledger_app=c/postgres, ledger_worker=c/postgres}: PUBLIC holds nothing on either (G0-25 satisfied, no REVOKE needed). Roles: ledger_app and ledger_worker LOGIN without password, ledger_runtime NOLOGIN; no gate_% roles. Workspace on main @ a70c19d. Gate-run method (no secret typed or stored by the PM): in the Shell, generate random passwords into shell variables, ALTER ROLE … PASSWORD from those variables, export the three _TEST URLs for that shell only, run the gate in a temporary detached worktree of origin/backend, then ALTER ROLE … PASSWORD NULL and unset the variables. Runs after phase-0-fix-3 merges.
- Replit gate attempt 1 (November 28, 2026, backend @ 0f84717): stopped at `npm ci` before any role password was set — Replit's package firewall returned "403 Blocked by Security Policy" for vite-7.3.1.tgz. main uses the same vite 7.3.1 (a fresh install of main on Replit would also be refused). `npm audit` on backend: 22 advisories (1 critical proxy-addr; 14 high incl. vite 7.0.0–7.3.6 and drizzle-orm <0.45.2 SQL injection via identifiers; 6 moderate; 1 low). Opened job phase-0-deps-1 (platform engineer): non-breaking audit fixes, vite ≥7.3.7, drizzle-orm ≥0.45.4 with byte-identical migrations, remaining advisories listed with dev-only/production reach. After merge: full npm test, G0-01, and a new frontend-only Playwright run (vite changes the frontend build), then the Replit gate.
- Laptop verification complete for backend @ 9b9600d code. Remaining before Phase 0 closes: phase-0-fix-3 + phase-0-gate-fix-1 (merge and re-verify), the amendment (rounds 2–3, owner approval), the Replit gate, handoff and platform-state docs.

### phase-0-fix-2 — backend-platform-engineer — Merged

Phase: 0 Infrastructure Foundation (gate fix)
Branch: agent/backend-platform-engineer/phase-0-fix-2   (from backend @ f91d56f, in the fix-1 worktree)
Why: gate test G0-51(b2) — a database URL with no host must give a ConfigError naming the missing part (spec §9, G0-51 row); the platform says only "is not a valid URL".

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | bd0c7d4 | platform: name the missing host when a database URL has none (phase-0-fix-2, G0-51 b) | Accepted | Empty-host postgres URLs name the missing parts by fixed names (user, password, host, database); not-a-URL text keeps "is not a valid URL"; no part of the URL in any message; linear regexes. 17 no-host forms tested; 13 fail on the old code (no stash used). PM re-ran on ledger_pm_test: unit 671/671, db 200 + 1 skipped |

Review rounds (PM, inline — ~85 lines): 1 correctness — the shape parse covers parser-refused and parser-accepted forms; non-postgres schemes stay "not a valid URL" (intended): pass. 2 security — fixed names only, no URL text: pass. 3 quality — linear patterns, tests pin each phrase: pass.

Merged into backend at e8ca0fc (October 26, 2026). Notified: backend-test-engineer (pull; make G0-51(b2) a real assertion).

### phase-0-fix-1 — backend-platform-engineer — Merged

Phase: 0 Infrastructure Foundation (gate fix)
Branch: agent/backend-platform-engineer/phase-0-fix-1   (from backend @ 3ec483e)
Why: gate test G0-46(d) — the runtime-role refusal for unexpected memberships must name the extra role (spec §9, G0-46 row); the platform names only the connecting role.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 814bfc8 | platform: name the unexpected role(s) in the self-check refusal (phase-0-fix-1, G0-46 d) | Accepted | RuntimeRoleError.unexpectedRoles (members other than ledger_runtime, sorted) in the message and the ERROR/FATAL line; role names only. Test fails on the old code. PM re-ran on ledger_pm_test: unit 651/651, db 200 + 1 skipped |

Review rounds (PM, inline — the change is ~70 lines): 1 correctness — derivation from the existing member_of list, sort, only for the membership condition: pass. 2 security — role names only, no URL/password/host; pino JSON-escapes names: pass. 3 quality — test covers one and two extra roles, sort and absence of ledger_runtime: pass. Note to agent: never use git stash (the stash stack is shared across worktrees).

Merged into backend at fc9fa54 (October 26, 2026). Notified: backend-test-engineer (pull, make the G0-46(d) todo a real assertion).

### phase-0-gate-tests — backend-test-engineer — Merged

Phase: 0 Infrastructure Foundation
Branch: agent/backend-test-engineer/phase-0   (from backend @ 359fa02)
Specification: docs/backend/phases/PHASE-0-infrastructure.md v0.6 (approved)
Assigned October 21, 2026, in parallel with phase-0-platform. Gate tests G0-01 … G0-51 from the spec, not the implementation; runs green only after the platform merges and the PM asks for a pull.
Handover (October 24, 2026): the first instance stopped at a usage limit on October 21 with uncommitted work and no commits. Per the owner's direction that all subagents run on Sonnet, a new Sonnet instance takes over the same worktree and branch, reviews the leftover work against the specification, and continues the commit plan.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 42d8f23 | tests(phase-0): support primitives and gate_test fixtures | Accepted, continue | Leftover files kept; test-env.ts fixed to parse (not load) .env so the gate never pollutes process.env; gate_test fixtures idempotent with api_only granted to ledger_app only. PM RULING (agent question): spec §4.8 rule 13 applies to non-test files only; test files = *.test.ts and server/tests/** (rule 1a definition), exemption checked by path; server/platform/testing/** is platform code and reads config only via server/platform/config/. Platform engineer notified. To be folded into the spec at its next amendment. |
| 2 | d39cac8 | tests(phase-0): boundary scanner, migration lint and G0-40 fixture tree | Accepted, continue | TypeScript-parser scanner for rules 1, 1a, 2–6, 8–13 and the migration lint; 57 planted sources and 18 SQL fixtures, 50/50 expected violations, controls clean. PM rulings: report the most specific rule only (precedence 12, 11, 1a, 10, 8, 6, 5, 4, 3, 2, 9, 1, 13); ALTER USER refused like ALTER ROLE (spec note at next amendment); no test exemption for rules 2, 8, 12; add a fixture for a module file importing the registry. Real-tree scan red until platform commit 3 moves server/index.ts env reads into config |
| 3 | b619926 | tests(phase-0): G0-40 boundary and migration-lint gate, G0-42 no Redis | Accepted, continue | Rule 8 gap closed (module importing registry); precedence asserted; 25 pass, 1 skip, 1 todo on vitest 4.1.12 (scratchpad install); mutation checks fail (a)/(f)/(g) as expected. Condition: the PLATFORM_PRESENT skip on G0-40(l) is removed in the merge-backend commit (gate becomes unconditional). Next: spec-only input tables (G0-39, G0-36, G0-32), no guessed platform signatures |
| 4 | d067610 | tests(phase-0): token attack cases (G0-32, G0-33, G0-35) with generator controls | Accepted, continue | Spec-only token case data with one-defect-per-case and cryptographic controls (33 pass, 37 todo awaiting platform); keys generated at run time, none embedded. Probe context paths /api/v1/__probe/context and /portal/v1/__probe/context accepted. Next: G0-39, then G0-36 + G0-51; then stop until the platform merges |
| 5 | a578ceb | tests(phase-0): G0-39 test-database guard cases with placeholder-password controls | Accepted, continue | Per-run placeholder passwords on unroutable .invalid hosts; leakedSecrets proven non-vacuous; one defect per case; 42 pass, 63 todo. Rows where §9.10 does not fix the reported rule/variable stay loose, with a comment |
| 6 | 1adcdcb | tests(phase-0): G0-36 and G0-51 configuration cases and fallback control | Accepted — spec-only work complete; agent idle until the platform merges | Env-object cases with exact expected ConfigError.variables and leak lists; G0-51(e) proves the PG* owner fallback is real on the test DB; mutation check fails as designed; 55 pass, 93 todo. Scrub test uses the PG* prefix rule (§9 RB2-02 row) |
| 7 | 0b7584a + 7efc745 | merge backend (platform); tests(phase-0): G0-40(l) unconditional on the merged platform; sql.raw rule | Accepted, continue | Pulled backend at 7cd21f2, no conflicts. PLATFORM_PRESENT skip removed; real-tree scan of 115 files + 3 migrations finds no violation; sql.raw in module code is a rule-10 violation. PM re-ran: check clean, gate 56 passed / 92 todo. G0-51(e2) pgpass deprecation warning kept on purpose |
| 8 | 12a89fd | tests(phase-0): support layer - probe modules, app and worker builders, log capture | Accepted, continue | gate_probe / gate_alpha / gate_beta probe modules with a call-recording kit; createHarness builds full-mode apps through the platform's own loaders and registries; statement recorder; in-memory log capture; harness smoke test. PM re-ran: gate 63 passed / 92 todo; test-only files only |
| 9 | 99a4f73 | tests(phase-0): G0-03 to G0-08 audit atomicity and the Unit of Work | Accepted, continue | 39 tests read back as owner; G0-03 revoke/restore with control; G0-05 direct and swallowed; G0-07 no SAVEPOINT; G0-08 zero statements per refusal. PM re-ran: gate 102 passed / 92 todo; no platform defect. Next commit adds a per-file §3.5 grant check so a failed revoke restore is loud |
| 10 | 9d1b0bf | tests(phase-0): G0-31 to G0-35 and G0-48 against the platform; grant check before every file | Accepted, continue | Token attack cases sent over Supertest with handler-never-ran, WWW-Authenticate and token-not-logged checks; surface swaps; API/frontend separation; namespaces, public routes, contextOf. assertGrantsIntact before every file. G0-48(e) reading confirmed (contextOf after leaving the async scope). PM re-ran: gate 138 passed / 56 todo; no platform defect |
| 11 | 4c0cd97 | tests(phase-0): G0-09 to G0-19 and G0-44 outbox integrity and causation | Accepted, continue | Outbox delivery, idempotency, concurrency, fencing, heartbeat, backoff/dead letter, recovery, causation. Mutation checks (platform temporarily mutated, restored, nothing committed) fail the right tests. Rulings: G0-14(a2) added (W1 resumes while W2 holds the row — fences on locked_by; spec note at next amendment); 5 s base backoff + owner-set next_attempt_at for determinism. PM re-ran: gate 175 passed / 57 todo; platform files unchanged vs backend |
| 12 | c4aa3c0 | tests(phase-0): G0-20 to G0-26, G0-43, G0-45, G0-46 roles, grants, triggers, self-check | Accepted, continue | 106 tests; every role statement in BEGIN…ROLLBACK with SQLSTATE and privilege cross-checks; exact column sets; owner-proof triggers; throwaway roles. Mutation checks fail the right tests. G0-46(d) found a platform defect (refusal doesn't name the extra role, spec says it must) → fix job phase-0-fix-1; todo until merged. G0-45 rebuild substitute accepted. PM re-ran: gate 281 passed / 58 todo |
| 13 | 403386f | tests(phase-0): G0-27 to G0-30 logging, error envelope and response headers | Accepted, continue (two fixes folded into next commit) | 23 tests with whole-line marker search; non-vacuity controls for (k), (g), (d); six mutation checks fail the right tests. PM verification first failed G0-18 and G0-46(b) because the fix job's run rebuilt ledger_test concurrently → PM created ledger_fix_test and ledger_pm_test on the local mirror (same roles and ACL); on ledger_pm_test only G0-46(c) fails — it hard-codes the database name 'ledger_test' (test bug; fix requested, plus a grep for other literals) |
| 14 | 2f7e91d + 0c66572 + ba1defb | merge backend (fix-1); tests: G0-36/G0-51 loaders, G0-46(c) db name, G0-46(d) names the role; G0-37, G0-38, G0-39 | Accepted, continue | G0-46(c) now asserts the guarded db name; G0-46(d) real assertion after fix-1; config refusals, scrub across a grandchild, no libpq fallback (pg-spy), frontend-only mode, health dedup on a latch, guard wiring; ten mutation checks. G0-51(b2) found a second platform defect (missing host not named) → fix job phase-0-fix-2. PM re-ran on ledger_pm_test: 16 files, 369 passed, 2 todo |
| 15 | 9de3e0f + b72b791 | merge backend (fix-2); tests: G0-41, G0-47, G0-49, G0-50, G0-19(f) port half, G0-51(b2) | Accepted — job complete, review rounds start | Probe ports (human-only and plain); registry failures in both processes incl. startApi/startWorker FATAL + exit 1; human-only port refusals with poisoning; tenant stamping and app.company_id; catalogue ownership and job attribution; seven mutation checks. Rulings: G0-41 subscriber checks asserted in the worker; G0-19(f) human-only port may raise HumanActorRequiredError. PM re-ran full npm test on ledger_pm_test: unit 671/671, db 200 + 1 skipped, gate 18 files 422/422, zero todo |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer; PM verified #1 and #13 in code) | 1 major (G0-36(o) scrub tested without an entry point — calls scrubOwnerVariables itself), 14 minors (refusals counted only after checkout; incomplete copy cross-product; raw driver code in G0-03; G0-13 may not exercise two workers; log-text coupling; partial event_log comparison; G0-39(o) without PG*; vacuous G0-49(a) no-SQL; hard-coded migration and uow-key counts; sleep in G0-41(i); owner BEGIN/stmt/ROLLBACK across separate checkouts; no unprotected-logger control for G0-27(g)(h)), nits. PM: all accepted; G0-36(o) 'kept' list restricted to variables neither scrub nor hardenEnvironment removes; strengthened tests need mutation proof | 94b4219, 01768f8, 0c5ff38, 7587a20, 38917e5: all 15 fixed, each stronger test shown to fail against its targeted defect (temporary platform/migration/scanner edits, restored, no stash) | Passed (PM re-ran on ledger_pm_test: 18 files, 427/427; no platform or migration change) |
| 2 | Security and doctrine (independent Sonnet reviewer; PM verified #1 and #6) | 4 majors (real secrets printed by assertions on failure; no suite-wide sweep for real secrets in logs; audit atomicity untested for 'append succeeds, then work throws'; confirm G0-41(p) in the worker) + the G0-51(e2)/asReplit real owner password written to a temp file (Replit superuser) + minors (child env inherits real secrets; throwaway role LOGIN window and silent cleanup; unquoted db identifier; no event payload cap test). PM rulings: throwaway-role pgpass, never the owner password on disk; counts/booleans only in leak assertions; suite-wide secret sweep; NOLOGIN until connect, VALID UNTIL 2 min, COMMENT marker | 88f6d7a, 20b8cf1, a6edfb2: all fixed (throwaway-role Replit shape, no owner password on disk; position-only leak reports; suite-wide real-secret sweep over a never-cleared capture; G0-03(atomic) with mid-unit invisibility; G0-19(payload) cap); G0-41(p) confirmed at g0-41-registries.test.ts:205 | Passed (PM re-ran on ledger_pm_test: 18 files, 432/432; file writes limited to the helper script and 0600 wx temp files) |
| 3 | Efficiency and quality (independent Sonnet reviewer; PM verified #3) | 2 majors (no single hook for the Phase 1 tenant-status stub across all app/registry call sites; fixtures() cannot take new steps for D1 seeding), 9 minors (secret sweep's '-----BEGIN' needle can never match; setup failure leaks pools and masks errors; sync spawns outlast testTimeout; duplicated helpers; dead exports incl. a TRUNCATE helper; magic numbers and a runUntilIdle trap; one 60 ms sleep; ~30 sequential fixture round trips; ROLLBACK in finally masks errors), nits, over-specified message text. PM: all accepted | dbb59d8, cfcec5f, 01d1858: all fixed (withPlatformStubs hook proven at every call site; registerFixtureStep; PEM needle; setup-failure cleanup; async spawns; shared helpers; dead code removed; named bounds; one-query grant check) | Passed (PM re-ran full npm test on ledger_pm_test: unit 671, db 200 + 1 skipped, gate 18 files 433/433, zero todo) |


Merged into backend at e3e1312 (November 28, 2026) after three review rounds. Next: Phase 0 verification on backend (PM): full npm test, G0-01 build checks, G0-02 frontend-only Playwright on chromium 1223, then the Replit gate on ledger_test (owner must set the ledger_app / ledger_worker passwords and add the three _TEST Secrets).
### phase-0-replit — backend-architect — Merged

Phase: 0 Infrastructure Foundation (amendment)
Branch: agent/backend-architect/phase-0-replit   (from backend @ 1ee38a2, which includes the root .replit from main, PRs #46/#47)
Specification: docs/backend/phases/PHASE-0-infrastructure.md → v0.6
Why: the owner approved the Phase 0 specification and all PM-recommended answers to the open questions (October 21, 2026), and decided that all hosting is on Replit; Replit adaptations are required now.
PM groundwork: main has a root .replit (PRs #46 and #47, CI green, merged); Replit project The-Ledger-main pulled main @ a70c19d; Replit PostgreSQL 16.10 (host helium, reachable only inside Replit): development database heliumdb, test database ledger_test created; roles ledger_runtime, ledger_app and ledger_worker created there without passwords (the owner sets them); local mirror for agents: Docker container ledger-pg (PostgreSQL 16.14, 127.0.0.1:55432) with ledger_dev, ledger_test and the same roles.
Items: RP-01 variable names vs the Replit-injected DATABASE_URL; RP-02 the owner-URL-present rule; RP-03 libpq PG* fallbacks; RP-04 superuser owner; RP-05 two test environments; RP-06 worker process on Replit; RP-07 other Replit risks.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 138b169 | docs(phase-0-spec): v0.6 [1] owner approval; Replit variables, env reading, explicit connections | Accepted, continue | Owner approval and OQ closures recorded; LEDGER_ variable names, no migration fallback to Replit DATABASE_URL; config module is the only process.env reader (rule 13); explicit Pool objects, complete URLs, PGOPTIONS refused. Note sent: keep the literal process.env.NODE_ENV for esbuild define. |
| 2 | 50e8fba | docs(phase-0-spec): v0.6 [2] superuser owner, test environments, worker on Replit, Replit risks | Accepted, continue | RP-04 found a real bug: test rebuild would have dropped pg_catalog etc. under the postgres superuser; fixed. Two test environments documented; worker workflow TOML for platform commit 8; Phase 9 always-on worker. PM ruling OQ-19: The-Ledger-main is not published until production Secrets and roles exist. |
| 3 | 862eeed | docs(phase-0-spec): v0.6 [3] Replit gate tests, map, differences, checklist, OQ-19 ruling | Accepted | G0-51 libpq fallback test, G0-36(j)/G0-39/G0-46/G0-20 updates, §9.2/§10/§11 updated, cross-reference check 0 problems. Job finished → review rounds. |
| 4 | f83efa1 | docs(phase-0-spec): v0.6 review round 1 fixes RA1-01 to RA1-04 | Accepted (round 1 closed) | See round 1 row |
| 5 | 359f4ac | docs(phase-0-spec): v0.6 round 2 [A] env reading allowlist, scrubbing, TLS fail-closed, Replit .env | Accepted (round 2) | |
| 6 | 80426d2 | docs(phase-0-spec): v0.6 round 2 [B] migration lint, bounded test roles, obligations, Replit notes | Accepted (round 2 closed) | |
| 7 | 9ec7169 | docs(phase-0-spec): v0.6 review round 3 fixes RC3-01 to RC3-05 | Accepted (round 3 closed) | |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness | RA1-01 Replit gate run must not disturb the main workspace (temporary worktree); RA1-02 G0-02 frontend-only run vs agent .env files; RA1-03 worker wait loop silent and unbounded; RA1-04 evidence that the gate does not depend on .replit workflows | Fix commit f83efa1: temporary detached gate worktree on Replit; frontend-only G0-02 procedure; waiting messages + console table; G0-38 ephemeral port (agent-found) | Closed — PM verified |
| 2 | Security and doctrine | Doctrine: 0 Blocking, 1 Should fix (rule-13 scanner evasions), 4 Notes. Security: 0 Blocking, 3 Should fix (scrub superuser env after load, TLS fail-closed in production, no .env on Replit), 6 Notes. PM verified helium enforces passwords (wrong-password login refused). Sent as RB2-01…RB2-09 | Commits 359f4ac, 80426d2: rule-13 allowlist, owner-variable scrub, TLS fail-closed, no .env on Replit, migration lint, bounded test roles, §4.10 rows, Replit notes | Closed — PM verified |
| 3 | Efficiency and quality | RC3-01 mutation table rows for every amendment guarantee; RC3-02 self-check one statement per connection; RC3-03 Replit gate npm ci cost; RC3-04 every amendment item mapped to a commit and the checklist; RC3-05 header/status, cross-reference re-run | Fix commit 9ec7169: ten mutation-table rows with anti-vacuous controls (G0-36(o)/(n), G0-51(e), G0-39(q), G0-46(f)); self-check one statement per connection; npm ci --prefer-offline with timings; every item mapped to commits 2/4/8/9 and agents; header/status | Closed — PM verified |

Verification on merge: docs-only job (one file, +305/−84); no code changed, so check/build/tests unaffected and not run. Cross-reference script: 0 problems.
Merge: 99746d9 into backend on October 21, 2026 (--no-ff).
Public surface changed: none in code; the specification now names the LEDGER_ variables, the config-module-only environment rule (13), explicit pools, the Replit test environments and the .replit worker workflow.
Notified: the platform engineer and the test engineer are briefed from spec v0.6 and this entry when their Phase 0 jobs start (next).
Follow-ups: owner sets ledger_app/ledger_worker passwords on Replit and the three _TEST Secrets before the first Replit gate run.

### phase-0-spec — backend-architect — Merged (awaiting owner checkpoint)

Phase: 0 Infrastructure Foundation
Branch: agent/backend-architect/phase-0-spec   (from backend @ b6ab5be)
Specification: docs/backend/phases/PHASE-0-infrastructure.md (v0.5, 2,015 lines)
Preflight: no phase dependencies; decisions D-10, D-12, D-14, D-16 APPROVED.
Assigned: October 20, 2026. Planned commits: (1) sections 1–4, (2) sections 5–8, (3) sections 9–12.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 33d9b6b | docs(phase-0-spec): scope, sources, data model and platform model | Changes requested | A: FileStorage stays Phase 4 (PM ruling, roadmap). B: add causation (event/actor) for subscriber work. C: record Data vs Event architecture conflict on approval→normalization transaction as owner OQ. D: evaluate separate worker DB role. E: propose frontend-only start mode (D-13). F: pg error messages leak input values. G: domain-layer access to CompanyId type. |
| 2 | e8c2383 | docs(phase-0-spec): apply PM review A-G to sections 1-4 | Accepted, continue | A–G resolved: causation columns + unforgeable subscriber context; ledger_worker role; frontend-only mode; allowlist serializer; plain strings in domain; OQ-16 raised (approval→financial record: same transaction vs subscriber). Carried to round 1: R1-01 — Review→Financial Normalization call is upward, not like D-06. |
| 3 | fa3b411 | docs(phase-0-spec): platform services, API, events and audit entries | Accepted, continue | PS-01…PS-22 incl. PS-16 port registry; worker fencing verified; error envelope never echoes messages. Pulled backend (merge 5f532dc, D-17). Carried: R1-01 cite D-17; R2-01 no personal data in paths; R3-01 claim query vs ready index. |
| 4 | 3c9d626 | docs(phase-0-spec): gate tests, differences, commit plan, open questions | Accepted | 43 gate tests (G0-01…G0-43) mapped to all six roadmap gate items; §10 differences; 9-commit plan; OQ-01…OQ-18. Job finished → review rounds. |
| 5 | 6959ffd | docs(phase-0-spec): review round 1 fixes R1-01 to R1-05 | Accepted (round 1 closed) | See round 1 row |
| 6 | e367436 | docs(phase-0-spec): round 2 [1] roles, grants and immutability triggers | Accepted, continue | ledger_runtime group role (no app↔worker membership), §3.1.8a financial/approval writes API-only, column INSERT grants, owner-proof immutability triggers, runtime-role self-check, PUBLIC revokes, password. Note sent: other roles relying on PUBLIC CONNECT need explicit grants. |
| 7 | f1ea859 | docs(phase-0-spec): round 2 [2] contexts, ports, registry and boundaries | Accepted, continue | Agent hit a usage limit after committing, before reporting; PM reviewed the commit directly (clean tree, complete). humanOnly ports, WeakSet-brand frozen expiring contexts, private causation actor, system-context surface (rule 11), declarative public routes + module namespaces, no savepoints, rule 10, tenantValues + set_config, audit/event catalogues with jobRequired, requeue rules, OQ-09 ruling, §4.10 obligations. |
| 8 | 1a21789 | docs(phase-0-spec): round 2 [3] logging, HTTP, tokens, config and guard | Accepted, continue | Driver-parser test-DB guard + server-side current_database() check; error serializers on every key; route templates and the no-personal-data-in-paths convention (closes R2-01 carried); JWT required claims and max age; portal secret format; security headers; deduplicated /health. |
| 9 | d8d875e | docs(phase-0-spec): round 2 [4] gate tests, differences, obligations, open questions | Accepted | 50 gate tests; every R2 item and the OQ-09 ruling mapped in §9.2; §10.3, §11, §12 and §4.10 updated; spec v0.4. PM ruling on the agent question: server/scripts/** ownership added to the roster. |
| 10 | 7636b4e | docs(phase-0-spec): round 3 [1] claim plan, index budget, acquire check, lock heartbeat | Accepted, continue | Claim uses the ready index without a sort; append-only tables keep only constraint/reader indexes; role check moved into withClient (connect hooks are not awaited); lock heartbeat per row and per subscriber. |
| 11 | 36a978e | docs(phase-0-spec): round 3 [2] approval-column grants, type ownership, port roles | Accepted, continue | Worker INSERT on review tables column-level without decision columns; audit/event type ownership with module-bound units and adopt(); rule 12 port implementations; port roles (approvalEffects ceo/pm); default-privilege EXECUTE revoke; client/.env* secret scans. |
| 12 | f9537ed | docs(phase-0-spec): round 3 [3] checklist, test strength, run cost, self-check and logging | Accepted, continue | Implementer checklist §11.1; mutation table §9.12 (19 guarantees, tests tightened); agent found and fixed a gap in its own heartbeat (now batch-wide); §9.13 run cost and determinism; self-check effective memberships/privileges; nested-error walk; route on 500s. Note sent: worker test hooks must not be settable in production. |
| 13 | c8ba5dd | docs(phase-0-spec): round 3 [4] cross-reference check, numbering, version, worker hooks | Accepted | Scripted cross-reference check (0 problems after 50 manual fixes); PS numbering offset removed; production worker factory takes no test hooks; G0-01 checks the bundle. |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness | R1-01 D-17 port design in §4.8/§4.9/PS-16; R1-02 backoff formula gives 0.5× base on first failure; R1-03 G0-14 can deadlock on the effects key; R1-04 esbuild hard-codes NODE_ENV=production in the bundle; R1-05 gate globalSetup owned by test engineer breaks implementer branch; R1-06 evidence on G0-12(b) and finish-lock-lost | Fix commit 6959ffd (spec v0.3): port fields in registry, import rule 9 (no module cycles), PS-16 wiring order; backoff uses new count; latch first in G0-14 + new G0-14(b); bundles always production; platform owns test setup, test engineer owns only gate fixtures; R1-06 evidenced | Closed — PM verified each fix in the file |
| 2 | Security and doctrine | Doctrine reviewer: 2 Blocking (worker role inherits API role → could write financial tables; approval-effects port reachable from system contexts) + 11 Should fix. Security reviewer: 0 Blocking + 12 Should fix. PM verified and merged into R2-B1, R2-B2, R2-01…R2-18 (context forgery, causation hidden, system-context surface, declarative public routes + namespaces, column INSERT grants, savepoints, no module connections, tenant stamping, owner triggers on audit/event_log, runtime-role self-check, PUBLIC revokes, robust test-DB guard, logging gaps + route templates + path convention, JWT required claims + secret format, security headers, job attribution on audit and events, requeue safety, test code out of bundles). PM ruling: OQ-09 stale recovery counts as an attempt. | Commits e367436, f1ea859, 1a21789, d8d875e (spec v0.4), every ID answered; PM verified each group in the file | Closed — PM verified; doctrine reviewer: 21/21 resolved (+1 Should fix, 2 Notes); security reviewer: 9/12 resolved, 3 partly (+5 Notes); remainders moved to round 3 (R3-09…R3-17) |
| 3 | Efficiency and quality | R3-01 claim ORDER BY vs ready index; R3-02 write amplification on append-only tables; R3-03 node-postgres does not await pool connect handlers (self-check timing); R3-04 batch lock ageing vs stale threshold; R3-05 cross-reference integrity; R3-06 implementer checklist; R3-07 mutation table (which test fails for which defect); R3-08 gate run cost and flaky timing; from re-verification: R3-09 worker INSERT on submissions column-level without status/approval columns; R3-10 catalogue owning module; R3-11 approval-effects reachable only via bind; R3-12 self-check effective memberships/privileges; R3-13 nested errors in logs; R3-14 route not path on 500s + undecodable param; R3-15 port roles list; R3-16 Bearer case recorded; R3-17 function EXECUTE in later schemas + client/.env* | Commits 7636b4e, 36a978e, f9537ed, c8ba5dd (spec v0.5), every ID answered | Closed — PM verified each group in the file |

Verification on merge: docs-only job (one file, docs/backend/phases/PHASE-0-infrastructure.md, +2,015); no code changed, so npm run check / build / tests are unaffected and were not run for this merge. Architect ran a scripted cross-reference check (0 problems).
Merge: 5768030 into backend on October 21, 2026 (--no-ff).
Public surface changed: none in code. The specification defines the platform surface every module will use (server/platform/index.ts, ModuleRegistration, ports, catalogues, roles and grants) and 59 gate-test rows (G0-01 … G0-50 with lettered cases).
Notified: no other agent is on a job yet. The platform engineer and the test engineer are briefed from this specification and this entry when their Phase 0 jobs are assigned after the owner checkpoint.
Follow-ups: owner checkpoint (spec approval and OQ-02 … OQ-18); owner prerequisite before platform commit 4 — hosted PostgreSQL dev and test databases plus the one-off role SQL in §3.5; PM to update CLAUDE.md "CURRENT PLATFORM STATE" when Phase 0 code merges.
