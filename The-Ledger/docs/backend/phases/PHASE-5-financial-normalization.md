# PHASE 5 — FINANCIAL NORMALIZATION MODULE

Version: DRAFT v0.3 — sections 1 to 4 settled with the PM; sections 5 to 11 added, not yet reviewed
Status: **DRAFT.** Nothing is approved.
Author: `backend-architect`
Branch: `agent/backend-architect/phase-5-spec` (from `backend` @ 59cdb7e)

Every choice the sources do not settle is a question in §12, numbered `OQ5-nn`. The text describes the recommended answer. Where sources disagree, or this draft departs from one, §2.3 says so (`C5-nn`). A rule marked **own** is this specification's, not a frozen domain's.

**Depends on unapproved specifications.** Phase 2 (amendments), Phase 3 (draft v0.7.1), Phase 4 (draft v0.7) and Phase 4a (draft v0.6). What rests on an open answer is marked `[OQ3-nn]`, `[OQ4-nn]` or `[OQ4a-nn]` (§1.6).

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
| S5-07 | Payroll: what is not yet exported, export by period, one CSV per class of worker (D-09), corrections after export |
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
| Phase 4a: a `correction` movement kind, its column, grant, subscriber and check | Specified in 4a §4.16; **built in part 5.4** | A correction must change a count |
| Phase 3 `getWorkerClassification`, `getJobContext(s)`, `isJobManager`, `listManagedJobIds`, `lockJobForSubmission` | Given (§4.9 there) | — |
| Phase 4 `readApprovalForEffects`, `ApprovalRefused`, the port types; `SELECT` on `review` | Given | The triggers of §3.9 read `review` |
| Phase 2 `userAuthority`, `getDisplayNames` | Given | Names are read when shown, never stored |
| A company time zone and pay cycle | **Not given by Phase 1. Not needed** | §4.9: dates are UK dates (own); the CEO types the period |
| A route that answers a CSV file | Needs no platform feature (§6.3) | The router sets the headers |
| A way to write many audit entries or events at once | **Not given** by Phase 0 | §5.2: one statement each (OQ5-19) |

**Left to later phases.**

| To | Obligation |
|---|---|
| Phase 9 | Run the check for usage never applied (§4.8) on a schedule and alert the operator (OQ5-20). Until then only the dead letter's `ERROR` line and a CEO opening the list show it |
| Phase 6 | Add the record functions it needs to `index.ts` (§4.12) |
| Phase 7 | Tell a PM that a request was rejected (CORRECTION) |
| D-07 | An invoiced `inclusion_status`: it is what makes a margin appear (§4.6) |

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
| Expense revenue | 212.75 (15% mark-up) | recharged expenses 185.00 if marked billable, else none; not yet invoiced | EXPENSE: the line carries the expense's amount; no mark-up is defined |
| Total cost | 2,365.00 | 2,365.00 | The four cost rows |
| Gross margin, margin % | 2,557.75 | **none**, with the reason `no_invoiced_line` | OQ5-01 |

**Until invoices exist no job shows a margin** (§4.6): costs and recharged expenses only. A margin made of recharges alone would read as a loss on nearly every job.

Other differences that the gate test must name: the prototype also counts a non-billable expense as revenue; rounds nothing (this rounds each record to the penny, then adds); shows margin 0% with no revenue; keeps other currencies in the same sum (§4.6); and has no corrections.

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
| C5-07 | TIMESHEET: approval updates a `PayrollRecord` that "accumulates". A record that grows is a record that changes, and it races with its own export | **A departure:** an approved entry is the contribution. What is not yet exported is a query; the `PayrollRecord` is made, once, at export (§4.9) |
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
| C5-20 | JOB: revenue is the sum of approved invoice lines, billable expense included. EXPENSE: a pending line has not reached the client | Counted as recharged expenses and marked not yet invoiced. JOB's margin formula is applied from the first invoiced line; before it, no margin (OQ5-01) |
| C5-21 | CORRECTION RBAC: a CEO approves corrections, "Yes (all)" | **A departure**, pending OQ5-04: not on a record from the CEO's own submission (§4.3) |
| C5-22 | Phase 4a gate 2 and `INV4a-02`: a level changes only by approved usage, replenishment, transfer or write-off | **Widened** by a fifth way, the approved correction (§4.8; 4a §4.16 from part 5.4) |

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
| `new_worked_seconds` | `integer` | yes | Timesheet only |
| `new_unit_value` | `numeric(12,4)` | yes | Rate, unit cost or cost rate |
| `new_amount` | `numeric(30,2)` | yes | Expense entry and invoice line only |
| `base_sequence` | `integer` | no | The record's correction count **as the requester was shown it** (0 at first): sent by the client, checked under the lock |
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
| `corrected_worked_seconds` | `integer` | yes | Timesheet only; 0 for a void |
| `approved_by`, `approved_at` | | no | The request's decision |
| `created_xact` | `xid8` | no | |

**The current state of a record** is its row with the highest `sequence`, else the record itself.

### 3.6 T5-9 to T5-11: payroll. All insert only

| Table | Columns | Unique |
|---|---|---|
| `payroll_exports` | `export_id` (caller's), `period_start date`, `period_end date`, `created_by`, `created_at`, `created_xact` | PK. `period_end ≥ period_start` |
| `payroll_records` | `payroll_record_id`, `export_id`, `worker_id`, `classification`, `worked_seconds bigint`, `billable_seconds bigint`, `gross_value numeric(30,2)`, `entry_count` | PK; `(export_id, worker_id, classification)` |
| `payroll_record_entries` | `record_id` (the timesheet entry), `payroll_record_id`, `worked_seconds`, `billable_seconds`, `gross_value`, `correction_sequence` | **PK `(company_id, record_id)`: an entry is exported once, ever** |

The values are those at export. GBP only `[OQ3-27]`.

### 3.7 Changes outside this schema

The migration of part 5.2 adds `stock_movements (company_id, source_mutation_id)` → `inventory_mutations` and `asset_usage (company_id, equipment_record_id)` → `equipment_usage_records`, both as keys on the child tables' primary keys. Part 5.4 adds the correction movement to `inventory` (4a §4.16), with its key to `correction_records`. A key is checked with the referenced owner's rights, so `ledger_worker` needs nothing in `financial` (the gate proves it).

### 3.8 Grants

`ledger_app` has `USAGE` on `financial` and `SELECT` on every table. **`ledger_worker` and `ledger_runtime` get nothing:** this phase has no subscriber. Inserts name exactly the granted columns.

| Table | `INSERT` (with `company_id`) | `UPDATE` |
|---|---|---|
| `records` | every column of §3.2 but `status`, `created_xact` | `status` |
| the five kinds | every column of §3.3 but the generated `record_type` and `inclusion_status` | none |
| `correction_requests` | `request_id, record_id, kind, reason, new_quantity, new_worked_seconds, new_unit_value, new_amount, base_sequence, requested_by` | `status, decided_by, decided_at, decision_note` |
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
| `correction_records_match_request` (before insert) | Its request was approved in this transaction, by `approved_by` at `approved_at`; `record_id`, `kind`, job and currency match the request and the record; `sequence` is the next, and `base_sequence + 1` on the request's own record; `previous_amount` is the current amount; the corrected values are the request's, or the current ones where it states none (a void: all 0, unit value unchanged), and `corrected_amount` is §3.1's formula of them. A caused row instead: its record is the invoice line whose `source_record_id` is the request's record, its cause is that request's row, and its amount is that row's |
| `correction_requests_applied` (deferred) | A commit of an approved request with no correction record for its own record |

**What each source trigger catches.** Grants, keys and the header trigger accept any value inside a genuine approval. These repeat the code on purpose; each catches a real mistake that nothing else in the database would:

| Trigger | A wrong insert it refuses |
|---|---|
| `timesheet_entries_matches_source` | The worker's **current** rate, or the worked hours, in place of the frozen rate and billable time |
| `expense_entries_matches_source` | An amount or currency other than the expense's: a EUR cost stored as GBP |
| `inventory_mutations_matches_source` | One line's quantity or item under another `line_no`; an amount that is not quantity × unit cost |
| `equipment_usage_records_matches_source` | Another line's duration or asset; a per-hour amount on a per-use rate |
| `invoice_line_items_matches_source` | A client charge for an expense that is **not billable**, or for another amount |

**Copied in SQL.** `approved_at`, `decided_at` and shift times are copied from their row by `INSERT … SELECT`, never passed through JavaScript, whose dates drop microseconds and would fail every match.

**What the database guarantees.** No record without an approval made in the same transaction by the person it names; hours, rate, pay, expense amounts and report quantities as the submission holds them; no change to a record but its status, and that only with a correction record; no correction record that differs from a request approved with it, and no approved request without one; no entry exported twice.

**What it does not.** It cannot tell a person from a compromised API that writes a whole approval or a whole request. It does not check the role of an approver, the unit cost, cost rate and location (from `inventory`), or the classification (from `operational`). Those are code (§4.11). The other direction, no approval without its records, is Phase 4's check of the port's answer.

### 3.10 Indexes and sort keys

| List or look-up | Sort | Index (all start `company_id`) |
|---|---|---|
| Records: all; of a job; of a worker | `approved_at, record_id`, newest first | `(approved_at, record_id)`; with `job_id` or `worker_id` first. `type` and `status` are filtered |
| Job totals | — | the job index; corrections by `(record_id, sequence)` |
| Corrections of a record | `sequence` | the unique key |
| Requests: by status; of a record | `requested_at, request_id` | `(status, requested_at, request_id)`; `(record_id, requested_at, request_id)` |
| Entries not yet exported | `work_date, record_id` | `timesheet_entries (work_date, record_id)`; the entries' primary key |
| Corrections after export | `worker_id, work_date, record_id` | `payroll_record_entries` with its row's `worker_id`; `(record_id, sequence)` |
| Stock corrections not applied | `approved_at, correction_id` | `correction_records (approved_at, correction_id)` |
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

## 4. DOMAIN MODEL

### 4.1 Aggregates and life cycles

| Aggregate | Holds | Life |
|---|---|---|
| Financial record | header and its kind | Born at approval as `normalized`. Then `adjusted` or `voided` |
| Correction request | one request | `pending → approved \| rejected` |
| Correction record | one change | Written once |
| Payroll export | its rows and entries | Written once |

| Record status | After a void | After an adjustment |
|---|---|---|
| `normalized` | `voided` | `adjusted` |
| `adjusted` | `voided` | `adjusted` |
| `voided` | refused: it is already zero | `adjusted` (puts it back) |

The status says what the latest correction did.

### 4.2 Value objects

`Money` (amount and currency, decimal strings at the edge); `Seconds`, `Quantity`, `Minutes`; `Period` (two dates); `WorkDate`. Sums are made in SQL, never in binary floating point.

### 4.3 Who may act

One file, `domain/access-policy.ts`. Every command needs a live human user with no causation, confirmed by `lockAndConfirm`.

| Act | CEO | PM | Worker, client |
|---|---|---|---|
| Records exist | Only by the approval (Phase 4's rules decide who) | same | never |
| Read records, job totals, corrections | All | Jobs they manage **now** `[OQ3-01]`; outside is `404` | `403` before any read |
| Request a correction | Yes | Own jobs, job not `closed` or `cancelled` (C5-14) | no |
| Approve or reject a correction | **Yes, only** (invariant 4) | no | no |
| Entries not yet exported, export, download, past exports, corrections after export | Yes | no: `403` | no |
| Usage-not-applied check | Yes | no | no |

**Nobody acts on their own money** (own, OQ5-04). A request, approval or rejection on a record whose `worker_id` is the actor is `403 OWN_RECORD`, the CEO included, as Phase 3 `OWN_PAY` and Phase 4's rule against deciding one's own submission. Another CEO must do it. It covers every kind of record from the actor's submission, materials and equipment included (C5-21). **A company with one CEO cannot correct that CEO's own records** until it has a second; a PM's request on one stays `pending` until then, and blocks only further corrections of that record. The export is not such an act: it changes nothing and includes everyone.

A CEO may approve their own request (CORRECTION). A PM's request and the CEO's approval are two people by construction.

### 4.4 Who sees what

| Actor | Sees |
|---|---|
| CEO | All |
| PM | On own jobs: records with rate, gross `[OQ4-02]`, unit cost and cost rate `[OQ4a-01]`; corrections; totals. **Never classification** (C5-16); never payroll |
| Worker, client | Nothing. No route admits them, no response type exists for them, and no grant in `financial` reaches the worker process |

Workers do not see corrections (CORRECTION). Their submission still reads `approved` after a void.

### 4.5 What each approval makes

The provider implements `review_centre.approvalEffects`. Each handler runs in the approval's unit, adopts it, and:

1. calls `readApprovalForEffects`; refuses unless it answers;
2. reads the records of the submission: if any exist, returns them and writes nothing (idempotent by submission);
3. inserts the records; writes audit entries and events; returns `{ recordType, recordId }[]`.

| Approval | Makes | Frozen here |
|---|---|---|
| Timesheet | one `timesheet_entry` | From the port: hours, billable time, rate, source, gross, reason, `pmClosed`. **Classification** from `getWorkerClassification` now (invariant 23). `work_date` (§4.9) |
| Expense | one `expense_entry`; if billable, one `invoice_line_item`, same amount, currency and description, `pending_inclusion` | The expense |
| Report | one `inventory_mutation` per stock line; one `equipment_usage_record` per equipment line; none for a report without lines | From **one** `priceUsage` call for all lines: location, unit cost, cost model and rate (invariant 7). Quantity, unit and duration from the line |

A report's answer also carries `applied`, built from the values just frozen.

**A report never makes labour, expense or invoice records** (REPORT). QA observations and photos make none.

**What may stop an approval here.** Only `LOCATION_NOT_AVAILABLE` from `priceUsage`, which the handler turns into `ApprovalRefused` with every `lineNos` (Phase 4a §4.6): the reviewer chose the location and can choose another. Nothing else is a business refusal. No constraint here is stricter than the source it copies (own), and totals cannot overflow (§3.1). A missing classification is a fault (`500`): every shift's worker has a profile. A lock timeout stays `503`.

**Job state.** Phase 4 refuses approval on a closed job, and closure and cancellation wait for pending items, so no record is born on a closed job. A cancelled job keeps the records approved before it (JOB_DOMAIN); voiding them is the CEO's act, one by one, and nothing forces it.

### 4.6 The job mini-ledger

One query, one statement, for one job: the **current amount** of every record (§3.5), grouped by kind and currency.

| Figure | From |
|---|---|
| Labour, expense, materials, equipment cost | the four cost kinds |
| Total cost | their sum |
| Recharged expenses | invoice lines, and nothing else (JOB_DOMAIN's revenue). No labour, material or equipment revenue is invented |
| Of which not yet invoiced | lines `pending_inclusion`: today all of them (C5-20) |
| Gross margin | invoice lines − total cost, **only when the job has an invoiced line** that is not voided; else `null` with `marginUnavailableReason: 'no_invoiced_line'` |
| Margin % | margin ÷ invoice lines × 100, two places; `null` whenever the margin is, or the lines add to 0 |

An **invoiced line** is one whose `inclusion_status` is not `pending_inclusion`. No such status exists before D-07, so no job shows a margin until then. From then on JOB_DOMAIN's formula applies unchanged.

A billable expense is a cost and, by the same amount, a recharge. A voided record adds 0; an adjusted one adds its corrected value. Both stay listed. Submissions not yet approved are not counted. Totals are computed when read; nothing is stored on the job.

**Currencies** (OQ4-11, OQ5-02). The figures above are **GBP only**. Each other currency is listed apart with its expense cost and recharges, never converted and never added. A later margin is GBP only and leaves them out. Only expenses and their lines can be in another currency.

### 4.7 Corrections

**Request** (CEO, or PM): record, kind, reason, `baseSequence` (the correction count of the record **as shown**), and for an adjustment the values that should have been. A `baseSequence` that is no longer the count is `409 RECORD_CHANGED`: nobody asks to change a value they did not see. The server computes amounts; nobody types a total for a record that has a formula.

| Record | An adjustment states | Limits |
|---|---|---|
| Timesheet entry | worked seconds, billable seconds and/or rate | 1 ≤ billable ≤ worked ≤ 2,678,400 s (31 days); rate > 0. Worked may exceed the recorded shift (OQ5-10) |
| Inventory mutation | quantity and/or unit cost | quantity > 0; cost ≥ 0 |
| Equipment usage | minutes and/or cost rate | minutes ≥ 1; rate ≥ 0 |
| Expense entry, invoice line | amount | ≥ 0.01, as an expense |

Values not stated stay. **After a void,** an adjustment must state the quantity (for a timesheet, both times) or the amount; only unit values stay. The limits are those of the source column, or own where it has none. A request that changes nothing is `400`. Zero is reached by a **void**, never by an adjustment. No amount is ever below 0; a delta may be. Wrong currency, category or date: void, and send the expense again.

**Decide** (CEO). A request's content never changes and its record cannot move while it waits. Two things shown with it can: whether the entry has been **exported** since, and the **invoice line's** correction count, which decides the cascade below. So approval names both (`exported`, `lineSequence`) and answers `409 RECORD_CHANGED` if either differs. Approval, one unit, in this order: lock; check the record's correction count equals `base_sequence` and the two shown facts, else `409 RECORD_CHANGED`; mark the request `approved` (the trigger sets `decided_xact`); insert the correction record or records; set the record's status; audit and events. The CEO is shown the current and resulting amounts. Rejection records the note and changes nothing. A CEO's own request is approved by a second command, by the same person.

**Correcting a correction** is a new request on the **original** record, stating what should be true now. The chain is the sequence; its net is the latest state. No depth limit; no "uncorrect".

**Two requests at once.** The pending key lets one wait per record; the other is `409 CORRECTION_PENDING`. A PM cannot withdraw a request (no source); the CEO rejects it.

**A billable expense and its line** (own, OQ5-09). Approving a correction of the expense entry also writes one for its invoice line, in the same unit, shown beforehand:

| Expense correction | Line |
|---|---|
| Void | Voided, if not already |
| Adjustment | Set to the new amount **if** the line has no correction, or its latest was caused by the entry's; otherwise left (someone corrected it alone), and the answer says so |

If the line has its own pending request, the approval is `409 CORRECTION_PENDING`. A line may be corrected alone (for example voided: not to be recharged after all).

**Closed and cancelled jobs** accept corrections from the CEO (JOB_DOMAIN). The job's totals change.

**Wrong job** (OQ5-06). A void removes the cost. To record it on the right job: for hours, a PM or CEO enters the shift by hand there (Phase 3), and it is approved like any other, at the rate in force then; the reviewer sees the overlap flag. An expense is sent again. A report follows the new shift. **If the right job is closed or the worker was never on it, there is no way in:** pay and cost are settled outside the Ledger. The voided shift cannot be sent again on the old job (Phase 4: one live timesheet per shift).

**Already exported** (payroll): allowed; flagged and listed (§4.9). **A void with a hand entry on the right job puts the hours in a file twice:** the new entry is exported in full, and the old one stays in its export. Only the company's payroll system can take it back; the list of §4.9 shows it. **Already synced:** Phase 6 reacts to the events (C5-03).

### 4.8 Stock and equipment

**Usage.** For each record the handler records the event with exactly the payload of Phase 4a §4.7, the strict schema:

| Event | Payload |
|---|---|
| `InventoryMutationCreated` | `mutationId, jobId, workerId, submissionId, stockItemId, locationId, quantity` |
| `EquipmentUsageRecorded` | `equipmentRecordId, jobId, workerId, submissionId, assetId, durationMinutes` |

Part 5.2 sets `consumeUsage` in the real registry.

**What a correction does to the count** (OQ5-05). **The count follows the recorded quantity.** An adjustment from 10 to 8 puts 2 back; from 8 to 10 takes 2 more; a void puts the whole current quantity back; an adjustment after a void takes it again. A change of unit cost moves nothing. If goods really were used (wrong job) a void still puts them back, and the CEO writes them off.

**Specified in Phase 4a §4.16, built in part 5.4** (its §11.4):

| Addition | Detail |
|---|---|
| Movement kind `correction` | `quantity` not 0, either sign. `job_id`, `worker_id`, `submission_id` set; `recorded_by`, `note`, `source_mutation_id`, `transfer_id` null |
| Column `source_correction_id` | Set exactly for `correction`; unique per company; key to `correction_records` (added here) |
| Checks | `_kind_check`, `_sign_check`, `_usage_check` widened |
| Grant | `ledger_worker` inserts the column too; `ledger_app` does not |
| Subscriber `inventory.applyStockCorrection` | On `VoidRecordCreated` and `AdjustmentRecordCreated`; same switch and `tenantStatusPolicy: 'any'`; `ON CONFLICT DO NOTHING`, differing content throws; no business refusal |
| `findUnappliedUsage` | Also takes `corrections` with stock, and returns their ids |
| "Made by people" filter and index | `recorded_by IS NOT NULL`, not `kind <> 'usage'` |
| PM masking (§4.11 there) | Covers correction movements as usage movements |
| Gate 2 and `INV4a-02` | Name the fifth way (C5-22) |

Payload of the two events: `correctionId, recordId, recordType, jobId, workerId, submissionId, stock`, where `stock` is null unless a quantity changed, else `{ stockItemId, locationId, quantity }` with `quantity` the **signed change to the count**: previous minus corrected, to the original location, active or not. A quantity is not money.

When `stock` is null the subscriber does nothing. Events have no order: a correction applied before its usage gives the same sum.

**Asset history** (`asset_usage`) is not corrected: it says what was reported and holds no money. The corrected minutes are on the correction record.

**Alerts** for a correction are 4a §4.16's.

**Usage never applied.** A dead letter leaves a count wrong. **Nothing starts this check by itself:** the worker logs `ERROR` (Phase 0), Phase 9 is to run it on a schedule (§1.5, OQ5-20), and until then somebody must open it. The CEO's query takes mutations, usage records and stock corrections older than 15 minutes, builds their payloads, calls `findUnappliedUsage` (at most 200 of each kind a call), and returns the ids reported, paginated. It runs in the API (`ledger_app`): the worker cannot read `financial`. Nobody patches a level by hand (Phase 4a §4.7).

### 4.9 Payroll

**Contribution.** An approved timesheet entry is the contribution (C5-07). `PayrollRecordContributed` is recorded with it: `recordId, jobId, workerId, submissionId, workDate, classification`.

**Work date** (own): the date of the shift's start in `Europe/London` (v1 assumes UK payroll, WORKER_CLASSIFICATION). A night shift belongs to the day it began.

**Not yet exported:** timesheet entries in no export whose status is not `voided`. The Ledger does not know what was paid.

**Export** (CEO): `exportId, periodStart, periodEnd`, the end not after today. In one unit it takes **every entry not yet exported with `work_date ≤ periodEnd`**, those from before the period included, so hours approved late are in the next export (OQ5-07). It writes one `payroll_record` per worker and class and one row per entry with its current worked time, billable time and pay. Nothing to take: `409 NOTHING_TO_EXPORT`. Both classes are in it (C5-05). An entry with a correction **waiting** for decision is exported at its present value: export is not blocked. The list of entries not yet exported counts such entries before the export is made, and the export's answer counts them again, besides marking each. A wrong export cannot be undone: it is the record of what was given out.

**After export,** a correction of an exported entry (void, adjustment or reinstatement) is **not** re-exported and changes no export. **No later file carries the difference.** Its approval writes `payroll_record_correction_required`. A payroll record is `correction_pending` when any of its entries has a later correction than `correction_sequence`: worked out when read. The reader of the flag is one list (CEO): **corrections after export**, by worker: each such entry with its job, work date, export, the pay **as exported** (`payroll_record_entries`), the pay **now**, and the difference. The company settles it in its payroll system (CORRECTION). Nothing marks a difference as settled (no source): the CEO narrows the list by export.

**Billable and worked hours.** Pay is on **billable** hours (TIMESHEET `gross_value`), so a reviewer who lowers them lowers the pay figure. The file shows both (OQ5-03). No overtime, rate tiers, tax or deductions.

**The file.** One per class: UTF-8, comma, one header, one row per payroll record, no total row (own: it breaks imports).

| Export ID, Period Start, Period End, Classification, Worker ID, Worker Name, Total Hours, Billable Hours, Labour Cost (GBP), Timesheet Count, Jobs, Earliest Work Date, Generated At |
|---|

Every figure is the value **at export**, earlier corrections included. Hours are seconds ÷ 3600 to two places, for reading; pay is never computed from them. **Formula injection:** every cell is quoted, quotes doubled, and a text cell beginning `=`, `+`, `-`, `@`, tab, carriage return or line feed gets a leading `'`. Names and job titles are read when the file is made, so an erased name stays erased; all figures come from the export's rows, so two downloads differ only in names, titles and `Generated At`. A class with no rows gives the header alone. Each download is audited (own).

### 4.10 Audit and events

Written in the unit of the change; a failed write rolls it back. §7 and §8 give payloads and values.

| Audit type | When | `jobRequired` |
|---|---|---|
| `inventory_mutation_created`, `equipment_usage_recorded` | one per usage record | yes |
| `void_request_created`, `adjustment_request_created` | request | yes |
| `correction_approved`, `correction_rejected` | decision; previous and new values; one per correction record | yes |
| `payroll_record_correction_required` | correction of an exported entry | yes |
| `payroll_exported`*, `payroll_export_downloaded`* | export; download, with class | no (C5-17) |

Timesheet and expense entries and invoice lines are traced by Phase 4's approval entries, whose destination and metadata name them; no domain gives a creation type. `accounting_sync_*` are Phase 6's.

| Event | When |
|---|---|
| `TimesheetEntryCreated`, `ExpenseEntryCreated`, `InventoryMutationCreated`, `EquipmentUsageRecorded`, `InvoiceLineItemCreated`, `PayrollRecordContributed` | at approval |
| `CorrectionRequestCreated`; `CorrectionApproved`; `CorrectionRejected`* | request; decision |
| `VoidRecordCreated`, `AdjustmentRecordCreated` | one per correction record |

`*` own, OQ5-13. Events carry identifiers, quantities for stock, never an amount or a reason. `FinancialMutationCreated` is not registered. The module consumes no event.

### 4.11 Invariants

| Invariant | Enforced by |
|---|---|
| 1 No record without approval | `records_approved_only`, not-null approval columns, no worker grant; `readApprovalForEffects`; port `humanOnly` |
| 2 Content immutable | Grants; `_no_update`; `records_status_only` |
| 3 Corrections append-only | Separate tables; no update or delete |
| 4 Only the CEO approves | Code (`access-policy`, `lockAndConfirm(['ceo'])`); the database requires an approved request, not a role |
| 5 Net values in reporting | One current-amount view used by totals, lists and export; gate |
| 6 Job attribution | `job_id` not null, equal to the submission's (C5-17 for payroll rows) |
| 7 Cost frozen at approval | Stored on the record; immutable |
| 23 Classification frozen | Stored on the entry; immutable |
| `INV5-01` No approval without its records | Phase 4 §4.7 checks the answer, one unit |
| `INV5-02` A record holds what was approved | `<kind>_matches_source` |
| `INV5-03` No amount below zero | `_amount_check`; adjustment limits |
| `INV5-04` An entry is exported once | `payroll_record_entries` primary key |
| `INV5-05` One pending correction per record | partial unique key |
| `INV5-06` Workers and clients get no value | §4.4 |

Invariant 24: every query is tenant-scoped, every key includes `company_id`.

### 4.12 Public surface and ports

`index.ts` exports the module registration and factory, and nothing else: the provider is reachable only through `bind` (Phase 0), and no other module reads records yet. Phase 6 adds what it needs.

Imports, all downward: `review_centre` (token, types, `ApprovalRefused`, `readApprovalForEffects`), `inventory` (`priceUsage`, `findUnappliedUsage`), `operational` (the functions of §1.5), and Identity (`getDisplayNames`). The `review_centre.approvalEffects` port becomes required; its only provider is this module.

### 4.13 Lock order

After Phases 3 and 4 (… job → … → 8 submission → 9 file) and before 4a's levels: **9a financial records `NKU`** (ascending `record_id`) → **9b correction request `NKU`**. Never `FOR UPDATE`; never an upgrade.

| Path | Locks after the acting user |
|---|---|
| Approval handlers | none of their own: inserts only; classification is read without a lock (worker profile is level 5) |
| Request | job `S`, record `NKU` |
| Approve a correction | job `S`, record `NKU` (entry and line together, ascending), request `NKU` |
| Reject a correction | job `S`, record `NKU`, request `NKU` |
| Export | the entries' records `NKU`, ascending; then, in a new statement, which are still not exported, and their current values |

| Pair | Outcome |
|---|---|
| Two requests on one record | Record lock and pending key: one waits |
| Approve / approve, approve / reject | Record lock: the second finds it decided |
| Request / job closure | Job lock: a PM's request is refused after closure |
| Export / correction | Record lock: the correction is in the export, or later than it and flagged |
| Export / export | The second waits, then finds them exported |
| Export / approval of hours | No shared row: the new entry is in this export or the next |

### 4.14 Repeats

Authority, locks, read by id, **scope first**, then:

| Command | Recognised by |
|---|---|
| Approval handler | records of the submission already there (same transaction) |
| Correction request | `request_id`, same requester, record, kind, `baseSequence` and values: `200`; else `409 ID_IN_USE` |
| Approve, reject | the status already asked for: `200`, the stored result |
| Export | `export_id`, same creator and dates: the stored export. Else `409 ID_IN_USE` |

Every insert under a caller's id is `ON CONFLICT DO NOTHING`, then read again.

---

## 5. USE CASES

### 5.1 Common rules

One use case is one Unit of Work. A failed check writes nothing. A command sent over HTTP (UC5-04 to 08) runs:

1. A live human user with no causation; `lockAndConfirm` with the roles of the "Who" column. No use case catches its refusal.
2. The locks of §4.13, in order; a row read before its lock, to find the job, is read again.
3. **Scope first** (§4.3), then the repeat rule of §4.14 or "already in that state", which answers with the row and writes nothing.
4. State checks, in the order given.
5. The write, then audit and events (§7, §8).

The shape and limits of a body are checked before the unit opens (`400`); a check that needs the record says so below. Every command also answers `403 FORBIDDEN` for a role not listed and `404` for an unknown or another company's id; those are not repeated. No command is exported from `index.ts`.

### 5.2 Approval handlers (the effects port)

No route, no second `lockAndConfirm` and no lock of their own: each runs in the approval's unit and adopts it. Records of one kind are written with **one multi-row insert**, headers first; classification, existing records and prices are read by set.

| ID | Use case | Checks, in order | Writes | Statements (about) |
|---|---|---|---|---|
| UC5-01 | `timesheetApproved` | `readApprovalForEffects` answers; records of the submission exist: return them | header, entry; `TimesheetEntryCreated`, `PayrollRecordContributed` | 7 |
| UC5-02 | `expenseApproved` | the same | 1 or 2 headers, their rows; `ExpenseEntryCreated`, `InvoiceLineItemCreated` | 7 |
| UC5-03 | `reportApproved` | the same; then one `priceUsage` call; `LOCATION_NOT_AVAILABLE` → `ApprovalRefused` with its `lineNos` | headers, rows; per usage record one audit entry and one event | 5 + those of `priceUsage` + **2 per line**, at most 100 lines (OQ5-19) |

Each returns `{ recordType, recordId }[]`; `reportApproved` also returns `applied` (Phase 4 §4.7), from the values just frozen. On a repeat in the same transaction, the existing records and the same `applied`, built from them.

### 5.3 Commands

| ID | Use case | Who | Checks, in order | Writes | Statements (about) |
|---|---|---|---|---|---|
| UC5-04 | RequestCorrection | CEO, PM | scope (PM: manages the job, else `404`); not the actor's own money (`403 OWN_RECORD`); repeat by `requestId` (`409 ID_IN_USE`); PM: job not `closed` or `cancelled` (`422 JOB_NOT_OPEN`); no pending request (`409 CORRECTION_PENDING`); `baseSequence` current (`409 RECORD_CHANGED`); void of a voided record (`422 ALREADY_VOIDED`); values fit the record type, within §4.7's limits, complete after a void, and change something (`400`) | request (`ON CONFLICT DO NOTHING`; nothing inserted and no row by this id: `409 CORRECTION_PENDING`) | 10 |
| UC5-05 | ApproveCorrection | **CEO** | request exists; `approved`: answer; `rejected` (`409 ALREADY_DECIDED`); `OWN_RECORD`; sequence, `exported` and `lineSequence` as shown (`409 RECORD_CHANGED`); the invoice line has no pending request of its own (`409 CORRECTION_PENDING`) | request decided; correction record(s) in one insert; status; audit; events | 18 |
| UC5-06 | RejectCorrection | **CEO** | request exists; `rejected`: answer; `approved` (`409 ALREADY_DECIDED`); `OWN_RECORD` | request; audit; event | 8 |
| UC5-07 | ExportPayroll | **CEO** | end ≥ start and not after today in `Europe/London` (`400`); repeat by `exportId` (`409 ID_IN_USE`); something to take (`409 NOTHING_TO_EXPORT`) | export, its rows and entries, multi-row, in chunks of 1,000; one audit entry | 8 + 1 per further 1,000 entries |
| UC5-08 | DownloadPayrollFile | **CEO** | export exists | one audit entry; the file is sent **after** the commit | 6 |

An invoice line's record lock is taken together with its expense entry's (§4.13); the line is found before locking by `source_record_id`.

### 5.4 Subscribers

This module has none. The two of Inventory that it switches on are 4a §5.4 and §4.16.

### 5.5 Functions for other modules

**None.** `index.ts` exports the registration and the factory only (§4.12).

### 5.6 Queries

One unit, no lock, no write. A PM's scope is `listManagedJobIds`.

| ID | Query | Who | Statements |
|---|---|---|---|
| Q5-01 | Records, filtered | CEO, PM | 4 |
| Q5-02 | One record with its corrections and requests | CEO, PM | 5 |
| Q5-03 | Totals of one job (§4.6) | CEO, PM | 2 |
| Q5-04 | Correction requests by status | CEO, PM | 4 |
| Q5-05 | One request, with what approval would do | CEO, PM | 5 |
| Q5-06 | Entries not yet exported up to a date, with the count waiting on a correction | **CEO** | 4 |
| Q5-07 | Past exports; one export with its payroll records | **CEO** | 3 |
| Q5-08 | Corrections after export, by worker (§4.9) | **CEO** | 3 |
| Q5-09 | Usage and stock corrections never applied (§4.8) | **CEO** | 3 + `findUnappliedUsage`'s |

No statement count grows with the number of rows in a page; names and job titles are read once per page.

---

## 6. API

One namespace, `/api/v1/financial` (API_ARCHITECTURE). Platform token and tenant check as built. No portal, public or worker route.

**Rules for every route** are Phase 3 §6's: UUID path parameters, strict schemas, the role refused before any row is read, `404` outside scope, `201` and `200`, no `DELETE`, a strict output schema for the route and role (the CSV route excepted). Money and quantities are decimal strings.

### 6.1 Routes (CEO, PM unless marked)

| Route (under `/financial`) | Use case | Body or query |
|---|---|---|
| `GET /records` | Q5-01 | `jobId`, `workerId`, `type`, `status`; `payrollRecordId` (CEO; from a PM `403`) |
| `GET /records/:recordId` | Q5-02 | |
| `GET /jobs/:jobId/totals` | Q5-03 | |
| `POST /records/:recordId/correction-requests` | UC5-04 | `requestId, kind, reason, baseSequence`, and for an adjustment any of `workedSeconds, billableSeconds, rate, quantity, unitCost, durationMinutes, costRate, amount`. An unknown field, or one of another type, is `400` |
| `GET /correction-requests` | Q5-04 | `status` |
| `GET /correction-requests/:requestId` | Q5-05 | |
| `POST /correction-requests/:requestId/approve` (CEO) | UC5-05 | `exported`, `lineSequence` (`null` if none) |
| `POST /correction-requests/:requestId/reject` (CEO) | UC5-06 | `decisionNote` |
| `GET /payroll/unexported` (CEO) | Q5-06 | `periodEnd` |
| `POST /payroll/exports` (CEO) | UC5-07 | `exportId, periodStart, periodEnd` |
| `GET /payroll/exports`, `/payroll/exports/:exportId` (CEO) | Q5-07 | |
| `GET /payroll/exports/:exportId/file` (CEO) | UC5-08 | `classification` = `employee` \| `contractor` |
| `GET /payroll/corrections` (CEO) | Q5-08 | `exportId`, `workerId` |
| `GET /attention/unapplied-usage`, `/attention/unapplied-corrections` (CEO) | Q5-09 | |

A PM filtering by a job they do not manage gets `404`.

### 6.2 Response shapes

`PersonRef` is `{userId, displayName}`. PM types are **separate types**, not the CEO's with fields removed: they have no `classification`, no `exported` and no `payrollRecordId`.

| Type | Fields |
|---|---|
| `RecordView` | `recordId, recordType, jobId, jobTitle, worker: PersonRef, submissionId, lineNo, currency, originalAmount, currentAmount, status, sequence, pendingRequestId, approvedBy: PersonRef, approvedAt, detail, current` (`{quantity, unitValue, workedSeconds}`, `null` where the type has none) |
| `detail` | The columns of the record's kind table (§3.3). **CEO only:** `classification`, and beside the record `payrollRecordId` |
| `CorrectionView` | `correctionId, requestId, sequence, kind, previousAmount, correctedAmount, delta, correctedQuantity, correctedUnitValue, correctedWorkedSeconds, reason, approvedBy: PersonRef, approvedAt, causedByCorrectionId` |
| Record detail | `RecordView` plus `corrections[]`, `requests[]` |
| `RequestView` | `requestId, recordId, recordType, jobId, kind, reason, values, baseSequence, requestedBy: PersonRef, requestedAt, status, decidedBy, decidedAt, decisionNote` |
| Request detail | `RequestView` plus `record: RecordView`, `resultingAmount`, `line: {recordId, sequence, currentAmount, effect}` or `null` (`effect`: `voided`, `set`, `left`, `blocked`), `canDecide`; **CEO:** `exported` |
| Totals | `jobId, currency: "GBP", labourCost, expenseCost, materialsCost, equipmentCost, totalCost, rechargedExpenses, notYetInvoiced, margin, marginPercent, marginUnavailableReason, otherCurrencies[{currency, expenseCost, rechargedExpenses}], pendingCorrections` |
| Not yet exported | `entryCount, grossValue, pendingCorrections, items[{recordId, worker: PersonRef, classification, jobId, jobTitle, workDate, workedSeconds, billableSeconds, grossValue, requestWaiting}], nextCursor`. The three totals are over the whole selection |
| `ExportView` | `exportId, periodStart, periodEnd, createdBy: PersonRef, createdAt, entryCount, grossValue, pendingCorrections` |
| Export detail | `ExportView` plus `records[{payrollRecordId, worker: PersonRef, classification, workedSeconds, billableSeconds, grossValue, entryCount, correctionPending, requestWaiting}]`, paginated |
| Corrections after export | `{recordId, worker: PersonRef, jobId, jobTitle, workDate, exportId, exportedGross, currentGross, difference, lastCorrectedAt}` |
| Unapplied | `{recordId, recordType, jobId, approvedAt}`; for corrections also `correctionId` |

Commands answer: request and reject `RequestView`; approve the request detail with its corrections; export `ExportView`. `pendingCorrections` is counted when answered.

### 6.3 The payroll file

`200`, `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="payroll-<periodEnd>-<classification>.csv"` (no personal data); `no-store` and `nosniff` are already global. The body is §4.9's. The audit entry is **committed before** the first byte: if it fails, `500` and no file. Errors are the usual JSON. The router sets the headers itself, so the platform needs nothing new.

### 6.4 Refusals

| Code | Status | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Shape and limits of §3 and §4.7; a value for another record type; a change of nothing; a period that ends before it starts or in the future |
| `FORBIDDEN` | 403 | Role not listed; `lockAndConfirm` refuses; `payrollRecordId` from a PM |
| `OWN_RECORD` | 403 | §4.3 |
| `NOT_FOUND` | 404 | Outside scope or company, or no such row |
| `ID_IN_USE` | 409 | §4.14 |
| `CORRECTION_PENDING`, `RECORD_CHANGED`, `ALREADY_DECIDED` | 409 | UC5-04 to 06 |
| `NOTHING_TO_EXPORT` | 409 | UC5-07 |
| `JOB_NOT_OPEN`, `ALREADY_VOIDED` | 422 | UC5-04 |
| `LOCATION_NOT_AVAILABLE` | 422 | UC5-03, answered by Phase 4's approve route |

A database refusal of §3.9 that slips through is `500`.

### 6.5 Lists

The Phase 1 pagination helper; order and index in §3.10. No free-text search. Q5-09 is different: a page **examines** the next 200 candidates, older than 15 minutes, newest approval first, and returns those not applied. A page may be empty and still carry `nextCursor`; the cursor is the last row examined.

---

## 7. EVENTS

Owned by `financial_normalization`, recorded through `uow.events` in the writing unit, all `jobRequired: true` with `jobId` on the envelope. **The module consumes none.** A repeat records nothing. Payloads are strict; never an amount, rate, cost, name or free text.

| Event | Source object | When | Payload |
|---|---|---|---|
| `TimesheetEntryCreated`, `ExpenseEntryCreated` | the record | UC5-01, 02 | `recordId, submissionId, jobId, workerId` |
| `InvoiceLineItemCreated` | the record | UC5-02, billable | `recordId, sourceRecordId, submissionId, jobId` |
| `PayrollRecordContributed` | the entry | UC5-01 | `recordId, jobId, workerId, submissionId, workDate, classification` |
| `InventoryMutationCreated` | the record | UC5-03 | `mutationId, jobId, workerId, submissionId, stockItemId, locationId, quantity` (4a §4.7) |
| `EquipmentUsageRecorded` | the record | UC5-03 | `equipmentRecordId, jobId, workerId, submissionId, assetId, durationMinutes` (4a §4.7) |
| `CorrectionRequestCreated` | the request | UC5-04 | `requestId, recordId, recordType, jobId, kind, requestedBy` |
| `CorrectionApproved`, `CorrectionRejected` | the request | UC5-05, 06 | `requestId, recordId, jobId` |
| `VoidRecordCreated`, `AdjustmentRecordCreated` | the correction record | UC5-05, one per correction record | `correctionId, recordId, recordType, jobId, workerId, submissionId, stock` |

`stock` is `null`, or `{stockItemId, locationId, quantity}` with the signed change to the count (§4.8). It is set only for an inventory mutation whose quantity changed.

The usage events are registered and recorded from part 5.2, when their subscriber is switched on. The two correction events are **registered one commit before** their subscriber is added, and first recorded one commit after it (§11.3).

---

## 8. AUDIT

Every type is registered to `financial_normalization` and written in the unit of the change; a failed write rolls the change back. `sourceObjectType` is `financial_record`, `correction_request` or `payroll_export`. `jobId` and `externalReference` are the job, where there is one. Types marked `*` are new (OQ5-13).

| Type | `jobRequired` | When | Values (previous → new) | Part |
|---|---|---|---|---|
| `inventory_mutation_created` | yes | UC5-03, one per record | — → item, location, quantity, unit cost, amount | 5.2 |
| `equipment_usage_recorded` | yes | UC5-03, one per record | — → asset, minutes, cost model, rate, amount | 5.2 |
| `void_request_created` | yes | UC5-04 | — → record type, current amount; **reason** | 5.4 |
| `adjustment_request_created` | yes | UC5-04 | current values → asked values; **reason** | 5.4 |
| `correction_approved` | yes | UC5-05, one per correction record | amount, quantity, unit value, worked seconds, status; `requestId` | 5.4 |
| `correction_rejected` | yes | UC5-06 | request status; **note** | 5.4 |
| `payroll_record_correction_required` | yes | UC5-05 on an exported entry | gross as exported → gross now; `exportId`, `payrollRecordId` | 5.5 |
| `payroll_exported`* | no (C5-17) | UC5-07 | — → dates, entry count, payroll record count, total gross | 5.5 |
| `payroll_export_downloaded`* | no | UC5-08, every download | — → `exportId`, classification, row count | 5.5 |

`correction_approved` for the invoice line a cascade changes is its own entry. `payroll_record_correction_required` is written from part 5.5, when the first export can exist. Timesheet and expense entries and invoice lines are traced by Phase 4's approval entries (§4.10).

---

## 12. OPEN QUESTIONS

### For the owner

| ID | Question | Recommendation (in the text) | Other answer, and what changes |
|---|---|---|---|
| OQ5-01 | What does a job show before invoices exist? (§1.7, C5-20) | Costs, and recharged expenses marked "not yet invoiced". **No margin and no margin % while the job has no invoiced line** | Show the margin now (recharges minus cost: a loss on nearly every job). Or define billing rates and mark-up now: a new domain definition |
| OQ5-02 | Expenses in other currencies on a job (OQ4-11) | Listed apart, never added to pounds | The CEO types the pound value when approving: a change to Phase 4 and a column here |
| OQ5-03 | Lowering billable hours also lowers pay, and **the worker is not told**: Phase 4 §6.3 shows the worker the worked time and `approved`, never the billable time, value or reason; a later correction shows nowhere to them | Keep the frozen formula; show both hours in the file | Pay on worked hours: departs from TIMESHEET's `gross_value`; the entry needs two figures. Or show the worker the billable time: a change to Phase 4's worker view |
| OQ5-04 | May anyone correct a record from their own submission (pay, expense, materials, equipment)? (C5-21) | No, the CEO included | The CEO may correct their own, flagged: §4.3's rule gets an exception |
| OQ5-05 | What a void or adjustment does to the stock count | The count follows the quantity; write off what was really used | A "goods were used" tick on the request that leaves the count alone |
| OQ5-06 | Approved on the wrong job | Void, then enter again on the right job; no "move" button | A move correction: a new correction kind and a record made without its own submission |
| OQ5-07 | Payroll periods and hours approved late (C5-08) | The CEO chooses the dates; an export takes everything not yet exported up to the end date | Only hours dated inside the period: late hours need their old period exported again, by hand |
| OQ5-08 | A direct money adjustment with no submission (C5-09) | Not built | A new domain definition: who, why, on which job |
| OQ5-09 | A corrected billable expense and its client recharge | The recharge follows it | Each corrected separately: the two can disagree unnoticed |
| OQ5-10 | May corrected worked time exceed the recorded shift? | Yes, CEO only, with a reason; billable never above worked | Cap at the recorded shift: an under-recorded shift cannot be put right here |

### For the PM

OQ5-11 to 18 are **decided** by the PM as recommended.

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| OQ5-11 | Void after an adjustment (C5-02) | Works on the current value | Invariant 5's wording gives a negative net |
| OQ5-12 | Payroll record made at export (C5-07) | Yes | Nothing grows or changes; approvals and exports never contend |
| OQ5-13 | New types `payroll_exported`, `payroll_export_downloaded`, `CorrectionRejected` (C5-19) | Add | As OQ3-02 |
| OQ5-14 | Phase 4a additions for the correction movement (§4.8) | Amended (4a §4.16); built in 5.4 | C4a-20 left it here |
| OQ5-15 | One header table, one correction table (C5-11) | Yes | One approval rule, one key, one sum |
| OQ5-16 | Unified export or one file per class (C5-05); revenue and margin columns (C5-06) | One action, two files; drop the two columns | D-09 is later; no source for the figures |
| OQ5-17 | The database does not check an approver's role (§3.9) | Leave it to code, as Phase 4 does | A trigger would read Identity's tables from another module |
| OQ5-18 | Schema `financial`, module `financial_normalization` | As Phase 4 OQ4-23 and 4a §4.6 name it | — |
| OQ5-19 | Phase 0 writes one audit entry and one event per call. A report of 50 + 50 lines makes about 200 statements inside the approval (§5.2) | Accept for v1 | Bounded by the line limits; a batch form is a platform change with no other caller yet |
| OQ5-20 | Who runs the check for usage never applied? (§4.8) | Phase 9 schedules it and alerts the operator | A dead letter is an operating fault; the worker role cannot read `financial`, so the schedule runs in the API's role |

### The owner's questions in plain words

| Question | What we recommend, and why | The other choice, and what it costs |
|---|---|---|
| **1.** Until the invoicing part is designed, what should a job show? (OQ5-01) | **What it cost, and which costs you have marked to charge the client. No profit figure yet.** Your documents give no charge-out rate and no mark-up, so a profit figure now would show a loss on nearly every job, and it would not be real. It appears once a job has invoiced lines. | Show it anyway, with a warning. Or define charge-out rates and mark-up now: profit means something sooner, but it is new design work before this can be built |
| **2.** A job has an expense in euros. (OQ5-02) | **Show it beside the pound totals, not inside them.** We have no exchange rate to trust. The pound profit figure then leaves it out. | You type the pound value when approving: totals are complete, but it is more work for you and depends on your figure |
| **3.** A manager cuts the chargeable hours on a shift. Should the worker's pay figure fall too? (OQ5-03) | **Yes, as your documents define it,** and the payroll file shows both the hours worked and the billable hours, so you can see the difference. **The worker is not told:** their app shows the hours they worked and "approved", not the lower figure or the reason. Watch for this before running pay. | Pay all worked hours, which changes your written rule. Or show the worker the billable hours: a change to the worker's screen |
| **4.** May you correct a record from your own work: your pay, your expenses, or materials and equipment you reported? (OQ5-04) | **No. Another CEO must.** Otherwise one person could raise their own pay. If you are the only CEO, those wrong records cannot be corrected until you add a second. | Allow you, with a mark in the history: convenient, with no second pair of eyes |
| **5.** You cancel a record of materials used. Do the items go back into stock? (OQ5-05) | **Yes, the stock count always follows what the records say was used.** If the items really are gone, you write them off, which leaves its own trace. | A tick box "they were really used": one step less, one more thing to get wrong |
| **6.** Hours or a cost were approved on the wrong job. (OQ5-06) | **Cancel the record, then enter it again on the right job and approve it.** If the right job is already closed, it cannot be entered; you settle pay outside the system. If the wrong one was already in a pay file, the hours will be in two files: take them off in your payroll system. | A "move to another job" button: easier, but a new kind of correction to design and test |
| **7.** Some hours are approved after you have already run pay for that week. (OQ5-07) | **They appear in your next pay file, with the date they were worked.** No approved hours are left out by accident. You choose the dates each time you run it. | Keep each period separate: you must remember to run old periods again |
| **8.** Do you want to add or take money on a job without any worker's submission? (OQ5-08) | **Not now.** Everything financial starts with something a person sent and another approved. | We design it: another thing only you could approve, and a way round that rule |
| **9.** You correct an expense that is to be charged to the client. (OQ5-09) | **The client charge changes with it,** so you never charge for a cost you cancelled. | Change each by hand: they can drift apart without anyone seeing |
| **10.** A shift was recorded too short and already approved. May you pay the extra? (OQ5-10) | **Yes, with a written reason.** | No: the pay figure stays short and you settle it outside |

Notes for you; nothing to decide:

- Once a pay file is made it cannot be unmade, and later files do not carry a later correction. A list shows you each one, by worker, with the old and new pay; you adjust it in your payroll system.
- The Ledger knows what was put in a file, never what was paid.
- Reasons typed on corrections stay in the history, even if they name a person.
- Workers and clients never see any of these figures.
