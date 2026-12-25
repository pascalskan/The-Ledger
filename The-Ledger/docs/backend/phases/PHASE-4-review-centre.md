# PHASE 4 — REVIEW CENTRE MODULE

Version: DRAFT v0.1 — sections 1 to 4 and the open questions, for the first review
Status: **DRAFT.** Nothing is approved. Sections 5 to 11 follow after review.
Author: `backend-architect`
Branch: `agent/backend-architect/phase-4-spec` (from `backend` @ 79c1c73)

Every choice the sources do not settle is a question in §12, numbered `OQ4-nn`. The text describes the recommended answer. Where sources disagree, §2.3 lists the disagreement (`C4-nn`). A rule marked **own** is this specification's, not a frozen domain's.

**Depends on unapproved specifications.** Phase 3 is at draft v0.5. Phase 2 is at v0.6.1 on `agent/backend-architect/phase-2-amendments`. Neither is approved by the owner. What rests on an open answer is marked `[OQ2-nn]` or `[OQ3-nn]` (§1.6).

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 4)

| ID | Item |
|---|---|
| S4-01 | `review` schema: timesheet, report, expense and issue submissions, stock and equipment lines, rejection records, file references |
| S4-02 | Timesheet created when a shift ends (no standalone timesheet) |
| S4-03 | Report, expense and issue intake; offline replay is idempotent by a client-made key |
| S4-04 | Typed submissions and one review queue (D-04) |
| S4-05 | Approval authority: PM own jobs; expense over £500 or billable is CEO only |
| S4-06 | Only an authenticated human approves; nothing automated can |
| S4-07 | Approval-effects port (D-17): approval, financial records, audit and event in one transaction |
| S4-08 | Rejection with a mandatory reason; frozen; correction by a new submission; window closes with the job |
| S4-09 | Withdrawal before a reviewer opens the submission |
| S4-10 | Report approval all-or-nothing |
| S4-11 | Issue lifecycle (acknowledgement, not approval) |
| S4-12 | `ConfirmJobFinancialClosure` (CEO only), D-06 |
| S4-13 | Advisory read models, labelled advisory, with no way to approve |
| S4-14 | File upload through `FileStorage` (D-11) |
| S4-15 | Timesheet, Report, Expense, Rejection and Issue audit types; submission and issue events |
| S4-16 | The three Phase 3 ports wired, and the placeholders removed |

### 1.2 Excluded

| Not in Phase 4 | Where |
|---|---|
| Any financial record: timesheet entry, expense entry, inventory mutation, usage record, invoice line, payroll | Phase 5, behind the approval-effects port |
| Voids, adjustments, correction of an approved record | Phase 5 |
| Stock catalogue, asset register, stock levels, stock location | Phase 4a |
| Notifications, issue escalation timers, review SLA escalation | Phase 7 |
| Client view of QA observations or photos; client requests | Phase 6a |
| Production file storage adapter | Phase 9 (D-11) |
| Batch approval as one command | Not built. The screen sends one approval per submission (own; OQ4-22) |
| Editing a pending submission | No frozen domain allows it. Withdraw and submit again |
| Escalating a submission to another reviewer, "needs correction" status | Prototype only (§10, to follow) |
| Any frontend change | Track F (D-13) |

### 1.3 Roadmap gate (to be proven in §9)

1. Invariants 8–12, 15–17, 19, 29, 30 of DOMAIN_MODEL_SUMMARY.
2. Approval by a system actor, a worker or a PM outside the job is refused.
3. Approval of an approved submission changes nothing and returns the current state.
4. A job cannot close while a submission is pending, concurrent intake included.

Doctrines verified: Approval, Review Centre protection, Audit, Job Attribution, automation never approves, worker financial invisibility.

### 1.4 What is usable when

| Stage | What works | What does not |
|---|---|---|
| Phase 4 alone | Shift ends make timesheets; intake, review, rejection, withdrawal, correction, issues, closure | **No approval** (§4.7): it answers `503 APPROVAL_UNAVAILABLE` and writes nothing. No stock or equipment line is accepted (§4.6) |
| Phase 4 + 5 | Approval | Stock and equipment lines |
| Phase 4 + 4a + 5 | All | — |

Submissions made before Phase 5 stay pending and are approved later with the rate frozen at shift end. Nothing is lost, but a job with one cannot close (OQ4-12).

### 1.5 Inputs and obligations

**Phase 0 (platform).**

| Input or obligation (§4.10) | Where here |
|---|---|
| Unit of Work, audit and outbox writers, type catalogues, tenant scope, pagination | All |
| `definePort` / `bind`; start-up refuses a required port with no provider, or a provided one with no requirer | §4.7, §4.6 |
| `review_centre.approvalEffects` is `{ humanOnly: true, roles: ['ceo','pm'] }`; calls from system, subscriber or worker are refused | §4.7 |
| Worker-role (`ledger_worker`) `INSERT` on a submission never names `status` or an approval column | §3.10: that role gets nothing at all |
| No `UPDATE` on an approval-state column for `ledger_runtime` or `ledger_worker` | §3.10 |
| `*_by` only from `ctx.actor` of a user context | §4.3 |
| Phases 4 and 5: a handler checks inside the unit that the submission was approved in this unit by this user | §4.7 (`readApprovalForEffects`) |
| Events carry identifiers, never amounts; path parameters are UUIDs | §4.11; §6 to follow |

**Phase 2 (identity), unapproved:** `platform.userAuthority.lockAndConfirm` (the acting user, `FOR NO KEY UPDATE`), `getDisplayNames`, `identity.users` with `UNIQUE (company_id, user_id)`.

**Phase 3 (operational), unapproved.** Every obligation its §1.5 puts on Phase 4, mapped:

| Obligation | Met in |
|---|---|
| Self-approval: the rate setter, the hand-entry author or the closer as approver (owner question) | §4.3, OQ4-01 |
| Nobody approves their own timesheet, the CEO included | §4.3 rule 3; `submissions_self_decision_check` |
| Flag a shift ending after removal or after `completed_at` | §4.5 flags |
| Flag overlapping shifts of one worker across all jobs | §4.5 flags |
| What a PM sees of rate and value | §4.4, OQ4-02 |
| A rejected timesheet is corrected on a new submission; the shift is unchanged | §4.2, §4.5 |
| `lockAndConfirm(['ceo'])` before `lockForClosure`; count after it | §4.9 |
| Wire the three ports, require them, prove no placeholder remains | §4.8; gate in §9 (to follow) |
| Show that a shift starts before its assignment | §4.5 flags |

**Needed from Phase 3, and not in its draft** (OQ4-26; this job does not edit it):

| Need | Why |
|---|---|
| `listManagedJobIds(uow, userId)` | A PM's queue and lists cannot be filtered without it |
| `getJobContexts(uow, jobIds)` with title, status, `siteId`, `assignedPmId`, `completedAt` | One query per page, not one per row |
| `UNIQUE (company_id, shift_id, job_id, worker_id)` on `shifts` | The composite foreign key of §3.3 |
| Cancelling a `draft` or `scheduled` job asks `pendingSubmissions` too | JOB_DOMAIN requires it, and §4.2 accepts expenses on a `scheduled` job (C4-04, OQ4-05) |

### 1.6 Open answers of earlier phases that this draft rests on

| Question | Assumed | If answered otherwise |
|---|---|---|
| OQ2-02 | A returning person is a new account | With reactivation, old rejections become correctable again. No schema change |
| OQ2-27 | Staff names are erasable in Identity; none is copied here | — |
| OQ3-03 | A PM sets override rates and sees the rate on timesheets they review | OQ4-02 follows it |
| OQ3-04 | A late shift on a closed job is refused | If accepted, the closure and timesheet rules change |
| OQ3-07, 08 | Ports, not subscribers; active cancellation asks a port | A subscriber would replace `shiftEnded` and reopen invariant 29 |
| OQ3-10, 15, 16, 17 | `completed_at`; `pm_closed` flag; hand entry; device times | Flags of §4.5 change |
| OQ3-18 | Overlapping ended shifts are accepted | The overlap flag becomes unnecessary |
| OQ3-27 | Rates are GBP | §3.4 check changes |

---

## 2. SOURCES

### 2.1 Doctrine and decisions

| Source | Used for |
|---|---|
| `CLAUDE.md`; LEDGER_CANONICAL_CONTEXT (Review Center Doctrine) | Nothing bypasses the Review Centre; automation never approves |
| D-01 | Workers get their outcome and the reason |
| D-02 | Four doctrine roles only |
| D-04 | Typed submissions; one queue |
| D-05 | No hard deletes |
| D-06, with its technical wording | Closure under the job lock |
| D-11 | `FileStorage`, tenant-prefixed keys, no bytes in the database |
| D-17 | One transaction, approval-effects port |

### 2.2 Domains, architecture and code

| Source | Used for |
|---|---|
| TIMESHEET, REPORT, EXPENSE, ISSUE, REJECTION domains | Fields, lifecycles, authority, audit types |
| JOB (closure, cancellation), STOCK (usage, location), ASSET (usage), FINANCIAL_RECORD_CORRECTION | Where they touch submissions |
| DOMAIN_MODEL_SUMMARY, invariants | §4.10 |
| BACKEND_DOMAIN, SERVICE, DATA, EVENT, API, AUTH, INFRASTRUCTURE_ARCHITECTURE | Ownership, dependency direction (Operational → Review → Financial), events, permissions |
| Phase 0 §3–§4; Phase 2 §4.9–§4.10; Phase 3 draft; `server/platform/registry`, `http/pagination.ts` | Platform rules |
| `client/src/lib/mockData.ts`, `offlineQueueStore.ts`, `reviewBatchEngine.ts` | Behaviour only. The prototype approves in the browser with no role check and calculates client prices; none of that carries over (§10, to follow) |

### 2.3 Where the sources disagree

| ID | Conflict | Treatment |
|---|---|---|
| C4-01 | ISSUE: issues have no approval and "do not enter Review Centre". REJECTION lists "Issue Logs (when review is required)"; D-04 and the roadmap put issues among the submissions and the queue; JOB's closure list names "issue log cost requests in `pending_review`" | Issues live in `review`, are **not** in the queue, are never approved or rejected, and do not block closure. A cost request is an expense, which does block (OQ4-03) |
| C4-02 | ISSUE: `resolved → closed` automatically after 7 days, and "automation may not resolve or close issues" | No job writes it. The status reads as `closed` after 7 days (OQ4-04) |
| C4-03 | REJECTION requires `submission_pending_review`, `submission_rejected`, `submission_resubmitted`; the typed domains require `<type>_…` entries for the same acts | Both are written (OQ4-14), as Phase 3 did (C3-12) |
| C4-04 | JOB: "no submissions can exist before a job is active", yet pre-active cancellation requires "no pending submissions", EXPENSE allows any assigned job, and an access problem happens before the first shift | Expenses and issues are accepted on `scheduled`; cancellation checks (OQ4-05) |
| C4-05 | REJECTION: in a correction "all fields are editable". TIMESHEET: only hours, notes and break | TIMESHEET, the more specific, is followed |
| C4-06 | TIMESHEET: `total_hours` is computed from the times, and is also what the worker edits | Computed on the original; stated by the worker on a correction, and flagged if it differs (OQ4-09) |
| C4-07 | EXPENSE: a missing required field is refused "at the form level"; a missing receipt is a Review Centre warning | The server accepts and flags. Only the receipt is treated so |
| C4-08 | EXPENSE: other currencies are accepted; authority is stated in pounds; TIMESHEET and rates are GBP | Accepted, CEO only (OQ4-11) |
| C4-09 | EXPENSE constraint 1: no expense against a job the worker is not currently assigned to. EXPENSE and REJECTION: correction is open while the job is open; offline submissions must survive | §4.5 rule; corrections need no current assignment (OQ4-06) |
| C4-10 | TIMESHEET: a timesheet may be withdrawn and submitted again; also no standalone timesheet, so a withdrawn one could never be replaced | A new timesheet may be made from the same ended shift (OQ4-18) |
| C4-11 | EVENT_ARCHITECTURE: the Review Centre consumes `ShiftEnded` and `JobClosed` | Neither is subscribed: a port creates the timesheet (OQ3-07), and every intake reads the job under its lock |
| C4-12 | SERVICE_ARCHITECTURE lists `submitTimesheet()` and passes `approverId`, `reviewerId`, `ceoId` as arguments | No command creates a timesheet from a request except the correction; the person is always `ctx.actor` |
| C4-13 | REJECTION makes the reason part of the permanent audit entry; personal data should be erasable | Follow the frozen domain, as C3-13 (OQ4-15) |
| C4-14 | JOB: a closed job's issues are read-only. ISSUE: every issue needs acknowledgement | Read-only; closure shows the count (OQ4-07) |
| C4-15 | ISSUE: the CEO may reassign an issue to themselves; no audit type is named. No domain names a type for opening a submission | No reassignment command and no "opened" entry (OQ4-19, OQ4-24) |
| C4-16 | REPORT: the shift is `ended` or `submitted`. Phase 3 has no `submitted` | `ended` (OQ3-15) |
| C4-17 | STOCK: the PM "can override the location during review", while a submission is frozen | It is an input of approval, added by 4a; nothing is edited |
| C4-18 | Schema `review` (DATA_ARCHITECTURE, roadmap) and module name `review_centre` (Phase 0: "the module's schema name", with that example) | Folder and module `review_centre`, schema `review` (OQ4-23) |
| C4-19 | D-04: mixed payloads of the prototype's offline queue "are split into typed submissions at intake" | No mixed route: the client sends typed requests (OQ4-20) |

---
