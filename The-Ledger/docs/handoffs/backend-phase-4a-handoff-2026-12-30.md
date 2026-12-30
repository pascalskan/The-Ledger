# BACKEND PHASE 4a — INVENTORY & ASSET

## Handoff Document

Date: December 30, 2026
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-4a-inventory-asset.md` v1.0.3 (approved by the owner on December 30, 2026 with the answers D-43 to D-46)
Record of every job, review and ruling: `docs/backend/merge-log/PHASE-4a.md`
Author: main session as Project Manager; built by module and test engineer subagents

---

# 1. SUMMARY

Phase 4a adds what the company owns: stock that is used up, and equipment that comes back.

- **Stock.** Items, places to keep them (depots, vans, stores at a site) and how much is where. Goods come in as a receipt, move between places, are used on a job or are written off. A count changes only through one of these, each with a name and a time. There is no stock count screen: extra stock goes in as a receipt (D-44).
- **Missing stock.** A manager can ask to write it off. Nothing changes until the CEO approves (D-44).
- **Equipment.** Each piece has a cost, a place or a holder, and a history. A manager may add a piece and set its cost; both wait for the CEO (D-43). It can be given to a job, a person or a site, sent for repair and retired.
- **Whose store.** A manager cannot move stock into or out of a store at another manager's site. They can take back equipment left on a finished job or held by a person, and send broken items for repair, with their name recorded (D-45).
- **Reports name real things.** A worker picks the item or the machine from the catalogue. An unknown, discontinued or retired one is refused.
- **Closing a job.** Equipment still on it is on the list the CEO confirms (D-39).
- **Approved use leaves the count.** The code is built and tested here. It is **switched on in Phase 5**, together with the money records: until then approving still answers `503`, so no count falls through a report.

This phase also holds the Phase 4 amendment that Phase 5 starts from: pay follows the hours worked, not the billable hours (D-47), and a manager or the CEO can add a cost to a job directly (D-48).

Size: 143 files added and 80 changed under `server/` and `migrations/`; `server/modules/inventory/` holds 81 of the new ones. No package was installed.

# 2. PARTS

| Part | What | Jobs |
|---|---|---|
| 4a.1 | Stock: items, places, movements, write-off requests | P1, M1a, M1b, M1c |
| 4a.2 | Equipment: costs, holders, repair, requests; equipment when a job closes | M2a, M2b, M2c |
| 4a.3 | Reports use the real catalogue; the price frozen at approval; which store | M3 |
| 4a.4 | Approved use leaves the count; use nobody applied | M4 |
| Phase 4 amendment | Pay by hours worked, direct costs | A1 |
| Gate | Rows G4a-01 to 98 but the few that belong to Phase 5 | T0a, T0, T0b, G1 to G4 |
| After the reviews of the whole | Names and total stock in answers, order of lists, clearer refusals | closing points |

Each code job was read by the Project Manager and two independent reviewers. Two more read the finished whole: rules and security; use and upkeep. A last one read what was changed after them.

# 3. FILES CREATED

- `server/modules/inventory/**`: domain, application, infrastructure and API layers. `index.ts` is the public surface; `domain/access-policy.ts` alone says who may do what, so that a rule can differ for a company later.
- `server/tests/gate/phase-4a-inventory/**`, `server/tests/support/phase4a/**`.
- `migrations/0048_inventory_tables.sql` to `0051_…`, `0054_…` to `0057_…` (inventory); `0052_…`, `0053_…` (the amendment), `0058_review_usage_keys.sql`.

# 4. FILES MODIFIED

- `server/modules/review_centre/**`: the amendment, the catalogue port, the store named at approval, equipment at closing.
- `server/modules/operational/domain` (one file), `server/modules/registry.ts`.
- Gate files and helpers of Phases 3 and 4 that named what this phase changes.
- Nothing under `client/` or `tests/`, and nothing of the development server.

# 5. TESTS

| Project | End of Phase 4 | Now |
|---|---|---|
| Unit | 2,363 | 2,479 |
| Database | 2,268 | 2,407 |
| Gate | 4,755 | 5,086 |

Rules were broken on purpose in every part to show that a test notices; where none did, a test was added. The last planned one, the limit of 201 in G4a-58, was run on Phase 5's first merge and is noticed too.

# 6. VERIFICATION RESULTS

| Run | Commit | Result |
|---|---|---|
| Laptop, whole | 0268df47 | check passes; unit 2,479; database 2,407; gate 5,086 passed, 0 failed |
| **Replit, whole** (The-Ledger-main, test database only) | 0268df47 | unit 2,479, database 2,407, gate 5,086 passed, 2 expected fail, 13 skipped, 4 to do, none failed (December 30, 2026). A first run the same day gave no result: the Replit machine restarted partway |

In the gate, 2 tests are expected to fail, 13 are skipped and 4 are still to be written, all by plan. Two of the four are proved in the module's own tests instead (G4a-11 and 66). Playwright was not run again: no page, page test or development server file changed since its last run (979 passed, December 29, 2026).

# 7. DOCTRINE COMPLIANCE

- **Approval:** no report changes a count before a person approves it. A manager's write-off, new equipment and cost changes wait for the CEO. No automation approves.
- **Audit:** every change writes who, what, when, the previous and the new value in the same transaction.
- **Job Attribution:** use of stock or equipment always names a job, a person and the report.
- **Financial Integrity:** this phase holds what things cost. It makes no cost on a job; Phase 5 does.
- **RBAC:** workers and clients see no cost and no count; a worker sees only the names to pick from. A manager sees unit costs, as their work needs, and may not see how another manager's job used an item.

# 8. OUTSTANDING WORK

## 8.1 What the Project Manager decided on top of the owner's answers

1. A CEO sees a second write-off of the same stock beside the first. It is shown, not blocked.
2. An equipment cost request that is out of date, because the cost changed meanwhile, cannot be approved; the CEO is told to decline it.
3. The reason for declining a request stays on the request, and is not in the permanent history.
4. That the CEO decides is enforced by the application, not by the database (D-43 asks for one place for the rules).
5. The history of an item names who used it and on which job. A manager of another job does not see those two.
6. The histories show the newest first; waiting requests the oldest first, as a queue.

## 8.2 Known limits

- A manager is told that they may not use a store only when they name it at approval, not before.
- Stock can go below zero, because goods are used before their receipt is typed in. Such places are listed for attention.
- Goods written off while a report that used them waits are taken off twice, once for each. The CEO sees recent write-offs beside a request.
- Late use at a place that was closed or filled again meanwhile may give one warning too many.

## 8.3 Obligations carried to later phases

- **Phase 5:** switches on that approved use leaves the count; corrections put stock back (this plan's §4.16).
- **Phase 7:** notifications of low stock and waiting requests.
- **Phase 9:** runs the check for use that was approved but never applied.
- **Track F:** the screens. No unit cost for a worker anywhere; say beforehand which stores a manager may use, if possible.

# 9. RECOMMENDED NEXT STEPS

Phase 5, which is being built now and is reported to the owner together with this phase.
