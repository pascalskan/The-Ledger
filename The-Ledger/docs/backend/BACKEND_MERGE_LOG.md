# THE LEDGER — BACKEND MERGE LOG

Maintained by: the Project Manager (main session)
Branch: `backend` (GitHub) — the "main" of the theoretical GitHub
Process: `docs/backend/BACKEND_AGENT_ROSTER.md` (v1.1), The Job Lifecycle

---

## PURPOSE

This is the record of the theoretical GitHub. Every job assigned to a subagent, every commit the PM checked, every review round, every merge into `backend` and every notification sent is written here. Every agent reads it at the start of a job, so later agents know what earlier agents built.

Only the PM edits this file.

**Closed phases are archived.** This file keeps the job index for every phase and the full entries of phases that are not closed yet. The entries of a closed phase live in `merge-log/PHASE-<n>.md` (0, 1 and 2 so far); agents open those only for an entry the PM points them to.

---

## JOB INDEX

| Job | Phase | Agent | Branch | Status | Merge SHA |
|---|---|---|---|---|---|
| phase-2-platform (P) | 2 Identity | backend-platform-engineer (new instance) | agent/backend-platform-engineer/phase-2-platform | Merged — reviews complete | 8daabae |
| phase-2-spec-v0.8 | 2 Identity | backend-architect | agent/backend-architect/phase-2-amendments | Merged — v0.8.5, under the owner's approval of Dec 26, 2026 | 60570ba |
| phase-2-tenant (T) | 2 Identity | backend-module-engineer | agent/backend-module-engineer/phase-2-tenant | Merged — reviews complete | d900647 |
| phase-2-harness (H) | 2 Identity | backend-test-engineer | agent/backend-test-engineer/phase-2-harness | Merged — reviews complete | aaa66b7 |
| phase-2-identity (I) | 2 Identity | backend-module-engineer (second instance) | agent/backend-module-engineer/phase-2-identity | Merged — reviews complete | 61b5029 |
| phase-3-platform (P1) | 3 Operational | backend-platform-engineer | agent/backend-platform-engineer/phase-3-platform | Done inside M1 (a7a4f98) | |
| phase-3-operational-31 (M1) | 3 Operational | backend-module-engineer | agent/backend-module-engineer/phase-3-operational-31 | Merged — reviews complete | 9d5292d |
| phase-3-gate-31 (G1) | 3 Operational | backend-test-engineer | agent/backend-test-engineer/phase-3-gate-31-fixes | Merged — reviewed | e2f61a2 |
| phase-3-operational-32 (M2) | 3 Operational | backend-module-engineer (second instance) | agent/backend-module-engineer/phase-3-operational-32 | Merged — reviews complete | 051453b |
| phase-3-gate-31, continued (G2) | 3 Operational | backend-test-engineer | agent/backend-test-engineer/phase-3-gate-31 | Merged — reviewed | eeb1a4a |
| phase-3-operational-33 (M3) | 3 Operational | backend-module-engineer | agent/backend-module-engineer/phase-3-operational-33 | Merged — reviews complete | 3512c7e |
| phase-3-gate-33 (G3) | 3 Operational | backend-test-engineer (second instance) | agent/backend-test-engineer-2/phase-3-gate-33 | Merged — reviewed | aa48c49 |
| phase-3-spec-v1.0 | 3, 4, 4a, 5 | backend-architect (four instances) | agent/backend-architect/phase-{3,4,4a,5}-spec | Phase 3 v1.0 merged (approved); Phases 4, 4a and 5 merged as drafts | 50de012, d9764a2 and two after 2c75c22 |
| phase-3-spec-v0.9.7 | 3 Operational | backend-architect | agent/backend-architect/phase-3-spec | Merged; approved by the owner December 27, 2026 with changes (D-25 to D-31) | 619bcaa |
| phase-4-spec-v0.9 | 4 Review Centre | backend-architect | agent/backend-architect/phase-4-spec | Merged as a draft | d3590a9 |
| phase-3, 4a and 5 specs, D-23 | 3, 4a, 5 | backend-architect | agent/backend-architect/phase-{3,4a,5}-spec | Merged as drafts | 5e6fee6, 9f2213a, 19bb8d0 |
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
| phase-2-amendments | 2 Identity | backend-architect | agent/backend-architect/phase-2-amendments | Merged — approved by owner Dec 26, 2026 | 740ea9d |
| phase-2-spec-v0.7 | 2 Identity | backend-architect | agent/backend-architect/phase-2-amendments | Merged — approved by owner Dec 26, 2026 | 740ea9d |
| phase-3-spec | 3 Operational | backend-architect (new instance) | agent/backend-architect/phase-3-spec | Merged | 8fee9a3 |
| phase-4-spec | 4 Review Centre | backend-architect (new instance) | agent/backend-architect/phase-4-spec | Merged | 247676f |
| phase-4a-spec | 4a Inventory & Asset | backend-architect (new instance) | agent/backend-architect/phase-4a-spec | Merged | 9c34f1d |
| phase-5-spec | 5 Financial Normalization | backend-architect (new instance) | agent/backend-architect/phase-5-spec | Merged as a draft; waits for the owner's answers | 7759216 |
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

### phase-3-operational-33 (M3) and G3 — module engineer, second test engineer — Merged, December 28, 2026

Part 3.3: shifts, a manager's hand entries, late (held) hours. Module 0fbff2b and cff833a, gate 00384bd and 6d466fc. Specification: `phases/PHASE-3-operational.md` v1.0.9. The PM read every commit.

| Round | By | Result |
|---|---|---|
| 1 and 2, correctness and security | Two independent Sonnet reviewers; no blocker | 98690a8 |
| 3, fixes, efficiency and tests | Third reviewer; no blocker | 0fbff2b |
| Gate | Fourth reviewer: 6 blockers and 10 majors in the rows, none in the module | f3c232c, 0a2af05, c95e10d |

Verification on merge (laptop): on aa48c49 check and build pass, unit 1,801, db 1,713, gate 3,704 passed, 4 failed, 2 expected fail, 13 skipped, 11 todo. Three of the four had one cause: a module test wrote BEGIN and COMMIT, which rule 10 forbids (cff833a: the owner's test pool gets `inTransaction`). The fourth, G2-222, gave up before the shared outbox's backlog was through (6d466fc: a test's own rows go first). Then, with both merged, the module's database tests (361) and the whole gate of phases 0 to 2 (1,996) passed. The whole gate was not repeated: only test code had changed. Not yet run on Replit.
Mutations: 29 of 29 give a failing row; 20 more, broken by hand, fail in the module's own tests.
Public surface: routes `/jobs/:jobId/shifts`, `/workers/me/shifts`, `/held-hours`; `listOpenShifts`, `getShiftRecord` and the `onShiftEnded` hook; migrations 0023 to 0026.
Rulings: late hours of a removed worker on a closed or cancelled job are held, not refused; late hours cannot be accepted before Phases 4 and 5 exist (503); a time with a year below 100 is refused.

### phase-3-operational-32 (M2) and G2 — module engineer (second instance), test engineer — Merged, December 27, 2026

Part 3.2: jobs, assignment, schedule, special rates, cancellation, requests to the CEO. Module 57bd18a, gate bfe7c19 and d1d885a. Specification: `phases/PHASE-3-operational.md` v1.0.9. The PM read every commit.

| Round | By | Result |
|---|---|---|
| 1 and 2, correctness and security, on a971e1a | Two independent Sonnet reviewers | d7e7de9 |
| 3, fixes, efficiency and tests, on d7e7de9 | Third reviewer | 541e1bd |
| Gate | Fourth reviewer | 10 rows that a wrong module could have passed; the module was right in each. 0d9eb5a, 2ce0eba, 701ea8b |

A fault the PM missed in reading and the gate found: `overrideConflicts` had no place in the error map of 541e1bd, so a refusal on it answered 500. 57bd18a gives every field a type, so a field without a place no longer compiles.
Verification on merge (eeb1a4a, laptop): check and build pass; unit 1,800; db 1,629; gate 3,310 passed, 2 failed, 2 expected fail, 13 skipped, 19 todo. The two are the start-up rows of G2-172 (Phase 2), which give the process a fixed time; alone the file passes (37 of 37), and the rows are changed to wait for the event. Not yet run on Replit.
Mutations of G2: 47 changes that break a rule, each by hand on 57bd18a: all give a failing row. Five more changed nothing a caller can see and were replaced by corrected ones.
Public surface: routes `/jobs` (with assignments), `/schedule`, `/workers/me/jobs`, `/rate-requests`, `/cancellation-requests`; functions of §4.9 for jobs and assignments; the closure port.
Follow-ups: a test of a worker's scope on assignments, which no route of this part reads (with part 3.4).

### phase-3-operational-31 (M1) and phase-3-gate-31 (G1) — module engineer, test engineer — Merged, December 27, 2026

Part 3.1: clients, sites, contacts, previous addresses, worker and PM profiles, normal rates. Module 587705e, gate 6cf3b2f. Specification: `phases/PHASE-3-operational.md` v1.0.3. The PM read every commit.

| Round | By | Findings | Result |
|---|---|---|---|
| 1 and 2, on 7ef82f2 | Two independent Sonnet reviewers | 1 major (a CEO made a PM during a request kept the CEO's rights: fixed in Identity's `lockAndConfirm`), 7 minor | 256f727, c443e2a, 20f6a86 |
| 3, fixes, efficiency and tests, on 20f6a86 | Third reviewer | No blocker, no major; 11 minor | 587705e; three accepted as they are (index for sites by status, cost of `managerUnavailable`, unpaged contacts) |
| Gate, on 1b02cc4 | Fourth reviewer | 5 rules that a wrong module could break with every row green, 7 major, the rest minor. The module broke none of them | 6cf3b2f: every added row shown red by a mutation |

Verification on merge (e2f61a2, laptop): check and build pass; unit 1,618; db 1,509; gate 2,708 passed, 2 expected fail, 13 skipped (12 are column cases that do not apply to e-mail and phone), 29 todo (rows of parts 3.2 to 3.4 and later phases). Not yet run on Replit.
Public surface: routes `/clients`, `/sites`, `/workers` (with `/workers/managers`); functions of §4.9 for sites and workers; migrations 0013 to 0018; `platform.userAuthority.lockAndConfirm` also refuses a role that is no longer the request's.
Notified: the part 3.2 engineer (merged 587705e as 38f1139), the test engineer, the part 3.3 job.
Follow-ups: 8b94415 (two people sending the same new id, a stricter overlap in the test) comes with G2.

### phase-3-spec-v1.0 — backend-architect — Merged, December 27, 2026

The owner's changes D-25 to D-31, written into Phase 3 v1.0 (36d9c43, approved) and the drafts of Phase 4 v0.11.1 (58548cc) , Phase 4a v0.9 (b68d366) and Phase 5 v0.8.4 (bc6e1a8); Phase 4 then v0.11.2 (a92a013). Documents only: no test, build or SQL was run.

| Round | By | Findings | Result |
|---|---|---|---|
| 1, part 3.1 only, on e28ded5 | Independent Sonnet reviewer | 3 major (commands, client right and eligibility without a gate row), 17 minor | 0b3771e |
| 1, correctness, on 0b3771e | Second reviewer | 1 blocker (a port implementation cannot call another port: Phase 4 gets a small platform amendment), 1 major (a new manager could not ask for a cancellation), 8 minor | f8b9084; Phase 4 33749eb |
| 2, security and doctrine, on 0b3771e | Third reviewer | 2 major (a PM could read any worker's rate by typing hours; the CEO's page for late hours lacked the warnings), 7 minor, 8 weak rows | f8b9084; Phase 4 0ffe7c1 |
| 3, buildability and efficiency, on f8b9084 | Fourth reviewer | 4 major (gate jobs that later parts would break; M2b too large; no negative conflict row; a row that passed a wrong price), the rest minor | 36d9c43 |
| Agreement of the four plans | Fifth reviewer | 5 major (labour total gives a rate away; usage on other PMs' jobs; acts on their side; free text and device ids that survive erasure), the rest minor | 36d9c43, 58548cc, b68d366; D-19 and D-26 amended |

PM rulings beyond the owner's words: a PM's rate view excludes hours they typed or closed; a PM's labour total counts only entries whose rate they may see (to be confirmed with the Phase 5 plan); a worker reads the reason of a declined late record; 50 requests a day and 100 a week for each manager; nobody changes their own classification; late hours cannot be accepted before Phases 4 and 5 exist; a sole CEO's own late hours wait for a second CEO.

### phase-3-spec-v0.9.7 — backend-architect — Merged as a draft, December 27, 2026

The review round still owed on Phase 3 (D-18 to D-23), done on the finished Phase 2 code. Documents only: no test, build or SQL was run.

| Step | By | Findings | Result |
|---|---|---|---|
| Fit with the built code, on v0.9.4 | Independent Sonnet reviewer | 1 blocker (the rate repository broke import rule 4), 2 major (a gate row placed in a part that cannot run it; `getWorkerClassification` in no commit and no row), 3 minor | Corrected in 40059ba, ca824fa |
| Doctrine, security, agreement, owner's table, on v0.9.4 | Second independent Sonnet reviewer | 6 major (an archived site kept a client right for good; access notes on finished jobs; no row for overdue jobs out of scope; three owner rows incomplete or untrue), 12 minor | Corrected in 4770adf |
| The corrections themselves, on v0.9.6 | Third independent Sonnet reviewer | No blocker, 3 major (one row that could not fail, two owner rows), 10 minor | Corrected in c6a95e4 |

PM rulings: a client right needs a site that is not archived; no access notes or contacts on a `pending_closure` job (C3-21); payment terms and billing address change by the CEO only after creation (asked inside OQ3-05); M(n+1) merges only after gate job G(n) is merged and green. The PM read every changed line. In the same step the PM corrected one phrase in Phase 4 about G3-95.
**Approved by the owner on December 27, 2026 with changes to six answers (D-25 to D-31).** The changes are reviewed in the usual way; code they do not touch starts at once. For the implementers to confirm on a database: `428C9` for `seq` (G3-102), and the existing `TRUNCATE … CASCADE` tests.

### phases 3, 4, 4a and 5, D-22 and D-23 — backend-architect — Merged as drafts, December 26, 2026

Drafts: Phase 3 v0.9.3 (e292ae6), Phase 4 v0.9.5 (7d8d282), Phase 4a v0.7.3 (e5729b0), Phase 5 v0.7.7 (2d3f448). Documents only. Their owner questions stay open in each §12.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | Correctness | 2 major: hours typed in by a manager got round every limit; a gate row contradicted the new overlap rule. 9 minor | Corrected |
| 2 | Security and doctrine | 1 major: a manager could alone confirm paying twice for hours they had typed. 6 minor | Corrected |
| 3 | Efficiency, wording, agreement | 5 major: warnings not buildable in order and simplified (worked out when read); an overrunning job left the worker's Today list; an untrue owner sentence; an empty notice shown to a PM. The fifth (corrections with moved times) was wrong: a correction has no field for times, checked by the PM in Phase 5 §3.4. 7 minor | Corrected; the PM read the text |

PM numbers and rulings: BACKEND_OPEN_DECISIONS.md, D-22 and D-23. These rounds cover the D-22 and D-23 changes, and round 3 of the D-18 to D-21 changes covered agreement only: one of the two rounds then owed on those was done on December 27, 2026 (below); **one is still owed before each phase is approved.**
Known limit for the owner when Phase 4 and 5 are approved: hours claimed above a shift's own length are shown to the approver, not compared with other shifts.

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

