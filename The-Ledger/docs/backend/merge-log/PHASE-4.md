# BACKEND MERGE LOG — PHASE 4 (Review Centre), CLOSED

Archive of the closed Phase 4 jobs, moved word for word out of `../BACKEND_MERGE_LOG.md`, which holds the job index and every open entry.
Open it only for a job, ruling or commit you were pointed to. Only the PM edits it. The entry "phases 3, 4, 4a and 5, D-22 and D-23" stays in the open log.

---

### Phase 4 as a whole: last runs — December 29, 2026

| Run on c98771b3 | Result |
|---|---|
| Laptop, whole | check, build, boundary scan (873 files); unit 2,363; db 2,268; gate 4,755 passed, 0 failed, 2 expected fail, 13 skipped, 2 todo |
| Replit, whole (The-Ledger-main, `ledger_test`, 27 minutes) | check, build and bundle scan; unit 2,363; db 2,268; gate 4,755 passed, 0 failed, 2 expected fail, 13 skipped, 2 todo. Passwords of the test roles cleared, temporary checkout removed, `heliumdb` still empty |
| Playwright, laptop, frontend-only mode | 979 passed in one run, 0 failed, skipped or flaky (77 minutes) |

Open: `api/intake.db.test.ts`, "a file id in use > takes the whole item back", failed once during the build and never again in more than 150 runs; no cause found.

### phase-4, parts 4.0 and 4.1 (P1, P2, T0, M1a, M1b, M1c, G0, G1) — platform, module and test engineers — Merged, December 28, 2026

On the owner's word of December 28, 2026: build what needs no answer, then stop. **M2 and everything after it wait for the ten answers of `phases/PHASE-4-review-centre.md` §12.** Specification: v0.13.2, a draft. The PM read every commit.

| Job | What | Reviews (independent Sonnet reviewers) | Points answered in |
|---|---|---|---|
| P1 | File storage: signed links, a local folder in development, refused in production until Phase 9 | 3: security, wiring, fixes. No blocker | 2431d29, b65718a, ff4064a, 5a30e28 |
| P2 | A port's implementation may use other ports (§4.17) | 3: security, plan, last read. No blocker or major | cfcaf76, 5a30e28, 35d1991 |
| T0 | Phase 3's gate builds every app with both port fakes | Its run: Phase 3's gate passed, and with a simulated M1c only G3-59 failed | 014e5e8 |
| M1a | Domain rules without storage; unanswered rules refuse to answer | 3 | 8cbe566, 5b03ef4, 4241801 |
| M1b | Schema `review`, migrations 0031 to 0034 | 3. 2 majors, both gaps of the plan: a price could be lowered without an approval, an unopened row approved | 4241801 (plan v0.13.2) |
| M1c | Every shift end writes a pending timesheet with its price, in its own transaction | 3: money, security, efficiency and tests. No fault in the product; 2 majors about tests | ea8691b |
| G0, G1 | Rows G4-01 to 17, 80, 119, 120 | 1 on strength: 2 blockers and 4 majors in the rows | ef1f316, a6d7c6c, b4cb829 |

Mutations: every one named in §9.7 for these rows gives a failing row. One green by nature: a logged event-write error holds only ids.
PM rulings: whoever calls a port lets its ordinary errors through (§4.17); a correction is compared by type, person and shift, not by job (§4.5); flags are compared to the millisecond; a failed shift end is `500`.
Changed for Phase 3: `operationalModule` requires `operational.pendingSubmissions` and `operational.shiftEnded`; the placeholders, the marker `not_created_before_phase_4` and row G3-59 are gone. Accepting late hours still answers `503`.
Public surface: `createReviewCentreModule`; `fileStorage`, `incomingFileKey`, `storedFileKey`, `MAX_FILE_BYTES` from the platform; `bind(token, create, { uses })`. No route yet.
For the next jobs: validate a file's key, type and size before calling `FileStorage`; named-column `INSERT`s only; M3d takes `approvalEffects` with `find`; G3-10 will need the module's routes from M2 on.
Whole run on the merged branch: 6347e45, December 28, 2026.
- **Replit** (The-Ledger-main, `ledger_test`): check, build and bundle scan pass; unit 1,966; db 1,933; gate 4,180 passed, 0 failed, 2 expected fail, 13 skipped, 2 todo. Test roles' passwords cleared, temporary checkout removed, `heliumdb` still empty.
- **Laptop**: check pass, unit 1,966, db 1,933, gate 4,179 passed and **1 failed**: G0-15 (retry times of the outbox, Phase 0). Phase 4 did not change that code; the row passed in the test engineer's whole run on a4ac0d4, on Replit, and in 8 repeats of its file. The message of the failed run was not kept, so the cause is **not known**; a pause or clock step of the local database is a guess. `.pm-verify.sh` now keeps its logs when something fails. If it comes back, investigate.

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

### plans after D-32 to D-42 — four architects — Job completed

The owner approved Phase 4 on December 28, 2026 with eleven answers (D-32 to D-42). Four architects amended the plans at the same time against one contract; three review rounds followed (consistency between the plans, money and authority, the last look). No finding blocked building. PM rulings are in `BACKEND_OPEN_DECISIONS.md` under each decision. Merged in dc13594.

### phase-4-ceo-reentry (A1) — second module engineer — Job completed

Commits 8e5211c, 334b0be, 104984a. The CEO's password and code as a port for another module (Phase 5 §4.15), off until Operational requires it.

| Round | Focus | Findings | Result |
|---|---|---|---|
| 1 | Security | No must-fix: a proof is bound to the request's context; the body dropped before the queue; two tests | 104984a |
| 2 | Behaviour and tests | No must-fix. Three tests could not fail as named | Fixed by the PM in the merge |
| 3 | Efficiency, races | No must-fix; one sentence of the plan | Fixed in the plan |

PM check: types, boundary scan, unit 1,968, the port's 21 database tests. Merged in 90e5937.

### phase-4-answered-rules (M1d) — second module engineer — Job completed

Commits 471f34b, b0bc4e9. D-32, D-36 and D-37 in the approval rules.

| Round | Focus | Findings | Result |
|---|---|---|---|
| 1 | Authority against the plan (full truth table) | No too-wide permission. A failed lookup could look like permission | b0bc4e9 derives the answer from the facts as read |
| 2 | Use by later jobs | Plan fault: an author who came back as a CEO blocked the only CEO, so an item waited for a third CEO | Plan v0.14.5 (091d1d5); b0bc4e9 |
| 3 | The last look | No must-fix. Two facts read one after the other could contradict each other and open the exception | Fixed by the PM in the merge |

PM check: types, boundary scan, unit 2,035. Merged in f701f75.

**Process, December 28, 2026.** The boundary scan the engineers ran before a commit looked at two fixed folders. It now takes the folder as an argument; every merged file was scanned again and is clean. In the `db` project an engineer runs the files a change can reach; the PM runs the whole of `db` and `gate` on every merge.

### phase-3-a3-a8 (A3, A8) — third module engineer — Job completed

Commits 480b292, df866c5, 3fdfe3b, f7784af, 0ca1dc9; gate rows b228ad8. Only open jobs open a site (D-42); a long list of acknowledged items is split over several history entries of at most 500.

Review rounds: 1 plan, money and history; 2 efficiency, tests, simplicity; 3 the last look. Findings fixed in 3fdfe3b and f7784af. Merged in 7ca98ca.

### phase-4-review-42 (M2a) — module engineer — Job completed

Commits 5768ad9, 7ede910; gate lists 868fc34. Migrations 0035 to 0038: the tables of reports, expenses, problems and files, their keys, grants and rules.

Review rounds: 1 tables against the plan; 2 security and data rules (four database rules added in 7ede910); 3 the last look. Merged in bf6382e.

**PM check of A3, A8 and M2a on bf6382e, December 28, 2026.** Types and boundary scan clean, unit 2,041, whole `db` 2,063 passed. Whole `gate`: 4,305 passed and **9 failed**, in g1-00, g2-03, g2-150, g2-200 and g3-213. The laptop was short of memory (2.2 GB free) and ran several unit suites beside it. The five files alone, on cf1de97 with d39f550 (only documents and one unit test differ from bf6382e), passed: 202. So the failures are put down to load. G2-203 answered `500 INTERNAL_ERROR` four times. Probable cause, not proved: no database connection was free within the pool's 5 seconds, which the error handler does not turn into `503 SERVICE_BUSY`. To be proved and settled before the end of the phase. The whole gate runs again on the next merge.

**Process.** At most about three agents beside a test run; unit runs with `--maxWorkers=4`; the PM's gate runs in parts, newest phase first.

### twelve jobs in one merge — three module engineers, the platform engineer, two testers — Jobs completed

Merged in 476552eb. Each job had three independent reviews on its own branch. They wait for no owner decision; the PM's rulings are in the plans and in `BACKEND_OPEN_DECISIONS.md`.

| Job | Commits | What the reviews changed |
|---|---|---|
| A4, grace period on removal | 6c8e3e34, ec7a65dc, 16cde22a, b0616027 | An unreadable body on a removal is refused, never taken as 3 days |
| A6 with A2, the CEO lifts limits | 76a143ae, 7ceb3e8b, a0b3b7fb, 48e3aabb | The lift covers clock-in limits too, but restarts no warning of a reviewer |
| A7 and M2d, unacknowledged serious problems | 8e6ab622, 8b82ebe9 | A failing read changes nothing |
| M2a2, late mark, re-entry, content pairs | f3175ba2, ef1af745, d5e61a47 | A header born rejected is refused for its missing content |
| M2b, intake and limits | ef3930a3, cb09e707, 877ff73f | Replay before every other rule; limits counted under the account's lock |
| M2c, the life of a problem | 3ec98b05, 084dd0c2, 80d45c76 | An unreal time in a cursor and an unread body are refused |
| M2b2, files | 4423e16b, 2f630f43, 9305c393 | A second check after the copy; what a lost answer left behind is removed |
| M3a, queue, open, reject, withdraw | 61788e86, 4d829dc9, 7878c7ce, fecd6108 | The twin's status in the review token; the chain's index (0045) |
| A5, unfinished items at closing | c71553a6, 69fb4bea, 2dc553f5 | Input checked before any lock; long lists split in history |
| M3b, worker corrections | 24689c6f, 990cbf8d, 57b4a699, 14771e8e | The break of corrected hours is bounded by the shift; a CEO's cost corrected on another job stays flagged |
| M3c, approval | c58af913, c34d971c, fff42f80, 3b0d6ea5 | The token is compared in each type's own branch with the facts then approved; distinct record ids and exact counts from the port; a worker's correction can read a price and never write one |
| Full connection pool | a37fd97e, 9c8127cc, bd3a5076, 4349ed4d | The error's name survives the build; only the waiting unit ran nothing, and the plan says so |

**Found by the PM's runs.** One fault of the product: a full connection pool answered 500 (Phase 0 row 34). The rest were mistakes in the tests: a worker made without a pay rate (G4-127, 128); a Phase 3 row that expected every module's routes in one flat list (G3-10); 45 rows of M3a that could not start, because their helper asked for a function of M3c and used an address the registry refuses; a shift added to a closed job (G4-114); an archived person returned without Identity's own steps (G4-91); a second pending rate request for one worker (G3-183); five rows of approval at their first run (a receipt reason, a route's address, numbers read as text, a special rate set after the hours ended).

**Open.** `api/intake.db.test.ts` "a file id in use takes the whole item back" failed once and has passed over 150 times since; its log was not kept, so the cause is unknown.

**PM check** on 476552eb: check, build, boundary scan (832 files) and 2,254 unit tests. The database runs were made on the joined branches it consists of. On the newest, with approval and the full-pool fix: Phase 4's gate rows 623 of 628, the five then corrected and run again green (156 with G4-60 and Identity's throttle rows); the database files of the Review Centre and Operational 818; of the platform's errors, pool and tenant status 201; the gates of Phases 0 and 1 1,177. On the one before it, without M3b, M3c and the full-pool fix: Operational, Identity and tenant 1,268, the platform and scripts 614, Phase 2's gate 819, Phase 3's 2,017 and its one corrected row. One whole run on one commit follows at the end of the phase.

### five jobs in one merge — three module engineers, the platform engineer, the tester — Jobs completed

Merged in 3ae12652. Each job had three independent reviews on its own branch.

| Job | Commits | What the reviews changed |
|---|---|---|
| M3b2, a leaver's work entered again | 0e10998f, cbca68a9 | A move's old job is decided under its lock, now tested by a race |
| M3d, late hours | 491b73ca, bf591505, a90f0bfb, 251aca37, ff5c92fd | The CEO also sees records declined for the same time (Phase 3 1.1.4); the race test used one CEO twice and proved nothing: now two people |
| M3e, corrections on top | dba575f6, 32838fdd, e547da81, d0c719e2 | Impossible and future dates refused; at most 100 for one item |
| M4a, closing a job | ea5a39c7, 20878728, b7e0b685, 055b58f2, 6d8be706 | No fault in the product; stronger tests |
| M4b, advice and counts | e1e431c0, f7b24c25, 06806fad, c7a2aa5f | One helper for "jobs I manage"; flags proved through the real reads |

**Reviews of the whole phase** (three reviewers on 9c33fee7: the owner's answers end to end; security; races, speed and order). No must-fix in the product. What they changed is plan v0.14.6 and two further jobs: R1 (four behaviours) and R2 (each rule written once). They also found that the stress run G4-72 let one CEO send both commands that should meet, and one worker all the intake, so it proved little. It is rewritten.

**PM's rulings.** At most 100 corrections of one item. A cost sent in time and moved to its right job meets no grace period. A manager's access to a leaver's photos ends with the job. A rejected cost whose correction waits on another job counts as corrected when the first job closes.

**Found by the PM's runs.** Mistakes in the tests only: G4-110 used up a worker's daily limit for the rows after it, and expected an order of two events of one unit; a manager put on a job as a worker.

**Mutations.** M3b2 16 of 16 red, M3d all red, M4a 12 of 13 red; the survivor (confirmed ids compared in their own case) has a test in 60e0669c.

**PM check.** On 3995e247, merged unchanged: check, boundary scan (871 files), 2,356 unit tests; Phase 3's gate 2,019 and Phase 2's 819 passed; the two changed database files 69. On 9c33fee7, the same product code: Phase 4's gate 735, the database files of the Review Centre 370 of 371 (the one corrected since) and of Operational 503. Build and unit again on 3ae12652.

### after the reviews of the whole (R1, R2, gate-r) — two module engineers, a tester — Jobs completed

Merged in c98771b3. Three independent reviews each; no fault in the product in any of them.

| Job | Commits | What it does | What the reviews changed |
|---|---|---|---|
| R1 | 0c2fe1bb, 1f0e76cc, 200449b1 | A cost sent in time and moved to its right job meets no grace period; the sender of a re-entry reads its files only while they may review it; the closing preview shows shifts in progress; each entry of a chain says how many corrections it has | One read less for each file opened; an untested condition removed |
| R2 | 51216422, 3eb08560, fee27cfb, e8db2edf, 88e3151c | No change of behaviour: each rule in one place, the check of the effects port's answers in its own file, dead code out, migration 0047 drops an index no query used | Three more copies of the rule for a finished job; wrong answers of the port that no test refused |
| gate-r | dd843604, 77ce9fdc, 37b1bbbe, 69664d18 | G4-72 rewritten: two CEOs, two managers, two workers, every command, and two meetings held until PostgreSQL shows the second command waiting; rows for R1 | A row that listed only running shifts could not tell them from ended ones; the CEO opens an item before reading its files |

**PM check.** On the joined version before the last small edits (feaf386a): Phase 4's gate 740. On 11e19daf: the database files of the Review Centre 376. On 88e3151c, merged unchanged: check, build, boundary scan (873 files), 2,363 unit tests; `db:generate` finds no difference. The whole run follows on c98771b3.
