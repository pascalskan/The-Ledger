# THE LEDGER — PHASE 6 SPECIFICATION: ACCOUNTING INTEGRATION MODULE

Version: 1.0.6 — December 31, 2026
Status: APPROVED by the owner on December 31, 2026 with every recommendation of §12 (D-52, D-53). Parts 6.1 to 6.3 are built now; part 6.4 later
Author: backend architect
Branch: `agent/backend-architect/phase-6-spec`, cut from `backend` at `6d4180f1`
Depends on: Phases 0 to 5, built and tested. Next free migration: 0066.

| Version | Changes |
|---|---|
| 0.1 | First draft |
| 0.2 | PM rulings on three reviews. An unknown send goes to a person; one command records what the other books hold; only expenses are sent; the worker reads two views and no table; comparison, exceptions and controls are a part that can come later (appendix) |
| 1.0.6 | PM, after the reviews of M3b, M4a, M4b and the joined module: an answer names the version it saw; a request keeps its ids; when `unchanged` is offered; a stopped row takes a new value afresh; codes, not sentences; the claim's index |
| 1.0.5 | PM, after the review of M3a: a request to send ends as `done`; setting a default where there was none resets the sweep; small clarifications |
| 1.0.4 | PM, while building settings: the sweep and the recording of an answer take the provider lock; how recording survives a long switch; what a switch over 100,000 rows costs |
| 1.0.3 | PM, after the database review of M1 and M2: evidence only from the send in hand, tighter rules on attempts and provider changes, the first view in cursor order |
| 1.0.2 | PM, after the review of M1: a new entry never keeps a removed one's id; a row waiting on `send_from` is judged at every sweep; `not_made` with nothing to send is `done`; which answers take an `externalId`; a decision names the provider |
| 1.0.1 | PM, while building: a late `unknown` says nothing, so it is not stored and changes nothing; who changes which old test |
| 1.0 | Approved. Answers recorded as D-52 and D-53 |
| 0.4 | PM: `unchanged` refused once a later send was accepted; `prior` keeps how it was confirmed; a flag shows before an exclusion |
| 0.3 | PM rulings on the recheck: the state rules as tables; a fourth answer `unchanged`; a late answer to an unsettled send is its answer; view timings measured |

**Who is who.** "CEO" and "manager" are people at the company that uses The Ledger. "The owner" owns The Ledger.

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 6)

| Part | Contents |
|---|---|
| 6.1 | Platform periodic tasks; schema `accounting`; module `server/modules/accounting`; two read views in `financial` |
| 6.2 | Settings, providers, filling the queue |
| 6.3 | Sending, retrying, correcting, what a person records |
| 6.4 | Comparison, exceptions, financial controls. **Appendix; may be built later as one piece.** Nothing in 6.1 to 6.3 depends on it |

QuickBooks, Xero, FreshBooks and Zoho are adapters that are **not available yet**. A simulated provider serves tests.

### 1.2 Excluded

| Left out | Where it goes |
|---|---|
| Any call to real software; credentials; OAuth; webhooks; settling an unknown send without a person | The later real-connection job (§12) |
| Time entries, client charges, payroll, stock and equipment, customers, jobs | Later; question 2 |
| Notifications; reports | Phase 7; Phase 8 |
| A settings screen for who may do what | Not planned |
| Anything written to `financial` | Never |

### 1.3 Roadmap gate

| Gate item | Proven by |
|---|---|
| Sync and reconciliation never write to `financial` (grant test **and** application test) | Sending: G6-02, G6-60. Comparison: G6-57, when 6.4 is built |
| Corrections made after sync produce `sync_correction_required` | G6-30 to G6-33 |

### 1.4 What is usable when

On a real company's database **no provider can be switched on**, so nothing is queued or sent. The screens can show the four providers as not available yet, the settings and empty lists. Everything else is proven with the simulated provider on test databases.

### 1.5 Inputs and obligations

| From | What |
|---|---|
| Phase 5 handoff §8.3 | The sync reads financial records and never writes them |
| Phase 5 C5-03, C5-04 | Sync state belongs here; record statuses stay as they are; correction requests stay in `financial` |
| Phase 5 §4.7 | A record's current value is its latest correction's, else its own. Text-only corrections exist (reason-only ones for time entries alone) |
| D-12, D-18 | One company per database; test-only behaviour works only where the database name ends in `_test` |
| D-07 | Client charges have no invoice yet |
| D-43 | Who may do what is declared in one policy file |

---

## 2. SOURCES

### 2.1 Used

Canonical context. `FINANCIAL_RECORD_CORRECTION_DOMAIN.md` v1.2, `DOMAIN_MODEL_SUMMARY.md`, `JOB_DOMAIN.md`. The accounting parts of the backend architecture documents. Decisions D-07, D-12, D-17, D-18, D-22, D-43 to D-51. Phase 0 (outbox, worker, grants), Phase 5. The merged code. The prototype engines, as evidence of what screens show. No frozen domain document covers accounting; the approved plan carries the rules.

### 2.2 What the merged code does (checked)

| Fact | Where |
|---|---|
| A subscriber runs inside one database transaction, so it can never call a provider | `server/platform/events/outbox-worker.ts:257-269` |
| A delivered event never reaches a subscriber added later (subscribers are looked up at delivery; only `pending` and `failed` rows are claimed) | same file, `:175-180`, `:450-451` |
| For a company that is not active, an `active_only` subscriber is marked done without being called | same file, `:295`, `:481-482` |
| The worker runs the outbox loop only, with a pool of 2 | `server/platform/process/start-worker.ts:95`, `:117` |
| `ledger_worker` has no `USAGE` on `financial` | `migrations/0061_financial_grants.sql:2`, `:8`; gate row G5-02 |
| The "latest correction" fragment is `SELECT x.*` | `server/modules/financial_normalization/infrastructure/latest-correction.ts:6` |
| A unit of work sets `app.company_id` for its transaction | `server/platform/db/unit-of-work.ts:459` |

### 2.3 Where the sources disagree

| # | Sources | What conflicts | Ruling |
|---|---|---|---|
| C6-01 | Doctrine; roadmap; EVENT and INFRASTRUCTURE; CORRECTION; DOMAIN SUMMARY; prototype | Five state lists for one thing | One mapping, §4.3 |
| C6-02 | Roadmap, INFRASTRUCTURE, DATA: `sync_queue` **and** sync records | Two tables could own the status | `sync_records` is the queue (its waiting rows); `sync_attempts` is history. No `sync_queue` |
| C6-03 | CORRECTION: statuses `synced`, `*_post_sync`, a flag and a sync status on the correction record. EVENT: Financial Normalization updates on `AccountingSyncSucceeded` and `FinancialControlApproved`. Against: append-only records; sync never writes `financial` | Who stores sync state | Only `accounting`. All of those are worked out for display. No subscription by Financial Normalization |
| C6-04 | Doctrine, SERVICE, prototype: controls are "override requests" that alter approved records. CORRECTION: a void or adjustment does that | A second correction path | A control only accepts a difference or leaves an item out (appendix) |
| C6-05 | CORRECTION: a manager's request "enters the Financial Controls queue" | Where requests live | They stay in `financial`; the screen reads `GET /api/v1/financial/correction-requests`. Nothing here creates one (invariant 9) |
| C6-06 | CORRECTION: the next sync cycle pushes a correction. Doctrine: automatic or manual is the CEO's choice | When it goes | Queued by itself; sent when sending is allowed |
| C6-07 | INFRASTRUCTURE and MULTITENANCY: keys in environment variables. SERVICE: `configureProvider(…, credentials, …)` | Where keys live | None in this phase; open for the real-connection job |
| C6-08 | EVENT: accounting consumes timesheet, stock and equipment events. INFRASTRUCTURE adapter lists no stock or equipment. Prototype entities: invoice, payroll, customer, job | What is sent | Expense entries only |
| C6-09 | EVENT, DATA, INFRASTRUCTURE, roadmap, D-17: accounting subscribes to record events. Code: §2.2 rows 2 and 3 | Events cannot fill the queue reliably | No subscriber; a sweep compares state (§4.4) |
| C6-10 | INFRASTRUCTURE: a stuck job returns to `pending`. OBSERVABILITY: alert at 30 minutes | A stuck send may have arrived | Outcome unknown; a person answers |
| C6-11 | INFRASTRUCTURE: sync, reconciliation and scheduler workers. Code: the outbox only | Nothing can send | Periodic tasks in the platform (§4.1) |
| C6-12 | Doctrine: an "assigned user" investigates; prototype assigns managers. AUTH: managers do not see sync records | Who works on it | CEO only; no assignment |
| C6-13 | JOB_DOMAIN: closure means "ready for accounting sync". EVENT: queued at approval | Whether closing gates sending | Closing gates nothing |
| C6-14 | Settings Doctrine: entities map to providers | One cost in two sets of books counts twice | One destination per record |
| C6-15 | SERVICE: `createFinancialControl(financialRecordId, …)` | Controls act on records | They act on comparison items |
| C6-16 | API: `/exceptions/` is its own namespace; roadmap names none | Routes | Four namespaces |
| C6-17 | Prototype states `connected`, `requires_reconnect` | No connection exists | `enabled`, `disabled`, and availability |
| C6-18 | Phase 0 and its test: worker pool 2 | A second loop needs a connection | 3 |
| C6-19 | Scheduler Doctrine, INFRASTRUCTURE: every scheduled execution is audited | A task every few seconds would fill the log with nothing | Those rules are for the CEO's automation schedules. A task audits what it changes or sends |
| C6-20 | CORRECTION: a failed correction sync is flagged in the Reconciliation Centre. This plan: it is a record that needs attention, not an exception, and comparison may come later | Where it shows | On the records list (`needs_attention`, `correctionRequired`), which the reconciliation screen shows too |

**Wording changes, made on December 31, 2026 with the owner's approval:** CORRECTION "Original record status after correction", "Accounting sync impact" and "enters the Financial Controls queue" (C6-03, 05, 06, 20); canonical Financial Controls Doctrine (C6-04); DOMAIN SUMMARY record lifecycle (C6-01, 03); EVENT consumers (C6-03, 09); DATA and INFRASTRUCTURE queue tables and pipeline (C6-02, 09, 10); SERVICE module 9 surface (C6-07, 15); the roadmap, if 6.4 comes later.

---

## 3. DATA MODEL (parts 6.1 to 6.3)

### 3.1 Conventions

As Phase 5 §3.1. Every table has `company_id uuid not null` with a key to `tenant.companies`, in every primary and unique key. Money `numeric(30,2)`. Times `timestamptz`. No row is deleted; no role has `DELETE` or `TRUNCATE`. No table holds a credential, a person's name, or any description, note or reason taken from `financial`. Provider `P`: `quickbooks`, `xero`, `freshbooks`, `zoho`, `simulated`.

### 3.2 Tables

**T6-1 `accounting.settings`** (one row per company, made at the first save): `default_provider P null`, `sync_mode` (`manual` default, `automatic`), `retry_enabled` (true), `retry_minutes` (15, 30, 60 default, 240, 1440), `send_from date null`, `version int`, `updated_by`, `updated_at`. With no row, the settings are the defaults at `version` 0.

**T6-2 `accounting.providers`**, key `(company_id, provider)`: `enabled`, `changed_by`, `changed_at`.

**T6-3 `accounting.sync_records`**: one per expense entry. It owns the status.

| Columns | Rules |
|---|---|
| `sync_id`; `record_id` | `record_id` unique, key to `financial.records` |
| `job_id`, `approved_on date`, `reference` | Copied once. `reference` = `ledger:<record_id>`, for ever |
| `provider` | May change only while the row holds `nothing`, is not `syncing`, not unsettled and not `needs_check`; an answer `attempt` or `unchanged` puts it back to that attempt's |
| `status` | `pending`, `syncing`, `synced`, `failed`, `needs_attention`, `not_needed` |
| `current_sequence`, `current_correction_id`, `current_amount`, `currency`, `current_voided`, `current_entry_date`, `current_category` | What Financial last answered |
| `held_state` (`nothing` default, `present`, `removed`), `held_amount`, `held_entry_date`, `held_category`, `held_sequence`, `held_attempt_id` | What the other books are recorded as holding. Values set exactly when not `nothing`; `removed` holds 0.00 |
| `answer_note` | The note of the last `current`, `nothing` or `unchanged` answer (in lines, 10 to 500) |
| `external_id`, `confirmed_how` (`provider`, `by_hand`), `confirmed_by`, `confirmed_at` | `external_id` is optional. `confirmed_by` exactly for `by_hand` |
| `queued_at` | Set when the row is made, when it leaves `synced` or `not_needed`, when an accepted send still differs, when a person's answer leaves it differing, when it changes provider, and when "do not send" is undone |
| `send_request_id` | A request naming this row. It covers it until a send is **accepted**, a person answers, or the row is excluded |
| `attempt_id`, `leased_until`, `attempt_count`, `first_attempt_at`, `next_attempt_at`, `failure_code` | The count is of `refused` and `not_reached` sends of the current value. `failure_code`: a provider's code, or `max_retries`, `cannot_correct`, `outcome_unknown`, `late_answer`, `before_send_from` |
| `needs_check`, `check_attempt_id` | Set by a late answer (§4.3); only a person clears it. True only on a `syncing` or `needs_attention` row |
| `excluded_at`, `excluded_by`, `exclude_reason` | "Do not send" (reason: in lines, 10 to 1,000) |
| `correction_required_for` | The correction last reported by `accounting_sync_correction_required`; cleared when nothing differs |
| `created_at`, `updated_at` | |

**T6-4 `accounting.sync_attempts`**

| Columns | Rules |
|---|---|
| `attempt_id`, `sync_id`, `attempt_no` | `(company_id, sync_id, attempt_no)` unique |
| `provider`, `reference`, `operation` (`create`, `update`, `void`), `send_key uuid` | A new key for each attempt |
| `amount`, `currency`, `entry_date`, `category`, `job_id`, `sequence`, `correction_id` | The payload, frozen. `correction_id` null before any correction |
| `follows_correction`, `simulated`, `request_id` and `requested_by` (both null: automatic), `created_at` | |
| `prior` | What the row held before this send (`held_*`, `external_id`, `held_attempt_id`, `confirmed_how`, `confirmed_by`, `confirmed_at`), frozen |
| `called_at` | Set by step 2, just before the call. Null means no call was made |
| `outcome` (`accepted`, `refused`, `not_reached`, `unknown`, `not_made`), `error_code`, `external_id`, `finished_at` | Written once |
| `late_outcome`, `late_external_id`, `late_at` | An answer arriving after `outcome` |
| `settled_as` (`attempt`, `current`, `nothing`, `unchanged`, `another`), `settled_by`, `settled_at` | A person's answer to an unknown one; written once. `another`: they named a different attempt |

A row is **unsettled** (`needs_attention`, `outcome_unknown`) while `attempt_id` points at an attempt with outcome `unknown`, no `settled_as` and no `late_outcome`.

**T6-5 `accounting.send_requests`**: `request_id` (caller's), `provider`, `requested_by`, `scope` (`all`, `records`), `cutoff`, `record_ids` (the ids asked for, null for `all`; written at insert and never changed), `record_count` (for `all`: the rows it covers when asked), `created_at`, `ended_at`, `ended_how` (`done`: nothing is left under it, also when newer requests took its records over; `lapsed`, `withdrawn`, `provider_off`).

**T6-6 `accounting.sweep_state`** (one row per company): `recent_watermark`, `recent_cursor` (null when a recent pass is finished), each for records and for corrections; `full_cursor`, for records only (the entries show their corrections).

### 3.3 Triggers and checks

| Name | What it refuses |
|---|---|
| `sync_attempts_frozen` | A change to anything written at insert; a second `outcome`, `late_outcome` or `settled_as`; `not_made` with a `called_at`, any other outcome without one; `called_at` after an outcome; `late_outcome` without an outcome or after `not_made`; `settled_as` on any outcome but `unknown` |
| `sync_records_held_needs_evidence` | A change of `held_*`, `external_id` or `confirmed_*` unless (a) `confirmed_how = 'provider'` and the attempt `held_attempt_id`, **which is the row's `attempt_id`** and which no person has settled, on a row that was `syncing` or `needs_attention` and still holds what that attempt's `prior` says, has `outcome` or `late_outcome` `accepted` with the same values (`external_id` apart: an accepted `update` or `void` without one keeps the row's; a `create` without one leaves it empty), or (b) the database role is not `ledger_worker` and the result is `by_hand`, `nothing`, or exactly the `prior` of an attempt of this row (the answer `unchanged`) |
| `sync_records_status_check` | `synced` holding `nothing`; `syncing` without an attempt and a lease; `needs_check` in any other status than `syncing` or `needs_attention` |
| `sync_records_fixed` | A change of `record_id` or `reference`; `ledger_worker` clearing `needs_check`; of `provider` unless the row holds `nothing`, is not `syncing`, has no unsettled attempt and none called without an outcome, and is not `needs_check`; the one exception is a role other than `ledger_worker` restoring the provider of an attempt of this row that was accepted, in time or late, or is unknown (an answer `attempt` or `unchanged`) |
| `providers_simulated_test_only`, the same on attempts | The simulated provider unless `accounting.is_test_database(current_database())`, true only for names ending in `_test`. `simulated` is true exactly for that provider |

**Write order** in one unit: the attempt's `outcome`, `late_outcome` or `settled_as` first; then `held_*`; then `provider`, in a statement of its own when held or flag columns change with it. No constraint or trigger names a role of a person.

### 3.4 Grants and the two views

| Table | `ledger_app` | `ledger_worker` |
|---|---|---|
| `settings`, `providers` | select, insert, update | select |
| `sync_records` | select; update `provider`, `status`, `current_*`, `held_*`, `external_id`, `confirmed_*`, `queued_at`, `send_request_id`, `attempt_id`, `attempt_count`, `next_attempt_at`, `failure_code`, `needs_check`, `excluded_*`, `exclude_reason`, `correction_required_for`, `answer_note`, `check_attempt_id`, `updated_at` | select, insert, update all but `record_id`, `reference`, `excluded_*`, `exclude_reason`, `answer_note` |
| `sync_attempts` | select; update `settled_*` | select, insert; update `called_at`, `outcome`, `error_code`, `external_id`, `finished_at`, `late_*` |
| `send_requests` | select, insert; update `ended_*` | select; update `ended_*` |
| `sweep_state` | select; update | select, insert, update |

`ledger_runtime` gets nothing.

**`financial` (job M2).** The worker gets `USAGE` on the schema and `SELECT` on two views, and **no right on any table**:

| View | Columns | Rows |
|---|---|---|
| `financial.accounting_expenses` | `company_id`, `record_id`, `job_id`, `currency`, `amount`, `voided`, `sequence`, `correction_id`, `entry_date`, `category`, `approved_at` (the values are the current ones) | Expense entries |
| `financial.accounting_expense_changes` | `company_id`, `record_id`, `correction_id`, `approved_at` | Corrections of expense entries |

The second view is there because finding recent corrections needs the index on `correction_records`, which the first cannot use. `ledger_app` gets `SELECT` on both.

- **Rights.** Both are owned by the owner role and run with the owner's rights (PostgreSQL's default), so the reader needs nothing on the tables.
- **`security_barrier = true`**, so that a condition of the reader cannot be run over rows the view leaves out.
- **Company.** Each filters `company_id = nullif(current_setting('app.company_id', true), '')::uuid`: without a company set it shows nothing. The worker can set any company, so this guards against mistakes, not against a hostile role; one database per company (D-18) is the real limit.
- **What the worker can still learn:** with the worker ids in its events it can join an expense amount to a person (claims, never pay).
- **Phase 9.** A view with the owner's rights is not covered by the tables' Row Level Security, and the owner is a superuser here. The filter above is the views' isolation; Phase 9 keeps it or gives the views a non-superuser owner.
- **Measured** (the PM, December 30, 2026: PostgreSQL 16, one company, 100,000 expenses among 200,000 records, 40,000 corrections, as `ledger_worker`, barrier and filter on): one record 0.1 ms and 500 ids 3.6 ms, by index; a recent page of 30 minutes 0.3 ms by the `approved_at` index; changes 0.1 ms, 53 ms over 90 days. A page near the start of the full pass took 185 to 346 ms, because every later record's correction was looked up before sorting. The view now ends in `ORDER BY approved_at, record_id`, so with a parallel plan only the page's are: 55 to 116 ms; without one, 270 ms. Accepted, once a minute. No reader relies on that order.
- **Latest correction** is written once, in the first view. The records route keeps its own fragment; G6-22 compares them.

The worker reads `identity` and `tenant.companies`, which `ledger_runtime` already may.

### 3.5 Indexes

`sync_records`: `(company_id, provider, status, queued_at, sync_id)`; `(company_id, send_request_id) WHERE send_request_id IS NOT NULL AND status IN ('pending','syncing','failed','needs_attention')`; `(company_id, queued_at, sync_id) WHERE status IN ('pending','failed') AND excluded_at IS NULL AND NOT needs_check` (the claim); `(company_id, leased_until) WHERE status = 'syncing'`; `(company_id, created_at, sync_id)`; `(company_id, job_id, created_at, sync_id)`. `sync_attempts`: the unique key. `financial` already has the `approved_at` indexes (`migrations/0059`).

### 3.6 Personal data and erasure

`exclude_reason` and `answer_note` are free text and can name a person: erasable on request, by the Phase 9 erasure command, as Phase 5 §3.11. Audit copies stay. The rest is ids of who acted.

---

## 4. DOMAIN MODEL

### 4.1 Platform: periodic tasks

Built first, for Phase 8 too.

- `ModuleRegistration.workerTasks?: (deps) => readonly { name; everyMs; run(job) }[]`; names checked at start-up.
- **One serial loop** beside the outbox loop: a task runs when its interval has passed, never twice at once in a process, one `active` company after another (read by the platform from `tenant.companies`).
- `job` carries the company, a system context without causation (component = the task's name), `runInTransaction`, and a stop signal. `run` is outside any transaction and opens short units itself, one at a time, each with a 5 s lock timeout.
- A task that throws is logged and runs again. `stop()` raises the signal, which means "start nothing new": **the step in hand, a provider call included, finishes** (at most its timeout).
- Two processes are kept apart by row leases, never by memory. **Pool `max: 3`** (2 for the outbox, 1 for this loop).

Tasks here: `accounting.sweep` (60 s), `accounting.send` (15 s).

### 4.2 Providers

An adapter states `availability` (`not_available`, `available`) and whether it can `update` and `void`. `send(operation, reference, sendKey, payload, externalId|null)` (the known external id) has a 30 s timeout and answers `accepted` (with the provider's id, if any), `refused` (a code of letters, digits, `_`, `.` and `-`, at most 64; anything else is kept as `refused`), `not_reached` (known that nothing arrived) or `unknown`; a thrown error or timeout is `unknown`, and nothing of the error is logged or kept. The reference names the record for ever; the send key names one send, so a `create` after a `void` is not taken for a repeat.

The four real adapters have no network code and cannot be switched on. **The simulated provider** exists only when the module factory was given `simulatedProvider` (the real registry never does) **and** the database name ends in `_test` (checked by the use case, by the send task and by the triggers). Without both it is never listed. Whatever it touches says `simulated: true`. No fact about a real provider is in this design.

### 4.3 One state machine

`status` is the only status. What the other books hold is kept apart in `held_*`.

| Stored | Display (`accountingStatus`) | Doctrine, roadmap | Prototype |
|---|---|---|---|
| no row | `not_queued` | — | — |
| `pending` | `waiting` | Pending; Retry Required | `pending`, `retry_required` |
| `syncing` | `sending` | Syncing | `syncing` |
| `synced` | `sent`, or `recorded_by_hand` | Synced | `synced` |
| `failed` (will be retried) | `retry_required` | Failed → Retry Required | `failed` |
| `needs_attention`, or `needs_check` | `needs_attention` | `requires_manual_intervention` | — |
| `not_needed` | `not_needed` | voided before it was sent | — |
| `excluded_at`, any status but `syncing`, and no `needs_check` | `do_not_send` | — | — |

**Differs:** the record is voided and `held_state = 'present'`; or it is not voided and `held_state` is not `present`, or amount, entry date or category are not the held ones. A correction of anything else sends nothing.

**Worked out, never stored:** `correctionRequired` = `held_state <> 'nothing'` and differs. This is `sync_correction_required` and `*_post_sync`; `waiting`/`sending` is then the correction's `pending`, `synced` again `correction_synced`, `retry_required`/`needs_attention` `correction_sync_failed`.

A never-attempted row holding `nothing` with `approved_on` before `send_from` is `not_needed`, whatever differs; nothing reopens it while that is so. **Never attempted** means no attempt row exists; one that was `not_made` counts as an attempt, and such a row is stopped with "do not send".

#### The state tables

A **sent value** is (voided, amount, entry date, category). States: **P** `pending`, **S** `syncing`, **Y** `synced`, **F** `failed`, **M** `needs_attention`/`max_retries`, **K** `needs_attention`/`cannot_correct`, **C** `needs_attention`/`late_answer` (`needs_check`), **U** unsettled, **X** `not_needed`.

Effects used in the cells (request; `queued_at`; `next_attempt_at`; count; `failure_code`):

| Effect | Status | Request | `queued_at` | Next attempt | Count | Code |
|---|---|---|---|---|---|---|
| `fresh` | P | cleared | now | cleared | 0 | cleared |
| `again` | P | kept | kept | cleared | 0 | cleared |
| `done` | Y if it holds something, else X | cleared | kept | cleared | 0 | cleared |
| `keep` | unchanged; new current values are stored | kept | kept | kept | kept | kept |
| S (claim) | S | kept | kept | cleared | kept | cleared |
| K (claim) | `needs_attention` | kept | kept | cleared | kept | `cannot_correct` |

`✗` is a refusal (`409` with that code). `—` cannot happen, for the reason given.

| Trigger \ state | P | S | Y | F | M | K | C | U | X |
|---|---|---|---|---|---|---|---|---|---|
| Sweep, same sent value | keep | keep | keep | keep | keep | keep | keep | keep | keep |
| Sweep, new value that differs (never before `send_from`) | keep | keep | `fresh` | `again` | `fresh` | `fresh` | keep | keep | `fresh` |
| Sweep, new value, nothing differs | `done` | keep | keep | `done` | `done` | `done` | keep | keep | keep |
| Claim (`WHERE status IN ('pending','failed')`, not flagged, not excluded) | S, K or `done` | — claim | — claim | S, K or `done` | — claim | — claim | — claim | — claim | — claim |
| Lease passed | — only S | not called: `not_made`; called: U | — | — | — | — | — | — | — |
| New default, row holds nothing | `fresh`, moved | keep | — holds | `fresh`, moved | `fresh`, moved | — holds | keep | keep | provider only |
| Any provider change, row holds something | keep | keep | keep | keep | keep | keep | keep | keep | keep |
| `sendFrom` later, never attempted, holds nothing | X, request cleared, `before_send_from` | — attempted | — holds | — attempted | — attempted | — holds | — attempted | — attempted | keep |
| Any sweep, new value or not: holds nothing and no longer shut out by `send_from` | keep | keep | — holds | keep | keep | — holds | keep | keep | `fresh` if it differs; else `done` |
| Ask to send this record (excluded: ✗`NOT_WAITING`) | new request | ✗`NOT_WAITING` | ✗`NOT_WAITING` | ✗`NOT_WAITING` | ✗`NOT_WAITING` | ✗`NOT_WAITING` | ✗`NOT_WAITING` | ✗`NOT_WAITING` | ✗`NOT_WAITING` |
| Retry (excluded: ✗`EXCLUDED`) | keep (`200`) | ✗`NOT_RETRYABLE` | ✗`NOT_RETRYABLE` | `again`, new request | `again`, new request | `again`, new request | ✗`SETTLE_FIRST` | ✗`SETTLE_FIRST` | ✗`NOT_RETRYABLE` |
| Do not send | flag, request cleared | ✗`SENDING` | as P | as P | as P | as P | ✗`SETTLE_FIRST` | ✗`SETTLE_FIRST` | as P |
| Undo do not send | flag off, `queued_at` now | — not excluded | as P | as P | as P | as P | as P | — not excluded | as P |
| Answer `attempt` | ✗`NOT_UNSETTLED` | ✗`SENDING` | ✗`NOT_UNSETTLED` | ✗`NOT_UNSETTLED` | ✗`NOT_UNSETTLED` | ✗`NOT_UNSETTLED` | `fresh` or `done` | `fresh` or `done` | ✗`NOT_UNSETTLED` |
| Answer `current` or `nothing` | `fresh` or `done` | ✗`SENDING` | as P | as P | as P | as P | as P | as P | as P |
| Answer `unchanged` (that attempt an `update` or `void`; else ✗`ANSWER_NOT_OFFERED`) | ✗ | ✗`SENDING` | ✗ | ✗ | ✗ | ✗ | `fresh` or `done` | `fresh` or `done` | ✗ |

A person's answer clears `needs_check` and follows only from **differs or not**: `fresh` if the record then differs from what is held, else `done`, whatever the reason was and whether or not the value is new. So `nothing` really returns a row to waiting. A never-attempted row that then holds `nothing` before `send_from` is `not_needed`, `before_send_from`, from any state.

A row that had stopped (M, K) takes a new value as `fresh`, not `again`: an older request, which may still be open, was not for that value. A waiting one (P, F) goes with the value it has when it is sent.

**Recording an outcome** (step 3, and a late answer that is the answer) **always leaves `syncing`**, whatever flags the row has. The flag blocks claims, never recording.

| Outcome | Row without `needs_check` | Row with `needs_check` |
|---|---|---|
| `accepted` | held from the attempt; `fresh` if it still differs, else `done` | held from the attempt; C, request cleared |
| `refused`, `not_reached` | If the sent value is no longer the attempt's: `again` (`done` if nothing differs). Else count + 1; F with next attempt set, or M (retries off, or 5). Request and `queued_at` kept | C; count + 1; next attempt cleared |
| `unknown` | U, `outcome_unknown`; request and `queued_at` kept | U |
| `not_made` | P; request, `queued_at`, count kept; next attempt cleared; audit `_queue_changed`. `done` if nothing differs any more | C |

**A late answer** is `accepted`, `refused` or `not_reached` for an attempt that already has an `outcome`. A late `unknown` says nothing: it is neither stored nor audited, flags nothing, and leaves room for the real answer.

- **To the attempt the row is unsettled on:** it **is** the answer. Write `late_outcome`, then apply the table above. No person is needed.
- **Otherwise** (a person answered, or a newer attempt exists): write `late_outcome`. If it contradicts the person (`accepted` where they did not answer `attempt`, `refused` or `not_reached` where they did) or a newer attempt exists: set `needs_check`, `check_attempt_id`. P, Y, F, M, K, X then become C (request and next attempt cleared); S and U keep their status. Else it is only shown.

**Every change names the row's provider:** kept; the attempt's (`attempt` and `unchanged`, holding something); or the default one (holding `nothing`, not `syncing`, unsettled or flagged), kept if there is none.

The unit that stores a new sent value while the books hold something and it differs, or that sets `held_*` and leaves a difference, writes `accounting_sync_correction_required` if the correction is not `correction_required_for`. So each new correction that changes sent values has its entry, one that lands during `syncing` included.

`not_needed` is not final: an adjustment can reinstate a voided record. An excluded row shows `do_not_send` in every status but `syncing`, unless it is flagged: `needs_check` always shows as `needs_attention` and is always counted there.

### 4.4 Filling: the sweep

The only filler (C6-09). Per company:

1. **Existing rows are always kept up to date**, whatever the default provider. **New rows** need a default provider that is enabled.
2. **Recent:** expense entries and corrections approved since the watermark less 15 minutes, in pages of 500, **to the end**. If the run's time (10 s) is spent, the cursor is saved and the next run goes on from it; the watermark moves only when the end is reached.
3. **Full pass:** the next 500 expense entries from a cursor that goes round all of them. This finds a row committed late with an older time: nothing is lost, only later (100,000 entries, about 3½ hours).
4. Each record that may change: one unit. Take the provider lock (shared, §4.8), read the settings, lock its row if any, **then** read the view in a new statement. No row: insert (`ON CONFLICT DO NOTHING`) if there is a default, `approved_on` (UTC day) is on or after `send_from`, and it is not voided. Else apply §4.3. A row the table lets move, holding `nothing`, takes the default provider. The watermark starts at `send_from`.

A new row writes `accounting_sync_queued`; a change of status or provider writes `accounting_sync_queue_changed` (§8). New current values alone need no entry: Financial's own correction has one. Running twice changes nothing.

### 4.5 Sending

**Fixed rules.** Only the current value goes out, as Financial answers it; accounting computes no amount. What is sent is frozen on the attempt. "Before or after sending" is read from the row under its lock, never from the order of events. No provider call is inside a transaction. A row the other books hold, or may hold, stays with that provider. Approving a correction takes no accounting lock and writes nothing here.

**Eligible:** `pending` or `failed`; `next_attempt_at` null or past; not excluded; not `needs_check`; provider enabled and available; and one of: mode `automatic`; `send_request_id` names an open request of that provider; `queued_at` is at or before the newest `cutoff` of that provider's open `all` requests. All of this is in the claim's `WHERE`, so a row that may not go blocks none that may.

**One run, per company**

0. **Lapse.** For each person with an open request who may no longer send: end their requests, `lapsed`. **Done.** An open request made over a minute ago under which nothing is left ends as `done`: no row that is not excluded and not flagged is `pending`, `syncing`, `failed` or `needs_attention` and carries it (`records`), or is of its provider and was queued at or before its `cutoff` (`all`). So the CEO sees whether a sending is finished, and old requests do not pile up.
1. **Claim (one unit).** Shared provider lock. One eligible row, oldest `queued_at`, `FOR NO KEY UPDATE SKIP LOCKED`. Company active. Read the view in a new statement; store it. Nothing differs → `done`; next row. Operation: held not `present` → `create`; present and voided → `void`; else `update`. The payload is the current values the view gives, a `void`'s too. If the adapter cannot, or it is an `update` or `void` of an entry a person typed (`by_hand`, no `held_attempt_id`, no `external_id`): K, no attempt. Else insert the attempt (with the request's asker), `syncing`, lease 2 minutes.
2. **Just before the call (one unit).** Lock the row and check: `attempt_id` is still this attempt, it has no outcome, the row is not `needs_check`, the lease is ahead, the company is active, the provider is still enabled, and, unless the mode is `automatic`, the request it was made under is still open (the attempt stores its `request_id`) **and its asker may still send** (else the request lapses). If so set `called_at`, write `accounting_sync_started` and commit, then call. If not, and the attempt has no outcome: `not_made` (§4.3), no entry of a send.
3. **Record (one unit).** Lock the row. If the attempt already has an outcome: it is a late answer (§4.3). Else write the outcome, then apply the outcomes table of §4.3, reading the view again where it compares. If the unit cannot get a lock (a provider switch over very many rows), it is tried again until the lease ends: an answer in hand is not lost to a wait.

A company's run has a budget of 30 s and at most 20 sends. One send that times out (30 s) spends the budget, so a provider that hangs costs one send per run.

**The cases**

| | Case | What happens |
|---|---|---|
| a | A correction is approved while the record is `syncing` | The approval does not wait. Accepted: the old value is held, the row is `fresh`. Refused: `again` |
| b | The correction's event arrives before the creation event | Nothing consumes events. Corrected before first seen: one `create` of the corrected value |
| c | A second correction follows one whose sending failed | The row takes the latest value; the send goes from what the other books hold straight to it. The first correction's value is never sent. An unsettled earlier send is answered by a person first |
| d | The process stops after the provider accepted and before it was recorded | As (e) |
| e | A `syncing` lease has passed | The task locks the row. No `called_at`: no call was made, `not_made`. Else `unknown`: U, and **nothing is sent** until the answer comes late or a person gives it |
| f | Two workers, or a worker and a retry, take one row | `SKIP LOCKED` and the status let one claim it. Retry follows §4.3, under the row lock. Step 3 is fenced by `attempt_id` and by the attempt having no outcome |
| g | The provider is switched off or replaced mid-way | The switch takes the provider lock exclusively: it waits for claims and for step 2, not for calls. A call not yet begun is `not_made`; one already out is recorded truthfully. A withdrawn request acts the same way. Open requests of a provider switched off end. Rows holding `nothing`, not unsettled and not flagged, take the new default; the others stay. A row that waits to be sent (`waiting` or `retry_required`) at a provider that is off shows `blocked: provider_off`; one that is `sent` has nothing to wait for and does not |
| h | A void arrives for a record never sent | No row: none is made. A waiting or known-failed row: `not_needed`. `syncing`: (a). Unsettled: answered first |
| i | The CEO is demoted, or the company suspended, between asking and sending | A request lapses **if its asker may not send when the task next looks** (demoted and restored in between: it stands). Automatic mode is the company's setting and stands whoever set it. A suspended company gets no run; suspended after the claim: step 2 stops the call. A demotion after step 2 does not stop that one send |

### 4.6 What a person records: "what the other books hold now"

One command for every case where The Ledger cannot know or is wrong. Allowed in every status but `syncing`. Four answers:

| Answer | Held becomes | Allowed (§4.3) |
|---|---|---|
| `attempt` | The named attempt's values (`removed` for a `void`) | U: the unknown attempt. C: `check_attempt_id`. U with `needs_check`: either. Not offered (`ANSWER_NOT_OFFERED`) for a send the provider refused and never accepted: `current` says it |
| `unchanged` | What the books held **before that attempt** (its `prior`), on its provider | An `update` or `void` that did not arrive: the unknown one (U), or `check_attempt_id` (C). For a `create` only `nothing` is offered, which means the same. Offered only while `prior` is still the last word on the books: what is held equals it (state, values, id), or is exactly what that very attempt made (its id and its sequence: a newer value typed over it keeps the id), and no other send is in question: none unsettled, and on a flagged row none accepted late. Else (a later send was accepted or answered `attempt`, or a person said `current` or `nothing` since) `ANSWER_NOT_OFFERED`: `current` or `nothing` is then the true answer |
| `current` | The record's current values; `removed` with 0.00 if voided; `nothing` if voided and nothing was ever held. The CEO names the `sequence` seen | Any status but `syncing` |
| `nothing` | `nothing` | Any status but `syncing` |

`attempt` and `unchanged` put the row back on that attempt's provider, since that is whose books they describe. `external_id` and `held_attempt_id`: `attempt` takes the attempt's (an `update` or `void` with no id keeps its `prior`); `unchanged` restores `prior`; `current` keeps both while the row already held an entry (a removed one that is typed again is a new entry), else has none; `nothing` clears both. `current`, `nothing` and `unchanged` need a short note. An optional `externalId`, with `attempt` and `current` only (else `400`), replaces the id; for `current` one that differs clears `held_attempt_id`. An optional `doNotSend` reason, which excludes the row in the same unit and writes the exclusion's own entry, so that in automatic mode "it is not there" need not mean "send it now". An **unsettled** or flagged row must be answered before anything else is done with it. Under the shared provider lock and the row lock it reads Financial afresh, writes `settled_as` on an unsettled attempt, then `held_*` (`by_hand`; `unchanged` restores `prior`, how it was confirmed included), clears `needs_check`, and follows §4.3: it never says `synced` while something differs, and a never-attempted row before `send_from` stays `not_needed`. A row then holding `nothing` takes the default provider. In manual mode nothing goes until asked again.

| Dead end | How it ends |
|---|---|
| A sent cost was deleted in the other books | `nothing`: it waits again (sent when asked, or at once in automatic mode); with `doNotSend` it is not sent |
| A cost was typed into the other books by hand | `current`: `recorded_by_hand`, nothing sent |
| A send whose outcome is unknown | `attempt`, `current` or `nothing`; for an `update` or `void` that did not arrive, `unchanged` (never `nothing`, which would make a second entry) |
| The provider was replaced or switched off with rows waiting | Rows holding nothing follow the new default by themselves. A correction of a held row: enter it there and answer `current`; or delete it there and answer `nothing`, and it goes to the new one; or switch the old one on again |
| The update or void cannot be done by the adapter | Do it by hand, answer `current` |
| The wrong start date | Move it later: never-attempted rows before it become `not_needed`. Records already held are answered one by one |

**Do not send** (up to 200 records, a reason) and **Retry** (a one-record request with a server-made id) follow §4.3.

### 4.7 What accounting asks Financial Normalization

Exported from its `index.ts`, called with the caller's unit (not ports, not `humanOnly`), reading only the two views: `listExpensesApprovedAfter(uow, after, limit)`, `listExpenseChangesAfter(uow, after, limit)` (keyset, `limit` ≤ 500), `readAccountingFacts(uow, recordIds ≤ 500)` (the first view's columns).

`entry_date` is the current date incurred; `category` the current one. Job cost totals are not touched.

### 4.8 Locks

After the acting user, and after Phase 5's 9a and 9b, though nothing here locks a `financial` row (the worker cannot): **10a** advisory lock `accounting.provider:<company>` (shared to sweep a record, to claim, for step 2, to record an answer, to ask to send, to retry and to answer; exclusive to change settings, switch a provider or withdraw a request) → **10b** `sync_records` `NKU`, ascending `sync_id` → the `send_requests` row.

A request's `cutoff` and a row's `queued_at` are both `clock_timestamp()`. A sweep that wrote its row before the CEO asked and committed after is included, although the CEO did not see it; the gap is one short unit.

**Size of a switch.** A new default or a later `sendFrom` changes its rows in one unit, in pages of 1,000: over 100,000 waiting rows about 15 s, during which sweeps and claims wait or try again at their next run. Accepted for so rare an act.

### 4.9 Who may act

`domain/access-policy.ts`, one named act each, all `["ceo"]`: `readAccounting`, `changeSettings`, `switchProvider`, `sendRecords`, `recordHeld`, `excludeRecords`. No route, use case or database object names a role. Managers, workers and clients get `403`; another company's id `404`. Each command calls `lockAndConfirm`.

### 4.10 Credentials

No route accepts one. **After** the role check, a body holding, at any depth, a field named (ignoring case and `_`) `apiKey`, `apiSecret`, `clientId`, `clientSecret`, `accessToken`, `refreshToken`, `token`, `secret`, `password` or `credentials` is `400 CREDENTIALS_NOT_ACCEPTED`; any other unknown field is `400`. Bodies are not logged. No column, variable or configuration holds one.

---

## 5. USE CASES

HTTP commands: one unit; authority, locks, read, check, write, audit, event. HTTP **never calls a provider**, never sweeps, never writes `financial`.

| UC | Command: input | Checks and writes | Repeat |
|---|---|---|---|
| UC6-01 | Change settings: `version` (0 before the first save), mode, retries, `sendFrom` | Stale `version` `409 RECORD_CHANGED`; `sendFrom` not after today. An earlier date resets the sweep; a later one makes never-attempted rows before it `not_needed`, the count audited (§4.8). A date once set can be changed, not taken away (`400`) | Same values: `200` |
| UC6-02 | Enable: provider, `sendFrom` (if none yet; default today) | `available`, else `422 PROVIDER_NOT_AVAILABLE`. Another `sendFrom` than the one set is `400`. Becomes default if there is none, and the sweep then starts again from `sendFrom` | `200` |
| UC6-03 | Disable | Ends its open requests. Disabling the default leaves none. A provider that is not listed and not on is `422 PROVIDER_NOT_AVAILABLE` | `200` |
| UC6-04 | Set the default | Enabled, else `409 PROVIDER_NOT_ENABLED`. Rows holding `nothing`, not `syncing`, unsettled or `needs_check`, move to it, their request cleared; rows already on it stay as they are | `200` |
| UC6-05 | Ask to send: `requestId`, `provider?` (default), `all` or `recordIds` (1 to 200) | Enabled, else `409 PROVIDER_NOT_ENABLED`. `all`: `cutoff` now; no row is written. Records: each a `pending` row of that provider, not excluded (`409 NOT_WAITING`), stamped. A record is under one such request at a time: the newer takes it over, and withdrawing that one does not give it back | Same scope, provider and set of ids, whatever became of the rows since: `200`; else, or from another person, `409 ID_IN_USE` |
| UC6-06 | Withdraw a request | Open | Ended: `200` |
| UC6-07 | Retry: record | §4.3 (`409 NOT_RETRYABLE`, `SETTLE_FIRST`, `EXCLUDED`); its provider enabled (`409 PROVIDER_NOT_ENABLED`) | `pending`: `200` |
| UC6-08 | What the other books hold (§4.6): record, `answer`, `attemptId` (for `attempt` and `unchanged`, `400` without), `sequence` (for `current`), `version` (for `current` and `nothing`, `400` without: the record's as the person saw it), `note`, `externalId?`, `doNotSend?` | `409 SENDING`, `NOT_UNSETTLED`, `ANSWER_NOT_OFFERED` (§4.3). Old `attemptId`, `sequence` or `version`: `409 RECORD_CHANGED`, unless it is a repeat. Without `version`, a `nothing` given just after a late `accepted` would clear what was accepted and the cost would be sent twice. `externalId` where nothing is held afterwards: `400` | `200` only if the answer changes neither what is held nor the status (so `nothing` on a `pending` row that holds nothing is a repeat and keeps its request; on a `failed` or `needs_attention` one it is `fresh`), the row is not unsettled or flagged, and any `doNotSend` asked is already there; the note of a repeat is not kept |
| UC6-09 | Do not send, or undo: `recordIds` (1 to 200), reason | Each a row, not `syncing` (`409 SENDING`; an excluded one keeps its first reason), nor unsettled or, for "do not send", `needs_check` (`409 SETTLE_FIRST`). All or none | `200` |

An expense that has no row yet answers `NOT_WAITING` (UC6-05), `NOT_RETRYABLE` (07) and `404` (08, 09).

**Tasks** (system actor): `accounting.sweep` (§4.4; one unit per record changed); `accounting.send` (§4.5; and passed leases). **Subscribers:** none. **Queries:** settings, providers, records (status, provider, job, `correctionRequired`), one record with attempts, counts by status, requests.

---

## 6. API

Under `/api/v1`, CEO only, keyset pages (`limit` 50, at most 200, opaque `cursor`), money as decimal text. Send requests: 10 a minute per user once the platform has a limiter (Phase 9).

| Method and path | UC |
|---|---|
| `GET /accounting/settings` · `PUT /accounting/settings` | UC6-01 |
| `GET /accounting/providers` · `POST /accounting/providers/:provider/enable` · `/disable` · `/default` | UC6-02 to 04 |
| `GET /accounting/records` · `GET /accounting/records/:recordId` · `GET /accounting/summary` | |
| `GET /accounting/send-requests` · `POST /accounting/send-requests` · `POST …/:requestId/withdraw` | UC6-05, 06 |
| `POST /accounting/records/:recordId/retry` · `/held` | UC6-07, 08 |
| `POST /accounting/do-not-send` · `POST /accounting/send-again` | UC6-09 (set, undo) |

```
Provider { provider, availability, enabled, isDefault, canUpdate, canVoid, simulated }
Settings { version, defaultProvider|null, syncMode, retryEnabled, retryMinutes, sendFrom|null }
Record   { recordId, jobId, jobTitle, provider|null, accountingStatus, blocked|null (provider_off),
           correctionRequired, simulated, failureCode|null, attemptCount, nextAttemptAt|null,
           excludedReason|null, version (opaque, new with every change of the row), unsettledAttemptId|null, checkAttemptId|null, answerNote|null,
           current: {amount, currency, entryDate, category, voided, sequence},
           held:    {state, amount|null, entryDate|null, category|null, externalId|null, confirmedAt|null, how|null} }
RecordDetail = Record + attempts (page): {attemptId, operation, amount, sequence, requestedBy|null, createdAt,
           outcome|null, errorCode|null, externalId|null, lateOutcome|null, settledAs|null, simulated}
Send     { requestId, provider, scope, recordCount, createdAt, endedAt|null, endedHow|null }
Summary  { counts: {every accountingStatus but not_queued: number}, correctionRequired: number, simulated: number of rows }
```

`jobTitle` comes from Operational's `getJobContexts` (at most 200 ids, one page). A record of the company with no row answers `not_queued`; a screen joins this to the Phase 5 record. `externalId` and `errorCode` are at most 100 characters of the one-line text rule (checked by the tables too); a provider's free text is never stored. Nothing says `sent` unless `held.how = provider` and the row is `synced`; with `simulated: true` the screen says "simulated".

**Refusals:** `400`; `400 CREDENTIALS_NOT_ACCEPTED`; `401`; `403`; `404`; `409` `RECORD_CHANGED`, `PROVIDER_NOT_ENABLED`, `NOT_WAITING`, `NOT_RETRYABLE`, `SETTLE_FIRST`, `SENDING`, `NOT_UNSETTLED`, `ANSWER_NOT_OFFERED`, `EXCLUDED`, `ID_IN_USE`; `422 PROVIDER_NOT_AVAILABLE`; `429`; `503 SERVICE_BUSY`.

---

## 7. EVENTS

Consumed: none. Produced in the unit of the change; key `eventId`; strict payloads with no amount or free text.

| Event | `jobRequired` | Payload | When |
|---|---|---|---|
| `AccountingSyncRequested` | no | `requestId, provider, scope, recordCount, requestedBy` | UC6-05, 07 |
| `AccountingSyncSucceeded` | yes | `recordId, jobId, provider, operation, sequence, simulated` | An accepted outcome, or a late `accepted` that becomes the answer (one that only flags the row has its audit entry alone). A person's answer has its audit entry and no event |
| `AccountingSyncFailed` | yes | the same plus `failureCode, willRetry` | A call made that was `refused`, `not_reached` or `unknown` (a passed lease included). Never for a call not made |
| `AccountingSyncRetryQueued` | yes | `recordId, jobId, provider, nextAttemptAt` | A retry is set |

## 8. AUDIT

Registered to `accounting`. Actor: the CEO, or `system` with the task's name (with `requestedBy`). The object is the record (`expense_entry`); `jobId` and `externalReference` are its job. Amounts may be held; no reason from `financial`.

| Type | `jobRequired` | When | Values |
|---|---|---|---|
| *all of them* | | | `simulated: true` when the row, request or provider is the simulated one |
| `accounting_provider_enabled` / `_disabled` / `_default_changed` | no | UC6-02 to 04 | previous → new; rows moved |
| `accounting_settings_updated` | no | UC6-01 | fields changed; rows made `not_needed` |
| `accounting_sync_requested` / `_request_ended` | no | UC6-05 to 07; done, lapse, withdrawal, switch | request, provider, scope, count, ids if listed (`_requested`); how it ended |
| `accounting_sync_queued` / `_queue_changed` | yes | A row is made; the sweep, the claim or `not_made` changes its status or provider | previous → new, why |
| `accounting_sync_started` | yes | Step 2, only before a call | attempt, operation, amount, sequence, `simulated` |
| `accounting_sync_succeeded` / `_failed` / `_outcome_unknown` / `_late_answer` | yes | Outcomes | attempt, external id or code |
| `accounting_sync_blocked` | yes | `cannot_correct`: no call | operation |
| `accounting_sync_recorded_by_hand` | yes | UC6-08 | answer; note; held previous → new; `closesCorrection` |
| `accounting_sync_retry_queued` | yes | An automatic retry is set (a person's retry is `_requested`) | |
| `accounting_sync_excluded` / `_included` | yes | UC6-09, and UC6-08 with `doNotSend` | the reason |
| `accounting_sync_correction_required` | yes | As §4.3 says: a new correction that changes sent values while the books hold something, or a difference left by what they now hold | held → current |
| `accounting_sync_correction_succeeded` / `_failed` | yes | As well as `_succeeded` or `_failed`, for **any** `create`, `update` or `void` started while the correction was open | |

A correction is closed, and `correction_required_for` cleared, when nothing differs: by an accepted send (`_correction_succeeded`), a person's answer (`closesCorrection`) or a later correction (`_queue_changed`). A closing entry covers every `_required` up to the correction it names. `_succeeded` or `_failed` follows each send started while one was open; an accepted send that still leaves a difference is `_succeeded` for what it sent, and the newer one stays open. On the three `_correction_*` types the **source is the original record and the destination the correction record**: the latest `correctionId` read for `_required`; the attempt's frozen `correction_id` for the others.

---

## 9. GATE TESTS

As Phase 5 §9.1; rows in `server/tests/gate/phase-6-accounting/`. Tasks are stepped by hand. The simulated provider is scripted: accept, refuse, not reached, unknown, hang, answer late, lack `update` or `void`. **A** attack refused, **G** allowed, **R** race, with the first party's locks **held** while the second tries. A gate job tests only routes that exist by then.

| Row | Attempt | Expected | Kind |
|---|---|---|---|
| G6-01 | Every column, key, check, grant and view against §3; `DELETE`, `TRUNCATE` | Equal; refused | A |
| G6-02 | As `ledger_worker`: any statement on any `financial` table; look for time, charges, stock or equipment through the views; query a view with no company set, or another's; a leaky function in a condition | **No right on any table**; only expense entries, only the company's. **Gate 1** | A |
| G6-03 | Each trigger of §3.3: change a payload; a second outcome or answer; set `held_*`, `external_id` or `confirmed_*` with no accepted attempt; `by_hand` as `ledger_worker`; `synced` holding nothing; move a held row's provider | Refused | A |
| G6-04 | `is_test_database` with `ledger`, `ledger_test_x`, `ledger_test` | False, false, true | A |
| G6-05 | A task's units, context and companies (one suspended) | No open transaction around it; `system`, no causation; active only | A |
| G6-06 | A task throws; a slow plain task; `stop()` during it (with a provider call: G6-44) | Loop goes on; no overlap; the step finishes | G, R |
| G6-07 | Outbox and a task holding connections at once | Nothing waits for ever; `max` 3 | R |
| G6-08 | Two tasks of one name; no interval | Start-up refuses | A |
| G6-15 | PM, worker, client, another company on each route built so far | `403`; `404` | A |
| G6-16 | Enable each real provider; on an app without the factory option (as production), on a `_test` database, list and enable `simulated`; the use-case guard with a name lacking `_test` | `422`; not listed; refused; nothing written | A |
| G6-17 | Each credential field name, nested too, as CEO and as PM; a body with `itemKey` | `400`, PM `403`; value nowhere; not mistaken | A |
| G6-18 | Expenses before and after `sendFrom`; time, charge, stock and equipment records; a voided one never seen; move `sendFrom` later, **sweep**, then move it earlier | Only expenses from the date; rows dropped, then back | A, G |
| G6-19 | No provider; then enable: old records, a given-up event, records made while suspended | Nothing; then all queued; first enabled is default | G |
| G6-20 | Commit a record whose `approved_at` is more than 15 minutes behind the watermark; more than 500 rows in the recent window with the budget spent | Found by the full pass; the recent pass ends and the watermark moves | R |
| G6-21 | Sweep twice; two sweeps with the row lock held | One row; no extra entry | R |
| G6-22 | The view's values against the records route, through a chain of corrections | Equal | G |
| G6-23 | Stale `version`; no default with rows to refresh; change the default with rows held, unsettled, flagged, failed and waiting | `409`; refreshed; only rows holding nothing and settled move | A |
| G6-30 | Send, then adjust; sweep | `correctionRequired`; `_correction_required` (source record, destination correction record); one `update` of the current value. **Roadmap gate** | G |
| G6-31 | Send, void, then reinstate | `void`, then `create` with a new send key, present in the provider; both close the correction | G |
| G6-32 | Send, then correct the description only | No flag, nothing sent | A |
| G6-33 | A correction whose send is refused | `correctionRequired` stays; held is the old value; `_correction_failed` names the correction sent | A |
| G6-34 | (a) Hold the answer; approve a correction; release | Approval does not wait; old held; `pending`; `_correction_required` written by step 3 | R |
| G6-35 | (b) Correct before the first sweep; deliver events late or never | One `create` of the corrected value | R |
| G6-36 | (c) Refuse the first correction; approve a second, also while the first is `syncing` with retries off or at 4 | One send from the original to the latest; the new value is tried | G, R |
| G6-37 | (d, e) Stop after the provider accepted a `create` and a `void`; stop between claim and call; pass the lease; run the task again and again | `unknown`, `needs_attention`, **nothing is ever sent**, retry `409 SETTLE_FIRST`; the uncalled one `not_made`, its move audited, sent once, no failure written | A, R |
| G6-38 | A late answer: to the unsettled attempt, each outcome; contradicting `nothing`; agreeing with `attempt`; with a newer attempt, then let that one finish, each outcome | Recorded as the answer; flagged; only kept; flagged, and the newer one is recorded and ends C or U, never `syncing`; the flag survives a sweep. A late `unknown` anywhere: nothing changes, and a real answer after it is still taken. A flag raised between claim and step 2: `not_made`, no second `create`. `attempt` on C after the row moved: back on the old provider | R |
| G6-39 | (f) Two tasks, one row, lock held; retry while `syncing`; retry, `held` and a provider switch each against a claim | One attempt; `409`; one outcome each, no deadlock | R |
| G6-40 | (g) Disable or replace the provider, withdraw the request, or demote the asker, between claim and step 2 and with a call out and rows waiting | Before the call: `not_made`. After: recorded; open requests ended; held rows stay | R |
| G6-41 | (h) Void before the sweep; `pending`; after a refused send; `syncing`; unsettled | No row; `not_needed`; `not_needed`; as (a); answered first | A, R |
| G6-42 | (i) Demote or suspend after asking; suspend or demote after the claim and before step 2; demote after step 2; automatic mode, setter demoted | Nothing sent, request lapsed (one with nothing left ends `done`, one with a row needing attention stays open); `not_made`, no `_started`, no event; that one goes; still sends | A, R |
| G6-43 | Manual, nobody asks; a correction after an accepted send from `all`, from a list and from a retry; withdraw; 100,000 unrequested rows older than one requested | Nothing sent without a new request; the requested one goes | A |
| G6-44 | Retry interval, limit 5, off; an old `next_attempt_at` then Retry; `cannot_correct`; one timeout ends the run by the time budget; `stop()` during a provider call | As §4.5; sends at once; no `AccountingSyncFailed` for a blocked one; the run ends | A, G |
| G6-45 | Every simulated result: rows, events, audit, responses; a send not made | All say `simulated`; none says sent | A |
| G6-46 | An open transaction while the adapter is called | None | A |
| G6-47 | Every cell of §4.3's trigger table that a command reaches; `unchanged` on a flagged row after `attempt` then a late `refused`, and the same after a later accepted send, after a later send answered `attempt`, and after a later `current` (each refused); ids after each answer; `current` after the record changed and on a voided record; `synced` while differing; `nothing` on a row already sent the same value; `nothing` with `doNotSend` in automatic mode; a repeat on a flagged row; each dead end of §4.6 | As the table: status, request, `queued_at`, next attempt, count, code | A, G |
| G6-48 | Do not send a row named in an open request, then sweep, ask `all`, correct; Retry; undo | Never sent; `409 EXCLUDED`; shown `do_not_send` (`needs_attention` once flagged); then waits for a new request | A |
| G6-49 | An unknown `update` and `void`, answered `unchanged`; `unchanged` on an unknown `create`; an `update` of an entry typed by hand | Held stays; sent again as the same operation, **no second entry** (also on a flagged row); `409 ANSWER_NOT_OFFERED`; `cannot_correct`, no call | A, G |
| G6-60 | Take every row of `financial` **and `review`**; call every accounting route with valid, forged and repeated bodies; run every task through success and failure; take them again | Identical. **Gate 1, application** | A |
| G6-61 | SQL in `accounting` naming a `financial` table; role names outside the policy file | None | A |
| G6-62 | 100,000 entries: page every list; the plans of the claim (manual, automatic) and of each view query; a send request for all | Indexes used for the claim, one record, 500 ids and a recent page; only a time bound for a full-pass page; one insert | G |
| G6-63 | Fail the audit write of a command and of an outcome | Nothing changes; the send then ends as (e) | A |

**Mutations that must turn a row red**

| Mutation | Row |
|---|---|
| Grant the worker any right on a `financial` table; drop a view's company filter | G6-02 |
| Send the stored amount, not the current one | G6-30 |
| Compare sequence numbers only | G6-32 |
| Set held from the current value, not the attempt | G6-34 |
| Return a passed lease to `pending` | G6-37 |
| Drop the late-answer flag, or let the sweep clear it | G6-38 |
| Leave a flagged row in `syncing` | G6-38 |
| Let the claim take a `needs_check` row | G6-38 |
| Drop step 2's recheck | G6-40, 42 |
| Answer an unknown `update` as `nothing` | G6-49 |
| Drop the status test and the row lock at the claim | G6-39 |
| Move a held row to the new default | G6-23 |
| Filter eligibility after choosing the oldest row | G6-43 |
| Keep the request after an accepted send | G6-43 |
| Set `synced` on a person's answer without reading Financial | G6-47 |
| Call inside the claim's unit | G6-46 |
| Skip the asker's authority | G6-42 |
| Remove the full pass; restart the recent pass from the watermark each run | G6-20 |
| Register the simulated adapter always, or drop the name check | G6-16, G6-04 |

**Coverage.** Roadmap gate 1: 02, 60 (comparison: 57); gate 2: 30 to 33. Cases a to i: 34, 35, 36, 37, 37, 39, 40, 41, 42. Sync never creates or changes a financial record; automation never approves: 02, 60.

**Rows by part:** 6.1 = 01 to 08; 6.2 = 15 to 23; 6.3 = 30 to 49; final of 6.1 to 6.3 = 60 to 63; 6.4 in the appendix.

---

## 10. PROTOTYPE DIFFERENCES

| Prototype | Build | Why |
|---|---|---|
| `connected`, `requires_reconnect`, with dates | Available or not yet; enabled or not | No connection exists |
| `simulateMockSync` gives `synced` | Test databases only, marked simulated | Nothing real-looking may be false |
| Entities invoice, payroll, customer, job; entity mapping | Expense entries; no mapping | C6-08 |
| Error types `customer_missing`, `mapping_missing`, `duplicate_entity` | An adapter's short code | Belong to a real adapter |
| Sync health, average duration, failure queue page | Counts and filtered lists | Phase 8 |
| Automatic retry of any failure | Only of what surely did not arrive | An unknown send goes to a person |
| Seeded KPIs and lists | Empty on a real company | No provider |

Screens to design for Track F: not available yet; needs attention with "what do the other books hold?"; do not send; correction waiting; blocked; simulated.

---

## 11. COMMIT PLAN

### 11.1 Jobs, in order

| Job | Agent | Contents | May change |
|---|---|---|---|
| P1 | `backend-platform-engineer` | Periodic tasks (§4.1), pool 3; `drizzle.config.ts` gains `accounting` | `server/platform/**`, `drizzle.config.ts` |
| T0 | `backend-test-engineer` | §11.2 | `server/tests/**` |
| M1 | `backend-module-engineer` | Domain, policy, tables, triggers, grants | `server/modules/accounting/**`, its migrations |
| M2 | module | The two views, the worker's grants, the three reads, the query plans | `financial_normalization/**`, its migration |
| G1 | test | 01 to 08 | `server/tests/**` |
| M3a | module | Settings, providers, adapter availability and the simulated switch, routes | `accounting/**`, `server/modules/registry.ts` |
| M3b | module | The sweep, record lists, summary | `accounting/**` |
| G2 | test | 15 to 23 (23 without its attempted rows) | |
| M4a | module | `send` of the adapters; claim, call, record; passed leases | `accounting/**` |
| M4b | module | Requests, retry, "what the other books hold", do not send | `accounting/**` |
| G3 | test | 30 to 49, 60 to 63; 15 and 17 again on the new routes; the rest of 23 | |

6.4 (appendix) is not built now (D-52). Each commit passes `npm run check`, `npm run build` and `npm test`; each job first searches the merged `backend` for tests that pin old behaviour.

### 11.2 Existing tests that pin old behaviour

As found while building:

| Test | Pins | Change | By |
|---|---|---|---|
| `server/platform/process/worker-pool.test.ts`; `server/tests/support/harness.ts` (the test worker's pool) | `max: 2` | 3 | P1; T0 |
| `wiring.test.ts`, `entry-points.db.test.ts` | What the worker starts | The task loop | P1 |
| G5-01, G5-02 | The `financial` surface and its grants | Nothing, or exactly the two views with `USAGE` and `SELECT` for the worker; a control shows each excess red | T0 |
| `financial_normalization/infrastructure/schema.db.test.ts` | The worker has no right in `financial` | The two views | M2 |
| G5-22 | The module exports its factory only | The three reads | T0 |

`migrate.db.test.ts`, G0-21, G0-36, G2-05, G3-10 and `assertGrantsIntact` needed no change.

---

## 12. QUESTIONS

### For the owner: answered on December 31, 2026, each as suggested (D-52: 1; D-53: 2 to 6)

"CEO" means the CEO of the company using The Ledger.

**1. How much should be built now?** No real accounting system can be connected yet.
We suggest building the part that keeps track, sends and handles corrections now, and leaving the comparison of the two sets of books until the first real system is connected.
This means the comparison, mismatch list and controls screens wait and the roadmap changes; building everything now is about 15 pieces of work instead of 11, and under either choice no real company can send anything yet. The third choice is to leave the whole phase until the first system is known; later phases then need only its small timer part (P1).

**2. Should only expenses be sent?**
We suggest yes: wages usually reach the books from payroll, and expenses paid by company card may already be there too.
Adding hours worked later means more work, and the background program would then have to be able to work out what each person is paid.

**3. Should charges to clients wait until invoices exist?**
We suggest yes.
Sending them now means guessing what an invoice is and redoing it later.

**4. Should managers see any of this?**
We suggest no, only the CEO.
If managers may, they must also be limited to their own jobs, which is extra work.

**5. When the two sets of books disagree, the CEO could mark a difference as accepted, or leave an item out of the comparison. Should that be all it can do, with changes to approved figures always made as a correction?**
We suggest yes.
A control that could change an approved figure would be a second way of altering money.

**6. When accounting is switched on, which older expenses should be sent?**
We suggest those approved on or after a date the CEO chooses, today unless changed, so an old receipt approved today is sent.
A date in the past may send expenses someone has already typed into the books; starting from today means older ones must be entered there by hand.

*Note, not a question yet:* tell us which accounting system comes first when you know.

### Settled by the architect

Sending starts manual; a send whose outcome is unknown waits for the CEO and is never sent again by itself; one status table and no subscriber; one destination per record; 5 retries; a request covers a record until accepted and lapses with its asker's authority; automatic mode stands whoever set it; closing a job gates nothing; expense entries have no on-off switch of their own; a company's only CEO may approve their own control, as for corrections (D-36).

### Inherited by later phases

- **The real-connection job:** where keys live, OAuth and expiry, rate limits, account mapping; how a provider handles void and update; **settling an unknown send without a person**, keeping the rule that a row stays unsettled until **that send key** is accepted or a person answers; asking the CEO's password and code again before connecting (Phase 5's re-entry port); refusing a demo company.
- **Phase 6a:** the portal shows no sync state. **Phase 7:** notices for failures and needs attention. **Phase 8:** uses the worker tasks. **Phase 9:** rate limits; Row Level Security, the two views included (§3.4); erasure of §3.6; watching tasks and rows stuck `syncing`. **Track F:** the screens of §10.

---

## APPENDIX: PART 6.4 — COMPARISON, EXCEPTIONS, FINANCIAL CONTROLS

One piece, built with 6.1 to 6.3 or later. Everything it needs beyond them is here.

### A.1 Tables and grants

| Table | Columns |
|---|---|
| T6-7 `comparison_runs` | `run_id`, `provider`, `requested_by` (null: daily), `status` (`requested`, `running`, `completed`, `failed`), `cursor`, `read_complete`, `leased_until`, counts, `created_at`, `started_at`, `finished_at`, `failure_code`, `simulated`. One open run per provider |
| T6-8 `comparison_findings` | Key `(company_id, provider, item_key)`; `sync_id`, `job_id` (null), `status` (`matched`, `unmatched`, `requires_review`, `missing_in_ledger`, `missing_in_accounting`), `ledger_amount`, `provider_amount`, `currency`, `provider_count` (added up across pages of one run), `provider_voided`, `external_id`, `run_id`, `checked_at`, `simulated` |
| T6-9 `exceptions` | `exception_id`, `provider`, `item_key`, `sync_id`, `job_id`, `kind`, both amounts, `currency`, `provider_count`, `status` (`open`, `under_investigation`, `awaiting_approval`, `resolved`, `rejected`), `investigation_note`, `resolution_note`, `correction_request_id`, `decided_by`, `decided_at`, `last_run_id`, `simulated`. One undecided per item |
| T6-10 `financial_controls` | `control_id`, `kind` (`accept_difference`, `leave_out`), `provider`, `item_key`, `exception_id`, `finding_status`, both amounts, `currency`, `provider_count` (these five for `accept_difference`), `reason`, `requested_by`, `status` (`pending_approval`, `approved`, `rejected`), `decided_by`, `decided_at`, `decision_note`, `self_approved`, `ended_by`, `ended_at`, `simulated`. One pending per item and kind |

**Changes to 6.1 to 6.3:** columns `settings.compare_daily` (default true, in the settings body) and `sync_records.seen_run_id` (worker may update it); `undecidedExceptions` in the summary; `list` on adapters; `readCorrectionRequestRef` in `financial_normalization`; G6-01 compares "at least" for `settings` and `sync_records`. Triggers: a decided exception or control does not change (a control may be ended); the Phase 9 erasure needs its exception there, as Phase 5 §3.11. Lists order by `(created_at, id)`; findings by `(provider, item_key)`, never by `checked_at`.

`ledger_worker`: select, insert, update runs and findings; select, insert exceptions, update `kind`, amounts, currency, count, `last_run_id`; select controls; update `seen_run_id`. `ledger_app`: select; insert runs and controls; update exception status, notes, decision and link, and control decision and end. Indexes: each list's status and sort key, and `(company_id, job_id, …)` on findings and exceptions.

### A.2 Rules

Adapters gain `list(cursor)`: items with reference, amount, currency, `voided`, id. A task `accounting.compare` (60 s, pages of 200) works one open run and makes the daily one. A run compares with what is **held**, never with the current value. Rows `syncing`, unsettled, or confirmed after the run began are skipped. Voided items in the list are set aside first:

| Finding | When |
|---|---|
| `matched` | Held `present`, one live item, same amount and currency; or held `removed` and no live item (voided ones may remain) |
| `unmatched` | One live item, another amount; `removed` or `nothing` with a live item; `present` with only voided items (`provider_voided`) |
| `requires_review` | Two or more live items with one reference, or another currency |
| `missing_in_accounting` | `present`, no item, **the whole list was read**, and not `by_hand` (a cost typed there carries no reference; counted "not checked") |
| `missing_in_ledger` | A live item with a `ledger:` reference that no row of this provider has. Items without one are ignored |

A failed or partial read ends the run `failed` and marks nothing missing.

**Exceptions** for a finding other than `matched`: (1) an approved `leave_out` not ended: skip; (2) an approved `accept_difference` not ended with the same status, amounts, currency and count: none; (3) an undecided one: update it; (4) else a new one. **Neither `resolve` nor `reject` hides anything:** a difference still there comes back. An undecided one whose item now matches stays, shown as matching; only a person closes it.

`open → under_investigation → awaiting_approval → resolved | rejected`; the CEO may decide from any undecided state; a note is needed. It may hold the id of a correction request a person made; nothing creates one. For that link Financial Normalization exports `readCorrectionRequestRef(uow, requestId)` → `{requestId, recordId}`, for `ledger_app` only.

**Controls:** `pending_approval → approved | rejected`. A CEO may approve or reject their own only while no other CEO is active (as D-36): `selfApproved`, audited and shown; else `403 OWN_CONTROL`. Approving `accept_difference` needs the exception as the control has it (`409 AMOUNTS_CHANGED`) and resolves it with the control's reason as the note. An approved control may be ended. A control changes no value.

### A.3 Acts, routes, events, audit

Acts, all CEO: `runComparison`, `workException`, `decideException`, `requestControl`, `decideControl`. Lock order after 10b: **10c** exception → **10d** control.

| Routes | Input and refusals |
|---|---|
| `POST /reconciliation/runs`; `GET …/runs`, `…/findings` | `runId`, provider. `409 RUN_OPEN` |
| `GET /exceptions`, `/exceptions/:id`; `POST …/:id/investigate`, `/propose`, `/resolve`, `/reject`, `/correction-request` | note, or `requestId`. `409 ALREADY_DECIDED`; `404` |
| `GET`, `POST /financial-controls`; `POST …/:id/approve`, `/reject`, `/end` | `controlId`, kind, item, reason, exception and its values. `409 CONTROL_PENDING`, `AMOUNTS_CHANGED`, `ID_IN_USE` |

Responses carry `jobId`, `jobTitle`, `simulated` and the columns above; lists filter by status and job; `/accounting/summary` adds the number of undecided exceptions.

Events: `ReconciliationRunCompleted`, `ReconciliationExceptionDetected`, `ExceptionResolved`, `ExceptionRejected`, `FinancialControlApproved`, `FinancialControlRejected`, ids, counts and `simulated` only. Audit: `reconciliation_run_completed` / `_failed`, `reconciliation_exception_detected`, `exception_investigated` / `_proposed` / `_resolved` / `_rejected` / `_linked`, `financial_control_requested` / `_approved` / `_rejected` / `_ended`.

### A.4 Gate rows, mutations, jobs

| Row | Attempt | Expected | Kind |
|---|---|---|---|
| G6-50 | Each finding of A.2, voided items and a provider that keeps them included; duplicates on two pages | As the table | G |
| G6-51 | Hundreds of items without a Ledger reference; a cost recorded by hand | Ignored; not missing | A |
| G6-52 | A list that fails on page 3; an empty list from a failure | `failed`; nothing missing | A |
| G6-53 | A correction waiting; a row confirmed during the run | No mismatch; skipped | R |
| G6-54 | Run again after resolve, reject, accept; change amount, status, currency or count | Comes back, comes back, quiet; then raised | A |
| G6-55 | Approve after the values changed; two pending; one's own as the only CEO, and with a second active CEO; leave out, then end | `409`; `409`; `selfApproved`, `403`; skipped, then compared | A, R |
| G6-56 | Link another record's or company's request; look for any request created by a task or decision | `404`; none | A |
| G6-57 | G6-15 on these routes; G6-60 again with them and the task; the worker's grants unchanged in `financial` | As there. **Gate 1, comparison** | A |

Mutations: mark missing after a partial read (52); match on amounts alone for an accepted difference (54); let `reject` hide a difference (54).

Jobs: M5a (tables, grants, `list`, the run), M5b (exceptions), M5c (controls), G4 (50 to 57), each in `accounting/**`, its migrations and the tests.
