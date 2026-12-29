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

Rules were broken on purpose in the jobs of this phase, to show that a test notices. Where none did, a test was added. The merge log has the numbers for each job.

The stress run (G4-72) lets two CEOs, two managers and two workers act on the same items at once, and proves from the database that they waited for each other.

# 6. VERIFICATION RESULTS

| Run | Commit | Result |
|---|---|---|
| Laptop, whole | c98771b3 | check, build and boundary scan (873 files) pass; unit 2,363; database 2,268; gate 4,755 passed, 0 failed |
| **Replit, whole** (The-Ledger-main, test database only) | c98771b3 | check, build and bundle scan pass; unit 2,363; database 2,268; gate 4,755 passed, 0 failed; 27 minutes. The two test roles' passwords were made in the Shell and cleared; the temporary checkout is removed; `heliumdb` is still empty |

In the gate, 2 tests are expected to fail, 13 are skipped and 2 are still to be written, all by plan: they belong to later phases or to one machine only. `db:generate` finds no difference between code and migrations.

No file under `client/` or `tests/` changed, so the Playwright run of Phase 2 stands.

# 7. DOCTRINE COMPLIANCE

- **Approval:** nothing of this phase is a cost, a pay entry or an invoice. Approving is refused until Phase 5 can write the money in the same transaction. No automation approves, and a correction on top changes no decision and pays nothing.
- **Audit:** every change writes who, what, when, the previous and the new value in the same transaction. Notes and contact details are not in the permanent history; reasons for a decision are, as the frozen rules require.
- **Job Attribution:** every submission, problem and correction belongs to a job.
- **Review Centre:** no route, port or job goes around a decision by a person.
- **RBAC:** managers decide about their own jobs only; workers see their own items, no money but their own costs, and no corrections on top; clients have no access here. Permission keys are still not enforced (D-02).
- **Self-dealing:** nobody decides about, corrects or accepts their own work. One exception, from the owner's answer 5: where only one CEO is there to decide, they may decide about a leaver's work they entered themselves, and the history says so.

# 8. OUTSTANDING WORK

## 8.1 What the Project Manager decided on top of the owner's answers

The owner may change any of these.

**Decisions and pay**
- A manager who types in a worker's hours sees that worker's pay on them, because they may approve them.
- An approver is told when the same hours, or a cost like this one, were approved meanwhile, and must confirm.
- A manager may handle a problem they reported themselves, a safety problem included.

**The grace period**
- From 0 to 30 days, 3 if nothing is chosen, counted by when the item reaches the server.
- It covers new costs and problems. A cost sent in time and then rejected can be corrected later, also onto its right job. It is flagged and waits for a decision.

**Corrections**
- At most 100 on one item. No date or time in the future. Workers do not see them.
- Once something is a money record, a manager may ask for a correction after the job closed; the CEO approves it (Phase 5).

**Closing**
- Stays with the CEO, who also confirms open milestones, deliverables and requests, and sees shifts still running.

**Leavers**
- A manager's access to a leaver's photos ends when the manager leaves the job.
- A leaver who comes back sees their own files, not what the manager added.

**Limits**
- One lift covers sending and clocking in. The unusual-activity warnings go on.

## 8.2 Before real use

- Approvals need Phase 5.
- Nobody can sign in before an e-mail service is chosen. The text of the identity check and the two Secrets on Replit are still owed.
- The live system refuses files until the file store of Phase 9.
- The audit-trigger gap (OQ-20) before the first production data.

## 8.3 Known limits

- A worker taken off a job that has since finished, whose grace period is over, cannot record a cost.
- A worker's correction that claims more time than their shift lasted is flagged, but not compared with their other shifts. The approver must look at it.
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
