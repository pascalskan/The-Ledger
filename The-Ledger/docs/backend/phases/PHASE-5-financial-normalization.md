# PHASE 5 — FINANCIAL NORMALIZATION MODULE

Version: 1.0.5 — the owner's answers D-43 to D-51 applied; §3.9 tightened by the review of part 5.1, §6 by the review of part 5.3
Status: **APPROVED by the owner, December 30, 2026 (D-43 to D-51). Reviews of the amendments complete.**
Author: `backend-architect`
Branch: `agent/backend-architect/phase-5-amend-d43`

The owner's questions, numbered `OQ5-nn`, and their answers are in §12. Where sources disagree, §2.3 says so (`C5-nn`). A rule marked **own** is this specification's, not a frozen domain's.

**Change log**

| Version | Change |
|---|---|
| 0.6.1 | Three review rounds applied; password re-entry as a port |
| 0.7 | D-19 and D-20: an export asks for password and code (port `identity.ceoReentry`); leavers in lists and files; `hasUnexportedHours` for Phase 9; gate seams for two-step sign-in |
| 0.7.1 | Phase 2 v0.7.2: the `reentry` count, `RECOVERY_WAIT`, `CODE_REQUIRED` for a changed enrolment |
| 0.7.2 | `provideCeoReentry` is off by default |
| 0.7.3 | D-23: archiving only stops sign-in. Nothing here reacts to it (§4.5, §4.9, §7); Phase 3's classification read must answer for anyone (§1.5); G5-68, G5-69 |
| 0.7.4 | Review round 1 of D-23: reversing a void asks about overlapping hours (§4.7, `confirmedOverlaps`, G5-70); Phase 4 §4.7 followed for hand entries; two functions needed from Phase 4 (§1.5) |
| 0.7.5 | Phase 4 v0.9.3 defines `lockWorkerTime` and `findApprovedOverlaps` (§1.5, §4.13) |
| 0.7.6 | Review round 2: G5-70's races must see the second request waiting on the worker's lock |
| 0.7.7 | Review round 3: no correction changes a shift's start or end, now said (§4.7, G5-70); "both times" reworded; the overlap limits are in §4.7; citations |
| 0.7.8 | Checked against the built Identity module: `identity.ceoReentry` takes the request and answers platform errors (§4.15); a CEO who typed hours they confirm is recorded and told (§4.7); `PersonRef` has `archived`; OQ5-22; G5-71 to 73 |
| 0.8 | D-25 to D-31: labour from late hours on a finished job (§4.5), a PM's labour records without rate or value (§4.4), `findEnteredByActor` for typed or closed hours only, C5-24, G5-74, G5-75 |
| 0.8.1 | D-25 as amended: a PM sees the classification frozen on their own jobs' labour records (§4.4, C5-16, G5-27) |
| 0.8.2 | §4.4 and §12 name the case of a PM who typed the only entry; two typos |
| 0.8.3 | Cross-plan rulings: a PM's labour total counts only entries whose price they may see (needs Phase 4 `findPriceVisible`; OQ5-23); erasure exception for free text; no adjustment reason for a PM; held hours delay an archive's end |
| 0.8.4 | Billable time stays in PM types (hours, not money); a PM's totals are gated in part 5.3 (G5-76); `findPriceVisible` is given by Phase 4 |
| 0.8.5 | `confirmedOverlaps` at most 5,000, as in Phases 3 and 4 |
| 0.9 | D-32 to D-42: late costs and re-entries make records; PM requests on finished jobs; `submitted_by`; the list for closing a job (§4.16); §4.15 built in Phase 4; a PM's total counts hours they typed; G5-77, G5-78 |
| 0.9.1 | PM rulings: the only CEO may correct a re-entry they sent (`onlyCeo`); `UNFINISHED_ITEMS` lists everything; a known limit in the owner's notes |
| 0.9.2 | Review rulings: `requireUnfinishedCorrections`; the only CEO's exception narrowed to deciding another's request; an expense's category, date and description corrected (G5-79); reason-only timesheet correction |
| 0.9.3 | Review round 3: one rule for which corrections flag pay; `valuesHidden` for a PM; G5-36, 77 and 79 put right; smaller wording |
| 0.10 | Phase 4 is built; this text was compared with it (December 29, 2026). The only-CEO check for corrections (§4.3), audit object names (§8), tests to change first (§11.2). Money: hours above the shift are marked (§4.9), a reinstated cost asks about a second one (§4.7), an export names exactly what was shown (§4.9), a ceiling on corrected hours near D-33's (§4.7). OQ5-24, OQ5-25; G5-80, G5-81 |
| 1.0 | The owner's answers, D-43 to D-51: pay and labour cost on hours worked; direct costs; the client charge corrected apart from its cost, with the `chargeDiffers` warning; one total for the CEO and the job's PM |
| 1.0.1 | Review round 1: multi-line text columns take the rule in lines; billable time follows a raise of worked time where the two were equal; `chargeStands` needs a charge above 0; gate rows and coverage put right |
| 1.0.2 | Review round 2: billable follows a raise where the two are equal now; the request detail shows the resulting times; a demotion during a request (G5-62) |
| 1.0.3 | Review round 3: a gate row for "one place names the roles" (G5-88); the index that serves the direct-cost look-up |
| 1.0.4 | Review of part 5.1: a child whose header or payroll record is missing is refused, payroll totals are asked after a later entry too, a status follows the highest sequence, values that do not belong to a request are refused (§3.9, G5-07, 09, 10, 11) |
| 1.0.5 | Review of part 5.3: `current` names its values as a request does, `detail` names the item, the asset and the location, and `seeUnitCosts` hides stock and equipment figures as a whole (§4.4, §4.12, §5.6, §6, §6.2) |

**Depends on** Phase 2 (approved, v0.8.9, D-22's e-mail codes for workers included) and Phase 3 (v1.1.2, approved). Phase 4 is approved with D-32 to D-42 and built; its amendment for D-47, D-48 and D-50 (v0.15) is built before this phase. Phase 4a (from v1.0.2) is approved with D-43 to D-46. What rests on an earlier phase's question is marked `[OQ3-nn]` or `[OQ4-nn]` (§1.6).

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 5)

| ID | Item |
|---|---|
| S5-01 | `financial` schema: the five kinds of record, correction requests and records, payroll exports |
| S5-02 | The provider of `review_centre.approvalEffects` (D-17): timesheet, expense, report |
| S5-03 | Rate and classification frozen on each timesheet entry; unit cost and cost rate on each usage record |
| S5-04 | A pending invoice line for a billable expense, and the warning when it no longer matches the cost (D-49) |
| S5-05 | Void and adjustment: request (CEO or PM), approval and rejection (CEO), append-only |
| S5-06 | Job mini-ledger, net of corrections |
| S5-07 | Payroll: what is not yet exported, export by period, one CSV per class of worker (D-09), corrections after export |
| S5-08 | Switching on Phase 4a's usage subscriber, the keys from its rows, the check for usage never applied, and the stock effect of a correction |
| S5-09 | Financial audit types and events |
| S5-10 | The correction requests still waiting, listed when a job closes (D-39, §4.16) |
| S5-11 | Direct costs (D-48): the expense entry, and its client charge, of a cost a PM or the CEO added with no worker |

### 1.2 Excluded

| Not in Phase 5 | Where or why |
|---|---|
| Invoice documents, including a line on an invoice; quotes, variations, credit notes, payments | Until `COMMERCIAL_DOCUMENTS_DOMAIN.md` is frozen (D-07) |
| Mark-up, billing rates, client day rates, labour or material invoice lines | No frozen source (§1.7) |
| `FinancialMutation` (a direct adjustment with no submission) | Not used: a cost without a worker's submission is a direct cost, an `ExpenseEntry` (D-48) |
| Overtime, tax, deductions, payment | TIMESHEET_DOMAIN: the payroll system's work |
| Currency conversion | Deferred (EXPENSE, CORRECTION domains) |
| Sync status, `*_post_sync`, `sync_correction_required`, financial controls, reconciliation | Phase 6 (C5-03, C5-04) |
| Forecasts, exposure, margin intelligence, company-wide dashboards | Phases 6b and 8 |
| Sending a notification | Phase 7 |
| Correcting many records at once; moving a record to another job | CORRECTION domain defers the first; no source has the second (D-51) |
| Any frontend change | Track F (D-13) |

### 1.3 Roadmap gate (proven in §9)

1. Invariants 1 to 7 and 23.
2. A financial record with no approval cannot be written, even with raw SQL as `ledger_app` (§3.9).
3. Job totals equal the prototype's `getJobFinancialSummary` for the same seed data, or each difference is explained by a frozen rule (§1.7).
4. Workers and clients never receive a financial value.

Also, from Phase 0 §4.10: `ledger_worker` is refused an insert into every `financial` table; each financially relevant act writes its audit entry; the effects provider is reachable only through its `bind`. From Phase 4a: one approval moves one stock level once.

### 1.4 Build order and what is usable when

| Part | Holds | Needs the code of | Usable afterwards |
|---|---|---|---|
| 5.1 | Schema, grants, triggers | Phases 1 to 4, 4a | Nothing new |
| 5.2 | The three effects handlers; the port becomes required; 4a's subscriber switched on; the two keys from 4a | 5.1 | **Approval.** Stock counts and asset history follow |
| 5.3 | Record reads, mini-ledger, the unapplied-usage check | 5.2 | Job figures |
| 5.4 | Corrections, their stock effect and the list for closing a job (§4.16) | 5.2, 5.3 | A wrong record can be put right |
| 5.5 | Payroll export | 5.2, 5.4; the port `identity.ceoReentry` (§4.15), built in Phase 4 | Pay data, everything approved since 5.2 included |

The port is one object, so all three handlers arrive together. **Parts 5.2 to 5.4 should reach real use together:** between 5.2 and 5.4 an approval cannot be undone. No database state depends on it.

### 1.5 Inputs and obligations

**Phase 0.** Unit of Work and `adopt`; audit and outbox writers; type catalogues; `tenantScope`, `tenantWhere`, `tenantValues`; `bind`; pagination.

| Earlier obligation | Met in |
|---|---|
| Phase 0 §4.10: no `financial` privilege for `ledger_runtime` or `ledger_worker`; `*_by` only from `ctx.actor`; one owner and a `jobRequired` flag for every type | §3.8; §4.3; §7, §8 |
| Phase 0 §4.10: the provider only through `bind`, each handler checking the approval in its own transaction; events carry no amount; functions revoked from `PUBLIC`; a detection path for a dead-lettered event with effects | §4.5; §7; §3.9; §4.8 |
| Phase 4 §4.7: `readApprovalForEffects`, idempotence by submission, the records and `applied` returned, `ApprovalRefused` with `lineNos` | §4.5 |
| Phase 4 §4.7: the port required, with one provider; other currencies (D-37) | §1.4; §4.6 |
| Phase 4a §1.5: prices from `priceUsage` only; the two usage events and audit types; the subscriber switched on | §4.5; §4.8, §8 |
| Phase 4a §1.5: keys from `stock_movements` and `asset_usage`, each record tied to its approval, no `ledger_worker` grant, real records in its tests | §3.7, §3.9, §11.2 |
| Phase 4a §1.5: the check for usage never applied; the stock effect of a correction (C4a-20); room for the largest quantity × unit cost | §4.8; §3.1 |

**What this phase needs from others.**

| Name | Answer |
|---|---|
| Phase 4a: a `correction` movement kind, its column, grant, subscriber and check | Specified in 4a §4.16; **built in part 5.4**. Its strict payload must accept `workerId: null`, which every correction of a direct cost carries (D-48), or those events are dead-lettered |
| Phase 3 `getWorkerClassification`, `getJobContext(s)`, `isJobManager`, `listManagedJobIds`, `lockJobForSubmission` | Given (§4.9 there). The classification read answers whatever the person's account status or role (D-23) |
| Phase 4 `readApprovalForEffects`, `ApprovalRefused`, the port types; `SELECT` on `review` (read by the triggers of §3.9) | Given |
| Phase 4 `lockWorkerTime`, `findApprovedOverlaps` (for §4.7) | Given (§4.7 there): a live CEO or PM only; the list covers every job, voided records included, and throws for an unknown, foreign or non-timesheet id |
| Phase 4 `findEnteredByActor(uow, submissionIds)` (for §4.7) | Given (§4.7 there): those of the given timesheets whose hours the unit's actor entered by hand or closed |
| Phase 4, its amendment (D-47, D-48, D-50), merged before this phase starts | Gross value on worked time, the approval changing only `billable_seconds` and its reason; `review.submissions.is_direct` and `review.expense_submissions.direct_reason` (read by §3.9's triggers); `expenseApproved` gets `submittedBy` (the header's `submitter_id`, always), `isDirect: boolean` and `directReason: string \| null`, and its `workerId` is `string \| null` (`null` exactly for a direct cost); `readApprovalForEffects` answers that `workerId` and `isDirect`, not `directReason`; `findPriceVisible` is gone. |
| Phases 3 and 4, late hours (D-27) | Operational holds them; when the CEO accepts, the Review Centre creates the timesheet, approves it and calls `timesheetApproved`, in one unit. It passes what any approval passes, the price at shift end included. Late hours and late costs are the only ways a record is made on a `closed` or `cancelled` job |
| Phase 4's check for D-36.1 (for §4.3) | **To be exported by part 5.4** from Phase 4's `index.ts`: `isOnlyCeoForCorrection(uow, { submitterId, workOf, isDirect })`. True when the unit's actor is a CEO and is `submitterId`; the item is a direct cost, or a re-entry of another's work; and no CEO other than the actor and `workOf` (`null` for a direct cost) is active. It shares Phase 4's read of the active CEOs and is **its own rule** in `access-policy.ts` or beside it. It cannot be the built `isOnlyCeoException`: that answers for approvals, where an active PM counts, and its guard requires a `workOf`, so it would refuse the only CEO on a direct cost. Phase 4's exception for the CEO who added a direct cost, which holds whatever other CEOs there are, is not this rule |
| Phase 4, late costs (D-35) | An ordinary expense approval; `expenseApproved` also gets `arrivedLate: boolean` (§4.5) |
| Phase 4, a leaver's work entered again (D-36) | `review.submissions.work_of`; the effects port's `workerId` is `coalesce(work_of, submitter_id)` (§4.5), `null` for a direct cost (D-48) |
| **Given to Phase 4** (D-39) | The provider of its optional port `review_centre.unfinishedCorrections` (§4.16). Neither the port nor the option `requireUnfinishedCorrections` exists in Phase 4's code: M4c adds both |
| Phase 2 `userAuthority`, `getDisplayNames`, `getUserContexts` | Given; names and statuses are read when shown, never stored |
| Phase 2 §4.12's password and code check, for another module | The port `identity.ceoReentry` (§4.15), **built in Phase 4** for the CEO's lifting of limits (D-41). This phase only requires it (part 5.5) |
| A company time zone and pay cycle | Not given by Phase 1 and **not needed**: dates are UK dates (§4.9, own); the CEO types the period |
| A route that answers a CSV file | No platform feature: the router sets the headers (§6.3) |
| Writing many audit entries or events at once | **Not given** by Phase 0: one statement each (§5.2, OQ5-19) |

**Left to later phases.**

| To | Obligation |
|---|---|
| Phase 9 | Run the check for usage never applied (§4.8) on a schedule and alert the operator (OQ5-20). Q5-09 needs a live CEO and covers one company, so Phase 9 needs its own system entry point, run per company. Until then only the dead letter's `ERROR` line and a CEO opening the list show it |
| Phase 9, ending an archive (D-19, Phase 2 §4.14) | The timer asks `hasUnexportedHours(uow, userId)`: true if the person has a timesheet entry, of any date, that is not `voided` and is in no export. A correction after an export does not count. **Undecided held hours** (D-27) delay the end too: they are in Operational, not here, and Phase 9 asks both. The job's module defines the token and Financial implements it, both in Phase 9: a port bound now would have no requirer. Not human-only; it runs as `ledger_app`. **Ask in this order:** open shift and undecided held hours (Operational), submission in review (Review Centre), then this, since work only moves forward along that line; and again under the lock Phase 2 §4.14 names. The erase command does not wait. Its gate shows a later download naming "Former user" |
| Phase 6 | Add the record functions it needs to `index.ts` (§4.12) |
| Phase 7 | CORRECTION's notifications: to the CEO that a correction was requested (`financial_correction_requested`); to the PM that it was approved or rejected; to the company that an exported payroll period holds a corrected entry (`CorrectionApproved.payFlagged`) |
| D-07 | An invoiced `inclusion_status` and, with it, the margin formula (§4.6) |

### 1.6 Answers of earlier phases that this plan rests on

| Question | Assumed | If answered otherwise |
|---|---|---|
| OQ3-01, answered by D-25 | A PM sees every job but reads financial records of their own jobs only | — (decided) |
| OQ3-03, answered by D-26 (OQ4-02 follows it) and D-50 | A PM's labour records show hours, not the rate or the value of one record; their own job's totals are whole | — (decided; Phase 4's review of a timesheet is Phase 4's) |
| OQ3-27 | Rates, and so payroll, are GBP | §3 currency checks (payroll's in §3.6), §4.6 and §4.9 change |
| OQ4-01, answered by D-32 | A PM may approve hours they typed in or closed, and sees their price | — (decided). Only the CEO approves a correction |
| OQ4-11, answered by D-37 | Other currencies are accepted, and only the CEO approves them | — (decided) |
| OQ4a-01, answered by D-43 | The CEO and managers see unit costs and equipment rates | — (decided) |
| OQ4a-03, answered by D-44 | No stock-count screen or movement; a correction movement (§4.8) follows a record | — (decided) |

### 1.7 Job totals against the prototype: the differences, stated early

The prototype's seeded job `dj-kitchen-extract-1`:

| Figure | Prototype | This backend, same work | Rule |
|---|---|---|---|
| Labour cost | 896.00 | 896.00 | TIMESHEET: hours worked × frozen rate (D-47) |
| Materials cost | 84.00 | 84.00 | STOCK: quantity × unit cost |
| Equipment cost | 1,200.00 | 1,200.00, with day rates entered as 52.50 and 15.00 per hour | ASSET: per hour or per use; no day rate, so no ÷ 8 |
| Expense cost | 185.00 | 185.00 | EXPENSE |
| Labour revenue | 3,080.00 | none | No billing rate in any domain; Phase 3 stores one pay rate |
| Materials revenue | 140.00 | none | STOCK: "an internal cost record only" |
| Equipment revenue | 1,490.00 | none | ASSET: "not directly billed" |
| Expense revenue (recharges, here) | 212.75 (15% mark-up) | recharged expenses 185.00 if marked billable, else none; not yet invoiced | EXPENSE: the line carries the expense's amount; no mark-up is defined |
| Total cost | 2,365.00 | 2,365.00 | The four cost rows |
| Gross margin, margin % | 2,557.75 | **none**, with the reason `no_invoiced_line` | D-51 |

The CEO and the job's PM see the same figures (D-50). **No job shows a margin in this phase** (§4.6). §10 lists the other differences, and the gate test names them.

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
| D-19 | Leavers: archive, end of archive, "Former user" |
| D-20 | Two-factor sign-in; password and code again |
| D-23 | Archiving only stops sign-in; rejected work can be corrected after a return |
| D-25, D-26, D-27, D-31 | Who sees what; only the CEO sets rates; late hours; a late shift's rate |
| D-32, D-35, D-36, D-39, D-41 | A PM approves hours they typed; late costs; re-entry, corrections on top, PM requests on finished jobs; closing; lifting limits |
| D-47, D-48, D-49, D-50, D-51 | Pay on hours worked; direct costs; the client charge corrected apart; a PM's whole totals; the other Phase 5 answers |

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
| `mockData.ts` (`updateReviewItem`, seeds, `getJobFinancialSummary`), `payrollExportEngine.ts` | Behaviour only. The prototype prices from the payload, invents billing rates, records `approvedBy: "System"` when nobody is signed in, and writes CSV cells that a spreadsheet would run as formulas |

### 2.3 Where the sources disagree

| ID | Conflict | Treatment |
|---|---|---|
| C5-01 | Roadmap: rate resolution "at approval". TIMESHEET: the rate is frozen at submission (shift end) | TIMESHEET. Phase 4 already holds the frozen rate. Classification is frozen at approval (WORKER_CLASSIFICATION) |
| C5-02 | CORRECTION invariant 5 and a record already adjusted | No conflict (D-51): a void and an adjustment work on the record's **current** value (§4.7) |
| C5-03 | CORRECTION and EVENT: record statuses `synced`, `*_post_sync`, and Financial Normalization updating status on `AccountingSyncSucceeded`. Roadmap Phase 6: sync never writes `financial`. `ledger_worker` has no grant there | Statuses are `normalized`, `voided`, `adjusted`. Sync state belongs to Phase 6, which adds its own flag |
| C5-04 | CORRECTION: a PM's request enters the "Financial Controls queue". Financial Controls are Phase 6, in `accounting`; roadmap Phase 5 builds requests and CEO approval | The queue is this module's pending requests. Phase 6 may list them |
| C5-05 | WORKER_CLASSIFICATION: "a unified export with a classification flag". D-09: "one generic CSV export per classification segment" | Both: one export action covers both classes, and gives one file per class, each row carrying the class |
| C5-06 | D-09 first said to match the prototype's columns: Worker ID, Worker Name, Total Hours, Labour Cost (£), Labour Revenue (£), Margin (%), Timesheet Count, Jobs, Period, Export Number, Generated At, and a TOTAL row. No billing rate exists, and no export number | **Amended (D-51).** Every difference (§4.9). Left out: Labour Revenue, Margin, the TOTAL row. Renamed: Labour Cost (£) → Labour Cost (GBP); Export Number → Export ID. Period → Period Start and Period End. Added: Classification, Billable Hours, Earliest Work Date. Order: Export ID, the period and Classification come first; the others keep D-09's order |
| C5-07 | TIMESHEET: the `PayrollRecord` | No conflict (D-51): an approved entry is the contribution, what is not yet exported is a query, and the `PayrollRecord` is made once, at export (§4.9) |
| C5-08 | TIMESHEET: the pay cycle is weekly or monthly, "configurable per company". No setting or time zone exists | The export takes the two dates (D-51) |
| C5-09 | Roadmap and architecture list `FinancialMutation`, "CEO-created direct adjustment" | Not used (D-48): a direct cost goes through the Review Centre and makes an `ExpenseEntry` |
| C5-10 | SERVICE: `requestVoid` returns a `VoidRecord` that is pending. CORRECTION: the void record is created on approval; invariant 1: a record needs an approval | Requests and records are separate tables |
| C5-11 | DATA: `void_records` and `adjustment_records` | One table, `correction_records`, with a kind: same columns, same rules |
| C5-12 | DATA mini-ledger: "excludes voided and adjusted records". CORRECTION: an adjusted record is reported at its corrected value | CORRECTION |
| C5-13 | AUTH matrix: a CEO does not "request" a correction. CORRECTION: PM or CEO | CORRECTION |
| C5-14 | CORRECTION: a PM may request. JOB as first written: after closure, "requested by the CEO" | **Decided (D-36):** a job's PM may request on a `closed` or `cancelled` job too; only the CEO approves. Both documents now say so |
| C5-15 | STOCK: a mutation's quantity is negative. Its total cost is from the absolute value | The quantity **used** is stored positive; the usage event of 4a takes it positive |
| C5-16 | WORKER_CLASSIFICATION 1.0: PMs never see classification. **Amended to 1.1 (owner, D-25):** a PM sees it, read only | No conflict now. PM views of a labour entry show the classification frozen on it; only the CEO sets it (Phase 3), workers never see it |
| C5-17 | Invariant 6: no financial record without a `job_id`. A payroll record spans jobs; DOMAIN_MODEL_SUMMARY gives it a worker and a company | A payroll record has no job. Every entry in it has one. So `payroll_exported` and `payroll_export_downloaded` are `jobRequired: false` (D-51) |
| C5-18 | CORRECTION: a `PayrollRecord` is flagged `correction_pending` | Worked out when read (§4.9): nothing on an export is updated |
| C5-19 | No event for a rejected correction, though CORRECTION notifies the PM; no audit type for a payroll export, though every financially relevant act is audited | Own types (OQ5-13). The canonical context's `export_*` types are not used: they are for informational copies of reports, while a payroll export makes records and takes entries for good |
| C5-20 | JOB: revenue is the sum of approved invoice lines, billable expense included. EXPENSE: a pending line has not reached the client | Counted as recharged expenses and marked not yet invoiced. No margin until D-07 adds invoiced lines (§4.6, D-51) |
| C5-21 | CORRECTION RBAC: a CEO approves corrections, "Yes (all)" | **Decided (D-36): nobody corrects their own items**, so not a record from the CEO's own submission, a direct cost the CEO added, or one the CEO sent for a leaver except to decide another's request as the only active CEO. **The client charge is excepted for a CEO** (D-49, §4.3) |
| C5-22 | Phase 4a gate 2 and `INV4a-02`: a level changes only by approved usage, replenishment, transfer or write-off | **Widened** by a fifth way, the approved correction (§4.8; 4a §4.16 from part 5.4) |
| C5-23 | CORRECTION: for a record in another currency, "conversion rate at time of correction is recorded" | Nothing is converted in v1 and no rate has a source, so none is stored; a correction stays in the record's currency |
| C5-24 | CORRECTION: a PM may request an adjustment. D-26: only the CEO sets pay rates, and a PM's financial records show no rate | **A narrowing:** a PM's request cannot state `rate` (§4.4). A wrong past rate is corrected at the CEO's request |
| C5-25 | CORRECTION: `delta` is "corrected_value minus original_value"; it does not say what happens on a second adjustment | Corrected minus **the amount in force**, so that the deltas of a record add up to its true change: 100, then 120, then 110 gives +20 and −10. The first adjustment is as the document says. Its request status `pending_approval` is `pending` here |

---

## 3. DATA MODEL

### 3.1 Conventions

1. One schema, `financial`, in `server/modules/financial_normalization/`. Phase 3 §3.1 items 2 to 6 apply: `company_id` on every table, composite keys that include it, staff by `(company_id, user_id)`, no staff name stored, the Phase 1 text rule, no hard delete.
   **Text columns** take their source's rule. A line feed is allowed (the text rule **in lines**, Phase 4 §3.6) in `billable_adjustment_reason`, both `description` columns, `receipt_override_reason`, `direct_reason`, `new_description`, `corrected_description`, and, as reasons are in Phase 4, `reason` and `decision_note`. `unit` is one line.
2. Keys and triggers that reach other schemas are custom SQL.
3. Every table has `company_id`, not repeated below. `created_at` and `requested_at` default to `clock_timestamp()`; `created_xact` to `pg_current_xact_id()`. No runtime role can set them.
4. **Money and quantities are `numeric`.** A total is `numeric(30,2)`: it holds the largest quantity × unit cost and any duration × rate, so no approval fails on size. A record is rounded once, to two places, half away from zero (`round`), when it is made; totals add rounded figures and are never rounded again.

| Record | Total |
|---|---|
| Timesheet entry | Phase 4's `gross_value`: `round(rate × worked_seconds / 3600, 2)` (D-47). Billable time is not in it. Copied |
| Expense entry, invoice line | The expense's amount. Copied |
| Inventory mutation | `round(quantity × unit_cost, 2)` |
| Equipment usage | `per_hour`: `round(duration_minutes × cost_rate / 60, 2)`; `per_use`: `cost_rate` |

A total of 0.00 is valid: a unit cost or rate may be 0. No check says `> 0` on a total.

**A void is not a formula.** It sets the amount, the quantity and the worked time to 0 **before** any rule above is applied. A `per_use` total ignores minutes, so the formula alone would leave a voided record at its rate.

### 3.2 T5-1 `financial.records`: the header of every record

| Column | Type | Null | Rules |
|---|---|---|---|
| `record_id` | `uuid` | no | Server-made. PK with `company_id` |
| `record_type` | `text` | no | `timesheet_entry` \| `expense_entry` \| `inventory_mutation` \| `equipment_usage_record` \| `invoice_line_item` |
| `job_id` | `uuid` | no | FK to `operational.jobs` (invariant 6) |
| `submission_id` | `uuid` | no | FK to `review.submissions` (invariant 1) |
| `line_no` | `integer` | no | `records_line_no_check`: **0** for a timesheet entry, expense entry and invoice line; **1 or more** for an inventory mutation and equipment usage, the report line. Without it a second header under `line_no` 1 would pay one shift twice |
| `worker_id` | `uuid` | yes | Whose work it is: `coalesce(work_of, submitter_id)` of the submission (D-36). `null` for a direct cost, which is nobody's (D-48), and only then: `records_worker_check`, `(worker_id IS NULL) = is_direct`. FK to `identity.users` |
| `submitted_by` | `uuid` | no | The submission's `submitter_id`: differs from `worker_id` on a re-entry, and on a direct cost is who added it. **Set by `records_approved_only`, never inserted.** FK to `identity.users` |
| `is_direct` | `boolean` | no | The submission's (D-48). Set the same way. `records_direct_check`: `true` only for `expense_entry` and `invoice_line_item` |
| `amount` | `numeric(30,2)` | no | ≥ 0. As first approved; never changes |
| `currency` | `text` | no | Three capitals |
| `status` | `text` | no | `normalized` \| `voided` \| `adjusted`; default `normalized`. **The only column that changes** (invariant 2) |
| `approved_by`, `approved_at` | | no | The submission's decision |

Unique: `(company_id, submission_id, record_type, line_no)`. So a submission has one entry, one record per report line, and at most one invoice line. Also `(company_id, record_id, record_type)`, for the keys below.

One header gives one place for the approval rule, one key for corrections, one row to lock and one sum for a job.

### 3.3 T5-2 to T5-6: what each kind holds

All immutable. PK `(company_id, record_id)`; a generated constant `record_type` and the FK `(company_id, record_id, record_type)` to the header, so a child cannot belong to another kind.

| Table | Columns | Rules |
|---|---|---|
| `timesheet_entries` | `shift_id`, `started_at`, `ended_at`, `work_date date`, `break_minutes`, `worked_seconds`, `billable_seconds`, `rate numeric(10,2)`, `rate_source`, `classification`, `pm_closed`, `billable_adjustment_reason` | `classification` is `employee` \| `contractor` (invariant 23). `work_date` §4.9 |
| `expense_entries` | `category`, `date_incurred`, `description`, `billable_to_client`, `receipt_file_id`, `receipt_override_reason`, `direct_reason` | The last three nullable. `direct_reason` is present exactly for a direct cost (by the source trigger); `expense_entries_direct_reason_check`: the text rule in lines, 1 to 1,000 |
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
| `new_category` | `text` | yes | Adjustment of an expense entry only; `correction_requests_new_category_check` (the eight) |
| `new_date_incurred` | `date` | yes | The same; the upper limit is code |
| `new_description` | `text` | yes | The same; `correction_requests_new_description_check`: the text rule in lines, 1 to 500 |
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
| `record_id` | `uuid` | no | FK to `records`: the **original**, always |
| `sequence` | `integer` | no | 1, 2, 3 … per record. Unique with `record_id`. The predecessor is `sequence − 1` |
| `kind` | `text` | no | `void` \| `adjustment` |
| `job_id`, `currency` | | no | The record's |
| `previous_amount`, `corrected_amount` | `numeric(30,2)` | no | ≥ 0; 0 for a void |
| `delta` | `numeric(30,2)` | no | Generated: corrected − previous. May be negative |
| `corrected_quantity` | `numeric(19,3)` | yes | The state after this correction; 0 for a void; null for expense and line |
| `corrected_unit_value` | `numeric(12,4)` | yes | The same; unchanged by a void |
| `corrected_worked_seconds` | `integer` | yes | Timesheet only; 0 for a void |
| `corrected_category`, `corrected_date_incurred`, `corrected_description` | `text`, `date`, `text` | yes | Expense entry rows only, then all set: the state after this correction |
| `approved_by`, `approved_at` | | no | The request's decision |
| `created_xact` | `xid8` | no | |

**The current state of a record** is its row with the highest `sequence`, else the record itself. Also unique `(company_id, request_id)`: one correction record per request, for the request's record.

Checks, each on one row (§4.7's limits): `_amount_check` (both amounts ≥ 0); `_values_check` (quantity, unit value and worked seconds ≥ 0; **billable ≤ worked**: `corrected_quantity ≤ corrected_worked_seconds` where the latter is set; an adjustment has quantity > 0, or, with no quantity, `corrected_amount` > 0; a timesheet adjustment has unit value > 0).

### 3.6 T5-9 to T5-11: payroll. All insert only

| Table | Columns | Unique |
|---|---|---|
| `payroll_exports` | `export_id` (caller's), `period_start date`, `period_end date`, `created_by`, `created_at`, `created_xact` | PK. `period_end ≥ period_start` |
| `payroll_records` | `payroll_record_id`, `export_id`, `worker_id`, `classification`, `worked_seconds bigint`, `billable_seconds bigint`, `gross_value numeric(30,2)`, `entry_count` | PK; `(export_id, worker_id, classification)`; `payroll_records_entry_count_check`: `entry_count ≥ 1` |
| `payroll_record_entries` | `record_id` (the timesheet entry), `payroll_record_id`, `worked_seconds`, `billable_seconds`, `gross_value`, `correction_sequence` | **PK `(company_id, record_id)`: an entry is exported once, ever** |

The values are those at export. GBP only `[OQ3-27]`.

### 3.7 Changes outside this schema

The migration of part 5.2 adds `stock_movements (company_id, source_mutation_id)` → `inventory_mutations` and `asset_usage (company_id, equipment_record_id)` → `equipment_usage_records`, both as keys on the child tables' primary keys. Part 5.4 adds the correction movement to `inventory` (4a §4.16), with its key to `correction_records`. A key is checked with the referenced owner's rights, so `ledger_worker` needs nothing in `financial` (the gate proves it).

### 3.8 Grants

`ledger_app` has `USAGE` on `financial` and `SELECT` on every table. **`ledger_worker` and `ledger_runtime` get nothing:** this phase has no subscriber. Inserts name exactly the granted columns.

| Table | `INSERT` (with `company_id`) | `UPDATE` |
|---|---|---|
| `records` | every column of §3.2 but `status`, `submitted_by` and `is_direct` | `status` |
| the five kinds | every column of §3.3 but the generated `record_type` and `inclusion_status` | none |
| `correction_requests` | `request_id, record_id, kind, reason, new_quantity, new_worked_seconds, new_unit_value, new_amount, new_category, new_date_incurred, new_description, base_sequence, requested_by` | `status, decided_by, decided_at, decision_note` |
| `correction_records` | every column of §3.5 but `delta`, `created_xact` | none |
| the three payroll tables | every column of §3.6 but the two defaults | none |

### 3.9 Constraint names and triggers

Names as Phase 4a §3.10 (`<table>_pkey`, `_company_id_fkey`, `_<column>_fkey`, `_<rule>_check`). Triggers refuse with `42501`; functions have a fixed `search_path`, are invoker's, call no `set_config`, and have `EXECUTE` revoked from `PUBLIC`.

| Trigger | Rule |
|---|---|
| `<table>_no_delete`, `_no_truncate` (all), `<table>_no_update` (all but `records` and `correction_requests`) | The owner included |
| `records_approved_only` (before insert) | The submission is `approved`, its `decided_xact` is **this transaction**, its `decided_by`, `decided_at`, `job_id` equal the row's, `worker_id` `IS NOT DISTINCT FROM` `null` for a direct cost (`is_direct`) and `coalesce(work_of, submitter_id)` otherwise, and its type fits the record type. It sets `submitted_by` to its `submitter_id` and `is_direct` to its `is_direct` |
| `<kind>_matches_source` (before insert, five) | The child's values, and the header's amount and currency, equal the frozen `review` rows and the formula of §3.1: hours, rate and gross from `timesheet_pricing`; the expense, its `direct_reason` included; the report line by `line_no`. An invoice line: its source is the billable expense entry of the same submission, and its amount, currency and description are that expense's. **A child whose header is not there yet is refused:** a key is asked only at the end of the statement, so one statement could otherwise write the child first and its header after |
| `records_child_present` (deferred) | A commit of a record with no row of its kind |
| `records_status_only` (before update) | Anything but `status`; a status that is not the kind of the record's **highest-sequence** correction record, made **in this transaction** (`voided`, `adjusted`) |
| `payroll_record_entries_rules` (before insert) | Its payroll record is there, and its export was made in this transaction; `record_id` is a timesheet entry of that row's worker and class, is not `voided`, and has `work_date ≤ period_end`; `worked_seconds`, `billable_seconds`, `gross_value` and `correction_sequence` are the entry's **current** ones (its highest-sequence correction, else the entry and 0) |
| `payroll_records_totals` (deferred, after insert on `payroll_records`; and on `payroll_record_entries` after each INSERT **statement**, not deferrable, for the records it wrote into: a deferred check asked early would otherwise miss a later entry, and one per row grows with the square of a worker's entries) | A commit of a payroll record whose `worked_seconds`, `billable_seconds`, `gross_value` or `entry_count` differ from its entries' sums and count; at the statement, more entries than `entry_count`, or that many with other totals. Fewer is left to the commit |
| `correction_requests_rules` (before insert or update) | A record that is not there; a change of content; any `new_` value on a void, or one that the record's type does not state (§4.7); a `new_quantity` of a timesheet or equipment record that is not a whole number; a `new_category`, `new_date_incurred` or `new_description` on anything but an adjustment of an expense entry; any change but `pending → approved \| rejected`; on a record that is **not an invoice line**, a `requested_by` or `decided_by` that is the record's `worker_id` (D-36), and a `requested_by` that is its `submitted_by`. A null `worker_id` refuses nobody. It refuses nobody on an invoice line: who may there turns on a role, which the database does not read; nor does it read who else is a CEO, on which a `submitted_by`'s decision turns. Both are code (§4.3) |
| `correction_records_match_request` (before insert) | Its request was approved in this transaction, by `approved_by` at `approved_at`; `record_id` and `kind` are the request's, job and currency are the record's; `sequence` is the next, and is `base_sequence + 1`; `previous_amount` is the current amount. **A void** of a record that is not already `voided`: amount, quantity and worked time are 0 and the unit value unchanged, with no formula. **An adjustment of a voided record** has a request that states its quantity (a timesheet's worked **and** billable time) or its amount. **An adjustment:** the corrected values are the request's, or the current ones where it states none (a timesheet's `corrected_quantity` is the new worked time where the request raises it, states no billable time, and the current billable and worked time are equal), and `corrected_amount` is §3.1's formula of them (timesheet: worked seconds and rate; `per_use`: the rate, whatever the minutes). The corrected category, date and description of an expense entry's row are the request's, or the current ones where it states none (a void states none). A `corrected_category`, `corrected_date_incurred` or `corrected_description` on a row that is not an expense entry's is refused |
| `correction_requests_applied` (deferred) | A commit of an approved request with no correction record; a commit that leaves the corrected record with a `status` other than its **highest-sequence** correction says (`voided` or `adjusted`) |

**Why five source triggers repeat the code.** Grants, keys and the header trigger accept any value inside a genuine approval. Each catches a real mistake that nothing else in the database would: the worker's current rate for the frozen one, or an entry priced on billable time instead of worked time; a EUR cost stored as GBP; one line's quantity or item under another `line_no`; a per-hour amount on a per-use rate; a client charge for an expense that is **not billable**.

**The receipt.** `review.expense_submissions` has no receipt column: it is the item's `review.files` row with `purpose = 'receipt'`, and the port passes its id only once `uploaded_at` is set. The expense trigger compares `receipt_file_id` with that row, and null with its absence.

**Generated columns.** In a before trigger they are not yet set, so no trigger reads one (`record_type` of a kind table, `delta`) from `NEW`: each knows its kind from its table, and compares the two amounts.

**What an export costs.** Its locks are held about half a second for 2,000 entries, one second for 4,000 and five for 20,000, most of it the entries' own trigger and keys. A monthly export is a few thousand at most. A much larger first one can be made in parts, by an earlier end date.

**One source of truth.** A record's state is its chain of correction records; `status` is a copy of the latest one's kind, and the database keeps it so (`records_status_only` and the deferred check). So "not `voided`" may be read from `status`, by the export and its trigger alike.

**Copied in SQL.** `approved_at`, `decided_at` and shift times are copied from their row by `INSERT … SELECT`, never passed through JavaScript, whose dates drop microseconds and would fail every match.

**What the database guarantees** is what §3.8's grants, the keys and the triggers above enforce, no correction of a record other than an invoice line requested, decided or approved under the record's own worker's id, and none requested under its `submitted_by`, included.

**What it does not.** It cannot tell a person from a compromised API that writes a whole approval or a whole request, naming someone else. It does not check the role of an approver, the unit cost, cost rate and location (from `inventory`), the classification (from `operational`), or that overlapping hours or matching costs were confirmed (§4.7). **No audit entry or event is required by the database.** Of §4.7's limits it does not check the ceiling on worked time (it needs the entry's first value) or that a request changes something. It does not check that an export took every entry it should, or that a billable expense entry has its invoice line. Those are code (§4.11). The other direction, no approval without its records, is Phase 4's check of the port's answer.

### 3.10 Indexes and sort keys

| List or look-up | Sort, and direction | Index (all start `company_id`) |
|---|---|---|
| Records: all; of a job; of a worker; of a payroll row | `approved_at, record_id`, newest first | `(approved_at, record_id)`; with `job_id` or `worker_id` first; `payroll_record_entries (payroll_record_id)`. `type` and `status` are filtered |
| Records whose charge differs (§4.7) | as above | `(approved_at, record_id)` where `status <> 'normalized'` and the type is `expense_entry` or `invoice_line_item` |
| Job totals | — | the job index; corrections by `(record_id, sequence)` |
| Corrections of a record | `sequence`, ascending | the unique key |
| Requests: by status; of a record | `requested_at, request_id`: with `status=pending` oldest first, a queue; by another status newest first; of a record oldest first. The cursor holds the direction | `(status, requested_at, request_id)`; `(record_id, requested_at, request_id)` |
| Entries not yet exported | `work_date, record_id`, oldest first | `timesheet_entries (work_date, record_id)`; the entries' primary key |
| Corrections after export | `worker_id, work_date, record_id`, ascending | none of its own: driven from `correction_records`, joined by primary key, then sorted |
| Exports | `created_at, export_id`, newest first | `(created_at, export_id)` |
| Rows of an export | `worker_id, classification`, ascending | the unique key of `payroll_records` |
| Usage not applied | `approved_at, record_id`, newest first | the records index |
| Other approved direct costs of the same date, amount and currency (§4.7) | — | the index of `records` with `worker_id` first, asked as `worker_id IS NULL`, which it serves |
| Stock corrections not applied | `approved_at, correction_id`, newest first | `correction_records (approved_at, correction_id)` |

The list of entries not yet exported checks every timesheet entry up to the date against the entries' key, so its cost grows with all entries ever made: accepted for v1.

A cost and its charge start equal, so they can differ only where one of the two has been corrected. The `chargeDiffers` filter therefore starts from the partial index, joins both records of each submission found by the header's unique key, and answers both records of each pair that differs: one statement, whose cost grows with the corrected costs and charges, not with all records.

### 3.11 Personal data and erasure

| Data | Where | Erasure |
|---|---|---|
| Worker, approver, requester | ids only | When an archive ends, or on erase, Identity replaces the name with "Former user" and removes the address (Phase 2 §4.14); ids and records stay |
| Pay rate, pay, classification, expenses | `financial` | Kept: financial records |
| Free text: `timesheet_entries.billable_adjustment_reason`, `expense_entries.description`, `receipt_override_reason` and `direct_reason`, `invoice_line_items.description`, `correction_requests.reason`, `decision_note` and `new_description`, `correction_records.corrected_description` | `financial` | Can name a person. Erasable on request, below |
| Reasons and notes in the **audit log** | audit | Kept and not edited (OQ4-15 `[OQ4-15]`) |
| Worker names in a CSV | not stored; read at download | A downloaded file is outside the Ledger |

**Frozen history against erasure**, as Phase 4 §3.13. The later erasure command (Phase 9, D-19) needs one narrow exception, in its own migration, for exactly the columns in the free-text row above: the `_no_update` and `correction_requests_rules` triggers freeze them for every role. What it writes must satisfy each column's checks (a reason keeps at least 10 characters). Ids, amounts, dates, statuses and lineage are never erased, and audit copies stay. **An invoice line already sent to a client is kept as it is:** the exception reaches `pending_inclusion` lines only. In v1 every line is one, so none is sent yet; D-07 makes the difference.

**Any future audit read route** must hide pay, rates and payroll export ids from PMs: the audit entries of §8 hold them. **Reading pay on a screen writes no audit entry** (own): only acts and downloads do.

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
| Read records, job totals, corrections | All | Jobs they manage **now** (D-25), though they see every job; outside is `404` | `403` before any read |
| Request a correction | Yes | Jobs they manage, whatever the job's state (D-36); never a pay rate (C5-24) | no |
| Approve or reject a correction | **Yes, only** (invariant 4) | no | no |
| Entries not yet exported, export, download, past exports, corrections after export | Yes | no: `403` | no |
| Usage-not-applied check | Yes | no | no |

**Nobody corrects their own items** (D-36). It covers every record from the actor's submission, materials and equipment included (C5-21), with one exception:

**The CEO may always correct a client charge** (D-49). For an `invoice_line_item` the rule does not apply to a CEO: they request, approve and reject, whoever's cost it came from and whoever entered it, with no only-CEO condition and no `onlyCeo` mark. The charge is what was agreed with the client; it pays nobody at the company. For a PM the rule applies to a line too: they ask only about a line whose cost is not their work and was not entered by them. The expense entry keeps the whole rule. `access-policy.ts` holds the exception.

For every other record, and for a PM on a line:

- The record's `worker_id`, where there is one, never requests, approves or rejects a correction of it: `403 OWN_RECORD`, the CEO included.
- Its `submitted_by`, where that is not `worker_id` (who entered a leaver's cost or report again, or added a direct cost, D-48), **never requests** one. That a CEO decided the direct cost they added (Phase 4) gives no right here.
- `submitted_by` may approve or reject a request that **someone else made** (in practice the job's PM), and only as **the only active CEO who could**: no CEO other than the actor, and `worker_id` where there is one, is active (someone who came back as a CEO may not decide on their own work), asked in the command's unit, after its locks, with Phase 4's check for D-36.1 as §1.5 exports it: whether the job has an active PM does not count here, since a PM cannot decide a correction. Otherwise `403 OWN_RECORD`. The entry says `onlyCeo: true`.

So whoever entered or added a cost can never correct it alone. Typing in or closing a worker's shift does not make anyone its sender. **A company with one CEO cannot correct that CEO's own records** until it has a second (a record the only CEO entered again for a leaver, or added as a direct cost, can be corrected only when its job has a PM to ask; its client charge the CEO corrects alone); a PM's request on one stays `pending` until then, and blocks only further corrections of that record. The export is not such an act: it changes nothing and includes everyone. **A stated limit:** the rule compares accounts, not people. One person with two CEO accounts can get round it, and so can someone who returns after their archive ended (a new account, Phase 2 §4.14); no flag is raised.

**`404`, not `403`** (D-25). Phase 3 answers `403` to a write on a row the PM can see and may not change. A PM cannot see another PM's financial records, though they see the job, so reading them, or asking to correct one, is `404`. `403` is for acts only the CEO may do.

A CEO may approve their own request (CORRECTION). A PM's request and the CEO's approval are two people by construction.

**To change a rule for one company later**, `access-policy.ts` is the place, with these exceptions, each of which refuses more, never less, when it is forgotten: a payroll export by anyone but a CEO also needs Identity's `ceoReentry` port (Phase 2), which confirms a CEO's password and code; nobody corrects their own item is also in `correction_requests_rules` (§3.9), so loosening it needs a migration; the only-CEO count and the reader of unfinished corrections are in Review Centre (`public-reads.ts`, `unfinished-corrections.ts`).

### 4.4 Who sees what

| Actor | Sees |
|---|---|
| CEO | All |
| PM | On own jobs: records; unit cost and cost rate (D-43); corrections; totals, whole (§4.6, D-50). For labour: **hours, never the rate or the value of one record** (below). They also see the **classification** frozen on each labour entry, read only (D-25); never payroll |
| Worker, client | Nothing. No route admits them, no response type exists for them, and no grant in `financial` reaches the worker process |

Workers do not see corrections (CORRECTION). Their submission still reads `approved` after a void.

**A PM and labour** (D-26). Billable time without a rate or value is hours, not money, so `billableSeconds` and a timesheet's quantities stay in the PM's types for every entry. For a timesheet entry the PM's types leave out: `originalAmount`, `currentAmount`, `current.rate`, `detail.rate`, `detail.rateSource` and `detail.billableAdjustmentReason` of a record; `previousAmount`, `correctedAmount`, `delta` and `correctedUnitValue` of a correction; `values.rate` of a request, one the CEO made included; `resultingAmount` of a request detail, whose nested record is the PM's. That holds for every answer a PM gets, the one to their own request included. Expense, material and equipment figures stay. This holds for hours the PM typed or closed too, although their timesheet shows the price (D-32): D-26's labour records show hours only.

**A hidden value is marked.** A PM's `RequestView` adds `valuesHidden: boolean`, true when a value was left out of `values`, so that a CEO's rate-only request does not read as reason-only. It never says an amount.

**A PM cannot send `rate`.** In a PM's request it is an unknown field, `400`, whatever its value and whoever the record is about: "changes nothing is `400`" would otherwise let them try rates until one matched.

**Unit costs** (D-43, own). `seeUnitCosts` of the access policy is asked for every stock and equipment record. A role without it, none today, gets those records as a PM gets labour: quantities and minutes, no unit value and no amount, since an amount beside a quantity says the unit cost.

**The totals are not masked** (D-50): a PM can sometimes work out a rate from the change in a job's labour total, which the owner accepts. A reason or decision note that a CEO types may name a rate.

### 4.5 What each approval makes

The provider implements `review_centre.approvalEffects`. Each handler runs in the approval's unit, adopts it, and:

1. calls `readApprovalForEffects`; refuses unless it answers;
2. reads the records of the submission: if any exist, returns them and writes nothing (idempotent by submission);
3. for an expense with `arrivedLate: false`, reads the job: `closed` or `cancelled` is a fault (`500`), nothing written (a second barrier, own);
4. inserts the records; writes audit entries and events; returns Phase 4's answer: `{ recordType, recordId }[]`, and for a report `{ records, applied }`.

| Approval | Makes | Frozen here |
|---|---|---|
| Timesheet | one `timesheet_entry` | From the port: hours, billable time, rate, source, gross, reason, `pmClosed`. **Classification** from `getWorkerClassification` now (invariant 23). `work_date` (§4.9) |
| Expense | one `expense_entry`; if billable, one `invoice_line_item`, same amount, currency and description, `pending_inclusion` | The expense; of a direct cost, its reason |
| Report | one `inventory_mutation` per stock line; one `equipment_usage_record` per equipment line; none for a report without lines | From **one** `priceUsage` call for all lines: location, unit cost, cost model and rate (invariant 7). Quantity, unit and duration from the line |

**Whose record** (D-36). `worker_id` is the port's `workerId`: the person whose work it is, not the manager who entered a leaver's cost or report again. Events and usage carry the same id.

**A direct cost** (D-48) arrives through `expenseApproved` with `isDirect: true` and `workerId: null`: approved by the CEO as any cost, or, the CEO's own, in the transaction that enters it (Phase 4). The handler does not tell the two apart. It copies `directReason` to the expense entry. It does not insert `submitted_by` or `is_direct`, although the port names both: `records_approved_only` sets them from the submission, for every kind of record, so there is one source. Its records have no worker, and it makes no payroll contribution, hours or usage. On a finished job it is a late cost.

**A report never makes labour, expense or invoice records** (REPORT). QA observations and photos make none.

**What may stop an approval here.** Only `LOCATION_NOT_AVAILABLE` from `priceUsage`, which the handler turns into `ApprovalRefused` with every `lineNos` (Phase 4a §4.6): the reviewer chose the location and can choose another. Nothing else is a business refusal here: a place a PM may not name (D-45) is refused by the Review Centre before the port is called (Phase 4a §4.6). No error raised here holds an amount, a rate or a name, in its message or its details (Phase 4 §4.7). No constraint here is stricter than the source it copies (own), and totals cannot overflow (§3.1). A missing classification is a fault (`500`): every shift's worker has a profile. A lock timeout stays `503`.

**Job state.** Approval is refused on a `closed` or `cancelled` job, and closure and cancellation wait for pending items, with **two exceptions**, after which the job's status does not change:

- **Late hours (D-27)** wait in Operational, and the CEO's acceptance is their approval. Phase 4 then calls `timesheetApproved` as for any other, so a `timesheet_entry` is made on a finished job. Classification is read at acceptance. Declined hours make nothing.
- **Late costs (D-35)** are expense submissions marked `arrived_late`, corrected and re-entered ones included. The CEO or the job's PM approves them as any expense, within the PM's limits (a direct cost the CEO alone, D-48), and `expenseApproved` carries `arrivedLate: true`: the entry and, if billable, its invoice line are made on the finished job.

A late report is refused, so no usage record is made this way. No trigger or constraint of §3.9 reads a job's status. A cancelled job keeps its records (JOB_DOMAIN); voiding one is the CEO's act, and nothing forces it.

**Archive and return (D-23).** Archiving only stops the person signing in. This module consumes no user event, and no handler reads the submitter's account status or role. An archive, a reactivation and a change of role write nothing in `financial`.

- **Approved while they are archived:** the records are made as for anyone.
- **Pay rate:** only from the port, never resolved again. It is the rate in force when the shift ended (D-31), so one entered later does not apply, even on the same day (except a worker's first rate, Phase 3 §3.5). A correction of a rejected timesheet, made after a return, copies that price (Phase 4 §4.5) [OQ4-08]. Rates and their history are Phase 3's; this module writes none.
- **Classification** is the profile's at approval (C5-01, invariant 23), not at the day of work. A reactivation does not change it.
- **Not pay rates:** a report's unit cost, cost model and equipment rate are those at approval (invariant 7), corrected reports included.
- **The reactivation prompt** (Phase 2 §4.14) shows the CEO the current base rate and any special job rates, which Operational provides. It informs only and changes nothing, there or here. This module adds nothing to it, and past entries keep their own rate.

### 4.6 The job mini-ledger

One query, one statement, for one job: the **current amount** of every record (§3.5), grouped by kind and currency.

| Figure | From |
|---|---|
| Labour, expense, materials, equipment cost | the four cost kinds; expense cost includes direct costs (D-48) |
| Total cost | their sum |
| Recharged expenses | the current amounts of the invoice lines, what is marked to charge the client, and nothing else (JOB_DOMAIN's revenue). No labour, material or equipment revenue is invented |
| Of which not yet invoiced | lines `pending_inclusion`: today all of them (C5-20) |
| Gross margin, margin % | `null`, with `marginUnavailableReason: 'no_invoiced_line'` |

**One total for everybody** (D-50). The CEO and the job's PM get the same figures, late hours and the PM's own hours from a time as a worker included. The rate and value of one labour record or correction stay hidden from a PM (§4.4).

**No margin is computed here:** JOB_DOMAIN's margin needs invoiced revenue, and only D-07 adds an `inclusion_status` other than `pending_inclusion`, and the formula with it.

At approval a billable expense is a cost and, by the same amount, a recharge; after a correction each counts at its own current amount (D-49). A voided record adds 0; an adjusted one adds its corrected value. Both stay listed. Submissions not yet approved are not counted. Totals are computed when read; nothing is stored on the job, and no figure is frozen at closure, so **a finished job's costs rise** when the CEO accepts late hours (D-27), and when a late cost is approved (D-35), with its recharge if billable. Held hours and pending costs are not counted. The margin stays `null`.

**Currencies** (D-37, D-51). The figures above are **GBP only**. Each other currency is listed apart with its expense cost and recharges, never converted and never added. A later margin is GBP only and leaves them out. Only expenses and their lines can be in another currency.

### 4.7 Corrections

**Request** (CEO, or PM): record, kind, reason, `baseSequence` (the correction count of the record **as shown**), and for an adjustment the values that should have been. A `baseSequence` that is no longer the count is `409 RECORD_CHANGED`: nobody asks to change a value they did not see. The server computes amounts; nobody types a total for a record that has a formula.

| Record | An adjustment states | Limits |
|---|---|---|
| Timesheet entry | worked seconds, billable seconds and/or rate | 1 ≤ billable ≤ worked (below); worked at most the **greatest of 57,600 s (16 hours), the shift's own start to end, and the entry's worked seconds as first approved**: own, for the CEO too: near D-33's ceiling for a worker's correction, which takes the clocked time, less the break, where this takes start to end. So a change of rate alone is never refused for the hours. More than that is a void and a hand entry; rate > 0. Worked may exceed the recorded shift (D-51) |
| Inventory mutation | quantity and/or unit cost | quantity > 0; cost ≥ 0 |
| Equipment usage | minutes and/or cost rate | minutes ≥ 1; rate ≥ 0 |
| Expense entry | amount, `category`, `dateIncurred` and/or `description` | amount ≥ 0.01; category one of the eight (EXPENSE_DOMAIN); date not after today at UTC+14; description 1 to 500: each as Phase 4 takes it |
| Invoice line | amount | ≥ 0.01, above or below the expense's, whatever the expense's state (D-49) |

**Billable stays within worked** (D-47). The resulting billable time is never above the resulting worked time: else `422 BILLABLE_OUT_OF_RANGE` (Phase 4's code and sentence) at the request, nothing written. So a request that lowers worked time below the current billable time states the new billable time too; nothing is lowered silently. The record cannot move while the request waits (`base_sequence`), and `correction_records`' `_values_check` is the database's barrier. Only worked time and rate make the amount: a change of billable time alone is a correction of 0.00.

**A raise of worked time takes billable time with it** where the two are equal now, however they became equal, and the request states no billable time: the resulting billable time is the new worked time. While the two differ, billable time stays unless stated. The request detail shows both resulting times before approval, worked out by the function the approval uses (§6.2). A correction asks no billable adjustment reason, and a billable time nobody lowered needs none.

Otherwise values not stated stay. **Equipment on a `per_use` rate:** the amount is the rate, once, whatever the minutes; the minutes say only how long the asset was used (asset history, hours). Changing them alone is a correction of 0.00. A void gives 0.00 and 0 minutes; to reinstate it, the adjustment states minutes of 1 or more, and the amount is the rate again (a new one if stated). **After a void,** an adjustment must state the quantity (for a timesheet, both worked and billable seconds) or the amount; only unit values stay. The limits are those of the source column, or own where it has none. **A request must change something**, else `400`: a stated value that differs from the current one. One exception (own): a timesheet adjustment may state **no value**, and then records its reason alone; not on a voided entry. A quantity, time or typed amount of zero is reached by a **void**, never by an adjustment; a unit cost or equipment rate may be adjusted to 0, and the amount is then 0.00. No amount is ever below 0; a delta may be. Wrong currency, job, billable mark or receipt: void, and send the expense, or add the direct cost, again.

**Reversing a void of hours** (own; the PM's rule). An adjustment of a voided timesheet entry makes those hours payable again, and they may have been entered and approved again meanwhile. So it is asked as Phase 4 §4.7 asks at approval:

- **What is shown:** the worker's other **payable** timesheet entries whose shift times intersect this one's: `findApprovedOverlaps`, without those whose entry is `voided`. Payable is every entry not voided, **exported or not**.
- **Rule:** approval must name each, by submission id, in `confirmedOverlaps`. Missing one: `409 OVERLAP_NOT_CONFIRMED`, with `details.records: [{submissionId, jobId, startedAt, endedAt}]`, nothing written. A name that is not one of them, or any name on another kind of approval: `400`.
- **Under a lock:** every approval of a timesheet-entry adjustment that may still decide (not a repeat) takes `lockWorkerTime` (§4.13), then reads the list in a new statement. So it and a timesheet approval of the same worker, or two reinstatements, run one after the other.
- **A CEO may confirm hours they typed themselves** (D-23), since a company may have one CEO. Phase 4 lets a PM do the same at approval (D-32); here only the CEO approves. "Typed" means entered by hand or closed by them (D-26: no rate fact), asked through `findEnteredByActor` for the reinstated submission **and** those named. Where approval names any overlap and the CEO typed one of them, the answer and the audit entry say `confirmedOwnEntry: true`; else `false`. The request detail says it too, before they confirm.
- **Audit:** the confirmed ids and `confirmedOwnEntry` are in `correction_approved`.
- **The times compared are always current.** No correction changes a shift's start or end: a request has no field for them, and the entry's `started_at` and `ended_at` are the shift's, never updated. So Phase 4 §4.7, comparing the shift times of approved timesheets, stays right after any correction. A wrong start or end is put right by a void and a new hand entry, which Phase 4 checks.
- **Other adjustments are not asked:** they add no intersection. Of two overlapping approved timesheets, the second approver had to name the first. But where an adjustment **raises** worked time, the request detail lists the same overlaps, for the CEO to read: hours approved as one of a pair, cut to avoid paying twice, could be raised again. Nothing has to be named.
- **More time than the shift.** Where the resulting worked time is above the shift's start to end, the request detail says `hoursAboveShift: true`. That time is compared with no other shift (§4.9).
- **Limits:** a confirmed overlap is paid twice; hours typed in with times that do not intersect are not caught; and worked time may exceed the shift (D-51, OQ4-09), so time added that way is compared with no other shift. The approver sees the values and `hoursAboveShift`.

**Reversing a void of a cost** (own). A cost voided on the wrong job is usually sent again on the right one. Putting the first back would then count the cost twice. So an adjustment of a voided expense entry is asked in the same way:

- **What is shown:** the same worker's other expense entries, and for a direct cost the other direct costs, on any job, not `voided`, whose current amount, currency and date are those this adjustment would give.
- **Rule:** approval names each by record id in `confirmedCosts`. Missing one: `409 COST_NOT_CONFIRMED`, with `details.records: [{recordId, jobId}]`, nothing written. A name that is not one of them, or any name on another kind of approval: `400`. The confirmed ids are in `correction_approved`.
- **Limits:** a cost sent again with another amount or date is not found, nor one first sent by a worker and then added as a direct cost, or the other way round. **Only approved costs are looked at:** if the second is still waiting when the first is put back, nothing is asked, and approving the second later counts both (Phase 4 warns of a like cost on the same job only). Nor does a lock cover an expense approved, or another put back, at the same moment. **Materials and equipment are not asked:** one reported again on another shift and then reinstated counts twice, and takes the stock twice. The request detail shows what the record would become again.

**Decide** (CEO). A request's content never changes and its record cannot move while it waits. One thing shown with it can: whether the entry has been **exported** since. So approval names it (`exported`) and answers `409 RECORD_CHANGED` if it differs. Approval, one unit, in this order: lock; check the record's correction count equals `base_sequence` and `exported`, else `409 RECORD_CHANGED`; mark the request `approved` (the trigger sets `decided_xact`); insert the correction record; set the record's status; audit and events. The CEO is shown the current and resulting amounts. Rejection records the note and changes nothing. A CEO's own request is approved by a second command, by the same person.

**Correcting a correction** is a new request on the **original** record, stating what should be true now. The chain is the sequence; its net is the latest state. No depth limit; no "uncorrect".

**Two requests at once.** The pending key lets one wait per record; the other is `409 CORRECTION_PENDING`. A PM cannot withdraw a request (no source); the CEO rejects it.

**A billable cost and its client charge** (D-49). Approval of a billable cost makes the invoice line with the expense's amount, currency and description. From then on **each record is corrected alone**: a correction writes one correction record, for its own record, and changes nothing on the other. A line may be adjusted to any amount from 0.01, above or below the cost, also while the expense entry is voided, and may be voided alone; its description never changes. A voided or adjusted expense leaves the charge standing until the CEO changes it. A line is asked about like any record: by the CEO, or the job's PM, and approved by the CEO.

**The warning `chargeDiffers`.** It is worked out when read: no column, table, audit entry or event, and it refuses nothing. It is `true` when the current amounts of an expense entry and its invoice line differ (a voided record's is 0): one voided and the other not, `true`; both voided, or equal again, `false`. A cost that is not billable has no line and no warning. It stays also where the CEO set the charge apart on purpose. It is shown:

- on both records, with both amounts (`charge`, §6.2);
- in the request detail and the approval's answer of a correction of either record: the amounts as they are; for a pending request, as they would be after approval; and `chargeStands`, that approving this correction of the cost leaves a charge above 0 as it is;
- as the filter `chargeDiffers=true` of the records list (§6.1): for the CEO across the company or one job, for a PM on the jobs they manage.

The other record is read without a lock, for show only: a change of it while a request waits is not `RECORD_CHANGED`. **The danger the warning is there for:** a cost voided on the wrong job and entered again on the right one leaves the first charge standing, and the client could be charged twice. Voiding that line is the CEO's act.

**Closed and cancelled jobs** accept requests from the CEO and the job's PM, approved by the CEO only (D-36), of records made from late hours and late costs too. The job's totals change.

**What is corrected where** (D-36). Phase 4's correction on top is a note beside a decided item: it changes no record, money or decision, and nothing here reads it.

| Decided item | On top (Phase 4) | Here |
|---|---|---|
| A rejected submission | Yes | No record exists |
| An approved timesheet or expense | No: `409 CORRECT_THE_RECORD` | Void or adjustment |
| Stock and equipment lines of an approved report | No | Void or adjustment |
| The text of an approved report | Yes | No record exists |

**An expense's facts** (D-36). An adjustment of an expense entry may state `category`, `dateIncurred` and `description`, with or without an amount; without one the delta is 0.00. The server keeps every earlier value: the record as approved, then each correction row's state (§3.5). `billableToClient`, currency and receipt are not corrected.

- **What is read:** the current category, date and description are those of the highest sequence, else the record's; a void keeps them. Lists, totals, any split by category and later phases read the current ones. Phase 4's flags, computed from the submission, still read what was sent.
- **Invoice line:** unchanged. Its description and amount are its own (D-49).
- **Effects:** none on stock, payroll or the client charge. A change of text alone moves no money, so the totals stay.

**A timesheet's facts.** An adjustment corrects worked time, billable time and rate. It corrects none of: start, end, work date, break minutes, classification, notes. A wrong start or end is a void and a new hand entry; a wrong break is put right through the worked time; a wrong note is put right **by the reason**, on an adjustment with no value. Such a reason-only correction changes no figure and does not flag payroll (§4.9).

The text of an approved report is corrected on top (Phase 4).

**Wrong job** (D-51). A void removes the cost. To record it on the right job: for hours, a PM or CEO enters the shift by hand there (Phase 3), and it is approved like any other, priced as any hand entry is, at the rate in force **at the end of that shift**, a special rate of the new job included. So the pay can differ from the voided entry's: 8 hours at £20 can become 8 at £25. The voided entry's submission stays `approved`, so where the times intersect the approver must name it in `confirmedOverlaps` (Phase 4 §4.7). An expense is sent again; a direct cost is added again. A report follows the new shift. **If the right job is closed or cancelled,** hours typed in there wait for the CEO's acceptance (D-27) and an expense sent there waits as a late cost (D-35), from a worker Phase 4 lets send it there; a report cannot be added. Where Phase 3 will not take the hours (the worker was never on the job), or a leaver's **approved** expense was on the wrong job (re-entry covers only rejected items), it is settled outside the Ledger. The voided shift cannot be sent again on the old job (Phase 4: one live timesheet per shift).

**Already exported** (payroll): allowed; flagged and listed (§4.9). **A void with a hand entry on the right job puts the hours in a file twice:** the new entry is exported in full, and the old one stays in its export. Only the company's payroll system can take it back; the list of §4.9 shows it. **Already synced:** Phase 6 reacts to the events (C5-03).

### 4.8 Stock and equipment

**Usage.** For each record the handler records `InventoryMutationCreated` or `EquipmentUsageRecorded` with exactly the payload of Phase 4a §4.7, the strict schema (§7). Part 5.2 sets `consumeUsage` in the real registry.

**What a correction does to the count** (D-51). **The count follows the recorded quantity.** An adjustment from 10 to 8 puts 2 back; from 8 to 10 takes 2 more; a void puts the whole current quantity back; an adjustment after a void takes it again. A change of unit cost moves nothing. If goods really were used (wrong job) a void still puts them back, and the CEO writes them off.

**The movement, its subscriber `inventory.applyStockCorrection`, checks and grant are specified in Phase 4a §4.16 and built in part 5.4** (its §11.4); they are not repeated here. This phase owns the two correction events' payload (§7) and `correction_records`, to which the movement's `source_correction_id` has its key. In that payload `stock` is null unless a quantity changed, else `{ stockItemId, locationId, quantity }` with `quantity` the **signed change to the count**: previous minus corrected, to the original location, active or not. A quantity is not money. When `stock` is null the subscriber does nothing. Events have no order: a correction applied before its usage gives the same sum.

**Asset history** (`asset_usage`) is not corrected: it says what was reported and holds no money. The corrected minutes are on the correction record.

**Usage never applied.** A dead letter leaves a count wrong. **Nothing starts this check by itself:** the worker logs `ERROR` (Phase 0), Phase 9 is to run it on a schedule (§1.5, OQ5-20), and until then somebody must open it. The CEO's query takes mutations, usage records and **every correction record, those with `stock: null` included** (4a reports one if a movement exists for it), with `approved_at < clock_timestamp() − 15 min`, builds their payloads, calls `findUnappliedUsage`, and returns the ids reported, paged as §6.5 (so never more than its 200 a call). It runs in the API (`ledger_app`): the worker cannot read `financial`. **For the screen and Phase 9:** each call examines at most 200 records, newest first, so a page may be empty while `nextCursor` is set: follow it to the end before saying that nothing is missing. An event still waiting because the worker is down for more than 15 minutes is listed too, and is applied when the worker is back: check that the worker runs before anything else. Nobody patches a level by hand (Phase 4a §4.7).

### 4.9 Payroll

**Contribution.** An approved timesheet entry is the contribution (C5-07). `PayrollRecordContributed` is recorded with it: `recordId, jobId, workerId, submissionId, workDate`.

**Work date** (own): the date of the shift's start in `Europe/London` (v1 assumes UK payroll, WORKER_CLASSIFICATION). A night shift belongs to the day it began.

**Not yet exported:** timesheet entries in no export whose status is not `voided`. The Ledger does not know what was paid.

**Export** (CEO): `exportId, periodStart, periodEnd`, the end not after today. In one unit it takes **every entry not yet exported with `work_date ≤ periodEnd`**, those from before the period included, so hours approved late are in the next export (D-51). The conditions are applied again after the locks (§4.13), so an entry voided while the export waited is not taken. It writes one `payroll_record` per worker and class and one row per entry with its current worked time, billable time and pay. Nothing to take: `409 NOTHING_TO_EXPORT`. Both classes are in it (C5-05). An entry with a correction **waiting** for decision is exported at its present value: export is not blocked. The list of entries not yet exported marks each such entry and counts them; the export's answer gives the count, and the export detail marks the payroll record. **The export names what the CEO was shown:** `entryCount`, `grossValue` and `selectionDigest`; if what is left after the locks differs in any, `409 RECORD_CHANGED` and nothing is taken. The digest is made by the server, in SQL: SHA-256 over every selected `record_id` with its correction count, in `record_id` order. Count and total alone would let one entry of 100.00 be exchanged for another of 100.00 unseen. It asks for the password and a code again (§4.15). A wrong export cannot be undone: it is the record of what was given out.

**Archived people (D-23).** Neither the list nor the export looks at account status, so an archived person's approved hours are listed, exported and in the file under their name (a removed name is "Former user", below). An entry is claimed once for good (§3.6), so a reactivation makes nothing payable again. Hours approved after a return go in the next export, even if their work date is in a period already exported.

**Hours above the shift.** An entry whose current worked time is above its shift's start to end (rounded up to a second) is marked `hoursAboveShift` in the list of entries not yet exported, which counts them, and in the export's answer. A shift nobody changed is never marked. It blocks nothing and is not in the file. It is the last chance to see hours that may be paid twice: a worker whose 4-hour shift was corrected to 12, with an 8-hour shift the same day, is paid 20 hours, and no overlap was ever asked. **It cannot find** the same work typed in as another shift with other times, or a clock never stopped.

**Once per entry, not per hour worked.** The claim is per entry; what guards the same hours in two entries, and what it misses, is in §4.7 (**Reversing a void of hours**) and Phase 4 §4.7.

**Late hours** (D-27). An entry made from them is like any other: it is in no earlier export, so the next one with `periodEnd` at or after its work date takes it, even where that date is in a period already exported. No earlier export or file changes.

**After export,** a correction of an exported entry (void, adjustment or reinstatement) is **not** re-exported and changes no export. **No later file carries the difference.** **A later correction flags pay, enters the list and writes `payroll_record_correction_required` only if it is a void or it changes the worked time or the rate** from what they were before it. A change of billable time alone never does (D-47). The test is the change, not "the delta is not 0": a change too small to move a penny counts. A payroll record is flagged when any of its entries has such a correction later than `correction_sequence`: worked out when read. Two CEO reads show the flag, the export detail (`correctedSinceExport`) and the list **corrections after export**; the audit entry records the event. The list is by worker: each such entry with its job, work date, export, the pay **as exported** (`payroll_record_entries`), the pay **now**, and the difference. **An entry stays listed once such a correction has followed its export, even when a later correction brings the difference back to 0.00:** the CEO may already have acted on the first figure, and the Ledger cannot know. The difference is against the pay as exported, not against anything settled since. The company settles it in its payroll system (CORRECTION). Nothing marks a difference as settled (no source): the CEO narrows the list by export.

**Billable and worked hours** (D-47). Pay, and the job's labour cost, are on the hours **worked**. Billable hours are what the client is to be charged; they change no figure. The file shows both. It has one row per person and class: late hours are added to it, and of their dates it shows only the earliest; the app shows each. No overtime, rate tiers, tax or deductions.

**Names and titles** for the file are read in chunks of 200 ids: `getJobContexts` refuses more (Phase 3 §4.9). `getDisplayNames` states no limit and is read the same way. A page of any list holds at most 200 rows, so at most 200 jobs; it may name more than 200 people (a record row names a worker and an approver), and those are read in chunks too.

**The file.** One per class: UTF-8 with no byte order mark (own, as the prototype's: a mark can spoil the first heading in an import; Excel opened by a double click may show an accented name wrongly, its text import does not), comma, one header, one row per payroll record in `worker_id` order, no total row (own: it breaks imports).

| Export ID, Period Start, Period End, Classification, Worker ID, Worker Name, Total Hours, Billable Hours, Labour Cost (GBP), Timesheet Count, Jobs, Earliest Work Date, Generated At |
|---|

Every figure is the value **at export**, earlier corrections included. Hours are seconds ÷ 3600 to two places, for reading; pay is never computed from them. **Formula injection:** every cell is quoted and its quotes doubled. A text is **neutralised** by putting `'` before it when its first character, after any leading spaces, is `=`, `+`, `-`, `@`, their full-width forms `＝` `＋` `－` `＠`, tab, carriage return or line feed. `Jobs` is the distinct titles joined by `"; "` in title order: each title has any `;` in it written as `,`, is neutralised **before** joining, and the joined cell is neutralised again. Names and job titles are read when the file is made: an archived person is still named; once a name is removed, later lists and downloads say "Former user" (Phase 2 §4.14), with the same Worker ID and figures. So also a voided, never exported entry reinstated after that; all figures come from the export's rows, so two downloads differ only in names, titles and `Generated At`. A class with no rows gives the header alone. Each download is audited (own).

### 4.10 Audit and events

Written in the unit of the change; a failed write rolls it back. §7 gives the events and §8 the audit types. Timesheet and expense entries and invoice lines are traced by Phase 4's approval entries, whose destination and metadata name them; no domain gives a creation type. `accounting_sync_*` are Phase 6's. `FinancialMutationCreated` is not registered. The module consumes no event.

### 4.11 Invariants

| Invariant | Enforced by |
|---|---|
| 1 No record without approval | `records_approved_only`, not-null approval columns, no worker grant; `readApprovalForEffects`; port `humanOnly` |
| 2 Content immutable | Grants; `_no_update`; `records_status_only` |
| 3 Corrections append-only | Separate tables; no update or delete |
| 4 Only the CEO approves | Code: who may is declared in `domain/access-policy.ts` alone (D-43), confirmed by `lockAndConfirm`; the database requires an approved request, not a role |
| 5 Net values in reporting | One shared query fragment for the latest correction (`infrastructure/latest-correction.ts`), not a database view, used by totals, lists and export; gate |
| 6 Job attribution | `job_id` not null, equal to the submission's (C5-17 for payroll rows) |
| 7 Cost frozen at approval | Stored on the record; immutable |
| 23 Classification frozen | Stored on the entry; immutable |
| `INV5-01` No approval without its records | Phase 4 §4.7 checks the answer, one unit |
| `INV5-02` A record holds what was approved | `<kind>_matches_source` |
| `INV5-03` No amount below zero | `_amount_check`; adjustment limits |
| `INV5-04` An entry is exported once | `payroll_record_entries` primary key |
| `INV5-05` One pending correction per record | partial unique key |
| `INV5-06` Workers and clients get no value | §4.4 |
| `INV5-08` A direct cost has no worker, and nothing else lacks one | `records_worker_check`, `records_direct_check`, `records_approved_only` |

Invariant 24: every query is tenant-scoped, every key includes `company_id`.

### 4.12 Public surface and ports

`index.ts` exports the module registration and factory, and nothing else: each provider is reachable only through `bind` (Phase 0), and no other module reads records yet. Phase 6 adds what it needs.

Imports, all downward: `review_centre` (token, types, `ApprovalRefused`, `readApprovalForEffects`, `lockWorkerTime`, `findApprovedOverlaps`, `findEnteredByActor`, `isOnlyCeoForCorrection`), `inventory` (`priceUsage`, `findUnappliedUsage`, and `readUsageNames(uow, { stockItemIds, assetIds, locationIds })`, names only, at most 200 of each, one statement for each kind asked), `operational` (the functions of §1.5), and Identity (`getDisplayNames`, `getUserContexts`, and the `ceoReentry` token and its types). This module requires `identity.ceoReentry` (§4.15). The `review_centre.approvalEffects` port becomes required; its only provider is this module. It also provides `review_centre.unfinishedCorrections` (§4.16).

### 4.13 Lock order

After Phases 3 and 4 (… job → … → 8 submission → 9 file) and before 4a's levels: **9a financial records `NKU`** (`FOR NO KEY UPDATE`; ascending `record_id`) → **9b correction request `NKU`**. Never `FOR UPDATE`; never an upgrade.

| Path | Locks after the acting user |
|---|---|
| Approval handlers | none of their own: inserts only; classification is read without a lock (worker profile is level 5) |
| Request | job `S`, record `NKU` |
| Approve a correction | job `S`; for a waiting adjustment of a timesheet entry, the worker's advisory lock (§4.7); record `NKU`, request `NKU`. The worker's lock comes after the job and before any row lock (Phase 4 §4.7); the record's kind, worker and submission, which never change, are read first without a lock |
| Reject a correction | job `S`, record `NKU`, request `NKU` |
| Export | the entries' records `NKU`, ascending; then, in a new statement **over the locked ids only**, every condition again (not exported, not `voided`, `work_date ≤ periodEnd`) with their current values. The survivors are the export set; none is `409 NOTHING_TO_EXPORT` |

| Pair | Outcome |
|---|---|
| Two requests on one record | Record lock and pending key: one waits |
| Approve / approve, approve / reject | Record lock: the second finds it decided |
| Reinstating hours / a timesheet approval, or another reinstatement, of the same worker | The worker's advisory lock: the second sees what the first made payable |
| Request / job closure | Job lock. Request first: closing lists it (§4.16). Closure first: the request is accepted all the same |
| Export / correction | Record lock. Approval first: an export sent with the earlier figures is `409 RECORD_CHANGED`; sent again, it holds the corrected value, or not the voided entry. Export first: an approval sent with `exported: false` is `409 RECORD_CHANGED`; approved again with `true`, the correction is flagged |
| Export / export | The second waits, then finds them exported |
| Export / approval of hours | No shared row: a new entry is in this export's figures (`409 RECORD_CHANGED` if not as sent) or in the next export |
| Acceptance of late hours / export, or a reinstatement of the same worker | As an approval of hours: it is one (D-27), so Phase 4 takes the worker's lock and asks about overlaps there too |

A lock waited for longer than the API's lock timeout (5 s by default) is `503 SERVICE_BUSY`, for any command. A large export holds its records' locks while it writes, so others that need them wait at most that long and are then answered `503`.

### 4.14 Repeats

Authority, locks, read by id, **scope first**, then:

| Command | Recognised by |
|---|---|
| Approval handler | records of the submission already there (same transaction) |
| Correction request | `request_id`, same requester, record, kind, `reason`, `baseSequence` and values (the expense's facts included): `200`; else `409 ID_IN_USE` |
| Approve, reject | the status already asked for: `200`, the stored result |
| Export | `export_id`, same creator, dates, `entryCount` and `grossValue` (the digest is not stored and not compared): the stored export, neither password nor code asked. Else `409 ID_IN_USE` |

Every insert under a caller's id is `ON CONFLICT DO NOTHING`, then read again where nothing was written; what was written is answered as written.

### 4.15 The password and a code again (D-41, D-51)

Two acts ask the CEO for their **current password and a current authenticator code** again, in `currentPassword` and `code`: **lifting an account's limits** (D-41, Operational's route) and **making a payroll export** (D-51). An export cannot be undone and takes every waiting entry, and a stolen CEO session must not be enough (the reason of Phase 2 §4.12). Corrections and downloads do not ask: a correction can be corrected, is audited and is seen, and a download shows pay the CEO's screens show already. One port serves both acts. **It is built in Phase 4, as this section describes;** part 5.5 only requires it.

Phase 2's mechanism, limits and codes apply unchanged (its §4.12, §4.13, §5.3). The password comes first, counted **per user** on the `reentry` count (§4.5), one count for both acts: five wrong in 15 minutes block these checks for 15 minutes, never sign-in, and sign-in failures never block them. Only after a right password is the code checked and **spent**, in its own unit; it is accepted once, and 5 wrong codes in 15 minutes or 30 in 30 days are `429 TWO_FACTOR_LOCKED`. **A recovery code is not accepted**, and for 24 hours after the CEO replaced their authenticator using one, the answer is `403 RECOVERY_WAIT`, whatever was sent. **A request refused after that check** (`RECORD_CHANGED`, say) has used its code: the next try waits for a fresh one. No answer is `401`. **No unit is open while the password is compared.** Neither value is stored, logged, audited or put in an event, and a repeat asks for neither.

**The port** is defined and bound by Identity and exported, with its types, from `index.ts`; `ApiRequest` is Identity's type of `application/context.ts`, exported with them.

```ts
export interface CeoReentry {
  prepare(uow: UnitOfWork): Promise<PreparedReentry>;
  confirm(uow: UnitOfWork, proof: ReentryProof): Promise<void>;
}
export interface PreparedReentry {
  compare(req: ApiRequest, input: { currentPassword?: string; code?: string }): Promise<ReentryProof>;
}
export type ReentryProof = object; // always {}
export const ceoReentryPort = definePort<CeoReentry>("identity.ceoReentry", { humanOnly: true, roles: ["ceo"] });
```

It keeps the division Identity has already built (`proveAgain`, then `confirmProof`):

| Call | Does |
|---|---|
| `prepare(uow)` | In the use case's short unit: confirms an active CEO and reads their sign-in facts. Answers `compare`, a plain function, since every port method needs a live unit and this is called **after** the unit closes |
| `compare(req, input)` | Phase 2 §4.12 steps 2 to 4, with `held: true, recovery: false`, in Identity's own units under the context of `prepare`'s unit. It takes the request to drop `req.body` before joining the password queue, and to leave the queue when the client has gone. Answers a proof |
| `confirm(uow, proof)` | Step 5, in the use case's unit: the actor's facts read again. No longer an active CEO is `403 FORBIDDEN`, a new hold `403 RECOVERY_WAIT`, a changed hash `403 PASSWORD_INCORRECT`, a changed enrolment `403 CODE_REQUIRED` |

**The proof is opaque.** Identity's holds the password hash, so the port answers an empty object and keeps the real proof, with the request's context, in a private `WeakMap`. An object it did not make, another user's, or one from another request is a fault. The caller never sees a hash or a secret. The platform's wrapper refuses every caller of `prepare` and `confirm` but a human CEO without causation.

**Refusals.** Identity's checks throw `RefusedError`, which only its own `toHttpError` turns into an answer; anywhere else it is a `500`. So `compare` and `confirm` pass what they catch through it: an `AppError` with the **status, code and sentence of Identity's routes**, and `compare` sets `Retry-After` on `req.res` for `429 TOO_MANY_ATTEMPTS` and `429 TWO_FACTOR_LOCKED`. A full queue's `503 SERVICE_BUSY` and a client that has gone pass unchanged: the platform's handler answers the first with `Retry-After` and the second not at all.

**The caller's route** parses the whole body before `compare`, which clears it, with Identity's bounds (`currentPassword` 1 to 256, `code` at most 32, both optional), so that a missing one is Identity's `403`, not a `400`. It passes them on and keeps no other copy.

**Dependencies, at call time.** The binding **declares no `uses`**: the platform gives a binding with `uses` a new `deps` object, so `apiDependencies` would not find the router's set and would build another, which calls `ports.find` when it throws. A binding is made while ports are created, when `ports.find` throws, and Identity's dependencies call it; it throws after start-up too. So the binding builds nothing: each method, when called, takes `apiDependencies(deps)`, which by then holds what the build of Identity's router made with the same `deps`. It never calls `createIdentityDependencies`. The worker builds the binding, to satisfy its start-up check of required ports, and never reaches a method: a requirer asks for the port only when building its router, and a human-only port cannot be taken there. The binding and the router so share one set and one `clock`; the password queue is one per process anyway.

**What Phase 4 adds to Identity**, and nothing else:

1. `application/ports.ts`: the token and its types.
2. A new `api/ceo-reentry.ts`: the implementation over `ceoOf`, `activeCeo`, `readSignInFacts`, `proveAgain`, `confirmProof` and `toHttpError`, and the proof map. In `api/`, since the application layer does not import `api/errors.ts`.
3. `index.ts`: exports the token and types; the input bounds (`ceoReentryBounds`); the option `provideCeoReentry`, which adds the binding.
4. Tests of the binding.

`password-again.ts`, `codes.ts`, `errors.ts`, `inputs.ts`, `dependencies.ts` and the user use cases do not change. **The option is off by default**, as Identity's other such options are: a provided port that nobody requires stops start-up. `server/modules/registry.ts` passes `provideCeoReentry: true` in the commit that adds the first requirement, Operational's.

**For the screen.** It sends the figures of the list's **first** page and starts the list again when a later page shows others: a page's figures are those of the whole selection at that moment, so a later page's may include an entry the CEO was not shown. If the same export is sent twice at once, or the connection is lost while the password is compared, the export may be made although the answer is `403 CODE_INCORRECT` or none: the screen first sends the same `exportId` again with no password or code (`200` if it was made) before it asks for a new code.

UC5-07 runs a short unit (`lockAndConfirm`; a repeat of this `exportId` is answered at once, **with no password or code**; else `prepare`), then `compare(req, …)` with no unit open, then the writing unit (`lockAndConfirm`, the locks, `confirm`, the repeat check again, the write).

### 4.16 Requests waiting when a job closes (D-39)

`review_centre` owns the port `review_centre.unfinishedCorrections`, `{ humanOnly: true, roles: ['ceo'] }`, and finds it optionally; this module provides it: `listForJob(uow, jobId): UnfinishedItem[]`.

- It answers `{ kind: 'correction_request', id: requestId }` for each `pending` request on a record of that job, in the unit's company, in `requested_at, request_id` order. One statement, no lock.
- The Review Centre's option `requireUnfinishedCorrections` is off by default; `server/modules/registry.ts` passes `true` in M4c, the commit that provides the port, so that start-up then refuses without a provider.
- A request not named at closing is `409 UNFINISHED_ITEMS` (Phase 4), which lists **everything** unfinished at that moment, the named items too: the screen replaces its list with it. A named one stays `pending` and can be decided after. Cancelling is unaffected (D-30).
- None slips past: a request holds the job `S` until commit, closing takes the job lock that conflicts with it, and the list is read in a new statement under that lock.

---

## 5. USE CASES

### 5.1 Common rules

One use case is one Unit of Work. A failed check writes nothing. **One exception:** UC5-07 runs a short unit, then the password and code check with no unit of the use case open, then the writing unit (§4.15). A command sent over HTTP (UC5-04 to 08) runs:

1. A live human user with no causation; `lockAndConfirm` with the roles `domain/access-policy.ts` gives (the "Who" column). No use case catches its refusal.
2. The locks of §4.13, in order; a row read before its lock, to find the job, is read again.
3. **Scope first** (§4.3), then the repeat rule of §4.14 or "already in that state", which answers with the row and writes nothing.
4. State checks, in the order given.
5. The write, then audit and events (§7, §8).

The shape and limits of a body are checked before the unit opens (`400`); a check that needs the record says so below. Every command also answers `403 FORBIDDEN` for a role not listed and `404` for an unknown or another company's id; those are not repeated.

### 5.2 Approval handlers (the effects port)

No route, no second `lockAndConfirm` and no lock of their own: each runs in the approval's unit and adopts it. Records of one kind are written with **one multi-row insert**, headers first; classification, existing records and prices are read by set.

| ID | Use case | Checks, in order | Writes | Statements (about) |
|---|---|---|---|---|
| UC5-01 | `timesheetApproved` | `readApprovalForEffects` answers; records of the submission exist: return them | header, entry; `TimesheetEntryCreated`, `PayrollRecordContributed` | 7 |
| UC5-02 | `expenseApproved` | the same; unless `arrivedLate`, the job is not `closed` or `cancelled` (a fault) | 1 or 2 headers, their rows; `ExpenseEntryCreated`, `InvoiceLineItemCreated` | 8 |
| UC5-03 | `reportApproved` | the same; then one `priceUsage` call; `LOCATION_NOT_AVAILABLE` → `ApprovalRefused` with its `lineNos` | headers, rows; per usage record one audit entry and one event | 5 + those of `priceUsage` + **2 per line**, at most 100 lines (OQ5-19) |

`timesheetApproved` and `expenseApproved` return `{ recordType, recordId }[]`; `reportApproved` returns `{ records, applied }` (Phase 4 §4.7), `applied` from the values just frozen. A repeat in the same transaction answers the existing records and the same `applied`: every price from the records; `locationName`, which no record stores, from `readUsageNames` (§4.12), which answers for closed places too. Phase 4 answers a repeated request before the port, so only a module test reaches this.

### 5.3 Commands

| ID | Use case | Who | Checks, in order | Writes | Statements (about) |
|---|---|---|---|---|---|
| UC5-04 | RequestCorrection | CEO, PM | scope (PM: manages the job, else `404`); not the actor's own money (`403 OWN_RECORD`); repeat by `requestId` (`409 ID_IN_USE`); no pending request (`409 CORRECTION_PENDING`); `baseSequence` current (`409 RECORD_CHANGED`); void of a voided record (`422 ALREADY_VOIDED`); values fit the record type, within §4.7's limits, complete after a void, and change something (`400`); billable, a followed one included, within worked (`422 BILLABLE_OUT_OF_RANGE`) | request (`ON CONFLICT DO NOTHING`; nothing inserted and no row by this id: `409 CORRECTION_PENDING`) | 14 |
| UC5-05 | ApproveCorrection | **CEO** | request exists; `approved`: answer; `rejected` (`409 ALREADY_DECIDED`); `OWN_RECORD`; sequence and `exported` as shown (`409 RECORD_CHANGED`); `confirmedOverlaps` and `confirmedCosts` as §4.7 (`409 OVERLAP_NOT_CONFIRMED`, `409 COST_NOT_CONFIRMED`, `400`) | request decided; correction record; status; audit; events | 20; a timesheet adjustment adds the lock and the overlap reads |
| UC5-06 | RejectCorrection | **CEO** | request exists; `rejected`: answer; `approved` (`409 ALREADY_DECIDED`); `OWN_RECORD` | request; audit; event | 12 |
| UC5-07 | ExportPayroll | **CEO** | end ≥ start and not after today in `Europe/London` (`400`); repeat by `exportId` (`409 ID_IN_USE`); the password and code (§4.15); after the locks: something to take (`409 NOTHING_TO_EXPORT`); its count, total pay and digest are the `entryCount`, `grossValue` and `selectionDigest` sent (`409 RECORD_CHANGED`) | the export; its payroll records, then their entries, each one `INSERT … SELECT` from the export set of §4.13, by its ids; the count, total and digest checked are that set's; one audit entry | about 13, whatever the number of entries, and Identity's for the check; the payroll triggers add their own reads |
| UC5-08 | DownloadPayrollFile | **CEO** | export exists | one audit entry; the file is sent **after** the commit | 4 + 1 per 200 workers + 1 per 200 jobs, or part of 200 |

The other record of an expense entry or a line is found through the header's unique key (its submission, the other record type, line 0) and read, with its current amount, in the statement that reads the record: no count of statements grows.

The counts above are estimates; a test asserts only how they differ between two calls.

### 5.4 Subscribers

None here. The two of Inventory that this phase switches on are 4a §5.4 and §4.16.

### 5.6 Queries

One unit, no lock, no write. A PM's scope is `listManagedJobIds`.

| ID | Query | Who | Statements |
|---|---|---|---|
| Q5-01 | Records, filtered | CEO, PM | 5, and at most 3 for the names of items, assets and locations |
| Q5-02 | One record with its corrections and requests | CEO, PM | 6, and at most 2 for those names |
| Q5-03 | Totals of one job (§4.6) | CEO, PM | 2 |
| Q5-04 | Correction requests by status | CEO, PM | 5 |
| Q5-05 | One request, with what approval would do | CEO, PM | 6; a CEO's reinstatement adds the overlap and entered-by reads |
| Q5-06 | Entries not yet exported up to a date, with the count waiting on a correction | **CEO** | 5 |
| Q5-07 | Past exports; one export with its payroll records | **CEO** | 4 |
| Q5-08 | Corrections after export, by worker (§4.9) | **CEO** | 4 |
| Q5-09 | Usage and stock corrections never applied (§4.8) | **CEO** | 3 + `findUnappliedUsage`'s |

No statement count grows with the number of rows in a page; job titles are read once per page, names once per 200 distinct people.

---

## 6. API

One namespace, `/api/v1/financial` (API_ARCHITECTURE). Platform token and tenant check as built. No portal, public or worker route.

**Rules for every route** are Phase 3 §6's: UUID path parameters, strict schemas, the role refused before any row is read, `404` outside scope, `201` and `200`, no `DELETE`, a strict output schema for the route and role (the CSV route excepted).

**Formats, in every body, query and response.** A string has at most the stated places in input, exactly that many in output.

| Value | JSON |
|---|---|
| Money: amounts, gross, totals, `delta`, `difference` | string, 2 places |
| Unit value: `rate`, `costRate`; `unitCost` | string, 2 places; 4 places |
| Stock quantity | string, 3 places |
| Seconds, minutes, counts, sequences | integer, inside `current`, `values` and `correctedQuantity` too |

What depends on the record type. A correction's `correctedQuantity` (billable seconds, stock quantity or minutes), `correctedUnitValue` and `correctedWorkedSeconds` are in the units of `current`:

| Record | `current` | `values` (only those stated) | `detail` |
|---|---|---|---|
| Timesheet entry | `{workedSeconds, billableSeconds, rate}` | `workedSeconds, billableSeconds, rate` | `shiftId, startedAt, endedAt, workDate, breakMinutes, workedSeconds, billableSeconds, rate, rateSource, pmClosed, billableAdjustmentReason, classification` |
| Inventory mutation | `{quantity, unitCost}` | `quantity, unitCost` | `stockItemId, stockItemName, quantity, unit, locationId, locationName, unitCost` |
| Equipment usage | `{durationMinutes, costRate}` | `durationMinutes, costRate` | `assetId, assetName, durationMinutes, costModel, costRate` |
| Expense entry | `{category, dateIncurred, description}` | `amount, category, dateIncurred, description` | `category, dateIncurred, description, billableToClient, receiptFileId, receiptOverrideReason, directReason` |
| Invoice line | `null` | `amount` | `sourceRecordId, description, inclusionStatus` |

`detail` is as approved, but for the names of the item, the asset and the location, which are today's (`readUsageNames`, §4.12). A voided invoice line keeps its `inclusionStatus`: `status` says it is void. For a void request `values` is `null`; a reason-only adjustment has `values: {}`, and may be sent without it.

### 6.1 Routes (CEO, PM unless marked)

| Route (under `/financial`) | Use case | Body or query |
|---|---|---|
| `GET /records` | Q5-01 | `jobId`, `workerId`, `type`, `status`, `chargeDiffers` (`true` only, §4.7); `payrollRecordId` (CEO; from a PM `403`) |
| `GET /records/:recordId` | Q5-02 | |
| `GET /jobs/:jobId/totals` | Q5-03 | |
| `POST /records/:recordId/correction-requests` | UC5-04 | `requestId, kind, reason, baseSequence`, and for an adjustment the values of its record type (above). A void with any value, an unknown field, or one of another type, is `400` |
| `GET /correction-requests` | Q5-04 | `status`, required. A row also has the record's `jobTitle` and `worker`, as `GET /records` gives them |
| `GET /correction-requests/:requestId` | Q5-05 | |
| `POST /correction-requests/:requestId/approve` (CEO) | UC5-05 | `exported`, `confirmedOverlaps?`, `confirmedCosts?: uuid[]` (each at most 5,000; a record with more than 1,500 of either to confirm is `400`: the audit entry could not hold them) |
| `POST /correction-requests/:requestId/reject` (CEO) | UC5-06 | `decisionNote` |
| `GET /payroll/unexported` (CEO) | Q5-06 | `periodEnd` |
| `POST /payroll/exports` (CEO) | UC5-07 | `exportId, periodStart, periodEnd, entryCount, grossValue, selectionDigest` (as Q5-06 showed them), `currentPassword`, `code` (Phase 2 §6.2) |
| `GET /payroll/exports`, `/payroll/exports/:exportId` (CEO) | Q5-07 | |
| `GET /payroll/exports/:exportId/file` (CEO) | UC5-08 | `classification` = `employee` \| `contractor` |
| `GET /payroll/corrections` (CEO) | Q5-08 | `exportId`, `workerId` |
| `GET /attention/unapplied-usage`, `/attention/unapplied-corrections` (CEO) | Q5-09 | |

A PM filtering by a job they do not manage gets `404`.

### 6.2 Response shapes

`PersonRef` is `{userId, displayName, archived}`, as Phase 3 §4.12: `archived` is true while the account's status is `deactivated` (not once reactivated, `invited` included), read with `getUserContexts`, which refuses more than 200 ids, so in the chunks of the names (§4.9). The payroll file has no such column. **Every list answers `{data, pagination}`** (Phase 1 §5.5); any total stands beside `data`. PM types are **separate types**, not the CEO's with fields removed: they have no `exported` and no `payrollRecordId`, and for labour no rate, value or billable adjustment reason (§4.4). A PM's `RequestView` adds `valuesHidden` (§4.4).

| Type | Fields |
|---|---|
| `RecordView` | `recordId, recordType, jobId, jobTitle, worker: PersonRef \| null, isDirect, addedBy: PersonRef \| null` (`worker` is `null` and `addedBy` set exactly for a direct cost and its charge), `submissionId, lineNo, currency, originalAmount, currentAmount, status, sequence, pendingRequestId, approvedBy: PersonRef, approvedAt, detail, current, charge`; CEO only: `payrollRecordId`. `charge` is `null`, or, for a billable expense entry and its line, `{expenseRecordId, expenseAmount, lineRecordId, chargeAmount, chargeDiffers}` (§4.7) |
| `CorrectionView` | `correctionId, requestId, sequence, kind, previousAmount, correctedAmount, delta, correctedQuantity, correctedUnitValue, correctedWorkedSeconds, previousCategory, correctedCategory, previousDateIncurred, correctedDateIncurred, previousDescription, correctedDescription, reason, approvedBy: PersonRef, approvedAt` |
| Record detail | `RecordView` plus `corrections[]`, `requests[]` |
| `RequestView` | `requestId, recordId, recordType, jobId, kind, reason, values, baseSequence, requestedBy: PersonRef, requestedAt, status, decidedBy, decidedAt, decisionNote` |
| Request detail | `RequestView` plus `record: RecordView` (its `charge` is the two amounts as they are), `resultingAmount`, `resultingWorkedSeconds` and `resultingBillableSeconds` (the entry's two times as approval would leave them, by the approval's own function; `null` for every other record type), `chargeAfter` (`{expenseAmount, chargeAmount, chargeDiffers}` as approval would leave them; `null` with no `charge`), `chargeStands` (boolean: the request is on an expense entry with a charge, changes its amount, a void included, and the line's current amount is not 0, so a charge stays behind; of an approved request, as it was at the approval), `canDecide`; **CEO:** `exported`, `overlaps` (§4.7: for a pending adjustment that reinstates a timesheet entry or raises its worked time, `{submissionId, jobId, startedAt, endedAt}[]`; else empty), `overlapsToConfirm` (boolean: a reinstatement), `costsToConfirm` (§4.7, `{recordId, jobId}[]`), `hoursAboveShift` (§4.7) and `confirmedOwnEntry` (§4.7: for a reinstatement, whether the caller typed this entry's hours or a listed one's; `false` when the list is empty or nothing has to be named). `canDecide`: the caller is a CEO and the request is `pending`; and, unless the record is an invoice line, its `worker_id` is not the caller, nor its `submitted_by` unless the caller is the only active CEO and did not make the request; approval can still refuse (§5.3). For a decided request `resultingAmount`, the two resulting times and `chargeAfter` are `null`, and `chargeStands` says what was so of an approved one, `false` of a rejected one |
| Totals | `jobId, currency: "GBP", labourCost, expenseCost, materialsCost, equipmentCost, totalCost, rechargedExpenses, notYetInvoiced, margin, marginPercent, marginUnavailableReason, otherCurrencies[{currency, expenseCost, rechargedExpenses}], pendingRequests` (requests waiting for a decision). One type for the CEO and the job's PM |
| Not yet exported | `entryCount, grossValue, selectionDigest, pendingRequests, hoursAboveShift` (a count) over the whole selection, beside `data[{recordId, worker: PersonRef, classification, jobId, jobTitle, workDate, workedSeconds, billableSeconds, grossValue, requestWaiting, hoursAboveShift}]` |
| `ExportView` | `exportId, periodStart, periodEnd, createdBy: PersonRef, createdAt, entryCount, grossValue, pendingRequests, hoursAboveShift` (the last two are counted when answered) |
| Export detail | `ExportView` plus `data[{payrollRecordId, worker: PersonRef, classification, workedSeconds, billableSeconds, grossValue, entryCount, correctedSinceExport, requestWaiting}]` |
| Corrections after export | `{recordId, worker: PersonRef, jobId, jobTitle, workDate, exportId, exportedGross, currentGross, difference, lastCorrectedAt}` (its latest correction, of any kind) |
| Unapplied | `{recordId, recordType, jobId, approvedAt}`; for corrections also `correctionId` |

Commands answer: request and reject `RequestView`; export `ExportView`; approve the request detail plus `correction`, the correction record of this request, a repeat too, and `confirmedOwnEntry` as §4.7 judged it; a repeat answers `null` for it. `pendingRequests` is counted when answered.

### 6.3 The payroll file

`200`, `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="payroll-<periodEnd>-<classification>.csv"` (no personal data); `no-store` and `nosniff` are already global. The body is §4.9's. The audit entry is **committed before** the first byte: if it fails, `500` and no file. Errors are the usual JSON.

### 6.4 Refusals

| Code | Status | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Shape and limits of §3 and §4.7 (billable above worked apart); a value for another record type, or any value on a void; a missing `status`; a change of nothing; a period that ends before it starts or in the future |
| `FORBIDDEN` | 403 | Role not listed; `lockAndConfirm` refuses; `payrollRecordId` from a PM |
| `OWN_RECORD` | 403 | §4.3 |
| `NOT_FOUND` | 404 | Outside scope or company, or no such row |
| `ID_IN_USE` | 409 | §4.14 |
| `CORRECTION_PENDING`, `RECORD_CHANGED`, `ALREADY_DECIDED` | 409 | UC5-04 to 06; `RECORD_CHANGED` also UC5-07 |
| `NOTHING_TO_EXPORT` | 409 | UC5-07 |
| `OVERLAP_NOT_CONFIRMED` (`details.records`) | 409 | UC5-05, reversing a void of hours (§4.7); Phase 4's code |
| `COST_NOT_CONFIRMED` (`details.records`) | 409 | UC5-05, reversing a void of a cost (§4.7) |
| `PASSWORD_REQUIRED`, `PASSWORD_INCORRECT`, `CODE_REQUIRED`, `CODE_INCORRECT`, `RECOVERY_WAIT` | 403 | UC5-07; Phase 2 §4.12 |
| `TOO_MANY_ATTEMPTS`, `TWO_FACTOR_LOCKED` | 429 | UC5-07; Phase 2 §4.5, §4.13 |
| `SERVICE_BUSY` | 503 | Any command: a lock wait (§4.13); UC5-07 also the password queue |
| `ALREADY_VOIDED` | 422 | UC5-04 |
| `BILLABLE_OUT_OF_RANGE` | 422 | UC5-04, billable time above worked time (§4.7); Phase 4's code |
| `LOCATION_NOT_AVAILABLE` | 422 | UC5-03, answered by Phase 4's approve route |

A database refusal of §3.9 that slips through is `500`.

### 6.5 Lists

`cursor` and `limit` of the Phase 1 helper; order, direction and index in §3.10. A cursor holds the sort keys, a timestamp as text to the microsecond, since a JavaScript `Date` would lose it (Phase 3 §6.5). No free-text search. Q5-09 differs, as Phase 3 Q3-07 does: `limit` is the number of candidates **examined**, it answers those not applied, so a page may be short or empty, `nextCursor` holds the last candidate examined, and `hasMore` follows `nextCursor`.

---

## 7. EVENTS

Owned by `financial_normalization`, recorded through `uow.events` in the writing unit, all `jobRequired: true` with `jobId` on the envelope. **The module consumes none**, `UserDeactivated`, `UserReactivated` and `UserRoleChanged` included (D-23). A repeat records nothing. Payloads are strict; never an amount, rate, cost, name or free text. `workerId` is `null` for a direct cost's records, in `ExpenseEntryCreated`, `VoidRecordCreated` and `AdjustmentRecordCreated`, whose consumers accept it.

| Event | Source object | When | Payload |
|---|---|---|---|
| `TimesheetEntryCreated`, `ExpenseEntryCreated` | the record | UC5-01, 02 | `recordId, submissionId, jobId, workerId` |
| `InvoiceLineItemCreated` | the record | UC5-02, billable | `recordId, sourceRecordId, submissionId, jobId` |
| `PayrollRecordContributed` | the entry | UC5-01 | `recordId, jobId, workerId, submissionId, workDate` |
| `InventoryMutationCreated` | the record | UC5-03 | `mutationId, jobId, workerId, submissionId, stockItemId, locationId, quantity` (4a §4.7) |
| `EquipmentUsageRecorded` | the record | UC5-03 | `equipmentRecordId, jobId, workerId, submissionId, assetId, durationMinutes` (4a §4.7) |
| `CorrectionRequestCreated` | the request | UC5-04 | `requestId, recordId, recordType, jobId, kind, requestedBy` |
| `CorrectionApproved`, `CorrectionRejected` | the request | UC5-05, 06 | `requestId, recordId, jobId`; approved also `payFlagged` (boolean: the correction is one that flags pay, §4.9) |
| `VoidRecordCreated`, `AdjustmentRecordCreated` | the correction record | UC5-05 | `correctionId, recordId, recordType, jobId, workerId, submissionId, stock` |

`stock` is `null`, or `{stockItemId, locationId, quantity}` with the signed change to the count (§4.8). It is set only for an inventory mutation whose quantity changed.

---

## 8. AUDIT

Every type is registered to `financial_normalization` and written in the unit of the change; a failed write rolls the change back. Each entry names its source and destination object, as CORRECTION requires (source the original record, destination the correction record; before one exists, the request). Object types: a submission is named as Phase 4 names it (`Report` here), and a record by its record type (`timesheet_entry` and so on), as Phase 4's approval entries already do for the same objects, so that one object has one name in the log; and `correction_request`, `correction_record`, `payroll_export`. In the table, *record* stands for the record type. `jobId` and `externalReference` are the job, where there is one. Types marked `*` are new (OQ5-13).

| Type | `jobRequired` | When | Source → destination | Values (previous → new) | Part |
|---|---|---|---|---|---|
| `inventory_mutation_created` | yes | UC5-03, one per record | `Report` → *record* | — → item, location, quantity, unit cost, amount | 5.2 |
| `equipment_usage_recorded` | yes | UC5-03, one per record | `Report` → *record* | — → asset, minutes, cost model, rate, amount | 5.2 |
| `void_request_created` | yes | UC5-04 | *record* → `correction_request` | — → record type, current amount; **reason** | 5.4 |
| `adjustment_request_created` | yes | UC5-04 | *record* → `correction_request` | current values → asked values; category and date as values, a description only as `descriptionChanged`; **reason** | 5.4 |
| `correction_approved` | yes | UC5-05 | *record* → `correction_record` | amount, quantity, unit value, worked seconds, status; an expense's category and date, and `descriptionChanged`, never its text; `requestId`; confirmed overlap ids and cost ids, if any, and `confirmedOwnEntry` (§4.7) | 5.4 |
| `correction_rejected` | yes | UC5-06 | *record* → `correction_request` | request status; **note** | 5.4 |
| `payroll_record_correction_required` | yes | UC5-05 on an exported entry, only if it is a void or it changes worked time or rate (§4.9) | *record* → `correction_record` | gross as exported → gross now; `exportId`, `payrollRecordId` | 5.5 |
| `payroll_exported`* | no (C5-17) | UC5-07 | `payroll_export` → none | — → dates, entry count, payroll record count, total gross | 5.5 |
| `payroll_export_downloaded`* | no | UC5-08, every download | `payroll_export` → none | — → `exportId`, classification, row count | 5.5 |

An approval or rejection made under the only CEO's exception (§4.3) also holds `onlyCeo: true`.

**What no audit entry holds:** the classification frozen on an entry (it is on the immutable record), and the text of a description before and after a correction (it is in the rows, so a legal erase removes it for good; that is meant).

---

## 9. GATE TESTS

### 9.1 How the gate is run

Tests live in `server/tests/gate/phase-5-financial/`. `backend-test-engineer` writes them from this document, not from the implementation. Phase 3 §9.1 applies with its refusal words: **T** (a twin differing in one fact succeeds), exact status and code, **S** (rows, audit and events unchanged), **C** (SQLSTATE and constraint name), **G** (`42501` as the named role), **L** (hold the request after the earlier check, change the fact). Every refusal implies **S** and **T**. The gate includes every earlier phase.

**Seams.** The app registers the real tenant, identity, Operational, Review Centre, Inventory and Financial modules, with `consumeUsage`; the **real** outbox worker delivers as `ledger_worker`. Test files import a module's `index.ts` only. Records are made through the real approve routes unless a row says otherwise. An export sends the current `entryCount`, `grossValue` and `selectionDigest`, the CEO's right password and the code for the test clock's step, unless a row says otherwise. Every app with the real Identity module has a test `TWO_FACTOR_KEYS` and an injected `clock`, passes `provideCeoReentry: true`, and signs in with Phase 2's helpers (`signInAs`, both steps, a worker's e-mailed code included (D-22); its §9.1). A code is accepted once, so a CEO's next code action first advances the clock a step.

**The seeding helper** (one, shared with Phase 4a's tests, §11.2). As the owner, **in one transaction**: a submission with its content rows, its approval, then header and kind rows that match it; for a correction, a request, its approval and the correction record. It takes `decided_at`, which the records' `approved_at` copy, so that rows can be old. The triggers stop the owner too, so there is no other way.

**Shifts.** One worker's shifts do not overlap unless a row says so.

**Users.** Companies A and B (the second by Phase 2 §9.1's setting). In A: CEOs C1 and C2, PMs P1 and P2, workers W1 and W2. P1 manages job J1, P2 job J2. **Markers:** rates, unit costs and amounts such as `7391.17`, and a marker string in every free text.

### 9.2 Part 5.1: storage

| ID | Attack (protects) | Expected |
|---|---|---|
| G5-01 | List every column of `financial` against a pinned list | Equal |
| G5-02 | Compare every grant with §3.8; `INSERT` a withheld column as app; any access as `ledger_worker`, `ledger_runtime`, an insert into each table included (Gate 2) | Equal; **G** |
| G5-03 | `DELETE`, `TRUNCATE` every table as app, worker, runtime and owner; the owner's `TRUNCATE … CASCADE` (D-05) | Refused; the `_no_delete` and `_no_truncate` triggers stop the owner |
| G5-04 | `UPDATE` each content column of each table as app, then as owner; set `records.status` with no correction record; change a request's content, decide it twice (inv 2, 3); as app, on a record other than an invoice line, a request, a decision and a correction record under the record's own worker's id, and a request under its `submitted_by` (D-36); the same on an invoice line (D-49) | **G**; `_no_update`, `records_status_only`, `correction_requests_rules`, `correction_records_match_request`; those on the line accepted |
| G5-05 | Every constraint and index of §3 by name or columns; break each check and key as owner | Present; **C** |
| G5-06 | As `ledger_app`, **raw SQL**: a header and entry for a submission that is pending, rejected, unknown, or approved in an **earlier** transaction; inside an approval, another `approved_by`, `approved_at`, job or worker, and a record type that does not fit; on a re-entry, the sender as `worker_id`; and an insert that supplies `submitted_by` or `is_direct` (inv 1, 6; Gate 2) | `records_approved_only`; the last, the grant |
| G5-07 | As app, in one transaction that approves the submission. **(a)** The five wrong inserts §3.9 names. **(b)** Each other column a `_matches_source` trigger compares. **(c)** The right values. **(d)** A second timesheet, expense or invoice-line header for one submission with `line_no` 1, and a report record with 0. **(e)** Child and header written by one statement, the child first, with a wrong rate and amount, for each kind | (a), (b), (e) the named trigger; (c) accepted; (d) `records_line_no_check` |
| G5-08 | A header with no row of its kind, committed | `records_child_present` |
| G5-09 | A row in A naming B's job, submission, user, item, location, asset, record or export (inv 24), with the triggers that answer first switched off | Foreign key, by name |
| G5-10 | Each case in its own transaction (inv 3, 4). **(a)** A correction record with no request approved in this transaction, outside and inside an approval. **(b)** Inside one: another record (the other of a cost and its charge included), kind, job, currency, sequence, previous amount or value, or wrong arithmetic (a void of a `per_use` record left at its rate, and a timesheet priced on billable time, included). **(c)** A second correction record for the same request. **(d)** A commit with the status left as it was; a status set to the other kind. **(e)** Approve a request and commit with no record. **(f)** A void of a voided record; an adjustment of one that states no quantity or amount; a value the record's type does not state, any value on a void, a fraction of a second or minute; adjust, void, `SET CONSTRAINTS ALL IMMEDIATE`, then the status set back to `adjusted` | (f) the match trigger, `correction_requests_rules`, `records_status_only`; (a), (b) `correction_records_match_request`; (c) the unique key; (d) `correction_requests_applied`, `records_status_only`; (e) `correction_requests_applied` |
| G5-11 | **(a)** As owner, one entry in two exports. **(b)** Two pending requests on one record. **(c)** As app, a payroll record added to an earlier export: with `entry_count` 0, and with 1 and no entry. **(d)** As app: an entry added to an earlier export; an entry of another worker or class, voided, after the period, or with other hours, pay or correction sequence. **(e)** A row whose totals differ from its entries (inv `INV5-04`), also where `SET CONSTRAINTS ALL IMMEDIATE` comes between it and a later entry; an entry written before its payroll record in one statement | (a) `payroll_record_entries_pkey`; (b) the partial unique key; (c) `payroll_records_entry_count_check`, `payroll_records_totals`; (d) `payroll_record_entries_rules`; (e) `payroll_records_totals` |
| G5-12 | List the functions of `financial` | No `EXECUTE` for `PUBLIC`; invoker's rights; fixed `search_path` |
| G5-84 | **D-48, the database.** As app, inside an approval: no worker on an ordinary expense entry, invoice line, timesheet entry and usage record; a worker on a direct cost's entry and line; a direct cost's entry with no reason and with another; a reason on an ordinary one; the right values (inv `INV5-08`) | `records_approved_only` for the workers, `expense_entries`' source trigger for the reasons; the right values accepted, `is_direct` set |

### 9.3 Part 5.2: approval and usage

| ID | Attack | Expected |
|---|---|---|
| G5-13 | End a shift; change the worker's rate, override and classification; approve the timesheet; change all three again (inv 7, 23) | One entry with the rate at shift end, the classification at approval, gross and UK work date; unchanged by the later changes |
| G5-14 | Two like shifts at one rate, one approved with billable time lowered, one not (D-47) | Both amounts are rate × worked time; billable seconds and the reason as approved |
| G5-15 | Approve expenses: billable, not billable, in EUR, over £500 | One entry; a `pending_inclusion` line only for billable, same amount and currency |
| G5-16 | Approve a report with two stock lines and two equipment lines after a price change since the visit, with one location override; then a report with no lines (inv 7) | Records at the price at approval and the chosen place; `applied` equals them; no entry, expense or invoice line; nothing |
| G5-17 | A quantity × unit cost, a per-hour duration × rate, and a worked time × rate, that fall exactly on half a penny; the largest quantity × unit cost | Rounded half away from zero, once; stored |
| G5-18 | Two lines overridden to an inactive and another company's location | `422 LOCATION_NOT_AVAILABLE` with both `lineNos`; submission still pending |
| G5-19 | Make a record insert, an audit append and an event write fail, for each approval type | No decision, record, audit, event or level change |
| G5-20 | Approve twice; two approvals at once (L) | One set of records; the repeat answers `applied: null` |
| G5-21 | Approve as worker, system, subscriber, script; take the port in the worker process (Gate 2) | `403`; refusal at start-up |
| G5-22 | Start with the real registry; start the Review Centre without Financial; read `index.ts`; scan importers of `priceUsage` | The port has this one provider; refused, naming `review_centre.approvalEffects`; registration and factory only; only this module |
| G5-23 | Approve a report; run the real worker; redeliver; run again | One movement and level change per stock line, one history row per equipment line, once |
| G5-24 | **Table of approvals:** read audit and events; sweep events, outbox and logs for the markers | §7 and §8 exactly; no amount, cost or free text in an event or log |
| G5-25 | Count statements for reports of 1 and of 10 lines; 1 and 10 equipment lines | The difference is 2 per added line |
| G5-68 | **D-23.** W1 has three ended shifts: two pending, one rejected. Archive W1; change the base rate; approve the first pending one, then change W1's classification. Reactivate W1 as PM (as G4-88: accept, set up the authenticator, sign in); change the rate again. Approve the second pending one; W1 corrects the rejected one; C1 approves it | Three entries, each at the rate in force when its shift ended, the first with the old classification and the later two with the new one, no `500`; the first unchanged by the return; the archive and the reactivation write no `financial` row and no event or audit entry of this module |
| G5-71 | **D-23.** W1 submits a billable expense and a report with stock and equipment lines; archive W1; C1 approves both | The expense entry, invoice line, stock and equipment records are made as for anyone, with no `500`; the worker moves the stock level; the record reads name W1, `archived: true` |
| G5-74 | **D-27.** Hours arrive late on a closed job and on a cancelled one; C1 accepts both and declines a third. Then: a late report, and P1's correction request on an accepted entry. Read the totals (from part 5.3); export before and after an acceptance, with a `periodEnd` that covers both (from 5.5) | One entry each, at the rate in force when the shift ended, job status unchanged; nothing for the declined one; the report refused, the request accepted. the job's labour total rises by the entry, for C1 and for its PM; the second export takes only the late entry, and the first and its file are unchanged |
| G5-78 | **D-35, D-36.** A billable and a non-billable late expense on a closed J1 and a cancelled J3; C1 approves the billable one, the PM the other. C1 enters again the rejected expense and report of an archived W2 on an open job, and an expense on a closed one; C2 approves. Module test: `expenseApproved` with `arrivedLate: false` and a job read answering `closed` | Entries, and a line for the billable one, on the finished jobs, status unchanged; `worker_id` W2 and `submitted_by` C1, events and usage naming W2; the module test faults and writes nothing |
| G5-83 | **D-48, the records.** (a) P1 adds a billable direct cost on J1, its reason and description each of two lines; read the totals; C1 approves. (b) C1 adds a non-billable one with no receipt. (c) C1 adds one with a receipt, then opens and approves it. (d) P1 adds one on a closed J3; C1 approves. Read records, events, audit, the payroll list (from 5.5) and the stock levels | (a) nothing before, then entry and line with no worker, `submitted_by` P1, both lines of the reason and the description, no `500`; (b) the entry is made in the transaction that enters it; (c) nothing until the approval; (d) made, the job still closed. No `PayrollRecordContributed`, timesheet or usage record, or movement; events with `workerId: null` |

### 9.4 Part 5.3: reads and figures

| ID | Attack | Expected |
|---|---|---|
| G5-26 | W1 and a portal token call every `/financial` route; sweep every worker and portal response of the app for the markers (Gate 4; inv 26) | `403` before any read; no financial value |
| G5-27 | P1 reads J2's record, totals and list; after J1 is given to P2; PM bodies (J1 with two ordinary entries of different, non-zero value, the totals included) searched for `exported`, `payrollRecordId` and the marker rates and labour values and billable adjustment reasons, after W1's classification has been changed; P1 filters by `payrollRecordId` | `404`; follows the manager; absent (D-26), with `classification` present and as frozen at approval (D-25); `403` |
| G5-28 | Seed rows in B; read every list and total as A's CEO; B's ids in every path and filter | Nothing of B; `404` |
| G5-29 | Totals of a job with all five kinds, a non-billable expense, a direct cost, a EUR billable expense, a pending submission | For C1 and for the job's PM, §4.6 exactly, the same figures; EUR apart; pending not counted; `margin` and `marginPercent` `null` with `no_invoiced_line` |
| G5-30 | **Prototype comparison:** the work of `dj-kitchen-extract-1`, entered as §1.7 (Gate 3) | 896.00, 84.00, 1200.00, 185.00; total 2365.00; recharged 185.00; no margin, with the reason. Each other difference is a row of §10 |
| G5-31 | Lists with page size 2, and with `limit=1` over rows of equal and of microsecond-different times; each filter; the request list with no `status`; counts for 1 and 50 rows | Every row once in §3.10's order and direction; `400`; equal statement counts |
| G5-32 | Usage applied, dead-lettered, altered, younger than 15 minutes, B's, old rows seeded by `decided_at`; more candidates than `limit`, a page with none unapplied among them; P1 asks | Exactly the unapplied and altered, older, of A, by following `nextCursor`; `403` |
| G5-82 | **D-50.** J1 has two ordinary entries of different value, one P1 typed, one P1 closed and one of P1's own as a worker; J4, P1's, is closed and late hours are accepted on it. C1 and P1 read both jobs' totals before and after each approval and, from 5.4, after C1 corrects P1's own. J1 passes to P2 and is closed, late hours are accepted on it, and C1 and P2 read | Every time the PM's totals equal C1's, field for field, with every entry counted and nothing listed apart for hidden ones |
| G5-61 | **Every CEO-only route as a PM.** The test holds two lists, CEO-only and CEO-or-PM, and compares them with the routes the app registers under `/financial`, so a new route fails until it is listed; then calls each CEO-only route as P1 with good input | Every route listed; `403`; no pay, classification or export id in any body |

### 9.5 Part 5.4: corrections

G4a-73 to 78 (4a §9.9) run in this part, where they stand; they are not copied here. G4a-73 and 75 to 78 need seeded correction records (§9.1), since the new key refuses an invented id.

| ID | Attack | Expected |
|---|---|---|
| G5-33 | **(a)** For each of the five record types, equipment **on a `per_hour` rate and, separately, on a `per_use` rate**: void; adjust; adjust again; void; adjust after the void (inv 2, 3, 5). **(b)** A `per_use` record voided, then reinstated by minutes alone; its minutes changed alone | (a) The request detail shows the resulting amount before approval; amounts by §3.1; statuses of §4.1; a chain of correction records in the record's detail; the original rows byte-identical throughout. (b) Voided, 0.00 and 0 minutes; reinstated, the rate; the change of minutes, 0.00 |
| G5-34 | Zero, negative or out-of-range values (worked one second above 16 hours on a shorter shift, and above its own start to end on a longer one; at each limit, and on an entry first approved longer than both, a change of rate alone, **succeeds**); a value of another type; a typed total on a timesheet; no change (stated values equal to the current ones; no value at all on anything but a timesheet); adjustment after a void with no quantity; a void with any value; void of a voided record. **D-47:** billable above the resulting worked time; worked lowered below the current billable with no billable stated; the same with both stated; billable alone lowered. **A raise (§4.7):** 8 h worked and billed raised to 10 h with no billable stated; the same raise on an entry billed 7 h; then an entry worked 8 h and billed 7 h, corrected to 7 h worked, then raised to 8 h with no billable stated, reading the request detail before approving | `400 VALIDATION_ERROR`, `422 ALREADY_VOIDED`; `422 BILLABLE_OUT_OF_RANGE` for the first two of D-47, nothing written or lowered; accepted; delta 0.00; for the raises: billable 10 h; billable 7 h; in the third the detail gives `resultingWorkedSeconds` and `resultingBillableSeconds` 28800 each, and the entry is left with both |
| G5-35 | P1 approves or rejects; P1 requests on J2, open and then closed; P1 and C1 request on a closed and a cancelled J1, P1 once with `rate`; C1 approves and rejects; P1 requests while open, the job closes (and, separately, is cancelled), C1 decides | `403`; `404`; accepted for both, whatever the state; `rate` `400`; the CEO decides each, made before or after the closing |
| G5-36 | C1's own timesheet, expense and report records (C1 and P1 were workers when their shifts were recorded and were promoted since, Phase 2; C2 approved them), with a PM's request waiting on one; P1's own timesheet on J1; a billable expense and a report that C1 entered again for an archived W2, and an expense P1 entered again (C5-21). **(i)** C2 active: C1 and P1 each request and decide on their own and on what they entered again; then C2 does. **(ii)** C2 deactivated: C1 requests on C1's re-entry; the job has an active PM throughout; C1 approves the PM's request on the **report's** record (a billable cost is the CEO's alone already and proves less) and rejects another on a re-entry of C1's; C1 requests and decides on C1's own record. **(iii)** With C2 active and then deactivated, C1 requests, approves and rejects on the **invoice line** of C1's own expense and of the one C1 entered again, and P1 asks on the line of P1's own expense and of the one P1 entered again | **(i)** `403 OWN_RECORD` for each sender's request and decision; C2 succeeds. **(ii)** C1's request on the re-entry `403`; the approval and the rejection `200`, with `onlyCeo: true`; C1's own record `403`. **(iii)** C1 `200` every time, with no `onlyCeo`; P1 `403 OWN_RECORD` |
| G5-37 | A second request while one waits; a stale `baseSequence` | `409 CORRECTION_PENDING`; `409 RECORD_CHANGED` |
| G5-38 | Resend request, approval, rejection; the request id with another value, and with another `reason`; approve a rejected one; read a decided request | `200`, nothing written, the repeated approval with the same `correction`; `resultingAmount` and `chargeAfter` `null`; `409 ID_IN_USE`; `409 ALREADY_DECIDED` |
| G5-40 | **L:** two requests; approve against approve and against reject | One wins, the other a §6.4 code; never `500` or a deadlock |
| G5-41 | Make the audit append, an event write and the correction record's insert fail | Nothing changed, the request still pending |
| G5-42 | **Table of corrections:** audit and events of request, approval, rejection, for a quantity change, a cost-only change and a timesheet | §7 and §8; `stock` set only for a changed stock quantity, signed; no reason or amount in an event |
| G5-43 | Void a timesheet approved on the wrong job; enter it by hand on the right one and approve, naming the first in `confirmedOverlaps` | Cost leaves one job; the new entry has the rate in force at the shift's end, a special rate of the second job (different from the first's) included |
| G5-44 | Totals and lists after G5-33's corrections (inv 5) | Net values everywhere |
| G5-45 | Seeded with an old `decided_at`: a dead-lettered and an altered stock correction; an applied one; a movement planted for a correction with `stock: null` | The first two and the planted one listed |
| G5-60 | With the real modules and worker: approve a report; adjust the stock record through the routes; void it; reinstate it; run the worker after each (inv `INV4a-02`) | Each step moves the level by the signed change; the level equals the sum of movements at every step; `source_correction_id` names the correction |
| G5-62 | **L:** for approve and for reject, hold the request after the request-level check; demote C1 to PM, and separately deactivate C1; release. The same for a request (UC5-04) by P1: demote P1 to worker, and separately deactivate P1 | `403`; nothing requested, decided, recorded or audited |
| G5-70 | Void entry A; enter the same hours by hand on another job (B) and approve it, naming A; request A's reinstatement. Read the request as C1 and as the PM; approve with no name, a wrong id, then B's. Also with B voided, a shift that only touches A's times, another worker's shift, and an adjustment of an entry not voided. Send an adjustment with `startedAt`, then `endedAt`; then change A's worked seconds. From 5.5: export B, then request A's reinstatement and approve it with no name (`409 OVERLAP_NOT_CONFIRMED` naming B). **Races**, each with two different acting users (one user's own lock would order them anyway) and records on two jobs: (1) two voided overlapping entries of one worker: hold C1's reinstatement of one before its commit, send C2's of the other and **require it to be seen waiting** on the worker's advisory lock, then release; (2) B pending again: hold C2's approval of it, naming A, before its commit, send C1's reinstatement of A with no name, **require it to be seen waiting** on that lock, then release | C1's detail lists B, the PM's has no such field; `409 OVERLAP_NOT_CONFIRMED` with B; `400`; approved, and the audit holds B's submission id. The other four: approved with no name. `startedAt` or `endedAt`: `400`, nothing written; after the change of seconds A's start, end and overlaps are the same. Race 1: the first is approved; the second waits, then `409 OVERLAP_NOT_CONFIRMED` naming the first. Race 2: B is approved; the reinstatement waits, then `409 OVERLAP_NOT_CONFIRMED` naming B |
| G5-72 | As G5-70, C1 entering B by hand: read the request as C1; C1 approves naming B. The same with A entered by C1. Twin: C2 reads and approves. Repeat C1's approval | C1: `confirmedOwnEntry: true` in the detail, the answer and the audit entry; C2: `false` in all three; the repeat `200`, `null` |
| G5-75 | **D-26, a PM's corrections.** J1 has an ordinary entry and one of P1's own as a worker. P1 asks to correct the hours of the ordinary one, then reads the answer, lists, request detail and record before and after C1 approves, and after C1's rate-only correction. P1 sends `rate`: the current one, then another. Then C1 corrects P1's own | No rate, value, delta or adjustment reason of an entry in any PM body outside the totals; the hours shown; both `rate` requests `400`, the same body, nothing written. In the totals, P1's figures are C1's after each correction (G5-82) |
| G5-77 | **D-39.** J1 has pending requests R1 (by its PM) and R2, a decided one, and there are pending ones on J2 and in B. C1 closes J1: naming nothing; naming R1 only; after C2 rejects R2, naming R1 and R2. Then C2 approves R1. Cancel a job with a pending request. Start with the real registry's options, no Financial module and a fake `approvalEffects` bound (else start-up names that port instead). **L:** a request held before commit while C1 closes, and a close held before a request | `409 UNFINISHED_ITEMS` with exactly R1 and R2 as `correction_request`, nothing written; the same whole list again, R1 included; closed, the gone one ignored, `job_closed` lists what was named; approved on the closed job. Cancelling asks nothing of it. The close waits and lists the new request; a request after the close is accepted. Start-up refuses, naming `review_centre.unfinishedCorrections` |
| G5-79 | **D-36, the facts.** On a billable expense P1 asks to change the description alone, C1 approves; then category and date with a new amount; then a void. A category, date or description on a timesheet, a usage record, a line or a void; an unknown category, tomorrow at UTC+14, 501 characters; as app, the same written directly, the date apart (its limit is code). From 5.5: a reason-only adjustment of an exported timesheet entry | Delta 0.00, then the new amount; every earlier value in the detail; lists show the current text; the invoice line keeps its description and amount; stock and export get nothing; the audit holds no description text; `400` each, and the database refuses the direct writes; no payroll entry, flag or list row |
| G5-80 | **A cost put back beside a second one.** W1's £400 billable expense on J1 is voided, sent again on J2 with the same date and approved. C1 reads the request to put the first back; approves with no name, a wrong id, then the second's. Also: with the second voided; with four decoys, each like the first but for one fact: worker, amount, currency, date; with a second cost approved at £380 and corrected to £400 (listed), and one approved at £400 and corrected to £380 (not); a name on the adjustment of a cost not voided. As the PM, read the request | Listed for C1, absent for the PM; `409 COST_NOT_CONFIRMED` with the second; `400`; approved, the id in the audit entry; the others approved with no name; `400` |
| G5-81 | **Hours above the shift.** W1 has a 4-hour shift corrected to 12 hours (D-33) and an 8-hour one the same day, both approved; an untouched shift with a fraction of a second; a shift with a break whose worked time was corrected to exactly its span; one with worked time above the span and billable lowered within it; read, before approval, a request that would itself take worked time above the span. Raise the worked time of an entry that overlaps another. From 5.5: the list and the export | Marked: the first, the one whose billable time is within the span but worked above it, and the last request (in the request detail, the list with its count, and the export's answer), nothing else; exported all the same, the file as before. The raised one lists its overlap with `overlapsToConfirm: false` and is approved with no name |
| G5-85 | **D-48, corrections.** C1 added a billable direct cost on J1 (P1's). **(i)** C2 active: C1 requests on it, and requests and approves on its charge; P1 requests on the entry, C1 approves it, then C2; C2 requests and approves another. **(ii)** C2 deactivated: C1 requests on the entry, and requests and approves on the charge; P1 requests on the entry, C1 approves it; on another such cost C1 rejects P1's request on the entry. **(iii)** P1 added one: P1 requests on the entry and on the charge; C1 requests and approves. **(iv)** A direct cost that P1 added is voided; P2 adds it again on J2 and C1 approves it; and W1 has an approved expense of the same amount, currency and date; C1 asks to reinstate the first and approves. Then W1's is voided and reinstated in the same way. **(v)** Run the real worker after the voids of direct costs | **(i)** `403 OWN_RECORD` for C1's request and approval on the entry; on the charge `200`; C2 succeeds. **(ii)** C1's request on the entry `403`; on the charge `200`, no `onlyCeo`; the approval and rejection of P1's `200` with `onlyCeo: true`. **(iii)** P1 `403 OWN_RECORD` twice; C1 succeeds. **(iv)** `409 COST_NOT_CONFIRMED` naming the second direct cost only; W1's is not listed, nor a direct cost for W1's. **(v)** No dead letter and no movement |
| G5-86 | **D-49, corrected apart.** A billable expense of J1. **(a)** Void the entry; reinstate it at another amount. **(b)** Adjust the line above the entry, then below; void the entry and adjust the line again; void the line alone. **(c)** With a request waiting on the line, request and approve one on the entry, then decide the line's. **(d)** With nothing waiting, P1, then P2, ask for a correction of the line | Each approval writes one correction record, for its own record; the other's rows and current amount are unchanged; every one is accepted; both wait at once and each is decided; P1's is accepted, for the CEO to approve; P2 `404` |
| G5-87 | **D-49, the warning.** A billable and a non-billable expense. Read both records, the list with `chargeDiffers=true` (C1 with and without `jobId`, the job's PM, another PM; with `type=invoice_line_item`; `limit=1`; 1 and 50 rows), the totals, the request detail and the approval's answer: at first; before and after the entry is voided; after the line is voided too; with the line's amount changed to differ, and back; after a change of text alone on a second billable cost, not voided. Then W1's £400 cost voided on J1, sent again on J2 and approved. As B's CEO | Before the void is approved: `record.charge` equal, `chargeAfter` differing, `chargeStands: true`; in the answer the differing amounts in `record.charge`. `chargeDiffers` in turn `false`, `true`, `false`, `true`, `false`, unchanged; the non-billable one `charge: null`, never listed. The filter lists exactly the records whose flag is true, once each; another PM's job `404`; the same statement count for 1 and 50; B sees nothing of A. After the £400: J1's two records listed, J1's and J2's totals both mark 400.00 to the client, nothing blocks it; voiding J1's line clears it |
| G5-88 | **D-43, one place.** Scan this module's source outside `domain/access-policy.ts` and every test file (`*.test.ts`, `*.db.test.ts`), and its migrations, for `ceo` and `pm` as string literals, a comparison on `.role` and a constant list of roles; read every constraint and trigger function of `financial` | None found |

### 9.6 Part 5.5: payroll

| ID | Attack | Expected |
|---|---|---|
| G5-46 | Entries before, inside and after the period, voided, adjusted, of an employee and a contractor, and one worker with both classes; export | All up to the end date, none voided or later; a row per worker and class; values at export |
| G5-47 | Export nothing; a period ending tomorrow or before its start; resend; the same id with other dates or figures; a count or total that is not the current one; the right count and total with the digest of another selection (one entry voided and another of the same pay approved in between; and, separately, one entry's billable time alone corrected in between); as PM | `409 NOTHING_TO_EXPORT`; `400`; `200`; `409 ID_IN_USE`; `409 RECORD_CHANGED`; `403` |
| G5-48 | **L:** two exports at once, by C1 and C2; export against a correction approval, both orders; against an approval of hours | Every entry exported at most once; no `500`. Approval first, export sent with the earlier figures: `409 RECORD_CHANGED`; with the new figures: the corrected value, and **an entry voided by that approval is not in it** (only that entry selected: `409 NOTHING_TO_EXPORT`). Export first: `409 RECORD_CHANGED`, and after a second approval with `exported: true` the correction is flagged |
| G5-49 | Shifts starting at 23:30 and 00:30 UK time, in winter and summer | The UK date of the start |
| G5-50 | Entries with a waiting request: list, export, detail | `pendingRequests` counted before and in the answer, `requestWaiting` per row; exported at present values |
| G5-51 | After an export: void, adjust, reinstate; on another worker's entry at £10.00 an hour, never corrected otherwise, raise worked time by one second (difference 0.00); on a third, lower billable time alone; export again (C5-18) | No export row changes; `payroll_record_correction_required`; the corrections list shows exported pay, pay now and the difference; after reinstating the exported value the row stays with 0.00; the one-second change is listed and flagged too; the change of billable time is neither, with no such audit entry; `correctedSinceExport` true for the first two's rows; `CorrectionApproved.payFlagged` true for the first two entries' corrections and false for the third's; none re-exported |
| G5-52 | Void an exported entry for the wrong job; enter the shift on the right one and approve, naming the first in `confirmedOverlaps`; export | The new entry is exported in full; the old one is in the corrections list |
| G5-54 | Download both classes, one with no rows; hours of 1 second and 31 days | §4.9's columns, order and formats; header only; same figures on every download |
| G5-55 | A worker name and a job title beginning `=HYPERLINK(`, `+`, `-`, `@`, tab, carriage return, line feed, `＝`, `＋`, `－`, `＠`, each also after leading spaces; a second title in the same cell beginning so; a title holding `;`; holding quotes, commas and line breaks | Each cell quoted; prefixed `'`; one record per row when parsed |
| G5-56 | Download as PM, as worker, as B's CEO; twice as C1; with the audit append failing | `403`, `403`, `404`; two files, each with a `payroll_export_downloaded` entry; `500` and no byte of file |
| G5-57 | Headers of a download; rename the worker and the job; download again; archive the worker; download again | §6.3; new names, the archived worker still named, same figures |
| G5-58 | B's rows in the not-yet-exported list, exports, corrections list and file | Nothing of B |
| G5-59 | Export 1,001 entries over 201 jobs and 201 workers; read audit; download | All exported; one `payroll_exported` with §8's values; the file holds every row and job title, no `500`. The export makes as many statements as for 2 entries; the download two more (one more chunk of names, one of titles) |
| G5-63 | **L:** the same for export (after `compare`) and for download | `403`; no export; no audit entry, no byte of file |
| G5-64 | In order, each with a new `exportId` unless it says otherwise (§4.15): (a) export with no password; (b) no code; (c) a wrong password with a good code, five times, then C1 signs in; (d) the right one while blocked; (e) after `identity clear-block` (Phase 2 UC2-18, used as in its G2-57), a recovery code, then a wrong code; (f) the owner changes the hash, and then the authenticator's `confirmed_at`, between `compare` and the unit; then, as the owner, `changes_held_until` in the future, the right password and a good code, and, once it is set in the past, the same code; (g) a stale total with a good code, then the right total with the same code; (h) a fresh code; (i) resend (h) with neither; (j) approve a correction and download with neither; (k) wrong codes until five are counted, then a good one; (l) five failed sign-ins on C2's address, then C2 exports. Then search logs, events, audit and rows for a marker password and the codes sent | (a) `403 PASSWORD_REQUIRED`; (b) `403 CODE_REQUIRED`; (c) `403 PASSWORD_INCORRECT` each, counted on C1's `reentry` count and not on `sign_in`, the code not spent; C1 signs in; (d) `429 TOO_MANY_ATTEMPTS`; (e) `403 CODE_INCORRECT`; (f) `403 PASSWORD_INCORRECT`, `403 CODE_REQUIRED`, `403 RECOVERY_WAIT`, then `201`; (g) `409 RECORD_CHANGED`, then `403 CODE_INCORRECT`; (h) `201`; (i) `200`; (j) both succeed; (k) `429 TWO_FACTOR_LOCKED`; (l) `201`. No marker or code anywhere |
| G5-66 | From a test module that requires the port too, call `prepare` and `confirm` as a PM and in a subscriber context caused by the CEO (only system work can carry causation); start the real worker registry | `HumanActorRequiredError`, the unit cannot commit and no attempt is counted; the worker starts |
| G5-67 | Start with the option unset; scan importers of the token | Start-up refuses, naming `identity.ceoReentry`; outside `identity`, only `operational` and `financial_normalization` |
| G5-69 | **D-23.** W1 has an approved entry and a rejected timesheet. Archive W1; read the not-yet-exported list and J1's totals; export. Reactivate W1 as PM; read J1's totals; export again. W1 corrects the rejected one, C1 approves it; export. Download the first export before and after | The list names W1 with the entry, `archived: true`, and `false` after the return; J1's labour cost includes it, the same after the return. The first export holds W1's entry under their name; the second is `409 NOTHING_TO_EXPORT`; the third holds only the corrected entry. The first export's rows and figures are unchanged |
| G5-73 | Through `POST /payroll/exports`, the CEO's answers beside those of a Phase 2 §4.12 route for the same fault: a wrong password; no code; a wrong code; five wrong passwords, then the right one; five wrong codes, then a good one; the password queue full (held engine) | The same status, code and sentence; `Retry-After` on both `429`s and on the `503`; never `500` or `401`; no export. What Financial receives from the port holds no hash |

### 9.7 Mutations that must turn a test red

| Change to the implementation | Red |
|---|---|
| Drop the `decided_xact` check | G5-06 |
| Drop any one `_matches_source` trigger | G5-07 |
| Take the current rate at approval | G5-13 |
| Read classification when the entry is shown | G5-13 |
| Round half to even, or sum in binary floating point | G5-17, 29 |
| Omit `consumeUsage` | G5-23 |
| Void negates the original, not the current value | G5-33 |
| Totals read `records.amount` | G5-44 |
| Leave any entry, late hours or the PM's own, out of a PM's totals | G5-82 |
| Drop the `OWN_RECORD` check | G5-36 |
| Apply the own-item rule to a CEO on a charge, lift it for a PM there, or lift it on the expense entry | G5-36, G5-85 |
| Name a role in a route or a use case instead of asking `access-policy.ts` | G5-88 |
| Give a direct cost its adder as worker, or allow no worker elsewhere | G5-83, G5-84 |
| Refuse the only CEO on their own direct cost, or let them decide while another CEO is active | G5-85 |
| Compare a reinstated direct cost with workers' costs, or with none | G5-85 |
| Skip the `baseSequence` check | G5-37 |
| A correction of a cost changes its charge, or a charge is bounded by its cost | G5-86 |
| Work out `chargeDiffers` from the first amounts, leave a void out, or give no `chargeStands` | G5-87 |
| Price a timesheet, or a correction of one, on billable time | G5-14, G5-34 |
| Lower billable time silently with worked time | G5-34 |
| Keep billable at 8 h when an 8 h/8 h entry is raised, move one that differs, or remember that a reviewer once lowered it | G5-34 |
| Flag payroll for a change of billable time alone | G5-51 |
| Apply the formula to a void | G5-33 |
| Negate the payload's quantity | G4a-73, G5-60 |
| Export only entries inside the period | G5-46 |
| Compare only the count and total of an export | G5-47 |
| Flag payroll only where the difference is not 0.00 | G5-51 |
| Reinstate a cost without asking about a second one | G5-80 |
| Mark hours above the shift by billable time, or never | G5-81 |
| Judge the only CEO as at an approval, where an active PM counts | G5-36 |
| Look up classification only for role `worker`, or react to `UserDeactivated` | G5-68 |
| List or export only `active` people | G5-69 |
| Reverse a void of hours without the overlap check or the worker lock, or leave exported entries out of it | G5-70 |
| Let `RefusedError` out of the port, or answer with a sentence of its own | G5-73 |
| Leave `confirmedOwnEntry` out, or judge only the named entries | G5-72 |
| Export without the record locks | G5-48 |
| UTC work date | G5-49 |
| Escape `=` only | G5-55 |
| Send the file before the audit commit | G5-56 |
| Drop `records_line_no_check` | G5-07 |
| Drop the deferred status check | G5-10 |
| Drop `lockAndConfirm` from a correction or payroll command | G5-62, 63 |
| Admit a PM to a CEO-only route | G5-61 |
| Refuse a record on a finished job, or leave its entries out of an export | G5-74, G5-78 |
| Refuse a PM's request on a finished job | G5-35 |
| Give a re-entry's records to the sender, or drop the `arrivedLate` check | G5-78 |
| Let the sender request, give the sender's exception while another CEO is active, refuse the only CEO, or extend it to `worker_id` | G5-36 |
| Compare only `worker_id` for `OWN_RECORD` | G5-36 |
| Leave pending requests out of `listForJob`, or list decided ones or another job's | G5-77 |
| Leave `requireUnfinishedCorrections` unset in the registry | G5-77 |
| Lose an earlier expense value, change the line's description with the expense's, audit a description's text, or flag payroll for a reason-only correction | G5-79 |
| Give a PM the CEO's type, or accept `rate` from a PM | G5-75, G5-27 |
| Leave the classification out of a PM's view, or show the profile's current one | G5-27 |
| Export without the password or code, accept a code twice, or ask on a repeat | G5-64 |
| Define the port without its roles | G5-66 |

### 9.8 Coverage

| Requirement | Rows |
|---|---|
| Roadmap gate 1 (invariants 1 to 7, 23); gate 2; gate 3; gate 4 | 06 (1, 6), 04 (2, 3), 35 (4), 44 (5), 16 (7), 13 (23); 02, 06; 30; 26 |
| `INV5-01` to `06`, `08` | 19, 20; 07; 34, 05; 11, 48; 11, 40; 26; 84 |
| Use cases 01–03; 04; 05, 06; 07; 08 | 13–20, 83; 33–37, 62; 33, 35, 38, 62; 46–48, 63, 64, 66, 67, 73; 54–57, 63 |
| D-23 | 13, 57, 68, 69, 70, 71, 72 |
| D-25, D-26 | 27, 29, 35, 75 |
| D-27 | 74 |
| D-32 | 70, 72 |
| D-33 | 34, 81 |
| D-35 | 74, 78 |
| D-36 | 35, 36, 78, 79 |
| D-39 | 77 |
| D-41 (the port; Phase 4 gates its own use) | 64, 66, 67, 73 |
| D-43 | 36, 88 |
| D-47 | 14, 33, 34, 51, 81 |
| D-48 | 83, 84, 85 |
| D-49 | 10, 36, 85, 86, 87 |
| D-50 | 29, 74, 82 |
| D-51 | 29, 30, 33, 43, 46, 47, 52, 54, 60, 64 |
| Every trigger by behaviour | 03, 04, 06, 07, 08, 10, 11 |
| Audit and events of every command | 24, 42, 51, 56, 59 |
| Company isolation in every list | 28, 58; G4a-78 |

### 9.9 Rows by part

| Part | Rows | Grow later |
|---|---|---|
| 5.1 | G5-01–12, G5-84, G5-88 | 88 (each part's files) |
| 5.2 | G5-13–25, G5-68, G5-71, G5-74, G5-78, G5-83 | 22; 74 (totals from 5.3, the request from 5.4, export from 5.5); 83 (totals from 5.3, the payroll list from 5.5) |
| 5.3 | G5-26–32, G5-61, G5-82 | 26–28, 31, 61 (correction and payroll routes); 82 (the correction, from 5.4) |
| 5.4 | G5-33–38, G5-40–45, G5-60, G5-62, G5-70, G5-72, G5-75, G5-77, G5-79–81, G5-85–87; G4a-73–78 | 70 (B already exported, from 5.5); 79 (the exported entry, from 5.5); 81 (the list and export, from 5.5) |
| 5.5 | G5-46–52, G5-54–59, G5-63, G5-64, G5-66, G5-67, G5-69, G5-73 | — |

"Grow later" rows are extended as routes arrive. G5-39 and G5-76 are dropped, and their numbers are not reused.

---

## 10. PROTOTYPE DIFFERENCES

The frontend does not change in this phase (D-13). Track F meets these.

| Prototype (`mockData.ts`, `payrollExportEngine.ts`) | Backend | Rule |
|---|---|---|
| Records made by the review screen's code | Made only inside the approval | Doctrine; D-17 |
| Labour, materials and equipment revenue from client day rates; 15% mark-up on expenses | None; recharged expenses at their amount | §1.7 |
| A non-billable expense counts as revenue | It does not | JOB |
| Margin always shown, 0% with no revenue | `null` with a reason until D-07 adds invoicing | D-51 |
| Sums with no rounding; all currencies added | Each record rounded once; GBP, others apart | §3.1, §4.6 |
| Records edited or removed | Never; void and adjustment as new rows | CORRECTION |
| Equipment cost as day rate ÷ 8 | Per hour or per use | ASSET |
| Payroll file with revenue and margin columns and a total row (every column difference: C5-06), built in the browser from current data | Columns of §4.9, from a stored export; downloads audited | D-09; C5-06 |
| Hours may be exported again for another period | An entry is exported once | `INV5-04` |
| The preview shows a row per worker, total hours and the number of workers | Entries by page, with their count and gross value; hours, workers and a row per worker are added with the screen | Track F |
| A past export shows a number, workers, hours, jobs, "downloaded" and "Mark Exported" | Period, who, when, entries and gross value; an export is exported when it is made, and each download is in the audit log; workers and hours are added with the screen | §4.9, §4.15; Track F |
| No screen for a void or an adjustment of a financial record, nor for costs whose charge differs | Routes for both | Track F designs them |
| Counts per kind of record on the finance page | Not given; the list filters by kind | Track F |

---

## 11. COMMIT PLAN

**Before any job starts:** Phases 2 to 4a are built, gated and merged into `backend` (4a from v1.0; Phase 4 with `work_of`, `arrivedLate` and `identity.ceoReentry`), and this document is approved. **The Phase 4 changes this phase starts from are an amendment job of Phase 4, merged first** (§1.5): pricing on worked time (D-47), direct costs (D-48) and the removal of `findPriceVisible` (D-50). Every commit passes `npm run check`, `npm run build` and `npm test` on its own branch. Phases 0 to 4 are built and were compared with this text on December 29, 2026; 4a's code does not exist yet. Each job first repeats §11.2's search on the merged `backend` and reports any file it must change and may not.

### 11.1 Jobs

| Job | Agent | Branch `agent/<agent>/…` | Files it may change |
|---|---|---|---|
| P | `backend-platform-engineer` | `phase-5-platform` | `drizzle.config.ts` (add `financial` to `schemaFilter`) |
| T0 | `backend-test-engineer` | `phase-5-gate-prep-0` | Earlier phases' tests under `server/tests/**` |
| G1 to G5 | `backend-test-engineer` | `phase-5-gate-1` … `-5` | `server/tests/**` |
| M1, M3, M5 | `backend-module-engineer` | `phase-5-financial-1`, `-3`, `-5` | `server/modules/financial_normalization/**` and its migrations |
| M2 | `backend-module-engineer` | `phase-5-financial-2` | The same; `server/modules/review_centre/**`; `server/modules/registry.ts`; the test files of `server/modules/inventory/**`. The two keys into `inventory` are custom SQL in its own migration (§3.1) |
| M4 | `backend-module-engineer` | `phase-5-financial-4` | `financial_normalization/**`; `inventory/**` and one new migration, as 4a §11.4; for §4.3 (`isOnlyCeoForCorrection`) and §4.16, `server/modules/review_centre/**`, `server/modules/registry.ts` and the file that declares the kinds of `UnfinishedItem` |

### 11.2 What earlier tests pin

Each row is changed by the named job **before** the commit that would break it, so that it passes both before and after.

| Test or list | Why it breaks | Change | Job |
|---|---|---|---|
| **Phase 4a:** G4a-51 to 58, 60, 70 (usage events with invented record ids) | The new keys on `stock_movements` and `asset_usage`: `23503` | Seed real records with the helper of §9.1, A's own, in one transaction with the approval. G4a-53 and 70 keep their forged field and must still dead-letter for it | T0 |
| Phase 4a: G4a-59 (no inventory subscriber in the real registry) | `consumeUsage` is set | It asserts that both processes start; G5-22 and 23 assert the subscribers | T0 |
| Phase 4a: G4a-05 and any exact list of keys on `stock_movements`, `asset_usage` | Two new keys | "At least" | T0 |
| Phase 4a: G4a-01, 02, 05 (columns, grants, checks) | Part 5.4's column, grant and checks | "At least" for that table; the Phase 5 gate pins the final list | T0 |
| Phase 4a: the test-owned module of its §9.1 | The correction subscriber: start-up refuses an unregistered type | It registers `VoidRecordCreated` and `AdjustmentRecordCreated` | T0 |
| **Phase 4:** G4-35 (no provider: `503`), any row expecting `approvalAvailable: false` or `503` for a CEO's own direct cost, and every app that builds the Review Centre with no provider of the effects port | The port is required by default: start-up refuses | They pass the factory option that leaves it optional | T0 |
| Phase 4a: G4a-49 and any app with a Review Centre and **no** effects provider | The same: the refusal must still name only what the row is about | The same option | T0 |
| **Phase 4's module tests** that build the Review Centre with no provider: `advisory`, `closure`, `issues`, `ports`, `review` (`.db.test.ts`) and `api/intake.db.test.ts` | The same | `requireApprovalEffects: false`, green before and after, so its own commit ahead of the wiring | M2 |
| The same in `server/tests`: `support/phase4/app.ts`, `intake.ts`, `review.ts` (with `effects: false` it passes no option today), `g4-900-final-lists.test.ts`, `g3-900-closing.test.ts` (G3-10) | The same | `false` | T0 |
| **Phase 3:** `g3-900-closing.test.ts` (G3-10) pins the registered modules exactly | `financial_normalization` is added | "At least", if 4a's T0b has not done it | T0 |
| **Phase 3:** `g3-204-closure-cancel.test.ts` (G3-40) pins `UNFINISHED_KINDS` exactly | Part 5.4 adds `correction_request` | "At least", in order, if 4a's T0a has not done it | T0 |
| **4a's module tests** in `server/modules/inventory/**` that record usage under invented record ids | The new keys: `23503` | Seed real records, as T0 does for the gate | M2 |
| Lists of every module's audit or event types (Phases 3 to 4a) | New types | Narrow to the own module | T0 |
| **Phase 4:** a test that lists the Review Centre's optional ports or the kinds of `UnfinishedItem` exactly (found by search) | Part 5.4 adds one of each | "At least" | T0 |
| **Phase 3 and earlier:** `migrate.db.test.ts` | `financial` must be declared | P, first | P |
| **Phase 0:** `assertGrantsIntact` (`server/tests/support/unit-helpers.ts`, run by every gate file) and G0-21 | M4b takes the worker's read of the audit log | They ask the worker for `SELECT (audit_id)` only, green before and after | G2, before M4b |
| G1-76 | Each new table needs the single-column `company_id` key | Custom SQL in the commit that creates it | M1 |
| Earlier `TRUNCATE` rows on tables `financial` references (jobs, users, submissions, items, locations, assets) | Those are referenced already, so their answers should not change | T0 confirms | T0 |
| `entry-points.db.test.ts`, `env` tests, `.env.example` | Start-up; no new variable | M2 confirms | — |

Apps that bind a fake effects port need no change: they keep `true`. M2 turns the default of Phase 4's option `requireApprovalEffects` to `true`. "The factory option" above means passing `false`, which is today's default, so T0's change is green before and after.

### 11.3 Order

**The wiring rule.** A required port with no provider, or a provided one with no requirer, stops start-up; so does a subscription to a type no module registers.

| Step | Commit | Contents | Why it stays green |
|---|---|---|---|
| 0 | P `platform: declare the financial schema` | Job P | A declared, empty schema is allowed |
| **5.1** | M1a `financial: domain and access policy` | §4.1 to 4.3, 4.6, 4.7 as pure code, unit tests | New folder |
| | M1b `financial: tables` | T5-1 to 11, grants, triggers, company keys | Not registered |
| | G1 | §9.2 | |
| | T0 | §11.2 | A seeded record works before and after |
| **5.2** | M2 `review: tests say that approval has no provider` | §11.2: `requireApprovalEffects: false` in the module tests; real records in 4a's module tests | The option exists and is `false` today; a real record works before and after |
| | M2 `financial: approval effects` | UC5-01 to 03; types; the port provided **and** required; registry line; `consumeUsage`; the two keys on `inventory` tables | **The one atomic wiring commit** |
| | G2 | §9.3 | |
| **5.3** | M3 `financial: records and totals` | Q5-01 to 03, the usage part of Q5-09; routes | Reads only |
| | G3 | §9.4 | |
| **5.4** | M4a `financial: correction types` | Correction domain; the correction audit and event types registered | Nothing records them yet |
| | M4b `inventory: stock corrections` | 4a §4.16: migration (which also takes `SELECT` on `audit.audit_entries` from `ledger_runtime` and gives it to `ledger_app`, and `SELECT (audit_id)` alone to `ledger_worker`, since an append answers the new row's id: audit entries hold prices and pay, and the worker process only writes them; Phase 0 §3.5 and its tests follow), subscriber (its payload taking `workerId: null`), `findUnappliedUsage` | Its types exist |
| | M4c `financial: corrections` | UC5-04 to 06, Q5-04, 05, the correction part of Q5-09; the Review Centre's export `isOnlyCeoForCorrection` (§1.5); §4.16: the token, the Review Centre's optional port, the kind, the binding and `requireUnfinishedCorrections: true` in the registry | Every event has its subscriber from the first one; a port and its provider arrive together |
| | G4 | §9.5, with G4a-73 to 78 | |
| **5.5** | M5 `financial: payroll` | **One commit:** the requirement of `identity.ceoReentry`, UC5-07, 08, Q5-06 to 08, `payroll_record_correction_required` | The port is provided since Phase 4 |
| | G5 | §9.6 and the final column, route and type lists | |

**Merge order:** P → M1 → G1 → T0 → M2 → G2 → M3 → G3 → M4 → G4 → M5 → G5 → phase gate and reviews. Nothing is pushed or merged without the PM. **5.2 to 5.4 should reach real use together** (§1.4).

---

## 12. QUESTIONS AND THEIR ANSWERS

"The CEO" is the CEO of the company that uses The Ledger.

### For the owner

| ID | Question | Decided |
|---|---|---|
| OQ5-01 | What does a job show before invoices exist? | Its costs and what is marked to charge the client; no margin until D-07 (D-51) |
| OQ5-02 | Expenses in other currencies | Listed beside the pound totals, never in them (D-51) |
| OQ5-03 | Does a cut of billable hours lower pay? | No. Pay follows the hours worked; billable hours are for the client (D-47) |
| OQ5-04 | May anyone correct a record from their own submission? | No (D-36); a CEO may always correct a client charge (D-49) |
| OQ5-05 | What a correction does to the stock count | It follows the records; goods really gone are written off (D-51) |
| OQ5-06 | Approved on the wrong job | Cancel and enter again; no "move" (D-51) |
| OQ5-07 | Payroll periods and late approvals | An export takes everything not yet exported up to its end date (D-51) |
| OQ5-08 | A cost with no worker's submission | Yes, as a direct cost the CEO approves or enters (D-48) |
| OQ5-09 | A corrected billable cost and its client charge | The charge does not follow; the CEO is warned (D-49) |
| OQ5-10 | May corrected worked time exceed the recorded shift? | Yes, within §4.7's ceiling; the mark looks at hours worked (D-47) |
| OQ5-21 | Password and code for a payroll export | Yes; not for corrections or downloads (D-51) |
| OQ5-22 | A pay record names no job | Accepted: every entry in it does (D-51) |
| OQ5-23 | A manager's labour total | The whole of it (D-50) |
| OQ5-24 | The pay file's columns | As §4.9; D-09 amended (D-51) |
| OQ5-25 | Void after an adjustment; when the `PayrollRecord` is made | From the current value; once, at export (D-51) |

### For the PM

OQ5-11 to 20 were decided by the PM.

| ID | Question | Decided |
|---|---|---|
| OQ5-11 | Void after an adjustment (C5-02) | Works on the current value |
| OQ5-12 | Payroll record made at export (C5-07) | Yes |
| OQ5-13 | New types `payroll_exported`, `payroll_export_downloaded`, `CorrectionRejected` (C5-19) | Add |
| OQ5-14 | Phase 4a additions for the correction movement (§4.8) | Amended (4a §4.16); built in 5.4 |
| OQ5-15 | One header table, one correction table (C5-11) | Yes |
| OQ5-16 | One export or one file per class (C5-05); revenue and margin columns (C5-06) | One action, two files; drop the two columns |
| OQ5-17 | The database does not check an approver's role (§3.9) | Left to code, as Phase 4: a trigger would read Identity's tables |
| OQ5-18 | Schema `financial`, module `financial_normalization` | As Phase 4 OQ4-23 and 4a §4.6 name it |
| OQ5-19 | One audit entry and one event per call: about 200 statements inside the approval of a 50 + 50 line report (§5.2) | Accepted for v1 |
| OQ5-20 | Who runs the check for usage never applied? (§4.8) | Phase 9, through its own system entry point run per company, alerting the operator |

Notes; nothing to decide:

- Nobody corrects their own records, except that the CEO may always correct a client charge: it is what was agreed with the client and pays nobody at the company. So in a company with one CEO, the CEO's own wrong hours and costs cannot be corrected until there is a second CEO, while their charges can. A cost the only CEO entered again for a leaver, or added as a direct cost, can be corrected only if the job's manager asks and the CEO approves; the history says there was no other CEO. Where the job has no active manager who can ask, it waits for a second CEO.
- A client charge that no longer matches its cost stays until the CEO changes it, and the warning stays while they differ, also where the CEO means it.
- Known limit: a leaver's approved expense that was put on the wrong job can be cancelled, but it cannot be entered again as their expense on the right one. It is settled outside the system.
- Hours in a pay file are taken as they stand: a shift whose cancellation is still waiting for the CEO is exported in full, and the list says that a request is waiting. A night shift belongs to the day it began.
- Putting a cancelled cost back asks the CEO about a second approved cost of the same date and amount: the same person's, or for a direct cost another direct cost. A worker's cost and a direct cost are not compared. If the second is still waiting for a decision, nothing is asked, so look for it first. Materials and equipment are not checked like this: if they were reported again meanwhile, putting the first back counts them twice.
- Once a pay file is made it cannot be unmade, and later files do not carry a later correction. A list shows each one, by worker, with the old and new pay; it is adjusted in the payroll system. An entry stays on the list even if a later change brings it back to the old figure (shown as a difference of 0.00), so that anything already adjusted can be reversed.
- Hours accepted after a job has closed are added to that job's cost, which therefore goes up, and go into the next pay file, even if their week was already paid in an earlier one. A late cost that is approved adds to the job's cost too.
- A manager does not see the rate or the value of one person's hours in the job records; they see it only on a timesheet they may check. Their job totals are whole, the same as the CEO's, so they can sometimes work out a rate from a change in them.
- The Ledger knows what was put in a file, never what was paid.
- Each pay file should be downloaded when it is made. Once a leaver's name has been removed, later downloads show "Former user". Approved hours not yet in a pay file, and late hours not yet decided, delay that removal, but not a legal erase.
- Reasons typed on corrections and direct costs can be removed from the records if a legal erase asks, but the copy in the history stays. Invoice lines already sent to a client are not changed.
- Workers and clients never see any of these figures.
