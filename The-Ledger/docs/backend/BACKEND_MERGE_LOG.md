# THE LEDGER — BACKEND MERGE LOG

Maintained by: the Project Manager (main session)
Branch: `backend` (GitHub) — the "main" of the theoretical GitHub
Process: `docs/backend/BACKEND_AGENT_ROSTER.md` (v1.1), The Job Lifecycle

---

## PURPOSE

This is the record of the theoretical GitHub. Every job assigned to a subagent, every commit the PM checked, every review round, every merge into `backend` and every notification sent is written here. Every agent reads it at the start of a job, so later agents know what earlier agents built.

Only the PM edits this file.

**Closed phases are archived.** This file keeps the job index for every phase and the full entries of phases that are not closed yet. The entries of a closed phase live in `merge-log/PHASE-<n>.md` (0 to 3 so far); agents open those only for an entry the PM points them to.

---

## JOB INDEX

| Job | Phase | Agent | Branch | Status | Merge SHA |
|---|---|---|---|---|---|
| phase-4-m3c (M3c) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-m3c | Merged — reviews complete | 476552eb |
| phase-4-m3b (M3b) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-m3b | Merged — reviews complete | 476552eb |
| platform-pool-busy (Phase 0 row 34) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/platform-pool-busy | Merged — reviews complete | 476552eb |
| phase-3-a5 (Phase 3's A5) | 4 Review Centre | backend-module-engineer (third instance) | agent/backend-module-engineer-3/phase-3-a5 | Merged — reviews complete | 476552eb |
| phase-4-m3a (M3a) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-m3a | Merged — reviews complete | 476552eb |
| phase-4-m2b2 (M2b2) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-m2b | Merged — reviews complete | 476552eb |
| phase-4-m2c (M2c) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-m2c | Merged — reviews complete | 476552eb |
| phase-4-m2b (M2b) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-m2b | Merged — reviews complete | 476552eb |
| phase-4-review-42a2 (M2a2) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-review-42a2 | Merged — reviews complete | 476552eb |
| phase-4-m2d (M2d, with Phase 3's A7) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-m2d | Merged — reviews complete | 476552eb |
| phase-3-a6 (Phase 3's A6 and A2) | 4 Review Centre | backend-module-engineer (third instance) | agent/backend-module-engineer-3/phase-3-a6 | Merged — reviews complete | 476552eb |
| phase-3-a4 (Phase 3's A4) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-3-a4 | Merged — reviews complete | 476552eb |
| gate rows G2a, 4.2, 4.3 (M3a, M3b, M3c), A2, A4 to A7 | 4 Review Centre | backend-test-engineer (two instances) | agent/backend-test-engineer/phase-4-gate-…, agent/backend-test-engineer-2/phase-3-gate-a5 | Merged — reviewed with the jobs they test | 476552eb |
| phase-4-review-42 (M2a) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-review-42 | Merged — reviews complete | bf6382e |
| phase-3-a3-a8 (Phase 3's A3 and A8) | 4 Review Centre | backend-module-engineer (third instance) | agent/backend-module-engineer-3/phase-3-a3-a8 | Merged — reviews complete | 7ca98ca |
| phase-4-answered-rules (M1d) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-answered-rules | Merged — reviews complete | f701f75 |
| phase-4-ceo-reentry (Phase 3's A1) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-ceo-reentry | Merged — reviews complete | 90e5937 |
| plans after D-32 to D-42 (Phase 3 v1.1.3, 4 v0.14.3, 4a v0.10.3, 5 v0.9.3) | 4 Review Centre | four backend-architects | agent/backend-architect/…-d32 | Merged — reviews complete; 4a and 5 stay drafts | dc13594 |
| phase-4-platform (P1) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-platform | Merged — reviews complete | 37e7d5c |
| phase-4-ports (P2) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-ports | Merged — reviews complete | 37e7d5c, 05c325a |
| phase-4-gate-t0 (T0) | 4 Review Centre | backend-test-engineer | agent/backend-test-engineer/phase-4-gate-prep | Merged | 0ee1059 |
| phase-4-review-41 (M1a, M1b, M1c) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-review-41 | Merged — reviews complete | 6347e45 |
| phase-4-gate-41 (G0, G1) | 4 Review Centre | backend-test-engineer | agent/backend-test-engineer/phase-4-gate-41 | Merged — reviewed | 6347e45 |
| phase-4-spec-v0.13 | 4 Review Centre | backend-architect | agent/backend-architect/phase-4-spec | Merged as a draft; ten questions for the owner in its §12 | a105470, 1d6ac54, 3d8fe20 |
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
| phase-3-operational-34 (M4) | 3 Operational | backend-module-engineer (second instance) | agent/backend-module-engineer/phase-3-operational-34 | Merged — reviews complete | cc7b69e |
| phase-3-gate-34 (G4) | 3 Operational | backend-test-engineer (second instance) | agent/backend-test-engineer-2/phase-3-gate-34 | Merged — reviewed | 0c9ef21 |
| phase-3-gate-closing | 3 Operational | backend-test-engineer | agent/backend-test-engineer/phase-3-gate-closing | Merged — reviewed | 3cb5392, 866a03c |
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
