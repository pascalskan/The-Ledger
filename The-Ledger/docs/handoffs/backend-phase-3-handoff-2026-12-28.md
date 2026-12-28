# BACKEND PHASE 3 — OPERATIONAL MODULE

## Handoff Document

Date: December 28, 2026
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-3-operational.md` v1.0.10 (approved by the owner on December 27, 2026 with the changes D-25 to D-31)
Record of every commit, review round and ruling: `docs/backend/merge-log/PHASE-3.md`
Author: main session as Project Manager; built by module and test engineer subagents

---

# 1. SUMMARY

Phase 3 adds the work itself: clients, sites, jobs, who works on them, the hours they do, and what a job has to deliver.

What it provides:

- **Clients, sites and contacts.** Managers see all of them and change those that are theirs (D-25, D-28). Old addresses are kept in a separate list that can be erased later (D-29).
- **Workers' pay rates, set by the CEO only.** A manager asks for a normal or a special rate and the CEO approves or declines. A manager sees no rate, not even in an error message (D-26).
- **Jobs** from draft to closed or cancelled, with a manager, dates, assigned workers, a schedule, and a warning when a worker is booked twice.
- **Cancelling a job that loses hours or costs** is the CEO's. A manager asks (D-30).
- **Shifts.** A worker starts and ends their own, also after having been offline. A manager can type hours in or close a forgotten shift, never their own. The rate is the one in the system when the shift ended.
- **Late hours** for a closed or cancelled job wait in a list for the CEO, with who decided and why (D-27).
- **Milestones and deliverables** of a job. "Approved" on a deliverable is a label and approves nothing.
- **What the CEO sees when bringing back an archived person:** their jobs and rate, as Phase 2 asked.

Nothing here is a cost, a pay entry or an invoice. Hours become money only after approval, which Phases 4 and 5 add.

Size: 242 files added and 17 changed under `server/` and `migrations/`; `server/modules/operational/` 148 files. No package was installed.

# 2. PARTS AND COMMITS

| Part | What | Module | Gate |
|---|---|---|---|
| 3.1 | Clients, sites, contacts, profiles, normal rates | 9d5292d | e2f61a2 |
| 3.2 | Jobs, assignment, schedule, special rates, cancellation, requests | 051453b | eeb1a4a, 24273a2 |
| 3.3 | Shifts, late hours | 3512c7e, 9770834 | aa48c49, 0db8e61 |
| 3.4 | Milestones, deliverables, the final lists | cc7b69e | 0c9ef21, 3cb5392, 866a03c |

Each part had three independent review rounds, and its gate rows a fourth by someone who asked only whether wrong code could pass them. Two more reviewers then read the merged whole: security and doctrine (no blocker, no major), and agreement with the plan (no blocker; gate rows narrower than their text, since filled).

# 3. FILES CREATED

- `server/modules/operational/**` — domain, application, infrastructure and API layers; `index.ts` is the public surface.
- `server/tests/gate/phase-3-operational/**`, `server/tests/support/phase3/**`.
- `migrations/0013_operational_…` to `0030_operational_milestone_rules.sql`.

# 4. FILES MODIFIED

- `server/modules/registry.ts` — the module is registered.
- `server/modules/identity/application/user-authority.ts` and the port in `server/platform/registry/platform-ports.ts` — a request is refused if the person's role changed while it waited.
- `server/platform/testing/index.ts` — a transaction helper for tests.
- Eight gate files of Phase 2 and three test helpers — start-up rows wait for the event, and a test's own messages go first in the shared outbox.
- Nothing under `client/` or `tests/`.

# 5. TESTS

| Project | End of Phase 2 | Now |
|---|---|---|
| Unit | 1473 | 1802 |
| Database | 1353 | 1821 |
| Gate | 1996 | 3917 |

Rules broken on purpose, to show that a test notices: 47 in part 3.2, 29 in part 3.3, 45 in part 3.4. Each ended with a failing test. Some first attempts changed nothing a caller can see and were replaced.

# 6. VERIFICATION RESULTS

| Run | Commit | Result |
|---|---|---|
| Laptop, whole | 0c9ef21 | check and build pass; unit 1,802; database 1,821; gate 3,903 passed, 0 failed |
| **Replit, whole** (The-Ledger-main, test database only) | 9facef6 | check, build and bundle scan pass; unit 1,802; database 1,821; gate 3,917 passed, 0 failed; 22 minutes. The two test roles' passwords were made in the Shell and cleared; the temporary checkout is removed; `heliumdb` is still empty |
| Laptop, the test rows changed after that | 866a03c | the two changed files pass, 19 and 27 rows |

In the gate, 2 tests are expected to fail, 13 are skipped and 2 are still to be written, all by plan: they belong to later phases or to one machine only.

No file under `client/` or `tests/` changed, so the Playwright run of Phase 2 stands. `db:generate` finds no difference between code and migrations. Both boundary scans report nothing.

# 7. DOCTRINE COMPLIANCE

- **Approval Doctrine:** no record of this phase is a cost, a pay entry or an invoice. Late hours cannot be accepted until Phases 4 and 5 exist. A request changes nothing until the CEO approves it.
- **Audit Doctrine:** every change writes who, what, when, the previous and the new value in the same transaction. No name, address, contact, note or device id goes into the permanent history. One free text does: the reason for cancelling a job in progress.
- **Job Attribution:** every shift, milestone, deliverable and special rate belongs to a job.
- **RBAC:** managers see everything but rates and change only their own; workers see their own jobs and hours, no money and no crew; clients have no access here. Permission keys are still not enforced (D-02).
- **Self-dealing:** nobody, the CEO included, sets their own rate or classification, types their own hours as a manager, or accepts their own late hours.

# 8. OUTSTANDING WORK

## 8.1 Question for the owner

- **A manager who once had a job at a site can go on opening jobs there**, also after the site was given to someone else. The approved plan says so ("any status"), but the CEO cannot take the right away. Should only jobs that are still open count? Recommended: yes. A small change.

## 8.2 Before real use

- **Shifts are not to be used for real before Phase 4.** Hours ended now get no timesheet.
- The owner's open points of Phase 2 stay: the identity-check text, the e-mail service, the two Secrets on Replit.
- The audit-trigger gap (OQ-20) before the first production data.

## 8.3 Known limits, for the owner to know

- **Late hours of the only CEO** wait until there is a second CEO.
- **Late hours of a worker who was removed from the job** are kept for the CEO too, not refused.
- **Undecided late hours delay the end of an archive.**
- **After a pay cut a worker can still send hours dated before it, at the old rate.** That is right for honest late entries. The approver is the safeguard; the Phase 4 screen should show old dates plainly.
- **A manager whose rate request is approved knows that worker's rate from then on.** Managers can read the CEO's note on a decision about their own request.
- A worker can read the reason of a declined late record, and notes a manager typed in a hand entry.
- Reports that were rejected or withdrawn count as losses when a job is cancelled.
- A record dated in the past, by a worker since removed, can make a scheduled job active.
- Limits: a worker's own shift records 50 a day and 100 a week; a manager's hand entries 200 and 400; a manager's requests to the CEO 50 and 100. No limit on creating clients, sites, jobs or contacts. Lists of clashes or losses hold at most 5,000 items.
- A manager who becomes CEO may decide a request they made earlier, except about their own pay.

## 8.4 Obligations carried to later phases

- **Phase 4:** adds the port tokens in Operational and narrows the shift-end answer (draft v0.13.0 §4.8); takes `lockAndConfirm` before the closure port; no rate or amount in an error of the shift end; accepting late hours answers 503 until Phase 5, with a gate row; the later history screen hides amounts from managers.
- **Phase 9:** the end of an archive and the erasure of personal details, old addresses, notes and device ids.
- One review round is owed on the D-18 to D-21 changes of the Phase 4a and 5 drafts, and their owner questions. The Phase 4 draft has had its round (v0.13.0).
- **Track F:** the screens for all of this; they still run on mock data.

# 9. RECOMMENDED NEXT STEPS

1. The owner answers the question of §8.1.
2. The owner answers the ten questions of the Phase 4 plan (Review Centre), `docs/backend/phases/PHASE-4-review-centre.md` §12. On the owner's instruction of December 28, 2026, the parts no answer can change are being built meanwhile.
