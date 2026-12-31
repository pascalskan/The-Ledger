# PHASE 4 — REVIEW CENTRE MODULE

Version: v0.15.4 — review round 2 of the amendments
Status: **APPROVED by the owner, December 30, 2026 (D-43 to D-51), PM review of the amendments running.** The plan as approved on December 28 (D-32 to D-42) is built and merged; what D-47, D-48 and D-50 change is built by §11.4 and is **not built**.
Author: `backend-architect`
Branch: `agent/backend-architect/phase-4-amend-d43`

| Version | What changed |
|---|---|
| v0.15.3 | Review round 2: the same-cost flag of a direct cost counts refused and withdrawn ones (§4.3, §4.5); what the repeat answer withholds after scope has left (§4.5a, §6.3); why `requires_ceo` is not a database check (§3.11c); G4-135, 138, 141, 144; `g4-18-intake.test.ts` in §11.4 |
| v0.15.4 | Review round 3: the roles of a direct cost come from `access-policy.ts` (§4.5a, G4-145) |
| v0.15.2 | Review round 1: a sender's exact repeat of a direct cost is answered before the scope test (§4.5a); `canWithdraw`, `canCorrect`, `canReenter` and `canDecide` for direct costs (§6.3); §11.4's commits and gate changes; G4-138, 141, 143, 144 |
| v0.15.1 | Matched to Phase 4a v1.0 and Phase 5 v1.0: D-45 asked at approval from 4a job M3 (§4.6, §4.7, UC4-08, §6.4); `isOnlyCeoForCorrection` (§4.7); how the no-provider rows run once the port is required (§9.1, G4-137) |
| v0.15.0 | D-47: gross value is rate × hours worked, never changed by billable time (§3.4, §3.11c). D-48: direct costs (§4.5a, §3.11c, UC4-18). D-50: `findPriceVisible` dropped. G4-134 to 144, G4-118 dropped, job §11.4 |
| v0.14.6 | The reviews of the whole phase: a cost sent in time and moved to its right job meets no grace period (§4.5); the closing preview shows shifts in progress (§4.9, §6.3); the chain says which entries have corrections on top (§6.3); a manager who entered a leaver's work again reads its files only while they may review it (§4.4, §4.16); an index nothing used is dropped (§3.12). Before it, from the reviews of M3d, M4a, M4b and M3e: at most 100 corrections of one item, their times and dates (§3.7a, §4.16a) |
| v0.14.5 | The only-CEO exception also where the only other CEO is the author (§4.16); its facts by set and where they are read (§4.5, §11.3); built parts of M1d struck out |
| v0.14.4 | Files: the form of the key, who uploaded, what a carried file must match (§3.9, §3.11); `issue_logs` site key; unit 1 to 20; names the built tables use |
| v0.14.3 | The only CEO decides where the job's PM no longer has the role; `ports.db.test.ts` and index names in M2a2; Phase 3 v1.1.3 and Phase 5 v0.9.3 |
| v0.14.2 | Only-CEO exception narrowed; a re-entry's files; database check on self-decision of a re-entry; finished jobs not handed over in G4-114, 118, 129; tests that merge with their job |
| v0.14.1 | A lift does not restart the warnings; M2d (Phase 3's A7) before M2b; Phase 3's jobs named A1 to A8; grace jobs route cited |
| v0.14.0 | D-32 to D-42: rule 5 gone; late costs; grace period; re-entry and `work_of`; corrections on top; closing confirms everything unfinished; serious problems block; limit lift; jobs M1d, M2a2, M3b2, M3e; G4-126 to 133 |
| v0.13.2 | Stricter database rules: a price is lowered only inside its approval, an unopened row is approved only for late hours, a correction names a rejected row of the same work, no timesheet header without its price; unanswered rules refuse to answer; a failed shift end is 500 (G4-13) |
| v0.13.1 | Exact nulls, casts and the withdraw refusal for M1b; where the ports come from and the seal of a binding's view; late overlaps name the latest row of a shift; G4-122 starts in 4.2; cost requests at closure; the owner's table reworded |
| v0.13.0 | Pass 2: late hours also name rejected and withdrawn overlaps (G4-121); gate rows G4-122 to 125; stated limits (file scanning, one account for each person, 5,000 losses, the review token); parts 4.2 and 4.3 split further; the owner's questions rewritten, with OQ4-35 |
| v0.12.0 | Tonight's jobs, against the built code: what T0 and M1c change; how `FileStorage` is wired and §6.5 in full; the platform changes of §4.17; `bigint` seconds; part 4.1 exactly (§3.11a); no rate in a shift-end refusal; built object names; G4-119, G4-120; order of work |
| v0.11.4 | From the built Phase 3: M1c adds the two port tokens in Operational (§4.8); `shiftEnded` always answers an id, by its type; `acknowledgedLosses` at most 5,000; a gate row that late hours stay `503` until Phase 5 |
| v0.11.3 | Phase 3 v1.0.7: `confirmedOverlaps` at most 5,000; **obligation:** no error or `details` of `onShiftEnded` holds a rate or value, and a call with `lateAcceptance` always answers a timesheet id, each with a gate row |
| v0.11.2 | `findPriceVisible` for Phase 5 v0.8.3 (§4.7, G4-118) |
| v0.11.1 | Cross-plan rulings: `device_id` overwritten at the end of an archive; a rejected or withdrawn report is a loss at cancellation; OQ4-01 and OQ4-07; stale text |
| v0.11 | Platform amendment: a port implementation may use ports it declares (§4.17), so a late acceptance can approve; approval refuses a `cancelled` job too |
| v0.10.1 | A PM sees a timesheet's price only if they could check it (D-26); held hours' time and placeholder agree with Phase 3 v1.0 |
| v0.10 | The owner's Phase 3 answers, D-25 to D-31: late hours, CEO-only rates, CEO-only cancellation with losses, what a PM sees; new question OQ4-34 |
| v0.9.7 | Two needs of Phase 5 v0.7.8: `findEnteredByActor`, and `confirmedOwnEntry` on a confirmed overlap (D-23) |
| v0.9.6 | Review against the built identity module: `archived` on people; archived authors' rejected work (OQ4-33); 7-day limit row; same cost from another sender; the `429` names its limit; Phase 2 v0.8.9 |
| v0.9.5 | Review round 3: warnings are worked out at the queue read; the notice table holds refusals only; wording, counts and citations |
| v0.9.4 | Review round 2: rule 5 covers every confirmed overlap; weekly warnings; what a PM sees in a notice; departures recorded in C4-33; notice unique key |
| v0.9.3 | `lockWorkerTime` and `findApprovedOverlaps` as public functions for Phase 5 (§4.7), G4-104 and G4-105 |
| v0.9.2 | Review round 1: G4-75 meets the overlap rule; the hand-entry limit and who entered; warnings for shift-only floods; full totals; G4-96, G4-101 and G4-103 |
| v0.9.1 | The PM's rulings on D-22: daily and weekly limits, lower; a warning notice above 50 items; the shift limit is Phase 3's (§4.6 there) |
| v0.9 | Submission limits (D-22, §4.15, T4-12, OQ4-31, OQ4-32, G4-93 to G4-100); archiving only stops sign-in (D-23, §4.16, G4-90 to G4-92); no time approved twice unconfirmed (§4.7, G4-101); C4-31 is now the owner's decision |
| v0.8.1 | Header names Phase 3 v0.8 and Phase 2 v0.7.2; G4-88 sends the CEO's password and code |
| v0.8 | Leavers under D-19 and Phase 2 v0.7 §4.14: C4-31, C4-32, the `submittersInReview` read, Phase 9 and Track F obligations, G4-87 to G4-89. Earlier versions are in the git history |

Every choice the sources do not settle is a question in §12, numbered `OQ4-nn`. The text describes the recommended answer. Where sources disagree, §2.3 lists the disagreement (`C4-nn`). A rule marked **own** is this specification's, not a frozen domain's.

**What this rests on.** Phases 2, 3 and 4 are built and merged into `backend`. The owner approved Phases 4a and 5 with D-43 to D-51; they are not built. Phase 3 was approved with D-25 to D-31; D-32 to D-42 add to it (§1.5). Phase 2 is approved and cited at v0.8.9. What rests on an open answer is marked `[OQ2-nn]` or `[OQ4a-nn]` (§1.6). The changes for stock and equipment rest on the Phase 4a plan. "The CEO" is the CEO of the company that uses The Ledger.

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 4)

| ID | Item |
|---|---|
| S4-01 | `review` schema: timesheet, report, expense and issue submissions, stock and equipment lines, rejection records, file references |
| S4-02 | Timesheet created when a shift ends (no standalone timesheet) |
| S4-03 | Report, expense and issue intake; offline replay is idempotent by a client-made key |
| S4-04 | Typed submissions and one review queue (D-04) |
| S4-05 | Approval authority: PM own jobs; an expense that is over £500, billable or not in GBP is CEO only (D-37) |
| S4-06 | Only an authenticated human approves; nothing automated can |
| S4-07 | Approval-effects port (D-17): approval, financial records, audit and event in one transaction |
| S4-08 | Rejection with a mandatory reason; frozen; correction by a new submission; window closes with the job, except for a cost (D-35) |
| S4-09 | Withdrawal before a reviewer opens the submission |
| S4-10 | Report approval all-or-nothing |
| S4-11 | Issue lifecycle (acknowledgement, not approval) |
| S4-12 | `ConfirmJobFinancialClosure` (CEO only), D-06 |
| S4-13 | Advisory read models, labelled advisory, with no way to approve |
| S4-14 | File upload through `FileStorage` (D-11) |
| S4-15 | Timesheet, Report, Expense, Rejection and Issue audit types; submission and issue events |
| S4-16 | The three Phase 3 ports wired, and the placeholders removed |
| S4-17 | Late costs wait for the CEO or the job's PM (D-35) |
| S4-18 | A departed worker's rejected cost or report entered again (D-36); corrections on top of decided items (D-36) |
| S4-19 | Direct costs: a CEO, or a PM on their own job, adds a cost with a reason; the CEO approves a PM's, and entering their own is the approval (D-48) |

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
| Escalating a submission to another reviewer, "needs correction" status | Prototype only (§10) |
| Any frontend change | Track F (D-13) |

### 1.3 Roadmap gate (proven in §9)

1. Invariants 8–12, 15–17, 19, 29, 30 of DOMAIN_MODEL_SUMMARY.
2. Approval by a system actor, a worker or a PM outside the job is refused.
3. Approval of an approved submission changes nothing and returns the current state.
4. A job cannot close while a submission is pending, concurrent intake included.

Doctrines verified: Approval, Review Centre protection, Audit, Job Attribution, automation never approves, worker financial invisibility.

### 1.4 What is usable when

| Stage | What works | What does not |
|---|---|---|
| Phase 4 alone | Shift ends make timesheets; intake, review, rejection, withdrawal, correction, issues, closure | **No approval** (§4.7): it answers `503 APPROVAL_UNAVAILABLE` and writes nothing, and so does a CEO's own direct cost with no receipt (§4.5a). No stock or equipment line is accepted (§4.6) |
| Phase 4 + 5 | Approval | Stock and equipment lines |
| Phase 4 + 4a + 5 | All | — |

Late hours (§4.7) cannot be accepted before Phase 5: acceptance is an approval. They wait in Operational's list.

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
| Events carry identifiers, never amounts; path parameters are UUIDs | §4.11; §6 |

**Phase 2 (identity), v0.8.9, approved:** `getUserContexts` (status, at most 200 ids a call), `platform.userAuthority.lockAndConfirm` (the acting user, `FOR NO KEY UPDATE`), `getDisplayNames`, `identity.users` with `UNIQUE (company_id, user_id)`.

**Phase 3 (operational), approved (v1.0.10) and built.** Every obligation its §1.5 puts on Phase 4, mapped:

| Obligation | Met in |
|---|---|
| Self-approval: the hand-entry author or the closer as approver | **Decided (D-32):** allowed, with a warning that is recorded (§4.3, §4.7) |
| Nobody approves their own timesheet, the CEO included | §4.3 rule 3; `submissions_self_decision_check` |
| Flag a shift ending after removal or after `completed_at` | §4.5 flags |
| Flag overlapping shifts of one worker across all jobs | §4.5 flags |
| What a PM sees of rate and value (D-26) | §4.4 |
| A rejected timesheet is corrected on a new submission; the shift is unchanged | §4.2, §4.5 |
| `lockAndConfirm(['ceo'])` before `lockForClosure`; count after it | §4.9 |
| Wire the three ports, require them, prove no placeholder remains | §4.8; gate in §9 |
| Answer `lossesForJob` with what cancelling or closing would lose | §4.8, §4.9 |
| Show that a shift starts before its assignment | §4.5 flags |
| Late hours: `onShiftEnded` with `lateAcceptance` makes the timesheet and approves it in the accept unit (D-27) | §4.7, Late hours |
| Grace period after a removal (D-34) | §4.5 |
| Limits lifted by the CEO (D-41) | §4.15 |
| Closing confirms everything unfinished (D-39); serious problems block closing and cancelling (D-40) | §4.8, §4.9 |

**Given by Phase 3.** Rows marked *new* are built by the Phase 3 jobs of §11.3, not by this module.

| Need | Why |
|---|---|
| `listManagedJobIds(uow, userId, statuses?)` | A PM's queue and lists. The queue passes `scheduled`, `active`, `pending_closure`; history passes none |
| `wasEverAssigned(uow, jobId, workerId)` | Intake refuses only a person never put on the job (`404`, §4.5) |
| *new* `getLastRemoval(uow, jobId, workerId)` → `{ removedAt, itemsUntil }` or `null` | `null` while an assignment of this worker on the job is current, or if there never was one; otherwise the latest removal. Read after `wasEverAssigned`. Sets the reviewer's flag and the grace refusal (§4.5) |
| `getJobContexts(uow, jobIds)` with title, status, `siteId`, `assignedPmId`, `completedAt` | One query per page, not one per row |
| `UNIQUE (company_id, shift_id, job_id, worker_id)` on `shifts` | The composite foreign key of §3.2 |
| Every cancellation asks `pendingSubmissions.countForJob` and `lossesForJob`, takes `acknowledgedLosses` and answers `409 UNRESOLVED_LOSSES` | §4.2 accepts expenses on a `scheduled` job (C4-04), and cancelling loses the same work as closing (§4.9) |
| *new* `operational.jobClosure`: `unfinishedForJob(uow, jobId)` → `UnfinishedItem[]` for Operational's own kinds; `shiftsInProgress(uow, jobId)` for the preview; `close(uow, jobId, notes, acknowledged)`, and `job_closed` lists them. `UnfinishedItem = { kind, id }`: one list of kinds, in Operational's exported type | §4.9 |
| *new* `pendingSubmissions.unacknowledgedSeriousIssues(uow, jobId)` → ids, a method this module implements and Operational's cancel calls | D-40 (§4.8) |
| *new* `getLimitLiftedAt(uow, userId)` → `Date` or `null` | The latest lift of an account's limits (§4.15) |
| Identity's `listActiveUsers(uow, { roles: ['ceo'], limit: 3 })` and `getUserContexts` (both built) | Whether another CEO is active; whether an author has left; whether the job's PM is still an active `pm` or `ceo` (§4.16) |
| Only the CEO cancels a job that has losses; a PM asks (D-30) | §4.9, C4-29 |

### 1.6 Open answers of earlier phases that this plan rests on

| Question | Assumed | If answered otherwise |
|---|---|---|
| OQ2-02 | **Decided (D-19):** a leaver is archived and can be reactivated on the same id (Phase 2 §4.14); a new account only after the archive ends | — |
| OQ2-27 | **Decided (D-19):** when an archive ends, Identity replaces name and address (Phase 2 §4.14). No name is copied here. Erasure is a separate Phase 9 command | — |
| OQ3-07, 08, 10, 15 to 18, 27 | **Approved as assumed (D-31):** ports, not subscribers; `completed_at`, `pm_closed`, hand entry, device times; overlapping ended shifts accepted; rates in GBP | — |
| OQ3-03, 04, 35 | **Changed by the owner:** only the CEO sets rates (D-26); late hours wait for the CEO (D-27); only the CEO cancels a job with losses, a PM asks (D-30) | — |
| OQ4a-02 | A report line may name an item or asset that is discontinued, retired or in maintenance. It is accepted and the reviewer is warned | Refuse unless it was live at the visit: the resolve methods take the shift's end time, intake refuses the line with `422 USAGE_NOT_AVAILABLE`, and a late report can be lost. The flags stay, for what goes out of use after the visit |
| OQ4a-01 | A PM sees unit costs and equipment rates, so a PM who approves a report gets them in `applied` (§4.7) | CEO only: a PM's `applied` has the locations, with `unitCost`, `costRate` and `currency` `null` |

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
| D-22 | Limits on what one account can submit (§4.15) |
| D-23 | Archiving only stops sign-in; a reactivated person may correct earlier rejections (§4.16) |
| D-25 to D-31 | The owner's Phase 3 answers: what a PM sees; only a CEO sets rates; late hours; a CEO cancels a job with losses |
| D-32 to D-42 | The owner's Phase 4 answers |
| D-43 | Who may do what, and what needs whose approval, is declared in `domain/access-policy.ts`, which `approval-policy.ts` calls; no route, repository, trigger or constraint added for D-47 or D-48 names a role |
| D-47, D-48 | Pay and cost follow the hours worked (§3.4); direct costs (§4.5a) |
| D-50 | A PM's labour total is Phase 5's and counts everything; one record's rate and value stay §4.4's |

### 2.2 Domains, architecture and code

| Source | Used for |
|---|---|
| TIMESHEET, REPORT, EXPENSE, ISSUE, REJECTION domains | Fields, lifecycles, authority, audit types |
| JOB (closure, cancellation), STOCK (usage, location), ASSET (usage), FINANCIAL_RECORD_CORRECTION | Where they touch submissions |
| DOMAIN_MODEL_SUMMARY, invariants | §4.10 |
| BACKEND_DOMAIN, SERVICE, DATA, EVENT, API, AUTH, INFRASTRUCTURE_ARCHITECTURE | Ownership, dependency direction (Operational → Review → Financial), events, permissions |
| Phase 0 §3–§4; Phase 2 §4.9–§4.10; Phase 3 v1.1.3; Phase 5 v0.9.3; `server/platform/registry`, `http/pagination.ts` | Platform rules |
| `client/src/lib/mockData.ts`, `offlineQueueStore.ts`, `reviewBatchEngine.ts` | Behaviour only. The prototype approves in the browser with no role check and calculates client prices; none of that carries over (§10) |

### 2.3 Where the sources disagree

| ID | Conflict | Treatment |
|---|---|---|
| C4-01 | ISSUE: issues have no approval and "do not enter Review Centre". REJECTION lists "Issue Logs (when review is required)"; D-04 and the roadmap put issues among the submissions and the queue; JOB's closure list names "issue log cost requests in `pending_review`" | Issues live in `review`, are **not** in the queue and are never approved or rejected. A cost request is an expense, which blocks closure (OQ4-03). An unacknowledged safety or critical problem blocks it too (D-40) |
| C4-02 | ISSUE: `resolved → closed` automatically after 7 days, and "automation may not resolve or close issues" | No job writes it. The status reads as `closed` after 7 days (OQ4-04) |
| C4-03 | REJECTION requires `submission_pending_review`, `submission_rejected`, `submission_resubmitted`; the typed domains require `<type>_…` entries for the same acts | Both are written (OQ4-14), as Phase 3 did (C3-12) |
| C4-04 | JOB: "no submissions can exist before a job is active", yet pre-active cancellation requires "no pending submissions", EXPENSE allows any assigned job, and an access problem happens before the first shift | Expenses and issues are accepted on `scheduled`; cancellation checks (OQ4-05) |
| C4-05 | REJECTION: in a correction "all fields are editable". TIMESHEET: only hours, notes and break | TIMESHEET, the more specific, is followed |
| C4-06 | TIMESHEET: `total_hours` is computed from the times, and is also what the worker edits | Computed on the original; stated by the worker on a correction, and flagged if it differs. **Decided (D-33):** up to the clocked time or 16 hours, whichever is more |
| C4-07 | EXPENSE: a missing required field is refused "at the form level"; a missing receipt is a Review Centre warning | The server accepts and flags. Only the receipt is treated so |
| C4-08 | EXPENSE: other currencies are accepted; authority is stated in pounds; TIMESHEET and rates are GBP | Accepted, CEO only. **Decided (D-37)** |
| C4-09 | EXPENSE constraint 1 asked for a current assignment; correction is open while the job is open; offline submissions must survive | **Decided (D-34), EXPENSE amended:** accepted within a grace period after a removal (§4.5) |
| C4-10 | REJECTION: after a withdrawal the submitter may make a new submission. TIMESHEET: a timesheet has a `withdrawn` status, and there is no standalone timesheet, so a withdrawn one could never be replaced | A new timesheet may be made from the same ended shift (OQ4-18) |
| C4-11 | EVENT_ARCHITECTURE: the Review Centre consumes `ShiftEnded` and `JobClosed` | Neither is subscribed: a port creates the timesheet (OQ3-07), and every intake reads the job under its lock |
| C4-12 | SERVICE_ARCHITECTURE lists `submitTimesheet()` and passes `approverId`, `reviewerId`, `ceoId` as arguments | No command creates a timesheet from a request except the correction; the person is always `ctx.actor` |
| C4-13 | REJECTION makes the reason part of the permanent audit entry; personal data should be erasable | Follow the frozen domain, as C3-13 (OQ4-15) |
| C4-14 | JOB: a closed job's issues are read-only. ISSUE: every issue needs acknowledgement | Read-only. **Decided (D-40):** a serious one is acknowledged before the job closes; the others are confirmed (D-39) |
| C4-15 | ISSUE: the CEO may reassign an issue to themselves; no audit type is named. No domain names a type for opening a submission | No reassignment command and no "opened" entry (OQ4-19, OQ4-24) |
| C4-16 | REPORT: the shift is `ended` or `submitted`. Phase 3 has no `submitted` | `ended` (OQ3-15) |
| C4-17 | STOCK: the PM "can override the location during review", while a submission is frozen | An input of approval, `stockLocations` (§4.7), passed to the effects port; no line is edited |
| C4-18 | Schema `review` (DATA_ARCHITECTURE, roadmap) and module name `review_centre` (Phase 0: "the module's schema name", with that example) | Folder and module `review_centre`, schema `review` (OQ4-23) |
| C4-19 | D-04: mixed payloads of the prototype's offline queue "are split into typed submissions at intake" | No mixed route: the client sends typed requests (OQ4-20) |
| C4-20 | TIMESHEET: "PMs may approve all timesheets on their assigned jobs"; a PM can also type the hours | **Decided (D-32):** TIMESHEET stands; a warning, recorded. No departure |
| C4-21 | The Canonical Context, which outranks the domains, lists Inventory Usage, Equipment Usage, Uploads and QA Records as submission types, and "Approve / Reject / Correct" | The domains make usage and QA observations parts of a report, and uploads parts of a submission; each still passes review with it. "Correct" is the submitter's new submission, not a reviewer's edit |
| C4-22 | API_ARCHITECTURE shows `POST /review-centre/submissions/:id/approve`; its queue note (D-04) says detail and actions use typed routes | Typed routes (§6). The queue note is the later text |
| C4-23 | API_ARCHITECTURE offers an `Idempotency-Key` header with a stored response | The client-made id is the key (§4.5), as in Phase 3. No response store |
| C4-24 | INFRASTRUCTURE_ARCHITECTURE lists a file name in stored file metadata | Not stored: it can name a person and nothing needs it (§3.9) |
| C4-25 | API_ARCHITECTURE gives "job cannot close with pending submissions" as a `422`, and example codes `CEO_APPROVAL_REQUIRED`, `SUBMISSION_ALREADY_APPROVED`, `SUBMISSION_ALREADY_WITHDRAWN` | A blocked closure is `200 blocked`, because the unit commits its audit entry (§4.9). Codes are those of §6.4; a repeat answers `200` |
| C4-26 | AUTH_ARCHITECTURE's permission matrix: a CEO and a PM do not submit timesheets, expenses, reports or issues | **A departure:** any of the three roles may send for their own shift, a job they were ever assigned to, or their own predecessor (§4.5), so that a promotion loses nothing. Nobody decides their own, but for §4.3's two exceptions. A CEO's and a PM's direct costs are the domains' own (D-48) |
| C4-27 | ISSUE constraint 1 asked for a current assignment | **Decided (D-34), ISSUE amended** (§4.5) |
| C4-28 | REJECTION, withdrawal: blocked once a reviewer has opened it; and a new submission after a withdrawal is independent of the withdrawn one | **Departures:** only an open by someone who could decide counts (§4.2). A timesheet made after a withdrawal keeps the frozen price, and it or a report must still reference a rejection that stands behind the withdrawn one (§4.5) |
| C4-29 | AUTH and, before D-30, JOB: a PM may cancel a `draft` or `scheduled` job | **Decided by the owner (D-30):** not when it has losses; the CEO does, on the PM's request (§4.9) |
| C4-30 | REPORT constraints 4 and 5, STOCK constraint 2: only active items and assets in a report. REPORT also: a report made offline must not be lost | **A departure:** intake refuses only an unknown id; the reviewer is flagged [OQ4a-02] (§4.6) |
| C4-31 | REJECTION: a deactivated submitter can make no correction, because access has gone | Holds while archived. A reactivated submitter may correct (D-23). **Decided (D-36):** the CEO or the job's PM may enter a departed worker's rejected report or cost again (§4.16) |
| C4-32 | REJECTION: a pending submission is resolved before the account is "fully archived" | Means before the archive **ends** (D-19); the account is archived at once (PM's reading, accepted) |
| C4-33 | REPORT, Offline Reliability, and TIMESHEET: work recorded offline is not lost. REJECTION: "no limit on the number of correction attempts". EXPENSE: "no time limit on resubmission" while the job is open. D-22: what one account can submit is limited | **A departure** (authority: D-22). Corrections count towards the limits, so one can be delayed; a limited item is kept on the phone (§4.15). If the job closes before it gets in, a report is lost like any unsent item and a cost waits (D-35) |
| C4-34 | Invariant 28: a closed job accepts no new submissions | **Amended by the owner:** completed hours, by the CEO's acceptance, which approves them (D-27); costs, which wait as late costs (D-35). Invariant 29 holds at the moment of closing |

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
| `submitter_id` | `uuid` | no | The sender. FK to `identity.users` |
| `shift_id` | `uuid` | yes | Set exactly for `timesheet` and `report`. FK `(company_id, shift_id, job_id, author_id)` to `operational.shifts (company_id, shift_id, job_id, worker_id)` (§1.5, §3.11b) |
| `status` | `text` | no | `pending_review` \| `approved` \| `rejected` \| `withdrawn`; default `pending_review` |
| `arrived_late` | `boolean` | no | Default false. True only for an expense whose job was `closed` or `cancelled` under the job lock at intake (D-35). Never changed (§3.11b) |
| `work_of` | `uuid` | yes | Whose work it is when the sender is not the author; a re-entry only (§4.16). Never changed |
| `author_id` | `uuid` | no | Generated, stored: `coalesce(work_of, submitter_id)` |
| `requires_ceo` | `boolean` | no | Computed once at intake (§4.3) |
| `is_direct` | `boolean` | no | Default false. True only for a direct cost (D-48, §4.5a): an expense that is nobody's work, whose `submitter_id` is who added it. Never changed |
| `rejected_submission_ref` | `uuid` | yes | FK `(company_id, submission_id)` to this table. Never itself |
| `captured_at` | `timestamptz` | yes | Device time the worker finished it |
| `offline_queued` | `boolean` | no | Default false |
| `device_id` | `text` | yes | 1–100 |
| `submitted_at` | `timestamptz` | no | Default `clock_timestamp()`; server receipt |
| `created_xact` | `xid8` | no | Default `pg_current_xact_id()`; never inserted or updated by the app (§3.11) |
| `opened_at`, `opened_by` | | yes | Set together, once (§4.2) |
| `decided_at`, `decided_by` | | yes | Set together, exactly in `approved` and `rejected`. `decided_by` is never `work_of`, and is `submitter_id` only on a re-entry by the only CEO who could decide it (§4.16), or on the approval of a direct cost by the CEO who added it (§4.3) |
| `decided_xact` | `xid8` | yes | Set by the trigger when the status becomes `approved` or `rejected` (§4.7) |
| `withdrawn_at` | `timestamptz` | yes | Set exactly in `withdrawn` |

All columns but `status`, `opened_*`, `decided_*` and `withdrawn_at` are immutable.

**The two uniqueness rules that protect money (own):**

- `submissions_live_shift_key`: unique `(company_id, submission_type, shift_id) WHERE shift_id IS NOT NULL AND status IN ('pending_review','approved')`. One shift has at most one live timesheet and one live report, so it is paid once and deducts stock once (invariant 17).
- `submissions_correction_key`: unique `(company_id, rejected_submission_ref) WHERE status <> 'withdrawn'`. A rejected submission has at most one correction that counts, so two devices cannot fork a chain. A withdrawn correction does not block the next.

### 3.3 T4-2 `review.timesheet_submissions`

PK `(company_id, submission_id)`, FK to the header. All immutable. Also `UNIQUE (company_id, submission_id, worked_seconds)`, for §3.4.

| Column | Type | Null | Rules |
|---|---|---|---|
| `worker_id` | `uuid` | no | Equals the header's `submitter_id` (kept for the overlap index) |
| `assignment_id` | `uuid` | no | From the shift |
| `started_at`, `ended_at` | `timestamptz` | no | From the shift; never edited |
| `break_minutes` | `integer` | no | ≥ 0 |
| `worked_seconds` | `bigint` | no | ≥ 1. Original: the duration **rounded up** to a whole second, less the break. Correction: as the worker states |
| `notes` | `text` | yes | The limit of `operational.shifts.notes` |
| `pm_closed` | `boolean` | no | |
| `pm_closed_by`, `pm_close_reason` | | yes | Present exactly when `pm_closed` |
| `recorded_by` | `uuid` | no | From the shift |
| `start_received_at`, `end_received_at` | `timestamptz` | no, yes | From the shift |
| `removed_at` | `timestamptz` | yes | Assignment removal, as handed over |
| `held_shift_id` | `uuid` | yes | Set exactly for hours accepted late (D-27): `heldShiftId`, which is the shift's own id (Phase 3 §4.9, §4.14). Equals `shift_id`. Unique `(company_id, held_shift_id)`. No foreign key to `held_shifts`: the one on `shift_id` is enough |
| `starts_before_assignment`, `ends_after_removal`, `ends_after_completion` | `boolean` | no | Fixed at creation (§4.5) |

**No rule on this table is stricter than the rule on `operational.shifts`** (own). A failing insert rolls back the shift end (Phase 3 §4.9), and the worker's hours would be stuck on the phone. So: a shift under one minute is stored; there is no maximum length; seconds, not minutes, so a 30-second shift is not zero.

### 3.4 T4-3 `review.timesheet_pricing`

**Everything with money about a timesheet, and nowhere else** (§4.4). PK `(company_id, submission_id)`; FK `(company_id, submission_id, worked_seconds)` to `timesheet_submissions`.

| Column | Type | Null | Rules |
|---|---|---|---|
| `worked_seconds` | `bigint` | no | A copy the foreign key keeps true, so that the checks below can see it. Immutable |
| `rate` | `numeric(10,2)` | no | > 0. Frozen (TIMESHEET constraint 5) |
| `rate_currency` | `text` | no | `GBP` (D-31) |
| `rate_source` | `text` | no | `worker_profile` \| `job_assignment_override` |
| `rate_set_by` | `uuid` | no | As handed over |
| `billable_seconds` | `bigint` | no | 1 to `worked_seconds`; starts equal |
| `gross_value` | `numeric(20,2)` | no | `round(rate × worked_seconds / 3600, 2)`, half away from zero: pay and the job's cost follow the hours worked (D-47; §12, notes) |
| `billable_adjustment_reason` | `text` | yes | 1–1000. Required exactly when `billable_seconds < worked_seconds` |

Checks: `billable_seconds <= worked_seconds`; a reason exactly when lower; `gross_value = round(rate * worked_seconds / 3600, 2)`, the expression the insert also computes it with. Only `billable_seconds` and the reason change, once, inside the approval; `gross_value` never changes. Billable time is what the client may be charged for: it changes no pay and no cost (D-47). Hours worked that are wrong are not cut there: the timesheet is rejected and corrected.

### 3.5 T4-4 to T4-7: reports

All immutable; all PK with `company_id`; all FK to the header.

| Table | Columns | Rules |
|---|---|---|
| `report_submissions` | `submission_id`, `work_summary` | 1–2000 |
| `report_stock_lines` | `submission_id`, `line_no`, `stock_item_id`, `quantity numeric(12,3)`, `unit`, `notes` | PK `(…, submission_id, line_no)`; 1–50 lines; quantity > 0; `unit` from the catalogue, never the client (§4.6), 1 to 20 characters as Phase 4a; notes ≤ 200 |
| `report_equipment_lines` | `submission_id`, `line_no`, `asset_id`, `duration_minutes`, `notes` | PK `(…, submission_id, line_no)`; 1–50; duration > 0; notes ≤ 200 |
| `report_qa_observations` | `submission_id`, `observation_no`, `observation_type`, `description` | PK `(…, submission_id, observation_no)`; 1–50; `observation_type` is `completed`, `incomplete`, `site_condition`, `client_asset`, `defect` or `safety` (REPORT_DOMAIN); description 1–500 |

The limit of 50 is own. `stock_item_id` and `asset_id` have no foreign key until Phase 4a creates the targets (§4.6).

### 3.6 T4-8 `review.expense_submissions`

| Column | Type | Null | Rules |
|---|---|---|---|
| `submission_id` | `uuid` | no | PK with `company_id` |
| `amount` | `numeric(12,2)` | no | ≥ 0.01 (invariant 19) |
| `currency` | `text` | no | Three capital letters; default `GBP` |
| `category` | `text` | no | `travel`, `accommodation`, `materials`, `tools_equipment`, `subcontractor`, `meals_subsistence`, `communication` or `other` (EXPENSE_DOMAIN) |
| `date_incurred` | `date` | no | Not after today's date at UTC+14 (own: no company time zone is stored; OQ4-22) |
| `description` | `text` | no | 1–500 |
| `billable_to_client` | `boolean` | no | Default false |
| `source_issue_id` | `uuid` | yes | FK to `issue_logs`. The key checks only that the issue exists; that it is the same job's and reported by the author is UC4-04's check |
| `assignment_removed_at` | `timestamptz` | yes | Set at intake when the author is no longer assigned (§4.5) |
| `receipt_override_reason` | `text` | yes | 1–1000. Set only at approval |
| `direct_reason` | `text` | yes | 1–1000, the text rule in lines. Why the cost was added. Present exactly when the header is `is_direct`; written once |

Whether a receipt arrived is not a column: it is read from `files` (§3.9).

### 3.7 T4-9 `review.rejections`

`submission_id` (PK with `company_id`, FK to the header), `reason` (`text NOT NULL`, 10–1000 characters after trimming, with at least one letter or number (checked by the domain); own: REJECTION asks for more than "x" or "no"), `created_at` (`timestamptz NOT NULL DEFAULT clock_timestamp()`). Who and when are on the header. Insert only.

### 3.7a T4-13 `review.item_corrections`

A correction on top (D-36): the right facts beside a decided item. Insert only. It changes no submission, decision or money.

| Column | Type | Null | Rules |
|---|---|---|---|
| `correction_id` | `uuid` | no | Made by the client. PK with `company_id` |
| `submission_id` | `uuid` | no | FK to the header |
| `correction_no` | `integer` | no | 1, 2, 3 …: the server's, one more than the last, under the header lock |
| `corrected_by` | `uuid` | no | The actor. FK to `identity.users` |
| `reason` | `text` | no | As a rejection reason (§3.7) |
| `changes` | `jsonb` | no | 1 to 50 of `{ "field", "lineNo", "previous", "value" }`, in the request's order; `lineNo` is null for a field of the item itself |
| `corrected_at` | `timestamptz` | no | Default `clock_timestamp()`; not inserted by the app |

Unique `item_corrections_sequence_key` `(company_id, submission_id, correction_no)`. Checks: `item_corrections_no_check` (`correction_no` 1 to 100); `item_corrections_reason_check` (the text rule in lines, 10 to 1000); `item_corrections_changes_check`: `CASE WHEN jsonb_typeof(changes) = 'array' THEN jsonb_array_length(changes) BETWEEN 1 AND 50 ELSE false END`. Keys: `_company_id_fkey`, `_submission_id_fkey`, `_corrected_by_fkey`. Triggers: `_no_update` (`review.refuse_update`), `_no_delete`, `_no_truncate`, and `item_corrections_insert_rule` (before insert, function `review.enforce_item_correction`): the header is `approved` or `rejected`; an `approved` one is a `report`; `corrected_by` is neither its `submitter_id` nor its `work_of`.

### 3.8 T4-10 `review.issue_logs`

| Column | Type | Null | Rules |
|---|---|---|---|
| `issue_id` | `uuid` | no | Made by the client. PK with `company_id` |
| `job_id`, `site_id` | `uuid` | no | The site is the job's, set by the server |
| `reported_by` | `uuid` | no | The sender |
| `issue_type` | `text` | no | `access`, `equipment_failure`, `asset_damage`, `scope_change`, `safety_hazard`, `materials_shortage`, `subcontractor_problem`, `client_communication` or `other` (ISSUE_DOMAIN) |
| `severity` | `text` | no | `informational`, `operational`, `safety`, `critical` |
| `title`, `description` | `text` | no | 1–100; 1–2000 |
| `cost_request` | `boolean` | no | Default false |
| `captured_at`, `offline_queued`, `device_id` | | | As in §3.2 |
| `assignment_removed_at` | `timestamptz` | yes | As in §3.6 |
| `created_at` | `timestamptz` | no | Default `clock_timestamp()` |
| `created_xact` | `xid8` | no | As in §3.2 |
| `status` | `text` | no | `open` \| `acknowledged` \| `in_progress` \| `resolved` \| `closed`; default `open` |
| `acknowledged_at`, `acknowledged_by` | | yes | Once |
| `in_progress_at`, `in_progress_by` | | yes | Once |
| `resolved_at`, `resolved_by`, `resolution_note` | | yes | Once; note ≤ 2000, optional, shown to the worker |
| `closed_at`, `closed_by`, `close_reason` | | yes | Once; reason as §3.7, required exactly for a close from `open` or `acknowledged` |

Everything above `status` is immutable.

### 3.9 T4-11 `review.files`

A file is declared **with** its submission or issue, so none is ever without an owner and a job. Its bytes may follow, or never arrive (§4.13).

| Column | Type | Null | Rules |
|---|---|---|---|
| `file_id` | `uuid` | no | Made by the client. PK with `company_id` |
| `submission_id`, `issue_id` | `uuid` | yes | Exactly one is set. FK |
| `purpose` | `text` | no | `receipt`, `report_photo`, `qa_photo`, `issue_photo`; fits the owner's type |
| `observation_no` | `integer` | yes | Exactly for `qa_photo` |
| `position` | `integer` | no | Order within owner and purpose, from 1 |
| `content_type` | `text` | no | OQ4-16 |
| `byte_size` | `integer` | no | 1 to 10,485,760 |
| `storage_key` | `text` | yes | `<company_id>/files/<uuid>`, made by the server at confirm; no upload URL is ever signed for it (§4.13). Not unique (a correction reuses it) |
| `copied_from_file_id` | `uuid` | yes | The predecessor's file a correction carries forward |
| `uploaded_by`, `created_at` | | no | `created_at` defaults to `clock_timestamp()` |
| `uploaded_at` | `timestamptz` | yes | Set once, with `storage_key`, when the object was checked. A carried file is inserted with both |
| `erased_at` | `timestamptz` | yes | No runtime grant; the later erasure command |

No file name is stored: it can hold a person's name and nothing needs it.

### 3.9a T4-12 `review.submission_limit_notices`

One row for each limit an account was refused at (§4.15). Warnings are not stored. Never updated or deleted.

| Column | Type | Null | Rules |
|---|---|---|---|
| `notice_id` | `uuid` | no | Server. PK with `company_id` |
| `account_id` | `uuid` | no | FK to `identity.users` |
| `job_id` | `uuid` | no | The job of the refused item. FK to `operational.jobs` |
| `notice_date` | `date` | no | UTC day of the refusal |
| `limit_code` | `text` | no | `items_day`, `items_week`, `job_items_day`, `job_items_week`, `files_day`, `files_week`, `bytes_day`, `bytes_week` |
| `first_hit_at` | `timestamptz` | no | Default `clock_timestamp()`; not inserted by the app |

Unique `(company_id, account_id, job_id, notice_date, limit_code)`: one row for each limit, however many refusals follow.

### 3.10 Grants

`ledger_app` only, with `SELECT` on every table and the columns below. **`ledger_worker` and `ledger_runtime` get nothing in `review`**: this phase has no subscriber. A later phase adds its own narrow read, and never of `timesheet_pricing`. Inserts name exactly the granted columns (Phase 3 §3.10).

| Table | `INSERT` columns (all with `company_id`) | `UPDATE` columns |
|---|---|---|
| `submissions` | `submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo, rejected_submission_ref, captured_at, offline_queued, device_id, arrived_late, work_of, is_direct` | `status, opened_at, opened_by, decided_at, decided_by, withdrawn_at` |
| `timesheet_submissions` | every column of §3.3 | none |
| `timesheet_pricing` | `submission_id, worked_seconds, rate, rate_currency, rate_source, rate_set_by, billable_seconds, gross_value` | `billable_seconds, billable_adjustment_reason` |
| `report_submissions`, the three line tables | every column of §3.5 | none |
| `expense_submissions` | every column of §3.6 but `receipt_override_reason` | `receipt_override_reason` |
| `rejections` | `submission_id, reason` | none |
| `item_corrections` | `correction_id, submission_id, correction_no, corrected_by, reason, changes` | none |
| `submission_limit_notices` | `notice_id, account_id, job_id, notice_date, limit_code` | none |
| `issue_logs` | `issue_id, job_id, site_id, reported_by, issue_type, severity, title, description, cost_request, captured_at, offline_queued, device_id, assignment_removed_at` | `status, acknowledged_at, acknowledged_by, in_progress_at, in_progress_by, resolved_at, resolved_by, resolution_note, closed_at, closed_by, close_reason` |
| `files` | `file_id, submission_id, issue_id, purpose, observation_no, position, content_type, byte_size, storage_key, copied_from_file_id, uploaded_by, uploaded_at` | `storage_key, uploaded_at` |

`status`, `submitted_at`, `created_xact` and every decision column cannot be inserted: a row is born `pending_review` or `open`.

### 3.11 Constraint names and triggers

Every table has `<table>_pkey`, `<table>_company_id_fkey` and `<table>_<column>_fkey` for each user column. A check breaks with `23514`, a unique key with `23505`, a foreign key with `23503`.

| Table | Further keys | Checks |
|---|---|---|
| `submissions` | `submissions_live_shift_key`, `submissions_correction_key` (both partial); `_job_id_fkey`, `_shift_id_fkey`, `_rejected_ref_fkey` | `_type_check`, `_status_check`, `_shift_check`, `_opened_check`, `_decided_check`, `_withdrawn_check`, `_self_decision_check`, `_self_open_check`, `_self_ref_check`, `_device_id_check`, `_arrived_late_check`, `_work_of_check` (§3.11b), `_direct_check` (§3.11c) |
| `timesheet_submissions` | `_submission_id_fkey` | `_worked_key`, `timesheet_submissions_held_shift_key` (`(company_id, held_shift_id)`); `_interval_check`, `_break_check` (≥ 0), `_worked_check`, `_notes_check`, `_pm_closed_check` |
| `timesheet_pricing` | `_submission_id_fkey` (three columns) | `_rate_check`, `_currency_check`, `_source_check`, `_billable_check` (1 to worked), `_gross_check` (the formula), `_reason_check` |
| report tables | `_submission_id_fkey` | `_summary_check`, `_quantity_check`, `_unit_check`, `_duration_check`, `_notes_check`, `_type_check`, `_description_check`, `_line_no_check` |
| `expense_submissions` | `_submission_id_fkey`, `_source_issue_id_fkey` | `_amount_check`, `_currency_check`, `_category_check`, `_description_check`, `_reason_check`, `_direct_reason_check` |
| `rejections` | `_submission_id_fkey` | `_reason_check` |
| `submission_limit_notices` | `submission_limit_notices_key` (the unique rule), `_job_id_fkey`, `_account_id_fkey` | `_code_check` |
| `issue_logs` | `_job_id_fkey`, `_site_id_fkey` (`(company_id, site_id)` to `operational.sites`) | `_type_check`, `_severity_check`, `_title_check`, `_description_check`, `_status_check`, `_stamps_check` (each pair together, and the pairs the status needs), `_resolution_note_check`, `_close_reason_check`, `_device_id_check` |
| `files` | `_submission_id_fkey`, `_issue_id_fkey`, `_observation_fkey` (`(company_id, submission_id, observation_no)` to `report_qa_observations`; a null number is not checked) | `_owner_check`, `_purpose_check`, `_content_type_check`, `_size_check`, `_observation_check`, `_uploaded_check` (both or neither), `_storage_key_check` (null, or `<the row's company_id>/files/<lower-case uuid>` and nothing else), `_position_check` (at least 1) |

**Triggers**, all SQLSTATE `42501`, functions with a fixed `search_path` and no `PUBLIC` execute:

| Trigger | Refuses |
|---|---|
| `<table>_no_delete`, `<table>_no_truncate` (every table) | Every delete and truncate, the owner's included |
| `<table>_no_update` on the detail, line, observation, rejection and limit notice tables | Every update, except the columns granted on `timesheet_pricing` and `expense_submissions` |
| `submissions_enforce_rules` | Any update of a row whose status is not `pending_review`; a change of an immutable column; a change of `opened_at` or `opened_by` once set; a status change outside §4.2 (a withdrawal once opened, and an approval never opened, but for late hours and direct costs as §3.11c says); on a re-entry, its sender opening or deciding it without being a CEO (§3.11b). On a change to `approved` or `rejected` it **sets** `decided_xact` |
| `timesheet_pricing_enforce_rules`, `expense_submissions_enforce_rules` | Their update unless the header is `pending_review`; any other column; **a second change, or lowered billable time whose header is not approved in the same transaction**: pricing changes only from `billable_seconds = worked_seconds` to a lower value, the override reason only from null |
| `<child>_insert_rule` on the timesheet, pricing, report, line, observation, expense and file tables | An insert unless the owning submission is `pending_review` (for an issue's photo, the issue is `open`) and its `created_xact` is the current transaction: **decided content cannot grow** |
| The same on `files`, besides | An `uploaded_by` that is not the header's `submitter_id` or the issue's `reported_by`. A file born with a `storage_key` but no `copied_from_file_id`, or the reverse. A `copied_from_file_id` on an issue's file, or one that is not an arrived file of the header's `rejected_submission_ref` with the same `storage_key`, `content_type` and `byte_size` |
| `expense_submissions_approval_pair` (deferred to commit) | An override reason on a header that is not `approved` |
| `submissions_insert_rule` | A correction of anything but a `rejected` row of the same type, author and shift that is not a direct cost (§3.11b, §3.11c) |
| `submissions_content_pair` (deferred to commit) | A timesheet header without its hours and price; a report or expense header without its row; a direct cost without its reason, a reason without the mark, a direct cost naming a source issue or a removal (§3.11b, §3.11c) |
| `submissions_rejection_pair`, `rejections_pair` (constraint triggers, deferred to commit) | A `rejected` header without its `rejections` row, and a `rejections` row whose header is not `rejected` |
| `issue_logs_enforce_rules` | A change of an immutable column or of a stamp once set; a status change outside §4.2; any update of a `closed` row |
| `files_enforce_rules` | Any change but `storage_key` and `uploaded_at` from null; that change when the submission is not `pending_review`, or the issue is `closed`. The later erasure command replaces it to set `erased_at` |

A table rule cannot see whether the header says `approved` with effects created; §4.7 carries that. Nor can `files_purpose_check` see the header's type: **the use case enforces** that a `receipt` belongs only to an expense, a photo purpose to its own owner type, and that a carried file keeps its source's purpose (§6). The issue trigger cannot see the 7 days of §4.2: the use case refuses an upload on a `resolved` issue past them.

### 3.11a Part 4.1, exactly (job M1b)

Files: `review_centre/infrastructure/schema.ts` and migrations as Phase 3 made its own (generated tables; custom SQL for keys, grants and rules). The schema gets `GRANT USAGE ON SCHEMA review TO ledger_app` and nothing for another role. Each table has `<table>_pkey` on `(company_id, submission_id)` and `<table>_company_id_fkey` to `tenant.companies`. Columns, types and nulls are those of §3.2 to §3.4 and §3.7. The "text rule" below is Operational's (`textRule` with its two forbidden character sets), copied: a module cannot import it.

| Table | Exact checks (names are `<table>_<name>`) |
|---|---|
| `submissions` | `type_check`: `submission_type IN ('timesheet','report','expense')`. `status_check`: the four states. `shift_check`: `(shift_id IS NOT NULL) = (submission_type <> 'expense')`. `opened_check`: `(opened_at IS NULL) = (opened_by IS NULL)`. `self_open_check`: `opened_by <> submitter_id` (replaced, §3.11b, §3.11c). `decided_check`: `(decided_at IS NULL) = (decided_by IS NULL) AND (decided_at IS NOT NULL) = (status IN ('approved','rejected')) AND (decided_xact IS NULL) = (decided_at IS NULL)`. `self_decision_check`: `decided_by <> submitter_id` (replaced, §3.11b, §3.11c). `withdrawn_check`: `(withdrawn_at IS NOT NULL) = (status = 'withdrawn')`. `self_ref_check`: `rejected_submission_ref <> submission_id`. `device_id_check`: text rule, 100 |
| `timesheet_submissions` | `interval_check`: `ended_at > started_at`, as `shifts_interval_check`. `break_check`: `break_minutes >= 0` **only**. `worked_check`: `worked_seconds >= 1` **only** (a correction may claim other times, OQ4-09). `notes_check`: text rule in lines, 2000. `pm_closed_check`: `pm_closed = (pm_closed_by IS NOT NULL) AND pm_closed = (pm_close_reason IS NOT NULL)` |
| `timesheet_pricing` | `rate_check`: `rate > 0 AND rate <> 'NaN'`. `currency_check`: `'GBP'` (D-31). `source_check`: the two values. `billable_check`: `billable_seconds BETWEEN 1 AND worked_seconds`. `gross_check`: `gross_value = round(rate * worked_seconds / 3600, 2)`. `reason_check`: `(billable_adjustment_reason IS NOT NULL) = (billable_seconds < worked_seconds)`, and the text rule in lines, 1000 |
| `rejections` | `reason_check`: the text rule in lines, and `length(reason) BETWEEN 10 AND 1000`. `reason` and `created_at` are `NOT NULL`: a check passes a null |

**Keys.** `submissions`: `_job_id_fkey` to `operational.jobs`; `_shift_id_fkey` `(company_id, shift_id, job_id, submitter_id)` (replaced, §3.11b: `author_id`) to `operational.shifts (company_id, shift_id, job_id, worker_id)`; `_rejected_ref_fkey` to itself; `_submitter_id_fkey`, `_opened_by_fkey`, `_decided_by_fkey` to `identity.users`; the partial unique `submissions_live_shift_key` and `_correction_key` (§3.2). `timesheet_submissions`: `_submission_id_fkey`; `_worker_id_fkey`, `_pm_closed_by_fkey`, `_recorded_by_fkey` to `identity.users`; `_worked_key` unique `(company_id, submission_id, worked_seconds)`; `_held_shift_key` unique `(company_id, held_shift_id)`. No key on `assignment_id`: the shift's key holds the row to its shift (own). `timesheet_pricing`: `_submission_id_fkey` `(company_id, submission_id, worked_seconds)` to `_worked_key`; `_rate_set_by_fkey`. `rejections`: `_submission_id_fkey`. Indexes: every row of §3.12 that names these two submission tables.

**Triggers on these four tables** (§3.11: `42501`, `SET search_path = pg_catalog`, `REVOKE EXECUTE ... FROM PUBLIC`):

| Trigger | Exactly |
|---|---|
| `<table>_no_delete` (row, before), `<table>_no_truncate` (statement) | Always refuse |
| `submissions_enforce_rules`, before update | Refuse if `OLD.status <> 'pending_review'`; if any column but `status`, `opened_at`, `opened_by`, `decided_at`, `decided_by`, `decided_xact`, `withdrawn_at` differs; if the status becomes `withdrawn` and `opened_at` is set, before or in the same update; if it becomes `approved` while `OLD.opened_at` is null and its timesheet row names no `held_shift_id`; if `opened_at` or `opened_by` was set and differs. When the status becomes `approved` or `rejected`, set `NEW.decided_xact := pg_current_xact_id()`; otherwise `decided_xact` must not differ. §3.11b adds to it, and §3.11c excepts direct costs from the two rules about opening |
| `timesheet_submissions_no_update`, `rejections_no_update` | Always refuse |
| `timesheet_pricing_enforce_rules`, before update | Refuse unless the header is `pending_review`, only the two update columns of §3.10 differ, `OLD.billable_seconds = OLD.worked_seconds` and `NEW.billable_seconds` is lower |
| `timesheet_submissions_insert_rule`, before insert | The header exists, is `pending_review`, is a `timesheet`, has `created_xact = pg_current_xact_id()`; `worker_id` equals its `submitter_id`; `held_shift_id` is null or equals its `shift_id` |
| `timesheet_pricing_insert_rule`, before insert | The header is `pending_review` and was made in this transaction |
| `submissions_insert_rule`, before insert | A `rejected_submission_ref` names a `rejected` row of the same type, submitter and shift; an expense may move to another job (§4.5). Replaced by §3.11b and §3.11c |
| `submissions_content_pair`, after insert, deferred | A `timesheet` header has its `timesheet_pricing` row, whose key implies the hours. A bare header could never be repaired. Replaced in §3.11b: all three types |
| `timesheet_pricing_approval_pair`, after update, deferred | The header is `approved`, with `decided_xact` of this transaction: billable time is lowered only inside its approval |
| `submissions_rejection_pair`, after insert or update, deferred | A `rejected` header has its `rejections` row |
| `rejections_pair`, after insert, deferred | The header is `rejected` |

**In Drizzle and the repository.** `created_xact` and `decided_xact` are a `customType` whose `dataType` is `xid8`; `created_xact` defaults to `pg_current_xact_id()`. The three seconds columns are `bigint(..., { mode: "number" })`; raw `execute` returns them as text. An insert names **only** the columns of §3.10: naming a withheld column, even with `DEFAULT`, needs its privilege (Phase 3 §3.10 shows the pattern). `gross_value` is computed in SQL with the check's own expression, the bound values cast (`::numeric`, `::bigint`), never in JavaScript.

**Times.** Device times have at most milliseconds (`parseInstant`, `operational/domain/shift.ts`), so a `Date` carries `started_at` and `ended_at` exactly and the interval cannot collapse. The received times lose microseconds; nothing here compares them.

**Prove on the database first:** `drizzle-kit generate` writes the `xid8` column and its default as intended; the four-column key to `operational.shifts` is accepted; a deferred trigger's refusal at commit rolls back the whole shift end and reaches the caller as a `500`; `ledger_app` fires the triggers without `EXECUTE`; the gross check agrees with the insert at a half penny.

**`work_of` and `arrived_late` came after part 4.1:** §3.11b.

### 3.11b Late mark, re-entry and content pairs (job M2a2)

New migrations after M2a's; no merged one is edited. **It lands before any intake is built.**

```sql
ALTER TABLE review.submissions ADD COLUMN arrived_late boolean NOT NULL DEFAULT false;
ALTER TABLE review.submissions ADD COLUMN work_of uuid;
ALTER TABLE review.submissions ADD COLUMN author_id uuid NOT NULL
  GENERATED ALWAYS AS (coalesce(work_of, submitter_id)) STORED;
ALTER TABLE review.submissions ADD CONSTRAINT submissions_work_of_fkey
  FOREIGN KEY (company_id, work_of) REFERENCES identity.users(company_id, user_id) ON DELETE RESTRICT;
ALTER TABLE review.submissions DROP CONSTRAINT submissions_shift_id_fkey;
ALTER TABLE review.submissions ADD CONSTRAINT submissions_shift_id_fkey
  FOREIGN KEY (company_id, shift_id, job_id, author_id)
  REFERENCES operational.shifts(company_id, shift_id, job_id, worker_id) ON DELETE RESTRICT;
GRANT INSERT (arrived_late, work_of) ON review.submissions TO ledger_app;
```

| Check | New text, whole |
|---|---|
| `submissions_arrived_late_check` (new) | `NOT arrived_late OR submission_type = 'expense'` |
| `submissions_work_of_check` (new) | `work_of IS NULL OR (work_of <> submitter_id AND submission_type IN ('report','expense') AND rejected_submission_ref IS NOT NULL)` |
| `submissions_self_open_check` (replaced) | `opened_by IS NULL OR (opened_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR opened_by <> submitter_id))` |
| `submissions_self_decision_check` (replaced) | `decided_by IS NULL OR (decided_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR decided_by <> submitter_id))` |

The database cannot see whether a CEO is the only active one; the domain checks that under the locks, at open and again at the decision. §3.11c replaces both self checks again.

| Function | Change (`CREATE OR REPLACE`; everything not named stays) |
|---|---|
| `review.enforce_submission_rules` | `mutable` is `'{status,opened_at,opened_by,decided_at,decided_by,decided_xact,withdrawn_at,author_id}'`. A `BEFORE` trigger does not see a generated column's new value, so without this every open and decision is refused. `author_id` cannot change anyway: both of its sources are compared |
| `review.enforce_correction_lineage` | The line `AND p.submitter_id = NEW.submitter_id` becomes `AND p.author_id = coalesce(NEW.work_of, NEW.submitter_id)`. Never `NEW.author_id` |
| `review.enforce_submission_rules`, second change | On a row with `work_of`, refuse an update that **sets** `opened_by` or `decided_by` to `submitter_id` unless `identity.user_roles` gives that user, in the row's company, the role `ceo` |

**Reading Identity's roles from a review trigger** is allowed (own): a trigger that reaches another schema is custom SQL, it writes nothing there, it runs as the caller (no `SECURITY DEFINER`), and `ledger_app` holds `SELECT` on `identity.user_roles` and `USAGE` on its schema through `ledger_runtime` (migration 0010). The function matches `company_id` itself. It sees the role, not the status, and not whether another CEO is active: those stay the domain's.

**Content pairs.** Drop the trigger `submissions_content_pair` and the function `review.enforce_timesheet_is_priced`, then:

```sql
CREATE FUNCTION review.enforce_content_written() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.submission_type = 'timesheet' AND NOT EXISTS (
      SELECT 1 FROM review.timesheet_pricing AS c
       WHERE c.company_id = NEW.company_id AND c.submission_id = NEW.submission_id) THEN
    RAISE EXCEPTION 'a timesheet needs its hours and price' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.submission_type = 'report' AND NOT EXISTS (
      SELECT 1 FROM review.report_submissions AS c
       WHERE c.company_id = NEW.company_id AND c.submission_id = NEW.submission_id) THEN
    RAISE EXCEPTION 'a report needs its content' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.submission_type = 'expense' AND NOT EXISTS (
      SELECT 1 FROM review.expense_submissions AS c
       WHERE c.company_id = NEW.company_id AND c.submission_id = NEW.submission_id) THEN
    RAISE EXCEPTION 'an expense needs its content' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION review.enforce_content_written() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER submissions_content_pair AFTER INSERT ON review.submissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION review.enforce_content_written();
```

**Indexes.** New `submissions_company_id_work_of_submitted_at_idx` `(company_id, work_of, submitted_at, submission_id) WHERE work_of IS NOT NULL`. New `submissions_company_id_job_id_late_pending_idx` `(company_id, job_id) WHERE status = 'pending_review' AND arrived_late`. `submissions_company_id_job_id_submitter_id_idx` is dropped, and `submissions_company_id_job_id_author_id_idx` `(company_id, job_id, author_id) WHERE submission_type = 'expense'` made in its place.

**Prove on the database first:** `drizzle-kit` writes the generated column (else custom SQL); the foreign key on it is accepted; a row can still be opened, approved, rejected and withdrawn.

**A database test in the module folder** proves the pairs: a report header and an expense header without their rows fail at commit, with them succeed (and G4-126).

The table of §3.7a is a later migration, in job M3e.

### 3.11c Pay by hours worked, and direct costs (D-47, D-48; job A1, §11.4)

New migrations after `0047`; no merged one is edited. Their numbers are taken when the job starts.

**Pay by hours worked (D-47).** In this order, in one migration:

```sql
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM review.timesheet_pricing
              WHERE gross_value <> round(rate * worked_seconds / 3600, 2)) THEN
    RAISE EXCEPTION 'review.timesheet_pricing holds a gross value that is not rate times hours worked';
  END IF;
END $$;
ALTER TABLE review.timesheet_pricing DROP CONSTRAINT timesheet_pricing_gross_check;
ALTER TABLE review.timesheet_pricing ADD CONSTRAINT timesheet_pricing_gross_check
  CHECK (gross_value = round(rate * worked_seconds / 3600, 2));
REVOKE UPDATE (gross_value) ON review.timesheet_pricing FROM ledger_app;
```

and `review.enforce_pricing_rules` is replaced (`CREATE OR REPLACE`, from its latest text): its list of changeable columns becomes `'{billable_seconds,billable_adjustment_reason}'`; everything else stays.

**A database that holds a lowered price stops the migration** (own: refuse, not recompute). Billable time is lowered only inside an approval, and no approval is possible before Phase 5's effects port, so no real database has such a row. One that did would have financial records holding the old figure; rewriting the frozen price would hide the difference.

**Direct costs (D-48).**

```sql
ALTER TABLE review.submissions ADD COLUMN is_direct boolean NOT NULL DEFAULT false;
ALTER TABLE review.expense_submissions ADD COLUMN direct_reason text;
GRANT INSERT (is_direct) ON review.submissions TO ledger_app;
GRANT INSERT (direct_reason) ON review.expense_submissions TO ledger_app;
```

Neither column gets an `UPDATE` grant, and both triggers that compare whole rows keep them as sent.

| Check | Text, whole |
|---|---|
| `submissions_direct_check` (new) | `NOT is_direct OR (submission_type = 'expense' AND work_of IS NULL AND rejected_submission_ref IS NULL AND NOT offline_queued AND device_id IS NULL)` |
| `expense_submissions_direct_reason_check` (new) | `direct_reason IS NULL OR` the text rule in lines, 1000 |
| `submissions_self_open_check` (replaced) | `opened_by IS NULL OR (opened_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR is_direct OR opened_by <> submitter_id))` |
| `submissions_self_decision_check` (replaced) | `decided_by IS NULL OR (decided_by IS DISTINCT FROM work_of AND (work_of IS NOT NULL OR (is_direct AND status = 'approved') OR decided_by <> submitter_id))` |

| Function (`CREATE OR REPLACE`, from its latest text) | Change |
|---|---|
| `review.enforce_submission_rules`, approval without an opening | Allowed for late hours, as before, and where `OLD.is_direct AND NEW.decided_by IS NOT DISTINCT FROM OLD.submitter_id AND OLD.created_xact = pg_catalog.pg_current_xact_id()`: only in the unit that added it |
| `review.enforce_submission_rules`, withdrawal once opened | Allowed where `OLD.is_direct AND OLD.opened_by IS NOT DISTINCT FROM OLD.submitter_id`: its sender opened it first |
| `review.enforce_correction_lineage` | The named row must also satisfy `NOT p.is_direct` |
| `review.enforce_content_written`, the expense branch | The row must also satisfy `(c.direct_reason IS NOT NULL) = NEW.is_direct AND (NOT NEW.is_direct OR (c.source_issue_id IS NULL AND c.assignment_removed_at IS NULL))` |

**What the database does not see** (stated limit, D-43): who is a CEO or manages a job. It holds that a self-opened or self-approved row is marked `is_direct`, that nothing else gains the mark, and that such a row is never self-rejected. That only a CEO approves their own, and only a manager of the job adds one, is `access-policy.ts` and the use cases. **`submissions_direct_check` does not require `requires_ceo`** (PM's ruling): who approves a direct cost may differ by company later (D-43), so it stays in the policy, and G4-138 holds it.

**Prove on the database first:** a row is added, approved unopened by its sender and given its override reason in one unit, and every deferred pair passes; the same approval in a second unit is refused.


### 3.12 Indexes and sort keys

No list sorts by a name. Every sort ends with an id.

| List | Sort | Index |
|---|---|---|
| Queue, company | `submitted_at, submission_id`, oldest first | `submissions (company_id, submitted_at, submission_id) WHERE status = 'pending_review'` |
| Queue, a PM's jobs; pending count for a job | Same | `submissions (company_id, job_id, submitted_at, submission_id) WHERE status = 'pending_review'` |
| History of a job (all statuses) | `submitted_at, submission_id`, newest first | `submissions (company_id, job_id, submitted_at, submission_id)` |
| History of the company (all statuses) | `submitted_at, submission_id`, newest first | `submissions (company_id, submitted_at, submission_id)` |
| A worker's own submissions | Same | `submissions (company_id, submitter_id, submitted_at, submission_id)` |
| Re-entries of a person's work (Q4-04) | Same | `submissions (company_id, work_of, submitted_at, submission_id) WHERE work_of IS NOT NULL` |
| By shift (latest rejected, replay) | Same | `submissions (company_id, shift_id, submission_type, submitted_at, submission_id)` |
| A chain, towards its corrections (detail, open, reject; withdrawn ones included, which `submissions_correction_key` leaves out) | — | `submissions (company_id, rejected_submission_ref)`, job M3a |
| Overlap (§4.5), a look-up | `ended_at, started_at, submission_id` | `timesheet_submissions (company_id, worker_id, ended_at, started_at, submission_id)` |
| Issues: company, job, reporter | `created_at, issue_id`, newest first | `issue_logs (company_id, created_at, issue_id)`, `(company_id, job_id, created_at, issue_id)`, `(company_id, reported_by, created_at, issue_id)` |
| Expenses of an issue | `submission_id` | `expense_submissions (company_id, source_issue_id, submission_id)` |
| Decisions of the last 30 days (Q4-10) | `decided_at` | `submissions (company_id, decided_at) WHERE decided_at IS NOT NULL` |
| An author's expenses on a job (the expense flags) | `author_id` | `submissions (company_id, job_id, author_id) WHERE submission_type = 'expense'` |
| Pending late costs (a PM's queue) | `job_id` | `submissions (company_id, job_id) WHERE status = 'pending_review' AND arrived_late` |
| Corrections on top of an item | `correction_no` | `item_corrections_sequence_key` |
| Files of an owner | `position, file_id` | `files (company_id, submission_id, position, file_id)`, `(company_id, issue_id, position, file_id)` |
| Files an account declared (§4.15) | `created_at` | `files (company_id, uploaded_by, created_at)` |
| Limit notices of the last days (§4.15), a look-up | `first_hit_at` | `submission_limit_notices (company_id, first_hit_at, notice_id)` |
| Warnings: the last 7 days (§4.15) | — | the company history and issue indexes above, by time |
| Warnings: hours a manager entered | — | the company history index, by time; no index of its own |

Rejection history follows `rejected_submission_ref`, oldest first; a chain is read by the key.

### 3.13 Personal data and erasure

| Columns | Note |
|---|---|
| `notes`, `pm_close_reason` (timesheet), `device_id` (header) | As in Phase 3 |
| `work_summary`, line `notes`, QA `description`, expense `description` | Free text; can name anyone |
| `rejections.reason`, `billable_adjustment_reason`, `receipt_override_reason`, `direct_reason`, `issue_logs.close_reason` | Also copied to the permanent audit log (C4-13; ISSUE's close entry) |
| `item_corrections.reason`, the text values in its `changes` | Free text; frozen (no update), so the erasure command treats it as the rows above |
| `issue_logs.title`, `description`, `resolution_note` | Free text; safety issues can name injured people |
| Stored file objects, **and anything left at an `incoming/` key** | Photos and receipts: faces, names, card digits, location data inside the image |

**`device_id` at the end of an archive.** `device_id` of `submissions` and `issue_logs` is a copy of the phone's, so it is also overwritten with `NULL` when an archive ends (Phase 2 §4.14), as Phase 3 §3.11 does for shifts, not only on erasure. **Phase 9 obligation:** its migration grants that one column and opens a narrow exception, to `NULL` only, in `submissions_enforce_rules` and `issue_logs_enforce_rules`; the end of the archive calls this module beside Operational (Phase 3 §1.5). Not built now.

**Frozen history against erasure.** The triggers freeze these for every role. The later erasure command (Phase 9, D-19; it does not wait for the archive to end) needs one narrow exception, in its own migration, for exactly the text columns above, `files.erased_at`, and the deletion of the stored object and of its `incoming/` key. Ids, amounts, dates, statuses and lineage are never erased. Audit copies stay. Ending an archive changes only `device_id` in `review` (above), from Phase 9. A rejected submission keeps its row: invariants 10 and 11 are about the record, and overwriting a person's details is a lawful exception; the owner is told of it (§12, notes).

---

## 4. DOMAIN MODEL

**Every command needs a signed-in person:** `actor.kind = 'user'`, no causation. No subscriber, scheduler, script or automation changes anything in this module. Authority is confirmed inside the unit with `lockAndConfirm` and checked against rows read after the locks of §4.12. The one command that another module drives is the timesheet of a shift end (§4.8), and it too runs under a person's context.

### 4.1 Aggregates and value objects

| Aggregate | Contains |
|---|---|
| `TimesheetSubmission` | header, shift facts, pricing |
| `ReportSubmission` | header, stock lines, equipment lines, QA observations, files |
| `ExpenseSubmission` | header, expense facts, receipt |
| `IssueLog` | photos |
| `Rejection` | the reason of one rejected submission |

Value objects: `SubmissionStatus`, `IssueStatus`, `Severity`, `ExpenseCategory`, `Money` (decimal text and currency), `WorkedTime` (seconds), `RejectionReason`, `SubmissionFlag`.

### 4.2 State machines

A submission: `(none) → pending_review → approved | rejected | withdrawn`. The last three are final. "Under review" is not a status: it is `opened_at` set.

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Submit a timesheet | The shift end (§4.8); a late one is approved in the same unit (§4.7) | — | `timesheet_pending_review`, `submission_pending_review` | `TimesheetSubmitted` |
| Submit a report | The worker of the shift | §4.5 | `report_submitted`, `report_pending_review`, `submission_pending_review` | `ReportSubmitted` |
| Submit an expense | Anyone ever assigned | §4.5 | `expense_submitted`, `expense_pending_review`, `submission_pending_review`; with an issue, `issue_expense_linked` | `ExpenseSubmitted` |
| Add a direct cost | A CEO; a PM who manages the job | §4.5a; a CEO's own without a receipt is approved in the same unit | `expense_submitted`, `expense_direct_cost_added`, `expense_pending_review`, `submission_pending_review` | `ExpenseSubmitted` |
| Correct or replace (any type) | The author, in any role; for a departed author's report or expense also the CEO or the job's PM (§4.16) | §4.5, Lineage | For a correction: `<type>_resubmitted`, `submission_correction_created`, `submission_resubmitted`, `submission_pending_review`, and the type's `…_pending_review`. A replacement of a withdrawn one with no rejection behind it is audited as a submission | `<Type>Resubmitted`, or `<Type>Submitted` |
| Open | A user who could decide it (§4.3 rules 1 to 4) | `pending_review`, not yet opened | none (C4-15) | none |
| Approve | §4.3 | `pending_review`, opened (not for late hours, `held_shift_id` set, nor inside the unit that adds a CEO's own direct cost, §4.5a); §4.7 | §4.7 | `<Type>Approved` |
| Reject | §4.3 | `pending_review`; reason | `<type>_rejected`, `submission_rejected` | `<Type>Rejected` |
| Withdraw | The submitter, in any role | `pending_review`, not opened; a direct cost that its own sender opened first counts as not opened | `submission_withdrawn` | `<Type>Withdrawn` |

- **Open** is its own command; no query writes. It counts only for a user who could decide the item, so a PM looking at a CEO-only expense blocks nobody. On a row that is opened or final it answers with the content and writes nothing.
- **The detail query** (`GetSubmission`) returns the content, within the read scope of §4.4, to the submitter; and to a reviewer when the row is final or opened, or when they could not decide it (§4.3: a PM and a CEO-only expense). To a possible decider of a pending, unopened row it returns the summary and `openRequired: true`, without content, files included: they call open. **One exception:** `POST /direct-costs` answers its sender with the whole detail, opened or not (§6.3); approving still needs an open.
- Approving needs an open first (`409 OPEN_REQUIRED`, §4.7). Rejecting does not. There are two exceptions, each inside the unit that makes the row: a late acceptance (§4.7) and a CEO's own direct cost with no receipt (§4.5a). No other approved row was never opened.
- A request for the state a row already has answers with the row and writes nothing: approve on `approved`, reject on `rejected` (the stored reason stands), withdraw on `withdrawn`, open on an opened row. Approve, reject or withdraw on any other final row is `409 ALREADY_DECIDED`. Withdraw on an opened row is `409 REVIEW_STARTED`, the direct cost above excepted.

An issue: `open → acknowledged → in_progress → resolved → closed`.

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Submit | Anyone ever assigned | §4.5 | `issue_submitted` | `IssueSubmitted` |
| Acknowledge | CEO; PM of the job | `open` | `issue_acknowledged` | `IssueAcknowledged` |
| Mark in progress | Same | `acknowledged` | `issue_in_progress` | `IssueInProgress` |
| Resolve | Same | `acknowledged` or `in_progress` | `issue_resolved` | `IssueResolved` |
| Close | Same | `resolved` | `issue_closed` | `IssueClosed` |
| Close as invalid or duplicate | CEO | `open` or `acknowledged`; reason | `issue_closed`, `issue_ceo_closed` (with the reason) | `IssueClosed` |

- A command whose stamp is already set answers with the row. Another impossible change is `422 INVALID_TRANSITION`.
- **Derived closure (OQ4-04):** a `resolved` issue whose `resolved_at` is more than 7 days old reads as `closed`, and its close command answers with it. Nothing is written.
- On a `closed` or `cancelled` job no issue changes (`422 JOB_NOT_OPEN`, C4-14).
- A CEO who takes an issue over simply acts on it; each act names them (OQ4-24). Issues are never approved, rejected or withdrawn. An issue never blocks a worker.

### 4.3 Authority: one function

`assertApproverAuthority`, in `domain/approval-policy.ts`, is the one function that applies these rules; who may do what, the direct cost's exception included, it takes from `access-policy.ts` (D-43). Approve, reject and open call it. A **possible decider** passes rules 1 to 4. `canDecide`, shown to a viewer, says so for a pending row; `canApprove` also needs an approval provider. The rules run in this order. **Every command keeps one order:** rule 1; scope (rule 2); "already in that state", which answers with the row; rules 3 and 4; then its other checks. So a barred PM who repeats an approval gets the row.

| # | Rule | Refusal |
|---|---|---|
| 1 | A live human user, no causation; role `ceo` or `pm`, confirmed by `lockAndConfirm` | `403` |
| 2 | Scope: a PM manages the submission's job **now** (`isJobManager`, under the job lock) | `404` |
| 3 | **Never your own submission**: neither `submitter_id` nor `work_of`, the CEO included. Two exceptions: (D-36) the sender of a re-entry who is a CEO, when nobody else could decide it (§4.16); (D-48) the sender of a direct cost who is a CEO now, who may open and approve it, **never reject it** (they withdraw it) | `403 OWN_SUBMISSION` |
| 4 | `requires_ceo` and the actor is a PM | `403 CEO_REQUIRED` |

**A manager's own entry (D-32).** A PM may decide hours they typed in or closed on their own jobs, and so may the CEO; nobody decides their own. The reviewer sees the flag `reviewer_involved`, which is in the review token, so an approval made without having been shown it is `409 CONTENT_CHANGED`. The approval entry records `approverEnteredHours` (§4.7).

**Stated limit: one account for each person.** Every "nobody decides their own" rule compares accounts. One person with two accounts could send with one and approve with the other; nothing here can tell.

**`requires_ceo`** is computed once, at intake, by one domain function. True for an expense that is billable, **or** over £500.00 (so £500.00 is a PM's and £500.01 is not), **or** not in GBP, whatever the amount (D-37), **or** corrects or re-enters a submission that required the CEO (OQ4-10), **or** is a direct cost, whatever its amount (D-48). False for timesheets and reports. It never changes: the content never changes.

**Getting under the limit.** An amount and the billable mark cannot be edited after submission. A correction of a CEO-only expense stays CEO-only, however small (REJECTION: a resubmission is reviewed by the role that had authority over the original). Two things escape a rule: splitting a cost, and withdrawing or not correcting and submitting afresh. Neither can be told apart from two real costs, so the reviewer gets the `same_day_expenses` flag (§4.5). Two flags show the reviewer both: `same_day_expenses` and `uncorrected_ceo_expense` (§4.5). **Known limits:** they look at one job only, so a cost moved to another job is not seen, and `same_day_expenses` misses a cost split over days. An expense sent afresh, not as a correction, does not inherit CEO-only. A refused or withdrawn cost can also come back as a direct cost, or the reverse; `same_day_expenses` does not look at direct costs, so there `same_cost_other_sender` does (§4.5). **Known limit:** with another amount, currency, date or job it is not seen, and a CEO's immediate one is approved before anybody is shown the flag: it is in the answer and in the `expense_approved` entry.

**When nobody at hand may decide** (the only people with authority are the submitter, for example a worker who became the only CEO). The only CEO may decide their own re-entry where §4.16 allows, and approve their own direct cost. Otherwise the exits: another CEO account (Phase 2), who decides anything they neither sent nor did the work of; for a PM-level item on an open job, another PM, once the CEO makes them the job's manager (a finished job's manager cannot be changed); or, if nobody with authority ever opened it, withdrawal. An item opened by someone who has since left cannot be withdrawn, so then only the first two remain. The pending row blocks closure until one is taken. The submitter may still correct or replace it in their new role (§4.5).

### 4.4 Who sees what; workers see no money

`domain/access-policy.ts` gives every read its scope. Outside scope is `404`.

| Actor | Submissions and issues | Money |
|---|---|---|
| CEO | All of the company | All |
| PM | Those on jobs they manage now, history included, direct costs among them; a direct cost they added themselves also by the submitter routes, after the job has left them | Expense amounts; rate and gross value only of a timesheet they could check (below, D-26); unit costs and rates of a report they approve, in that answer only [OQ4a-01] |
| Worker | Own only, whether or not still assigned; and a **rejected** re-entry of their own work (§4.16) | The amount and billable mark they typed themselves, and those of such a re-entry. **Nothing else** |

**Other PMs' jobs.** A PM now sees every client, site, job and worker (D-25), but not another PM's submissions, issues or money: those stay `404`. No `403` arises here, since the PM cannot see the row.

**When a PM sees a price** (D-26: a rate only on timesheets they check; D-32: they check the ones they made). A PM's timesheet has `pricing: null`, with no rate, source, value or adjustment reason, when either holds:

- the hours were accepted late (`held_shift_id` set): only the CEO checks them;
- it is their own, from a time as a worker (rule 3; own).

They still see the hours, the status, the flags and the content. One function in `access-policy.ts` decides it, from the header and shift facts alone, for every answer: detail, history, `open`, `approve` and `reject` (a repeat on a decided row included) and corrections. Overlap information and refusals (`CEO_REQUIRED`, `OVERLAP_NOT_CONFIRMED`) carry ids, job, times and status, never money. `findEnteredByActor` returns ids only; it feeds the two audit marks of §4.7, and Phase 5 takes no price from it.

**Stated limit (D-32, accepted):** a PM can learn the rate of a worker on their job by typing a shift for them.

**By construction**, as Phase 3 §4.4:

1. Rate, billable time, gross value and the adjustment reason exist only in `timesheet_pricing`. It has one repository. A boundary test lets only the shift-end implementation, the timesheet correction command (which copies the price; its response is the worker's type, with no money), the approval use case and the reviewer's view import it. The authority check does not. **Files** (G4-59 scans for them): the table is named only in `infrastructure/schema.ts`, `infrastructure/timesheet-repository.ts` (the inserts of a shift end and of a correction) and `infrastructure/pricing-repository.ts` (the read, and the lowering at approval); the type `PricingRepository` only in `domain/repositories.ts`, `application/review-reads.ts` (M3a), `application/timesheet-correction.ts` (M3b) and `application/approval.ts` (M3c), beside the files that put the module together. `application/late-hours.ts` (M3d) hands the repository on to the approval and reads no price itself. The advisory reads are in `application/advisory/` (M4b).
2. Worker responses have their own queries and types, never a reviewer type with fields removed, and pass a strict output schema.
3. A worker sees status, the rejection reason and whether a correction is possible. Not who decided, when, any audit data or flag (REJECTION, Visibility). Not the receipt override reason.
4. A schema test lists every column of `review` and fails on a new one that is not listed.
5. Events and logs carry no amount and no free text.
6. The unit costs and rates of a report's `applied` (§4.7) pass through to the approver's response. This module stores, logs and publishes none of them.

### 4.5 Intake

**Order inside the unit:** (1) `lockAndConfirm` with any of the three roles: what admits a sender is their own shift, their assignment or their own predecessor, so a promotion strands no hours and no cost; (2) the job `S`; (3) has the sender a right to know the job or shift (below; for a re-entry, §4.16)? if not, `404`; (4) read the id in a new statement: if found, the replay rule, and stop; (4a) the grace period (below); (5) job state; (6) assignment, shift and lineage rules; (6a) the submission limits (§4.15); (7) `INSERT … ON CONFLICT DO NOTHING` on the header; (8) if nothing was inserted, read again and apply (4), else name the uniqueness rule that refused; (9) details, audit, event.

**Job state** at intake:

| Job | Expense, issue | Report | Correction |
|---|---|---|---|
| `draft` | `422 JOB_NOT_ACTIVE` | — | — |
| `scheduled` | accepted (OQ4-05) | — (a shift makes a job active) | accepted |
| `active`, `pending_closure` | accepted | accepted | accepted |
| `closed`, `cancelled` | Expense: **accepted as a late cost** (`arrived_late`, D-35). Issue: `422 JOB_NOT_OPEN` | `422 JOB_NOT_OPEN` | Expense: accepted as a late cost, on the job the new row names. Report and timesheet: `422 JOB_NOT_OPEN` (invariant 30). Late **hours** are not intake: §4.7 |

**Assignment.** An original expense or issue (a direct cost is neither here: §4.5a) needs one thing: the sender has been assigned to the job at some time (`wasEverAssigned`; else `404`). It is then accepted, whatever the device says about time, unless the grace period is over. Every new expense or issue row, **corrections included**, sets `assignment_removed_at` afresh from `getLastRemoval` of the author: if they are not assigned now, `removedAt` is stored, and the reviewer sees the warning flag `assignment_ended` with that time beside `captured_at` ("not given" if absent). No test uses `captured_at`: a phone with a wrong clock must not lose a real cost (C4-09). A report needs no assignment test: the ended shift of the sender is the proof. A correction needs no assignment test, except onto another job.

**Grace period (D-34).** Set at the removal, in Operational: 0 to 30 days of 24 hours, 3 by default, never changed. A **first-time** expense or issue is `422 GRACE_PERIOD_ENDED` when the database clock is past the `itemsUntil` of `getLastRemoval`; `null` (assigned now, or never removed) sets no limit, and the latest removal counts. The server's arrival time counts, never the phone's. It comes after the replay answer and before the job's state, so it holds for a late cost too. Not refused: a correction of a rejected expense that stays on its job, a re-entry, a report, hours, a file of an item already stored. A correction moved to another job is first-time for that job, unless the first submission of its chain arrived by that job's `itemsUntil`: a cost sent in time and rejected for being on the wrong job can still reach the right one. Closing, cancelling and completing a job set no removal, so they start no grace period. The worker's list of jobs still inside a grace period is Operational's `GET /workers/me/grace-jobs` (`jobId, title, itemsUntil`; Phase 3 v1.1.3 §6.2, Q3-25); **Track F** offers those jobs in the forms for a new cost or problem. Phase 3's job A4 builds the period and the route, before M2b (§11.3).

**Stated limits.** On an open job the way out after a refusal is to assign the worker again (a `pending_closure` job refuses that: reopen it first); on a finished job there is none. A worker who withdraws an expense after the grace period cannot send it again (**Track F** warns). A rejected cost can be corrected at any time, also onto another job if it was first sent in time, so an old one may arrive long after the period; it is flagged and waits for a decision like any other. A worker still assigned when a job closes may send late costs without a time limit; each waits for a decision.

**Submission keys.** The client makes the id before it first queues the item and keeps it through every retry. Ids are one space for the three types.

| A request with a known id | Answer |
|---|---|
| Same sender and same content | `200`, the stored row, whatever its state now; nothing written |
| Same sender, any content differs | `409 SUBMISSION_KEY_REUSED`; the stored row stands |
| Another user's id | `409 SUBMISSION_KEY_REUSED`; says nothing about the row |
| A direct cost's id sent to `POST /me/expenses`, or a worker-route cost's id sent to `POST /direct-costs`, by its own sender, who passes that route's own tests first | `409 SUBMISSION_KEY_REUSED` |

"Content" is what the client chose and the server stores: type, job, shift, referenced rejection, every field, every line and observation, the source issue, each file's id, purpose, type and size, and its `copiedFromFileId`. Not `captured_at`, `offline_queued` or `device_id`, which a retry may change. Columns are compared; no fingerprint is stored. The repeat is answered **before** the job's state, so a lost reply never turns into `JOB_NOT_OPEN` for something saved. Issues use the same table with `issue_id`.

**A refused item stays on the phone.** Codes are fixed so the app can tell these apart:

| Retry later unchanged | Needs the worker to act | Cannot be recorded: speak to your manager |
|---|---|---|
| `SUBMISSION_LIMIT_REACHED` (not before `Retry-After`), `SHIFT_NOT_FOUND` (the shift end has not arrived; also another worker's shift), `SHIFT_NOT_ENDED`, `ISSUE_NOT_FOUND` (the linked issue has not arrived) | `REPORT_EXISTS`, `TIMESHEET_EXISTS`, `CORRECTION_EXISTS`, `CORRECTION_REQUIRED`, `HOURS_ABOVE_LIMIT`, `SUBMISSION_KEY_REUSED`, `JOB_NOT_ACTIVE`, `USAGE_NOT_AVAILABLE`, `CORRECTION_NOT_ALLOWED`, `FILE_ID_IN_USE`, and any other `400`, `403` or `404` | `JOB_NOT_OPEN` (never for an expense), `GRACE_PERIOD_ENDED`: the app keeps the item and tells the worker to speak to their manager |

**A dependent item waits for what it depends on.** "Retry later" is never for ever.

- **Report and its shift.** The report is sent **as soon as the server holds that `shiftId` as ended**, whoever ended it: the app's own end was accepted, it got `SHIFT_ALREADY_ENDED`, or "my shifts" shows it ended. Until then it waits, also while the server still holds the shift in progress. A shift that Operational holds as late (D-27) is on a finished job, so its report cannot be recorded: the app keeps it and tells the worker, as for `JOB_NOT_OPEN`. Only a shift that the server does not hold, and has refused for good, stops the report, which is then shown with the shift as needing action. If a PM enters that shift by hand, it has a new `shiftId`; the report was never stored, so the app may send it, with the same `submissionId`, against the new shift.
- **Expense and its issue.** The expense waits for its issue. If the issue is refused for good, the app offers to send the cost without the link. The id was never stored, so the changed content is accepted.
- **A promoted worker's unsent shift end** is refused: the shift routes are for workers (Phase 3). Someone else closes the shift or enters it.

**What can never be recorded** (own):

- a report or an issue still on a phone when the job is closed or cancelled. A cost is **not** lost: it waits as a late cost (D-35). A whole shift is not either: Operational holds it for the CEO (D-27);
- a first-time cost or issue that arrives after the grace period (D-34);
- a first-time cost on the phone of someone archived and not reactivated: they cannot sign in.

**An ended account** (D-19). A returner then has a new account and cannot send the old one's shift items or corrections. **Track F obligation:** a report queued by an ended account is final in the app, not "retry later", although the server answers `SHIFT_NOT_FOUND`.

**Lineage and replacement.**

- **Timesheet and report.** The new row's `rejected_submission_ref` is the **latest rejected** submission of that type for the shift, or empty if there is none. The client must send exactly that (`422 CORRECTION_REQUIRED` names it). A live row already there: `409 TIMESHEET_EXISTS` or `REPORT_EXISTS`.
- **Timesheet.** Made again only by the correction command, from the shift's latest submission, which must be `rejected` or `withdrawn` (C4-10). The server copies every shift fact, the flags and the **whole price** (rate, currency, source, setter) from that row, and never resolves a rate again (OQ4-08). The worker states only worked time, break and notes. Worked time may differ from the shift, above it included; then `hours_differ` shows. `billable_seconds` starts equal to it. **Ceiling (D-33), checked by the correction command:** at most the greater of the clocked time (the shift's own worked time) and 57,600 seconds (16 hours), else `422 HOURS_ABOVE_LIMIT` with `details.maxSeconds`. More than that is a manager's hand entry.
- **Expense.** The reference is chosen by the worker: an own, rejected expense with no counting correction (`409 CORRECTION_EXISTS`). Every field may change, the job included. Only the state of the job the **new** row names counts (own): finished, the row is a late cost; open, an ordinary one, even if the rejected row's job is finished. A correction onto another job also needs `wasEverAssigned` for that job, takes its flag from it, and is first-time for its grace period unless its chain began in time (above).
- **Report.** Every field may change; shift and job stay.
- **A direct cost is never corrected or re-entered** (§4.5a): it is added again, with no reference. A reference to one is `422 CORRECTION_NOT_ALLOWED` for its sender and for a manager who could enter it again, right after the job locks and **before any assignment test** (its sender need never have been assigned); to anyone else it is answered as an unknown one.
- A correction may carry a file forward (§4.13). There is no fixed number of corrections for an item; each one counts towards §4.15. An archived worker can make none; the CEO or the job's PM may enter their report or cost again (§4.16). A reactivated one can, on the same id, in whatever role they return with (C4-31). While archived, for hours, a PM's hand entry makes a new shift and timesheet, flagged `overlap`.

**Flags.** Information for the reviewer; none refuses anything.

| Flag | On | Rule | Stored or computed |
|---|---|---|---|
| `starts_before_assignment` | timesheet | `started_at < assigned_at`, compared and stored to the millisecond, like the other two and `removed_at` | stored at creation |
| `ends_after_removal` | timesheet | removed, and `ended_at > removed_at` | stored |
| `ends_after_completion` | timesheet | `ended_at > completed_at` as read at creation (reopening clears it) | stored |
| `under_one_minute` | timesheet | times less than 60 s apart | computed |
| `overlap` | timesheet | another shift of this worker, on **any** job, that has a timesheet in any state, whose times intersect | computed. Where the other shift has several timesheets, the latest by `submitted_at, submission_id` gives the status and id, here and in the review token. Inside the viewer's scope, its id too; outside, only `jobId`, times, status and manager, plus the id if it is approved (§4.7) |
| `hours_differ` | timesheet | worked time **or break** differs from the shift's **first** timesheet, the one made at shift end; never compared with the same row | computed |
| `manual_entry`, `pm_closed`, `offline` | timesheet and others | from the stored facts | computed |
| `late_hours` | timesheet | `held_shift_id` is set: accepted by the CEO after the job closed or was cancelled | stored |
| `reviewer_involved` | timesheet | the viewer typed in another person's hours (`recorded_by`) or closed the shift (`pm_closed_by`) | computed per viewer |
| `arrived_late` | expense | `arrived_late` is set | stored |
| `entered_for` | report, expense | `work_of` is set; the detail names that person | stored |
| `receipt_missing` | expense | amount over 25.00 and no arrived receipt (25.00 needs none; any currency by number) | computed |
| `files_missing` | report, issue | a declared file has not arrived. Once the item is decided, or the issue closed, it never will | computed |
| `assignment_ended` | expense, issue | `assignment_removed_at` is set | stored |
| `same_day_expenses` | expense | another expense of this author on the job with the same `date_incurred`, **in any status**; each with its status and `requiresCeo`. Neither of the two a direct cost | computed |
| `same_cost_other_sender` | expense | **another** author's `pending_review` or `approved` expense on the job with the same `date_incurred`, amount and currency (a colleague sends it, then the returned author corrects the original). Where either of the two is a direct cost, the author is not asked and **`rejected` and `withdrawn` ones are listed too**, each with its status: a cost added twice, added and also sent in, or refused or withdrawn and then added or sent again the other way, is flagged | computed |
| `uncorrected_ceo_expense` | expense | this author has another expense on this job that required the CEO, is `rejected` or `withdrawn`, and has no counting correction **on this job** (one moved to another job for a token amount would otherwise hide a cost sent afresh here). A withdrawn correction also counts as corrected when another counting correction of the same rejected expense, on this job, requires the CEO (it was withdrawn and sent again). Neither of the two a direct cost | computed |
| `resubmission` | all | has a reference; the chain is shown | computed |
| `item_discontinued` | report | a stock line's item is `discontinued` | computed, detail only |
| `asset_retired` | report | an equipment line's asset is `retired` | computed, detail only |
| `asset_in_maintenance` | report | the asset is in `maintenance` | computed, detail only |
| `asset_not_assigned` | report | no assignment of the asset to this job, this worker or the job's site is open now or overlapped the shift, and it is assigned nowhere else | computed, detail only |
| `asset_elsewhere` | report | the same, but it is assigned elsewhere now (Phase 4a §4.6). **No job, site or holder is shown**: the answer carries none | computed, detail only |

**Author** means `author_id`: `work_of` where set, else the sender.

**The last five** come from `describeUsage` (§4.6), whose `workerId` is the author. Each states the stock or equipment lines it applies to. A status flag and an assignment flag are independent: a retired asset that nobody holds has both. **They are on the report's detail and in its token only.** The queue and the advisory read models do not carry them.

**Read by set.** For a page, each flag is one query for the whole page, never one for each row. So are `canDecide` in the queue (the managers from `getJobContexts`; for a CEO's own re-entry, the active CEOs once and the managers' status and role by `getUserContexts`), `reviewer_involved` (the hours facts) and `canCorrect` in My submissions (job states, live rows and corrections).

### 4.5a Direct costs (D-48)

A cost a CEO or PM adds to a job without a worker sending anything. It is a `submissions` row of type `expense` with `is_direct` set and a `direct_reason`; `submitter_id` is who added it; it has no worker, `work_of` included. It is approved like any cost, creates one expense entry (and one client charge if billable), and never pay, hours or stock.

**Its own command and route**, `POST /api/v1/review-centre/direct-costs` (§6.2). It never passes the worker's intake, and `POST /me/expenses` cannot set the mark or the reason. The body is an expense's fields without `rejectedSubmissionRef`, `sourceIssueId`, `offlineQueued` and `deviceId`, plus `reason` (1 to 1,000). The receipt is a new file only. The amount rule is every expense's: above zero.

**Who** (`access-policy.ts`): a CEO, any job; a PM, a job they manage now (`isJobManager`). A PM on another's job and a job of another company are `404`; a worker is `403`, and a client's portal token is no session here (`401`).

**One unit, in this order:**

| Step | What |
|---|---|
| 1 | `lockAndConfirm` with the roles `access-policy.ts` gives for adding a direct cost |
| 2 | Job `S` (`lockJobForSubmission`; unknown `404`) |
| 3 | The sender's own exact repeat: the id is a direct cost this actor sent, with the same content (job, amount, currency, category, date, description, billable, reason, receipt): `200` with the row **as it stands**, **before the scope test**, so a lost reply is answered even after the job has passed to another PM, and then without what a reviewer alone sees (§6.3). A waiting one is never approved by a repeat, whatever the sender's role is now |
| 4 | Scope, above: `404` |
| 5 | The id is known in any other way: `409 SUBMISSION_KEY_REUSED`. A PM out of scope is told nothing but `404` of an id that is somebody else's |
| 6 | Job state: `draft` `422 JOB_NOT_ACTIVE`; `scheduled`, `active`, `pending_closure` accepted; `closed`, `cancelled` accepted as a late cost (`arrived_late`). **No assignment test and no grace period**: there is no worker |
| 7 | `dateIncurred` as at intake (`400`) |
| 8 | It counts at once (a CEO, no receipt declared) and there is no effects provider: `503 APPROVAL_UNAVAILABLE`, **nothing written**, a limit notice included |
| 9 | The limits (§4.15): an expense of the sender |
| 10 | Insert header (`requires_ceo` true), expense and file row, `ON CONFLICT DO NOTHING`; a lost id answers as steps 3 to 5; a used file id `409 FILE_ID_IN_USE` |
| 11 | The audit entries and event of a new expense (§7, §8), with `expense_direct_cost_added` |
| 12 | If it counts at once, approve it, below |

**The CEO's own, with no receipt: entering is approving.** The approval runs in the same unit, through the same function as `POST /expenses/:submissionId/approve` and the same effects port, as late hours do (§4.7).

| Step of §4.7's order | Here |
|---|---|
| 1 to 5 | Done above: a confirmed CEO, job `S`, a row this unit made, rule 3's exception |
| 6 | A finished job takes it: it is a late cost |
| 7 | **No open and no review token:** `opened_at` stays empty. For an amount over 25.00 the direct reason is also written as `receipt_override_reason`, with its `expense_receipt_override` entry |
| 8 to 12 | Unchanged: header `approved` with `decided_by` the sender; `expenseApproved`; `expense_approved` (with `isDirect: true` and, as every approval, the flags computed now, a matching refused or withdrawn cost among them), `expense_billable_approved` if billable; `ExpenseApproved` |

Any failure, the port's included, rolls back the whole unit: no row, entry, event or record, and the same id can be sent again. The factory of this approval takes `userAuthority` and `approvalEffects`; the module's routers build it.

**Every other one waits** in `pending_review`: every PM's, and a CEO's with a receipt declared. It is decided as any CEO-only expense (open, then approve with the token, or reject), and a missing receipt needs the override reason of whoever approves. The CEO who added one opens and approves it in the same way; so may another CEO, who may also reject it. The adder uploads the receipt by the submitter's file routes.

**The adder** sees it in My submissions (with `isDirect`, the reason, the status and a rejection reason) and, while the job is theirs or they are a CEO, in the review lists. A PM cannot open, decide or correct their own. Withdrawal is the submitter's, as for any row, unless someone **else** opened it first (§4.2). **Stated limit:** only the first open is stored (`opened_by`), so where the adder opened first and another CEO looked afterwards, the adder can still withdraw it. In a PM's queue and priorities it stands like any CEO-only item of the job.

**Change of role, while one waits.**

| The adder | Outcome |
|---|---|
| A PM becomes a CEO | Rule 3's exception applies: they may open and approve it |
| A CEO becomes a PM | No exception. Managing the job, they get `403 OWN_SUBMISSION`; not managing it, `404` on the review routes. Another CEO decides; they may withdraw it unless someone else opened it first |
| Archived | It stays, and a CEO decides it. A receipt not yet uploaded never arrives, so approval needs the override reason |
| A PM no longer manages the job | It stays; they still see it by the submitter routes and may withdraw it |
| Two CEOs | Either decides a PM's. Of a CEO's own, the other may open, approve or reject it; the first to decide wins (`409 ALREADY_DECIDED`) |

**Where nothing else is possible:** a single CEO whose own waiting cost is wrong withdraws it, opened or not, and adds it again. If another CEO opened it and then left, it can only be approved and then corrected in Phase 5.

**Rejected or withdrawn**, it stays so; a right one is added as a new cost. It is listed with every other rejected or withdrawn expense when the job is closed or cancelled, and confirmed there (D-39): no rule of its own.

### 4.6 Stock and equipment: the usage catalogue

The catalogue and register do not exist yet. The module defines what it needs of them, `usageCatalogue`, and takes it through its factory:

| Method | Answer |
|---|---|
| `resolveStock(uow, ids)` | `{ id, unit, active }` for each **known** id. An unknown id, or another company's, is absent |
| `resolveAssets(uow, ids)` | `{ id, active }`, the same way |
| `describeUsage(uow, { jobId, workerId, from, to, stockItemIds, assetIds })` | `{ stock: [{ id, name, unit, status }], assets: [{ id, name, status, assignment }] }`. Stock `status`: `active` or `discontinued`. Asset `status`: `available`, `assigned`, `maintenance` or `retired`. `assignment`: `here` (to this job, this worker or the job's site, open now or overlapping `[from, to]`), else `elsewhere` or `none` |
| `suggestStockLocations(uow, { jobId, workerId, stockItemIds })` | `[{ stockItemId, locationId, name }]` |
| `judgeNamedLocations(uow, { jobId, actor: { userId, role }, lines: [{ lineNo, locationId }] })` (**from 4a job M3**) | `null`, or `{ code: 'LOCATION_NOT_ALLOWED', lineNos }`: the lines whose location this person may not name (D-45). The rule is Inventory's (Phase 4a §4.3, §4.6) |

Phase 4a §4.6 gives these in words; the field names are this specification's. No method returns money.

- **A line is refused only when its id is unknown** (`422 USAGE_NOT_AVAILABLE`). An inactive item or asset is answered with `active: false` and **accepted**, so a report that arrives late is not lost [OQ4a-02] (C4-30). Phase 4 does not act on `active`; the reviewer's flags come from `describeUsage`.
- Intake calls the two resolve methods, as the sender; a correction is checked again. The reviewer's detail and the approval call `describeUsage` and `suggestStockLocations`; the approval alone calls `judgeNamedLocations` (§4.7). `from` and `to` are the shift's start and end: a report needs an ended shift.
- `describeUsage` answers every id on the report; a missing one is a fault (`500`). An item with no suggestion is shown without one.
- **The default knows no id**, so it refuses every line; a report without lines is accepted (OQ4-13).

| Built in Phase 4, tested with fakes | Built with Phase 4a |
|---|---|
| The interface and default; the resolve calls; the five flags and their token facts; the detail fields; `stockLocations`, `ApprovalRefused` and `applied` with its check (§4.7) | The provider; `review_centre.usageCatalogue` as a required port; the foreign keys on the two line tables; the real answers; the location rule and its refusal inside `priceUsage`; `judgeNamedLocations`, its call at approval and `422 LOCATION_NOT_ALLOWED` (job M3). Phase 5 returns `applied` from the values it froze. Phase 5 must **translate** its `LOCATION_NOT_AVAILABLE` into `ApprovalRefused`, or the caller gets `500` |

**What Phase 4 does with a line: it records it.** Item or asset id, quantity or duration, unit, note. It changes no stock level and no asset status, chooses no location and prices nothing. On approval the lines go to the effects port; Phase 5 writes one `InventoryMutation` or `EquipmentUsageRecord` per line; stock levels follow from that (4a). The unit shown to the reviewer is the one stored on the line.

### 4.7 Approval: one transaction (D-17)

| Step | What |
|---|---|
| 1 | A human context; `lockAndConfirm(['ceo','pm'])` |
| 2 | Read the header without a lock for the job; lock the job `S`; for a timesheet, take the worker's advisory lock (below) |
| 3 | Lock the header `NKU`; read it again |
| 4 | Scope (§4.3 rule 2). Then, if the row is already `approved`, answer with it and stop |
| 5 | §4.3 rules 3 and 4 |
| 6 | `rejected` or `withdrawn` is `409`; a `closed` or `cancelled` job is `422 JOB_NOT_OPEN` **unless the row is `arrived_late`**; no effects provider is `503 APPROVAL_UNAVAILABLE`, nothing written |
| 7 | An unopened row is `409 OPEN_REQUIRED`. `reviewToken` computed again, under the locks; if it differs from the one sent, `409 CONTENT_CHANGED`. For a timesheet, then the overlap confirmation (below). For a report, the token's usage flags come from a new `describeUsage` call in this transaction. Then the inputs: for a report, `stockLocations` (below; **from 4a job M3** judged here for D-45, after the token and the line numbers and before any write or port call); for a timesheet, optional `billableSeconds` (1 to worked) with a reason when lower (it changes neither pay nor cost, D-47); for an expense with `receipt_missing`, `receiptOverrideReason` (`422 RECEIPT_REASON_REQUIRED`); giving one when a receipt has arrived, or none is needed (25.00 or less), is `400` |
| 8 | Write those inputs, while the header is still `pending_review`. A timesheet's pricing is updated only when billable is lower than worked. A report's `stockLocations` are written to no row |
| 9 | Header → `approved`, with `decided_by` = the actor and `decided_at`; the trigger sets `decided_xact` |
| 10 | Call the effects port; it returns the records it made |
| 11 | Audit: `<type>_approved`; `submission_approved` for a correction; `timesheet_billable_hours_adjusted`, `expense_receipt_override`, `expense_billable_approved` where they apply. Every `timesheet_approved` carries `approverEnteredHours`; a re-entry's carries `workOf`, and `onlyCeo: true` when the sender decides it |
| 12 | Event `<Type>Approved` |

Any failure from 8 on rolls back all of it: no approved submission without its records, no record without its approval. The reviewer adjusts and decides in one command, so nobody approves another's unseen change.

**The review token** (own). One function builds it, for the reviewer's detail and for the approval. It is the lower-case hex SHA-256 of the UTF-8 bytes of this JSON, with no spaces and the keys in this order:

`{"v":1,"submissionId":…,"viewerId":…,"files":[…],"flags":[…]}`

- `files`: the ids of the arrived files.
- `flags`: one entry for each flag present, sorted by `code`: `{"code":…}`, and nothing else, except:
  - `overlap`: `{"code":…,"rows":[{"id":…,"status":…}]}`, the other timesheets, those outside the viewer's scope included; never the manager;
  - `same_day_expenses`: `{"code":…,"ids":[…]}`, the other expenses' ids only, so that approving one of several costs does not make the others stale;
  - `same_cost_other_sender`: `{"code":…,"rows":[{"id":…,"status":…}]}`: whether the same cost is already approved changes the decision;
  - `uncorrected_ceo_expense`: `{"code":…,"ids":[…]}`.
  - the five usage flags of a report: `{"code":…,"lines":[{"lineNo":…,"id":…}]}`, the lines it applies to and their item or asset ids, sorted by `lineNo`. The suggested location, names and units are not in the token.
- UUIDs are lower-case with hyphens. `files`, `ids` and `rows` are sorted by id.

The flags `arrived_late`, `entered_for` and `reviewer_involved` are entries with their code only.

So one item's token approves no other. It is **not a secret**: a client that knows the ids and flags could compute it. It stops an approval of something that has changed since it was shown; it does not prove that a person read it. Rejection needs none. After `409 CONTENT_CHANGED` the screen opens the item again. **Limit:** a shift or an expense committed at the same instant as the approval can still be missed, because other rows are not locked. The same holds for an item, asset or assignment changed at that instant.

**The port,** `review_centre.approvalEffects`, `{ humanOnly: true, roles: ['ceo','pm'] }`, exported with its types:

| Method | Given (with `submissionId`, `jobId`, `workerId` = the author, `coalesce(work_of, submitter_id)`, **`null` for a direct cost and only then**; `approvedBy`, `approvedAt`) |
|---|---|
| `timesheetApproved` | shift id and times, break, worked and billable seconds, rate, currency, source, gross value, adjustment reason, `pmClosed` |
| `reportApproved` | shift id, stock lines (each with its `locationId` override, if the reviewer gave one), equipment lines |
| `expenseApproved` | amount, currency, category, date incurred, description, billable, source issue, receipt file id or none, override reason, `arrivedLate: boolean`, `submittedBy` (the header's `submitter_id`, always), `isDirect: boolean`, `directReason: string \| null` (present exactly when direct) |

`timesheetApproved` and `expenseApproved` return `{ recordType, recordId }[]`. `reportApproved` returns `{ records, applied }`: `records` is that list; `applied` is below. **The approval checks the answer** before it goes on:

| Approval | The answer must hold at least, no record twice; for a report exactly |
|---|---|
| Timesheet | one `timesheet_entry` |
| Expense | one `expense_entry`; if billable, one `invoice_line_item` as well (EXPENSE, Billable Expenses) |
| Report | one `inventory_mutation` for each stock line and one `equipment_usage_record` for each equipment line; a report without lines may answer no records, with both `applied` lists empty |

Otherwise everything rolls back and the answer is `500`. The approval entry's destination is the `timesheet_entry` or `expense_entry`, all of them are in its metadata, and it is empty for a report without lines. Phase 5 makes each handler idempotent by submission id.

**What was used.** The location and the price at approval may differ from what the reviewer was shown (Phase 4a §4.5), so the answer says what they were:

`applied: { stockLines: [{ lineNo, locationId, locationName, unitCost, currency }], equipmentLines: [{ lineNo, costModel, costRate, currency }] }`

`unitCost` and `costRate` are decimal strings, each with its `currency`; `costModel` is `per_hour` or `per_use`. The approval checks that `applied` has exactly the report's stock lines and equipment lines, each once, in this shape, and that where it passed an override, `locationId` is that location. Otherwise it is a fault: `500`, everything rolled back, as for the records. This check throws a plain error, never a `ZodError`, and its message carries no amount.

- **Only the answer to the approval that did the work carries it.** A repeat answers `applied: null`: the values are in Phase 5's records, not in this module. So an approver whose first answer was lost does not see them here.
- **Nowhere else:** no event, log, read of the detail or worker view. The `report_approved` audit entry does not repeat it, because Phase 5's records and their own audit entries hold it.

**The location override** (C4-17). A report approval may carry `stockLocations: [{ lineNo, locationId }]`; `lineNo` is a **stock** line. A repeated `lineNo` is `400` at input validation; one that the report does not have is `400` after the checks of step 7. A line without an entry has no override. Stored lines are not changed; the overrides go to the port and into the `report_approved` audit entry. Whether a location exists and can be used is judged behind the port, where the price is found. **From 4a job M3** (D-45), whether this person may name it is asked first: whenever `stockLocations` is sent, step 7 calls `usageCatalogue.judgeNamedLocations(uow, { jobId, actor: { userId, role }, lines })`, after the review token and the line-number checks, before any write and before the effects port. An answer that is not `null` is `422 LOCATION_NOT_ALLOWED` with `details.lineNos`, and nothing is written. This module holds no copy of the rule; its default catalogue never needs one, since it accepts no stock line.

**A refusal is not a fault** (own). The module exports `ApprovalRefused`, an `AppError` with status `422` and a code from a closed list, `LOCATION_NOT_AVAILABLE` only (`LOCATION_NOT_ALLOWED` is not thrown by the port: step 7 raises it itself), with `details.lineNos` when the implementation can say which. The port throws it for a business refusal. The approval use case catches what the port call throws:

| Thrown inside the port | The caller gets |
|---|---|
| `ApprovalRefused` | its `422` |
| any other `AppError` with a status below 500, or a `ZodError` | `500`: it is wrapped as a plain error |
| anything else | rethrown unchanged: a lock timeout stays `503 SERVICE_BUSY`, an unknown error is `500`. The provider (Phase 5) puts no amount, rate or name in an error's message or details |

In every case the whole unit rolls back: no decision, audit entry, event or record. The earlier open stands, and the token stays valid if nothing else changed, so the reviewer can try another location. An unknown, inactive or other-company location gives the same answer.

**`readApprovalForEffects(uow, submissionId)`** (public) answers only if the row is `approved`, `decided_by` is the unit's actor and `decided_xact` is the unit's own transaction. Its `workerId` is the author, `null` for a direct cost (its type says so, so no caller can take a direct cost's sender for a worker), and it answers `isDirect` and `arrivedLate` from the row. Phase 5 makes a record on a finished job only for a late cost or late hours. Phase 5's handlers must call it and refuse otherwise (Phase 0 §4.10).

**Until Phase 5.** Start-up refuses a required port with no provider, so Phase 4's registration does not require it: `createReviewCentreModule` takes the port as optional, and **without it approval is refused** (step 6). There is no stand-in that succeeds. For tests, a factory option adds the token to `requiresPorts`, and a test-owned module `bind`s the fake, so the platform's wrapper (human and role checks, adoption) runs. A fake handed straight to the factory would prove nothing. Phase 5 makes the port required by default (the option then passed as `false` leaves it optional, for tests with no provider), and its gate shows the only provider in the real registry is Financial Normalization.

Rejection takes the locks of steps 1 to 3 without the worker's advisory lock (§4.12), then checks as UC4-09 orders: scope; `rejected` answers; rules 3 and 4; `approved` or `withdrawn` is `409`; the job is open, or the row is a late cost. It writes `rejections`, sets `rejected` and the decision columns, audits and records the event. It creates no financial record and calls no port, so it works before Phase 5.

**One person's time approved twice** (own; the PM's preference). D-23 makes this ordinary: a timesheet is rejected, the worker is archived, a PM enters the same hours as a new shift which is approved, and the reactivated worker corrects the original. The `overlap` flag alone would let both be paid.

- **Rule.** A timesheet whose shift times intersect those of another **approved** timesheet of the same worker, on any job, is approved only if the request names every such record in `confirmedOverlaps`. Times intersect when each starts before the other ends, or both are identical. It applies to the CEO too.
- **Without it:** `409 OVERLAP_NOT_CONFIRMED`, with `details.records: [{submissionId, jobId, startedAt, endedAt}]`, nothing written. A name that is not one of them is `400`. A hard refusal would be wrong: a mistaken clock-out can make two real shifts overlap.
- **Who may confirm.** Anyone who may approve the timesheet, a PM who entered or closed the hours of a named record included (D-32). The entry says so.
- **The other record's id** is shown for an approved overlap even outside a PM's scope, here and in the flag, so that it can be named. Reading it is still `404`.
- **A voided record** (a later phase) still reads `approved` here, so it still asks for a confirmation.
- **Under a lock.** Two overlapping timesheets can be on different jobs and share none of §4.12's row locks. So every timesheet approval takes `lockWorkerTime` (below) before it reads the token (step 7) and the approved overlaps; the second of two approvals waits, then finds the first.
- **Audit:** `timesheet_overlap_confirmed`, with the confirmed ids and `confirmedOwnEntry`, in the approval's unit. `confirmedOwnEntry` is `true` when the approver, CEO or PM, typed or closed the approved timesheet's hours or a named one's, as `findEnteredByActor` answers (below); else `false` (D-23, D-32).
- **Every route.** The rule lives in the approval use case. This phase has no bulk approval; any later one must leave such an item out, say so, and never confirm for the user.
- **Limit:** hours typed in with times that do not intersect are not caught. Nor are hours claimed above the shift's own time on a correction: only `hours_differ` shows.

**Late hours (D-27).** Hours that arrive for a `closed` or `cancelled` job are held by Operational, which gives the CEO the list, accept and decline. Nothing reaches this module until the CEO accepts. **Accepting is the approval.** Operational then calls `onShiftEnded` (§4.8) with `lateAcceptance: { heldShiftId, acceptedBy, acceptedAt, confirmedOverlaps }`; it is `null` at every other call. `confirmedOverlaps` is as in Phase 3 §4.9. In the accept unit, the module makes the timesheet as at any shift end (header, facts, price, both pending entries, `TimesheetSubmitted`) and then approves it through the same approval function as `POST …/approve`, as that CEO.

| Step of the order above | For a late acceptance |
|---|---|
| 1 | Applies: `lockAndConfirm(['ceo'])`, a repeat of Operational's lock. The unit's actor must equal `acceptedBy`, else a fault (`500`) |
| 2, 3 | Apply: job `S`, the worker's advisory lock, the new header |
| 4 | A CEO's scope is the company. No "already approved": Operational decides a held record once, and `submissions_live_shift_key` stands behind it |
| 5 | Rule 3: nobody accepts their own hours (`403 OWN_SUBMISSION`). Rule 4 concerns PMs only. **A CEO may accept hours they typed** for someone else |
| 6 | The job **must** be `closed` or `cancelled`, else a fault. No provider is `503 APPROVAL_UNAVAILABLE` |
| 7 | **No open and no review token:** `opened_at` stays empty. What the CEO saw is Operational's detail of the held record, with its rate and value. The record does not change, and its rate is the one Phase 3 resolved for it, so only overlaps can have changed, and they are confirmed below. No billable reduction: `billable_seconds = worked_seconds`; `gross_value` is the value of the hours worked, as in Phase 3's held record; a change afterwards is a Phase 5 adjustment |
| 8 to 12 | Apply, unchanged: header `approved` with `decided_by` the CEO and `decided_at = acceptedAt` (Operational takes it once from the database clock, under its locks: a moment before this row's `submitted_at`, so nothing may rely on their order for late hours), the effects port, `timesheet_approved`, `TimesheetApproved`. The entry's new value adds `approverEnteredHours`, `heldShiftId`, `acceptedAt` and `acceptedOwnEntry` (the CEO typed these hours; `confirmedOwnEntry` of an overlap also counts the named ones) |

- **One unit.** Any failure, the effects port's included, rolls back the whole acceptance: no timesheet, record, audit entry or event, and Operational's decision with them. Operational catches nothing this call throws.
- **Overlaps (D-23).** The overlap rule above applies as written. **A late acceptance also names every `rejected` or `withdrawn` timesheet of the worker whose times intersect** (own), on any job, unless a `pending_review` or `approved` timesheet of that same shift replaces it; of a shift rejected or withdrawn more than once, only the latest row is named: otherwise a manager's hand entry would quietly pay hours that had been refused. Without the names, the call throws `409 OVERLAP_NOT_CONFIRMED` with `details.records` in the same shape; Operational passes it to the CEO, who sends accept again with `confirmedOverlaps` (at most 5,000; a wrong name is `400`). The `timesheet_overlap_confirmed` entry records them all. So nobody accepts an overlap without having seen it, and Operational needs no new dependency. **Track F:** the records have no status; the screen opens each one to show whether it was approved, rejected or withdrawn before the CEO confirms. `findApprovedOverlaps` is unchanged: approved only.
- **What Operational passes** is the ordinary shift record. It creates the shift row first (the composite key of §3.2) and takes job `S` before worker rows. No path that holds `lockWorkerTime` waits for an Operational row, so there is no cycle.
- **Who holds what.** Operational's router gets `shiftEnded`. This module's **implementation** of it gets `platform.userAuthority` and `review_centre.approvalEffects`, declared as its `uses` (§4.17); its routers get their own as before. The **timesheet** approval is built in both places by one factory, taking only `userAuthority` and `approvalEffects`; the usage catalogue is an argument of report approval alone, built for the routers. No module variable carries a port from one to the other.
- **Nothing reopens.** The job stays `closed` or `cancelled`. The submission limits do not apply (Phase 3 counts the held record). It is never pending, so it is not in the queue and blocks nothing (invariant 29). It is `approved`, so no resubmission corrects it; Phase 5's corrections apply.
- **The CEO's own entry (D-32).** The acceptance is made from Operational's list and stores no flag. **Track F:** the accept screen warns when the held record's `recordedBy` is the viewer.
- **With `lateAcceptance: null` on a `closed` or `cancelled` job** the call is a fault (own): late hours never make a pending row.
- **Only hours.** A report for that shift is still `422 JOB_NOT_OPEN`, as are issues and corrections of reports and hours. A cost waits as a late cost (D-35).

**Public functions.** The first three are for this approval and for Phase 5 §4.7, where reversing a void of hours asks the same question; the approval here uses the same three, so there is one lock key and one definition.

| Function | What it does |
|---|---|
| `lockWorkerTime(uow, workerId)` | `pg_advisory_xact_lock(hashtextextended('review.worker_time:' \|\| company_id \|\| ':' \|\| worker_id, 0))`, ids in lower case. Held to the end of the unit. A repeat in one unit is harmless |
| `findApprovedOverlaps(uow, submissionId)` | `{ submissionId, jobId, startedAt, endedAt }[]`: the other `approved` timesheets of that timesheet's worker, on any job, that intersect it by the rule above, ordered by `startedAt, submissionId`. Takes no lock |
| `findEnteredByActor(uow, submissionIds)` | `uuid[]`: of these timesheets, those whose hours the unit's user entered by hand (`recorded_by`) or closed (`pm_closed_by`): the facts behind the two audit marks. No money. Takes no lock |
| `isOnlyCeoForCorrection(uow, { submitterId, workOf, isDirect })` (**added by Phase 5, part 5.4**) | `boolean`, for Phase 5's corrections. Its meaning and rule are Phase 5's (Phase 5 §1.5); this phase builds nothing for it |

- **Who may call.** `review_centre` and `financial_normalization` only (a boundary test). The first three throw unless the unit's context is a live human user, CEO or PM, with no causation.
- **Tenant.** The company is the unit's, never an argument. Another company's worker id locks a key of this company and touches nothing of theirs.
- **Scope.** The answer covers every job, whatever the caller's scope. The caller decides what to show: Phase 5 shows the list to the CEO only. It carries no money.
- **Fails closed.** A submission id that is unknown, another company's or not a timesheet **throws** (a fault). An empty list must only ever mean "nothing overlaps" or "typed none of these". A named submission may be in any state.
- **Lock order, seen from Phase 5.** Acting user, then job `S`, then `lockWorkerTime`, then any record, request or submission row lock; never after one. One worker in a unit; if a later use needs several, in ascending worker id. For a decision, take the lock and then read the list in a new statement; a screen may read it without the lock.
- **Obligation on Phase 5.** The approval holds `lockWorkerTime` while it calls the effects port. So whatever a handler locks there (stock, asset or record rows) comes after it, and no Phase 5 path takes `lockWorkerTime` while it holds one of those locks.
- **Voided records** are still `approved` here and are returned. Phase 5 leaves out those whose entry is voided.

### 4.8 Phase 3's three ports

| Port | This module | Rule |
|---|---|---|
| `operational.shiftEnded` | implements | In the shift end's own unit and under its locks: reads the job context; inserts header (server id, `requires_ceo` false), timesheet and pricing; writes its two audit entries and `TimesheetSubmitted`; returns the id. Operational writes `shift_ended_timesheet_created`. **With `lateAcceptance: null` it refuses nothing for a business reason**: hours are never ended without a timesheet, and never held back by one. With it set, it also approves and can refuse (§4.7, Late hours) |
| `operational.pendingSubmissions` | implements | `countForJob(uow, jobId)` → `{ timesheet, report, expense }`, `pending_review` only, late costs included. `lossesForJob(uow, jobId)` → `{ submissionId, type }[]`, the two submission kinds of §4.9, **from the same function**. `unacknowledgedSeriousIssues(uow, jobId)` → `issue_id[]`: severity `safety` or `critical`, status `open` (D-40). None takes a lock |
| `operational.jobClosure` | requires | §4.9 |

Operational calls `shiftEnded` after the shift row is written: the composite key of §3.2 needs it.

**From its input** (`ShiftEndedInput`): `deviceId` and `offlineQueued` go to the **header's** `device_id` and `offline_queued`; the timesheet table has no such columns. An original timesheet's `captured_at` is null. `submitter_id` and `worker_id` are `workerId`.

**Refusals and errors.** The implementation turns its own domain refusals into `AppError`s, in its own wrapper like Operational's `asPort` (which is internal to that module). Otherwise a caller answers `500` for them. Database errors pass unchanged; the platform logs no statement or value of them. **No message or `details` of any error it throws holds a rate or a value**, and an error that is no `AppError` has its message logged as written, so it holds no input value either (G4-119).

**Who holds what.** `shiftEnded` is bound with `uses: [platform.userAuthority, review_centre.approvalEffects]` (§4.17), from part 4.3; only the late path calls them. The module lists `userAuthority` in `requiresPorts` and, until Phase 5, `approvalEffects` in `optionalPorts`, so `find` gives nothing and approval answers `503`. The test option and Phase 5 move it to `requiresPorts`. The other two ports use none.

**What Phase 3 left.** Operational exports the interfaces of the first two ports and the token of the third only. M1c adds and exports `pendingSubmissionsPort` (`ceo`, `pm`) and `shiftEndedPort` (`ceo`, `pm`, `worker`), both `humanOnly`, in Operational, lists them in `requiresPorts`, and the module takes each from `deps.ports` when no factory option gives it, inside its router factories only (`ports.get` throws earlier). Its `shiftEnded` type narrows from "id or `null`" to an id, a `null` is a fault for every shift, and the marker `not_created_before_phase_4` goes. A gate row shows that accepting late hours answers `503` and writes nothing as long as Phase 5 is missing.

The production `operationalModule` requires the first two and provides the third; the placeholders go. In the factory, passing a fake for a port switches that requirement off, and the third is provided only with `exposeClosurePort`, so tests without the Review Centre still start. No other module requires `jobClosure` (registry test).

**A public read for Phase 9** (D-19; Phase 2 §4.14). `submittersInReview(uow, userIds)` → those of the ids that have a `pending_review` submission in the unit's company, opened or not, as sender or as `work_of`. By set; it takes no lock. Issues, decided and withdrawn rows do not count.

**Phase 9 obligations:** wire it to the port through which Identity learns this; and guard the race with anything that makes a new pending timesheet for that person while the archive is being ended (a PM closing their open shift, a PM's hand entry, a re-entry of their work, a late cost), with a lock that each of those also takes, checking again under it (Phase 2 §4.14).

### 4.9 Financial closure (D-06, D-39, D-40) and cancellation

`ConfirmJobFinancialClosure`, CEO only, one unit:

1. `lockAndConfirm(['ceo'])`.
2. `lockForClosure(jobId)`. It must be the unit's first lock on the job.
3. Pending rows, in a new statement: `recordBlocked`, and the unit **commits**, answering `blocked` with the list (JOB_DOMAIN asks the platform to show it). Such items must be decided first.
4. Serious problems: `unacknowledgedSeriousIssues` not empty is `422 ISSUE_UNACKNOWLEDGED` with `details.issueIds`, nothing written. Acknowledging clears it, as does a CEO closing an invalid one.
5. Everything else unfinished, each `{ kind, id }`:

| `kind` | From | What |
|---|---|---|
| `rejected_submission` | This module | Rejected with no correction that counts (a direct cost never has one) and, for a timesheet or report, no live row for the shift |
| `withdrawn_submission` | This module | A withdrawn timesheet or report whose shift has no live row of that type; **every** withdrawn expense |
| `issue` | This module | `open`, `acknowledged` or `in_progress` |
| `milestone`, `deliverable`, `rate_request`, `cancellation_request` | `jobClosure.unfinishedForJob` | Phase 3 says which |
| `asset_assignment` | `review_centre.unfinishedAssets` (4a) | |
| `correction_request` | `review_centre.unfinishedCorrections` (5) | |

   Any one not named in the request's `acknowledged` is `409 UNFINISHED_ITEMS`, whose `details.items` lists **everything** unfinished at that moment, named or not; nothing is written. A name that is no longer there is ignored. So something that appears after the list was shown stops the closing until it is confirmed too.
6. `close(jobId, notes, acknowledged)`, with the items present and named. Operational writes `job_closed`, listing them (past 500 the rest in `job_acknowledged_items`), and `JobClosed`.

The two later ports are each `listForJob(uow, jobId): UnfinishedItem[]`, `{ humanOnly: true, roles: ['ceo'] }`. The phase that provides one adds, in one commit: its token in this module, `optionalPorts`, a factory option (`requireUnfinishedAssets`, `requireUnfinishedCorrections`) switched on in the registry so that a missing provider stops start-up, the call here and in the preview, and its kind in Operational's exported type. There is no second list of kinds.

JOB's "issue log cost requests in pending_review" are linked expenses, counted with expenses (C4-01). Intake holds the job `S`, so none of this module's items can appear between 3 and 6 (invariant 29); Operational's and the later phases' writers lock the job too (their obligation). The correction window closes by the job's state, read at every intake (invariant 30). The preview cannot show items still on a phone, and the screen says so.

**What closing loses.** A rejected or withdrawn report can no longer be sent again. A cost can still arrive, and waits (D-35), unless a first-time one is past its grace period. Hours can still be entered by hand, and wait for the CEO (D-27), whose acceptance names the rejected or withdrawn ones (§4.7). Problem reports become read-only. A rejected cost whose correction waits on another job counts as corrected here; if that correction is withdrawn after this job closed, the cost is unfinished on that job, not on this one again.

**Cancellation** keeps its own rule (D-30), unchanged: pending items refuse it, and each loss of `lossesForJob` must be named in `acknowledgedLosses` (`409 UNRESOLVED_LOSSES`). Only the CEO may cancel a job that has losses; a PM asks. Operational adds the D-40 refusal (`422 ISSUE_UNACKNOWLEDGED`) to the cancel command and to approving a cancellation request.

Hours that reach the server after closing or cancelling wait for the CEO in Operational's list (D-27); late costs wait in the review queue.

**Limit:** `acknowledged` and `acknowledgedLosses` hold at most 5,000 entries. A job with more cannot be closed or cancelled until some are cleared or the limit is raised.

### 4.10 Invariants

| Invariant | Enforced by |
|---|---|
| 8 Automation never approves | Rule 1; `humanOnly` port; no subscriber; `ledger_worker` has no grant; no script command |
| 9 Rejection has a reason | `rejections` row written with the status; `_reason_check` |
| 10, 11 Rejected kept and frozen | No delete; triggers; content has no `UPDATE` grant |
| 12 Report all-or-nothing | One status on the header; lines have none |
| 15, 16 Derived from a shift | `shift_id` is nullable, with `_shift_check` setting it exactly for both, and the composite FK; a report needs an ended shift |
| 17 One report per shift | `submissions_live_shift_key` |
| 19 Positive expense | `_amount_check` |
| 29 No closure with pending | §4.9. After closing, only late costs may be pending (D-35) |
| 30 Window closes with the job | §4.5 under the job lock; an expense is the exception (D-35) |
| `INV4-01` Nobody decides their own, but a CEO's approval of their own direct cost (and D-36's only CEO) | Rule 3; `submissions_self_decision_check` |
| `INV4-02` One live timesheet per shift | `submissions_live_shift_key` |
| `INV4-03` One counting correction per rejection | `submissions_correction_key` |
| `INV4-04` No approval without records | §4.7, one unit; no provider, no approval |
| `INV4-05` Content is written once and does not grow | §3.10, §3.11 triggers |
| `INV4-06` A withdrawn or rejected row has no financial record | State machine; `readApprovalForEffects` |
| `INV4-07` A late acceptance leaves an approved timesheet with its records, or nothing | §4.7, one unit |
| `INV4-08` A direct cost counts only by a CEO's recorded approval, and has no worker | §4.5a; `requires_ceo`; one unit |

Invariants 24 and 26: tenant scope on every query; §4.4.

### 4.11 Audit and events

Types, values and payloads are stated in §7 and §8. Every change writes its entries and its one event in its own unit.

### 4.12 Lock order

Phase 3's order, extended: acting user `NKU` → … → job → (worker profile, assignment, shift) → **8 submission or issue `NKU`** → **9 file `NKU`**. Two rows of one level are locked in ascending id (an expense corrected onto another job: both jobs). Never `FOR UPDATE`; never an upgrade. A path that knows only a submission id reads it without a lock to find the job, then locks in order and reads again.

| Path | Locks after the acting user |
|---|---|
| Intake of report, expense, issue | job `S` |
| Correction | job `S`, predecessor `NKU` |
| Open, approve, reject, withdraw | job `S`, submission `NKU` |
| Approve a timesheet | job `S`, the worker's advisory lock, submission `NKU` |
| Issue change | job `S`, issue `NKU` |
| Correction on top | job `S`, submission `NKU` |
| Upload confirmed | job `S`, submission or issue `NKU`, file `NKU` |
| Timesheet at shift end | only Operational's locks |
| Late acceptance (§4.7) | Operational's (job `S` before its own rows), then the worker's advisory lock, then the new submission |
| Direct cost added (§4.5a) | job `S`, then the new submission |
| Closure | job `NKU` |

| Pair | Outcome |
|---|---|
| Approve / approve; approve / reject | Submission lock: the second finds it decided |
| Two overlapping timesheets of one worker approved at once | The advisory lock: the second sees the first as approved (§4.7) |
| A timesheet approval / Phase 5 reinstating hours of the same worker | `lockWorkerTime`, taken by both after the job |
| Withdraw / open | Open first: `REVIEW_STARTED` (not where a direct cost's own sender opened it, §4.2). Withdraw first: open answers the withdrawn row and writes nothing |
| Withdraw / reject; withdraw / approve | The first wins under the submission lock: the second finds it final |
| The same item sent twice | The worker's own user lock serialises them |
| Two corrections of one rejection | Predecessor lock and `submissions_correction_key` |
| Closure / intake or correction | Job lock: it is counted, or refused; an expense is counted, or stored as a late cost |
| Closure or cancel / direct cost | Job lock: it is counted, or stored (or approved) as a late cost |
| Two approvals of one waiting direct cost | Submission lock: the second finds it decided |
| Closure or cancel / issue intake or acknowledge | Job lock: the serious-problem check sees it, or the command is refused |
| Two corrections on top of one item | Submission lock; `afterCorrectionNo`: the second is `409 CONTENT_CHANGED` |
| Closure / last approval | Job lock: closure waits, or the approval does and then finds nothing pending |
| Closure / shift end | `lockForClosure` refuses a shift in progress |
| PM changed / old PM approves | Job lock; rule 2 is read after it |
| Cancel active job / intake | Job lock; the port counts after it |
| Upload confirmed / decision | Submission lock: bytes arriving after the decision are refused |

**Statements** (estimates, not measured): a shift end adds 7; an approval takes (measured over HTTP with a fake effects port, the 4 of the signed request and `BEGIN`/`COMMIT` included) 40 for a timesheet, 45 for a report, 31 for an expense, whatever the history's length; a report intake about 27 to 31, an expense about 22, an issue about 20, the limit counts and the answer included (counted in M2b's code); the queue's first page about 5 more for notices and warnings.

### 4.13 Files (D-11)

| Rule | Value (own; OQ4-16) |
|---|---|
| Types | Receipt: JPEG, PNG, PDF. Photos: JPEG, PNG |
| Size | 10 MiB each |
| Count | Expense 1 receipt; report 10 photos; each observation 3; issue 5 (the last four from the domains) |

- **Declare, then upload.** The submission or issue names its files (id, purpose, type, size). It is accepted without their bytes, so a failed upload never holds back the record (REPORT, Offline Reliability).
- **Upload** by signed URL to `<company_id>/incoming/<file_id>`, asked by the submitter only, while the submission is `pending_review` or the issue is not `closed`.
- **Confirm** works outside any unit first: after a permission read, it copies the incoming object to a new final key and reads **the copy**. Its real size and leading bytes must match what was declared; otherwise it is deleted and the confirm refused. Then one unit takes the locks of §4.12, checks the state again and sets `storage_key` and `uploaded_at`; if it refuses, or another confirm won, the copy is deleted. An upload URL that is still valid can therefore never change a confirmed file. **Deleting the incoming object:** after a confirm, only once the unit has **committed**; after a refusal, only a final one (`UPLOAD_MISMATCH`, `UPLOAD_CLOSED`, `JOB_NOT_OPEN`). Never after a lock timeout, a `5xx` or a rollback, because the phone sends the confirm again. A failed delete does not fail the confirm; the Phase 9 clean-up takes it. A confirm that finds it gone reads the row again, and answers it if it has arrived. A URL used again after that leaves an object that no row names (§6.5).
- A file not confirmed when the decision is made stays absent for good: the content is frozen. A missing receipt is then `receipt_missing` and needs the override reason. A CEO's own direct cost with no receipt declared carries its reason as that override (§4.5a).
- **A file id already in use** (by any row of the company, other than in an exact repeat of the same item) is `409 FILE_ID_IN_USE`. The insert uses `ON CONFLICT DO NOTHING`; a short count refuses and rolls back the unit, so no `23505` reaches the caller.
- **Carry forward.** A correction may name an arrived file of the submission it corrects; a new row shares the stored object.
- **Stated limit: uploaded files are not checked for malware.** Only the declared type, size and leading bytes are checked, and downloads are forced as attachments. **Phase 9 obligation:** decide on scanning before the production file store takes files.
- A `resolved` issue past 7 days accepts no upload (`422 UPLOAD_CLOSED`).
- On a `closed` or `cancelled` job only the files of a late cost are uploaded and confirmed; any other is `422 JOB_NOT_OPEN`.
- Files are kept as sent, the place in a photo included (D-38).
- **Read** by signed URL of 15 minutes, to the submitter (own) and to a CEO or the job's PM. No other worker; no client (Phase 6a decides its own shares). The key starts with the company id.
- **Interface and provider:** §6.5 (delete and read for checking are added to D-11's two, OQ4-25).

### 4.14 Advisory read models

Priority, recommendations and analytics are queries for CEO and PM in their own scope, labelled advisory. They have no command, port or write path, and their folder imports no writing repository (boundary test). No score changes a status, an order of authority or a flag's effect.

---

### 4.15 Submission limits (D-22)

The threat: someone holds a worker's account and floods a project with work for reviewers, or fills the store. The limits bound how much one account can add. They never approve, reject or delete anything.

**Every way an account adds work here**

| Way | Counted as |
|---|---|
| Report, expense or issue sent, original or correction; a direct cost added, approved at once or not | 1 item |
| Timesheet correction or replacement | 1 item |
| Withdraw and send again; reject, correct, withdraw, correct again | Each new row is 1 item; **withdrawn and rejected rows stay counted** (each withdrawn expense is also an unfinished item to confirm at closure) |
| Files declared in any of these | Files and declared bytes; a carried file adds none |
| Timesheet made at shift end | **Never refused and counted towards no limit** (§4.8); counted for the warning. Phase 3 limits the shift records |
| A replay of a stored item | Nothing |
| A correction on top (§4.16a) | Nothing: it adds no review work |
| Upload and confirm | Nothing new: one object for each declared file, and the upload URL is signed for the declared size (§6.5) |

There are no drafts on the server.

**The limits** (PM's rulings; OQ4-31). Rolling windows, for each account.

| Limit | 24 hours | 7 days | An honest week offline |
|---|---|---|---|
| Items, all jobs | 100 | 200 | 2 reports, 5 expenses and 2 issues a day is 63; with 30 corrections, 93 |
| Items on one job | 80 | 150 | The 63 fit. **93 on one job does not:** 13 wait for the next day |
| Files | 300 | 600 | 14 reports of 8 photos, 35 receipts, 14 issues of 3 photos: under 200. One largest report is 160 |
| Declared bytes | 2 GiB | 4 GiB | 200 photos of 4 MB are under 1 GiB. One largest report is under 1.6 GiB |

The daily rates of 2, 5 and 2 are this specification's assumption, not measured.

**Backlog and flood.** A phone that was offline sends its week in minutes, so speed proves nothing, and `captured_at` is the sender's claim and is not used. There is therefore no short window: a day's limit holds a whole week's backlog, and the week's limit stops an account that takes the daily maximum again and again.

**Warnings before refusal.** Nothing is stored for them. The first page of the queue works them out from the rows of the last 7 days, whatever their status:

| Warning | Rows counted | Above, in any 24 hours | Above, in 7 days |
|---|---|---|---|
| One account on one job | `submissions` by `submitter_id` (shift-end timesheets included) and `issue_logs` by `reported_by` | 50 | 100 |
| Timesheets of one person, any jobs | `submissions` of type timesheet | 30 | 60 |
| Hours entered by one manager, any jobs and workers | first timesheets of a shift with `recorded_by` that manager, not their own | 100 | 200 |

**The queries.** One for each line, all bounded by `submitted_at` (`created_at` for issues) within 7 days: the rows are grouped by the account (and job), and "in any 24 hours" is a `count(*)` over a `RANGE '24 hours' PRECEDING` window. They read the company indexes by time (§3.12); the third joins the timesheet rows by their id. The limits above bound what one account can put into those 7 days. A fourth query reads `enteredBy`: the `recorded_by`, other than the worker, of the listed people's timesheets in the same 7 days.

The timesheet warnings exist because 50 shift records, Phase 3's daily limit, never pass the first. A warning refuses nothing, marks no item and writes nothing, in `shiftEnded` or anywhere. Its wording is neutral: "An unusual number of items from this person recently. Check with them if you did not expect it." For a manager: "An unusual number of hours entered by this person recently." An honest offline week may raise it.

**Who.** Every account, PMs and the CEO included (own): a stolen manager's session is as useful to flood with. An ordinary week fits; a very busy week sent all at once may have some items wait a day. The values are constants in code, the same everywhere; an instance holds one company (D-18), and a setting would let a stolen CEO account lift them. No option changes them: tests seed rows of the right age.

**How it holds.** The count is of the stored rows themselves (`submissions` by `submitter_id`, `issue_logs` by `reported_by`, `files` by `uploaded_by`), so there is no counter to drift, a restart clears nothing, and nothing is counted twice. A timesheet row counts when an earlier timesheet of its shift exists. It is read in a new statement after the acting user's `NKU` lock, which every command takes first (§4.12): two requests of one account run one after the other, and the second sees the first one's rows. A replay is answered at step 4, before any count. Refused and rolled-back requests store nothing and count nothing. About 4 more statements for an intake.

**What happens at a limit.** The request is over a limit if the stored rows in the window plus what it would add exceed it.
- Answer `429 SUBMISSION_LIMIT_REACHED` with `details.limits`, the codes exceeded (§3.9a), `details.jobId` when one is a `job_items_*` code, and `Retry-After`, which the module sets as Identity does (Phase 2 §6.4), in seconds: until enough counted rows have left every exceeded window, at least 60.
- Nothing of the item is stored. It stays on the phone, and the app sends it again later, oldest first. **Track F:** if every code named is `job_items_*`, hold only that job's items and send the others.
- **One exception to "a failed check writes nothing":** the unit inserts one notice for **each** limit the request exceeds (`ON CONFLICT DO NOTHING`), writes **one** `submission_limit_reached` for the request, naming the codes newly inserted, or none if no row was, and commits, as a blocked closure does.

**What a reviewer sees.** The queue's first page carries `limitNotices`: one entry for each account that has a warning now or a notice of the last 7 days, with the jobs concerned. **A PM sees only what is in their scope:** the jobs they manage; `enteredBy` lists only people who entered timesheets on those jobs; `limits[]` holds only the `job_items_*` codes of those jobs, never an account-wide code. An entry with neither a warning nor a code in the PM's scope is left out, not shown empty; a warning is in scope when one of the account's rows its query counted in the last 7 days is on a managed job, whichever of the two windows was crossed. No entry carries a count. The CEO sees all. The queue and history take `submitterId`, and the issue list `reporterId`, to see one account's items together, within the viewer's scope. No item is marked or decided by this.

**What a CEO can do at once.** Archive the account (Phase 2, UC2-13): its next command is refused by `lockAndConfirm`, and its sessions end. Or end its sessions (UC2-05). Its stored items stay in the queue and are decided one at a time, so the limits also bound that work.

**Lifting (D-41).** The CEO may lift the limits of one account, their own included, with password and code. Operational stores the lift and owns the route. This module reads `getLimitLiftedAt(uow, userId)`, and the **refusing** counts (items, files, bytes) take only rows stored after the latest lift; the limits themselves go on. The answer is a `Date`, cut to the millisecond, so a row stored less than a millisecond before the lift may still count: one item too many, never one too few, and accepted. **The warnings do not read it:** they are information, not limits, and count everything in their window. A notice is one for each account, job, day and code (§3.9a), so a second refusal of the same kind on the day of a lift writes no new notice or audit entry. **Track F:** after a lift the app may send at once, without waiting for `Retry-After`.

**Known limits.** A thief who uses up a limit makes the real worker wait, up to a week, a reactivation included, unless the CEO lifts the limits; a manager can type in a blocked worker's hours. Until someone acts, the most one account can put in front of reviewers, timesheets included, is:

| Account | 24 hours | 7 days | Of which on one job |
|---|---|---|---|
| Worker: 100 items and 50 shift records | 150 | 300 | 130 a day, 250 a week |
| Manager: 100 items and 200 hand entries | 300 | 600 | 280 a day, 550 a week |

A PM's close of an open shift comes on top; it needs a shift already in progress. A job may close while an item waits (C4-33). The number of requests, refused confirms and downloads included, is not limited here; that is a platform limit for Phase 9.

**Shift records and hand entries**, which also make timesheets, are limited by Phase 3 (§4.6 there), never here (§4.8).

### 4.16 Archiving (D-23)

Archiving stops the person signing in and nothing else. Here:

- The module subscribes to nothing, so nothing reacts to `UserDeactivated` or to a reactivation, and neither writes a row in `review`.
- Their pending items stay in the queue and are decided as anyone's. Rule 3 still holds.
- **A job whose manager is archived** keeps that manager. No other PM sees its items; the CEO sees all of them and can decide them, issues and closure included. If the CEO gives the job another PM (Phase 3), that PM sees and decides them (rules 1 to 4).
- After a reactivation every list is as it was. Approved, rejected and withdrawn items, and closed issues, are history, not current work. A rejected item on an open job may be corrected (C4-31); on a closed job only an expense may.

**A departed worker's rejected report or cost (D-36).** It may be entered again by the CEO, or by a PM who manages its job. Hours are not: a manager types them in (Phase 3).

- It is an ordinary `POST /me/reports` or `/me/expenses` in the manager's own name. A **report** is a re-entry when the shift is not the sender's own: it then needs a `rejectedSubmissionRef` of that shift, else `404 SHIFT_NOT_FOUND`; on the sender's own shift the reference rule of §4.5 applies. An **expense** is a re-entry when the row that `rejectedSubmissionRef` names has another author. No field of the request changes. The server sets `work_of` to that author.
- **Checks,** in order: the sender is a CEO, or a PM who manages that row's job now and the new row's job, else `404` (a PM who does not manage that row's job is answered throughout as for an unknown reference, so that no answer tells them it is real); an expense moved to another job: the **author** was ever assigned there (`wasEverAssigned`), else `404`; the replay rule; the row is `rejected` (`422 CORRECTION_NOT_ALLOWED`; a direct cost was refused before this list, §4.5); its author has left, meaning status `deactivated` (archived, or the archive ended), else `422 CORRECTION_NOT_ALLOWED`; it has no counting correction (`409 CORRECTION_EXISTS`). Then the job state of §4.5: an expense may be a late cost; a report needs an open job. No grace period, on another job either. A report keeps the shift.
- It is a new item for approval. `requires_ceo` is inherited, so a PM should enter a CEO-only one. The original stays rejected. The receipt or photos may be carried forward; uploads are the sender's. Limits count against the sender.
- **Who decides:** neither the sender nor `work_of`. **One exception, the only CEO,** who sent it, and only when **nobody else could decide**: (a) no CEO other than the sender and `work_of` is active (an author who came back as a CEO may not decide their own work), **and** (b) the item requires the CEO, or the job's PM is the sender, is `work_of`, or is not an active user with the role `pm` or `ceo` (a manager made a worker stays named on a finished job, which can get no new one). Otherwise the job's PM decides it: someone else approves it. (a) is `listActiveUsers(uow, { roles: ['ceo'], limit: 3 })` naming nobody but the sender and `work_of`, read after the sender's user lock; (b) reads the job under its lock, which fixes who the PM is, and the PM's status and role by `getUserContexts`. Where the exception holds, that CEO may open, approve or reject the re-entry, and the approval or rejection entry says `onlyCeo: true`. Lists and the detail read the same facts by set and without locks; the command reads them again. A fact that was needed and not read, or a list that names neither the actor nor another CEO who may decide, is an error, never an answer. (A list read without locks can meet that once, while the actor is being demoted or archived: their page answers `500` and their sessions end.) **Stated limit:** an invited CEO who accepts their link between the check and the commit is not seen; that is as if they had accepted just after.
- The records at approval are the author's, an expense's repayment included. The flags compare with the author's other items. The assignment flag is the author's.
- It is the rejection's one counting correction: a returned author who corrects the same row gets `409 CORRECTION_EXISTS` for an expense and `409 REPORT_EXISTS` for a report, whose live row is met first (UC4-03). If it is rejected in turn, the returned author may correct it, or, while they are away, a manager may enter it again.
- The author sees their own rejected row, with `canCorrect: false` while the re-entry counts, and not the re-entry while it is pending, approved or withdrawn. **A rejected re-entry appears in their list** (own): the `MySubmission` shape, with the reason and `canCorrect`, no manager's name, `canWithdraw: false`. **Its files (D-38):** only those carried from the author's own row are listed to them, readable and may be carried forward: the chain of `copiedFromFileId` ends at a file of a row they sent. A file the manager uploaded is not listed, and is `404` to download or carry, since a photo may show where the manager was. Uploading stays the sender's. **The manager who sent the re-entry downloads its files by the submitter route only while they are in its reviewers' scope** (§4.4: a CEO, or the job's PM now), else `404`: they are the leaver's photos, and a manager's access ends with the job. So a returned author can correct it.
- The author's status is read without a lock: a reactivation at the same instant may let one re-entry through. The one-correction key still holds.
- A departed worker's rejected report can be entered again only while the job is open. Closing shows it first (§4.9).

### 4.16a Corrections on top (D-36)

A note of the right facts beside a decided item (§3.7a). **It changes no status, decision, amount, flag, authority or Phase 5 record.** To have a rejected cost paid, a new submission is needed. A rejected direct cost takes a rejected expense's fields; its reason for being added is not one of them.

- **Who:** the CEO, or a PM who manages the job now. **Nobody corrects their own item:** the sender or `work_of` is `403 OWN_SUBMISSION`, the only CEO included, and so is whoever added a direct cost. A CEO-only rejected expense may be corrected by the job's PM: no money moves (own).
- **When:** any job state, at most 100 times for one item (own: the detail shows them all).
- **What,** by type and status. A file, the job, a line's item or asset and every field not listed are never corrected; the reason can say it.

| Item | `field` | `lineNo` |
|---|---|---|
| Rejected timesheet | `startedAt`, `endedAt`, `breakMinutes`, `workedSeconds`, `notes` | — |
| Rejected expense | `amount`, `currency`, `category`, `dateIncurred`, `description`, `billableToClient` | — |
| Rejected or approved report | `workSummary` | — |
| Rejected or approved report | `observations.type`, `observations.description` | the observation's number |
| Rejected report only | `stockLines.quantity`, `stockLines.notes`, `equipmentLines.durationMinutes`, `equipmentLines.notes` | the line's |

- **Refusals,** in this order: scope `404`; a repeat of `correctionId` (same item, sender, reason, fields and values in the same order: `200`, the stored one; else `409 SUBMISSION_KEY_REUSED`); own `403`; pending or withdrawn `422 CORRECTION_NOT_ALLOWED`; an approved timesheet or expense, or a line field of an approved report, `409 CORRECT_THE_RECORD` (Phase 5's corrections apply); `afterCorrectionNo` not the last number `409 CONTENT_CHANGED`; the hundred used up `422 CORRECTION_NOT_ALLOWED`; a field not of this type, a repeated `(field, lineNo)`, an unknown line, a value of the wrong shape or equal to the current one `400`.
- **Values** have the shape and limits of the field itself where it is sent in (§3; a time as Phase 3 reads one and not later than the database's clock, a cost's date as at intake; the company's limit on hours does not apply to a note), decimals as strings. No check between fields. `previous` is the server's: the last correction's value for that field, else the stored original.
- **Where it shows:** on the reviewer's detail, to the CEO and the job's PM. The worker never sees it. The list of decided items (D-36's "archive") is the history with `status=decided`; nothing is moved.
- **Obligation on later phases:** whatever shows an approved report's text (portal, reporting) shows it with its corrections.
- Issues are never approved or rejected, so they take none (own). Declined late hours are in Operational's list; they are put right by typing the hours in again.


### 4.17 Platform amendment: a port implementation may use ports

The built platform refuses `deps.ports.get` while implementations are created (Phase 0 PS-16). A late acceptance needs the `shiftEnded` implementation to call `lockAndConfirm` and `approvalEffects`. This **amends Phase 0** (own; the PM's ruling). Job P2, before M1c; nothing declares `uses` until M3d.

`bind(token, create, { uses?: PortToken[] })`.

| Rule | |
|---|---|
| Order | Implementations are created targets first, as `uses` gives it. Start-up refuses a cycle, a port using itself included, and names the ports |
| In `create(deps)` | `deps.ports.get` and `find` return, for a token in this binding's `uses`, the target's wrapped implementation itself (human check, roles, adoption, and for `userAuthority` its guard). Any other token is refused as today, and every token once `create` has returned. As everywhere, `get` wants the token in `requiresPorts`; one that is only in `optionalPorts` comes from `find`. Each binding gets its own `deps.ports` |
| Declared twice | A token in `uses` must also be in the module's `requiresPorts` or `optionalPorts`, else start-up refuses. `find` gives `undefined` where nothing provides it |
| Human-only ports | A binding whose own token is not `humanOnly` may not use a `humanOnly` one: refused at start-up in **both** processes. In the worker a `humanOnly` binding may, and nothing there can call it; subscribers are refused as today |
| Script runtime | Unchanged: it creates no implementation |
| Ordinary errors | A port's caller lets them through. Only a human or role refusal, a failed SQL statement and a failed audit or event write undo the unit even when caught; any other error, caught and dropped, would commit what the port wrote before it. M3d's tests make `approvalEffects` throw after a write and find nothing stored (G4-111) |

**What changes in the platform** (all of it, checked against `build-registries.ts`):

| Where | Change |
|---|---|
| `registry/ports.ts` | `PortBinding` gains `uses`; `bind` takes the option |
| `planPorts` | Each `uses` token goes through `remember()`, so a look-alike is refused; it must be in the module's `requiresPorts` or `optionalPorts`; the `humanOnly` rule; cycles |
| Creation order | Today the order in which providers are listed. It becomes a topological order over `uses`; where `uses` says nothing, today's order stays. A used token that nothing provides orders nothing |
| Ports of a binding | `deps` is one frozen object per module, shared with its routers. A binding with `uses` gets `{ ...moduleDeps, ports }`, **not** a second `depsFor`, which would make a second `auth` |
| The seal | Today one `phase` for the whole build. A binding's view has its own: open for its `uses` while its `create` runs, refused afterwards. It skips the worker's human-only refusal for a `uses` token of a `humanOnly` binding, and is frozen. It keeps the target from `create`; it cannot fetch it later |
| The guard | Unchanged: `guardUserAuthority` is applied as each implementation is made, so a later `uses` receives the guarded one |

**Tests of the job** (`build-registries.test.ts`, `ports.db.test.ts`): each refusal above by name (an undeclared token, a token in neither list, the `humanOnly` case in both processes, a two-port and a self cycle); a chain of three probe ports in one unit writes audit entries under each implementing module's catalogue with the actor unchanged; an error in the deepest rolls back everything, and a human refusal there poisons the unit even when caught; both process kinds start.

**Phase 0 text** (`PHASE-0-infrastructure.md`). Job P2 is built on the owner's instruction of December 28, 2026; the PM changes that document when the owner has approved this plan, and until then this section is the record:

- PS-16, the `PortBinding` and `bind` signatures: `uses`.
- PS-16, "Defence in depth": the worker refuses a `humanOnly` token to subscribers; a `humanOnly` implementation may hold one.
- PS-16, "Wiring order at start-up", step 1 (the new refusals), step 2 (order and `get`; "implementations cannot depend on other ports" goes), step 3 (the worker's "never") and step 4 ("After start-up" stays true).
- §4.9, row "Only a human approver can trigger it (R2-B2)": "The worker cannot obtain the port at all".

---

## 5. USE CASES

**Common rules.** One use case is one Unit of Work. A failed check writes nothing, except the limit notice of §4.15. Every command runs: (1) `lockAndConfirm(uow, roles)` with the roles of the "Who" column; (2) the locks of §4.12; (3) **scope**: may this person know of the row, or of the shift or job named? If not, `404`; (4) the repeat rule of §4.5, or "already in that state"; (5) for a review command §4.3 rules 3 and 4, then state and business checks, in the order given; (6) the writes, then audit (§8) and event (§7). Steps 3 and 4 come before any state check or rule 3 or 4. One exception to their order: UC4-18 answers the sender's own exact repeat before scope (§4.5a). A refusal from `lockAndConfirm` poisons the unit, so no use case catches it. The router factories take `platform.userAuthority` from `deps.ports`; it is a required argument of every command. No command is exported on `index.ts`.

Body shape errors (`400 VALIDATION_ERROR`) are raised before the unit opens, except those that need a row (noted).

### 5.1 Submitting

"Own" means the actor is the worker, submitter or reporter of the row.

| ID | Use case | Who and scope | Locks after the user | Checks, in order | Writes |
|---|---|---|---|---|---|
| UC4-01 | Timesheet at shift end (`onShiftEnded`) | Operational's caller, a confirmed person, in Operational's unit. No route; no second `lockAndConfirm` except for a late acceptance | none of its own; late: §4.12 | **None for business reasons** (§4.8); with `lateAcceptance`, those of §4.7. Flags stored from the record and `getJobContext` | `submissions` (server id), `timesheet_submissions`, `timesheet_pricing` |
| UC4-02 | Correct or replace a timesheet | Any of the three roles; own shift | job `S`, predecessor `NKU` | Shift is own, else `404 SHIFT_NOT_FOUND`; replay; job open; the shift has a timesheet, else `422 CORRECTION_NOT_ALLOWED`; its latest is not pending or approved, else `409 TIMESHEET_EXISTS`; the reference is the latest rejected one, or empty if none, else `422 CORRECTION_REQUIRED`; `workedSeconds` at most the greater of 57,600 and the shift's own (`422 HOURS_ABOVE_LIMIT`); the break shorter than the greater of 16 hours and the shift from start to end, else `400` on `breakMinutes` (own; a correction on top follows it too) | New header and timesheet from the predecessor, with the stated time, break and notes; pricing copied (§4.5), `billable_seconds = worked_seconds` |
| UC4-03 | Submit a report (original, correction, replacement or re-entry) | Any of the three roles; own shift; a re-entry §4.16 | job `S`, predecessor `NKU` if referenced | Shift is own, or that of the row being re-entered, else `404 SHIFT_NOT_FOUND`; replay; for a re-entry the checks of §4.16; job open; shift ended, else `422 SHIFT_NOT_ENDED`; no live report, else `409 REPORT_EXISTS`; the reference rule as UC4-02 (`422 CORRECTION_REQUIRED`); lines and observations within §3.5 (`400`); every line's id is known to the catalogue, in use or not, else `422 USAGE_NOT_AVAILABLE`; files (below) | Header, report, lines, observations, file rows |
| UC4-04 | Submit an expense | Any of the three, ever assigned; with a reference, own, or a re-entry (§4.16) | job `S` (both jobs, ascending, if the reference is on another), predecessor `NKU` | a reference to a direct cost, `422 CORRECTION_NOT_ALLOWED` (§4.5); `wasEverAssigned` (of the author), else `404`; replay; grace period, for a first-time one (§4.5); job state (§4.5; a finished job makes a late cost); with a reference: an expense of the sender as author (`404`; a re-entry §4.16), `rejected` (`422 CORRECTION_NOT_ALLOWED`), no counting correction (`409 CORRECTION_EXISTS`); `sourceIssueId` is an issue of this job reported by the author, else `404 ISSUE_NOT_FOUND`; `dateIncurred` not after today at UTC+14 (`400`); files | Header (`requires_ceo` per §4.3, `arrived_late`, `work_of`), expense, receipt row |
| UC4-05 | Submit an issue | Any of the three, ever assigned | job `S` | `wasEverAssigned`, else `404`; replay; grace period (§4.5); job state (§4.5); files | `issue_logs` (`site_id` from the job), photo rows |
| UC4-18 | Add a direct cost (§4.5a) | `ceo`, `pm` (of the job) | job `S` | The order of §4.5a: job; the sender's own exact repeat; scope; any other known id; state, date, provider, limits | Header, expense, receipt row; for a CEO's own without a receipt, the approval of §4.7 and its records |

**Phase 3 calls.** The job `S` lock is `lockJobForSubmission`, which also gives the job's status (`null`: `404`). UC4-02 and 03 read a shift's owner and times with `getShiftRecord`, where an open shift has `endedAt = null`. UC4-04 and 05 use `wasEverAssigned` and `getLastRemoval` (`removedAt`, `itemsUntil`); UC4-05 takes the site from `getJobContext`. Each table is written with one multi-row insert; file rows in ascending `file_id`, so two requests naming the same ids cannot deadlock.

**Files in a submission** (UC4-03 to 05): counts and types of §4.13 (`400`). A new file id is unused (`409 FILE_ID_IN_USE`). A carried file names `copiedFromFileId`: an arrived file of the row in `rejectedSubmissionRef` (`404`), with the same purpose; type, size and key are copied from it. From a rejected re-entry, the author of the work may carry only the files that came from their own row (§4.16), else `404`.

A new row answers `201`; a repeat answers `200`.

UC4-02 to 05 and 18 also apply the limits of §4.15, after their other row checks and before any write. At a limit the use case **returns** the refusal rather than throwing, so the unit commits the notice; the route answers `429` after the commit.

### 5.2 Reviewing

| ID | Use case | Who and scope | Locks after the user | Checks, in order | Writes |
|---|---|---|---|---|---|
| UC4-06 | Withdraw | Any of the three; own | job `S`, submission `NKU` | Own, else `404`; `withdrawn` answers; other final, `409 ALREADY_DECIDED`; opened, `409 REVIEW_STARTED` (a direct cost its sender opened first counts as not opened, §4.2) | `status`, `withdrawn_at` |
| UC4-07 | Open | `ceo`, `pm` | job `S`, submission `NKU` | Scope; opened or final answers with no write; rules 3 and 4 | `opened_at`, `opened_by` |
| UC4-08 | Approve | `ceo`, `pm` | job `S`, submission `NKU` | §4.7 steps 1 to 7 (`409 OPEN_REQUIRED`, `409 CONTENT_CHANGED`); `billableSeconds` below 1 is `400`, above worked `422 BILLABLE_OUT_OF_RANGE`, a reason exactly when lower (`422 REASON_REQUIRED` if missing, `400` if given when not lower); for a timesheet that overlaps an approved one, `confirmedOverlaps` (`409 OVERLAP_NOT_CONFIRMED`); for a report, `stockLocations` (§4.7: `400`; from 4a job M3, `422 LOCATION_NOT_ALLOWED`; `422 LOCATION_NOT_AVAILABLE`) | §4.7 steps 8 to 12 |
| UC4-09 | Reject | `ceo`, `pm` | job `S`, submission `NKU` | Scope; `rejected` answers; rules 3 and 4; `approved` or `withdrawn`, `409 ALREADY_DECIDED`; job open, or a late cost | `rejections`, `status`, `decided_*` |
| UC4-17 | Correct on top (§4.16a) | `ceo`, `pm` | job `S`, submission `NKU` | §4.16a, in its order | `item_corrections` |

A type in the path that is not the row's type is `404`. A repeat of UC4-08 answers with the stored row whatever well-formed inputs it carries.

### 5.3 Issues

All `ceo` or `pm`; locks job `S`, issue `NKU`; checks: scope (`404`); the stamp already set answers (§4.2); job open (`422 JOB_NOT_OPEN`); the state of the table in §4.2 (`422 INVALID_TRANSITION`). A manager may handle a problem they reported themselves: rule 3 of §4.3 is for submissions, handling a problem moves no money, and a job often has one manager.

| ID | Use case | Further checks | Writes |
|---|---|---|---|
| UC4-10 | Acknowledge | — | `status`, `acknowledged_*` |
| UC4-11 | Mark in progress | — | `status`, `in_progress_*` |
| UC4-12 | Resolve | `resolutionNote` ≤ 2000 | `status`, `resolved_*`, note |
| UC4-13 | Close | From `resolved`: `reason` must be absent or blank (`400`). From `open` or `acknowledged`: a PM is `403`; `reason` required (`422 REASON_REQUIRED`). From `in_progress`: `422 INVALID_TRANSITION` | `status`, `closed_*`, reason |

### 5.4 Files and closure

| ID | Use case | Who and scope | Checks and effects |
|---|---|---|---|
| UC4-14 | Ask for an upload URL | Any of the three; own | The file's owner row is own, else `404`; already arrived: answers `arrived: true`, no URL; decided or withdrawn submission, `closed` issue or `resolved` one past 7 days, `422 UPLOAD_CLOSED`; job `closed` or `cancelled` and not a late cost, `422 JOB_NOT_OPEN`; storage unavailable, `503 FILES_UNAVAILABLE`. Writes nothing |
| UC4-15 | Confirm an upload | Same | §4.13. Nothing in the incoming place, `422 UPLOAD_MISSING`; size or leading bytes differ, `422 UPLOAD_MISMATCH`; then locks (job `S`, owner `NKU`, file `NKU`), checks the owner and the job again, writes `storage_key`, `uploaded_at`. An arrived file answers with no write, and drops an incoming object that a lost answer left |
| UC4-16 | Confirm financial closure | `ceo` | `lockAndConfirm`; job exists (`404`); a job already `closed` (read by `getJobContext`) answers `closed` and writes nothing, so a lost reply is safe. Of two closes at once, the loser gets `422 JOB_NOT_OPEN` and its resend answers `closed`. Two closes at once come from two CEOs (one CEO's own lock serialises them). Then §4.9 steps 2 to 6. The port's refusals pass through: `INVALID_TRANSITION` (not `pending_closure`), `SHIFT_IN_PROGRESS`, `JOB_NOT_OPEN` (cancelled); `ISSUE_UNACKNOWLEDGED`, `UNFINISHED_ITEMS` |

### 5.5 Queries

One unit, no lock, no write. Q4-05 calls `listManagedJobIds` with no status filter. **A PM's pending set** (Q4-01, Q4-09, the pending count of Q4-10): `listManagedJobIds` with the three open statuses; plus the distinct `job_id` of the company's pending `arrived_late` rows (the partial index of §3.12), kept where `getJobContexts`, in batches, names this PM. The PM's history is not read for it. Each takes its scope from `access-policy.ts` (§4.4) and uses the response type of the route.

| ID | Query | Who | Scope |
|---|---|---|---|
| Q4-01 | Review queue: pending submissions | `ceo`, `pm` | Company. A PM: the managed jobs that are `scheduled`, `active` or `pending_closure`, and pending late costs on jobs they manage (below) |
| Q4-02 | Submission history; `status=decided` is the list of decided items | `ceo`, `pm` | Company; all a PM's managed jobs, finished ones included |
| Q4-03 | Submission for review, by type | `ceo`, `pm` | Same; content as §4.2 (`openRequired`) |
| Q4-04 | My submissions; one of mine | Any of the three | Own, and rows with `work_of` = the actor and status `rejected` |
| Q4-05 | Issues; one issue | `ceo`, `pm` | Company; managed jobs |
| Q4-06 | My issues; one of mine | Any of the three | Own |
| Q4-07 | Download URL of a file | Any of the three | §4.4: own (submitter route), or the reviewer's scope (management route). There, a possible decider of a pending, unopened submission gets `409 OPEN_REQUIRED`. On a re-entry the author of the work, by the submitter route, reaches only their own carried files, and its sender only while they may review it (§4.16). A file not arrived: `404` |
| Q4-08 | Closure preview | `ceo` | Company |
| Q4-09 | Advisory priorities | `ceo`, `pm` | As Q4-01 |
| Q4-10 | Advisory analytics | `ceo`, `pm` | The pending count as Q4-01. A PM's own decisions: all their managed jobs, finished ones included |

---

## 6. API

One namespace, `/api/v1/review-centre`, owned by this module (`/jobs` and `/workers` belong to Operational). Platform token and tenant check as built. No portal route and no public route.

**Rules for every route** are Phase 3 §6's (UUID params, strict schemas, role refused before any row is read, `404` outside scope, `201` and `200`, no `DELETE`, a strict output schema for the route and role). The one addition: `OWN_SUBMISSION` and `CEO_REQUIRED` are `403`s decided after the row is read, after the `404` test and after the "already in that state" answer (§4.3).

### 6.1 Submitter routes (`ceo`, `pm`, `worker`; always the token's user)

| Route (under `/review-centre/me`) | Use case | Body or query |
|---|---|---|
| `POST /timesheets` | UC4-02 | `submissionId, shiftId, rejectedSubmissionRef?, workedSeconds, breakMinutes, notes?, capturedAt?, offlineQueued, deviceId?` |
| `POST /reports` | UC4-03 | `submissionId, shiftId, rejectedSubmissionRef?, workSummary, stockLines[{stockItemId, quantity, notes?}], equipmentLines[{assetId, durationMinutes, notes?}], observations[{type, description, photos[FileDecl]}], photos[FileDecl], capturedAt?, offlineQueued, deviceId?` |
| `POST /expenses` | UC4-04 | `submissionId, jobId, amount, currency?, category, dateIncurred, description, billableToClient, sourceIssueId?, rejectedSubmissionRef?, receipt?: FileDecl, capturedAt?, offlineQueued, deviceId?` |
| `POST /issues` | UC4-05 | `issueId, jobId, issueType, severity, title, description, costRequest, photos[FileDecl], capturedAt?, offlineQueued, deviceId?` |
| `POST /submissions/:submissionId/withdraw` | UC4-06 | — |
| `POST /files/:fileId/upload`, `/confirm` | UC4-14, 15 | — |
| `GET /files/:fileId` | Q4-07 | |
| `GET /submissions`, `/submissions/:submissionId` | Q4-04 | `type`, `status`, `jobId` |
| `GET /issues`, `/issues/:issueId` | Q4-06 | `status`, `jobId` |

`FileDecl` is `{fileId, contentType, byteSize}`, or `{fileId, copiedFromFileId}`. `amount` and `quantity` are decimal strings. A CEO or PM who was never on the job gets `404`, as anyone does. This is deliberate: these are the worker's own routes, and D-25's wider sight does not reach them.

### 6.2 Management routes (`ceo`, `pm`; "CEO" marks a CEO-only route)

| Route (under `/review-centre`) | Use case | Body or query |
|---|---|---|
| `GET /queue` | Q4-01 | `type`, `jobId`, `submitterId` |
| `GET /submissions` | Q4-02 | `type`, `status` (a status, or `decided`: approved and rejected), `jobId`, `submitterId` |
| `GET /timesheets/:submissionId`, `/reports/…`, `/expenses/…` | Q4-03 | |
| `POST /direct-costs` | UC4-18 | `submissionId, jobId, amount, currency?, category, dateIncurred, description, billableToClient, reason, receipt?: {fileId, contentType, byteSize}, capturedAt?` |
| `POST /{timesheets\|reports\|expenses}/:submissionId/open` | UC4-07 | — |
| `POST /timesheets/:submissionId/approve` | UC4-08 | `reviewToken, billableSeconds?, billableAdjustmentReason?, confirmedOverlaps?: uuid[]` (at most 5,000) |
| `POST /reports/:submissionId/approve` | UC4-08 | `reviewToken, stockLocations?[{lineNo, locationId}]` (at most 50) |
| `POST /expenses/:submissionId/approve` | UC4-08 | `reviewToken, receiptOverrideReason?` |
| `POST /{timesheets\|reports\|expenses}/:submissionId/reject` | UC4-09 | `reason` |
| `GET /issues`, `/issues/:issueId` | Q4-05 | `status`, `severity`, `jobId`, `reporterId` |
| `POST /issues/:issueId/acknowledge`, `/start`, `/resolve`, `/close` | UC4-10 to 13 | `resolutionNote?` (resolve), `reason?` (close) |
| `POST /submissions/:submissionId/corrections` | UC4-17 | `correctionId, afterCorrectionNo, reason, changes[{field, lineNo?, value}]` (1 to 50) |
| `GET /files/:fileId` | Q4-07 | |
| `GET /jobs/:jobId/closure` (CEO) | Q4-08 | |
| `POST /jobs/:jobId/closure` (CEO) | UC4-16 | `notes?` (≤ the limit of Operational's closure notes; blank counts as none), `acknowledged?: [{kind, id}]` (at most 5,000; `kind` from Operational's list; an id is lower-cased before it is compared). Both are checked before anything is locked. The two limits and the kinds are Operational's exports |
| `GET /advisory/priorities`, `/advisory/analytics` | Q4-09, 10 | |

There is no batch route and no route that changes a submission's content: a correction on top stands beside it.

A `status=closed` filter on issues includes `resolved` issues past 7 days; `status=resolved` leaves them out (§4.2). A `jobId` or id outside scope in a query gives an empty list or `404`, never another job's rows.

### 6.3 Response shapes

`PersonRef` is `{userId, displayName, archived}`. The ids of an answer are deduplicated and asked of Identity in batches of at most 200. `archived` is status `deactivated`, read with `getUserContexts` as Phase 3 §4.12, so a reviewer sees before rejecting that the author cannot correct. `FileRef` is `{fileId, purpose, position, observationNo, contentType, byteSize, arrived}`. `UnfinishedItem` is `{kind, id}` (§4.9). `ItemCorrection` is `{correctionId, submissionId, correctionNo, correctedBy: PersonRef, correctedAt, reason, changes[{field, lineNo, previous, value}]}`. `Flag` is `{code, …}` with the codes of §4.5, one entry for each code. `overlap` adds `rows[{jobId, startedAt, endedAt, status, managerId, submissionId?}]`, one for each other shift; `same_day_expenses`, `same_cost_other_sender` and `uncorrected_ceo_expense` add `rows[{submissionId, status, requiresCeo}]`, one for each other expense; the usage flags add `lines[{lineNo, id}]`. The others are the code alone.

**Management.**

| Type | Fields |
|---|---|
| `QueueItem` | `submissionId, type, job{jobId,title}, submitter: PersonRef` (of a direct cost, who added it), `isDirect, enteredFor: PersonRef\|null, submittedAt, status, requiresCeo, arrivedLate, opened, isCorrection, canDecide`. The queue answer also has `approvalAvailable` and `limitNotices: [{account: PersonRef, jobs: [{jobId, title}], warning: boolean, limits: code[], handEntries: boolean, enteredBy: PersonRef[]}]`, beside `data` and only on the first page (`warning`: over a warning threshold now; `handEntries`: the account is named for what they entered for others) (§4.15) |
| `Summary` (history) | `QueueItem` without `canDecide`, plus `decidedAt, decidedBy: PersonRef\|null, correctionCount` |
| Detail, not yet opened | `Summary` fields, `openRequired: true`, `canDecide: true`. Nothing else. (Priorities, below, name what to look at before an item is opened, by code only) |
| Detail, common | `Summary` fields, `openRequired: false`, `canDecide, canApprove, canReenter, reviewToken, openedBy, capturedAt, offlineQueued, flags[], rejectionReason, corrections: ItemCorrection[], chain[{submissionId, status, submittedAt, correctionCount}], chainHasHidden`. `canReenter`: §4.16's checks would pass for this viewer now. The chain leaves out entries on jobs outside the viewer's scope, and `chainHasHidden` says there are some |
| + timesheet | `shiftId, startedAt, endedAt, breakMinutes, workedSeconds, notes, pmClosed, pmClosedBy, pmCloseReason, recordedBy, startReceivedAt, endReceivedAt, pricing{rate, rateCurrency, rateSource, rateSetBy, billableSeconds, grossValue, billableAdjustmentReason}` (`pricing` is `null` for a PM who could not check this timesheet, §4.4), `heldShiftId`, `firstHours{submissionId, workedSeconds, breakMinutes}` (what the shift's first timesheet said, or `null` when this is the first: with a reference or not, a reviewer sees what changed) |
| + report | `shiftId, shiftStartedAt, shiftEndedAt, workSummary, stockLines[{lineNo, stockItemId, name, unit, status, quantity, notes, suggestedLocation: {locationId, name}\|null}], equipmentLines[{lineNo, assetId, name, status, durationMinutes, notes}], observations[{observationNo, type, description, photos: FileRef[]}], photos: FileRef[]` |
| + expense | `amount, currency, category, dateIncurred, description, billableToClient, sourceIssueId, assignmentRemovedAt, receipt: FileRef\|null, receiptOverrideReason, directReason` (`null` unless direct) |
| `IssueView` | `issueId, job, siteId, reporter, issueType, severity, title, description, costRequest, status, createdAt, capturedAt, offlineQueued, assignmentRemovedAt, stamps (who and when), resolutionNote, closeReason, photos: FileRef[], expenseSubmissionIds[], flags[]` |
| `ClosurePreview` | `jobStatus, pending: Summary[], shiftsInProgress: [{shiftId, worker: PersonRef, startedAt}] (closing is refused until they end), unacknowledgedIssueIds, unfinished: UnfinishedItem[]` (everything of §4.9, from the same function as the close), and to show this module's: `uncorrectedRejections: Summary[], unreplacedWithdrawals: Summary[], issues: [{issueId, severity, status, title}]` |

`canDecide` is rules 1 to 4 and a pending row; `canApprove` also needs an available provider. `canDecide` does not promise every decision: on one's own direct cost it is true for a CEO, who may approve and not reject, so a client offers no Reject there (`submitter` is the viewer and `isDirect`).

**Direct costs.** `canWithdraw` is true for a pending one that nobody has opened **or that its own sender opened first** (so the read of one's own rows takes `opened_by`). `canCorrect` and `canReenter` are false for every direct cost, whatever its status.

**Submitter** (own types, never the above with fields removed). `MySubmission`: `submissionId, type, jobId, shiftId, status, submittedAt, rejectedSubmissionRef, rejectionReason, canWithdraw, canCorrect`, and by type: timesheet `startedAt, endedAt, breakMinutes, workedSeconds, notes, pmClosed`; report as sent; expense as sent (amount, currency and billable mark included), with `isDirect` and `directReason` (the sender's own words; `null` unless direct). Files as `FileRef`. No rate, billable time, value, flag, reviewer, decision time or override reason. `MyIssue`: the issue as sent, `status`, `resolutionNote`, photos. `canCorrect` is true when §4.5 would accept a correction or replacement now, the limits of §4.15 aside.

**Closure** answers one of: `200 {outcome: "closed"}`; `200 {outcome: "blocked", pending: Summary[]}` (the blocked attempt is recorded, so it is not an error status); `422 ISSUE_UNACKNOWLEDGED` with `details.issueIds`; `409 UNFINISHED_ITEMS` with `details.items`, everything unfinished now. The last two write nothing. The client shows the list and resends with what the person confirmed.

**Response of each command** (`201` or `200`; a repeat answers the same type).

| Command | Answers |
|---|---|
| `POST /me/timesheets`, `/me/reports`, `/me/expenses`, `/me/submissions/…/withdraw` | `MySubmission` |
| `POST /direct-costs` | The expense detail, `openRequired: false`, to its sender whether opened or not, with its flags: a duplicate shows here. A repeat answers the same type; to a sender whose scope has left the job, with `flags` and `corrections` empty, `canDecide` and `canApprove` false, and `openedBy`, `decidedBy`, `decidedAt`, `receiptOverrideReason` and `reviewToken` `null` (they speak of other people and their items; `MySubmission` withholds them and the PM's `GET` is `404`) |
| `POST /me/issues` | `MyIssue` |
| `POST /me/files/…/upload` | Upload (below) |
| `POST /me/files/…/confirm` | `200` `FileRef`, a repeat the same |
| `POST …/open`, `/approve`, `/reject` | The type's detail, `openRequired: false`. `POST /reports/…/approve` adds `applied` (§4.7), or `applied: null` on a repeat |
| `POST /issues/…/acknowledge`, `/start`, `/resolve`, `/close` | `IssueView` |
| `POST /submissions/…/corrections` | `ItemCorrection` (`201`; `200` on a repeat) |
| `POST /jobs/…/closure` | Closure (above) |

**Upload** answers `{arrived: true}` or `{arrived: false, url, method: "PUT", headers, expiresAt}`. **Download** answers `{url, expiresAt}`.

**Advisory.** Priorities: the queue items, in the queue's order, each with `band` (`high`, `medium`, `low`), `reasons[]` and `checks[]`. Own rule: `high` if `requiresCeo`, or a flag `receipt_missing`, `overlap`, `hours_differ` or `uncorrected_ceo_expense`, or waiting more than 5 days; else `medium` if more than 2 days; else `low`. `reasons[]` holds `requires_ceo`, `receipt_missing`, `overlap`, `hours_differ`, `uncorrected_ceo_expense`, `waiting_over_5_days` or `waiting_over_2_days` (never both: the longer one stands alone; also beside another reason). `checks[]` holds `receipt` (`receipt_missing`), `hours` (`overlap`, `hours_differ`), `related_expenses` (`same_day_expenses`, `uncorrected_ceo_expense`) or `photos` (`files_missing`): what to look at, never "approve" or "reject". Analytics: `pending.<type>`; `decisions.<type>.approved` and `.rejected` of the last 30 days; `medianHoursToDecision`, the median hours from submission to decision over the same decisions but for late hours and a CEO's own direct costs approved as they are added, which are decided as they are stored, to one decimal, `null` where there is none. Both carry `advisory: true` at the top of the answer, for priorities beside the page of items. No amounts.

### 6.4 Refusals

| Code | Status | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Shape, limits of §3 and §4.13, or a field that must be absent |
| `SUBMISSION_LIMIT_REACHED` (`Retry-After`; `details.retryAfterSeconds, limits[], jobId?`) | 429 | §4.15: UC4-02 to 05 and 18 |
| `FORBIDDEN` | 403 | Role not listed; `lockAndConfirm` refuses; PM closes an issue from `open` or `acknowledged` |
| `OWN_SUBMISSION`, `CEO_REQUIRED` | 403 | §4.3 rules 3 and 4; `OWN_SUBMISSION` also §4.16a |
| `NOT_FOUND` | 404 | Outside scope or company, or no such row |
| `SHIFT_NOT_FOUND`, `ISSUE_NOT_FOUND` | 404 | The named shift or source issue is not the sender's |
| `SUBMISSION_KEY_REUSED`, `FILE_ID_IN_USE` | 409 | §4.5, §4.13 |
| `OVERLAP_NOT_CONFIRMED` (`details.records`) | 409 | A timesheet overlapping an approved one; for a late acceptance, also a rejected or withdrawn one (§4.7) |
| `TIMESHEET_EXISTS`, `REPORT_EXISTS`, `CORRECTION_EXISTS` | 409 | §4.5 lineage |
| `ALREADY_DECIDED`, `REVIEW_STARTED` | 409 | §4.2 |
| `UNFINISHED_ITEMS` (`details.items`) | 409 | §4.9 step 5 |
| `CORRECT_THE_RECORD` | 409 | §4.16a |
| `ISSUE_UNACKNOWLEDGED` (`details.issueIds`) | 422 | §4.9 step 4 |
| `GRACE_PERIOD_ENDED` | 422 | §4.5: a first-time cost or issue after the grace period |
| `HOURS_ABOVE_LIMIT` (`details.maxSeconds`) | 422 | UC4-02 (D-33) |
| `CONTENT_CHANGED`, `OPEN_REQUIRED` | 409 | §4.7 step 7; Q4-07; §4.16a |
| `JOB_NOT_OPEN`, `JOB_NOT_ACTIVE` | 422 | §4.5 job state |
| `SHIFT_NOT_ENDED`, `CORRECTION_REQUIRED` (`details.rejectedSubmissionId`), `CORRECTION_NOT_ALLOWED`, `USAGE_NOT_AVAILABLE` | 422 | §5.1 |
| `RECEIPT_REASON_REQUIRED`, `REASON_REQUIRED`, `BILLABLE_OUT_OF_RANGE` | 422 | UC4-08, 13 |
| `LOCATION_NOT_AVAILABLE` (`details.lineNos`, when known) | 422 | UC4-08, from the effects port (§4.7) |
| `LOCATION_NOT_ALLOWED` (`details.lineNos`) | 422 | UC4-08, **from 4a job M3**: `judgeNamedLocations` refuses a location named by hand (D-45, §4.7) |
| `INVALID_TRANSITION`, `SHIFT_IN_PROGRESS` | 422 | Issues; closure |
| `UPLOAD_CLOSED`, `UPLOAD_MISSING`, `UPLOAD_MISMATCH` | 422 | UC4-14, 15 |
| `APPROVAL_UNAVAILABLE`, `FILES_UNAVAILABLE` | 503 | No effects provider; no storage adapter |

The app treats `FILES_UNAVAILABLE` as "retry later". A database refusal (§3.11) that slips through is `500`.

Lists use the Phase 1 pagination helper with the orders and indexes of §3.12, the one place they are stated. No free-text search. Q4-09 pages as Q4-01. Q4-08 and Q4-10 are not paged: a preview lists every row of the job, oldest first, because each item must be named.

### 6.5 Storage

**Interface** (`server/platform`; no package is added). `signUpload(key, contentType, byteSize)` and `signDownload(key, contentType)` → `{ url, method, expiresAt }`; `copy(from, to)` → false when there is no source; `inspect(key)` → `{ byteSize, head }` (the first 16 bytes) or null; `delete(key)`, silent when absent.

**Added for the client portal (D-59; Phase 6a §4.5, PA6a-10).**

- `copyWithoutMetadata(from, to, contentType)`: a JPEG or PNG copied with only what draws it, to a new `files/` key; false when there is no source. A picture that cannot be read, is not of the type named, or is of any other type is `UnreadablePictureError`. One picture at a time in the process.
- `signDownload(key, contentType, lifetimeSeconds?)`: 1 to 900 seconds, 900 when not given. A link for a client is asked for with `PORTAL_URL_LIFETIME_SECONDS` (60).
- Both copies are between keys of one company only, and neither replaces an object that is there.

**The Phase 9 adapter must keep all of this:** the stripping (`files/pictures.ts` serves it unchanged), the shorter life, one company per copy, and a copy whose last step fails when the target exists.

**Wiring (OQ4-29).** `buildRegistries` makes `deps`, and `startApi` calls it before `createApiApp`. So:

- `BuildRegistriesOptions.fileStorage` is optional; the default is built there. `Registries.fileStorage` carries the instance, and `deps.fileStorage` is that same object. `createApiApp` mounts `/files-local` from it.
- `createApiApp.fileStorage` is passed on only when it builds the registries itself; giving it with `registries` throws.
- The route is a member of the platform's own type, not of what modules get.
- The **worker** gets the refusing adapter: a URL signed with its own secret would fail at the API, and no subscriber needs storage. So does `script`'s `Registries`; it builds no `deps`.

**Adapters.** `NODE_ENV` not `production`, API: local disk under `.data/files` in the working folder. **Nothing is created until the first write.** `production`, until Phase 9: every operation throws `503 FILES_UNAVAILABLE`, and it never falls back to disk. Submissions are still accepted; their files stay absent. A later adapter for tests is exported from `platform/testing` with its root folder and clock as arguments.

**Keys** are built by the server: `<company_id>/incoming/<file_id>` or `<company_id>/files/<uuid>`. Every operation and the route first match `^<uuid>/(incoming|files)/<uuid>$`, lower case, and refuse anything else, so no `..`, separator or absolute path gets near the disk. Before reading or writing, the real path of the parent folder must be the expected one under the real root, and an existing target must be a regular file (`lstat`). `O_NOFOLLOW` is not relied on: Windows has none.

**URL and signature.** `/files-local/<key>?e=<epoch seconds>&t=<content type>&s=<byte size, uploads only>&sig=<64 hex>`. `sig` is HMAC-SHA256 over `v1`, the method, the key, `e`, `t` and `s`, joined by line breaks. The key is 32 random bytes made with the adapter: **no new environment variable**, and URLs die with the process. The route checks the form and length of `sig` before `timingSafeEqual`, refuses a repeated or unknown parameter, and checks expiry **when the request starts**. Every such refusal is the same `403 FORBIDDEN`, and no body is read.

**Lifetimes (own):** upload and download 15 minutes. **Not single use:** §4.13 relies on a retried upload, a later upload replaces the incoming object only, and a download URL works for whoever holds it until it expires.

**The route.** Outside `/api`, so it has no JSON parser, no authentication (the signature is the permission) and no CORS (same origin; the app has neither Helmet nor a rate limiter). Order: the app's request id and request logger, `securityHeaders` (`no-store`, `nosniff`, `no-referrer`, framing refused), the files router, not-found, the error handler. It is **mounted whenever the app is in full mode**, production included (where it answers `503`), so no `/files-local` path ever reaches the frontend's `index.html`; in frontend-only mode it answers as `/api` does.

**Upload (`PUT`).** The limit is the signed size, and never above 10,485,760 whatever was signed; `signUpload` refuses a larger one. A `Content-Encoding` other than `identity` is `415`. A `Content-Length` that differs from the signed size is refused before reading (`413` above, `400` below). The body is piped to `<target>.<random>.part`, opened with `wx`, counting bytes; nothing holds it all in memory. Past the limit: stop writing, answer `413` with `Connection: close` (the connection is not destroyed before the answer is sent). Short at the end: `400`. Only an exact size is renamed over the target; `204`. On any error or a broken connection the `.part` file is removed. The request's `Content-Type` is ignored. A `.part` left by a crash matches no key.

**Download (`GET`).** `200` with `Content-Type` the signed `t` (one of the three of §4.13), `Content-Length`, `Content-Disposition: attachment; filename="<name>.<ext of t>"`, and the headers above. A missing object is `404`. No ranges, no `ETag`.

**Logs and errors.** `requestLogger` writes no line for `/files-local`, and the error handler logs the route template only, so no signed URL or query string is logged. **A file system error is never passed on:** its message names the path, so the adapter replaces it with an error of its own that does not.

**Unit tests of job P1:** both URLs work; a changed method, key, `e`, `t`, `s` or `sig`, a repeated parameter, an expired one and another instance's are refused alike; bad keys are refused by signing and by the route; a junction from a company folder to elsewhere is refused; exact size stored; one byte more, with and without `Content-Length`, `413`; short `400`; a broken upload; after each failure no target and no `.part`; a JSON content type stored as bytes; `Content-Encoding` refused; download headers and `404`; `copy`, `inspect`, `delete`, also of nothing; production: every operation and the route `503`, no folder; construction makes no folder; no log line or error message holds a signature or a path; `deps.fileStorage` is `registries.fileStorage`; both options to `createApiApp` throw; the worker's refuses.

**Left to Phase 9** (obligations): a clean-up of abandoned objects, under `incoming/` above all; and a production adapter whose downloads are bound to `attachment`, `nosniff` and the signed type, and whose uploads are bound to the signed type and the declared size (without that the byte limit of §4.15 does not hold).

---

## 7. EVENTS

Owned by `review_centre`, recorded through `uow.events` in the writing unit, `jobRequired: true`, **consumed by nothing in this phase**. A consumer later removes duplicates by the event id (Phase 0). The module consumes no event: `ShiftEnded` and `JobClosed` are not subscribed (C4-11). A repeat or an "already in that state" answer records nothing.

| Event | Source object | Payload |
|---|---|---|
| `TimesheetSubmitted`, `ReportSubmitted`, `ExpenseSubmitted` | the submission | `submissionId, jobId, submitterId, requiresCeo` |
| `TimesheetResubmitted`, `ReportResubmitted`, `ExpenseResubmitted` | the submission | the same, plus `rejectedSubmissionRef`; report and expense also `workOf` (null unless a re-entry) |
| `TimesheetApproved`, `ReportApproved`, `ExpenseApproved` | the submission | `submissionId, jobId, submitterId, requiresCeo, approvedBy` |
| `TimesheetRejected`, `ReportRejected`, `ExpenseRejected` | the submission | `submissionId, jobId, submitterId, requiresCeo, rejectedBy` |
| `TimesheetWithdrawn`, `ReportWithdrawn`, `ExpenseWithdrawn` | the submission | `submissionId, jobId, submitterId` |
| `IssueSubmitted` | the issue | `issueId, jobId, siteId, reporterId, issueType, severity, costRequest` |
| `IssueAcknowledged`, `IssueInProgress`, `IssueResolved`, `IssueClosed` | the issue | `issueId, jobId, siteId, reporterId, severity` |
| `SubmissionCorrected` | the submission | `submissionId, jobId, correctionId` |

On a direct cost, and only there, the `Expense…` events also carry `isDirect: true`; `submitterId` is who added it, and no event of one names a worker. A consumer must not take `submitterId` for a worker. Phase 7 tells the adder of a decision by that id.

Never an amount, a reason, a title, a description or a file.

---

## 8. AUDIT

Every type is registered to `review_centre` with `jobRequired: true` and written in the unit of the change; a failed write rolls the change back. `jobId` and `externalReference` are the job; `sourceObjectType`, named as built code names objects, is `Timesheet`, `Report`, `Expense` or `Issue` (`SubmissionLimitNotice`, with the `notice_id`, for a limit). Issue entries carry `siteId`. No free text is a value except the reasons named below.

| Type | When | Values (previous → new) | Part |
|---|---|---|---|
| `submission_limit_reached` (own; a new type) | a refused request inserts at least one notice (§4.15); one entry however many | — → the codes inserted and their window counts | 4.2 |
| `timesheet_pending_review` | UC4-01, 02 | — → status, times, break, worked seconds, rate, currency, source, `pmClosed`, stored flags | 4.1 |
| `report_submitted`, `report_pending_review` | UC4-03 | — → shift id, counts of lines and observations; — → status | 4.2 |
| `expense_submitted`, `expense_pending_review` | UC4-04 | — → amount, currency, category, date incurred, billable, `assignmentRemovedAt`, `arrivedLate`; — → status | 4.2 |
| `submission_pending_review` | every new submission | — → status, type, `requiresCeo` | 4.1 |
| `issue_expense_linked` | expense with a source issue; destination the expense submission | — | 4.2 |
| `expense_direct_cost_added` (a new type) | UC4-18, with the other entries of a new expense | — → **reason** | §11.4 |
| `issue_submitted` | UC4-05 | — → status, issue type, severity, `costRequest`, `assignmentRemovedAt` | 4.2 |
| `timesheet_resubmitted`; `submission_correction_created`, `submission_resubmitted` | a correction (a reference exists) | — → `rejectedSubmissionRef` | 4.3 |
| `report_resubmitted`, `expense_resubmitted` | the same | — → `rejectedSubmissionRef`, every value of `report_submitted` or `expense_submitted`, `workOf` for a re-entry, and `previousJobId` when the correction moves to another job | 4.3 |
| `submission_withdrawn` | UC4-06 | status | 4.3 |
| `timesheet_approved`, `report_approved`, `expense_approved` | UC4-08; destination the first record made | status; amounts, rate, billable seconds, gross value (by type), a report's `stockLocations` overrides, the flags computed now, ids of arrived files; `approverEnteredHours` (every timesheet), `workOf`, `onlyCeo: true` and `isDirect: true` where they apply; records made in metadata; for late hours also `heldShiftId`, `acceptedAt`, `acceptedOwnEntry` | 4.3 |
| `submission_approved` | approval of a correction | status | 4.3 |
| `timesheet_billable_hours_adjusted` | billable lowered | billable seconds, previous and new; **reason**. No gross value: it does not change (D-47) | 4.3 |
| `timesheet_overlap_confirmed` (own; a new type) | approval naming overlaps (§4.7) | — → the confirmed ids and `confirmedOwnEntry` | 4.3 |
| `expense_receipt_override` | approved without a receipt | — → **reason** | 4.3 |
| `expense_billable_approved` | approving a billable expense | — → amount, currency | 4.3 |
| `timesheet_rejected`, `report_rejected`, `expense_rejected`; `submission_rejected` | UC4-09 | status; **reason**; `onlyCeo: true` where it applies | 4.3 |
| `submission_corrected_on_top` (own; a new type) | UC4-17 | per change: field, line, and previous → new for every value that is not free text; `correctionNo`; **reason**. Free text stays in the append-only table | 4.3 |
| `issue_acknowledged`, `issue_in_progress`, `issue_resolved` | UC4-10 to 12 | status | 4.2 |
| `issue_closed` | UC4-13 | status; **reason** if given | 4.2 |
| `issue_ceo_closed` | close from `open` or `acknowledged`, with `issue_closed` | status; **reason** | 4.2 |

Where a correction writes the `…_resubmitted` entries, it writes its `…_pending_review` entries too, and `report_submitted` or `expense_submitted` is left out. A replacement of a withdrawn submission with no reference is audited as a new one. Opening, asking for URLs and a file arriving write nothing (C4-15, OQ4-28). Rates appear only in timesheet entries; the audit log has no read route here. **The phase that adds one must keep them from workers, and from a PM for every timesheet whose price §4.4 hides.**

Not written here: `shift_ended_timesheet_created`, `job_closed`, `job_closure_blocked` (Operational); `rejection_notified`, `issue_escalated` (Phase 7, OQ4-14); `inventory_mutation_created`, `equipment_usage_recorded` (Phase 5).

---

## 9. GATE TESTS

### 9.1 How the gate is run

Tests live in `server/tests/gate/phase-4-review-centre/`. `backend-test-engineer` writes them from this document, not from the implementation. Phase 3 §9.1 applies with its refusal words: **T** (a twin differing in one fact succeeds), exact status and code, **S** (rows, audit, events and stored files unchanged), **C** (SQLSTATE and constraint name), **G** (`42501` as the named role), **L** (hold the request after the earlier check, change the fact). Every refusal below implies **S** and **T**. The gate includes every earlier phase. The module engineer writes unit tests of the policy, state machines, flags, rounding and content comparison, and database tests in the module folder; they are not gate tests.

**Seams.** The app registers the real tenant, identity, Operational and Review Centre modules. For approval, `createReviewCentreModule({ requireApprovalEffects: true })` and a test-owned module that `bind`s a fake effects port, so the platform wrapper runs. A row that needs **no** provider builds the module's factory with `requireApprovalEffects: false` and binds nothing, never the production registry: once Phase 5 makes the port required by default, `false` is what leaves it optional. The fake records what it receives, calls `readApprovalForEffects`, answers by default with the records §4.7 requires, can write to a test table, answer short, and throw. A `usageCatalogue` fake is a factory option. A `FileStorage` fake is the `fileStorage` option of `createApiApp` (§6.5); the local adapter has its own rows. Files import a module's `index.ts` only. An app with the real Identity module needs `TWO_FACTOR_KEYS`, and sign-in has a second step for every role (an app code for a CEO or PM, an e-mail code for a worker; Phase 2 §4.13, D-22): use the harness's token helpers.

**Approvals** open the item first and carry a fresh token, unless the row says otherwise. **Seeding:** a submission seeded as the owner needs its header and child rows in one transaction, because the insert triggers stop the owner too.

**Users.** Companies A and B. In A: CEOs C1 and C2, PMs P1 and P2, workers W1 and W2. P1 manages job J1, P2 job J2. **Markers:** rates such as `7391.17` and marker strings in every free text.

### 9.2 Storage and schema (part 4.0 and schema rows)

| ID | Attack (protects) | Expected |
|---|---|---|
| G4-01 | A local URL with a changed key, method, expiry or signature; an expired one; a key with `..` or an absolute path (tenant separation, D-11) | Refused; nothing read or written outside the folder |
| G4-02 | Upload 10 MiB, then 10 MiB and one byte; upload with `Content-Type: application/json` | Stored; refused; stored as bytes, never parsed |
| G4-03 | `NODE_ENV=production`: every storage operation; look for a `.data` folder | `503 FILES_UNAVAILABLE`; none made |
| G4-04 | Sweep the logs after uploads and downloads | No signature, expiry or query string |
| G4-05 | List every column of `review` against a pinned list | Equal. Money about a timesheet only in `timesheet_pricing` |
| G4-06 | `DELETE`, `TRUNCATE` every table as app, worker, runtime and owner (D-05) | Refused; triggers stop the owner |
| G4-07 | Compare every grant with §3.10; `INSERT` a withheld column (`status`, `submitted_at`, a decision column) as app; any access as `ledger_worker`, `ledger_runtime` (Inv 8) | Equal; **G** |
| G4-08 | `UPDATE` each content column as app, then as owner (Inv 10, 11) | **G**; trigger |
| G4-09 | Every constraint, trigger and index of §3 by name or columns; break each check and key (as owner) | Present; **C** |
| G4-10 | A row in A naming B's job, shift, user, submission, issue or file; a timesheet whose shift is another worker's or job's (Inv 15, 16) | Foreign key, by name |

### 9.3 Shift end (part 4.1)

| ID | Attack | Expected |
|---|---|---|
| G4-11 | Start and end by worker, PM close, completed record, hand entry | One pending timesheet and price each, in the shift's unit; `shift_ended_timesheet_created` names it |
| G4-12 | Shifts of 1 ms, 30 s, 90.5 s; a break one second short of the duration | All accepted and stored; `worked_seconds` rounded up, never below 1 |
| G4-13 | Make the insert fail (owner-added constraint) during shift end (Financial Integrity) | `500`; the shift stays in progress; no row, audit or event; retry after removal succeeds once |
| G4-14 | Repeat the end; end twice at once | One timesheet (Inv 17, `INV4-02`) |
| G4-15 | Change the worker's rate after the end; read the stored price | The frozen rate; `gross_value` to the penny, a half-penny case rounding up |
| G4-16 | End after removal, start before assignment, end after completion; two overlapping shifts on two jobs | Each stored flag; all accepted |
| G4-17 | Call the port from system and subscriber contexts; start the app with `operationalModule` and no Review Centre | Refused; start-up refuses, naming the port |
| G4-119 | With marker rates, force each failure of `onShiftEnded` that exists (the pricing insert, the audit write, the event write) through shift end, completed record, hand entry and PM close; sweep answers and logs | Nothing stored; no marker anywhere. The accept half comes with part 4.3 |
| G4-120 | The real chain with no effects provider: accept late hours (the Review Centre's own `shiftEnded`) | `503 APPROVAL_UNAVAILABLE`; the record stays `held`; no shift, timesheet, audit or event |

### 9.4 Intake and files (part 4.2)

| ID | Attack | Expected |
|---|---|---|
| G4-18 | A report by W2 for W1's shift; by a PM for W1's; for an unknown shift; for an open one (Inv 15, 16) | `404 SHIFT_NOT_FOUND` three times; `422 SHIFT_NOT_ENDED` |
| G4-19 | A second report for one shift; two at once (Inv 17) | `409 REPORT_EXISTS`; one row |
| G4-20 | Each intake on `draft`, `scheduled`, `closed`, `cancelled` | §4.5's table |
| G4-21 | A worker, PM or CEO never assigned: expense, issue (Job Attribution) | `404` |
| G4-22 | W1 removed with `graceDays` 30 sends an expense and an issue with `captured_at` before, after, years off and absent; removed, re-assigned, removed; removed and re-assigned | All accepted; removal time = latest; none when assigned now |
| G4-23 | Resend each type with the same content, then after approval and after closure; change one field, one line, one file declaration; reuse the id as W2, as another type | `200` and no write; `409 SUBMISSION_KEY_REUSED`; S |
| G4-24 | Resend with only `capturedAt`, `offlineQueued`, `deviceId` changed | `200` |
| G4-25 | Amounts `0`, `0.001`, `-1`, `12.345`, a number not a string; the date today at UTC+14, then tomorrow; 51 lines (Inv 19) | `400`, but today is accepted; `_amount_check` by owner insert |
| G4-26 | `requiresCeo` for £500.00, £500.01, billable £1.00, EUR 1.00, and reports | No, yes, yes, yes, no |
| G4-27 | A stock line with the default catalogue; a report without lines; with a fake catalogue, an unknown id; a discontinued item and a retired asset. A client-sent unit | `422 USAGE_NOT_AVAILABLE`; accepted; `422`; **accepted**. `400` |
| G4-28 | An expense linked to W2's issue, another job's, an unknown one | `404 ISSUE_NOT_FOUND` |
| G4-29 | A file id already used; a fourth observation photo; a PDF as a photo; too large a size | `409 FILE_ID_IN_USE` (no `23505`); `400` |
| G4-30 | W2, P2, company B's CEO ask to upload, confirm and download W1's file | `404`; P2 too on upload |
| G4-31 | Confirm with nothing uploaded; wrong size; PNG bytes declared JPEG; then reuse a still-valid upload URL after a good confirm | `422 UPLOAD_MISSING`, `UPLOAD_MISMATCH`; the confirmed bytes and key unchanged; no incoming object after the confirm or a refusal |
| G4-32 | Two confirms of one file at once | One stored object; the other copy deleted |
| G4-33 | Every command as system, subscriber, script and causation context; `lockAndConfirm` after deactivation and after a role change (Inv 8) | `403`; S |
| G4-34 | Issue: each (status, command) pair, both roles; P2 on J1; a closed job; resolved 6 and 8 days ago; upload to the 8-day one | §4.2; `404`; `422 JOB_NOT_OPEN`; `resolved`, then `closed` with nothing written; `422 UPLOAD_CLOSED` |
| G4-124 | Download an arrived receipt and photo by the signed URL | `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, the signed type, `Cache-Control: no-store` |
| G4-133 | **D-41.** At each limit of §4.15: the CEO lifts (a lift made through Operational's route); send again; up to the limit again; a second refusal of one kind on the day of the lift; read the warnings | Accepted; counted from the lift; `429`, no second notice or audit entry; the warnings still count what came before the lift |
| G4-76 | A report for a shift that a PM closed, and for one a PM entered by hand | `201` both |
| G4-126 | **§3.11b.** As app, at commit: a report header and an expense header with no row of their own; `arrived_late` on a report; `work_of` equal to the sender, on a timesheet, with no reference; a correction of another author's row; `opened_by` and `decided_by` equal to `work_of`; the same as the sender with `work_of` null; on a re-entry, each set to a sender who is not a CEO. Then open, approve, reject and withdraw good rows, a CEO deciding their own re-entry among them | Each refused, by name or trigger; the good ones succeed |
| G4-127 | **D-34.** W1 removed with `graceDays` 0, 3, 30 (removal times seeded as owner): a first-time expense and issue before and after `itemsUntil`; a replay after it; a correction on the same job, one moved to another, and one moved to another whose chain began in time; a report and a timesheet correction; assigned again; removed twice; `captured_at` inside the period, arriving after | `201` with `assignment_ended` inside; `422 GRACE_PERIOD_ENDED` after, nothing stored; `200`; `201`; `422`; `201`; accepted; no limit; the latest counts; `422` |
| G4-128 | **D-35.** On a `closed` and on a `cancelled` job: an expense, a correction of a rejected one, a correction moved from a finished job to an open one and the reverse, a report, an issue; upload the receipt; the CEO and the PM find them, open, approve (fake records `arrivedLate`), reject, withdraw; a billable one as PM; the item limits | `201` with `arrived_late` (`false` on the open job); `422 JOB_NOT_OPEN` for report and issue; stored; decided, the job unchanged, `arrivedLate: true`; `403 CEO_REQUIRED`; counted |

### 9.5 Review (part 4.3)

| ID | Attack | Expected |
|---|---|---|
| G4-35 | Approve with no effects provider (the production wiring) (`INV4-04`) | `503 APPROVAL_UNAVAILABLE`; row, price and audit unchanged |
| G4-36 | The fake writes, then throws; the audit write fails; the event write fails | Everything rolls back, the fake's row and the billable change included |
| G4-37 | `readApprovalForEffects`: on a pending row; in a later unit; as another user inside a test unit; after rejection (`INV4-06`) | Refused each time; succeeds only inside the approval |
| G4-38 | Approve as worker, system, subscriber; the port taken in the worker process (Gate 2) | `403`; start-up or port refusal |
| G4-39 | P2 opens, approves, rejects, reads J1's items; **L**: change J1's manager from P1 to P2 during P1's approval (Gate 2) | `404`; refused after the change |
| G4-40 | W1 made CEO, then PM, decides their own item; owner `UPDATE` of `decided_by` = submitter (`INV4-01`) | `403 OWN_SUBMISSION`; `_self_decision_check` |
| G4-41 | P1 approves a CEO-only expense; rejects it | `403 CEO_REQUIRED` |
| G4-42 | **D-32.** P1 opens, approves and rejects separate timesheets that P1 hand-entered or closed; C1 approves one that C1 typed, and a new manager P2 with no part another; P1 approves a correction of a hand-entered one; P1 approves with a token made without `reviewer_involved` | All succeed, the flag on those the approver made and `approverEnteredHours` `true`, else `false`; the last is `409 CONTENT_CHANGED` |
| G4-43 | C1 sets W1's base rate and a job rate, is then made PM and manages J1; C2 sets rates and P1 reviews; W1's shifts are priced at them | C1, now a PM, and P1 approve: who set a rate bars nobody |
| G4-44 | Approve twice; twice at once; with other inputs the second time; a PM barred by rule 4 repeats an approval C1 gave (Gate 3) | One fake call; `200`, the stored row |
| G4-45 | Approve against reject; withdraw against open; withdraw against reject; both orders | One wins; `409 ALREADY_DECIDED` or `REVIEW_STARTED`; open after withdrawal writes nothing |
| G4-46 | Reject with no reason, 9 characters, spaces (Inv 9) | `400`; `_reason_check` |
| G4-47 | Change or re-decide a rejected, approved or withdrawn row by every command (Inv 10, 11) | `409`, or the stored row; S |
| G4-48 | Billable above worked, zero, lower without reason, a reason when equal | `422`, `400`, `422 REASON_REQUIRED`, `400`; a good lower value is stored with its reason and reaches the port with the worked seconds, while `gross_value` stays rate × hours worked; the audit entry holds billable seconds both ways and no gross |
| G4-49 | Approve a 25.00 expense without receipt; 25.01 without and with a reason; with an arrived receipt, giving a reason | Approved; `422 RECEIPT_REASON_REQUIRED`; approved and audited; `400` |
| G4-50 | Report with a QA observation and two lines: approve; reject (Inv 12) | One status; the fake gets all lines or none is made |
| G4-51 | A possible decider reads a pending unopened item, asks for its file and approves it; P1 reads a CEO-only expense; the submitter reads their own | `openRequired`, no content, `409 OPEN_REQUIRED` twice; content; content |
| G4-52 | Two corrections of one rejection at once, two devices (`INV4-03`) | One; `409` for the other. A withdrawn correction does not block |
| G4-53 | Report and timesheet, after a rejection: no reference; an older one; another user's row; a pending row's id; then with a live row for the shift. Expense: another user's row; a pending own one; an already corrected one; no reference | `422 CORRECTION_REQUIRED` four times; `409 REPORT_EXISTS` or `TIMESHEET_EXISTS`. `404 NOT_FOUND`; `422 CORRECTION_NOT_ALLOWED`; `409 CORRECTION_EXISTS`; `201`, a new expense |
| G4-54 | Correct a timesheet after a rate change, with more time than the shift. Ceiling (D-33): for a shorter shift, 57,600 seconds and one more; for a shift longer than 16 hours, its own clocked time. The break: one minute below the longer of 16 hours and the shift from start to end, and at it | The old price copied; `hours_differ`; no rate resolved. Accepted; `422 HOURS_ABOVE_LIMIT`; accepted. Accepted; `400` on `breakMinutes` |
| G4-55 | Correct a CEO-only expense to £10, not billable | `requiresCeo` still true |
| G4-56 | Withdraw a timesheet, then replace it; withdraw then resubmit a report | Accepted from the same shift; one live row |
| G4-57 | A removed, or promoted, worker corrects their rejection; a promoted worker sends a queued cost and issue, then resends them | Accepted; `200` |
| G4-58 | Worker responses, errors and event payloads of every submitter route, swept for the rate and value markers and for `decided`, `openedBy`, `flags` (Gate: worker invisibility) | None |
| G4-59 | Source scan: who imports the pricing repository; what the advisory folder imports; who exports or imports a write to `status` | Only §4.4's four; the authority check does not import it; no writing repository |
| G4-60 | Page Q4-01 to 06 with `limit=1`, equal timestamps to the microsecond; P2 pages with P1's cursor | Each row once, in §3.12's order; only P2's rows; no name in a cursor |
| G4-61 | Each new submission, decision and issue change: read audit and events (Audit Doctrine) | Exactly §8 and §7; one event per act; no free text but the named reasons |
| G4-62 | Send `status`, `decidedBy`, `approvedBy`, `requiresCeo`, `rate` in any body | `400` |
| G4-73 | Read for review a 30 s shift, overlapping shifts and a report with a declared photo not arrived; approve after a later rate change | `under_one_minute`, `overlap`, `files_missing`; P1 sees of P2's job only `jobId`, times, status and manager, and no `submissionId`; the fake gets the frozen rate |
| G4-74 | Confirm an upload after a decision or withdrawal; **L**: decide between the copy and the lock | `422 UPLOAD_CLOSED`; the copy deleted |
| G4-75 | **L**: between the review read and the approval, a file arrives; an overlapping shift ends; the other timesheet is approved; another expense of W1 with the same date arrives. Approve with: the earlier token; none; a made-up one; the token of another item with no files or flags, and of another viewer; then a fresh one, without and then with `confirmedOverlaps`. Then approve one of two same-day expenses and use the other's earlier token | `409 CONTENT_CHANGED`; `400`; `409`; `409`, S each time; `409 OVERLAP_NOT_CONFIRMED`, then approved; approved |
| G4-77 | The CEO's job rate for W1 on J1; P1 removes W1 and assigns them again; P1 opens and approves the later timesheet | Priced at the job rate; approved |
| G4-78 | A £600 expense rejected, then £400 sent afresh the same day; another day; withdrawn instead of rejected; with a counting correction | `same_day_expenses` with status and `requiresCeo`; `uncorrected_ceo_expense`; the same; gone |
| G4-79 | The fake answers `[]`, for a timesheet, an expense, a billable expense with only an `expense_entry`, a report with two lines and one record; a report with no lines (both `applied` lists empty) | `500`, everything rolled back, four times; approved |
| G4-80 | As app: insert a line, observation, detail or file row for a pending row made in an earlier unit, and for a decided one; lower pricing twice, and once without approving; approve an unopened row that is not late hours; open and withdraw in one update; a correction of a pending row, of another type, person or shift; a timesheet header alone; a `rejected` header without a reason row and the reverse; set `decided_xact` or `created_xact` | Refused each, at the latest at commit (`INV4-05`, Inv 9, 10) |
| G4-81 | Correct a timesheet, cutting the break from 60 to 0 with the same worked time; read a detail. Withdraw hours unopened and send others without a reference | `hours_differ`; both receipt times; `firstHours` is the shift's first timesheet, `null` on the first itself |
| G4-82 | P1 reads a correction whose predecessor is on P2's job; read the audit of a correction onto another job | The entry left out and `chainHasHidden`; `previousJobId` |
| G4-83 | With a fake catalogue: a report naming a discontinued item, an asset retired and unassigned, one in maintenance, one assigned elsewhere. Read the detail; change one answer; approve with the old token | The five flags with their lines; unit as stored; names, status, suggestion; `asset_elsewhere` with no job, site or holder. `409 CONTENT_CHANGED` |
| G4-84 | Approve a report with a bound fake port: with `stockLocations`; a repeated `lineNo`; an unknown one; the fake throwing `ApprovalRefused`, another `4xx` `AppError`, a `ZodError`, a plain error; then again with another location | The override reaches `reportApproved` and the audit; `400`; `400`; `422 LOCATION_NOT_AVAILABLE`, `500`, `500`, `500`, each leaving the row pending with no audit entry, event or record; approved with the same token |
| G4-85 | Approve a report with a fake whose `applied` holds marker amounts; repeat it; read the detail, history and worker routes; sweep events, audit and logs | The first answer carries `applied` with currencies; the repeat `applied: null`; the markers nowhere else |
| G4-86 | The fake's `applied` misses a line, repeats one, adds one, ignores an override, or gives an amount as a number | `500` each, nothing approved, recorded or audited |
| G4-87 | Archive a submitter with a pending timesheet, report and expense; reviewers approve and reject them; the archived user tries to correct | Decided as anyone's; the correction is refused |
| G4-88 | Reactivate them as PM, sending the CEO's `currentPassword` and a fresh `code` (Phase 2 §4.12, §4.14); accept the link, set up the authenticator and sign in, as G5-68; and again with a second one returned as **worker**, signing in with the e-mailed code (§4.15 there): correct a rejected timesheet, report and expense; send a queued first-time expense; the same on a closed job | Accepted on the same id; on the closed job `JOB_NOT_OPEN` for the timesheet and report, the expense a late cost |
| G4-89 | `submittersInReview` with users who have: a pending row, unopened and opened; only approved, rejected or withdrawn rows; only an issue; a pending row in another company | Only the first |
| G4-90 | Archive the PM of a job with pending items, one of them already opened by that PM, and an open issue; another PM reads and decides; the CEO does; the CEO gives the job that PM; then the CEO closes the job, with a second job whose PM stays archived (D-23) | `404` for the other PM; the CEO decides, the opened item included, and resolves; then the new PM does; both jobs close |
| G4-91 | Read queue, priorities, history, My submissions and issues; archive the submitter, reactivate; read again (D-23) | The same items and statuses; nothing decided is pending or correctable again, except a rejected item on an open job and a rejected expense on any |
| G4-92 | List the module's subscriptions; compare every `review` row before and after an archive and a reactivation (D-23) | None; equal |
| G4-101 | **Paid twice:** reject a timesheet, archive, hand entry of the same hours and approve it, reactivate, correct, approve: without names, with a wrong id, with the right one; the other record on another PM's job. **CEO typed one:** CEO C1 hand-enters B; C1 approves A naming B; the same with A typed by C1; twin: C2 approves. **P1 typed B:** P1 names B and approves A. **Race:** two pending overlapping timesheets on two jobs, neither naming the other: hold the first approval before its commit, send the second and **require it to be seen waiting** on the advisory lock, then release | `409 OVERLAP_NOT_CONFIRMED` naming it; `400`; approved and audited. P1 succeeds. The audit entry says `confirmedOwnEntry: true` for C1 and P1, `false` for C2. Race: the second waits, one is approved, the second gets `409 CONTENT_CHANGED`, then `OVERLAP_NOT_CONFIRMED` |
| G4-93 | **Flood:** new expenses, issues and reports, with test limits, to the job limit, then on a second job to the account limit, as a worker, a PM and the CEO; also the module built with no values | `429`, `Retry-After`, nothing stored, for every role; the second job accepts until the account limit; the defaults are §4.15's table |
| G4-94 | **Race:** 20 requests at once, on several jobs, with room for 5; then one request over two limits, twice | Exactly 5 stored; one notice for each code and job refused, one audit entry per request that inserted one; the two limits: two notices, one entry, then none |
| G4-95 | **Replay and restart:** at the limit, resend stored items many times; reuse an id with other content; restart the app and send a new item | `200`; `409`; still `429`. No replay counted |
| G4-96 | **Honest backlog,** default values, old `capturedAt`, seconds apart. The owner seeds 30 rejected originals dated before both windows. Then 63 queued items on one job and their 30 corrections, 17 on it and 13 on another; a second account sends 93 on one job | All 93 accepted; 80 accepted and 13 `429` (G4-100 has the window moving) |
| G4-97 | **Loops:** send and withdraw; reject, correct, withdraw, correct again, timesheet replacements included; then a shift end and a PM close at the limit | Each new row counted, withdrawn ones too; shift-end timesheets are made and not counted |
| G4-98 | **Store:** files and declared bytes up to and past the limits, two requests at once; carry files forward; upload more bytes than declared | `429`; carried files free; the upload is refused |
| G4-99 | **Notice:** pass 50 items on P1's job, hit a job limit 50 times, then an account limit, then a request over two limits; hand entries of the same person by P1 and by P2 on their own jobs; read the queue as CEO, P1, P2, P3; filter by `submitterId` and `reporterId` | One entry for the account. CEO: every code and everyone who entered; P1: the warning, job codes and P1 only; P3 no entry; no counts; one row for each code; only that account's items in scope; nothing changed status |
| G4-100 | **Window:** at the limit with seeded rows about to leave it; send after `Retry-After`; `UPDATE` and `DELETE` a notice as app and owner | Accepted again; refused |
| G4-102 | **Warning:** 50 items on one job, then the 51st; shift ends and PM hand entries among them; 101 on one job spread over 7 days, rows seeded as owner with chosen times; read after 7 days | No warning, then a warning; shift ends never refused; the weekly one shows; then gone; no row or audit entry is written for any |
| G4-103 | **Shift-only floods:** 31 timesheets of one worker over several jobs; a PM hand-enters 101 across several workers; exactly 30 and 100 in a fresh window; then slow ones, never over a daily figure: 61 of one worker and 201 by one PM within 7 days, seeded as owner | A warning naming who entered them; a warning with `handEntries` for the PM; nothing refused; at 30 and 100, none; both 7-day warnings |
| G4-104 | **`lockWorkerTime`:** hold it in a test unit, then approve a timesheet of that worker and **require it to be seen waiting**; approve another worker's; company B locks the same worker id; call as worker, system, subscriber and script; scan who imports it | Waits, then proceeds; the others do not wait; refused; only the two modules |
| G4-105 | **`findApprovedOverlaps`:** approved, pending, rejected and withdrawn neighbours; times that intersect, only touch and are identical; another job, another worker; an unknown id, another company's, a report's; the same contexts; scan importers ; **`findEnteredByActor`:** one timesheet for each of the two facts and one with none, asked by each actor; the same bad ids and contexts | Exactly the approved intersecting others, in order; a fault for the three ids; refused; only the two modules. `findEnteredByActor`: exactly the actor's own |
| G4-106 | A job with an archived worker's rejected report and expense; the queue and detail; others finish the job and the CEO closes it | `archived: true` on the author; closed, both named in `acknowledged`; the rows stay rejected |
| G4-107 | **Weekly limits:** default values; the owner seeds rows 2 to 6 days old, under the daily figure and at the weekly one, for items, items on a job, files and bytes; send one more of each | `429` naming the `*_week` code; `Retry-After` until the oldest leave 7 days |
| G4-108 | W2 sends a cost; W1's rejected one with the same date and amount is corrected; other amount, other job, rejected twin | `same_cost_other_sender` on both sides, in the token; none for the other three |
| G4-109 | **D-36 re-entry.** An archived worker's rejected report and expense: P1 enters them again; P2, a worker and company B's CEO try; before the worker is archived; for a rejected timesheet; twice. P1 and the person in `work_of` (returned as PM) try to decide; C1 approves. With one active CEO and an active PM on the job, C1 enters again a £300 cost and tries to decide it, then the PM does; the same with a billable one; again with C2 active; again with C2 inactive and the author back as a CEO, who tries too; the job `closed` and P1 then made a worker, C1 enters again a £300 cost and approves it. A report on a closed job, an expense on one; an expense moved to a job the author never had; a report rejected again, its re-entry holding one carried photo of the author's and one the manager uploaded, then entered again, then the returned author | Accepted with `work_of`, `entered_for`, `requiresCeo` inherited; `404`; `422 CORRECTION_NOT_ALLOWED`; `404`; `409 CORRECTION_EXISTS`. `403 OWN_SUBMISSION` twice; records name the author. £300: `403` for C1, the PM approves; billable: C1 approves, `onlyCeo: true`; `403` with C2; with the author back, `403` for the author and C1 approves; with P1 a worker, C1 approves, `onlyCeo: true`. `422 JOB_NOT_OPEN`; a late cost; `404`; accepted each time. The returned author's list shows a rejected re-entry, no pending or approved one; the carried file is listed and may be carried, the manager's is not listed and is `404`; their correction is accepted, and their own correction was refused while one counted (`409`) |
| G4-110 | **Late hours:** held hours on a `closed` and on a `cancelled` job, accepted through the port in a test unit that also writes a row of its own; typed by C1 and accepted by C1; typed by C2; W1 at the item limit; fake effects port | Approved by the acceptor, `opened_at` empty, `late_hours`; both pending entries, `timesheet_approved` with `heldShiftId`, `acceptedAt`, `acceptedOwnEntry` `true` then `false`; `TimesheetSubmitted` then `TimesheetApproved`; the job unchanged; not in the queue; no limit |
| G4-111 | As G4-110, refused: a PM's unit; `acceptedBy` another CEO; an `active` job; the CEO's own hours; no provider; the port throws; answers short; `lateAcceptance: null` on the closed job | `403`; `500`; `500`; `403 OWN_SUBMISSION`; `503`; rethrown; `500`; `500`. Each leaves no timesheet, record, audit or event, and the test unit's own row is gone |
| G4-112 | A late acceptance overlapping an approved timesheet: without names, with a wrong one, with the right one. **Race:** hold an ordinary approval of an overlapping one before commit, accept, **require it to be seen waiting**, release | `409 OVERLAP_NOT_CONFIRMED` naming it, nothing left; `400`; approved, `timesheet_overlap_confirmed`. The acceptance waits, then `409 OVERLAP_NOT_CONFIRMED` |
| G4-113 | After an acceptance: correct the timesheet; a report for the shift; an expense on the job; approve again; close-preview and `lossesForJob` | `422 JOB_NOT_OPEN` twice; `201`, a late cost; `200`, the stored row; the hours are not a loss |
| G4-114 | J1, P1's, `closed`, with an ordinary timesheet and a late one: P1 reads detail, history, open, repeated approve; C1 reads both; P2 reads. J2 passed from P1 to P2 while open, then `closed`, then late hours accepted: P2 reads an ordinary and the late one; P1 reads | Late: `pricing: null` for P1 on J1 and for P2 on J2, all of it for C1; ordinary: rate shown; `404` for the other PM |
| G4-115 | P1 hand-enters a one-minute shift for W1 and closes W1's open shift; P1 reads each: detail, history, `open`, `approve`, a repeat, the overlap details of another; then one of P1's own from a time as a worker, and a late one | Rate and value shown for the typed and closed ones (D-32), with `reviewer_involved`; `pricing: null` for P1's own and the late one everywhere, and no rate or value in any refusal |
| G4-116 | **The real chain:** the real tenant, identity, Operational and Review Centre modules and a fake effects provider bound by a test module; a CEO posts Operational's accept for a held record on a closed job; then with the fake throwing; then the production wiring with no provider; the worker registry build | `timesheet_approved` under `review_centre`, the fake's audit under its module, one actor; record `accepted`. Throwing: record still `held`, no shift, timesheet or entry. No provider: `503 APPROVAL_UNAVAILABLE`, the same. The worker starts |
| G4-117 | Approve a pending item that is not a late cost on a job the owner has set `closed`, and one set `cancelled` | `422 JOB_NOT_OPEN`; nothing written |
| G4-121 | A late acceptance whose times intersect, on two jobs, a rejected and a withdrawn timesheet of the worker; a third, rejected, has a **pending** correction of its shift; a fourth, rejected, an **approved** one: without names; with them | `409 OVERLAP_NOT_CONFIRMED` naming the first two and the approved correction, not the pending one or what either correction replaced; nothing left; accepted, and `timesheet_overlap_confirmed` lists the three |
| G4-122 | On every submission route: W2 with W1's, and company B's worker, PM and CEO with company A's, as a path id, `shiftId`, `jobId`, `sourceIssueId`, `copiedFromFileId` or an expense's `rejectedSubmissionRef` (tenant separation). A report's or timesheet's reference and a reused `submissionId` are G4-53 and G4-23 | `404` each (`SHIFT_NOT_FOUND`, `ISSUE_NOT_FOUND` for a shift or an issue); S |
| G4-123 | A PM opens a CEO-only expense; its sender then withdraws it | `403 CEO_REQUIRED`; `opened_at` null; withdrawn |
| G4-129 | P1 manages open J1 and `closed` J3 with pending late costs, and many closed jobs without; J4 is passed from P1 to P2 while open, then `closed`, then a late cost arrives; queue, priorities and analytics | P1: J3's late rows, none of J4's; P2: J4's; no ordinary row of a finished job; P1's own decisions still counted for their finished jobs; the statements do not grow with the closed jobs |
| G4-130 | **Corrections on top.** For each type and status, each field of §4.16a's table, then: an approved timesheet and expense; a stock line of an approved report; a pending and a withdrawn item; the sender; `work_of`; the only CEO on their own; P2; a worker; a finished job; a line's item; an unknown line; a value equal to the current one; 30 February; a cost's date in the future; two corrections in turn, one on a second line; the 101st | Stored with the server's `previous`; `409 CORRECT_THE_RECORD` three times; `422 CORRECTION_NOT_ALLOWED`; `403` three times; `404`; `403`; accepted; `400` five times; the second's `previous` is the first's value for that line; `422 CORRECTION_NOT_ALLOWED`. No status, price, flag, record or `reviewToken` of the item changes; no worker route shows it; the history with `status=decided` counts them |
| G4-131 | Two managers correct one item at once with the same `afterCorrectionNo`; resend one; reuse its id with another reason; as app `UPDATE`, `DELETE`, insert on a pending row, by the sender, on an approved expense | One; `409 CONTENT_CHANGED`; `200`; `409 SUBMISSION_KEY_REUSED`; refused each |

### 9.6 Closure and advisory (part 4.4)

| ID | Attack | Expected |
|---|---|---|
| G4-63 | Close as PM, worker; with each type pending (Inv 29) | `403`; `200 blocked` with the list, `job_closure_blocked` committed, job unchanged |
| G4-64 | Closure against a report, a correction of a timesheet and an expense, held in both orders | Report and timesheet: counted and blocked, or `422 JOB_NOT_OPEN`. Expense: counted and blocked, or stored with `arrived_late` `true`; never an ordinary pending row on a closed job |
| G4-65 | Closure against the last approval, and against a shift end, both orders | §4.12's outcomes; no `40P01` |
| G4-66 | **D-39.** An uncorrected rejection, a withdrawn timesheet and report with no live row, a withdrawn expense, an issue of each unfinished status and a resolved one, a milestone, a deliverable, a rate and a cancellation request: close naming none, some, all; add one between preview and close; name one that has gone; 5,001 names | `409 UNFINISHED_ITEMS` listing every item each time, nothing written; closed, the gone one ignored, `job_closed` listing what was named and present, no resolved issue; `409` again for the new one; `400` |
| G4-67 | After closure: correct or replace a timesheet or report; submit a report and an issue; change an issue; upload to a file that is not a late cost's; withdraw a withdrawn, a rejected and an approved row (Inv 30) | Refused (`JOB_NOT_OPEN`, or `UPLOAD_CLOSED`); withdraw: `200`, `409 ALREADY_DECIDED`, `409 ALREADY_DECIDED`; reads work |
| G4-68 | Repeat the close; C1 and C2 close at once; close a `cancelled` job; an `active` one; one with a shift open | `closed`, nothing written; one `closed`, one `422 JOB_NOT_OPEN`, one `job_closed`; `JOB_NOT_OPEN`; `INVALID_TRANSITION`; `SHIFT_IN_PROGRESS` |
| G4-69 | Cancel a job (`scheduled`, `active`) with a pending expense; then with a rejected expense, a withdrawn expense and, on the `active` one, a withdrawn timesheet and report with no live row: without, with part, with all of `acknowledgedLosses` | `422 PENDING_SUBMISSIONS`; `409 UNRESOLVED_LOSSES` naming each, for the CEO; `403` for a PM on a job with losses, named or not; cancelled by the CEO |
| G4-125 | Cancel a job whose only loss is a rejected report: without and with its id | `409 UNRESOLVED_LOSSES` naming it; cancelled, the id in `job_cancelled` |
| G4-132 | **D-40.** An `open` safety and critical problem: close, cancel, approve a cancellation request; after acknowledging; with an open `operational` one only; issue intake against close and against cancel, both orders | `422 ISSUE_UNACKNOWLEDGED` with the ids, nothing written; allowed, the problem confirmed at closing; allowed; seen, or `422 JOB_NOT_OPEN` for the issue |
| G4-70 | A second module requiring `operational.jobClosure`; production registry: list providers and requirers | Only the Review Centre requires it; no placeholder |
| G4-71 | Call every advisory route as worker; as PM; compare rows before and after | `403`; own jobs; nothing changed; no amount; no approve or reject word in `checks` |
| G4-72 | A seeded stress run of intake (corrections and re-entry included), withdrawal, review, corrections on top, confirm, issue, shift end, removal, closure, cancelling and late-acceptance commands. The commands that may meet are sent by **different** people: one person's commands wait for each other on their own row | No `40P01`; invariants of §4.10 hold at the end |

### 9.6a Pay by hours worked, and direct costs (job A1-G, §11.4)

Users as §9.1. "Records" are the fake port's.

| ID | Attack (protects) | Expected |
|---|---|---|
| G4-134 | **D-47, the database.** After a shift end at a marker rate: as app, `UPDATE gross_value`, alone and with a lowered `billable_seconds` inside an approval; as owner, insert a `gross_value` of rate × billable time where billable is lower, then update a stored one to it (pay follows hours worked) | **G**; on insert `timesheet_pricing_gross_check`, on update the trigger; a half-penny value of rate × worked seconds is stored rounded up |
| G4-135 | **Who may add a direct cost, and with what.** C1 on J1 and J2; P1 on J1; P1 on J2; W1; a client; another company's job; an unknown job; no reason, a blank one, 1,001 characters; amount 0 and below; each of `rejectedSubmissionRef`, `sourceIssueId`, `offlineQueued`, `deviceId`, a carried receipt; a `draft` job; `POST /me/expenses` with `reason` or `isDirect`, and as a CEO or PM never assigned to the job. **L:** a CEO (no receipt) and a PM, each demoted (the CEO to PM), and separately deactivated, while `POST /direct-costs` waits for their row | `201` for the first three; `404`; `403`; `401` (a portal token is no session); `404`; `404`; `400` for each body; `422 JOB_NOT_ACTIVE`; `400`; `404`. **L:** `403`, nothing written: no row, entry, event, notice or record, so a CEO made PM gets no immediate approval. No stored row has `is_direct` but those the route made |
| G4-136 | **A CEO's own with no receipt**: £10, £30, and £30 billable; on open J1 and on `closed` J3 | `201`, `approved`, `opened_at` null, `decided_by` the sender, `requires_ceo` true, `arrived_late` on J3 only; `receipt_override_reason` is the direct reason above £25.00 and null otherwise; the port got `workerId: null`, `submittedBy`, `isDirect: true`, `directReason`; one record, two if billable; the audit entries of §4.5a in one unit, with `expense_direct_cost_added` and `isDirect` on the approval; `ExpenseSubmitted` and `ExpenseApproved`, both `isDirect` |
| G4-137 | **Entering and approving are one.** On a bench with no effects provider (§9.1: the factory with `requireApprovalEffects: false`, nothing bound): a CEO's own; the same when the sender is at a limit; a PM's. On a bench with the fake bound and the port required, same database: a port that throws after writing to its test table; one that answers short; then the CEO's first id with a working port (Inv 8, `INV4-04`, `INV4-08`) | No provider: `503 APPROVAL_UNAVAILABLE` twice, with **nothing** stored (no row, entry, event, notice or record); the PM's is `201`, pending. With the fake: `500`, `500`, each with nothing stored; then `201`, approved |
| G4-138 | **A PM's waits, whatever the amount:** £1, not billable. P1 opens, approves, rejects it; J1 passed to another PM, who approves; C1 approves unopened; C1 opens, rejects with a reason. Another: C1 opens and approves | `pending_review`, `requires_ceo` true on the stored row although £1 and not billable; `403 OWN_SUBMISSION` three times; `403 CEO_REQUIRED`; `409 OPEN_REQUIRED`; rejected, the reason on P1's `/me` list and item (P1's review detail is `404` by then); approved, records with `workerId: null`; `ExpenseRejected` carries `isDirect: true` |
| G4-139 | **The exception is no wider** (`INV4-01`). C1 with a receipt: upload, open, approve their own; another, reject their own. A worker's own expense after they become the only CEO: open, approve, reject. A CEO made a PM with a waiting direct cost, on a job they then manage: open, approve; on one they do not manage: open. A PM made a CEO with one: open, approve | `200`; `403 OWN_SUBMISSION`; `403` each; `403` each; `404`; `200` each |
| G4-140 | **The database holds the mark.** As app: on an ordinary expense that another user has opened, approve it as its sender; on an unopened one, set `opened_by` to its sender; on a re-entry a PM sent, set `opened_by`, then `decided_by`, to that PM; `UPDATE is_direct`, `direct_reason`; reject a direct cost as its sender; approve a waiting direct cost unopened as another user, and as its sender in a later transaction; insert `is_direct` on a report, and on an expense with `work_of` and a reference to a rejected one of that author; a direct header without a reason and a reason without the mark, at commit; a correction naming a rejected direct cost | **C** `submissions_self_decision_check`; **C** `submissions_self_open_check`; the trigger (`42501`) both times; **G**; **C** `submissions_self_decision_check`; the trigger both times; **C** `submissions_direct_check`; the content pair; the lineage trigger |
| G4-141 | **Repeats and races.** Send a CEO's and a PM's twice, and at once; the same id with another reason; the id of a direct cost on `/me/expenses` (its sender assigned to the job), and on `/direct-costs` the id of a worker-route cost its sender, now a CEO, sent; a PM's repeated after they became a CEO; C1 and C2 approve one waiting direct cost at once; C1 approves while C2 rejects. P1 adds on J1, J1 is passed to P2: P1 sends it again unchanged; with another reason; C1's direct-cost id on J1; P2 sends P1's. Another of P1's, over £25 with no receipt: J1 passed to P2, C1 opens it and approves with an override reason, P1 sends it again | `201` then `200`, one row and one set of records; `409 SUBMISSION_KEY_REUSED` each; `200`, still pending; one decision, one set of records at most. `200` with `flags` empty; `404`; `404`; `409`. `200`, approved, with `flags` and `corrections` empty, `canDecide` and `canApprove` false, and `openedBy`, `decidedBy`, `decidedAt`, `receiptOverrideReason`, `reviewToken` null |
| G4-142 | **Closing and finished jobs** (Inv 29). A waiting direct cost: close, cancel. Rejected and withdrawn ones: close, then acknowledged. On `closed` and `cancelled` jobs: C1 adds with no receipt; P1 adds, P1 tries to approve, then C1 approves. **L:** add against close, both senders | `blocked`; refused; listed in `UNFINISHED_ITEMS` and in the losses of cancelling; approved late at once; waits in P1's queue as a late cost, `403`, approved; counted or stored late, never a pending ordinary row on a closed job |
| G4-143 | **Withdrawal.** P1 withdraws unopened; after C1 opened; C1 opens their own waiting one (a receipt declared), reads `canWithdraw`, then withdraws; C2 opens C1's first, C1 reads `canWithdraw` and withdraws; P2 withdraws P1's; as app, withdraw a row another user opened | `200`; `409 REVIEW_STARTED`; `true`, `200` with `ExpenseWithdrawn` carrying `isDirect: true`; `false`, `409 REVIEW_STARTED`; `404`; trigger |
| G4-144 | **Beside other costs.** C1 adds the same date and amount twice; P1 adds what W1 sent; after a rejected direct cost of P1's, W1's cost on the job; a direct cost at each item limit, a CEO's immediate one included. On a rejected one P1 added: P1 names it on `/me/expenses`; P1 corrects it on top; C1 does; J1 is passed to another PM, who does; P1 is archived and C1 names it on `/me/expenses`. A correction on top of an approved one. An archived adder's waiting one, approved by C1 with an override reason. C1 rejects W1's cost, then adds the same as a direct cost with no receipt; the same after W1 withdraws one; P1 adds one that was rejected | `same_cost_other_sender` on each pair; no `same_day_expenses` or `uncorrected_ceo_expense` from or on a direct cost; `429` with its notice. Throughout, the rejected one has `canCorrect: false` on `/me` and `canReenter: false` on its review detail. `422 CORRECTION_NOT_ALLOWED`; `403`; stored; stored; `422 CORRECTION_NOT_ALLOWED`. `409 CORRECT_THE_RECORD`; `200`. `same_cost_other_sender` lists the old one as `rejected` or `withdrawn`, on the two approved at once (in their `expense_approved` entries too) and on P1's waiting one |
| G4-145 | **D-43, one place.** Scan the direct-cost use case file, the lines that declare its route, and the new migrations of §3.11c for `ceo` and `pm` as string literals, a comparison on `.role` and a constant list of roles. Older code of this module names roles and is not scanned, nor is the line `r.role = 'ceo'` that `enforce_submission_rules` keeps from `0043` | None found: both ask `domain/access-policy.ts` |

### 9.7 Mutations that must turn a test red

| Change to the implementation | Red |
|---|---|
| Skip the job lock in intake | G4-64 |
| Drop `submissions_live_shift_key` or `_correction_key` | G4-09 (the use cases check under their locks, so only the schema row sees it) |
| Approve when there is no provider | G4-35 |
| Swallow the effects error and commit | G4-36 |
| Drop the 7-day window from a limit | G4-107 |
| Leave `archived` off a person | G4-106 |
| Read the approved overlaps without the advisory lock, or skip the confirmation | G4-101 |
| Answer `[]` for an unknown id, or build the lock key differently in the approval | G4-105, G4-104 |
| Count before the user lock, count replays, or leave out withdrawn rows | G4-94, 95, 97 |
| Subscribe to `UserDeactivated` | G4-92 |
| Accept `applied` unchecked; repeat it on a replay or into the audit entry | G4-86; G4-85 |
| Make `readApprovalForEffects` ignore `decided_xact` | G4-37 |
| Drop rule 3; bar a PM for a rate, or for their own entry | G4-40; G4-42, 43, 77 |
| Read the job's manager before the lock | G4-39 |
| Add a length or minute rule at shift end | G4-12 |
| Put the rate or value in an error's message or `details`; drop the late refusal | G4-119; G4-120 |
| Resolve the rate again on correction | G4-54 |
| Check job state before the repeat rule | G4-23 |
| Test `captured_at` against the assignment | G4-22 |
| Join pricing into a submitter query | G4-58, 59 |
| Sign an upload for the final key, or skip the copy | G4-31 |
| Sort by `submitted_at` alone | G4-60 |
| Return content on an unopened row to a decider | G4-51 |
| Leave a flag's facts out of the review token | G4-75 |
| Accept the port's answer unchecked | G4-79 |
| Drop a child table's insert trigger | G4-80 |
| Compare `hours_differ` with the row itself | G4-81 |
| Refuse an inactive item at intake | G4-27 |
| Leave the usage facts out of the review token | G4-83 |
| Drop `stockLocations` before the port call; let any `AppError` from the port through | G4-84 |
| Put `lossesForJob` on a second query that omits withdrawn expenses | G4-69 |
| Keep the timesheet when the late approval fails; skip the CEO or `acceptedBy` check | G4-111 |
| Skip the overlap confirmation for a late acceptance | G4-112 |
| Leave rejected and withdrawn rows out of a late acceptance's overlaps | G4-121 |
| Skip rule 4 on open | G4-123 |
| Show a PM the price of a late timesheet | G4-114 |
| Hide from a PM the price of hours they typed, or show one of their own | G4-115 |
| Drop `uses` from the `shiftEnded` binding, or a port from it | G4-116 |
| Refuse approval on `closed` only | G4-117 |
| Check the grace period before the replay, or apply it to a correction | G4-127 |
| Admit a finished job without reading `arrived_late` | G4-117 |
| Set `arrived_late` outside the job lock; leave finished jobs out of a PM's queue | G4-64; G4-129 |
| Leave `author_id` out of the trigger's mutable list; drop the content trigger's expense branch | G4-126 |
| Let `work_of` or the sender decide; give the records to the sender; skip the only-CEO read or its PM half; show the author a file the manager uploaded | G4-109 |
| Trust the client's `previous`; let a correction on top change the item | G4-130 |
| Answer only the unnamed items; skip a kind | G4-66 |
| Skip the serious-problem check on one path | G4-132 |
| Count rows from before a lift in a limit; leave them out of a warning | G4-133 |
| Store gross from billable time on any path, or grant its update again | G4-48, G4-134 |
| Let a PM, or anyone without the mark, decide their own; let the exception reject | G4-138, G4-139 |
| Drop `is_direct` from one database condition | G4-140, G4-143 |
| Commit a CEO's direct cost before the port answers, or answer the limit before the missing provider | G4-137 |
| Skip the job scope on direct costs, or let a repeat approve | G4-135, G4-141 |
| Name a role in the direct-cost use case, its route or the new migrations | G4-145 |
| Ask the author in the same-cost flag of a direct cost, or not except it from the other two | G4-144 |
| Leave refused or withdrawn costs out of a direct cost's same-cost flag, or the flag out of its immediate approval's entry | G4-144 |
| Stop marking a direct cost `requires_ceo` | G4-138 |

### 9.8 Coverage

| Requirement | Tests |
|---|---|
| Roadmap gate 1: invariants 8, 9, 10, 11, 12 | 07, 33; 46, 80; 08, 47, 80; 08, 47, 80; 50 |
| Invariants 15, 16, 17, 19 | 10, 18; 10, 18; 14, 19; 25 |
| Invariants 29, 30 | 63, 64; 67 |
| Gate 2, 3, 4 | 38, 39; 44; 63, 64 |
| Invariants 24, 26 | 10, 30, 60; 58 |
| `INV4-01` to `06` | 40; 14; 52; 35, 36, 79; 08, 80; 37 |
| `INV4-07`, `08` | 110–116; 136, 137 |
| Phase 4a's four changes | 27, 83, 84 |
| What a report approval shows | 85, 86 |
| D-22, D-41 limits | 93–100, 102, 103, 107, 133 |
| D-23 | 87, 88, 90–92, 101, 106, 108, 109 |
| D-26, D-27 | 42, 43, 77, 110–116, 119–121 |
| D-32 to D-35 | 42, 115; 54; 127; 128, 129 |
| D-36 | 109, 126, 130, 131 |
| D-47, D-48 | 15, 48, 134; 135–145 |
| D-37, D-39, D-40 | 26; 66; 132 |
| Download headers | 124 |
| Tenant and owner separation on submissions; CEO-only items | 122; 123 |
| D-30 | 69, 125 |
| Leavers (D-19) | 87–89 |
| Lock pairs of §4.12 | 45 (the first three); 14, 23; 52; 64; 65; 39; 69; 74; 72 |
| Audit, events | 61 |

### 9.9 Rows by part

| Part | Rows | Grow later |
|---|---|---|
| 4.0 | 01–04 | — |
| 4.1 | 05–17, 80, 119, 120 | 05–10, 80, 119 |
| 4.2 | 18–34, 76, 93–95, 98, 100, 107, 122, 124, 126–128, 132, 133 | 23, 30, 33, 98 (carried files, in 4.3), 122, 128 (decisions, corrections and withdrawal, in 4.3), 132 (closing, in 4.4), 133 (warnings, in 4.3), 127 (corrections, in 4.3) |
| 4.3 | 35–62, 73–75, 77–79, 81–92, 96, 97, 99, 101–105, 108–117, 121, 123, 129–131 | 58, 59 (the advisory half lands in 4.4), 113 (its close preview, in 4.4), 129 (priorities and analytics, in 4.4), 60, 61, 90, 91 (closure and priorities land in 4.4) |
| 4.4 | 63–72, 106, 125 | — |
| §11.4 | 134–145 | — |

Number 118 is not used. "Grow later" rows are extended as tables, routes and types arrive; only the last part asserts final lists. In a row, a half that needs a later command (approval, a management route) lands with that part. A `closed` or `cancelled` job before part 4.4 is seeded as the owner.

---

## 10. PROTOTYPE DIFFERENCES

The frontend does not change in this phase (D-13). Track F meets these.

| Prototype (`mockData.ts`, `offlineQueueStore.ts`, `review*.ts`, review pages) | Backend | Rule that requires it |
|---|---|---|
| One `ReviewItem` with arrays of labour, materials, equipment, expenses, uploads | Four typed aggregates, one queue | D-04 |
| Statuses `pending`, `needs-correction`, `escalated` | `pending_review`, `approved`, `rejected`, `withdrawn`; reject replaces "needs correction"; no escalation | REJECTION |
| The browser approves, with no role check; `approvedBy` can be `"System"` | Server only; a signed-in person with authority | Approval; automation never approves |
| Approval creates timesheet, expense and invoice entries in the browser, with mark-up and billing rate | The effects port; Phase 5 | D-17; Financial Integrity |
| Workers' reports create timesheets and labour lines | Timesheets come only from shifts | TIMESHEET |
| Batch approve, reject, correct | One command per submission | OQ4-22 |
| Items keyed by `sourceQueueId`; a mixed `worker-report` payload | Typed requests with `submissionId`, made at first queueing; dependent items wait (§4.5) | D-04; §4.5 |
| A missing company id falls back to a fixed one | From the token only | Tenancy |
| Priority, recommendation and impact engines with money exposure and batch suggestions | Advisory queries without amounts or actions | Review Centre protection |
| Photos kept as data in the store | Declared, then uploaded to `FileStorage` | D-11 |
| Review detail shows content at once | A decider opens first | TIMESHEET (withdraw before review) |
| A queued item is retried until it is accepted | A queued report of an ended account is final (§4.5) | D-19 |
| A queued item is sent as soon as possible | On `429` it waits for `Retry-After`, then sends oldest first; a limit on one job holds only that job's items | D-22 |
| A queued cost is dropped or refused once its job closes | It is sent all the same and waits as a late cost | D-35 |
| A removed worker's queued cost or problem is kept for retry | `GRACE_PERIOD_ENDED`: kept, not retried by itself; may be sent again after the worker is assigned again. The worker is told to speak to their manager | D-34 |

---

## 11. COMMIT PLAN

**Built and merged:** every job of §11.1 to §11.3 (merge log, `../merge-log/PHASE-4.md`). **Not built:** §11.4. Every commit passes `npm run check`, `npm run build` and `npm test` on its own branch.

Files named here were read on the merged `backend` (4fb181c). Each job searches again before its first commit and reports any file it must change and may not.

### 11.1 Jobs

| Job | Agent | Branch `agent/<agent>/…` | Files it may change |
|---|---|---|---|
| P | `backend-platform-engineer` | `phase-4-platform` | `server/platform/**`, `drizzle.config.ts`, `.gitignore` |
| P2 | `backend-platform-engineer` | `phase-4-ports` | `server/platform/registry/**`, `server/platform/index.test.ts` |
| T0 | `backend-test-engineer` | `phase-4-gate-prep` | Phase 3 tests under `server/tests/**` |
| G0 to G4 | `backend-test-engineer` | `phase-4-gate-40` … `-44` | `server/tests/**` |
| M1 to M4 | `backend-module-engineer` | `phase-4-review-41` … `-44` | `server/modules/review_centre/**`, its migrations; M1c also `server/modules/operational/**`, one line in `server/modules/registry.ts` and one test file, `server/tests/gate/phase-3-operational/g3-301-shift-records.test.ts`, only to delete the row of G3-59 about the placeholder; M2d also `operational/**`; M4a also `operational/index.ts`, `operational/index.test.ts` and `server/modules/registry.ts` |

**Job P** (commit P1) builds §6.5 with its unit tests, `deps.fileStorage`, `Registries.fileStorage`, the two options, `.data/` in `.gitignore` and `review` in `schemaFilter`.

**Job P2** is the amendment of §4.17 with its tests. It changes no module.

### 11.2 What earlier tests pin

| Test or list | Pins | Who changes it, when |
|---|---|---|
| `server/platform/registry/build-registries.test.ts` (about line 126) | The keys of `ModuleDeps` | P: add `fileStorage` |
| `server/platform/testing/testing-surface.test.ts` | What `platform/testing` exports | P, with the test adapter |
| G0-41(f) and (p): a `create` calling `ports.get`; the worker and a `humanOnly` token | The old refusals | Both stay green: an undeclared token and a subscriber are still refused. P2 confirms; it may not change `server/tests/**`. `build-registries.test.ts` (about lines 377 and 618) pins the message "implementations cannot depend on other ports": keep it for an undeclared token |
| `server/platform/index.test.ts` | The platform's exports, types included | P: the `FileStorage` types |
| `server/platform/db/migrate.db.test.ts` | Every schema is declared in `drizzle.config.ts` | P declares `review` before M1's first migration |
| Phase 3 gate: apps built without both fakes: `support/phase3/part-1.ts` (`operationalApp`, `operational = {}`), `api-2.ts` (`gate32`, one fake), `runner.ts`, `lifecycle.ts` (a worker), the worker build of G3-39 in `g3-204` | From M1c start-up refuses them | **T0:** both fakes by default, in a small file of their own; every construction that starts an app passes them. `operationalApp` merges `{ ...defaults, ...operational }`, and `gate33({ placeholder: true })` passes `shiftEnded: undefined` explicitly. The `shiftEnded` default answers an id and refuses a late acceptance with `503`. G3-95 asserts the factory with fakes (it and `operational/index.test.ts` break only at M4a) |
| `g3-304` G3-160, its row for the production factory | The placeholder's `503` | T0: `gate33` with the fake refusing `503 APPROVAL_UNAVAILABLE`; the decline half stays. The refusal itself is already listed a few rows above. PHASE-3 row: the production `503` is G4-120 |
| `g3-301` G3-59, its row "before Phase 4" | The marker `not_created_before_phase_4` | It stays green through T0. **M1c deletes the row**; G1 removes the then unused `placeholder` option. PHASE-3 row: the marker is gone from Phase 4 (G4-11) |
| `g3-900-closing.test.ts` | Builds through `gate33` and `operationalRunner` | T0's harness change covers it |
| `operational/routes.db.test.ts`, `routes-jobs.db.test.ts`, `routes-shifts.db.test.ts` (they start `operationalModule` alone); `shifts.db.test.ts` (imports `noTimesheets`); `routes-shifts.db.test.ts` expects its `503` | The placeholders | **M1c:** the factory with fakes, one of which refuses a late acceptance with `503` |
| Operational module's own registration test (`index.test.ts`) | The ports it **provides** | M4; M1c leaves it green |
| `server/modules/tenant/registration.db.test.ts` | The registry's content | Relaxed by Phase 2; confirm |
| G1-03, `g1-01-10-schema.test.ts` | Migrations after Phase 0 | Narrowed by Phase 2; confirm |
| G1-76 | A single-column `company_id` key on every table | Each migration adds it by custom SQL with the table |
| G1-08, G1-24 | Migration lint; import boundaries | Written within |
| `entry-points.db.test.ts`, G0-43, G0-36, `env.test.ts`, `.env.example` | Start-up, surface, environment | No new variable, so unchanged; P confirms |
| Phase 3 catalogue rows (G3-66, 67) | Audit and event types | If they assert the whole catalogue of all modules, T0 narrows them to `operational` |
| `server/tests/support/phase4/schema.ts`: review columns, insert list, shift key, `UNASSERTED_COLUMNS` (`work_of`), the expense-author index; any G4 row or helper that commits a report or expense header without its row | The schema of part 4.1 | G2a, merged with M2a2; `UNASSERTED_COLUMNS` empties |
| `support/phase4/schema.ts`, `TABLE_NAMES` and `SCHEMA` (G4-05, 07, 09 compare for equality; G4-06 loops it) | The tables, columns, grants, keys, checks, indexes and triggers of `review` | The entries for M2a's tables merge **with M2a** (`MONEY_TABLES` and G4-05's money assertion with them: the expense amount and line quantities are numeric), and those for M3e's table **with M3e**, as G2a does with M2a2: else the gate is red until G2, and again until G3 |
| `review_centre/infrastructure/schema.db.test.ts`: columns, the shift key (about line 343) and the new `work_of` key, the expense index (367) and two new ones, two new checks (about 390), the function `enforce_timesheet_is_priced` (437); every case that expects a report or expense header alone to be `accepted` (about 484–502, 646, 659–667). The trigger keeps its name (405). `grants.db.test.ts`: the insert columns. `ports.db.test.ts`: `header()` (about 425–515) commits expense and report headers without content | The schema of part 4.1 | M2a2, in its own commit |
| `review_centre/use-cases.test.ts` (about line 103): the hand-made repository given to `createPendingSubmissions` | `listUnsettled` alone | M2d: extends it with what the new method reads |
| `review_centre` module tests: the table list and the function list in `schema.db.test.ts` (about 248, 427); the exact `AUDIT_CATALOGUE` and `EVENT_CATALOGUE` in `use-cases.test.ts` (about 94–98); `ports.db.test.ts` (about 547, providers made without dependencies) | What part 4.1 built | Each job in its own commit: M2a and M3e the lists; M2b and later the catalogues; M3d the providers |
| Phase 3 gate rows of `close`, `getLastRemoval` | Their old shapes | Phase 3's jobs |

### 11.3 Order

**The wiring rule.** Start-up refuses a required port with no provider and a provided port with no requirer. So each port is switched on in **one commit** that changes both modules, and a port's shape changes in one commit across both.

**Phase 3 jobs this plan waits for** (Phase 3 v1.1.3 §11.5, jobs A1 to A8; migrations of both phases are generated in one serial order):

| Here | Gives | Needed by |
|---|---|---|
| P3-grace = **A4** | `items_until`, `graceDays`, `getLastRemoval` → `{ removedAt, itemsUntil }`, `GET /workers/me/grace-jobs` | M2b |
| P3-lift = **A1, A2, A6** | `identity.ceoReentry` and its test support; `limit_lifts`, its route, `getLimitLiftedAt` | M2b |
| P3-close = **A8, then A5** | Long acknowledged lists in the history; the list of `UnfinishedItem` kinds, `unfinishedForJob`, the new shape of `close` | M4a |
| P3-serious = **A7** | The method on `pendingSubmissions` and the refusal in cancel and request approval. **A7 and M2d are one commit,** straight after M2a and before M2b | M2b |

Phase 3's A3 (only open jobs open a site, D-42) needs nothing from this module and merges at any point.

| Step | Commit | Contents | Why it stays green |
|---|---|---|---|
| done | P1, T0, M1a, M1b, P2, M1c, G0, G1 | Part 4.0 and 4.1 | — |
| **4.2** | M2a `review: report, expense, issue and file tables` | T4-4 to 8, 10, 11, 12 | Merged with its `schema.ts` entries (§11.2) |
| | M2d = A7 `review, operational: serious problems` | `unacknowledgedSeriousIssues` and the cancel refusals. **Straight after M2a, before M2b:** no issue can be stored while cancelling ignores it | Both modules in one commit |
| | M1d `review: answered rules` | D-32, D-36 and D-37 in the domain: rule 5 and `NotDecidedError` gone, `requires_ceo`, rule 3 with `work_of` and the only-CEO exception, its facts (the active CEOs; the job's PM with status and role) as inputs. Beside M2a | Unit tests change with it |
| | M2a2 `review: late mark, re-entry and content pairs` | §3.11b. After M2a, **before any intake** | The new columns have defaults |
| | G2a | The rows of §11.2 for M2a2 | Merged with M2a2 |
| | M2b `review: intake and limits` | UC4-03 to 05 with late costs and the grace period; Q4-04, Q4-06; `usageCatalogue`; limits and lifts (§4.15). After M2d, M1d, M2a2, A4, A6 | |
| | M2b2 `review: files` | UC4-14, 15, late costs included; Q4-07 (submitter route) | |
| | M2c `review: issue lifecycle` | UC4-10 to 13, Q4-05 | |
| | G2 | Part 4.2 | |
| **4.3** | M3a `review: queue, open, reject, withdraw` | `access-policy.ts`; one application function that reads the only-CEO facts for the queue, the detail, open and reject (a rejection says `onlyCeo: true`); the `reviewToken` builder; the effects port token, in `optionalPorts`; UC4-06, 07, 09, Q4-01 to 03 with the PM's late rows, Q4-07 (management route); flags `reviewer_involved`, `arrived_late`, `entered_for`; account filters, `limitNotices`, warnings; `submittersInReview`, `describeUsage`, `suggestStockLocations`, usage flags; the index of a chain (§3.12) | Its migration comes after A5's 0044 |
| | M3b `review: corrections` | UC4-02 with the ceiling; references in UC4-03, 04; the limits on UC4-02 | |
| | M3b2 `review: re-entry` | §4.16; `canReenter`; the only-CEO exception tested on open and reject; a returned author downloads the files carried from their own item (Q4-07) | |
| | M3c `review: approval and the effects port` | As before, with the only-CEO exception (M3a's function reads its facts; tested here on approval), `approverEnteredHours`, `arrivedLate`, the author as `workerId`; `ApprovalRefused`, `applied`, `lockWorkerTime`, overlaps | The port is not required in production |
| | M3d `review: late hours and public functions` | §4.7's late path, `uses` on `shiftEnded`; public exports | |
| | M3e `review: corrections on top` | T4-13 and its migration, UC4-17, `status=decided`, `correctionCount` | Merged with its `schema.ts` entries (§11.2) |
| | G3 | Part 4.3 | |
| **4.4** | M4a `review: financial closure` | UC4-16, Q4-08; requires `jobClosure`; `operationalModule` provides it (`exposeClosurePort: true`). After A8 and A5 | Atomic. Factories with fakes keep the option off |
| | M4b `review: advisory read models` | Q4-09, 10 | |
| | G4 | Part 4.4; the final column, route, type and port lists, written so that 4a's and 5's additions pass ("at least") | |

**Merge order:** M2a → M2d (A7) → M1d, A1 → A4 and M2a2 with G2a, in either order → A2, A6 → M2b → M2b2 → M2c → G2 → M3a → M3b → M3b2 → M3c → M3d → M3e → G3 → A8 → A5 → M4a → M4b → G4 → phase gate and reviews. M2a and M3e each merge with their `schema.ts` entries; Phase 3's A3 at any point. Nothing is pushed or merged without the PM.

**Not for real work before Phase 5:** approvals answer `503`, and a job with a pending submission cannot close (§1.4).

### 11.4 Phase 4 amendments for D-47, D-48 and D-50

One module job and one gate job. It is **not split further**: `application/approval.ts`, `infrastructure/schema.ts`, `domain/repositories.ts` and `index.ts` are each touched by two of the three decisions. **Both merge before any Phase 4a or Phase 5 job that edits `review_centre`.**

| Job | Agent | Branch `agent/<agent>/…` | Files it may change |
|---|---|---|---|
| A1 | `backend-module-engineer` | `phase-4-amend` | `server/modules/review_centre/**`; new migrations |
| A1-G | `backend-test-engineer` | `phase-4-amend-gate` | `server/tests/**` |

A1 reads Operational only through what it already uses (`lockJobForSubmission`, `isJobManager`); it changes nothing there.

| Commit | Contents | Module tests that change |
|---|---|---|
| 1 `review: drop findPriceVisible` | `application/public-reads.ts`, its export, its wiring, `listTimesheetsOfJob` in the repository and its interface | `application/late-hours.test.ts` (the public reads), `approval.db.test.ts` (its one use) |
| 2 `review: pay by hours worked` | The first migration of §3.11c and `schema.ts`; `pricing-repository.ts` stops writing `gross_value`; `approval.ts` drops it from the adjustment entry | `approval.test.ts` (the fake and the entry), `approval.db.test.ts` (grosses after a cut), `infrastructure/schema.db.test.ts` (the check, the lowering cases), `grants.db.test.ts` |
| 3 `review: direct cost columns and rules` | The second migration of §3.11c and `schema.ts`; `is_direct` in the header type and reads; `planSubmissionChange` (withdrawal), flags, `findApprovedHere`, the lineage checks, the analytics median; `canWithdraw` (`application/my-items.ts`, and `infrastructure/mine-repository.ts`, which now reads `opened_by`), `canCorrect` (`domain/correction.ts`), `canReenter` (`domain/re-entry.ts`); `isDirect` and `directReason` in the reviewer's and `/me` answers and their schemas, **in this commit**: `expensesByIds` selects every column, so the new one reaches those strict schemas at once | `schema.db.test.ts`, `grants.db.test.ts`, `ports.db.test.ts`; the exact key lists of `review.db.test.ts` and `advisory.db.test.ts`; `api/intake.db.test.ts`, the response and router tests; the unit tests of correction and re-entry; the fixtures that build a header |
| 4 `review: direct costs` | `access-policy.ts` (who may add; the exception; counts at once); `approval-policy.ts`; `requires-ceo.ts`; the use case and route of §4.5a; the expense approval as a function both paths call; port fields; audit type; `reviewToken` nullable in the answer's schema (§6.3's repeat); `isDirect: true` on the events, `ExpenseRejected` in `application/review-commands.ts` and `ExpenseWithdrawn` in `application/withdraw-submission.ts` among them | `use-cases.test.ts` (the audit catalogue), `review-decisions.test.ts`, `approval.test.ts` (the port input) |

**A1's module tests are green on every commit; the full check and the gate are not, until A1-G is beside it.** The old gate imports `findPriceVisible`, pins the old gross and compares the columns for equality, and A1 may not change it. So A1-G writes its changes in the order of A1's commits, and neither branch merges alone: the PM merges the two together and runs the whole suite on the combined tree before it reaches `backend`, as M2a and M2a2 did with their gate entries (§11.2). New unit tests cover the policy; database tests cover the changed repeat and the immediate path; another runs the refusal block of §3.11c against a lowered row, seeded with the old check inside a transaction that is rolled back, and proves the one-unit approval of §3.11c.

**Gate (A1-G)**, merged with A1:

| File | Change |
|---|---|
| `support/phase4/schema.ts` | `is_direct`, `direct_reason`, their checks and insert grants; the pricing update columns |
| `support/phase4/review.ts`, `intake.ts` | A direct cost in the bench; a fake port that takes `workerId: null` |
| `g4-104-late-hours.test.ts` | G4-118's block goes |
| `g4-06-rules.test.ts` | The lowering cases keep the gross of the hours worked |
| `g4-35-approval.test.ts` | G4-48 as §9.5. G4-61's expense case compares every value given to the port: it gains `submittedBy` and `false` for `isDirect` (a `null` `directReason` is left out as other absent values are). G4-61's timesheet case: the gross after the cut is `'18.00'`, not `'9.00'`. G4-81's timesheet detail key list (`FIELDS`) gains `isDirect` |
| `g4-900` (final lists) | `POST /direct-costs` with `ceo`, `pm`; the audit type |
| `g4-18-intake.test.ts` | G4-33's hand-written list of intakes gains `POST /direct-costs`, with a CEO and a PM as sender (G4-135's (L) case) |
| New file for §9.6a | G4-134 to 145 |

Each job searches again for `gross`, `findPriceVisible` and exact key lists before its first commit.

---

## 12. OPEN QUESTIONS

"Owner" is a business choice. "PM" is technical. **No question of this phase is open for the owner.**

### Decided by the owner

| ID | Question | Decided | Where |
|---|---|---|---|
| OQ4-01 | May a PM decide hours they typed in or closed? | D-32: yes, with a warning, recorded | §4.3 |
| OQ4-06 | May a removed worker still send a cost or problem? | D-34: within a grace period, 3 days by default | §4.5 |
| OQ4-07 | What does closing do with unfinished work? | D-39: everything unfinished is shown and confirmed | §4.9 |
| OQ4-09 | How much may a worker's correction of hours claim? | D-33: the clocked time or 16 hours, whichever is more | §4.5 |
| OQ4-11 | Who approves another currency? | D-37: the CEO only | §4.3 |
| OQ4-17 | The place in a photo | D-38: kept; sender, job's PM and CEO see the file | §4.13 |
| OQ4-32 | May the CEO lift an account's limits? | D-41: yes, with password and code | §4.15 |
| OQ4-33 | A departed worker's rejected report or cost | D-36: it may be entered again; and decided items may be corrected on top | §4.16, 4.16a |
| OQ4-34 | A cost after its job is closed or cancelled | D-35: it waits | §4.5 |
| OQ4-35 | A serious problem nobody acknowledged | D-40: it blocks closing and cancelling | §4.9 |
| D-47 | Does cutting billable time cut pay? | **Decided:** no; pay and cost follow the hours worked | §3.4 |
| D-48 | May a cost be added without a worker? | **Decided:** yes, with a reason; a PM's is approved by the CEO | §4.5a |
| D-50 | Does a PM see their job's whole labour cost? | **Decided:** yes, as a total (Phase 5) | §4.4, §4.7 |

### Decided by the PM

| ID | Question | Decided | Reason |
|---|---|---|---|
| OQ4-02 | Does a PM see rate and value on timesheets? | On the ones they check, typed and closed ones included (D-32). Hidden on late hours and their own | — |
| OQ4-03 | Are issues in the queue? (C4-01) | No | ISSUE_DOMAIN is explicit |
| OQ4-04 | Who closes a resolved issue after 7 days? (C4-02) | Nobody writes it; it reads as closed | "Automation may not close" |
| OQ4-05 | A cost or problem before the first shift? (C4-04) | Yes, on a `scheduled` job | JOB and EXPENSE together |
| OQ4-08 | Which rate prices a correction? | The one frozen at shift end | TIMESHEET freezes the rate |
| OQ4-10 | Who decides a corrected CEO-only expense? | The CEO | REJECTION says so |
| OQ4-12 | Nothing can be approved until Phase 5 | Intake may be used; approvals wait | §1.4 |
| OQ4-13 | Stock or equipment lines before 4a? | Refused | Build order only |
| OQ4-14 | Two history entries for one act (C4-03); "worker notified"? | Write both; Phase 7 owns the notification entry | Both domains are met |
| OQ4-15 | Reasons stay in the permanent history | Yes | REJECTION requires it |
| OQ4-16 | File types, sizes, counts | §4.13 | — |
| OQ4-18 | A withdrawn timesheet (C4-10) | A new one from the same shift | No standalone timesheet |
| OQ4-19 | What counts as "opened"? | An explicit open by a possible decider; not audited | — |
| OQ4-20 | Mixed offline payloads (C4-19) | No mixed route | The new client queues typed items |
| OQ4-22 | Our own small rules: cost date not after today anywhere; no batch approval; 50 lines; reasons of 10 characters; a correction on top has at most 50 changes and does not count towards the limits | As stated | — |
| OQ4-23 | Module `review_centre`, schema `review` (C4-18) | Yes | — |
| OQ4-24 | CEO taking over an issue (C4-15) | No reassignment | — |
| OQ4-25 | `FileStorage` needs delete and a read for checking | Added | — |
| OQ4-26 | What this phase needs from Phase 3 (§1.5) | Phase 3 v1.0 gives it all | — |
| OQ4-27 | Where does the removal time come from? | `getLastRemoval` | In Phase 3 v1.0 |
| OQ4-28 | A file arriving after its submission | No audit entry; the approval entry lists the files | — |
| OQ4-29 | How does the module get `FileStorage`? | `deps.fileStorage` | — |
| OQ4-30 | Closure audits the confirmed items | `close` takes them | Phase 3 has it |
| OQ4-31 | The limit values and that every role is limited (D-22) | §4.15's table, for every role | PM's ruling |

### Notes for the owner

Nothing here needs a decision.

- The reason given for rejecting, for changing billable hours, for approving without a receipt or for adding a direct cost stays in the permanent history, even if it names a person. The frozen rules require it. Screens should ask people not to name others.
- Nothing can be approved until the money records (Phase 5) are built. Hours and costs can be sent and checked before then. A job with a waiting item cannot close until the item is decided.
- A manager who types in a worker's hours can approve them alone, and then sees that worker's pay rate (D-32).
- A worker still on a job when it closes can send a cost for it at any time afterwards; it waits for a decision.
- A worker taken off a job that has since closed, whose grace period is over, has no way to record a cost. On an open job, adding them again lets it through; a job waiting to be closed must be reopened first.
- Lifting one account's limits leaves the reviewers' unusual-activity warnings as they are.
- A report rejected for a worker who has since left can be entered again only before the job closes.

- With only one CEO, that CEO decides a cost or report they entered again for a departed worker only when nobody else could: it needs the CEO, or the job has no other manager able to decide it. It is recorded.
- Reports cannot list stock or equipment used until those lists exist (Phase 4a).
- The reason the CEO gives for closing a problem report as invalid is kept in the permanent history too.
- Pay is worked out as rate times hours worked, to the nearest penny, halves up.
- The access rules say only workers send these. Here a promoted person can still send their own earlier ones; nobody can decide their own but a CEO their direct cost, or the only CEO a departed worker's item they entered again.
- Managers open and approve each item one at a time. There is no "approve all".
- Once a checker opens an item, the worker cannot take it back.
- A direct cost that is rejected is added again as a new one. It stays on the job's list of unfinished items to confirm at closing.
- A CEO's own direct cost with no receipt counts at once, so no second person sees it first. It is recorded with the reason.
- Opening an item is not recorded in the history.
- Photos still uploading when an item is decided are lost.
- Reports and problems still on a phone when a job closes are lost, and so is a first-time cost on the phone of a leaver who is not reactivated. Costs otherwise wait, and so do hours. No list can show what is still on a phone.
- The limits count corrections too. The documents allow any number of corrections while a job is open; a correction can now be made to wait, and if the job closes first a report correction is lost (a cost waits).
- The live system takes no receipt or photo until its file store is built (Phase 9). Do not decide items that need one before then.
- A manager can lower the billable hours on a timesheet. That changes what the client may be charged, not the worker's pay or the job's cost, and the worker is not shown it. Hours worked that are wrong are rejected and corrected.
- Late hours are accepted as sent: there is no chance to reduce them then.
- A correction of rejected hours or of a report that is still on a phone when the job closes is refused. A corrected cost waits.
- Uploaded files are not checked for viruses.
