# BACKEND MERGE LOG — PHASE 1 (Tenant), CLOSED

Archive of the closed Phase 1 jobs, moved word for word out of `../BACKEND_MERGE_LOG.md`, which holds the job index and every open entry.
Open it only for a job, ruling or commit you were pointed to. Only the PM edits it.

---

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
