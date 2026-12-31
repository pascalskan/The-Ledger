# BACKEND PHASE 6 — ACCOUNTING INTEGRATION (PARTS 6.1 TO 6.3)

## Handoff Document

Date: December 31, 2026
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-6-accounting-integration.md` v1.0.6 (approved by the owner on December 31, 2026 with the answers D-52 and D-53)
Record of every job, review and ruling: `docs/backend/merge-log/PHASE-6.md`
Author: main session as Project Manager; built by module, platform and test engineer subagents

---

# 1. SUMMARY

Phase 6 prepares approved costs for the company's accounting system and keeps track of what that system holds. **No real accounting system is connected.** Only a simulated one exists, and it works on test databases alone.

- **A waiting list.** Every approved expense joins it by itself. A repeated check finds what is new or corrected, so nothing depends on a message arriving. Hours are not sent (D-53).
- **Sending.** The CEO asks for one, some or all, or chooses automatic sending. It is off at the start.
- **Corrections.** A cost corrected after it was sent is listed and sent again as a change of the same entry, never as a second one.
- **Uncertain sends.** If the program stops or the connection breaks in the middle, The Ledger does not guess and does not send again. It asks the CEO what the accounting system holds. There are four answers, and "do not send" for costs that are typed in by hand.
- **CEO only.** Nobody else sees or does anything here.
- **One rule for the books:** the accounting system never changes a record in The Ledger.

Not built, as agreed: the comparison with the accounting system, its exceptions and financial controls (part 6.4). They come with the first real accounting system (D-52).

Size: 91 files added and 19 changed under `server/` and `migrations/`. No package was installed.

# 2. PARTS

| Part | What | Jobs |
|---|---|---|
| 6.1 | Periodic tasks in the worker; tables, triggers, two views for the worker; settings and providers | P1, M1, M2, M3a |
| 6.2 | The waiting list, its lists and summary; sending, retries, late answers | M3b, M4a |
| 6.3 | Corrections; asking, withdrawing, retrying; what the other books hold; do not send | M4a, M4b |
| Gate | Rows G6-01 to 49 and 60 to 63 | T0, G1, G2, G3 |

Each job was read by the Project Manager and independent reviewers. The last review read the joined module without knowing what the earlier ones had found.

# 3. FILES CREATED

- `server/modules/accounting/**`. `domain/state-machine.ts` holds every rule of the state tables in one function; `domain/access-policy.ts` alone says who may do what.
- `server/platform/tasks/**`: periodic tasks for any module.
- `server/tests/gate/phase-6-accounting/**`, `server/tests/support/phase6/**`.
- `migrations/0066_…` to `0070_…`. The next free number is 0071.

# 4. FILES MODIFIED

- `server/platform/`: the worker runs the tasks; the module registration names them.
- `server/modules/financial_normalization/index.ts`: three read functions for accounting. No rule of Phase 5 changed.
- `server/modules/registry.ts`, and tests that named the list of modules, schemas or tasks.
- Nothing under `client/` or `tests/`, and nothing of the development server.

# 5. TESTS

| Project | End of Phase 5 | Now |
|---|---|---|
| Unit | 2,556 | 2,925 |
| Database | 2,556 | 2,782 |
| Gate | 5,363 | 5,718 |

Rules were broken on purpose in every part to show that a test notices. The rows about sending end by counting what the simulated accounting system holds: the right amount, once.

# 6. VERIFICATION RESULTS

| Run | Commit | Result |
|---|---|---|
| Laptop, whole; the database tests again at 575dbc48 (one test changed) | abe0c17a | check ok; unit 2,925; database 2,782; gate 5,718 passed, 2 expected failures, 13 skipped, 5 to do; none failed |
| **Replit, all parts** (The-Ledger-main, test database only) | 575dbc48 | check, build and scan ok; unit 2,925; database 2,782; gate 5,718 passed, 2 expected failures, 13 skipped, 5 to do. Run in parts, one gate folder at a time, because the machine kept restarting. The database tests ran twice: one failure (a 401, see 8.4), then none |

Playwright was not run again: no page, page test or development server file changed since its last run (979 passed, December 29, 2026).

# 7. DOCTRINE COMPLIANCE

- **Approval:** only approved records reach the list. Automatic sending is a choice the CEO makes, and it approves nothing.
- **Audit:** every setting, request, send, answer and correction writes who, what, when, the previous and the new value in the same transaction. An answer a person typed never reads as "sent".
- **Job Attribution:** each send names the job of its record.
- **Financial Integrity:** the worker reads two views of approved expenses and can write nothing in `financial`. The accounting system only consumes.
- **RBAC:** CEO only, asked again just before each send for the person who asked for it.

# 8. OUTSTANDING WORK

## 8.1 What the Project Manager decided on top of the owner's answers

1. When nobody knows whether a send arrived, the CEO answers. The Ledger never looks for itself, also not later when the provider's late answer contradicts the CEO: it then flags the cost.
2. An answer counts only if the record is still as the CEO saw it. Otherwise they are asked to look again.
3. "The books are unchanged" is offered only while that can still be true, and only when no other send of the same cost is in question.
4. A cost that had stopped after failed tries and is corrected later is not sent under an old request. The CEO asks again.
5. When a second request names a cost that an open request already names, it takes the cost over.
6. When the default system changes, costs that the old one already holds stay with it, with their corrections.
7. Only approved expenses from the start date on are sent; costs from before are listed as not needed.
8. A refused send is tried again at most five times. A provider's own words are never stored or logged, only a short code.

## 8.2 Known limits

- One provider that hangs costs one send in each run of the sender.
- An expense that is approved but saved more than 15 minutes late, or whose reading failed for longer than that, is found by the full check, which goes round all expenses, 500 a minute (100,000 take about three and a half hours).
- A list of 100,000 old expenses takes about two and a half hours to fill the first time. New ones are not held up.
- A supplier's name and the receipt are not sent. The entry carries the job, amount, date and category.
- A list of requests keeps one open that still has a stopped cost under it, until that cost is settled.

## 8.3 Obligations carried to later phases

- **The job that connects the first real accounting system:** its adapter, where its keys live, part 6.4, and the check that it recognises a repeated send by our reference or key.
- **Phase 7:** notifications of failed and uncertain sends.
- **Phase 9:** the host must give the worker more than 60 seconds to stop. A periodic task that hangs blocks the other tasks until a restart (the events go on): watch for it. Erasing the two free texts on request.
- **Track F:** the screens. Send back `version`, `sequence` and `attemptId` as shown; on `RECORD_CHANGED` load the record again. Say "recorded by hand", not "sent", where that is so.

## 8.4 For the owner

Settled the same day, left to the Project Manager: D-54 (Xero for now), D-55 (5 seconds) and D-56 (both lines).

- Which accounting system comes first.
- **A signed-in person can, very rarely, be told to sign in again** when the server's clock steps back a moment after their pass was issued. Seen once in a test on Replit; the cause is inferred, not observed. It would be likelier with several servers. The approved rule (Phase 0, R2-14) allows no difference at all. Recommended: allow a few seconds for a pass that looks issued in the future, and keep the expiry strict. Best decided before anyone can sign in.
- Two lines of the canonical context are older than D-52 and D-53 and were left alone: "Entity mapping (which entities sync to which providers)" could read "Which records are sent (approved expenses only)", and "Being reviewed by assigned user" could read "Being reviewed by the CEO".

# 9. RECOMMENDED NEXT STEPS

By the roadmap: Phase 6a (client portal) or 6b (financial intelligence), each with its plan first for the owner's approval. Settled the same day: 6a first, because 6b needs invoices (D-58). Track F, the switch of the screens to this backend, may start too; signing in needs the e-mail service first.
