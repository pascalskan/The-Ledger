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
| `UNIQUE (company_id, shift_id, job_id, worker_id)` on `shifts` | The composite foreign key of §3.2 |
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

## 3. DATA MODEL

### 3.1 Conventions

1. One schema, `review`, in `server/modules/review_centre/`. Phase 3 §3.1 items 2 to 6 apply unchanged: `company_id` on every table, composite keys that include it, no id unique on its own, staff referred to by `(company_id, user_id)`, no staff name stored, the Phase 1 text rule, no hard delete.
2. Keys to other schemas (`tenant.companies`, `identity.users`, `operational.jobs`, `operational.shifts`) are added by custom SQL: a module cannot import another's tables.
3. **A submission's content is written once.** No role holds `UPDATE` on a content column. Only the columns of §3.10 change.
4. Money is `numeric`, never floating point. A request carries it as decimal text; more than two decimal places is refused, never rounded.
5. Server times that order or decide anything are `clock_timestamp()`, taken after the locks of §4.12. `captured_at` and shift times are the device's and are stored as given.

**Shape.** One header table holds what the three reviewable types share: state, lineage, reviewer, job. Each type has its own table. This gives one state machine, one pending count and one queue index, and keeps the four typed aggregates of D-04. Issues have their own table: their lifecycle is different (C4-01).

### 3.2 T4-1 `review.submissions`

| Column | Type | Null | Rules |
|---|---|---|---|
| `submission_id` | `uuid` | no | PK `(company_id, submission_id)`. Made by the client, except an original timesheet (made by the server at shift end) |
| `submission_type` | `text` | no | `timesheet` \| `report` \| `expense` |
| `job_id` | `uuid` | no | FK `(company_id, job_id)` to `operational.jobs` |
| `submitter_id` | `uuid` | no | The worker. FK to `identity.users` |
| `shift_id` | `uuid` | yes | Set exactly for `timesheet` and `report`. FK `(company_id, shift_id, job_id, submitter_id)` to `operational.shifts (company_id, shift_id, job_id, worker_id)` (§1.5) |
| `status` | `text` | no | `pending_review` \| `approved` \| `rejected` \| `withdrawn`; default `pending_review` |
| `requires_ceo` | `boolean` | no | Computed once at intake (§4.3) |
| `rejected_submission_ref` | `uuid` | yes | FK `(company_id, submission_id)` to this table. Never itself |
| `captured_at` | `timestamptz` | yes | Device time the worker finished it |
| `offline_queued` | `boolean` | no | Default false |
| `device_id` | `text` | yes | 1–100 |
| `submitted_at` | `timestamptz` | no | Default `clock_timestamp()`; server receipt |
| `opened_at`, `opened_by` | | yes | Set together, once (§4.2) |
| `decided_at`, `decided_by` | | yes | Set together, exactly in `approved` and `rejected`. `decided_by` is never `submitter_id` |
| `decided_xact` | `xid8` | yes | `pg_current_xact_id()` of the decision (§4.7) |
| `withdrawn_at` | `timestamptz` | yes | Set exactly in `withdrawn` |

All columns but `status`, `opened_*`, `decided_*` and `withdrawn_at` are immutable.

**The two uniqueness rules that protect money (own):**

- `submissions_live_shift_key`: unique `(company_id, submission_type, shift_id) WHERE shift_id IS NOT NULL AND status IN ('pending_review','approved')`. One shift has at most one live timesheet and one live report, so it is paid once and deducts stock once (invariant 17).
- `submissions_correction_key`: unique `(company_id, rejected_submission_ref) WHERE status <> 'withdrawn'`. A rejected submission has at most one correction that counts, so two devices cannot fork a chain. A withdrawn correction does not block the next.

### 3.3 T4-2 `review.timesheet_submissions`

PK `(company_id, submission_id)`, FK to the header. All immutable.

| Column | Type | Null | Rules |
|---|---|---|---|
| `worker_id` | `uuid` | no | Equals the header's `submitter_id` (kept for the overlap index) |
| `assignment_id` | `uuid` | no | From the shift |
| `started_at`, `ended_at` | `timestamptz` | no | From the shift; never edited |
| `break_minutes` | `integer` | no | ≥ 0 |
| `worked_seconds` | `integer` | no | ≥ 1. Original: the duration **rounded up** to a whole second, less the break. Correction: as the worker states |
| `notes` | `text` | yes | The limit of `operational.shifts.notes` |
| `pm_closed` | `boolean` | no | |
| `pm_closed_by`, `pm_close_reason` | | yes | Present exactly when `pm_closed` |
| `recorded_by` | `uuid` | no | From the shift |
| `start_received_at`, `end_received_at` | `timestamptz` | no, yes | From the shift |
| `removed_at` | `timestamptz` | yes | Assignment removal, as handed over |
| `starts_before_assignment`, `ends_after_removal`, `ends_after_completion` | `boolean` | no | Fixed at creation (§4.5) |

**No rule on this table is stricter than the rule on `operational.shifts`** (own). A failing insert rolls back the shift end (Phase 3 §4.9), and the worker's hours would be stuck on the phone. So: a shift under one minute is stored; there is no maximum length; seconds, not minutes, so a 30-second shift is not zero.

### 3.4 T4-3 `review.timesheet_pricing`

**Everything with money about a timesheet, and nowhere else** (§4.4). PK `(company_id, submission_id)`.

| Column | Type | Null | Rules |
|---|---|---|---|
| `rate` | `numeric(10,2)` | no | > 0. Frozen (TIMESHEET constraint 5) |
| `rate_currency` | `text` | no | `GBP` `[OQ3-27]` |
| `rate_source` | `text` | no | `worker_profile` \| `job_assignment_override` |
| `rate_set_by` | `uuid` | no | As handed over |
| `override_removed_by` | `uuid` | yes | As handed over |
| `billable_seconds` | `integer` | no | 1 to `worked_seconds`; starts equal |
| `gross_value` | `numeric(20,2)` | no | `round(rate × billable_seconds / 3600, 2)`, half away from zero (OQ4-21) |
| `billable_adjustment_reason` | `text` | yes | 1–1000. Required exactly when `billable_seconds < worked_seconds` |

Only `billable_seconds`, `gross_value` and the reason change, once, inside the approval.

### 3.5 T4-4 to T4-7: reports

All immutable; all PK with `company_id`; all FK to the header.

| Table | Columns | Rules |
|---|---|---|
| `report_submissions` | `submission_id`, `work_summary` | 1–2000 |
| `report_stock_lines` | `submission_id`, `line_no`, `stock_item_id`, `quantity numeric(12,3)`, `unit`, `notes` | PK `(…, submission_id, line_no)`; 1–50 lines; quantity > 0; `unit` from the catalogue, never the client (§4.6); notes ≤ 200 |
| `report_equipment_lines` | `submission_id`, `line_no`, `asset_id`, `duration_minutes`, `notes` | 1–50; duration > 0; notes ≤ 200 |
| `report_qa_observations` | `submission_id`, `observation_no`, `observation_type`, `description` | 1–50; the six codes of REPORT_DOMAIN; description 1–500 |

The limit of 50 is own. `stock_item_id` and `asset_id` have no foreign key until Phase 4a creates the targets (§4.6).

### 3.6 T4-8 `review.expense_submissions`

| Column | Type | Null | Rules |
|---|---|---|---|
| `submission_id` | `uuid` | no | PK with `company_id` |
| `amount` | `numeric(12,2)` | no | ≥ 0.01 (invariant 19) |
| `currency` | `text` | no | Three capital letters; default `GBP` |
| `category` | `text` | no | The eight codes of EXPENSE_DOMAIN |
| `date_incurred` | `date` | no | Not after today's date at UTC+14 (own: no company time zone is stored; OQ4-22) |
| `description` | `text` | no | 1–500 |
| `billable_to_client` | `boolean` | no | Default false |
| `source_issue_id` | `uuid` | yes | FK to `issue_logs`; same job, same reporter |
| `assignment_ended` | `boolean` | no | Flag (§4.5) |
| `receipt_override_reason` | `text` | yes | 1–1000. Set only at approval |

Whether a receipt arrived is not a column: it is read from `files` (§3.9).

### 3.7 T4-9 `review.rejections`

`submission_id` (PK with `company_id`, FK to the header), `reason` (`text`, 10–1000 characters after trimming; own: REJECTION asks for more than "x" or "no"), `created_at`. Who and when are on the header. Insert only.

### 3.8 T4-10 `review.issue_logs`

| Column | Type | Null | Rules |
|---|---|---|---|
| `issue_id` | `uuid` | no | Made by the client. PK with `company_id` |
| `job_id`, `site_id` | `uuid` | no | The site is the job's, set by the server |
| `reported_by` | `uuid` | no | The worker |
| `issue_type` | `text` | no | The nine codes of ISSUE_DOMAIN |
| `severity` | `text` | no | `informational`, `operational`, `safety`, `critical` |
| `title`, `description` | `text` | no | 1–100; 1–2000 |
| `cost_request` | `boolean` | no | Default false |
| `captured_at`, `offline_queued`, `device_id` | | | As in §3.2 |
| `created_at` | `timestamptz` | no | Default `clock_timestamp()` |
| `status` | `text` | no | `open` \| `acknowledged` \| `in_progress` \| `resolved` \| `closed`; default `open` |
| `acknowledged_at`, `acknowledged_by` | | yes | Once |
| `in_progress_at`, `in_progress_by` | | yes | Once |
| `resolved_at`, `resolved_by`, `resolution_note` | | yes | Once; note ≤ 2000, optional, shown to the worker |
| `closed_at`, `closed_by`, `close_reason` | | yes | Once; reason 10–1000, required exactly for a close from `open` or `acknowledged` |

Everything above `status` is immutable.

### 3.9 T4-11 `review.files`

A file is declared **with** its submission or issue, so none is ever without an owner and a job. Its bytes may follow, or never arrive (§4.13).

| Column | Type | Null | Rules |
|---|---|---|---|
| `file_id` | `uuid` | no | Made by the client. PK with `company_id` |
| `submission_id`, `issue_id` | `uuid` | yes | Exactly one is set. FK |
| `purpose` | `text` | no | `receipt`, `report_photo`, `qa_photo`, `issue_photo`; fits the owner's type |
| `observation_no` | `integer` | yes | Exactly for `qa_photo` |
| `position` | `integer` | no | Order within owner and purpose |
| `content_type` | `text` | no | OQ4-16 |
| `byte_size` | `integer` | no | 1 to 10,485,760 |
| `storage_key` | `text` | no | `<company_id>/<uuid>`, made by the server. Not unique (a correction reuses it) |
| `copied_from_file_id` | `uuid` | yes | The predecessor's file a correction carries forward |
| `uploaded_by`, `created_at` | | no | |
| `uploaded_at` | `timestamptz` | yes | Set once, when the stored object was checked. A carried file is inserted with it |
| `erased_at` | `timestamptz` | yes | No runtime grant; the later erasure command |

No file name is stored: it can hold a person's name and nothing needs it.

### 3.10 Grants

`ledger_app` only. **`ledger_worker` and `ledger_runtime` get nothing in `review`**: this phase has no subscriber. A later phase adds its own narrow read, and never of `timesheet_pricing`. Inserts name exactly the granted columns (Phase 3 §3.10).

| Table | `INSERT` columns (all with `company_id`) | `UPDATE` columns |
|---|---|---|
| `submissions` | `submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo, rejected_submission_ref, captured_at, offline_queued, device_id` | `status, opened_at, opened_by, decided_at, decided_by, decided_xact, withdrawn_at` |
| `timesheet_submissions` | every column of §3.3 | none |
| `timesheet_pricing` | `submission_id, rate, rate_currency, rate_source, rate_set_by, override_removed_by, billable_seconds, gross_value` | `billable_seconds, gross_value, billable_adjustment_reason` |
| `report_submissions`, the three line tables | every column of §3.5 | none |
| `expense_submissions` | every column of §3.6 but `receipt_override_reason` | `receipt_override_reason` |
| `rejections` | `submission_id, reason` | none |
| `issue_logs` | `issue_id, job_id, site_id, reported_by, issue_type, severity, title, description, cost_request, captured_at, offline_queued, device_id` | `status, acknowledged_at, acknowledged_by, in_progress_at, in_progress_by, resolved_at, resolved_by, resolution_note, closed_at, closed_by, close_reason` |
| `files` | `file_id, submission_id, issue_id, purpose, observation_no, position, content_type, byte_size, storage_key, copied_from_file_id, uploaded_by, uploaded_at` | `uploaded_at` |

`status`, `submitted_at` and every decision column cannot be inserted: a row is born `pending_review` or `open`.

### 3.11 Constraint names and triggers

Every table has `<table>_pkey`, `<table>_company_id_fkey` and `<table>_<column>_fkey` for each user column. A check breaks with `23514`, a unique key with `23505`, a foreign key with `23503`.

| Table | Further keys | Checks |
|---|---|---|
| `submissions` | `submissions_live_shift_key`, `submissions_correction_key` (both partial); `_job_id_fkey`, `_shift_id_fkey`, `_rejected_ref_fkey` | `_type_check`, `_status_check`, `_shift_check`, `_opened_check`, `_decided_check`, `_withdrawn_check`, `_self_decision_check`, `_self_open_check`, `_self_ref_check`, `_device_id_check` |
| `timesheet_submissions` | `_submission_id_fkey` | `_interval_check`, `_break_check` (≥ 0), `_worked_check`, `_notes_check`, `_pm_closed_check` |
| `timesheet_pricing` | `_submission_id_fkey` | `_rate_check`, `_currency_check`, `_source_check`, `_billable_check` (≥ 1), `_gross_check` (≥ 0), `_reason_check` |
| report tables | `_submission_id_fkey`; `files` cannot key to observations by a plain FK | `_summary_check`, `_quantity_check`, `_duration_check`, `_notes_check`, `_type_check`, `_description_check`, `_line_no_check` |
| `expense_submissions` | `_submission_id_fkey`, `_source_issue_id_fkey` | `_amount_check`, `_currency_check`, `_category_check`, `_description_check`, `_reason_check` |
| `rejections` | `_submission_id_fkey` | `_reason_check` |
| `issue_logs` | `_job_id_fkey` | `_type_check`, `_severity_check`, `_title_check`, `_description_check`, `_status_check`, `_stamps_check` (each pair together, and the pairs the status needs), `_close_reason_check` |
| `files` | `_submission_id_fkey`, `_issue_id_fkey` | `_owner_check`, `_purpose_check`, `_content_type_check`, `_size_check`, `_observation_check` |

**Triggers**, all SQLSTATE `42501`, functions with a fixed `search_path` and no `PUBLIC` execute:

| Trigger | Refuses |
|---|---|
| `<table>_no_delete`, `<table>_no_truncate` (every table) | Every delete and truncate, the owner's included |
| `<table>_no_update` on the detail, line, observation and rejection tables | Every update, except the columns granted on `timesheet_pricing` and `expense_submissions` |
| `submissions_enforce_rules` | Any update of a row whose status is not `pending_review`; a change of an immutable column; a change of `opened_at` or `opened_by` once set; a status change outside §4.2 |
| `timesheet_pricing_enforce_rules`, `expense_submissions_enforce_rules` | Their update unless the header is `pending_review`; any other column |
| `issue_logs_enforce_rules` | A change of an immutable column or of a stamp once set; a status change outside §4.2; any update of a `closed` row |
| `files_enforce_rules` | Any change but `uploaded_at` from null; that change when the submission is not `pending_review`, or the issue is `closed` |

A table rule cannot see whether the header says `approved` with effects created; §4.7 carries that.

### 3.12 Indexes and sort keys

No list sorts by a name. Every sort ends with an id.

| List | Sort | Index |
|---|---|---|
| Queue, company | `submitted_at, submission_id`, oldest first | `submissions (company_id, submitted_at, submission_id) WHERE status = 'pending_review'` |
| Queue, a PM's jobs; pending count for a job | Same | `submissions (company_id, job_id, submitted_at, submission_id) WHERE status = 'pending_review'` |
| History of a job (all statuses) | `submitted_at, submission_id`, newest first | `submissions (company_id, job_id, submitted_at, submission_id)` |
| A worker's own submissions | Same | `submissions (company_id, submitter_id, submitted_at, submission_id)` |
| By shift (latest rejected, replay) | Same | `submissions (company_id, shift_id, submission_type, submitted_at, submission_id)` |
| Overlap (§4.5) | `started_at` | `timesheet_submissions (company_id, worker_id, started_at, submission_id)` |
| Issues: company, job, reporter | `created_at, issue_id`, newest first | `issue_logs (company_id, created_at, issue_id)`, `(company_id, job_id, created_at, issue_id)`, `(company_id, reported_by, created_at, issue_id)` |
| Expenses of an issue | `submission_id` | `expense_submissions (company_id, source_issue_id, submission_id)` |
| Files of an owner | `position, file_id` | `files (company_id, submission_id, position, file_id)`, `(company_id, issue_id, position, file_id)` |

Rejection history follows `rejected_submission_ref`, oldest first; a chain is read by the key.

### 3.13 Personal data and erasure

| Columns | Note |
|---|---|
| `notes`, `pm_close_reason`, `device_id` (header and timesheet) | As in Phase 3 |
| `work_summary`, line `notes`, QA `description`, expense `description` | Free text; can name anyone |
| `rejections.reason`, `billable_adjustment_reason`, `receipt_override_reason` | Also copied to the permanent audit log, where the frozen domains require it (C4-13) |
| `issue_logs.title`, `description`, `resolution_note`, `close_reason` | Free text; safety issues can name injured people |
| Stored file objects | Photos and receipts: faces, names, card digits, location data inside the image |

**Frozen history against erasure.** The triggers freeze these for every role. The later erasure command (not built here, `[OQ2-27]`) needs one narrow exception, in its own migration, for exactly the text columns above, `files.erased_at`, and the deletion of the stored object. Ids, amounts, dates, statuses and lineage are never erased. Audit copies stay. A rejected submission keeps its row: invariants 10 and 11 are about the record, and overwriting a person's details is a lawful exception the owner confirms in OQ4-15.

---
