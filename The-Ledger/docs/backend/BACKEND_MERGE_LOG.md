# THE LEDGER — BACKEND MERGE LOG

Maintained by: the Project Manager (main session)
Branch: `backend` (GitHub) — the "main" of the theoretical GitHub
Process: `docs/backend/BACKEND_AGENT_ROSTER.md` (v1.1), The Job Lifecycle

---

## PURPOSE

This is the record of the theoretical GitHub. Every job assigned to a subagent, every commit the PM checked, every review round, every merge into `backend` and every notification sent is written here. Every agent reads it at the start of a job, so later agents know what earlier agents built.

Only the PM edits this file.

**Closed phases are archived.** This file keeps the job index for every phase and the full entries of phases that are not closed yet. The entries of a closed phase live in `merge-log/PHASE-<n>.md` (0 to 4 so far); agents open those only for an entry the PM points them to.

---

## JOB INDEX

| Job | Phase | Agent | Branch | Status | Merge SHA |
|---|---|---|---|---|---|
| phase-5-financial-1 (P, M1) | 5 Financial Normalization | backend-module-engineer | agent/backend-module-engineer/phase-5-financial-1 | In review | |
| phase-4a-inventory-4 (M4) | 4a Inventory & Asset | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4a-inventory-4 | Merged, reviews complete; its gate job G4 open | ebd6c87c |
| phase-4a-inventory-3 (M3) | 4a Inventory & Asset | backend-module-engineer | agent/backend-module-engineer/phase-4a-inventory-3 | Merged, reviews complete; its gate job G3 open | 548d2524 |
| phase-4a gate job G2, and M2c | 4a Inventory & Asset | backend-test-engineer (second instance); backend-module-engineer (second instance) | agent/backend-test-engineer-2/phase-4a-gate-2; agent/backend-module-engineer-2/phase-4a-inventory-2 | Merged, reviews complete | 7fe66d2a, a6ce7dfe |
| phase-4a-gate-prep (T0a, T0) | 4a Inventory & Asset | backend-test-engineer | agent/backend-test-engineer/phase-4a-gate-prep | Merged (T0 with M3) | 32f1fb21, 08bb0a7f |
| phase-4a-gate-41 (T0b, G1) | 4a Inventory & Asset | backend-test-engineer (second instance) | agent/backend-test-engineer-2/phase-4a-gate-41 | Merged | 167f429c, 2ab080ec |
| phase-4a-inventory-2 (M2a, M2b) | 4a Inventory & Asset | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4a-inventory-2 | Merged, reviews complete | 56007d18 |
| phase-4-amend (A1) with its gate (A1-G) | 4 Review Centre | backend-module-engineer, backend-test-engineer | agent/backend-module-engineer/phase-4-amend, agent/backend-test-engineer/phase-4-amend-gate | Merged, reviews complete | 3106efd9 |
| phase-4a-inventory-1 (P1, M1a, M1b, M1c) | 4a Inventory & Asset | backend-module-engineer | agent/backend-module-engineer/phase-4a-inventory-1 | Merged, reviews complete | 7583d99d |
| plans after D-43 to D-51 (4a v1.0, 5 v1.0, 4 v0.15.0, 3 v1.1.6) | 4a and 5 | three backend-architects | agent/backend-architect/phase-{4a,5,4}-amend-d43 | Merged, approved by the owner December 30, 2026; reviews complete | 016bcedc, c6fb208c, 48102b11 |
| plans compared with the built Phase 4 (4a v0.11, 5 v0.10) | 4a and 5 | Project Manager | — | Documents only; both stay drafts | b304300c |
| after the reviews of the whole (R1, R2, gate-r) | 4 Review Centre | two backend-module-engineers, backend-test-engineer | agent/backend-module-engineer/phase-4-r1, agent/backend-module-engineer-2/phase-4-r2, agent/backend-test-engineer/phase-4-gate-r | Merged — reviews complete | c98771b3 |
| phase-4-m4b (M4b) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-m4b | Merged — reviews complete | 3ae12652 |
| phase-4-m4a (M4a) | 4 Review Centre | backend-module-engineer (third instance) | agent/backend-module-engineer-3/phase-4-m4a | Merged — reviews complete | 3ae12652 |
| phase-4-m3e (M3e) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-m3e | Merged — reviews complete | 3ae12652 |
| phase-4-m3d (M3d) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-m3d | Merged — reviews complete | 3ae12652 |
| phase-4-m3b2 (M3b2) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-m3b2 | Merged — reviews complete | 3ae12652 |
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

### phases 3, 4, 4a and 5, D-22 and D-23 — backend-architect — Merged as drafts, December 26, 2026

Drafts: Phase 3 v0.9.3 (e292ae6), Phase 4 v0.9.5 (7d8d282), Phase 4a v0.7.3 (e5729b0), Phase 5 v0.7.7 (2d3f448). Documents only. Their owner questions stay open in each §12.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | Correctness | 2 major: hours typed in by a manager got round every limit; a gate row contradicted the new overlap rule. 9 minor | Corrected |
| 2 | Security and doctrine | 1 major: a manager could alone confirm paying twice for hours they had typed. 6 minor | Corrected |
| 3 | Efficiency, wording, agreement | 5 major: warnings not buildable in order and simplified (worked out when read); an overrunning job left the worker's Today list; an untrue owner sentence; an empty notice shown to a PM. The fifth (corrections with moved times) was wrong: a correction has no field for times, checked by the PM in Phase 5 §3.4. 7 minor | Corrected; the PM read the text |

PM numbers and rulings: BACKEND_OPEN_DECISIONS.md, D-22 and D-23. These rounds cover the D-22 and D-23 changes, and round 3 of the D-18 to D-21 changes covered agreement only: one of the two rounds then owed on those was done on December 27, 2026 (below); **one is still owed before each phase is approved.**
Known limit for the owner when Phase 4 and 5 are approved: hours claimed above a shift's own length are shown to the approver, not compared with other shifts.

### Phase 4a parts 1 and 2, and the Phase 4 amendment: what the reviews found

Three rounds each (the Project Manager's reading and two independent reviewers); findings that changed code:

- **Stock (M1):** six findings, fixed in dcf3deeb. Full run at 167f429c: unit 2,416, database 2,314, gate 4,755, none failed.
- **Amendment (A1):** nothing that had to be fixed; small points in 21ba846c. The tester's eight deliberate breaks were all caught. Full run at 3106efd9: unit 2,426, database 2,335, gate 4,825, none failed.
- **Equipment (M2a, M2b):** 8eca9e10 (the holder read again under the asset's lock, the job on a status change, the policy asked when a finished job's equipment is taken over, races and triggers tested) and fed4470f. **The asset type list had been invented: five of its seven codes were not those of ASSET_DOMAIN.** Two reviewers and the Project Manager missed it; the tester found it. Since then engineers copy code lists from `docs/domain/`, reviewers compare them, and the gate pins them.
- **Equipment when a job closes (M2c) and gate G2:** nothing in the code had to be fixed. One push went out after a full run whose result had not been read: one gate row, out of date, was red (G4a-11 pinned an empty port list). Fixed in dbf89a0c; pushes now go only through a script that reads all four results. Full run at 8eb1422f: unit 2,439, database 2,374, gate 5,020, none failed.
- **Reports use real stock (M3):** nothing in the code had to be fixed; stricter tests and one list of usable equipment in 548d2524.
- **Approved usage leaves the count (M4):** nothing in the code had to be fixed. History now names who used an item and the job (plan 6.3), hidden from a manager of another job; in ebd6c87c.
- **The shared test database was blocked from 05:32 to 06:30 on December 30** by a session left open by a test run that had hit its time limit. The lock script now ends leftover sessions when a run takes the lock; runs of that hour were repeated.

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

### plans 4a and 5 against the built Phase 4 — Project Manager — December 29, 2026

The review round owed since D-18 to D-21. Three independent Sonnet reviewers, read only; no test, build or SQL was run. The PM checked the main findings in the code, made the corrections, and two of the reviewers read them again.

| Review | Found | Answered in |
|---|---|---|
| Phase 5 against the code | 1 blocker: the only-CEO check would refuse most corrections of a re-entry. 3 major: module tests and a module list that break, unlisted; audit object names differ from those built. 4 minor | Phase 5 §1.5, §4.3, §8, §11.2 |
| Phase 5, money and authority | No blocker. 3 major: hours above the shift compared with nothing; a cancelled cost put back beside its replacement; the pay file's columns changed against D-09 without asking. 8 minor | §4.7, §4.9, §12 (OQ5-24, OQ5-25), G5-80, G5-81 |
| Phase 4a against the code and Phase 5 | 1 blocker: Phase 3 gate tests that break, unlisted. 4 major: module tests, 4a tests that Phase 5 breaks, an owner question that hid a departure from D-25, goods written off while a report waits. 6 minor | 4a §4.4, §4.6, §4.10, §11, §12 |
| The corrections, read again (two) | No blocker. Gaps in the new texts and in five gate rows, corrected. One point was wrong (a manager who is the only CEO: the built check already answers yes), shown by the other reviewer in the code. **The last corrections were read by the PM only** | both |

PM rulings: 4a stays before 5 (5 could go first without stock and equipment, at the price of more work, and no company uses the system yet). Hours above the shift are marked, not blocked. Goods written off while a report waits stay a stated limit.
