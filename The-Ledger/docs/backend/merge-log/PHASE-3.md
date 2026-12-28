# BACKEND MERGE LOG — PHASE 3 (Operational), CLOSED

Archive of the closed Phase 3 jobs, moved word for word out of `../BACKEND_MERGE_LOG.md`, which holds the job index and every open entry.
Open it only for a job, ruling or commit you were pointed to. Only the PM edits it. The entry "phases 3, 4, 4a and 5, D-22 and D-23" stays in the open log.

---

### Phase 3 as a whole: closing reviews, closing rows, last runs — December 28, 2026

| Review of the merged whole (0c9ef21) | Findings | Result |
|---|---|---|
| Security and doctrine | No blocker or major. 2 minors: a requester who became CEO may decide their own older request; a manager with any past job at a site can go on opening jobs there | The first accepted and written down, except for their own pay (Phase 3 v1.0.10). **The second is a question for the owner**, recommended: count open jobs only |
| Agreement with the plan | No blocker; the nine answers are kept. Six gate rows narrower than their text | 48ca637 (plan), c2bdc64 (rows G3-10, 22, 67, 77, 81). G3-39 loses the words "script context": a script is wired to no port |

Closing rows: `g3-900-closing.test.ts`. The author broke 13 rules by hand; each gave a failing row. The first stress row of G3-81 used one CEO and stayed green under two of them: every command locks its sender first, so commands of one account only queue. It now uses eight.
Whole run on 0c9ef21 (laptop): check and build pass, unit 1,802, db 1,821, gate 3,903 passed, 0 failed, 2 expected fail, 13 skipped, 2 todo. `db:generate` finds no change; both boundary scans report nothing.
Whole run on Replit (The-Ledger-main, `ledger_test`, 9facef6, December 28, 2026, 22 minutes): check, build and bundle scan pass, unit 1,802, db 1,821, gate 3,917 passed, 0 failed, 2 expected fail, 13 skipped, 2 todo. Passwords of the test roles cleared, temporary checkout removed, `heliumdb` still empty. The gate script is now `script/replit-gate.sh`.
Points of the closing rows' two reviews, 00ef6dc, merged 866a03c: the stress run works in batches (the test pool has four connections), dates survive midnight, a start against the declaration of pending closure is raced, `close` and the intake are tested for their own locks, the closure port's history is tested, bad input is tried on every management route. Both files pass (19 and 27); the stress run passed with nine seeds; eight more rules broken by hand, each red. One run lost G3-73 to its 30 s limit on a cold start; it passed on the repeat.

### phase-3-operational-34 (M4) and G4 — module engineer (second instance), second test engineer — Merged, December 28, 2026

Part 3.4: milestones, deliverables, the final lists. Module 8872aac, gate 22dc447. Specification: `phases/PHASE-3-operational.md` v1.0.9. The PM read every commit.

| Round | By | Result |
|---|---|---|
| 1 and 2, correctness and security | Two independent Sonnet reviewers | f0b4340 |
| 3, fixes, efficiency and tests | Third reviewer: no blocker or major, 9 minors | 2023044, 2f1b92a |
| Gate | Fourth reviewer: 10 blockers and 1 major in the rows, none in the module | e4effe3, 22dc447 |

Mutations: 45 of 45 give a failing row. Two stayed green at first: J24 needed a new row, bad input sent by a worker (6c8d72f, merged ef7b8af); J30 changed nothing a caller can see and was rewritten.
Public surface: routes `/jobs/:jobId/milestones` and `/jobs/:jobId/deliverables`; migrations up to 0030.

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
