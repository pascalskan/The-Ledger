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
