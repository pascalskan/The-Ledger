# BACKEND PHASE 5 — FINANCIAL NORMALIZATION

## Handoff Document

Date: December 30, 2026
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-5-financial-normalization.md` (approved by the owner on December 30, 2026 with the answers D-47 to D-51)
Record of every job, review and ruling: `docs/backend/merge-log/PHASE-5.md`
Author: main session as Project Manager; built by module and test engineer subagents

---

# 1. SUMMARY

Phase 5 turns what a person approved into money records that cannot be changed, only corrected. **With it, approving works:** until now the Review Centre answered "not yet".

- **Approval makes the records**, in the same step: approved hours become a labour cost, a cost becomes an expense (and a client charge if it is billable), a report's stock and equipment become a cost each. If any part fails, nothing is approved. The stock count follows (Phase 4a).
- **Pay follows the hours worked** (D-47). Billable hours are recorded and change no figure.
- **Direct costs** (D-48). A manager or the CEO adds a cost to a job without a worker's report, with a reason. A manager's waits for the CEO.
- **Job totals.** Labour, expenses, materials, equipment, and what is marked to charge the client. The job's manager sees them in full (D-50), never one person's rate. No margin until invoicing is designed (D-51).
- **Corrections.** A record is never edited. A manager or the CEO asks to change or cancel it, with a reason; the CEO decides. The first record, every correction and who decided stay readable. The stock count follows a correction.
- **The client charge stands by itself** (D-49). When it no longer matches its cost, the CEO is warned, and may change it by hand.
- **Pay file.** The CEO exports everything approved and not yet exported up to a date, after giving their password and an authenticator code. Each entry is exported once. A correction made later is flagged, not sent again. Each download is in the history.

Size: about 120 files added and 53 changed under `server/` and `migrations/`; `server/modules/financial_normalization/` holds 61 of the new ones. No package was installed.

# 2. PARTS

| Part | What | Jobs |
|---|---|---|
| 5.1 | Tables, grants, and the rules the database keeps itself | P, M1 |
| 5.2 | Approval makes the records; approved use leaves the stock count | M2 |
| 5.3 | Reading records, job totals, what was not applied | M3 |
| 5.4 | Corrections, and the stock count that follows them; a job closed with a correction waiting | M4a, M4b, M4c |
| 5.5 | Pay file | M5 |
| Gate | Rows G5-01 to G5-83, and those of Phase 4a that waited for this phase | T0, G1 to G5 |
| After the reviews of the whole | Job and worker on the list of requests; quicker totals check and list of exports | closing points |

Each code job was read by the Project Manager and two independent reviewers. Two more read the finished whole: rules and security; use and upkeep. A last one read what was changed after them.

# 3. FILES CREATED

- `server/modules/financial_normalization/**`: domain, application, infrastructure and API layers. `index.ts` is the public surface. `domain/access-policy.ts` says who may do what; the few places that hold a part of such a rule elsewhere are listed in the plan's §4.3.
- `server/tests/gate/phase-5-financial-normalization/**`, `server/tests/support/phase5/**`.
- `migrations/0059_financial_tables.sql` to `0062_…`, `0063_financial_usage_keys.sql`, `0064_inventory_correction.sql`, `0065_payroll_totals_once.sql`.

# 4. FILES MODIFIED

- `server/modules/review_centre/**`: the approval calls this module; overlapping hours and matching costs offered to it; corrections waiting when a job closes.
- `server/modules/inventory/**`: approved use and corrections change the count; both are switched on.
- `server/modules/registry.ts`; one file of `server/modules/operational`.
- `server/platform/testing/**`: `clearOutbox`, for tests that run the worker until nothing waits.
- Gate files and helpers of earlier phases that named what this phase changes.
- Nothing under `client/` or `tests/`, and nothing of the development server.

# 5. TESTS

| Project | End of Phase 4a | Now |
|---|---|---|
| Unit | 2,479 | 2,556 |
| Database | 2,407 | 2,556 |
| Gate | 5,086 | 5,363 |

Rules were broken on purpose in every part to show that a test notices; where none did, a test was added.

# 6. VERIFICATION RESULTS

| Run | Commit | Result |
|---|---|---|
| Laptop, whole | 1700beb8 | check passes; unit 2,556; database 2,556; gate 5,363 passed, 0 failed |
| **Replit, whole** (The-Ledger-main, test database only) | 1700beb8 | unit 2,556, database 2,556, gate 5,363 passed, 2 expected fail, 13 skipped, 5 to do, none failed (December 30, 2026) |

In the gate, 2 tests are expected to fail, 13 are skipped and 5 are marked "to do", all by plan. Two of the five are commands the Project Manager runs (check, build and unit tests); three are proved in the modules' own tests, since the gate has no way in (G4a-11, G4a-66, G5-78). Playwright was not run again: no page, page test or development server file changed since its last run (979 passed, December 29, 2026).

One full run had two failures in the database tests. The cause was in the test: a file delivered every event that earlier files had left before its own first test began, and passed its time limit. It now starts with an empty queue.

# 7. DOCTRINE COMPLIANCE

- **Approval:** a money record can only be written inside an approval a person gives; the database refuses any other. Corrections are decided by the CEO. No automation approves.
- **Audit:** every approval, request, decision, export and download writes who, what, when, the previous and the new value in the same transaction.
- **Job Attribution:** every record belongs to a job and to the approval it came from.
- **Financial Integrity:** records cannot be edited or deleted, by the database's own rules. A correction is a new row.
- **RBAC:** workers and clients reach nothing here. A manager reaches the records of jobs they manage now, and here never a pay rate, one person's pay or a pay file. On a timesheet they check in the Review Centre they still see its rate (D-26, D-32).

# 8. OUTSTANDING WORK

## 8.1 What the Project Manager decided on top of the owner's answers

1. In a company with one CEO, a direct cost that CEO added can be corrected only when the job's manager asks. The client charge they may correct alone.
2. The warning that a charge no longer matches its cost stays while the two differ, also when the CEO meant it.
3. If a correction raises the hours worked and the billable hours were equal to them, the billable hours rise too, unless the request says otherwise.
4. A rejected or withdrawn cost that is added again as a direct cost is flagged to whoever decides.
5. A unit cost or an equipment rate may be corrected to £0; hours, quantities and amounts may not (cancel the record instead).
6. A reason the CEO types on a correction can be read by the job's manager.
7. An approval that would have to name more than 1,500 overlapping shifts or matching costs is refused.
8. The pay file has no invisible mark at its start for Excel. Accented names may look wrong if it is opened by double click; importing it is right.
9. That the CEO decides is enforced by the application, not by the database, as in Phase 4a.
10. The background worker can no longer read the permanent history; it never needed to.
11. If overlapping hours or a matching cost that the CEO confirms were cancelled meanwhile, the approval is refused and the CEO looks again.
12. The CEO's own direct cost counts at once without a receipt. With one it waits for the CEO to confirm it; if the file never comes, a reason is needed above £25.
13. A correction request tells a manager when a value in it is hidden from them. When a company hides unit costs from managers, the amounts made from them are hidden too.

## 8.2 Known limits

- If the background worker is down, records are made but the stock count waits. What waits longer than 15 minutes is listed. An event that was given up is listed too, but there is **no tool yet to send it again**.
- Making a pay file takes about a second for 4,000 entries and five for 20,000. A very large first one can be made in parts, by an earlier end date.
- "Nobody corrects their own" compares accounts, not people.
- A job closed or a place refilled meanwhile may give one stock warning too many.
- Checked by reading only, not by a test: migrations 0063 to 0065 on a database that already holds data (none does yet), and a totals check asked for inside a rolled-back savepoint.

## 8.3 Obligations carried to later phases

- **D-07:** revenue, margin, invoices, quotes and credit notes.
- **Phase 6:** the accounting sync reads these records and never writes them.
- **Phase 7:** notifications of waiting requests, decisions and warnings.
- **Phase 9:** runs the checks for use and corrections that were not applied; **a tool and written steps to send a given-up event again**.
- **Track F, the screens** (plan §10 and §4.15): send the figures of the first page when an export is made, and start again if a later page differs; repeat a lost export with the same id, without asking for a new code; read `status`, not `inclusionStatus`, for a cancelled client charge; follow the lists of what was not applied to their end; design the screens for corrections and charge warnings, which the prototype does not have.

# 9. RECOMMENDED NEXT STEPS

Phase 6 (accounting synchronization), as the roadmap orders: its plan first, for the owner's approval. Track F, the switch of the screens from mock data to this backend, may start after this gate too; signing in needs the e-mail service first.
