# PHASE 5 — FINANCIAL NORMALIZATION MODULE

Version: DRAFT v0.1 — sections 1 to 4 and 12, for PM review. Sections 5 to 11 are not written
Status: **DRAFT.** Nothing is approved.
Author: `backend-architect`
Branch: `agent/backend-architect/phase-5-spec` (from `backend` @ 59cdb7e)

Every choice the sources do not settle is a question in §12, numbered `OQ5-nn`. The text describes the recommended answer. Where sources disagree, or this draft departs from one, §2.3 says so (`C5-nn`). A rule marked **own** is this specification's, not a frozen domain's.

**Depends on unapproved specifications.** Phase 2 (amendments), Phase 3 (draft v0.7.1), Phase 4 (draft v0.7) and Phase 4a (draft v0.5). What rests on an open answer is marked `[OQ3-nn]`, `[OQ4-nn]` or `[OQ4a-nn]` (§1.6).

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 5)

| ID | Item |
|---|---|
| S5-01 | `financial` schema: the five kinds of record, correction requests and records, payroll exports |
| S5-02 | The provider of `review_centre.approvalEffects` (D-17): timesheet, expense, report |
| S5-03 | Rate and classification frozen on each timesheet entry; unit cost and cost rate on each usage record |
| S5-04 | A pending invoice line for a billable expense |
| S5-05 | Void and adjustment: request (CEO or PM), approval and rejection (CEO), append-only |
| S5-06 | Job mini-ledger, net of corrections |
| S5-07 | Payroll: what is unpaid, export by period, one CSV per class of worker (D-09) |
| S5-08 | Switching on Phase 4a's usage subscriber, the keys from its rows, the check for usage never applied, and the stock effect of a correction |
| S5-09 | Financial audit types and events |

### 1.2 Excluded

| Not in Phase 5 | Where or why |
|---|---|
| Invoice documents, including a line on an invoice; quotes, variations, credit notes, payments | Until `COMMERCIAL_DOCUMENTS_DOMAIN.md` is frozen (D-07) |
| Mark-up, billing rates, client day rates, labour or material invoice lines | No frozen source (§1.7) |
| `FinancialMutation` (a direct adjustment with no submission) | No workflow or caller (C5-09, OQ5-08) |
| Overtime, tax, deductions, payment | TIMESHEET_DOMAIN: the payroll system's work |
| Currency conversion | Deferred (EXPENSE, CORRECTION domains) |
| Sync status, `*_post_sync`, `sync_correction_required`, financial controls, reconciliation | Phase 6 (C5-03, C5-04) |
| Forecasts, exposure, margin intelligence, company-wide dashboards | Phases 6b and 8 |
| Sending a notification | Phase 7 |
| Correcting many records at once; moving a record to another job | CORRECTION domain defers the first; no source has the second (OQ5-06) |
| Any frontend change | Track F (D-13) |

### 1.3 Roadmap gate (proven in §9)

1. Invariants 1 to 7 and 23.
2. A financial record with no approval cannot be written, even by calling the repository (§3.9).
3. Job totals equal the prototype's `getJobFinancialSummary` for the same seed data, or each difference is explained by a frozen rule (§1.7).
4. Workers and clients never receive a financial value.

Also, from Phase 0 §4.10: `ledger_worker` is refused an insert into every `financial` table; each financially relevant act writes its audit entry; the effects provider is reachable only through its `bind`. From Phase 4a: one approval moves one stock level once.

### 1.4 Build order and what is usable when

| Part | Holds | Needs the code of | Usable afterwards |
|---|---|---|---|
| 5.1 | Schema, grants, triggers | Phases 1 to 4, 4a | Nothing new |
| 5.2 | The three effects handlers; the port becomes required; 4a's subscriber switched on; the two keys from 4a | 5.1 | **Approval.** Stock counts and asset history follow |
| 5.3 | Record reads, mini-ledger, the unapplied-usage check | 5.2 | Job figures |
| 5.4 | Corrections and their stock effect | 5.2, 5.3 | A wrong record can be put right |
| 5.5 | Payroll export | 5.2, 5.4 | Pay data, everything approved since 5.2 included |

The port is one object, so all three handlers arrive together. **Parts 5.2 to 5.4 should reach real use together:** between 5.2 and 5.4 an approval cannot be undone. No database state depends on it.

### 1.5 Inputs and obligations

**Phase 0.** Unit of Work and `adopt`; audit and outbox writers; type catalogues; `tenantScope`, `tenantWhere`, `tenantValues`; `bind`; pagination. From §4.10 there:

| Obligation | Where here |
|---|---|
| No `financial` privilege for `ledger_runtime` or `ledger_worker` | §3.8 |
| `*_by` only from `ctx.actor` of a user context | §4.3 |
| Every type listed with its `jobRequired` flag, one owner | §4.10 |
| The effects provider only through `bind`; each handler checks the approval in its own transaction | §4.5 |
| Events carry identifiers, never amounts; path parameters are UUIDs | §4.10; §6 |
| Functions: `REVOKE EXECUTE … FROM PUBLIC`; no `set_config`; no `SECURITY DEFINER` | §3.9 |
| Name a detection path for a dead-lettered event with effects | §4.8 |

**Obligations of Phase 4 (§4.7).**

| Obligation | Where |
|---|---|
| Call `readApprovalForEffects` and refuse without it; idempotent by submission | §4.5 |
| Return the required records, and `applied` for a report | §4.5 |
| Turn `LOCATION_NOT_AVAILABLE` into `ApprovalRefused`, keeping `lineNos` | §4.5 |
| Make the port required; show this is its only provider | §1.4 |
| Say how other currencies add up `[OQ4-11]` | §4.6 |

**Obligations of Phase 4a (§1.5 there).**

| Obligation | Where |
|---|---|
| Price each line with `priceUsage`, never reading `inventory` for it | §4.5 |
| Record the two usage events with the payloads of its §4.7; write the two audit types | §4.8, §4.10 |
| Switch the subscriber on and prove it | §4.8 |
| Keys from `stock_movements` and `asset_usage`; tie each record to its approval; no `ledger_worker` grant; seed records in its tests | §3.9 |
| Check for usage never applied, or differing | §4.8 |
| Say what a void or adjustment does to stock (C4a-20) | §4.8 |
| Hold the largest quantity times the largest unit cost | §3.1 |

**Needed and not given.**

| Name | Answer | Reason |
|---|---|---|
| Phase 4a: a `correction` movement kind, its column, key, grant, subscriber and check | **Not given.** Asked for in §4.8 | A correction must change a count; 4a has no way to |
| Phase 3 `getWorkerClassification`, `getJobContext(s)`, `isJobManager`, `listManagedJobIds`, `lockJobForSubmission` | Given (§4.9 there) | — |
| Phase 4 `readApprovalForEffects`, `ApprovalRefused`, the port types; `SELECT` on `review` | Given | The triggers of §3.9 read `review` |
| Phase 2 `userAuthority`, `getDisplayNames` | Given | Names are read when shown, never stored |
| A company time zone and pay cycle | **Not given by Phase 1. Not needed** | §4.9: dates are UK dates (own); the CEO types the period |
| A route that answers a CSV file | **Not checked** | Settled with the routes in §6 |

### 1.6 Open answers of earlier phases that this draft rests on

| Question | Assumed | If answered otherwise |
|---|---|---|
| OQ3-01 | A PM acts on own jobs | §4.3's PM rows follow |
| OQ3-03, OQ4-02 | A PM sees rate and value on timesheets of own jobs | PM views of labour lose money, and the job's labour total is CEO only |
| OQ3-27 | Rates, and so payroll, are GBP | §3 currency checks and §4.6 change |
| OQ4-01 | A PM who made the hours or price does not decide them | Nothing here changes: only the CEO approves a correction |
| OQ4-11 | Other currencies are accepted, CEO only | If refused, §4.6's other-currency totals are empty |
| OQ4a-01 | A PM sees unit costs and equipment rates | PM views of usage records lose them |
| OQ4a-03 | No stock-count movement | A correction movement (§4.8) is not one: it follows a record |

### 1.7 Job totals against the prototype: the differences, stated early

The prototype's seeded job `dj-kitchen-extract-1`:

| Figure | Prototype | This backend, same work | Rule |
|---|---|---|---|
| Labour cost | 896.00 | 896.00 | TIMESHEET: billable hours × frozen rate |
| Materials cost | 84.00 | 84.00 | STOCK: quantity × unit cost |
| Equipment cost | 1,200.00 | 1,200.00, with day rates entered as 52.50 and 15.00 per hour | ASSET: per hour or per use; no day rate, so no ÷ 8 |
| Expense cost | 185.00 | 185.00 | EXPENSE |
| Labour revenue | 3,080.00 | none | No billing rate in any domain; Phase 3 stores one pay rate |
| Materials revenue | 140.00 | none | STOCK: "an internal cost record only" |
| Equipment revenue | 1,490.00 | none | ASSET: "not directly billed" |
| Expense revenue | 212.75 (15% mark-up) | 185.00 if the expense was marked billable, else none | EXPENSE: the line carries the expense's amount; no mark-up is defined |
| Gross margin | 2,557.75 | −2,180.00 | The revenue rows above |

**So until invoices exist, a job's margin is its recharged expenses minus its cost, and is mostly negative.** It is correct by the frozen rules and says nothing about profit (OQ5-01).

Other differences that the gate test must name: the prototype also counts a non-billable expense as revenue; rounds nothing (this rounds each record to the penny, then adds); shows margin 0% with no revenue (this shows none); keeps other currencies in the same sum (§4.6); and has no corrections.

---

## 2. SOURCES

### 2.1 Doctrine and decisions

| Source | Used for |
|---|---|
| `CLAUDE.md`; LEDGER_CANONICAL_CONTEXT | Nothing financial without approval; every record has a job; full audit; workers see no money; automation never approves |
| D-05 | No hard deletes; corrections only |
| D-07 | No invoice document, credit note or payment |
| D-09 | Payroll by worker, period and class; one generic CSV per class, "matching the prototype's payroll export columns" |
| D-13 | API first; the frontend does not change |
| D-17 | Records are made in the approval's transaction, through a port |

### 2.2 Domains, architecture and code

| Source | Used for |
|---|---|
| FINANCIAL_RECORD_CORRECTION | All of corrections; net reporting; payroll flag |
| TIMESHEET, WORKER_CLASSIFICATION | Entry fields, rate, billable time, payroll, segments |
| EXPENSE | Entry and invoice line fields |
| STOCK, ASSET, REPORT | Usage records, cost formulas |
| JOB | Mini-ledger, closure, cancellation, corrections after closure |
| DOMAIN_MODEL_SUMMARY | Invariants 1 to 7 and 23 |
| BACKEND_DATA, SERVICE, DOMAIN, EVENT, AUTH architecture; roadmap | Ownership, events, permissions, gate |
| Phase 0 §3.5, §4.5, §4.9, §4.10; Phases 2, 3, 4, 4a drafts | Platform rules and interfaces |
| `mockData.ts` (`updateReviewItem`, seeds, `getJobFinancialSummary`), `payrollExportEngine.ts` | Behaviour only. The prototype prices from the payload, invents billing rates, records `approvedBy: "System"` when nobody is signed in, and writes CSV cells that a spreadsheet would run as formulas. None of that carries over |

### 2.3 Where the sources disagree, and where this draft departs

| ID | Conflict | Treatment |
|---|---|---|
| C5-01 | Roadmap: rate resolution "at approval". TIMESHEET: the rate is frozen at submission (shift end) | TIMESHEET. Phase 4 already holds the frozen rate. Classification is frozen at approval (WORKER_CLASSIFICATION) |
| C5-02 | CORRECTION invariant 5: a void is "the exact negation of the original". After an adjustment from 100 to 80, negating 100 leaves −20, and the same document says a void brings the effect to zero | **A departure:** a void and an adjustment work on the record's **current** value (§4.7) |
| C5-03 | CORRECTION and EVENT: record statuses `synced`, `*_post_sync`, and Financial Normalization updating status on `AccountingSyncSucceeded`. Roadmap Phase 6: sync never writes `financial`. `ledger_worker` has no grant there | Statuses are `normalized`, `voided`, `adjusted`. Sync state belongs to Phase 6, which adds its own flag |
| C5-04 | CORRECTION: a PM's request enters the "Financial Controls queue". Financial Controls are Phase 6, in `accounting`; roadmap Phase 5 builds requests and CEO approval | The queue is this module's pending requests. Phase 6 may list them |
| C5-05 | WORKER_CLASSIFICATION: "a unified export with a classification flag". D-09: "one generic CSV export per classification segment" | Both: one export action covers both classes, and gives one file per class, each row carrying the class |
| C5-06 | D-09: match the prototype's columns, which include labour revenue and margin. No billing rate exists | Those two columns are left out (§4.9) |
| C5-07 | TIMESHEET: approval updates a `PayrollRecord` that "accumulates". A record that grows is a record that changes, and it races with its own export | **A departure:** an approved entry is the contribution. Unpaid pay is a query; the `PayrollRecord` is made, once, at export (§4.9) |
| C5-08 | TIMESHEET: the pay cycle is weekly or monthly, "configurable per company". No setting or time zone exists | The export takes the two dates (OQ5-07) |
| C5-09 | Roadmap and architecture list `FinancialMutation`, "CEO-created direct adjustment". No domain gives it a workflow, and it has no submission to be approved | Not built (OQ5-08) |
| C5-10 | SERVICE: `requestVoid` returns a `VoidRecord` that is pending. CORRECTION: the void record is created on approval; invariant 1: a record needs an approval | Requests and records are separate tables |
| C5-11 | DATA: `void_records` and `adjustment_records` | One table, `correction_records`, with a kind: same columns, same rules |
| C5-12 | DATA mini-ledger: "excludes voided and adjusted records". CORRECTION: an adjusted record is reported at its corrected value | CORRECTION |
| C5-13 | AUTH matrix: a CEO does not "request" a correction. CORRECTION: PM or CEO | CORRECTION |
| C5-14 | CORRECTION: a PM may request. JOB: after closure, "requested by the CEO" | JOB, the more specific: on a `closed` or `cancelled` job only the CEO |
| C5-15 | STOCK: a mutation's quantity is negative. Its total cost is from the absolute value | The quantity **used** is stored positive; the usage event of 4a takes it positive |
| C5-16 | WORKER_CLASSIFICATION: PMs never see classification. It is a field of the timesheet entry, which PMs read | PM views leave it out |
| C5-17 | Invariant 6: no financial record without a `job_id`. A payroll record spans jobs; DOMAIN_MODEL_SUMMARY gives it a worker and a company | A payroll record has no job. Every entry in it has one |
| C5-18 | CORRECTION: a `PayrollRecord` is flagged `correction_pending` | Worked out when read (§4.9): nothing on an export is updated |
| C5-19 | No event for a rejected correction, though CORRECTION notifies the PM; no audit type for a payroll export, though every financially relevant act is audited | Own types, OQ5-13 |
| C5-20 | JOB: revenue is the sum of approved invoice lines, billable expense included. EXPENSE: a pending line has not reached the client | Counted as revenue, and shown apart as not invoiced (OQ5-01) |

---

## 3. DATA MODEL

### 3.1 Conventions

1. One schema, `financial`, in `server/modules/financial_normalization/`. Phase 3 §3.1 items 2 to 6 apply: `company_id` on every table, composite keys that include it, staff by `(company_id, user_id)`, no staff name stored, the Phase 1 text rule, no hard delete.
2. Keys and triggers that reach other schemas are custom SQL.
3. Every table has `company_id`, not repeated below. `created_at`, `requested_at` and `recorded_at` default to `clock_timestamp()`; `created_xact` to `pg_current_xact_id()`. No runtime role can set them.
4. **Money and quantities are `numeric`.** A total is `numeric(30,2)`: it holds the largest quantity × unit cost and any duration × rate, so no approval fails on size. A record is rounded once, to two places, half away from zero (`round`), when it is made; totals add rounded figures and are never rounded again.

| Record | Total |
|---|---|
| Timesheet entry | Phase 4's `gross_value`: `round(rate × billable_seconds / 3600, 2)`. Copied |
| Expense entry, invoice line | The expense's amount. Copied |
| Inventory mutation | `round(quantity × unit_cost, 2)` |
| Equipment usage | `per_hour`: `round(duration_minutes × cost_rate / 60, 2)`; `per_use`: `cost_rate` |

A total of 0.00 is valid: a unit cost or rate may be 0. No check says `> 0` on a total.

### 3.2 T5-1 `financial.records`: the header of every record

| Column | Type | Null | Rules |
|---|---|---|---|
| `record_id` | `uuid` | no | Server-made. PK with `company_id` |
| `record_type` | `text` | no | `timesheet_entry` \| `expense_entry` \| `inventory_mutation` \| `equipment_usage_record` \| `invoice_line_item` |
| `job_id` | `uuid` | no | FK to `operational.jobs` (invariant 6) |
| `submission_id` | `uuid` | no | FK to `review.submissions` (invariant 1) |
| `line_no` | `integer` | no | The report line; 0 for the other three |
| `worker_id` | `uuid` | no | The submitter. FK to `identity.users` |
| `amount` | `numeric(30,2)` | no | ≥ 0. As first approved; never changes |
| `currency` | `text` | no | Three capitals |
| `status` | `text` | no | `normalized` \| `voided` \| `adjusted`; default `normalized`. **The only column that changes** (invariant 2) |
| `approved_by`, `approved_at` | | no | The submission's decision |
| `created_xact` | `xid8` | no | |

Unique: `(company_id, submission_id, record_type, line_no)`. So a submission has one entry, one record per report line, and at most one invoice line. Also `(company_id, record_id, record_type)`, for the keys below.

One header gives one place for the approval rule, one key for corrections, one row to lock and one sum for a job.

### 3.3 T5-2 to T5-6: what each kind holds

All immutable. PK `(company_id, record_id)`; a generated constant `record_type` and the FK `(company_id, record_id, record_type)` to the header, so a child cannot belong to another kind.

| Table | Columns | Rules |
|---|---|---|
| `timesheet_entries` | `shift_id`, `started_at`, `ended_at`, `work_date date`, `break_minutes`, `worked_seconds`, `billable_seconds`, `rate numeric(10,2)`, `rate_source`, `classification`, `pm_closed`, `billable_adjustment_reason` | `classification` is `employee` \| `contractor` (invariant 23). `work_date` §4.9 |
| `expense_entries` | `category`, `date_incurred`, `description`, `billable_to_client`, `receipt_file_id`, `receipt_override_reason` | The last two nullable |
| `inventory_mutations` | `stock_item_id`, `quantity numeric(12,3)`, `unit`, `location_id`, `unit_cost numeric(12,4)` | `quantity` > 0 (C5-15); FKs to item and location |
| `equipment_usage_records` | `asset_id`, `duration_minutes bigint`, `cost_model`, `cost_rate numeric(10,2)` | FK to the asset |
| `invoice_line_items` | `source_record_id`, `description`, `inclusion_status` | Source is the expense entry. `inclusion_status` is `pending_inclusion`, the only value until D-07; not insertable |

No worker name, job title, item name or asset name is stored.

### 3.4 T5-7 `financial.correction_requests`

| Column | Type | Null | Rules |
|---|---|---|---|
| `request_id` | `uuid` | no | Made by the caller. PK with `company_id` |
| `record_id` | `uuid` | no | FK to `records` |
| `kind` | `text` | no | `void` \| `adjustment` |
| `reason` | `text` | no | 10–1000 (mandatory, CORRECTION constraint 4; length own) |
| `new_quantity` | `numeric(19,3)` | yes | Billable seconds, stock quantity or minutes (§4.7) |
| `new_unit_value` | `numeric(12,4)` | yes | Rate, unit cost or cost rate |
| `new_amount` | `numeric(30,2)` | yes | Expense entry and invoice line only |
| `base_sequence` | `integer` | no | The record's correction count when asked (0 at first) |
| `requested_by`, `requested_at` | | no | |
| `status` | `text` | no | `pending` \| `approved` \| `rejected`; default `pending` |
| `decided_by`, `decided_at` | | yes | Together, exactly when decided |
| `decision_note` | `text` | yes | 10–1000. Required for `rejected` |
| `decided_xact` | `xid8` | yes | Set by the trigger when approved |

Unique: `(company_id, record_id) WHERE status = 'pending'`, so two requests at once cannot both wait.

### 3.5 T5-8 `financial.correction_records` (Void Record, Adjustment Record)

Append-only. One per approved change of one record.

| Column | Type | Null | Rules |
|---|---|---|---|
| `correction_id` | `uuid` | no | Server-made. PK with `company_id` |
| `request_id` | `uuid` | no | FK to the request |
| `caused_by_correction_id` | `uuid` | yes | Set on the invoice line's row that an expense correction causes (§4.7) |
| `record_id` | `uuid` | no | FK to `records`: the **original**, always |
| `sequence` | `integer` | no | 1, 2, 3 … per record. Unique with `record_id`. The predecessor is `sequence − 1` |
| `kind` | `text` | no | `void` \| `adjustment` |
| `job_id`, `currency` | | no | The record's |
| `previous_amount`, `corrected_amount` | `numeric(30,2)` | no | ≥ 0; 0 for a void |
| `delta` | `numeric(30,2)` | no | Generated: corrected − previous. May be negative |
| `corrected_quantity` | `numeric(19,3)` | yes | The state after this correction; 0 for a void; null for expense and line |
| `corrected_unit_value` | `numeric(12,4)` | yes | The same; unchanged by a void |
| `approved_by`, `approved_at` | | no | The request's decision |
| `created_xact` | `xid8` | no | |

**The current state of a record** is its row with the highest `sequence`, else the record itself.

### 3.6 T5-9 to T5-11: payroll. All insert only

| Table | Columns | Unique |
|---|---|---|
| `payroll_exports` | `export_id` (caller's), `period_start date`, `period_end date`, `created_by`, `created_at`, `created_xact` | PK. `period_end ≥ period_start` |
| `payroll_records` | `payroll_record_id`, `export_id`, `worker_id`, `classification`, `worked_seconds bigint`, `billable_seconds bigint`, `gross_value numeric(30,2)`, `entry_count` | PK; `(export_id, worker_id, classification)` |
| `payroll_record_entries` | `record_id` (the timesheet entry), `payroll_record_id`, `billable_seconds`, `gross_value`, `correction_sequence` | **PK `(company_id, record_id)`: an entry is exported once, ever** |

The values are those at export. GBP only `[OQ3-27]`.

### 3.7 Changes outside this schema

Phase 5's migration adds `stock_movements (company_id, source_mutation_id)` → `inventory_mutations` and `asset_usage (company_id, equipment_record_id)` → `equipment_usage_records`, both as keys on the child tables' primary keys. §4.8 adds the correction movement to `inventory`. A key is checked with the referenced owner's rights, so `ledger_worker` needs nothing in `financial` (the gate proves it).

### 3.8 Grants

`ledger_app` has `USAGE` on `financial` and `SELECT` on every table. **`ledger_worker` and `ledger_runtime` get nothing:** this phase has no subscriber. Inserts name exactly the granted columns.

| Table | `INSERT` (with `company_id`) | `UPDATE` |
|---|---|---|
| `records` | every column of §3.2 but `status`, `created_xact` | `status` |
| the five kinds | every column of §3.3 but the generated `record_type` and `inclusion_status` | none |
| `correction_requests` | `request_id, record_id, kind, reason, new_quantity, new_unit_value, new_amount, base_sequence, requested_by` | `status, decided_by, decided_at, decision_note` |
| `correction_records` | every column of §3.5 but `delta`, `created_xact` | none |
| the three payroll tables | every column of §3.6 but the two defaults | none |

### 3.9 Constraint names and triggers

Names as Phase 4a §3.10 (`<table>_pkey`, `_company_id_fkey`, `_<column>_fkey`, `_<rule>_check`). Triggers refuse with `42501`; functions have a fixed `search_path`, are invoker's, call no `set_config`, and have `EXECUTE` revoked from `PUBLIC`.

| Trigger | Rule |
|---|---|
| `<table>_no_delete`, `_no_truncate` (all), `<table>_no_update` (all but `records` and `correction_requests`) | The owner included |
| `records_approved_only` (before insert) | The submission is `approved`, its `decided_xact` is **this transaction**, its `decided_by`, `decided_at`, `job_id` and `submitter_id` equal the row's, and its type fits the record type |
| `<kind>_matches_source` (before insert, five) | The child's values, and the header's amount and currency, equal the frozen `review` rows and the formula of §3.1: hours, rate and gross from `timesheet_pricing`; the expense; the report line by `line_no`. An invoice line: its source is the billable expense entry of the same submission |
| `records_child_present` (deferred) | A commit of a record with no row of its kind |
| `records_status_only` (before update) | Anything but `status`; a status that is not the kind of a correction record made **in this transaction** (`voided`, `adjusted`) |
| `correction_requests_rules` | A change of content; any change but `pending → approved \| rejected` |
| `correction_records_approved_only` (before insert) | Its request was approved in this transaction by `approved_by`; `sequence` is the next; `previous_amount` is the current amount |

**What the database guarantees.** No record without an approval made in the same transaction by the person it names; no value that the reviewer's submission did not hold; no change to a record but its status, and that only with a correction record; no correction record without a request approved with it; no entry exported twice.

**What it does not.** It cannot tell a person from a compromised API that writes a whole approval or a whole request. It does not check the role of an approver, the unit cost, cost rate and location (from `inventory`), or the classification (from `operational`). Those are code (§4.11). The other direction, no approval without its records, is Phase 4's check of the port's answer.

### 3.10 Indexes and sort keys

| List or look-up | Sort | Index (all start `company_id`) |
|---|---|---|
| Records: all; of a job; of a worker | `approved_at, record_id`, newest first | `(approved_at, record_id)`; with `job_id` or `worker_id` first. `type` and `status` are filtered |
| Job totals | — | the job index; corrections by `(record_id, sequence)` |
| Corrections of a record | `sequence` | the unique key |
| Requests: by status; of a record | `requested_at, request_id` | `(status, requested_at, request_id)`; `(record_id, requested_at, request_id)` |
| Unpaid entries | `work_date, record_id` | `timesheet_entries (work_date, record_id)`; the entries' primary key |
| Exports; rows of an export; entries of a row | `created_at, export_id` | `(created_at, export_id)`; the unique key of `payroll_records`; `payroll_record_entries (payroll_record_id)` |
| Usage not applied | `approved_at, record_id` | the records index |

A PM's lists take the job ids of `listManagedJobIds`.

### 3.11 Personal data and erasure

| Data | Where | Erasure |
|---|---|---|
| Worker, approver, requester | ids only | Names are erased in Identity |
| Pay rate, pay, classification, expenses | `financial` | Kept: financial records |
| Expense description; reasons and notes | records, requests | Kept and not edited, as OQ4-15 `[OQ4-15]`. They may name a person |
| Worker names in a CSV | not stored; read at download | A downloaded file is outside the Ledger |

---
