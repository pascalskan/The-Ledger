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
| C6-19 | Scheduler Doctrine and INFRASTRUCTURE: every scheduled execution is audited | A sweep every 60 s would add 1,440 empty entries a day | Those rules are for the CEO's automation schedules. A platform task audits what it **changes or sends** (§8), and each comparison run |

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
| `held_amount`, `held_date`, `held_category`, `held_sequence`, `external_id`, `confirmed_at` | Set exactly when `held_state` is not `nothing`; `removed` holds 0.00 |
| `confirmed_how`, `confirmed_by` | `provider` \| `by_hand`; `confirmed_by` exactly for `by_hand` |
| `queued_at` | When it was made, when it left `synced` or `not_needed`, or when a send was accepted and it still differed. Nothing else moves it |
| `send_request_id` | A request that named this record. It covers the row until a send is **accepted** |
| `attempt_count`, `first_attempt_at`, `next_attempt_at`, `failure_code` | Count is for the current content |
| `attempt_id`, `leased_until` | The send in progress |
| `seen_run_id`, `created_at`, `updated_at` | |

**T6-4 `accounting.sync_attempts`**: what was sent, frozen.

| Columns | Rules |
|---|---|
| `attempt_id`, `sync_id`, `attempt_no` | `(company_id, sync_id, attempt_no)` unique |
| `provider`, `reference`, `operation` | `create`, `update`, `void` |
| `send_key uuid` | New for each logical send; copied only when a frozen payload is sent again |
| `amount`, `currency`, `entry_date`, `category`, `job_id`, `sequence`, `correction_id` (null before any correction) | The payload. Never changed |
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
| `sync_records` | select; update `status`, `attempt_count`, `next_attempt_at`, `failure_code`, `queued_at`, `send_request_id`, `attempt_id`, `held_*`, `external_id`, `confirmed_*`, `updated_at` | select, insert, update (all but `record_id` and `reference`; `provider` included, held by its trigger) |
| `sync_attempts` | select | select, insert, update outcome columns |
| `send_requests` | select, insert | select; update `lapsed_at` |
| `comparison_runs` | select, insert | select, insert, update |
| `comparison_findings` | select | select, insert, update |
| `exceptions` | select; update the status, note, decision and link columns | select, insert; update `kind`, amounts, `last_run_id`, `updated_at` |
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

An adapter states `availability` (`not_available` \| `available`), and what it can do: `update`, `void`, `idempotentSend` (the same **send key** sent twice acts once), `findByReference`. The reference names the record for ever; the send key names one logical send, so a `create` after a `void` is not swallowed as a repeat. Methods: `send(operation, reference, sendKey, payload)`, `find(reference)` (null, or amount, date, category, voided), `list(cursor)`; each takes the abort signal and has a 30 s timeout. One `send` with an operation replaces the five `push…` methods of INFRASTRUCTURE.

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
   - Row: store the current fields. If `syncing`, stop there. If nothing differs: `synced` (or `not_needed` where `held_state = 'nothing'`). If something differs: from `synced` or `not_needed`, `pending`, `queued_at` now, request cleared, count 0; from `failed` or `needs_attention` with a new value, `pending`, count 0, request and `queued_at` kept; a `pending` row keeps both and takes the new value. A row with an unsettled unknown attempt keeps its status.
   - A row never attempted whose provider is not the default takes the default.

Running it twice changes nothing. Changing `send_from` or the kinds sent resets the cursor.

### 4.5 Corrections against sending

**Fixed rules.** Only the current net value goes out, as Financial Normalization answers it; accounting computes no amount. What is sent is frozen on the attempt. "Before or after sending" is read from the row under its lock (`held_state`, `attempt_id`), never from the order of events. No provider call is inside a transaction. One reference per record. A correction goes to the row's provider, whatever the default is now. A correction's approval takes no accounting lock and writes nothing here: Phase 5 is unchanged.

**Sending one record**

1. **Claim (one unit).** Shared provider lock (§4.7). Take one eligible `pending` or `failed` row whose `next_attempt_at` is null or past, `FOR NO KEY UPDATE SKIP LOCKED`. Check in this unit: company active; provider enabled and available; kind sent; authority (i). A never-attempted row first takes the current default provider. Read the record now, in a new statement. If nothing differs: settle the row and stop. Choose the operation: `held_state` not `present` → `create`; present and voided → `void`; else `update`. An operation the adapter cannot do → `needs_attention`, `cannot_correct`. Insert the attempt, set `syncing`, `leased_until` = now + 2 minutes, audit. Commit.
2. **Call.** Read the company's status once more (a short unit). If no longer active: write `not_reached`, back to `pending`, no call. Else call the provider.
3. **Record (one unit).** Lock the row. If `attempt_id` is no longer this attempt, or the attempt already has an outcome: write `late_outcome` on the attempt and nothing else, except that a late `accepted` on an adapter without `idempotentSend` puts the row in `needs_attention`, `late_answer`. Otherwise write the outcome. `accepted`: set `held_*` from the **attempt**, clear `send_request_id`, set `queued_at` now, read the record again, and compare: `synced`, or `pending` with the new value. `refused` or `not_reached`: count it; `failed` with `next_attempt_at` while retries are on and the count is under 5, else `needs_attention`. `unknown`: as (e).

**The cases**

| | Case | What happens |
|---|---|---|
| a | A correction is approved while the record is `syncing` | The approval does not wait and touches no accounting row. The attempt keeps the old value. Step 3 records that the provider holds the old value, reads the record, finds a difference and sets `pending`: `correctionRequired`. The sweep, meanwhile, only refreshes the current fields. In manual mode it waits to be asked: the accepted send used up its request and renewed `queued_at` |
| b | The correction's event arrives before the creation event | It cannot matter: nothing here consumes events. The sweep reads the record as it is now. Corrected before first seen: one `create` with the corrected value |
| c | A second correction follows one whose sending failed | The sweep takes the latest value, `pending`, count 0. The send goes from what the provider **holds** (the original) straight to the latest net: one `update` or `void`. The first correction's value is never sent. The failed attempt stays in the history. If the earlier attempt is **unknown**, it is settled first (e) |
| d | The process stops after the provider accepted and before it was recorded | The row stays `syncing` with its lease. It is exactly (e) |
| e | A `syncing` row's lease has passed | The task renews the lease in one unit, so one process has it, and writes nothing yet. If the adapter can `find` by reference, it asks, outside any transaction. **Proof:** for `create` and `update`, the entry has the attempt's amount, date and category; for `void`, there is no entry or it is marked void. Proof is written `accepted`. Else (a failed look included) the outcome is written `unknown`. **It never just sends again.** With `idempotentSend` the outcome is counted like a failure, `next_attempt_at` is set, and the row goes `pending` still pointing at the unknown attempt; when due, the claim sends the **same frozen payload and send key** as a new attempt, before anything newer, without the difference test or a new choice of operation. Without it, or at the fifth count: `needs_attention`, `outcome_unknown`; the CEO looks in the other system and answers "it arrived" (`held_*` from the attempt, `by_hand`) or "it did not" (`pending`). Either answer clears `attempt_id`. A row is **unsettled** while `attempt_id` points at an `unknown` attempt |
| f | Two workers, or a worker and a retry, take the same row | `SKIP LOCKED` and the status let one claim it. The other finds `syncing`. The CEO's retry accepts only `failed` or `needs_attention`, under the row lock: else `409 NOT_RETRYABLE`. Step 3 is fenced by `attempt_id` and by the attempt having no outcome yet |
| g | The provider is switched off or replaced mid-way | Switching takes the provider lock exclusively, so it waits for claims in progress, not for calls. A call already out is recorded truthfully. Waiting rows of a disabled provider stay `pending`, shown `blocked: provider_off`, and are **never rerouted** once attempted. A new default takes new records and never-attempted rows only |
| h | A void arrives for a record never sent | No row: none is made. A `pending` row: `not_needed`. A `failed` row whose attempts all say nothing arrived: `not_needed`. `syncing`: (a). Unknown outcome: (e) first. A later adjustment reopens it |
| i | The CEO is demoted, or the company suspended, between asking and sending | **A request does not survive the asker's authority.** The claim reads the asker's role and status; if they may no longer send, the request is marked `lapsed_at` (audit), and its rows wait for another. Automatic mode is the company's setting and stands whoever set it. A suspended company gets no task run and no claim (steps 1 and 2). A call already out is recorded. A demotion after the claim commits does not stop that one send |

**Eligible** means `pending` or `failed`, its `next_attempt_at` null or past, and: mode `automatic`; or `send_request_id` names a request not lapsed; or `queued_at` is at or before the `cutoff` of a request with scope `all` not lapsed. A request covers a row until a send is accepted: a correction to a row still waiting or failed goes out under it, with the current value; a correction after an accepted send needs a new request. A retry keeps `queued_at`. The request that makes a row eligible (the named one, else the newest `all` whose cutoff covers it) is the one whose asker (i) is checked and put on the attempt.

### 4.6 What accounting asks Financial Normalization

Four functions exported from its `index.ts` (an ordinary downward call with the caller's unit; not a port, not `humanOnly`), each selecting **named columns only**:

| Function | Answers |
|---|---|
| `listRecordsApprovedAfter(uow, after, limit)` | `{recordId, approvedAt}`, keyset, limit ≤ 500 |
| `listCorrectionsApprovedAfter(uow, after, limit)` | `{recordId, correctionId, approvedAt}` |
| `readAccountingFacts(uow, recordIds ≤ 500)` | `{recordId, recordType, jobId, currency, amount, voided, sequence, correctionId, date, category, approvedAt}` |
| `readCorrectionRequestRef(uow, requestId)` | `{requestId, recordId}` or null. For UC6-12, `ledger_app` only: no worker grant |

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
3. An undecided exception: update its kind and amounts; no new one.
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

---

## 5. USE CASES

### 5.1 Common rules

HTTP commands: one unit; authority (`lockAndConfirm`), locks (§4.7), read, check, write, audit, event. Every change writes its audit entry and event in the same unit, or neither happens. HTTP **never calls a provider**, never runs a sweep and never writes `financial`; it asks, and the worker acts.

### 5.2 Commands (all CEO)

| UC | Command: input | Checks and writes | Repeat |
|---|---|---|---|
| UC6-01 | Change settings: `version`, mode, kinds, retries, `compareDaily`, `sendFrom` | Exclusive provider lock; stale `version` `409 RECORD_CHANGED`; `sendFrom` not after today. An earlier `sendFrom` or another kind resets the sweep | Same values: `200`, no entry |
| UC6-02 | Enable a provider: provider, `sendFrom` (first time, default today) | `available`, else `422 PROVIDER_NOT_AVAILABLE`; simulated as §4.2. The first enabled becomes default | Already enabled: `200` |
| UC6-03 | Disable a provider | Disabling the default leaves none | Already disabled: `200` |
| UC6-04 | Set the default | Enabled, else `409 PROVIDER_NOT_ENABLED` | Same: `200` |
| UC6-05 | Ask to send: `requestId`, `all` or `recordIds` (1 to 200) | A default provider enabled. `all`: `cutoff` = now; the count of waiting rows is stored. Records: each a row in `pending` (`409 NOT_WAITING`), stamped | Same id, asker, scope and ids: `200`; else `409 ID_IN_USE` |
| UC6-06 | Retry: record | Row `failed` or `needs_attention` (`409 NOT_RETRYABLE`), and not unsettled (`409 SETTLE_FIRST`). `pending`, count 0, a one-record request | `pending`: `200` |
| UC6-07 | Settle an unknown send: record, `attemptId`, `arrived` | The row's current unknown attempt, else `409 RECORD_CHANGED`. §4.5 (e) | Same answer: `200` |
| UC6-08 | Corrected by hand: record, `sequence` | `needs_attention` (not an unsettled unknown); `sequence` = current, else `409 RECORD_CHANGED`. `held_*` = current, `by_hand`, `synced`. Says only that the CEO says so | `200` |
| UC6-09 | Ask for a comparison: `runId`, provider | Enabled; no run open, else `409 RUN_OPEN` | Same id: `200` |
| UC6-10 | Investigate / propose: note | Undecided, else `409 ALREADY_DECIDED` | Same note and state: `200` |
| UC6-11 | Resolve / reject: note | The same; the note is mandatory | Same outcome: `200` |
| UC6-12 | Link a correction request: `requestId` | It exists (`readCorrectionRequestRef`, §4.6) and its record is the item's, else `404` | Same: `200` |
| UC6-13 | Request a control: `controlId`, kind, item, reason, and for `accept_difference` the exception and both amounts | Item known; amounts as the exception's (`409 AMOUNTS_CHANGED`); none pending (`409 CONTROL_PENDING`) | Same content: `200`; else `409 ID_IN_USE` |
| UC6-14 | Approve / reject a control: note for rejection | Pending; §4.8. One CEO may approve their own | Same outcome: `200` |
| UC6-15 | End an approved control | Approved, not ended | `200` |

UC6-05 "all" updates no record row: eligibility is read from `cutoff` (§4.5), so 100,000 waiting records cost one insert.

### 5.3 Tasks (system actor)

| Task | Does | Transaction boundary |
|---|---|---|
| `accounting.sweep` | §4.4 | One unit per record that needs a write; a page's read in its own; the watermark after its page |
| `accounting.send` | §4.5 steps 1 to 3, and stale leases (e) | Claim; call outside; record |
| `accounting.compare` | Makes the daily run (when `compare_daily`, a provider is enabled, and the last daily run began 24 h ago or more), and works one open run, §4.8 | One unit per page of 200; the provider read outside. A run's lease keeps two processes apart |

### 5.4 Subscribers

None. The module consumes no event (C6-09).

### 5.5 Queries

Settings and providers; records (by status, provider, `correctionRequired`, job) and one record with its attempts; counts by status; runs; findings; exceptions; controls.

---

## 6. API

All under `/api/v1`, CEO only, keyset pages (`limit` 50, at most 200, opaque `cursor`), money as decimal text. Send and run requests: 10 a minute per user when the platform has a limiter (Phase 9).

### 6.1 Routes

| Method and path | UC |
|---|---|
| `GET /accounting/settings` · `PUT /accounting/settings` | UC6-01 |
| `GET /accounting/providers` | |
| `POST /accounting/providers/:provider/enable` · `/disable` · `/default` | UC6-02 to 04 |
| `GET /accounting/records` · `GET /accounting/records/:recordId` · `GET /accounting/summary` | |
| `POST /accounting/send-requests` · `GET /accounting/send-requests` | UC6-05 |
| `POST /accounting/records/:recordId/retry` · `/settle` · `/corrected-by-hand` | UC6-06 to 08 |
| `POST /reconciliation/runs` · `GET /reconciliation/runs` · `GET /reconciliation/findings` | UC6-09 |
| `GET /exceptions` · `GET /exceptions/:id` · `POST /exceptions/:id/investigate` · `/propose` · `/resolve` · `/reject` · `/correction-request` | UC6-10 to 12 |
| `GET /financial-controls` · `POST /financial-controls` · `POST /financial-controls/:id/approve` · `/reject` · `/end` | UC6-13 to 15 |

`GET /accounting/records/:recordId` answers `200` with `not_queued` for a record of the company that has no row. A screen joins it to the Phase 5 record; Phase 5's responses do not change.

### 6.2 Shapes

```
Provider  { provider, availability, enabled, isDefault, capabilities: {update, void} }
Settings  { version, defaultProvider|null, syncMode, sendExpenses, sendTime,
            retryEnabled, retryMinutes, compareDaily, sendFrom|null }
Record    { recordId, recordType, jobId, provider|null, accountingStatus, blocked|null,
            correctionRequired, simulated, failureCode|null, attemptCount, nextAttemptAt|null,
            current: {amount, currency, date, category, voided, sequence},
            held:    {state, amount|null, date|null, category|null, externalId|null, confirmedAt|null, how|null} }
RecordDetail = Record + { attempts: page of {attemptId, operation, amount, sequence, requestedBy|null,
                          startedAt, outcome|null, errorCode|null, externalId|null, lateOutcome|null, simulated} }
Send      { requestId, scope, recordCount, createdAt, lapsed }
Run       { runId, provider, status, daily, readComplete, counts, startedAt|null, finishedAt|null, failureCode|null }
Finding   { provider, itemKey, recordId|null, jobId|null, status, ledgerAmount|null, providerAmount|null, currency, checkedAt }
Exception { exceptionId, kind, status, itemKey, recordId|null, jobId|null, ledgerAmount|null, providerAmount|null,
            stillDiffers, investigationNote|null, resolutionNote|null, correctionRequestId|null, decidedBy|null, decidedAt|null }
Control   { controlId, kind, status, itemKey, exceptionId|null, ledgerAmount|null, providerAmount|null, reason,
            requestedBy, requestedAt, decidedBy|null, decidedAt|null, decisionNote|null, endedAt|null }
```

`blocked`: `provider_off`, `kind_off` or null. `externalId` and `errorCode` are what an adapter returned, at most 100 characters of the text rule; a provider's free text is never stored or shown. No response says `sent` unless `held.how = provider` and the row is `synced`; with `simulated: true` the screen must say "simulated".

### 6.3 Refusals

`400` shape, unknown field; `400 CREDENTIALS_NOT_ACCEPTED`; `401`; `403` any role but CEO; `404` unknown or another company's; `409` `RECORD_CHANGED`, `PROVIDER_NOT_ENABLED`, `NOT_WAITING`, `NOT_RETRYABLE`, `SETTLE_FIRST`, `RUN_OPEN`, `ALREADY_DECIDED`, `CONTROL_PENDING`, `AMOUNTS_CHANGED`, `ID_IN_USE`; `422 PROVIDER_NOT_AVAILABLE`; `429`; `503 SERVICE_BUSY`.

---

## 7. EVENTS

**Consumed: none. Produced**, in the unit of the change; key: `eventId`. Payloads are strict and hold no amount or free text.

| Event | `jobRequired` | Payload | When |
|---|---|---|---|
| `AccountingSyncRequested` | no | `requestId, scope, recordCount, requestedBy` | UC6-05, 06 |
| `AccountingSyncSucceeded` | yes | `recordId, recordType, jobId, provider, operation, sequence, simulated` | An accepted outcome |
| `AccountingSyncFailed` | yes | the same plus `failureCode, willRetry` | A call that was `refused` or `not_reached`, or a move to `needs_attention`. Not for a call not made |
| `AccountingSyncRetryQueued` | yes | `recordId, jobId, provider, nextAttemptAt` | A retry is set |
| `ReconciliationRunCompleted` | no | `runId, provider, counts, simulated` | A run completes (not a failed one) |
| `ReconciliationExceptionDetected` | no | `exceptionId, kind, provider, recordId, jobId` (both nullable) | A new exception |
| `ExceptionResolved` / `ExceptionRejected` | no | `exceptionId` | UC6-11, 14 |
| `FinancialControlApproved` / `Rejected` | no | `controlId, kind` | UC6-14 |

No event says more happened than did: none for a claim, a sweep, or a call not made. Financial Normalization subscribes to none (C6-03).

## 8. AUDIT

Registered to `accounting`. Actor: the CEO, or `system` with the task's name, with `requestedBy` in the metadata. Amounts may be held, as in Phase 5; no reason taken from `financial`. A record is the object `timesheet_entry` or `expense_entry`; `jobId` is its job.

| Type | `jobRequired` | When | Values |
|---|---|---|---|
| `accounting_provider_enabled` / `_disabled` / `_default_changed` | no | UC6-02 to 04 | previous → new |
| `accounting_settings_updated` | no | UC6-01 | changed fields |
| `accounting_sync_requested` | no | UC6-05, 06 | request, scope, count, ids if listed |
| `accounting_sync_request_lapsed` | no | §4.5 (i) | request, asker |
| `accounting_sync_started` | yes | Claim | attempt, provider, operation, amount, sequence, `simulated` |
| `accounting_sync_succeeded` / `_failed` / `_outcome_unknown` | yes | Outcome, a late one included | attempt, external id or code |
| `accounting_sync_recorded_by_hand` | yes | UC6-07 (`arrived`), UC6-08 | held: previous → new |
| `accounting_sync_retry_queued` | yes | A retry is set, or UC6-06, or `did not arrive` | |
| `accounting_sync_correction_required` | yes | A row the provider holds first differs | held → current |
| `accounting_sync_correction_succeeded` / `_failed` | yes | **As well as** `_succeeded`/`_failed`, when the attempt was an `update` or `void` | |
| `reconciliation_run_completed` / `_failed` | no | A run ends | counts, `simulated` |
| `reconciliation_exception_detected` | no | New exception | kind, amounts |
| `exception_investigated` / `_proposed` / `_resolved` / `_rejected` / `_linked` | no | UC6-10 to 12, 14 | status; the note |
| `financial_control_requested` / `_approved` / `_rejected` / `_ended` | no | UC6-13 to 15 | kind, amounts; the reason |

The four types that CORRECTION names are used as named. On the three `accounting_sync_correction_*` types the **source is the original record and the destination the correction record**: for `_required`, the latest `correctionId` read; for `_succeeded` and `_failed`, the `correction_id` frozen on the attempt, so it names what was actually sent.

---

## 9. GATE TESTS

As Phase 5 §9.1. Rows live in `server/tests/gate/phase-6-accounting/`. Tasks are stepped by hand, never by timers. The simulated provider is test-scripted: it can accept, refuse, not be reached, answer late, hang, hold its own list, and declare any capability. **A** = attack refused, **G** = allowed, **R** = race.

### 9.1 Part 6.1: storage and platform

| Row | Attempt | Expected | Kind |
|---|---|---|---|
| G6-01 | Compare every column, key, check and grant of `accounting` with §3; `DELETE`, `TRUNCATE` by each role | Equal; refused | A |
| G6-02 | As `ledger_worker`: `INSERT`, `UPDATE`, `DELETE`, `SELECT … FOR UPDATE` on every `financial` table; `SELECT` of every column not in §3.4 | All refused. **Gate 1** | A |
| G6-03 | Each trigger of §3.3 as each role: change a payload; a second outcome; set `held_state` with no accepted attempt; `synced` holding nothing; change provider after an attempt; change a decided control | All refused | A |
| G6-04 | `is_test_database` with `ledger`, `ledger_test_x`, `ledger_test`; the use-case guard given a name without `_test` | False, false, true; refused | A |
| G6-05 | A task that opens units; asserts that no transaction is open around it, that its context is `system` without causation, and that it ran for each active company only, not a suspended one | As stated | A |
| G6-06 | A task throws; a slow task and its next time; `stop()` mid-step | Loop goes on; never overlapping; stop waits | G, R |
| G6-07 | Worker pool with one event subscriber and one task both holding a connection, and the company read | Nothing waits for ever; `max` is 3 | R |
| G6-08 | Two tasks of one name; a task with no interval | Start-up refuses | A |

### 9.2 Part 6.2: settings and filling

| Row | Attempt | Expected | Kind |
|---|---|---|---|
| G6-15 | PM, worker, client, another company on every route of §6.1 | `403`; `404` | A |
| G6-16 | Enable each real provider; enable `simulated` on an app built without the factory option (as production is), on a `_test` database | `422`; nothing written | A |
| G6-17 | A body with `apiKey`, `client_secret`, `token`, or one nested; look in the database and the logs | `400`; the value nowhere | A |
| G6-18 | Records before and after `send_from`, of each kind; charges, stock, equipment; a voided record never seen | Only the sent kinds from the date; no row for the rest | A, G |
| G6-19 | No provider enabled; then enable: records made before, a given-up event, and records made while the company was suspended | Nothing; then all queued | G |
| G6-20 | A record committed after the watermark passed its `approved_at` | Queued by the full pass | R |
| G6-21 | Sweep twice; two sweeps at once | One row per record; no extra audit | A, R |
| G6-22 | The port's amount, date, category and voided against the records route, through a chain of corrections | Equal | G |
| G6-23 | A stale `version`; a changed default with attempted and never-attempted rows | `409`; only the never-attempted move | A |

### 9.3 Part 6.3: sending and corrections

| Row | Attempt | Expected | Kind |
|---|---|---|---|
| G6-30 | Send, then adjust the amount (approve in Phase 5); sweep | `correctionRequired`; audit `accounting_sync_correction_required` (source the record, destination the correction record); one `update` carrying the current value. **Roadmap gate** | G |
| G6-31 | Send, then void; then reinstate by an adjustment | One `void`; then one `create`, same reference, **new send key**, accepted and present in the provider | G |
| G6-32 | Send, then correct billable hours, description, or give a reason only | No flag, nothing sent | A |
| G6-33 | A correction whose send is refused | `correctionRequired` stays; `held` is the old value; `accounting_sync_correction_failed`, naming the correction sent | A |
| G6-34 | (a) Hold the adapter's answer; approve a correction; let it answer | Approval does not wait; old value held, then `pending` with the new | R |
| G6-35 | (b) Correct before the first sweep; deliver events in reverse or not at all | One `create` of the corrected value | R |
| G6-36 | (c) Refuse the first correction; approve a second | One send from the original straight to the latest | G |
| G6-37 | (d, e) Stop after the provider accepted a `create` and a `void`; expire the lease: with `find`; `idempotentSend` without it; neither | Recorded (the void by absence); the same frozen payload and key again, before a newer one; `needs_attention` and nothing sent | A, R |
| G6-38 | A late answer after the lease passed, for each capability | Kept on its attempt; never overwrites; flags where not idempotent | R |
| G6-39 | (f) Two tasks claim one row; retry while `syncing`; settle twice | One attempt; `409`; one change | R |
| G6-40 | (g) Disable or replace the provider with a call out and rows waiting | Call recorded; rows stay, never rerouted | R |
| G6-41 | (h) Void before the sweep; while `pending`; after a refused send; while `syncing`; while unknown | No row; `not_needed`; `not_needed`; as (a); settled first | A, R |
| G6-42 | (i) Demote the asker or suspend the company after asking; suspend after the claim; demote after the claim; automatic mode after its setter's demotion | Nothing sent (demotion: request lapsed); `not_reached`, no call; that one send goes; still sends | A, R |
| G6-43 | Manual mode, nobody asks; a correction after an accepted send that came from `all`, from a listed request and from a retry; `all` over rows queued later | Nothing sent; waits for a new request | A |
| G6-44 | Retries: interval, limit of 5, off; an adapter that always answers `unknown` (idempotent) stops at 5; `cannot_correct`; corrected by hand with a stale `sequence` | As §4.5; `409` | A, G |
| G6-45 | Every result of a simulated send: rows, events, audit, responses; a send that was `not_reached` | All say `simulated`; none says sent | A |
| G6-46 | Look for an open transaction while the adapter is called | None | A |

### 9.4 Part 6.4: comparison, exceptions, controls

| Row | Attempt | Expected | Kind |
|---|---|---|---|
| G6-50 | Each finding of §4.8 | As the table | G |
| G6-51 | A provider list with hundreds of items without a Ledger reference | Ignored; no exception | A |
| G6-52 | A list that fails on page 3; an empty list from a failure | `failed`; nothing `missing_in_accounting` | A |
| G6-53 | A correction waiting to be sent; a row confirmed during the run | No mismatch; skipped | R |
| G6-54 | Run twice; resolve, reject, accept, then run; then change an amount | §4.8 steps 2 to 5 | A |
| G6-55 | A control approved after the amounts changed; two pending; a leave-out, then ended | `409`; `409`; skipped, then compared | A, R |
| G6-56 | Link a correction request of another record or company; look for any task or decision that creates a request | `404`; none exists. Invariant 9 | A |

### 9.5 Across the module

| Row | Attempt | Expected | Kind |
|---|---|---|---|
| G6-60 | Take every `financial` row; call every accounting route with valid, forged and repeated bodies, exception and control decisions included; run every task through success and failure; take them again | Identical. **Gate 1, application** | A |
| G6-61 | No SQL in `accounting` names schema `financial` outside the migrations' keys and grants; no role name outside `access-policy.ts` | None | A |
| G6-62 | 100,000 records: page every list; a send request for all; one sweep run | Stable pages; one insert; each run bounded | G |
| G6-63 | Fail the audit write of a command and of an outcome | Nothing changes; the send is then unknown and handled as (e) | A |

### 9.6 Mutations that must turn a row red

| Mutation | Row |
|---|---|
| Grant the worker a whole `financial` table, or `UPDATE` anywhere there | G6-02 |
| Send the stored amount and not the current one | G6-30 |
| Compare sequence numbers only | G6-32 |
| Set `held_*` from the current value, not from the attempt | G6-34 |
| Return a stale `syncing` row to `pending` | G6-37 |
| Drop the `attempt_id` fence | G6-38 |
| Drop `SKIP LOCKED` or the status test at claim | G6-39 |
| Re-point an attempted row at the new default | G6-40 |
| Call inside the claim's unit | G6-46 |
| Do not read the asker's authority at claim | G6-42 |
| Remove the full pass | G6-20 |
| Mark missing after a partial read | G6-52 |
| Let an accepted difference return | G6-54 |
| Drop the database-name check, or register the simulated adapter always | G6-04, G6-16 |

### 9.7 Coverage and rows by part

| Item | Rows |
|---|---|
| Roadmap gate 1; gate 2 | G6-02, 60; G6-30 to 33 |
| Cases a to i | 34, 35, 36, 37, 37, 39, 40, 41, 42 |
| PM rulings 1 to 10 | 60, 61; 16, 45; 17; 55, 56, 60; 03, 34; 34 to 42; 19, 20; 50 to 54; 02, 46, 60; 15, 43 |
| Sync and reconciliation never create or change financial records; automation never approves | 56, 60 |

Parts: 6.1 = 01 to 08; 6.2 = 15 to 23; 6.3 = 30 to 46; 6.4 = 50 to 56; final = 60 to 63.

---

## 10. PROTOTYPE DIFFERENCES

| Prototype | Build | Why |
|---|---|---|
| Providers show `connected`, `requires_reconnect`, with dates | `available` / `not available yet`, enabled or not | No connection exists (ruling 3) |
| `simulateMockSync` gives `synced` with an external id | Only on a test database, marked simulated | Ruling 2 |
| Entities invoice, payroll, customer, job | Costs from expense entries, and time if switched on | C6-08, D-07 |
| Mapping per entity with "mapped / partial / unmapped" | Which kinds are sent; no account mapping | No real provider |
| Error types `customer_missing`, `mapping_missing`, `duplicate_entity` | An adapter's short code | Belong to a real adapter |
| Sync health and average duration panel, failure queue page | Counts and filtered record lists | Phase 8 |
| Exceptions with assignee, numbers, `sync_failure`, `variance_threshold_breach`, `duplicate_record` | No assignee or number; four kinds from comparison | C6-12; no source |
| Controls of type revenue, cost, payroll, invoice override with a typed GBP impact and a `draft` state | Accept a difference, or leave out; amounts come from the exception | C6-04 |
| Reconciliation shows one row per entity with free-text mismatch | Latest finding per item with two amounts | §4.8 |
| Seeded KPIs and audit lists | From real rows; empty on a real company | No provider |

Screens to design for Track F: not available yet, `needs_attention` with its three answers, blocked rows, "correction waiting", and the simulated label.

---

## 11. COMMIT PLAN

### 11.1 Jobs, in order

| Job | Agent | Contents | May change |
|---|---|---|---|
| **P1** | `backend-platform-engineer` | `platform: periodic worker tasks` (§4.1), pool 3, its tests; `drizzle.config.ts` gains `accounting` | `server/platform/**`, `drizzle.config.ts` |
| T0 | `backend-test-engineer` | §11.2 | `server/tests/**` |
| M1 | `backend-module-engineer` | Domain, policy, tables, triggers, grants (0066 on) | `server/modules/accounting/**`, its migrations |
| G1 | test | §9.1 | `server/tests/**` |
| M2 | module | §4.6 functions, the named-column read, the worker's column grants | `server/modules/financial_normalization/**`, its migration |
| M3 | module | Settings, providers, sweep, lists, registry line | `accounting/**`, `server/modules/registry.ts` |
| G2 | test | §9.2 | |
| M4 | module | Send task, adapters, send requests, retry, settle | `accounting/**` |
| G3 | test | §9.3 | |
| M5 | module | Comparison, exceptions, controls | `accounting/**` |
| G4 | test | §9.4, §9.5 | |

Each commit passes `npm run check`, `npm run build` and `npm test`. Each job first searches the merged `backend` for tests that pin old behaviour and reports any file it may not change.

### 11.2 Existing tests that pin old behaviour

| Test | Pins | Change | Before |
|---|---|---|---|
| `server/platform/process/worker-pool.test.ts` | `max: 2` | 3 | P1 |
| `wiring.test.ts`, `entry-points.db.test.ts`, G0-36 | What the worker starts | The task loop, if they list it | P1 |
| `migrate.db.test.ts` | Declared schemas | `accounting` | P1 |
| G5-02 (`g5-01-schema.test.ts`) | The worker has no `USAGE` on `financial` and nothing on its tables | Exactly §3.4's columns for the worker | M2 (T0 first, "at most these") |
| `server/tests/support/unit-helpers.ts` (`assertGrantsIntact`), G0-21, G2-05 and the other gate files that list the worker's grants | The worker's grants | Allow §3.4 | M2 |
| G5-88 and any list of exports of `financial_normalization/index.ts` | Registration only | The four reads | M2 |
| G3-10 and other lists of registered modules, audit or event types | Exact lists | "At least" or own module | M3 |
| G1-76 | A `company_id` key on each table | Custom SQL in M1 | M1 |

---

## 12. QUESTIONS

### For the owner

"CEO" means the CEO of the company using The Ledger.

| # | Question | Recommendation | If you decide the other way |
|---|---|---|---|
| 1 | Nothing is sent to real accounting software in this phase: the four names show "not available yet". Is that right, and which one comes first later? | Yes. Name the one your first customer uses | Building a real connection now needs keys, the provider's rules and a test account: a separate job, probably larger than this one |
| 2 | Which costs are sent? If the payroll system already posts wages to the accounts, sending time counts them twice | Expenses only. Time is a switch the CEO turns on. Stock and equipment use are never sent: they are not new purchases | Time on by default risks double wages. Stock and equipment would need two more kinds, their dates, and a way to tell the accounts they are not bills |
| 3 | Client charges wait until invoices are designed (D-07)? | Yes | Sending charges as sales now means inventing what an invoice is, and redoing it later |
| 4 | May managers see or work on mismatches? | No, CEO only | One line in the policy file for seeing; assigning work to a manager needs a new field, a list for them and rules on what money they see |
| 5 | "Financial controls" only accept a difference or leave an item out of the comparison. Changing an approved figure stays a correction | Yes | A control that changes figures is a second way to alter approved money, needing changes to two frozen documents |
| 6 | When a provider is switched on, which older records go? | From a date the CEO chooses, today by default | "Everything" may duplicate what is already in their books; "new only" leaves a gap if they started late |

### Settled by the architect ("own")

One state table and no `sync_queue`; no subscriber; one destination per record; the status names; 5 retries; a send request lapses with its asker's authority; automatic mode stands whoever set it; an unknown send goes to a person unless the adapter can prove otherwise; the daily comparison is on by default; a late approval can be queued hours later (full pass); exceptions resolve from any undecided state; a CEO may approve their own control; closing a job gates nothing.

### Inherited by later phases

- **The real-connection job:** where keys live (environment or `configureProvider`), OAuth, connection expiry and reconnecting, `401` and rate limits (`Retry-After`), account and customer mapping, how each provider handles void and update, whether it accepts a send key, refusing connection for a demo company.
- **Phase 6a:** the portal shows no sync state.
- **Phase 7:** notices for `AccountingSyncFailed`, `needs_attention` and new exceptions.
- **Phase 8:** uses the worker tasks of §4.1; sync health figures.
- **Phase 9:** rate limits, Row Level Security on `accounting`, watching that tasks run, rows stuck `syncing` over 30 minutes.
- **Track F:** the screens of §10.
