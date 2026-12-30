# THE LEDGER — PHASE 6 SPECIFICATION: ACCOUNTING INTEGRATION MODULE

Version: 0.1 — December 30, 2026
Status: DRAFT for the PM's review and the owner's answers (§12)
Author: backend architect
Branch: `agent/backend-architect/phase-6-spec`, cut from `backend` at `6d4180f1`
Depends on: Phases 0 to 5, built and tested. Next free migration: 0066.

**Who is who.** "CEO" and "manager" are people at the company that uses The Ledger. "The owner" owns The Ledger.

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 6)

- Schema `accounting`, module `server/modules/accounting`: settings, providers, what is to be sent and what was sent, comparison runs and findings, exceptions, financial controls.
- A provider adapter interface. QuickBooks, Xero, FreshBooks and Zoho are stubs that are **not available yet**. A simulated provider for tests.
- Filling, sending, retrying and comparing, all in the worker, on a new periodic-task facility of the platform (§4.1).
- CEO routes under `/accounting`, `/reconciliation`, `/exceptions` and `/financial-controls`.

### 1.2 Excluded

| Left out | Where it goes |
|---|---|
| Any call to real software; credentials; OAuth; connection expiry; webhooks | The later real-connection job (§12, inherited) |
| Sending client charges (invoice lines), payroll records, stock and equipment use, customers and jobs | D-07; question 2 |
| Notifications of any of this | Phase 7 (events and lists are here) |
| Reports on syncing | Phase 8 |
| A settings screen for who may do what | Not planned (D-43) |
| Anything written to `financial` | Never |

### 1.3 Roadmap gate

| Gate item | Proven by |
|---|---|
| Sync and reconciliation never write to `financial` (grant test **and** application test) | G6-02, G6-60 |
| Corrections made after sync produce `sync_correction_required` | G6-30 to G6-33 |

### 1.4 What is usable when

On a real company's database **no provider can be switched on**, so nothing is queued, sent or compared. The screens can show the four providers as not available yet, the settings, and empty lists. Everything else is proven with the simulated provider on test databases.

### 1.5 Inputs and obligations

| From | What |
|---|---|
| Phase 5 handoff §8.3 | The sync reads financial records and never writes them |
| Phase 5 C5-03 | Sync state belongs to Phase 6; record statuses stay `normalized`, `voided`, `adjusted` |
| Phase 5 C5-04 | Pending correction requests may be listed here; they stay in `financial` |
| Phase 5 §4.12 | Financial Normalization exports nothing yet; this phase adds the reads of §4.6 |
| Phase 5 §4.7 | A record's current value is its latest correction's, else its own. Text-only and reason-only corrections exist |
| D-12, D-18 | One company per database; test-only behaviour works only where the database name ends in `_test` |
| D-07 | Client charges have no invoice yet |
| D-43 | Who may do what is declared in one policy file |

---

## 2. SOURCES

### 2.1 Used

Canonical context, Accounting Sync to Financial Controls Doctrine. `FINANCIAL_RECORD_CORRECTION_DOMAIN.md` v1.2. `DOMAIN_MODEL_SUMMARY.md` (lifecycles, audit types), `JOB_DOMAIN.md` (closure). The accounting parts of the nine backend architecture documents. Decisions D-07, D-12, D-17, D-18, D-22, D-43 to D-51. Phase 0 (outbox, worker, grants), Phase 5 §1.5, §2.3, §3, §4.6, §4.7, §4.12, §4.13, §7, §8. The merged code. The prototype engines, as evidence of what the screens show.

No frozen domain document covers accounting. The approved plan carries the rules.

### 2.2 What the merged code does (checked)

| Fact | Where |
|---|---|
| A subscriber runs inside a unit of work, one database transaction, so it can queue a row and can never call a provider | `server/platform/events/outbox-worker.ts:257-269` (`runSubscriber`) |
| Subscribers are looked up when an event is delivered; only `pending` and `failed` rows are claimed. A delivered event never reaches a subscriber added later; one still waiting at the deploy would | same file, `:175-180`, `:450-451` |
| For a company that is not active, an `active_only` subscriber is marked done without being called, for good | same file, `:295`, `:481-482` |
| The worker runs the outbox loop and nothing else, with a pool of 2 | `server/platform/process/start-worker.ts:95`, `:117` |
| `ledger_worker` has no `USAGE` on schema `financial` | `migrations/0061_financial_grants.sql:2`, `:8`; gate row G5-02 pins it |
| The "latest correction" fragment selects every column (`SELECT x.*`), which a column-only grant refuses | `server/modules/financial_normalization/infrastructure/latest-correction.ts:6` |

### 2.3 Where the sources disagree

| # | Sources | What conflicts | Ruling |
|---|---|---|---|
| C6-01 | Doctrine; roadmap; EVENT and INFRASTRUCTURE; CORRECTION; DOMAIN SUMMARY; prototype | Five state lists for one thing: `retry_required`, `requires_manual_intervention`, `sync_correction_required`, `correction_synced`, `correction_sync_failed` | One mapping, §4.3 |
| C6-02 | Roadmap, INFRASTRUCTURE, DATA: `sync_queue` **and** sync records | Two tables that could both own the status | One state table, `sync_records`, which **is** the queue (its `pending` rows), and an append-only `sync_attempts`. No `sync_queue` |
| C6-03 | CORRECTION: original statuses `synced`, `*_post_sync`, a flag on the correction record, `accounting_sync_status` on it. EVENT: Financial Normalization updates on `AccountingSyncSucceeded` and `FinancialControlApproved`. DOMAIN SUMMARY lifecycle. Against: append-only records, and "sync never writes `financial`" | Who stores sync state | Only `accounting` stores it. All of those are worked out for display from accounting's rows (§4.3). No subscription by Financial Normalization. Extends C5-03 |
| C6-04 | Doctrine, SERVICE, prototype: controls are "override requests that would alter approved financial records" (revenue, cost, payroll, invoice). CORRECTION: the CEO's void or adjustment is how an approved value changes | A second correction path | A control only **accepts a difference** or **leaves an item out of the comparison** (§4.8). Question 5 |
| C6-05 | CORRECTION: a manager's request "enters the Financial Controls queue". Phase 5 built it in `financial` | Where requests live | They stay. The screen reads `GET /api/v1/financial/correction-requests`; `accounting` has no copy and creates none (invariant 9) |
| C6-06 | CORRECTION: the next sync cycle pushes a correction. Doctrine: automatic or manual is the CEO's choice | When a correction goes | It is queued by itself; it is sent when sending is allowed (manual: when asked) |
| C6-07 | INFRASTRUCTURE and MULTITENANCY: keys in environment variables. SERVICE: `configureProvider(providerId, credentials, …)` | Where credentials live | None in this phase. Both stay open for the real-connection job |
| C6-08 | EVENT: accounting consumes stock and equipment events. INFRASTRUCTURE adapter: timesheet, expense, invoice line, void, adjustment only. Prototype entities: invoice, payroll, customer, job | Which things are sent | Expense entries; timesheet entries only if the CEO switches them on. Question 2 |
| C6-09 | EVENT, DATA, INFRASTRUCTURE, roadmap ("sync queue consumer"), D-17: accounting subscribes to the record events. Code: §2.2 rows 2 and 3 | Events cannot fill the queue reliably | **No subscriber.** A sweep that compares state is the only filler (§4.4). It reacts asynchronously, as D-17 expects |
| C6-10 | INFRASTRUCTURE: a job stuck in `processing` 5 minutes returns to `pending`. OBSERVABILITY: alert at 30 minutes | A stuck send may already have arrived | Its outcome is **unknown**; it is never simply sent again (§4.5 d, e) |
| C6-11 | INFRASTRUCTURE: sync, reconciliation and scheduler workers. Code: the outbox loop only | Nothing can send or compare | A small periodic-task facility in the platform (§4.1) |
| C6-12 | Doctrine: an exception is investigated by an "assigned user"; prototype assigns managers. AUTH: sync records are not visible to managers | Who works on exceptions | CEO only; no assignment. Question 4 |
| C6-13 | JOB_DOMAIN: CEO closure means "ready for … accounting sync". EVENT, DATA: queued at approval | Whether closing gates sending | Queued at approval; closing gates nothing. With sending manual, a CEO can still wait |
| C6-14 | Settings Doctrine: entities map to providers, with a default | One record sent to two sets of books would count twice | **One destination per record**: the default provider. The mapping is which kinds are sent |
| C6-15 | SERVICE: `createFinancialControl(financialRecordId, …)`, `resolveException(…, ceoId)`; EVENT: `FinancialControlApproved` consumed by Financial Normalization | Controls act on records | They act on comparison items. No port into `financial` |
| C6-16 | API: `/exceptions/` is its own namespace; SERVICE and roadmap name none | Routes | Four namespaces (§6) |
| C6-17 | Prototype provider states `connected`, `disconnected`, `requires_reconnect` | No connection exists | `enabled` or `disabled`, and each provider's availability (§4.2) |
| C6-18 | Phase 0 and its test: the worker pool is 2 | A second loop needs a connection | 3 (§4.1) |

**Wording changes to propose after approval** (nothing is edited now): CORRECTION "Original record status after correction" and "Accounting sync impact" (C6-03, C6-06), and "enters the Financial Controls queue" (C6-05); canonical Financial Controls Doctrine (C6-04); DOMAIN SUMMARY record lifecycle (C6-01, C6-03); EVENT consumers and subscriber registry (C6-03, C6-09); DATA and INFRASTRUCTURE queue tables and pipeline (C6-02, C6-09, C6-10); SERVICE module 9 public surface (C6-07, C6-15).

---

## 3. DATA MODEL

### 3.1 Conventions

As Phase 5 §3.1. Every table: `company_id uuid not null` with a key to `tenant.companies`, in every primary and unique key. Ids are server-made unless "caller's". Money `numeric(30,2)`. Times `timestamptz`. Text rule "one line" or "in lines" as Phase 1. No row is ever deleted; no role has `DELETE` or `TRUNCATE`. No table holds a credential, a person's name, a description, a note or a reason taken from `financial`.

`P` = provider: `quickbooks`, `xero`, `freshbooks`, `zoho`, `simulated`.

### 3.2 Tables

**T6-1 `accounting.settings`**, one row per company, made at the first write.

| Columns | Rules |
|---|---|
| `default_provider` | `P`, nullable |
| `sync_mode` | `manual` (default) \| `automatic` |
| `send_expenses`, `send_time` | boolean; true, false |
| `retry_enabled`, `retry_minutes` | true; one of 15, 30, 60 (default), 240, 1440 |
| `compare_daily` | boolean, default true |
| `send_from date` | Null until a provider is first switched on |
| `version int`, `updated_by`, `updated_at` | |

**T6-2 `accounting.providers`**, key `(company_id, provider)`: `enabled boolean`, `changed_by`, `changed_at`.

**T6-3 `accounting.sync_records`**, one per financial record. It owns the status.

| Columns | Rules |
|---|---|
| `sync_id` | Key with `company_id` |
| `record_id` | Unique; key to `financial.records` |
| `record_type`, `job_id` | Copied once |
| `provider` | `P`. Fixed from the first attempt on |
| `reference` | `ledger:<record_id>`; never changes |
| `status` | `pending`, `syncing`, `synced`, `failed`, `needs_attention`, `not_needed` |
| `current_sequence`, `current_amount`, `currency`, `current_voided`, `current_date`, `current_category` | What the record is now, as Financial Normalization last answered |
| `held_state` | `nothing` (default), `present`, `removed`: what the provider is **confirmed** to hold |
| `held_amount`, `held_date`, `held_category`, `held_sequence`, `external_id`, `confirmed_at` | Set exactly when `held_state` is not `nothing` |
| `confirmed_how`, `confirmed_by` | `provider` \| `by_hand`; `confirmed_by` exactly for `by_hand` |
| `queued_at` | When it last became `pending` for a new value |
| `send_request_id` | A request that named this record |
| `attempt_count`, `first_attempt_at`, `next_attempt_at`, `failure_code` | Count is for the current content |
| `attempt_id`, `leased_until` | The send in progress |
| `seen_run_id`, `created_at`, `updated_at` | |

**T6-4 `accounting.sync_attempts`**: what was sent, frozen.

| Columns | Rules |
|---|---|
| `attempt_id`, `sync_id`, `attempt_no` | `(company_id, sync_id, attempt_no)` unique |
| `provider`, `reference`, `operation` | `create`, `update`, `void` |
| `amount`, `currency`, `entry_date`, `category`, `job_id`, `sequence` | The payload. Never changed |
| `simulated boolean` | True exactly for the simulated provider |
| `requested_by`, `started_at` | Null requester: automatic |
| `outcome`, `error_code`, `external_id`, `finished_at` | Outcome: `accepted`, `refused`, `not_reached`, `unknown`. Written once |
| `late_outcome`, `late_external_id`, `late_at` | An answer arriving after the outcome was written |

**T6-5 `accounting.send_requests`**: `request_id` (caller's), `requested_by`, `scope` (`all` \| `records`), `cutoff timestamptz`, `record_count`, `created_at`, `lapsed_at`.

**T6-6 `accounting.comparison_runs`**: `run_id` (caller's or the task's), `provider`, `requested_by` (null: daily), `status` (`requested`, `running`, `completed`, `failed`), `cursor text`, `provider_read_complete boolean`, `leased_until`, five counts, `created_at`, `started_at`, `finished_at`, `failure_code`. Partial unique: one `requested` or `running` run per provider.

**T6-7 `accounting.comparison_findings`** (the reconciliation records): the latest finding for each item. Key `(company_id, provider, item_key)`; `sync_id` null; `status` (`matched`, `unmatched`, `requires_review`, `missing_in_ledger`, `missing_in_accounting`); `ledger_amount`, `provider_amount`, `currency`, `provider_count`, `external_id`, `run_id`, `checked_at`. `item_key` is the reference.

**T6-8 `accounting.exceptions`**: `exception_id`, `provider`, `item_key`, `sync_id` (null), `kind` (the four finding statuses other than `matched`), `ledger_amount`, `provider_amount`, `status` (`open`, `under_investigation`, `awaiting_approval`, `resolved`, `rejected`), `investigation_note`, `resolution_note` (in lines, 10 to 1,000), `correction_request_id`, `decided_by`, `decided_at`, `last_run_id`, `created_at`, `updated_at`. Partial unique: one undecided exception per `(company_id, provider, item_key)`.

**T6-9 `accounting.financial_controls`**: `control_id` (caller's), `kind` (`accept_difference`, `leave_out`), `provider`, `item_key`, `exception_id`, `ledger_amount`, `provider_amount` (both exactly for `accept_difference`), `reason` (in lines, 10 to 1,000), `requested_by`, `requested_at`, `status` (`pending_approval`, `approved`, `rejected`), `decided_by`, `decided_at`, `decision_note`, `ended_by`, `ended_at`. Partial unique: one pending control per item and kind.

**T6-10 `accounting.sweep_state`**, one row per company: the recent watermark and the full-pass cursor, each `(approved_at, id)`, for records and for corrections.

### 3.3 Triggers and checks (the database's barriers)

| Name | What it refuses |
|---|---|
| `sync_attempts_frozen` | Any change to the payload; a second outcome |
| `sync_records_held_needs_evidence` | A change of `held_*` unless either `confirmed_how = 'provider'` and the row's attempt has outcome `accepted` with the same values, or `confirmed_how = 'by_hand'` with `confirmed_by` |
| `sync_records_status_check` | `synced` with `held_state = 'nothing'`; `syncing` without an attempt and a lease |
| `sync_records_fixed` | A change of `record_id`, `reference`, or of `provider` once `first_attempt_at` is set |
| `providers_simulated_test_only`, the same on `sync_attempts` | The simulated provider unless `accounting.is_test_database(current_database())`, a function true only for names ending in `_test` |
| `controls_decided_once`, `exceptions_decided_once` | A change after a decision, other than ending a control |

No constraint or trigger names a role of a person.

### 3.4 Grants

`ledger_runtime` gets nothing. No column below is granted as a whole table for `UPDATE`.

| Table | `ledger_app` | `ledger_worker` |
|---|---|---|
| `settings`, `providers` | select, insert, update | select |
| `sync_records` | select; update `status`, `attempt_count`, `next_attempt_at`, `failure_code`, `queued_at`, `send_request_id`, `held_*`, `external_id`, `confirmed_*`, `updated_at` | select, insert, update (all but the fixed columns) |
| `sync_attempts` | select; update `outcome`, `finished_at` (settling an unknown one, once) | select, insert, update outcome columns |
| `send_requests` | select, insert | select; update `lapsed_at` |
| `comparison_runs` | select, insert | select, insert, update |
| `comparison_findings` | select | select, insert, update |
| `exceptions` | select; update the status, note, decision and link columns | select, insert; update amounts, `last_run_id`, `updated_at` |
| `financial_controls` | select, insert; update decision and end columns | select |
| `sweep_state` | select, update (reset) | select, insert, update |

**Elsewhere (migration of job M2, §11).** `ledger_worker` gets `USAGE` on `financial` and `SELECT` on **these columns only**:

| Table | Columns |
|---|---|
| `records` | `company_id`, `record_id`, `record_type`, `job_id`, `amount`, `currency`, `approved_at` |
| `correction_records` | `company_id`, `record_id`, `correction_id`, `sequence`, `kind`, `corrected_amount`, `corrected_category`, `corrected_date_incurred`, `approved_at` |
| `timesheet_entries` | `company_id`, `record_id`, `work_date` |
| `expense_entries` | `company_id`, `record_id`, `category`, `date_incurred` |

No worker id, rate, hours, description, reason, note or correction request. No grant for `ledger_app` changes. The worker reads `identity.users`, `identity.user_roles` and `tenant.companies`, which `ledger_runtime` already may.

### 3.5 Indexes

`sync_records`: `(company_id, status, queued_at, sync_id)` (sending and lists); `(company_id, leased_until) WHERE status = 'syncing'`; `(company_id, created_at, sync_id)`; `(company_id, job_id, created_at, sync_id)`. `sync_attempts`: the unique key. `comparison_findings`: `(company_id, status, checked_at, provider, item_key)`. `exceptions` and `financial_controls`: `(company_id, status, created_at, id)`. `financial` already has `(company_id, approved_at, …)` on records and corrections (`migrations/0059`).

### 3.6 Personal data and erasure

Notes and reasons are free text a CEO types; a legal erase blanks them as elsewhere. Nothing else here is about a person, except ids of who acted.

---

## 4. DOMAIN MODEL

### 4.1 The platform addition: periodic tasks

Owned by the platform engineer, built first, for Phase 8 too.

- `ModuleRegistration.workerTasks?: (deps) => readonly { name; everyMs; run(job): Promise<void> }[]`. Names are checked at start-up as subscriber names are.
- **One serial loop** beside the outbox loop. A task runs when its interval has passed; never twice at once in one process; one company after another.
- Companies: those `active`, read by the platform before each run. A task is never run for another company (there is no other policy until one is needed).
- `job` carries the company, a system execution context with no causation (actor `system`, component = the task's name), `runInTransaction`, and an abort signal. `run` is **outside** any transaction and opens short units itself, one at a time, each with a 5 s lock timeout.
- A task that throws is logged and runs again at its next time. `stop()` aborts the signal and waits for the step in hand.
- Nothing is held in memory that matters: two worker processes are kept apart by row leases.
- **Pool: `max: 3`** (the outbox's 2 and one for the task loop).

The three tasks of this module: `accounting.sweep` (60 s), `accounting.send` (15 s, at most 20 sends per company per run), `accounting.compare` (60 s, pages of 200).

### 4.2 Providers

An adapter states `availability` (`not_available` \| `available`), and what it can do: `update`, `void`, `idempotentReference` (the same reference sent twice makes one entry), `findByReference`. Methods: `send(operation, reference, payload)`, `find(reference)`, `list(cursor)`; each takes the abort signal and has a 30 s timeout. One `send` with an operation replaces the five `push…` methods of INFRASTRUCTURE.

`send` answers `accepted` (with the provider's id), `refused` (a code), `not_reached` (known that nothing arrived) or `unknown`. A thrown error or a timeout is `unknown`.

The four real adapters are `not_available`, have no network code, and cannot be switched on. **The simulated provider** exists only when (1) the module factory was given `simulatedProvider`, which the real registry never does, and (2) the database name ends in `_test`, checked by the use case, again by the send task, and by the triggers of §3.3. No setting or environment variable can add it. Everything it touches says `simulated: true`, on rows, events, audit entries and responses. No fact about a real provider is in this design.

### 4.3 One state machine

`sync_records.status` is the only status. What the provider holds is kept apart in `held_*`, so a failed correction still shows that the old value is there.

| Stored | Display (`accountingStatus`) | Doctrine and roadmap | Prototype |
|---|---|---|---|
| no row | `not_queued` | — | — |
| `pending` | `waiting` | Pending; Retry Required | `pending`, `retry_required` |
| `syncing` | `sending` | Syncing | `syncing` |
| `synced` | `sent`, or `recorded_by_hand` | Synced | `synced` |
| `failed` (will be retried) | `retry_required` | Failed → Retry Required | `failed` |
| `needs_attention` | `needs_attention` | `requires_manual_intervention` | — |
| `not_needed` | `not_needed` | end state: voided before it was sent | — |

**Differs** means: the record is voided and `held_state = 'present'`; or it is not voided and `held_state` is not `present`, or amount, date or category differ from the held ones. A correction that changes none of these (billable hours, description, reason only) sends nothing.

Worked out, never stored: `correctionRequired` = `held_state <> 'nothing'` and differs; this is `sync_correction_required` and `*_post_sync`. With it, the status gives the correction's state: `waiting`/`sending` = pending, `synced` again = `correction_synced`, `retry_required`/`needs_attention` = `correction_sync_failed`.

| From | To | By |
|---|---|---|
| (new) | `pending` | sweep |
| `pending` | `syncing` | send task |
| `syncing` | `synced`, `pending` (changed meanwhile), `failed`, `needs_attention` | send task |
| `failed` | `syncing` (when due, if still allowed) | send task |
| `failed`, `needs_attention` | `pending` | CEO: retry, or "it did not arrive" |
| `needs_attention` | `synced` | CEO: "it arrived", or "corrected by hand" |
| `pending`, `failed` | `not_needed` or `synced` | sweep or send task, when nothing differs any more |
| `synced`, `not_needed` | `pending` | sweep, when a correction makes it differ (a reinstatement after a void included) |

`not_needed` ends the row only until a later adjustment reinstates the record (Phase 5 allows it).

### 4.4 Filling: the sweep

The guarantee, because events cannot be (C6-09). It runs only while a provider is enabled and `default_provider` is set. Each run, per company:

1. **Recent:** records and corrections approved since the watermark less 15 minutes, in pages of 500.
2. **Full pass:** the next 500 records from a cursor that goes round all records for ever. A row approved late, with an older time, is found here: nothing is ever lost, only later. 100,000 records take 200 runs, about 3½ hours.
3. For each record id found, one unit: lock its row if there is one; **then**, in a new statement, ask Financial Normalization what it is now (§4.6).
   - No row: insert one (`ON CONFLICT DO NOTHING`) if its kind is sent, its approval date (UTC) is on or after `send_from`, and it is not voided.
   - Row: store the current fields. If `syncing`, stop there. If nothing differs: `synced` (or `not_needed` where `held_state = 'nothing'`). If something differs from what is queued: `pending`, `queued_at` now, count 0. A row with an unsettled unknown attempt stays `needs_attention`.
   - A row never attempted whose provider is not the default takes the default.

Running it twice changes nothing. Changing `send_from` or the kinds sent resets the cursor.

### 4.5 Corrections against sending

**Fixed rules.** Only the current net value goes out, as Financial Normalization answers it; accounting computes no amount. What is sent is frozen on the attempt. "Before or after sending" is read from the row under its lock (`held_state`, `attempt_id`), never from the order of events. No provider call is inside a transaction. One reference per record. A correction goes to the row's provider, whatever the default is now. A correction's approval takes no accounting lock and writes nothing here: Phase 5 is unchanged.

**Sending one record**

1. **Claim (one unit).** Shared provider lock (§4.7). Take one eligible `pending` or due `failed` row, `FOR NO KEY UPDATE SKIP LOCKED`. Check in this unit: company active; provider enabled and available; kind sent; authority (i). Read the record now, in a new statement. If nothing differs: settle the row and stop. Choose the operation: `held_state` not `present` → `create`; present and voided → `void`; else `update`. An operation the adapter cannot do → `needs_attention`, `cannot_correct`. Insert the attempt, set `syncing`, `leased_until` = now + 2 minutes, audit. Commit.
2. **Call.** Read the company's status once more (a short unit). If no longer active: write `not_reached`, back to `pending`, no call. Else call the provider.
3. **Record (one unit).** Lock the row. If `attempt_id` is no longer this attempt: write `late_outcome` on the attempt and nothing else, except that a late `accepted` on an adapter without idempotent references puts the row in `needs_attention`, `late_answer`. Otherwise write the outcome. `accepted`: set `held_*` from the **attempt**, read the record again, and compare: `synced`, or `pending` with the new value. `refused` or `not_reached`: count it; `failed` with `next_attempt_at` while retries are on and the count is under 5, else `needs_attention`. `unknown`: as (e).

**The cases**

| | Case | What happens |
|---|---|---|
| a | A correction is approved while the record is `syncing` | The approval does not wait and touches no accounting row. The attempt keeps the old value. Step 3 records that the provider holds the old value, reads the record, finds a difference and sets `pending`: `correctionRequired`. The sweep, meanwhile, only refreshes the current fields. In manual mode it waits to be asked (`queued_at` is after the old request) |
| b | The correction's event arrives before the creation event | It cannot matter: nothing here consumes events. The sweep reads the record as it is now. Corrected before first seen: one `create` with the corrected value |
| c | A second correction follows one whose sending failed | The sweep takes the latest value, `pending`, count 0. The send goes from what the provider **holds** (the original) straight to the latest net: one `update` or `void`. The first correction's value is never sent. The failed attempt stays in the history. If the earlier attempt is **unknown**, it is settled first (e) |
| d | The process stops after the provider accepted and before it was recorded | The row stays `syncing` with its lease. It is exactly (e) |
| e | A `syncing` row's lease has passed | The task locks it and writes `unknown` on the attempt. **It never just sends again.** If the adapter can `find` by reference: found with the attempt's values → recorded as accepted; not found → `pending`. Else if references are idempotent: the **same frozen payload** is sent again as a new attempt, before anything newer. Else `needs_attention`, `outcome_unknown`: the CEO looks in the other system and answers "it arrived" (`held_*` from the attempt, `by_hand`) or "it did not" (`pending`). The sweep then compares |
| f | Two workers, or a worker and a retry, take the same row | `SKIP LOCKED` and the status let one claim it. The other finds `syncing`. The CEO's retry accepts only `failed` or `needs_attention`, under the row lock: else `409 NOT_RETRYABLE`. Step 3 is fenced by `attempt_id` |
| g | The provider is switched off or replaced mid-way | Switching takes the provider lock exclusively, so it waits for claims in progress, not for calls. A call already out is recorded truthfully. Waiting rows of a disabled provider stay `pending`, shown `blocked: provider_off`, and are **never rerouted** once attempted. A new default takes new records and never-attempted rows only |
| h | A void arrives for a record never sent | No row: none is made. A `pending` row: `not_needed`. A `failed` row whose attempts all say nothing arrived: `not_needed`. `syncing`: (a). Unknown outcome: (e) first. A later adjustment reopens it |
| i | The CEO is demoted, or the company suspended, between asking and sending | **A request does not survive the asker's authority.** The claim reads the asker's role and status; if they may no longer send, the request is marked `lapsed_at` (audit), and its rows wait for another. Automatic mode is the company's setting and stands whoever set it. A suspended company gets no task run and no claim (steps 1 and 2). A call already out is recorded. A demotion after the claim commits does not stop that one send |

**Eligible** means `pending` or due `failed`, and: mode `automatic`; or `send_request_id` names a request not lapsed; or `queued_at` is at or before the `cutoff` of a request with scope `all` not lapsed. A retry keeps `queued_at`; a new value renews it, so it needs a new request.

### 4.6 What accounting asks Financial Normalization

Three functions exported from its `index.ts` (an ordinary downward call with the caller's unit; not a port, not `humanOnly`), each selecting **named columns only**:

| Function | Answers |
|---|---|
| `listRecordsApprovedAfter(uow, after, limit)` | `{recordId, approvedAt}`, keyset, limit ≤ 500 |
| `listCorrectionsApprovedAfter(uow, after, limit)` | `{recordId, correctionId, approvedAt}` |
| `readAccountingFacts(uow, recordIds ≤ 500)` | `{recordId, recordType, jobId, currency, amount, voided, sequence, date, category, approvedAt}` |

`amount`, `date`, `category` and `voided` are the **current** ones: the same rule as `latest-correction.ts`, written beside it with named columns, and compared with the records route by a gate row. `date`: work date; date incurred; else the approval date. `category`: the expense's; `labour` for time. Job cost totals are not touched.

### 4.7 Locks

After the acting user, and after Phase 5's 9a and 9b, though no accounting path takes a `financial` row lock:

**10a** advisory lock `accounting.provider:<company>` (shared to claim and to ask; exclusive to switch a provider or change settings) → **10b** `sync_records` `NKU`, ascending `sync_id` → **10c** exception `NKU` → **10d** control `NKU`.

The worker holds `SELECT` alone on `financial` and can lock nothing there.

| Pair | Outcome |
|---|---|
| Correction approval / send | No shared lock; (a) |
| Sweep / record of an outcome | Row lock; the second reads afresh |
| Retry or settle / claim | Row lock; one wins, the other sees the new status |
| Comparison / send | A row confirmed or queued after the run started is skipped by that run |
| Two controls on one item | Pending key |

### 4.8 Comparison, exceptions, controls

**A run** compares what the provider lists with what it is **confirmed to hold** (`held_*`), never with the current value: a correction not yet sent is shown as waiting, not as a mismatch. The task pages through `list`, keeping `cursor`; then marks rows it did not see. Rows `syncing`, unknown, or confirmed after the run started are skipped.

| Finding | When |
|---|---|
| `matched` | `present`, one provider item, same amount and currency; or `removed` and none |
| `unmatched` | One item, another amount; or `removed` and still there |
| `requires_review` | Two or more items with one reference, or another currency |
| `missing_in_accounting` | `present` and none. **Only when the whole list was read** |
| `missing_in_ledger` | An item carrying a `ledger:` reference that no row of this provider has. Items without one are ignored altogether |

A failed or partial read ends the run `failed`, keeps what it matched, and marks nothing missing.

**Exceptions.** For each finding other than `matched`, under the exception's lock:

1. An approved `leave_out` not ended: skip the item (no finding either).
2. An approved `accept_difference` not ended with **the same two amounts**: the finding is stored; no exception.
3. An undecided exception: update its amounts; no new one.
4. The latest decided one is `rejected` with the same kind and amounts: none.
5. Else a new one. So a `resolved` one whose difference is still there comes back, which is the truth.

An undecided exception whose item now matches stays; the screen shows that it matches. Only a person closes it.

`open → under_investigation → awaiting_approval → resolved | rejected`. The CEO may resolve or reject from any undecided state. Resolving or rejecting needs a note. An exception may hold the id of a correction request a person made in Phase 5; it creates none, and none is made by any task (CORRECTION invariant 9).

**Controls** (narrowed, C6-04): `accept_difference` or `leave_out`, with a reason, `pending_approval → approved | rejected`. Approval of `accept_difference` needs the exception's amounts to be still those of the control (`409 AMOUNTS_CHANGED`) and resolves it. An approved control may be ended. A control changes no value anywhere.

A row in `needs_attention` is its own list entry; no exception duplicates it.

### 4.9 Who may act, and who sees

`domain/access-policy.ts`, one named act each, all `["ceo"]`: `readAccounting`, `changeSettings`, `switchProvider`, `sendRecords`, `settleSend`, `runComparison`, `workException`, `decideException`, `requestControl`, `decideControl`. No route, use case or database object names a role. Managers, workers and clients get `403`; another company's id gets `404`. Each command calls `lockAndConfirm` with the act's roles.

### 4.10 Credentials

No route accepts one. Every body is strict (`400` for an unknown field), and a body with a key matching `key|secret|token|password|credential` at any depth is `400 CREDENTIALS_NOT_ACCEPTED`, before anything else. Bodies are not logged. No column, variable or configuration holds one.
