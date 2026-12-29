# BACKEND PHASE 4 — REVIEW CENTRE

## Handoff Document

Date: December 29, 2026
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-4-review-centre.md` v0.14.6 (approved by the owner on December 28, 2026 with the answers D-32 to D-42)
Record of every commit, review round and ruling: `docs/backend/merge-log/PHASE-4.md`
Parts 4.0 and 4.1 have their own handoff: `docs/handoffs/backend-phase-4-part-1-handoff-2026-12-28.md`
Author: main session as Project Manager; built by module, platform and test engineer subagents

---

# 1. SUMMARY

Phase 4 adds the place where a person decides about work before it can become money.

- **Workers send** reports, costs, problems and photos, also after having been offline. A finished shift makes its own timesheet. A rejected item can be corrected and sent again.
- **Managers and the CEO decide.** Each sees a queue of what they may check, opens an item, and approves or rejects it. Nobody decides about their own work. A manager may decide about hours they typed in, with a warning that is recorded (D-32).
- **Leavers.** Someone taken off a job can still send costs and problems for some days, 3 unless the manager sets another number (D-34). The CEO or the job's manager can enter a leaver's rejected cost or report again (D-36).
- **Late costs** for a finished job wait for a decision (D-35). Late hours stay with the CEO (D-27).
- **Corrections on top.** A decided item stays locked. The CEO or the job's manager can add a correction with who, when and why (D-36).
- **Closing a job.** The CEO sees everything unfinished on it and confirms all of it. A serious problem nobody has acknowledged blocks closing and cancelling (D-39, D-40).
- **Limits and warnings.** Daily and weekly limits for each person, which the CEO can lift with password and code (D-41), and warnings about unusual activity.

**Nothing can be approved yet.** An approval answers `503` and writes nothing until the money records of Phase 5 exist. Rejecting works. Until then a job with something waiting can only be closed after that item is rejected or withdrawn.

Size: 220 files added and 109 changed under `server/` and `migrations/`; `server/modules/review_centre/` holds 141 of the new files. No package was installed.

# 2. PARTS

| Part | What | Jobs |
|---|---|---|
| 4.0, 4.1 | Files, calls between modules, a timesheet from every shift | P1, P2, T0, M1a, M1b, M1c |
| 4.2 | Reports, costs, problems, files, limits | M1d, M2a, M2a2, M2b, M2b2, M2c, M2d |
| 4.3 | Queue, decisions, corrections, leavers' work, late hours, corrections on top | M3a, M3b, M3b2, M3c, M3d, M3e |
| 4.4 | Closing a job, advice and counts | M4a, M4b |
| Phase 3 | What the owner's answers changed there | A1 to A8 |
| After the reviews of the whole | Four behaviours; each rule written once | R1, R2 |

Each job had at least three independent reviews. Three more reviewers read the finished whole: the owner's answers end to end; security; races, speed and order. They found nothing that had to be fixed in the product. Their smaller points are R1 and R2.

# 3. FILES CREATED

- `server/modules/review_centre/**`: domain, application, infrastructure and API layers. `index.ts` is the public surface.
- `server/platform/files/**`.
- `server/tests/gate/phase-4-review-centre/**`, `server/tests/support/phase4/**`.
- `migrations/0031_…` to `0047_review_drop_recorded_by_index.sql`.

# 4. FILES MODIFIED

- `server/modules/operational/**`: grace period, limit lifts, what closing and cancelling need, late hours.
- `server/modules/identity/**`: the CEO's password-and-code check for use by other modules.
- `server/modules/registry.ts`; `server/platform/registry/**`.
- `server/platform/errors/**`: a database with no free connection answers `503`, "busy, try again", not `500` (an amendment of the Phase 0 and 1 rules).
- Gate files and helpers of Phase 3 and one of Phase 2.
- Nothing under `client/` or `tests/`.

# 5. TESTS

| Project | End of Phase 3 | Now |
|---|---|---|
| Unit | 1,802 | 2,363 |
| Database | 1,821 | 2,268 |
| Gate | 3,917 | 4,755 |

Rules were broken on purpose to show that a test notices, in parts 4.0 and 4.1 and in M1d, A1, A8, M2a2, M2b, M2c, M3b2, M3d, M4a, R1 and R2. Where none did, a test was added. For M3e (corrections on top) nobody did this, and for the other jobs no run of it is recorded: there the reviewers judged by reading whether a test would notice.

The stress run (G4-72) lets two CEOs, two managers and two workers act on the same items at once, and proves from the database that they waited for each other.

# 6. VERIFICATION RESULTS

| Run | Commit | Result |
|---|---|---|
| Laptop, whole | c98771b3 | check, build and boundary scan (873 files) pass; unit 2,363; database 2,268; gate 4,755 passed, 0 failed |
| **Replit, whole** (The-Ledger-main, test database only) | c98771b3 | check, build and bundle scan pass; unit 2,363; database 2,268; gate 4,755 passed, 0 failed; 27 minutes. The two test roles' passwords were made in the Shell and cleared; the temporary checkout is removed; `heliumdb` is still empty |

In the gate, 2 tests are expected to fail, 13 are skipped and 2 are still to be written, all by plan: they belong to later phases or to one machine only. `db:generate` finds no difference between code and migrations.

Playwright on c98771b3 (laptop, frontend-only mode, December 29, 2026): 979 passed in one run, none failed, skipped or flaky (77 minutes). It was run again because the development server changed in this phase (`server/vite.ts`, `vite.config.ts`), although no file under `client/` or `tests/` did. The pages still use mock data, so this shows that Phase 4 broke no page, not that a page uses the Review Centre API.

# 7. DOCTRINE COMPLIANCE

- **Approval:** nothing of this phase is a cost, a pay entry or an invoice. Approving is refused until Phase 5 can write the money in the same transaction. No automation approves, and a correction on top changes no decision and pays nothing.
- **Audit:** every change writes who, what, when, the previous and the new value in the same transaction. Notes and contact details are not in the permanent history; reasons for a decision are, as the frozen rules require.
- **Job Attribution:** every submission, problem and correction belongs to a job.
- **Review Centre:** no route, port or job goes around a decision by a person.
- **RBAC:** managers decide about their own jobs only; workers see their own items, no money but their own costs, and no corrections on top; clients have no access here. Permission keys are still not enforced (D-02).
- **Self-dealing:** nobody decides about, corrects or accepts their own work. One exception, from the owner's answer 5: where only one CEO is there to decide, they may decide about a leaver's work they entered themselves, and the history says so.

# 8. OUTSTANDING WORK

## 8.1 What the Project Manager decided on top of the owner's answers

The owner may change any of these. The first group matters most: it is about pay and about who decides.

On December 29, 2026 the owner was asked about six of them in the final report (points 1 and 2 as one; 4; 7; the late correction in 9; the first two sentences of 13; the first sentence of 15) and said they are okay. The rest were pointed to here and have no answer yet.

**Pay and who decides**
1. A manager who types in or closes a worker's hours sees that worker's pay on them, because they check them (D-32). So a manager can learn a worker's rate that way.
2. That manager may also confirm that those hours overlap hours already approved. The history says that they entered them.
3. Accepting late hours that overlap hours refused before: the CEO must confirm each of those by name. The CEO also sees records of the same time that were declined earlier.
4. A leaver's work entered again: only where nobody else could decide it may the only CEO approve what they entered themselves. The history says so.
5. Money records made from such work (Phase 5): the leaver never asks for or decides a correction. Whoever entered it never asks for one, and decides one only as the only CEO, on someone else's request.
6. A manager may ask for a correction of a money record after its job has closed. The CEO approves it.
7. A manager may handle a problem they reported themselves, and acknowledge their own safety problem.
8. Where a cost like this one was approved meanwhile, or the same hours were, the approval is refused until the approver has seen it.

**Costs**
9. The grace period is 0 to 30 days, set at removal, 3 if nothing is chosen, counted by the server's clock. It covers new costs and problems only. A rejected cost that was first sent in time may be corrected at any time, also onto another job. It is flagged and waits for a decision.
10. A corrected late cost waits like the first one.
11. A cost only the CEO may approve, corrected onto another job, stays flagged on the first one. Withdrawn and sent again as a CEO-only cost, it is not flagged.
12. An approved cost's category, date and description can be corrected too, through Phase 5, without changing the amount.

**Corrections**
13. A correction on top never changes a decision and never pays. Workers do not see it. At most 100 on one item; no time or cost date in the future. The company's limit on hours does not apply to it, since it is a note.
14. A worker's corrected hours: the break must be shorter than 16 hours or the shift's own length, whichever is longer. The reviewer sees the shift's first hours.

**Closing**
15. Only the CEO closes. They also confirm open problems, milestones, deliverables and requests, and see shifts still running.
16. A rejected cost corrected onto a second job, whose correction is withdrawn after the first job closed, counts as unfinished on the second. The first stays closed.

**What people see**
17. A manager's access to a leaver's photos ends when the manager leaves the job. A leaver who comes back sees their own files, not what the manager added.
18. Somebody taken off a job still sees its title while they may send costs for it.
19. A manager who names a cost of another job gets the answer for one that does not exist.
20. Late hours are left out of the typical length of a shift, but count as approved.

**Limits**
21. The CEO's lift covers sending, clocking in and typed hours of that person. The reviewers' warnings of unusual activity go on.

**Changes to earlier phases**
22. Phase 3 (1.1.4, 1.1.5): the earlier declined records of point 3, and the running shifts of point 15. An unreadable request to take someone off a job is refused, not read as "3 days".
23. Phases 0 and 1: when every database connection is in use, the answer is "busy, try again" (`503`), not a fault (`500`).

## 8.2 Before real use

- Approvals need Phase 5.
- Nobody can sign in before an e-mail service is chosen. The text of the identity check and the two Secrets on Replit are still owed.
- The live system refuses files until the file store of Phase 9.
- The audit-trigger gap (OQ-20) before the first production data.

## 8.3 Known limits

- A worker taken off a job that has since finished, whose grace period is over, cannot record a cost.
- A worker's correction that claims more time than their shift lasted is flagged, but the extra time is not compared with their other shifts. **Those hours could be paid twice** if the approver does not look at the flag, because no confirmation by name is asked for them.
- A leaver's approved cost on the wrong job can be cancelled (Phase 5) but not sent again on the right one.
- Late hours of the only CEO, from when they were a worker, wait until there is a second CEO.
- A job with more than 5,000 unfinished items cannot close until some are dealt with.
- The closing preview names milestones, deliverables and requests by id only; Track F looks up the names.
- If the database stops answering while every connection is in use, it reads as "busy". Monitoring that counts `500` does not see it.
- Small races with no wrong money: a CEO invited or demoted at the same instant as a decision may be missed or see one error.
- One test of file storage (`api/intake.db.test.ts`, "takes the whole item back") failed once during the build, and never again in more than 150 runs. The cause is not known.

## 8.4 Obligations carried to later phases

- **Phase 5:** requires the effects port and writes the money with the approval; corrections of money records; one review round is still owed on its draft, and its owner questions.
- **Phase 4a:** stock and equipment lines, refused until then; the same review round.
- **Phase 7:** notifications, among them "your cost was rejected" and problems nobody has looked at.
- **Phase 9:** the file store, scanning of files, erasure of a leaver's details.
- **Track F:** the screens. They should ask people not to name others in a reason, and show old dates of moved costs plainly.
- **Later hardening:** a deadlock (none found) would be a `500`; it could ask the sender to try again.

# 9. RECOMMENDED NEXT STEPS

1. The owner reads §8.1 and says what should be different.
2. The owed review of the Phase 5 plan, then its questions for the owner. Phase 5 is what makes approvals work.
