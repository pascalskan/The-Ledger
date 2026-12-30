# BACKEND MERGE LOG — PHASE 5 (Financial Normalization), CLOSED

Archive of the closed Phase 5 jobs, moved word for word out of `../BACKEND_MERGE_LOG.md`, which holds the job index and every open entry.
Open it only for a job, ruling or commit you were pointed to. Only the PM edits it. The entries that also concern other phases stay in the open log.

---

### Phase 5 as a whole: last runs — December 30, 2026

| Run | Result |
|---|---|
| Laptop, whole, 44329a1a (all parts, before the closing points) | check; unit 2,556; db 2,554; gate 5,363 passed, 0 failed, 2 expected fail, 13 skipped, 5 todo |
| Laptop, whole, 1700beb8 | check; unit 2,556; db 2,556; gate 5,363 passed, 0 failed, 2 expected fail, 13 skipped, 5 todo |
| Replit, whole (The-Ledger-main, `ledger_test`), 1700beb8 | unit 2,556, database 2,556, gate 5,363 passed, 2 expected fail, 13 skipped, 5 to do, none failed (December 30, 2026) |

Playwright was not run again: nothing under `client/` or `tests/` and no development server file changed since c98771b3.

### Phase 5: what the reviews and runs found

Three rounds each (the Project Manager's reading and two independent reviewers); what changed code or tests:

- **Approval and records (M1, M2, M3), gates T0, G1 to G3:** merged as 43320a97, f375140d, 25e03058, 8ccce6f4. A database test had invented an equipment record and was refused by the new key of 0063; it now uses a real one (48dd958c).
- **Corrections (M4a, M4b, M4c), gate G4:** nothing in the code had to be fixed in the second review. Two module tests of races had the same person on both sides, so the lock they were about was never reached; now two people (c4a8b40c). Taking out the lock on the request goes unnoticed, because the record's lock always comes first.
- **Payroll (M5), gate G5:** nothing had to be fixed. Small points in 8072eabd: an export's own sentence when the selection has changed, a lighter header read at a download, and tests for the repeat check. `lockAndConfirm` in the export's writing unit was not proved by the module's tests; G5-63 proves it.
- **Two database tests failed in one full run (433c9030):** `applied-usage.db.test.ts` delivered every event of the files before it inside its first test, and passed 30 seconds. It took 31 seconds behind the others and 9 alone; with an empty queue at its start (`clearOutbox`, d7ee7f9d), 8 behind the others.
- **The whole phase, two reviewers (rules and security; use and upkeep):** nothing that had to be fixed. The list of requests names the job and the worker, and three copies of one join became one (f5f119c7).
- **Speed:** the totals check summed a worker's entries again for each entry: 2,000 entries held the locks 1.2 seconds, 4,000 held them 3.8. Migration 0065 asks once per statement: 0.5 and 1.0; 20,000 entries of 200 workers take about 5, most of it the entries' own trigger and keys, accepted. The list of 36 exports over 140,000 entries: 1.3 to 0.64 seconds. The PM had assumed that hours above a shift need a correction; the engineer showed that a resubmitted timesheet can have them (D-33), so every entry is still looked at.
- **The closing points, one reviewer:** nothing wrong. Not tested, but relied on: a check fired inside a rolled-back savepoint is asked again, and 0065 on a database that already holds exports.
- **G5-66** asked for a CEO's context with causation, which cannot be made: only system work carries it. The row uses a subscriber's context caused by the CEO.

---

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
