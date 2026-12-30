# PHASE 3 — OPERATIONAL MODULE

Version: 1.1.6 (change log below)
Status: **APPROVED** by the owner on December 27, 2026, with the changes of D-25 to D-31 (BACKEND_OPEN_DECISIONS), which are the authority. Those changes are reviewed as usual and need no new approval unless they raise a new question (D-31). Version 1.1 applies D-32 to D-42 (December 28, 2026) on the same footing; its build jobs are in §11.5.
Author: `backend-architect`
Branch: `agent/backend-architect/phase-3-spec` (from `backend` @ 2e6a508)

Choices the sources did not settle are numbered `OQ3-nn` in §12, with the answers. Where sources disagree, §2.3 lists the disagreement (`C3-nn`).

**Depends on Phase 2**, v0.8.9, approved by the owner on December 26, 2026, and built (`server/modules/identity/`). Anything that rests on it is marked `[OQ2-nn]` or `[Phase 2]`.

| Version | Change |
|---|---|
| 0.8 | D-19 to D-21: a leaver is archived and can return on the same user id; the reactivation prompt (§4.9); UC3-12 on an existing profile; end of an archive (§1.5); two-step sign-in in tests (§9.1); G3-125 to 129 |
| 0.8.1 | Phase 2 v0.7.2: every reactivation needs the CEO's password and code (§9.1, G3-125 to 128) |
| 0.9 | D-23: §4.12 (archived people, current work); `archived` on people in views; a limit on workers' shift records (§4.6, D-22); G3-130 to 136; the `managerUnavailable` filter for the CEO (§5.7); Track F obligation for the calendar |
| 0.9.1 | Review round 1: a limit on hand entries (§4.6); the `429` as in Phase 4 §4.15; `managerUnavailable` includes `invited`; G3-131, 132, 134, 136 corrected, G3-137 |
| 0.9.2 | Review round 2: the log line for a shift-limit refusal and what a used-up limit means (§4.6, OQ3-36); C3-17; the threat narrowed to shift records |
| 0.9.3 | Review round 3: overdue jobs are in today's work (§4.12, OQ3-37 ruled); the `WARN` line per account; §1.5 on Phase 2 |
| 0.9.4 | Checked against the built identity module (Phase 2 v0.8.9): the port's names (§4.9), live role changes (§4.12, G3-138), cancelled invitations, the wider race, G3-139, port registration and `Retry-After` |
| 0.9.5 | Last review round, batch 1: archived sites give no client right; billing fields CEO only; no access notes or contacts on `pending_closure`; C3-18 to 20; owner table; G3-140 to 142 |
| 0.9.6 | Fit with the built code (`backend` @ 70c2ba1): rate repository layering and G3-14; `getWorkerClassification` (G3-143) and `isJobManager` placed; `worker_id` key names; sessions after a role change or reactivation in the gate rows; `seq` refusal codes; §11 rewritten, parallel work included |
| 0.9.7 | Independent check of v0.9.6: G3-14, 115, 141, 142; billing fields confirmed as CEO in the unit; how unrouted use cases are wired; C3-21; owner table and notes |
| 1.0 | D-25 to D-31. Commit 1: see and change are two rules, `403` for a row a PM may not change; clients as D-28; no rate in a PM view, classification read only; previous addresses (T3-13); audit types approved. Commit 2: special rate per job and worker; requests to the CEO (§4.13); late hours held (§4.14); `lateAcceptance` replaces `overrideRemovedBy`; lengths and formats of personal fields; G3-146 to 165. Commit 3: review round 1 of part 3.1; G3-166 to 170. Commit 4: round 2 (placeholder refuses a late acceptance, pricing moment, held detail, request limits, own classification); G3-171 to 177. Commit 5: M2c split out; gate jobs pin their own part; exact order of checks; G3-178 |
| 1.0.1 | PM, while building: conflict details are `{ clashes }`, since the platform's `details` is an object (§6.4, G3-47) |
| 1.0.2 | Reviews 1 and 2 of part 3.1's code: a role changed mid-request is refused whatever the command (G3-22); `client_created` records payment terms; a change that changes nothing answers `200` in any state (§6.4) |
| 1.0.3 | The audit link to a rate or cancellation request is `rateRequestId` or `cancellationRequestId` (§8, G3-149, G3-154): `requestId` is the platform's own key |
| 1.0.4 | Reviews 1 and 2 of part 3.2: own pay is the first refusal of a rate request (§4.13); lists of what the user was shown hold at most 1,000 items (§4.5, G3-65); the decision on a request records the previous status (§8, audit doctrine); the closure port takes loss ids as UUIDs, at most 1,000 (§4.9) |
| 1.0.5 | Review 3 of part 3.2: those lists hold at most 5,000 items (§4.5), the closure port too |
| 1.0.6 | PM reading of part 3.3: a decision on late hours records the previous status `held` (§8, audit doctrine) |
| 1.0.7 | Reviews 1 and 2 of part 3.3: late hours of a removed worker are held whatever their start (§4.6, D-27); a port's refusal holds no amount, an acceptance always has a timesheet (§4.9); `recordedBy` on every entry of an acceptance (§4.14); the database net for accepted hours (§3.12); `confirmedOverlaps` at most 5,000 in §6.1 as in §4.5 |
| 1.0.8 | Review 3 of part 3.3: a time with a year below 100 is `400` (§4.6) |
| 1.0.9 | Reviews 1 and 2 of part 3.4: the item row in the lock order (§4.10); its routes in the gate rows of access, companies and history (§9.15) |
| 1.0.10 | Closing reviews of the merged phase: two consequences written down, a manager's lasting right to open jobs at a site (§4.3) and a requester who becomes CEO (§4.13). No rule changed |
| 1.1 | D-32 to D-42: grace period on removal (§3.7, §4.5); everything unfinished confirmed at closing (§4.9, §5.4); unacknowledged safety and critical issues block cancelling; the CEO lifts limits (§3.14, §4.15); only open jobs open a site (§4.3); what Phase 4 owes (§1.5); jobs A1 to A7 (§11.5); G3-179 to 192 |
| 1.1.1 | PM's rulings: long acknowledged lists span several history entries (§4.9, §8, job A8); `GET /workers/me/grace-jobs` (§6.2, G3-194); A7 lands before issue intake; a closing refusal lists everything unfinished |
| 1.1.2 | Cross-plan reviews: the grace list shows no draft job (Q3-25, G3-194); `lossesForJob` covers reports too (§1.5); A5 adds two partial indexes (§3.13); A8 runs before A5 and A3 at any point; more tests named for A4, A7 and A8 (§11.5) |
| 1.1.3 | Review round 3: the lift filter stays in SQL (§4.15); what the grace list leaves out (Q3-25); the built tests that A4, A5 and A6 break (§11.5) |
| 1.1.4 | PM's ruling (Phase 4, review of late hours): the CEO's view of a held record also lists declined records of the same time (§6.3); amendment to 3.3's built code, with Phase 4's M3d |
| 1.1.5 | PM's ruling (reviews of the whole of Phase 4): `operational.jobClosure` gains the read `shiftsInProgress`, so that the closing preview names what closing would refuse (§4.9, UC3-28) |
| 1.1.6 | D-47: the value of a held record is worked out from the hours worked, under that name (§6.3). No behaviour changes |

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 3)

| ID | Item | Part (§1.4) |
|---|---|---|
| S3-01 | `operational` schema and the Client → Site → Job hierarchy (D-03) | 3.1, 3.2 |
| S3-02 | Client lifecycle | 3.1 |
| S3-03 | Site lifecycle (`active ↔ inactive`, `→ archived` by the CEO only, no open jobs) | 3.1 |
| S3-04 | Worker profiles with classification (CEO only, audited); PM profiles | 3.1 |
| S3-05 | Rates: profile base rate and special rate of a job and worker | 3.1, 3.2 |
| S3-06 | Job state machine, cancellation, PM reassignment; `closed` only through the Review Centre (D-06) | 3.2 |
| S3-07 | Worker assignment with date-level conflict detection and audited override | 3.2 |
| S3-08 | Schedule view as a projection of jobs and assignments | 3.2 |
| S3-09 | PM scope; the worker's view of assigned jobs with no financial field | all |
| S3-10 | Shift start and end, one in-progress shift per worker, `pm_closed`, late offline records | 3.3 |
| S3-11 | Lifecycle exits instead of deletes (D-05) | all |
| S3-12 | Job milestones and deliverables (D-08) | 3.4 |
| S3-13 | The Job, Site, Scheduling and Worker Classification audit types, and the roadmap's events | all (§7, §8) |
| S3-14 | Requests to the CEO: a pay rate, and a cancellation a PM may not do alone (D-26, D-30) | 3.2 |
| S3-15 | Late hours held for the CEO (D-27) | 3.3 |
| S3-16 | The CEO lifts an account's submission limits, with password and code (D-41) | 3.5 |

### 1.2 Excluded

| Not in Phase 3 | Where |
|---|---|
| Timesheets, reports, expenses, issues, rejection, approval, `ConfirmJobFinancialClosure` | Phase 4 |
| Any financial record, ledger, payroll or invoice | Phase 5 |
| Stock, assets, their assignment to jobs, workers or sites | Phase 4a |
| Portal accounts, projections, document shares, client requests, `source_request_id` | Phase 6a |
| Notifications and the activity feed | Phase 7 |
| Job and client documents, file upload | Phase 4 (`FileStorage`, D-11) and 6a |
| Per-day crews, hour-level scheduling, recurring jobs, crew templates, route planning | Deferred (SCHEDULING_DOMAIN, last section) |
| Sub-sites, sub-jobs | Deferred (SITE_DOMAIN, JOB_DOMAIN) |
| Custom roles, permission keys, any new role rule | Roles redesign (D-02) |
| Any frontend change | Track F (D-13) |

### 1.3 Roadmap gate (to be proven in §9)

1. Invariants 13, 14, 18, 28, 31 of DOMAIN_MODEL_SUMMARY.
2. A worker response never contains a financial field.
3. A PM reads every job, cannot change another PM's, and never sees a pay rate (D-25, D-26).
4. A request or late hours change nothing before the CEO's decision.
5. Accepted late hours become a timesheet approved by that CEO, in one transaction (D-27). This phase proves the one transaction with a fake port; the timesheet and its approval are Phase 4's gate.

Doctrines verified: job attribution, structural invariants, worker financial invisibility.

### 1.4 Build it as one phase in four parts (OQ3-31)

The module is too large for one implementation job. One specification, one phase gate, one owner stop at the end; each part is its own implementation job with its own tests, merged in order.

| Part | Contents | Needs |
|---|---|---|
| 3.1 | Clients, sites, contacts, worker and PM profiles, rates, the scope policy | Phase 2 merged |
| 3.2 | Jobs, state machine, assignment, conflicts, schedule, special rates, requests | 3.1 |
| 3.3 | Shifts, late offline records, held hours | 3.2 |
| 3.4 | Milestones and deliverables | 3.2 |

Phase 4 needs 3.1 to 3.3. Only Phase 6a needs 3.4. Version 1.1 adds part 3.5, the amendment jobs of §11.5.

### 1.5 Inputs from other phases

**Phase 0 (platform).**

| Input | Used for |
|---|---|
| `ExecutionContext`, `runInTransaction`, `tenantScope` / `tenantWhere` / `tenantValues` | Every read and write |
| `uow.audit`, `uow.events`, the type catalogue (one owning module per type) | §4, §7, §8 |
| `definePort` / `bind`, `humanOnly` and `roles` on a port | §4.9 |
| **Start-up refuses a port that is required with no provider, or provided with no module requiring it or listing it in `optionalPorts`** (`registry/build-registries.ts`) | Phase 4's ports are not registered in Phase 3 (§4.9, OQ3-30) |
| Pagination helper | Every list |

The obligations of Phase 0 §4.10 that apply to every phase apply here; §9.14 maps each to a test.

**Phase 1 (tenant).**

| Input | Used for |
|---|---|
| `company_id uuid NOT NULL` referencing `tenant.companies`, added by custom migration (§3.1.5) | Every table |
| `getTenantContext`; `tenant.*` is never read directly | Demo flag, default currency (OQ3-27) |
| The platform's tenant-status check | Suspended and terminated companies are refused before any use case |

**Phase 2 (identity)** — v0.8.9, approved and built; workers sign in with an e-mailed code (D-22, §4.15).

| Input | Used for | If the owner answers otherwise |
|---|---|---|
| `identity.users` with `UNIQUE (company_id, user_id)` | Composite foreign keys for every staff reference | — |
| `getUserContext(uow, userId)`: id, role, status | Role and status of an assignee | — |
| `getUserContexts(uow, userIds)`: role and status, at most 200 | The `archived` mark on people (§4.12) | — |
| `platform.userAuthority.lockAndConfirm(uow, roles)` | Authority on every write (Phase 2 §4.9) | — |
| While archived, a CEO **reactivates the same user id** (D-19; Phase 2 §4.14) | Profile, rates, assignments and managed jobs and sites resume. Only after the archive ends is there a new account and profile. A cancelled invitation is never reactivated | Decided |
| Name and e-mail are removed when the archive ends, or by the erase command (D-19); records stay under an anonymous label | This module copies no staff name or address into any table, event or audit value | Decided |
| Display tags move to Phase 3 profiles (Phase 2 §1.2) | `profile_label` | — |
| `getDisplayNames(uow, userIds)`: id and display name, any status, no address (§4.10) | Names in every list of people (§6) | — |
| `listActiveUsers(uow, { roles, afterUserId, limit })`: `userId, role, displayName` of **`active`** users, in `userId` order; `limit` is capped at 200 and a shorter page is the last (§4.10) | Q3-07, Q3-08 | — |
| Port `identity.archivedWork`, `requireArchivedWork` (Phase 2 §4.14) | Operational provides it (§4.9) | — |
| Port `identity.ceoReentry` (`humanOnly`, `ceo`): the CEO's password and code again. **Built in job A1** (§11.5), exactly as Phase 5 §4.15 describes it; Phase 5 then only requires it (D-41) | Operational requires it (§4.15) | — |

**What later phases get from this one.**

| Phase | Needs | Given by |
|---|---|---|
| 4 | Job context; the job row lock; closure; a guard for cancellation; the shift-end hook with the resolved rate and who set it; "may this PM act on this job"; which jobs a PM manages; whether a worker was ever assigned; job contexts for a page; a shift key to reference | §4.5, §4.9 |
| 4a | Sites and jobs to attach assets to; `listOpenShifts` for `in_use` (ASSET_DOMAIN, Lifecycle; C4a-10: no shift event is consumed); a site lock and site contexts | §4.9, §7 |
| 5 | Classification at approval time (Invariant 23); job attribution | §4.9 |
| 6a | Sites by client, jobs by status, crew, milestones, deliverables | §3, D-08 |

**What later phases owe, because this one cannot settle it.**

| Phase | Obligation |
|---|---|
| 4 | **Self-approval.** A PM can enter a shift by hand or close one, and may then approve the timesheet for it, on their own jobs, as the CEO may (D-32): the reviewer is warned that the same person entered the hours, and the approval records it. Phase 3 records who did each (`recorded_by`, `pm_closed_by`) and hands both over (§4.9) |
| 4 | **Nobody approves their own timesheet**, the CEO included (Phase 3 refuses acting on one's own pay, §4.5) |
| 4 | `shiftEnded` with `lateAcceptance` (§4.9): make the timesheet and approve it as that CEO, in the same unit, through the normal approval function; only for a `closed` or `cancelled` job; refuse an unnamed approved overlap. With `lateAcceptance` `null` such a job is a fault |
| 4 | Refuse to approve a submission of hours for a `closed` or `cancelled` job except through `lateAcceptance`: Phase 4's approval itself checks the job's status (`closed` and `cancelled`) before it calls the effects port. Adjustments and corrections are unaffected |
| 4 | Flag a shift that ends after the worker's removal (`endedAt` after `removedAt`, §4.9) or after the job's `completed_at` (read with `getJobContext` at intake: reopening clears it) |
| 4 | Flag overlapping shifts of one worker across **all** jobs, whoever manages them, by comparing its own timesheet records (every shift ended from Phase 4 on reaches it through the port) |
| 4 | A PM sees a rate only on timesheets they check: of jobs they manage, hours they typed or closed included (they check them: D-32), never on late hours or on their own; and financial records of labour show them hours, never the rate or value of one record; the labour total of their own job counts only entries whose rate they may see (D-26) |
| 4 | A rejected timesheet is corrected on a **new timesheet submission** (hours, break, notes: TIMESHEET_DOMAIN, Correction and Resubmission). The shift stays as recorded |
| 4 | Call `lockAndConfirm(uow, ['ceo'])` before `lockForClosure` (until Phase 4's platform amendment, a port implementation cannot call another port), and count pending submissions **after** it, never before |
| 4 | Answer `lossesForJob` with the hours, costs and reports rejected or withdrawn and not re-sent: what a cancellation must have acknowledged (D-30). A rejected cost can still be corrected late and wait (D-35) |
| 4 | Answer `unacknowledgedSeriousIssues`, and at closing refuse the same issues from the same read; put the Review Centre's own unfinished items beside `unfinishedForJob`'s and refuse one that is not named; the `409 UNFINISHED_ITEMS` and the preview list **everything** unfinished at that moment, not only what was not named (D-39, D-40; §4.9) |
| 4 | Refuse a first-time cost or issue that arrives after `getLastRemoval`'s `itemsUntil` (D-34); count only rows stored after `getLimitLiftedAt` (D-41) |
| 4 | Wire the three ports, require them, and prove no placeholder remains (§4.9). **Part 3.3 is not for real work before this**; until then held hours cannot be accepted |
| 4 | Show the reviewer that a shift starts before its assignment (`startedAt` before `assignedAt`, §4.6) |
| 4 | Submission limits (D-22) never count or refuse the timesheet made by `shiftEnded`: a refusal there would keep the shift open. Shift records are bounded here (§4.6) |
| 4 | Warn reviewers before the shift limits of §4.6 are reached (Phase 4 §4.15 holds the figures). Phase 3 only logs a refusal |
| 4 | A reactivated worker can correct work rejected before they left, and work already decided does not come back as theirs to do (D-23) |
| Track F | **Calendar screen (D-23).** Build it only from `/schedule` and `/workers/me/jobs`; fetch again after every sign-in and drop cached entries the answer no longer holds; show a `pending_closure` job as completed; show an `archived` person's name, marked, and never offer them in a picker; one entry per job; show an `overdue` job in Today, marked, on today and on its own dates, not on the days between; give the CEO's job and site lists the `managerUnavailable` filter. Test with the data of G3-134 |
| Track F | **Grace jobs** (D-34). Show the jobs of `/workers/me/grace-jobs` in the forms for a new cost or problem, and nowhere else |
| Track F | **By Worker view** (SCHEDULING_DOMAIN): built from `/schedule` crew lists and the worker list. A PM sees every worker and every job (D-25) |
| Track F | **Editing controls.** A PM sees everything and may change their own (D-25, D-28): show a control only where the row is theirs (`assignedPm` on a job or site, `mayChange` on a client), and handle `403` |
| Track F | **Requests and late hours.** A PM asks for a rate or a cancellation and sees their own requests; the CEO's lists to decide them, with the blocker, the losses and the overlaps; the worker's *held*, *accepted* and *declined* marks, with the reason of a decline. The CEO's screen for held hours says that the worker reads the reason of a decline; the form and the approval of a cancellation request warn that the reason of an `active` job's cancellation stays in the history for good (C3-13). A phone whose start is refused on a finished job sends the whole shift as one completed record when it ends |
| 7 | Tell the CEO about new requests and held hours, and the requester the decision. It adds the events it needs in the same units, since none is recorded now for requests or held hours. Until then the CEO finds them in the lists |
| 9 | **End of an archive** also waits for an open shift (D-19). Through a port, Operational takes the leaver's worker profile `FOR NO KEY UPDATE`, which a PM's close holds `FOR SHARE`, then reads `listOpenShifts(uow, { jobIds: [], workerIds })`. No new read is needed for that and none is built here. Undecided held hours delay the end too, under the same lock; that read is built then |
| 9 | At the end of an archive and on erasure, have Operational overwrite `shifts.device_id`, `held_shifts.device_id` and the person's `profile_label`s (§3.11) |
| 6a | Clients see a *summary* description (CLIENT_PORTAL_DOMAIN, Job Visibility); this phase has one `description` |
| 6a | Crew are shown with a "role" such as "Cleaning Operative": not the classification, and `profile_label` is only a free label |
| 6a | The portal shows a worker's **first name** only; Identity holds one `display_name` |
| 6a | `source_request_id` on a job; a job made from a client request is created by a person through the use case of §5 |

---

## 2. SOURCES

### 2.1 Doctrine and decisions

| Source | Used for |
|---|---|
| `CLAUDE.md`; LEDGER_CANONICAL_CONTEXT | Approval, Audit, Job Attribution, RBAC; automation never performs a human's decision |
| D-01 | Workers get outcome notices only (Phase 7) |
| D-02 | Four roles; what a PM may change stays own clients, jobs and sites (what they see: D-25) |
| D-03 | Site as frozen; contacts and access instructions move to the site; jobs keep a read-only `siteAddress` |
| D-05 | No hard deletes |
| D-06 | Closure is a Review Centre use case under a job row lock |
| D-08 | Milestones and deliverables belong to the job |
| D-17 | Cross-module effects of a human action run in one transaction through a port |
| D-18, D-20 | One instance per company; two-factor sign-in for CEO and PM. No rule of this phase changes |
| D-19 | Leavers are archived, reactivated or, at the end, made anonymous |
| D-21 | The other Phase 2 answers |
| D-22 | Workers' second step is Phase 2's; here only the shift-record limit (§4.6) |
| D-23 | Archiving only stops sign-in; finished work never returns as current (§4.12) |
| D-24 | No rule of this phase changes |
| D-25 to D-31 | The owner's answers to this specification (December 27, 2026), with the domain and decision documents they amended |
| D-32 to D-42 | The owner's answers to the Phase 4 plan (December 28, 2026): D-32, D-34, D-35, D-39 to D-42 touch this module |

### 2.2 Domains, architecture and code

| Source | Used for |
|---|---|
| JOB_DOMAIN, SITE_DOMAIN, SCHEDULING_DOMAIN, WORKER_CLASSIFICATION_DOMAIN | Entities, lifecycles, authority, audit types |
| TIMESHEET_DOMAIN | Shift, rates, offline, `pm_closed` |
| REJECTION_DOMAIN rules on closed jobs; CLIENT_PORTAL_DOMAIN site, job and crew visibility; CLIENT_REQUEST_DOMAIN, ASSET_DOMAIN | What later phases expect |
| DOMAIN_MODEL_SUMMARY | Invariants 13, 14, 18, 24, 26–31; universal audit fields |
| BACKEND_DOMAIN, DATA, SERVICE, EVENT and AUTH_ARCHITECTURE | Ownership, boundaries, events, permission matrix |
| Phase 0 §4, Phase 1 §3–§4, Phase 2 §1, §4.9, §5.4; `server/platform/`, `server/modules/tenant/` | Platform rules as built |
| `client/src/types/`, `lib/mockData.ts`, `shiftStore.ts`, `offlineQueueStore.ts`, `pages/schedule.tsx`, `jobs.tsx`, `job-detail.tsx`, `workers.tsx`, `map.tsx`, `worker/job-detail.tsx` | Reference behaviour (§10) |

### 2.3 Where the sources disagree

Nothing here is settled silently. Each row names the recommendation's question.

| ID | Conflict | OQ3 |
|---|---|---|
| C3-01 | A PM acts only on own jobs and sites (roadmap), and roles will be redesigned. **Settled (D-25):** a PM sees everything and changes only their own. No permission key is enforced | 01 |
| C3-02 | TIMESHEET_DOMAIN: the timesheet is created "in the same atomic operation as the shift end" (also DATA_ARCHITECTURE, boundary 6). Roadmap and EVENT_ARCHITECTURE: a `ShiftEnded` subscriber creates it | 07 |
| C3-03 | JOB_DOMAIN: cancelling a job, pre-active included, needs no pending submission. Operational Core cannot see submissions; D-06 covers closure only | 08 |
| C3-04 | D-06 says `SELECT … FOR UPDATE`. The project uses `FOR NO KEY UPDATE`. **Settled:** technical wording under D-06 in BACKEND_OPEN_DECISIONS (f52f5eb) | 09 |
| C3-05 | D-06 step 4: the closure use case writes the audit entry and `JobClosed`. SERVICE_ARCHITECTURE: `transitionJobStatus` writes them. The catalogue gives a type one owning module. The same applies to `job_closure_blocked`. **Settled** by the same wording | 09 |
| C3-06 | JOB_DOMAIN: `completed_at` is set on the status `completed`, which does not exist | 10 |
| C3-07 | JOB_DOMAIN invariant 1: no job without a `scheduled_date`. SCHEDULING_DOMAIN invariant 1: a draft may have none | 11 |
| C3-08 | TIMESHEET_DOMAIN: shift status `in_progress`, `ended`, `submitted`, and `pm_closed` as a flag. Summary and roadmap draw `pm_closed` as a state | 15 |
| C3-09 | TIMESHEET_DOMAIN and SCHEDULING_DOMAIN: a PM may create a shift record by hand. TIMESHEET RBAC: a PM cannot start or end a shift | 16 |
| C3-10 | SITE_DOMAIN: archive needs no job "in a non-closed state", then lists "open, active, or pending-closure". A cancelled job is not closed | 28 |
| C3-11 | EVENT_ARCHITECTURE lists Operational as a consumer of `ClientRequestJobCreated`. CLIENT_REQUEST_DOMAIN: only a PM or CEO creates a job. Phase 3 has no subscriber; Phase 6a must call a use case with the human's context | — |
| C3-12 | SITE_DOMAIN lists `job_created_at_site` as a type and says it is "carried on the job audit". Both entries are written | — |
| C3-13 | JOB_DOMAIN: an active job's cancellation has an audit entry "with mandatory reason". §4.8 keeps free text out of the permanent log so it can be erased (OQ3-06) | Follow the frozen domain: the reason is in `job_cancelled`, and only there is free text recorded. It cannot be erased, so the screen tells the user not to name people. No frozen domain asks this of an override or a PM close |
| C3-14 | WORKER_CLASSIFICATION_DOMAIN: classification is set by the CEO "at the time of worker account creation". Phase 2 creates accounts and knows no classification | Cannot be followed: the CEO creates the profile, with classification and rate, after the account. Until then the worker cannot be assigned, so no work is done unclassified |
| C3-15 | SITE_DOMAIN says neither who may create a site nor that a PM's new site is assigned to them. **Both rules are this specification's own:** CEO or PM; a PM only for a client they may change (§4.3), and is then the assigned PM | OQ3-05 |
| C3-16 | JOB_DOMAIN let a PM cancel a `draft` or `scheduled` job even when that lost rejected or withdrawn work. **Settled (D-30; the domain amended):** the CEO only; a PM asks (§4.13) | — |
| C3-17 | TIMESHEET_DOMAIN: a shift captured offline is kept and completes on reconnection. The limit of §4.6 refuses a record for a while. **The limit stands** (D-22); a job closed or cancelled meanwhile no longer loses the record: it is held (D-27) | OQ3-36 |
| C3-18 | JOB_DOMAIN (Worker visibility of job details) and SITE_DOMAIN (Worker) list the title, address, access notes and own submissions, **not site contacts**. **Settled (D-31; SITE_DOMAIN 1.1):** shown for current work | OQ3-34 |
| C3-19 | TIMESHEET_DOMAIN (Job Attribution; constraint 4): a shift starts only on a job the worker is **currently** assigned to. §4.6 accepts a completed record or hand entry on an earlier or later assignment. **The plan is followed:** work done offline must not be lost, and the reviewer sees that it starts outside the assignment | — |
| C3-20 | SCHEDULING_DOMAIN (By Worker view) asks which workers are free on a date. No query of its own is built: the screen is made from `/schedule`'s crew lists and the worker list. Both roles see every worker and job (D-25) | — |
| C3-21 | SITE_DOMAIN (Worker; Access Notes) and JOB_DOMAIN (Worker visibility of job details) give access notes to an assigned worker, and an assignment outlasts the work. **Settled (D-31; SITE_DOMAIN 1.1):** they stop at `pending_closure`, when the work is declared complete (§6.3) | OQ3-34 |

---

## 3. DATA MODEL

### 3.1 Conventions

1. One schema, `operational`. Phase 0 §3.1 and Phase 1 §3.1 apply: `uuid` keys, `timestamptz`, explicit constraint names, no hard deletes (no runtime role has `DELETE` or `TRUNCATE`, and triggers refuse both).
2. **Every table has `company_id uuid NOT NULL`**, with the foreign key to `tenant.companies` added by custom migration.
3. **Every reference between tables is a composite key that includes `company_id`**, so a row can never name another company's row. Each referenced table has a primary key or `UNIQUE` on `(company_id, <id>)`. **An id a caller supplies is never unique on its own**: a single-column key would tell one company that another holds an id. Every read uses `tenantWhere`; another company's id answers exactly as an unknown id (`404`).
4. **Staff are referred to by `(company_id, user_id)`** to `identity.users` `[Phase 2]`; like the keys to `tenant.companies`, these are added by custom SQL, because a module cannot import another's tables. The exception is `worker_id` on `worker_rates`, `job_worker_rates`, `rate_requests` and `job_assignments`, which references the worker profile only (the profile references the user), and on `shifts`, where it has no key of its own: the composite key to `job_assignments` covers it. **Every table with a caller-made id has `created_by` and `created_at`**, whether or not its table below lists them; on `shifts` and `held_shifts` the creator is `recorded_by`, on the two request tables `requested_by`, and there is no separate `created_by`. `shift_keys` has neither `created_by` nor `created_at`. `worker_id` and `pm_id` in domain language are the user id. No table holds a staff name or address (D-19).
5. Text rule of Phase 1 §3.1.9 and §4.1: values are trimmed, and every length is counted in code points. A multi-line field (`description`, `notes`, `access_notes`, `closure_notes`, reasons) allows a line feed and no other forbidden character; every other field is single-line, `billing_address` included.
6. "Immutable" below is enforced by the column grant and a trigger. `company_id`, primary keys, `created_at` and `created_by` are immutable in every table and are not repeated. Mutable tables carry `updated_at`.

### 3.2 T3-1 `operational.clients`

| Column | Type | Null | Rules |
|---|---|---|---|
| `client_id` | `uuid` | no | Made by the caller (§4.11). PK is `(company_id, client_id)` |
| `name` | `text` | no | 1–200. May be a person's name |
| `status` | `text` | no | `active` \| `inactive`; default `active` |
| `email`, `phone`, `billing_address` | `text` | yes | Personal data possible. `email` ≤ 254 and `phone` ≤ 40, with Phase 1's format rules (its §4.1 value objects `ContactEmail` and `ContactPhone`; the `CHECK` as for its §3 contact columns), the e-mail stored as typed, not lower-cased; `billing_address` ≤ 500, single-line |
| `payment_terms_days` | `integer` | yes | 0–365. Commercial: CEO and PM only |
| `created_by`, `created_at` | | no | |

Indexes `(company_id, client_id)` (the key), `(company_id, status, client_id)`. No portal flag: Phase 6a owns portal accounts, and a flag here would be a second source of truth (SITE_DOMAIN lists one).

### 3.3 T3-2 `operational.sites`, T3-3 `operational.site_contacts`, T3-13 `operational.previous_addresses`

`sites`:

| Column | Type | Null | Rules |
|---|---|---|---|
| `site_id` | `uuid` | no | Made by the caller. PK `(company_id, site_id)`; also `UNIQUE (company_id, site_id, client_id)` |
| `client_id` | `uuid` | no | FK `(company_id, client_id)`. **Immutable** (SITE_DOMAIN constraint 1; invariant 14) |
| `name` | `text` | no | 1–200 |
| `address_street`, `address_city`, `address_postcode`, `address_country` | `text` | no | Street ≤ 200, city ≤ 100, postcode ≤ 20; country is ISO 3166 alpha-2 |
| `site_type` | `text` | no | The ten codes of SITE_DOMAIN, Site Types |
| `status` | `text` | no | `active` \| `inactive` \| `archived`; default `active` |
| `assigned_pm_id` | `uuid` | yes | User reference |
| `access_notes` | `text` | yes | ≤ 4000. Sensitive: never in audit values, events or logs |
| `latitude`, `longitude` | `double precision` | yes | Both or neither; in range (OQ3-23) |
| `archived_at`, `archived_by` | | yes | Set together, only with `archived` |

An archived row refuses every update (invariant 31). Indexes `(company_id, client_id, site_id)`, `(company_id, assigned_pm_id, site_id)`.

`site_contacts` (D-03): `contact_id` (made by the caller; PK with `company_id`); `created_by`; `site_id` (immutable, FK); `kind` (`site` \| `emergency`); `name` (1–200); `role` (≤ 100), `phone` (≤ 40), `email` (≤ 254) (nullable; `phone` and `email` as on a client); `removed_at`, `removed_by` (nullable, set once). All personal data. Index `(company_id, site_id, contact_id)`.

`previous_addresses` (T3-13, D-29): the old value of a client's billing address or a site's address, in a list that can be erased, not in the audit log.

| Column | Type | Null | Rules |
|---|---|---|---|
| `address_id` | `uuid` | no | Made by the server. PK `(company_id, address_id)` |
| `client_id`, `site_id` | `uuid` | yes | Exactly one, FK to `clients` or `sites` |
| `billing_address` | `text` | yes | The old value, on a client's row only |
| `address_street`, `address_city`, `address_postcode`, `address_country` | `text` | yes | All four old values, on a site's row only |
| `replaced_by` | `uuid` | no | User reference |
| `replaced_at` | `timestamptz` | no | `clock_timestamp()`, column default |

The address columns have the lengths of the columns they are copied from.

A row is written in the unit that changes the address (UC3-02, UC3-05), after the row lock, and only when the value really changes and there was one. Creating writes none. Append-only. Indexes `(company_id, client_id, replaced_at, address_id)` and `(company_id, site_id, replaced_at, address_id)`.

### 3.4 T3-4 `operational.worker_profiles` and T3-5 `operational.pm_profiles`

| Table | Columns | Key |
|---|---|---|
| `worker_profiles` | `user_id`; `classification` `NOT NULL`, `employee` \| `contractor` (invariant 21); `profile_label` (nullable, ≤ 50, **not authorisation**, D-02) | PK `(company_id, user_id)`; FK to `identity.users` |
| `pm_profiles` | `user_id`; `profile_label` | Same (OQ3-21) |

No name, phone, address or status column (OQ3-22). There is no `subcontractor` value (invariant 22).

### 3.5 T3-6 `operational.worker_rates` and T3-7 `operational.job_worker_rates`

**Three tables hold money:** these two and `rate_requests` (§3.13). The old addresses of §3.3 hold none. The rate tables are append-only: no `UPDATE` at all.

| Table | Columns |
|---|---|
| `worker_rates` | `rate_id` PK; `worker_id` (FK to the profile); `rate numeric(10,2)` > 0; `rate_currency` = `GBP` (OQ3-27); `set_by`; `set_at`; `seq bigint GENERATED ALWAYS AS IDENTITY` |
| `job_worker_rates` | The special rate (D-26): `job_rate_id` PK; `job_id` (FK); `worker_id` (FK to the profile); `rate numeric(10,2)` > 0 or `NULL` (special rate removed); `rate_currency`; `set_by`; `set_at`; `seq bigint GENERATED ALWAYS AS IDENTITY` |

**A special rate belongs to a job and a worker, not to an assignment:** it stays when the worker is removed and applies again when they are assigned again, so removing and re-adding someone changes no pay.

`set_at` is `clock_timestamp()`, taken after the worker lock (§4.10; for a new profile, after its insert), so the order of rows is the order of the writes. The rate at a moment is the newest row with `set_at` ≤ that moment, **newest meaning by `set_at`, then by `seq`** where two are equal. Rate resolution (TIMESHEET_DOMAIN, Rate Model): the special rate of the job and worker if one is in force, else the profile's base rate, with `rate_source` `job_assignment_override` or `worker_profile`. If a device time is earlier than the first base-rate row, the first row applies. A profile is created together with its first rate (one transaction), so a rate always exists (OQ3-03). A request to set the rate already in force writes no row; a special rate is compared with that job and worker's own special rows only, **never with the base rate**, or the answer would reveal it. Indexes `(company_id, worker_id, set_at)`, `(company_id, job_id, worker_id, set_at)`.

### 3.6 T3-8 `operational.jobs`

| Column | Type | Null | Rules |
|---|---|---|---|
| `job_id` | `uuid` | no | Made by the caller. PK is `(company_id, job_id)` |
| `client_id`, `site_id` | `uuid` | no | FK `(company_id, site_id, client_id)` to `sites`, so the client is always the site's (invariant 13). **Immutable** |
| `title` | `text` | no | 1–200 |
| `description` | `text` | yes | ≤ 4000 |
| `status` | `text` | no | `draft`, `scheduled`, `active`, `pending_closure`, `closed`, `cancelled`; default `draft` |
| `assigned_pm_id` | `uuid` | no | User reference |
| `scheduled_date` | `date` | no | OQ3-11 |
| `scheduled_end_date` | `date` | yes | `>= scheduled_date`, and the range is at most 1,096 days, both ends counted |
| `completed_at` | `timestamptz` | yes | Non-null exactly in `pending_closure` and `closed` (OQ3-10) |
| `closed_at`, `closed_by` | | yes | Set together, exactly in `closed` |
| `closure_notes` | `text` | yes | Only in `closed`; ≤ 4000, multi-line |
| `cancelled_at`, `cancelled_by` | | yes | Set together, exactly in `cancelled` |
| `cancellation_reason` | `text` | yes | Required when cancelled from `active` |

A trigger allows only the status changes of §4.2 and freezes every column of a `closed` or `cancelled` job. Indexes, each ending `scheduled_date, job_id`: `(company_id, …)`, `(company_id, assigned_pm_id, …)`, `(company_id, site_id, …)`, `(company_id, client_id, …)`, `(company_id, status, …)`. Also `(company_id, assigned_pm_id, status, job_id)`, for `listManagedJobIds`.

No revenue, cost, estimate or margin column (Approval Doctrine).

### 3.7 T3-9 `operational.job_assignments`

`assignment_id` (PK with `company_id`); `job_id`, `worker_id` (FKs; immutable); `assigned_by`, `assigned_at`; `removed_by`, `removed_at` (set once, together); **`items_until`** `timestamptz`, the end of the grace period (D-34): set once, exactly when `removed_at` is, and between 0 and 720 hours after it. Both times are `clock_timestamp()`, taken after the worker lock (`assigned_at` as the column default). Partial unique `(company_id, job_id, worker_id) WHERE removed_at IS NULL`. Also `UNIQUE (company_id, assignment_id, job_id, worker_id)` for shifts. Indexes `(company_id, worker_id, items_until, job_id) WHERE removed_at IS NOT NULL` (the grace list), `(company_id, worker_id) WHERE removed_at IS NULL` and `(company_id, job_id, worker_id)` with no predicate. Rows are history: a removal and re-adding make two rows. **Closing or cancelling a job ends no assignment**, so a worker's "current" rows build up over the years; conflict, schedule and worker queries select by the job's status and dates.

### 3.8 T3-10 `operational.shifts`

| Column | Type | Null | Rules |
|---|---|---|---|
| `shift_id` | `uuid` | no | **Made by the client.** PK is `(company_id, shift_id)`; FK to `shift_keys` (§3.13) |
| `assignment_id`, `job_id`, `worker_id` | `uuid` | no | One composite FK to `job_assignments`, so no shift exists without an assignment (TIMESHEET constraint 4). Immutable |
| `status` | `text` | no | `in_progress` \| `ended` (OQ3-15) |
| `started_at` | `timestamptz` | no | Device time (OQ3-17). Immutable |
| `ended_at` | `timestamptz` | yes | Null exactly when `in_progress`; `> started_at` |
| `break_minutes` | `integer` | no | Default 0; ≥ 0 and less than the duration, so hours are positive (TIMESHEET constraint 2) |
| `notes` | `text` | yes | Entered at end; 1–2,000 |
| `device_id` | `text` | yes | 1–100 |
| `offline_queued` | `boolean` | no | Set if either action was queued |
| `start_received_at` | `timestamptz` | no | Database clock (column default). Immutable |
| `end_received_at` | `timestamptz` | yes | Database clock, read in the unit after the locks, so that it compares with a rate's `set_at` (§4.6) |
| `pm_closed` | `boolean` | no | Default false |
| `pm_closed_by`, `pm_close_reason` | | yes | Present exactly when `pm_closed` |
| `recorded_by` | `uuid` | no | The worker, or the PM or CEO who entered it by hand |

**Partial unique `(company_id, worker_id) WHERE status = 'in_progress'`** (invariant 18). An `ended` row refuses every update. `UNIQUE (company_id, shift_id, job_id, worker_id)`, so that another module's record can reference a shift together with its job and worker (added there by custom SQL, §3.1). Indexes `(company_id, job_id, started_at, shift_id)`, `(company_id, worker_id, started_at, shift_id)`, `(company_id, worker_id, start_received_at)` and, partial `WHERE recorded_by <> worker_id`, `(company_id, recorded_by, start_received_at)` (the limits of §4.6).

A shift under one minute is stored; the warning is Phase 4's (TIMESHEET, Minimum Shift Duration).

### 3.9 T3-11 `job_milestones` and T3-12 `job_deliverables` (D-08, OQ3-25)

| Table | Columns |
|---|---|
| `job_milestones` | `milestone_id` (made by the caller; PK with `company_id`); `created_by`; `job_id` (FK, immutable); `title`; `description`; `status` `upcoming` \| `in_progress` \| `completed` \| `delayed`; `target_date`; `completed_date`; `removed_at`, `removed_by` |
| `job_deliverables` | `deliverable_id` (same); `created_by`; `job_id`; `title`; `description`; `status` `pending` \| `submitted` \| `approved`; `issued_date`; `removed_at`, `removed_by` |

Both may be shown to a client later, so neither is for internal notes. Indexes `(company_id, job_id, milestone_id)` and `(company_id, job_id, deliverable_id)`.

### 3.10 Grants

`ledger_app` only: `SELECT`, and column-level `INSERT` and `UPDATE` exactly as below. `ledger_worker` and `ledger_runtime` get **nothing** in `operational`: this phase has no subscriber. A later phase that needs a read adds its own narrow grant, and never on the three money tables. **Every column outside a table's `UPDATE` grant is immutable**, `held_shifts` and `shift_keys` included, by the grant and a trigger.

**Inserts name exactly the granted columns**, in parameterised `sql` templates: PostgreSQL checks the privilege on every column named, `DEFAULT` included, and Drizzle's insert builder names them all (Phase 0 §3.5, "Writers use explicit column lists"; Phase 1 §3.5).

| Table | `INSERT` columns (all with `company_id`) | `UPDATE` columns |
|---|---|---|
| `clients` | `client_id, name, email, phone, billing_address, payment_terms_days, created_by` | `name, status, email, phone, billing_address, payment_terms_days, updated_at` |
| `sites` | `site_id, client_id, name, address_street, address_city, address_postcode, address_country, site_type, assigned_pm_id, access_notes, latitude, longitude, created_by` | `name`, the four address columns, `site_type, status, assigned_pm_id, access_notes, latitude, longitude, archived_at, archived_by, updated_at` |
| `site_contacts` | `contact_id, site_id, kind, name, role, phone, email, created_by` | `kind, name, role, phone, email, removed_at, removed_by, updated_at` |
| `worker_profiles` | `user_id, classification, profile_label, created_by` | `classification, profile_label, updated_at` |
| `pm_profiles` | `user_id, profile_label, created_by` | `profile_label, updated_at` |
| `previous_addresses` | `address_id, client_id, site_id, billing_address, address_street, address_city, address_postcode, address_country, replaced_by` | none |
| `worker_rates` | `rate_id, worker_id, rate, rate_currency, set_by` | none |
| `job_worker_rates` | `job_rate_id, job_id, worker_id, rate, rate_currency, set_by` | none |
| `rate_requests` | `request_id, kind, job_id, worker_id, amount, currency, note, requested_by` | `status, decided_by, decided_at, decision_note, rate_id, job_rate_id, updated_at` |
| `cancellation_requests` | `request_id, job_id, reason, requested_by` | `status, decided_by, decided_at, decision_note, updated_at` |
| `shift_keys` | `shift_id` | none |
| `held_shifts` | `shift_id, assignment_id, job_id, worker_id, started_at, ended_at, break_minutes, notes, device_id, offline_queued, recorded_by, entry_reason` | `status, decided_by, decided_at, decision_reason, updated_at` |
| `jobs` | `job_id, client_id, site_id, title, description, assigned_pm_id, scheduled_date, scheduled_end_date, created_by` | `title, description, status, assigned_pm_id, scheduled_date, scheduled_end_date, completed_at, closed_at, closed_by, closure_notes, cancelled_at, cancelled_by, cancellation_reason, updated_at` |
| `job_assignments` | `assignment_id, job_id, worker_id, assigned_by` | `removed_at, removed_by, items_until, updated_at` |
| `shifts` | `shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at, break_minutes, notes, device_id, offline_queued, end_received_at, pm_closed, pm_closed_by, pm_close_reason, recorded_by` | `status, ended_at, break_minutes, notes, device_id, offline_queued, end_received_at, pm_closed, pm_closed_by, pm_close_reason, updated_at` |
| `job_milestones` | `milestone_id, job_id, title, description, status, target_date, completed_date, created_by` | `title, description, status, target_date, completed_date, removed_at, removed_by, updated_at` |
| `job_deliverables` | `deliverable_id, job_id, title, description, status, issued_date, created_by` | `title, description, status, issued_date, removed_at, removed_by, updated_at` |
| `limit_lifts` | `lift_id, user_id, lifted_by` | none |

So a client is inserted only `active`, a site only `active`, a job only `draft`; no closure, cancellation, archive or `removed_*` column can be inserted. A request is inserted only `pending`, a held record only `held`. `set_at`, `seq`, `assigned_at`, `start_received_at`, `received_at`, `requested_at`, `replaced_at`, `lifted_at`, `created_at` and `updated_at` are **column defaults and not granted**; `clock_timestamp()` runs at the insert, so after the lock. A shift may be inserted as `ended`, because a completed or hand-entered record is. A milestone's or deliverable's `status` is granted: it gates nothing (OQ3-25). A test that needs a past `set_at` or `assigned_at` inserts as owner.

### 3.11 Where personal data sits

| Person | Columns | Erasure (OQ3-06) |
|---|---|---|
| Client (may be a person) | `clients.name`, `email`, `phone`, `billing_address`; the old values in `previous_addresses`; `sites.name`, address, coordinates, `access_notes` | Overwritten in place; ids and history stay |
| Site and emergency contacts | `site_contacts.name`, `role`, `phone`, `email` | Same |
| Staff | **No name, address or phone in this module** (D-19). About a worker or PM: `shifts.device_id`, `held_shifts.device_id`, `worker_profiles.profile_label`, `pm_profiles.profile_label` | Identity's job for the account; these four are overwritten at the end of the archive and on erasure (§1.5, Phase 9) |

Free text (titles, descriptions, notes, reasons, those of requests and held records included) can name anyone. It is not guaranteed erasable by rule; the erasure command must be able to overwrite it.

**What erasure writes** (that later command). A required text gets the fixed marker `[erased]`, which satisfies every length and text check: the names of clients, sites and contacts; a site's street, city and postcode, and their copies in `previous_addresses` (`billing_address` there too); titles of jobs, milestones and deliverables; `cancellation_reason` where required; `pm_close_reason`; `entry_reason`, `decision_reason` and `cancellation_requests.reason` where set. The country is kept. Optional values (email, phone, role, coordinates, billing address of a client, access notes, descriptions, notes, `device_id`, `profile_label`) become `NULL`.

**Obligation on that later command (not built now).** The triggers freeze archived sites, `closed` and `cancelled` jobs, `ended` shifts and decided requests and held records, for the owner too. Its migration must open a narrow exception, for these columns only: `clients.name`, `email`, `phone`, `billing_address`; `sites.name`, the four address columns, `latitude`, `longitude`, `access_notes`; `site_contacts.name`, `role`, `phone`, `email`; the address columns of `previous_addresses`; `jobs.title`, `description`, `closure_notes`, `cancellation_reason`; `shifts.notes`, `pm_close_reason`, `device_id`; `held_shifts.notes`, `entry_reason`, `decision_reason`, `device_id`; `rate_requests.note`, `decision_note`; `cancellation_requests.reason`, `decision_note`; `profile_label` of both profile tables; `title` and `description` of milestones and deliverables. The copy of a cancellation reason in the audit log stays (C3-13).

### 3.12 Constraint names and triggers

Pattern of Phase 1 §3.1.10. Every table also has `<table>_company_id_fkey` (to `tenant.companies`) and, for each user column, `<table>_<column>_fkey` (to `identity.users`), except `worker_id` on `worker_rates`, `job_worker_rates`, `rate_requests` and `job_assignments`, whose key of that name is to `worker_profiles`, and on `shifts` and `held_shifts`, where `<table>_assignment_id_fkey` covers it (§3.1). All names are under PostgreSQL's 63 characters.

| Table | Keys and foreign keys | Checks |
|---|---|---|
| `clients` | `clients_pkey` | `clients_name_check`, `_status_check`, `_email_check`, `_phone_check`, `_billing_address_check`, `_payment_terms_days_check` |
| `sites` | `sites_pkey`, `sites_site_id_client_id_key`, `sites_client_id_fkey` | `sites_name_check`, `_address_check`, `_site_type_check`, `_status_check`, `_access_notes_check`, `_coordinates_check`, `_archived_check` |
| `site_contacts` | `site_contacts_pkey`, `_site_id_fkey` | `_kind_check`, `_name_check`, `_role_check`, `_phone_check`, `_email_check`, `_removed_check` |
| `worker_profiles` | `worker_profiles_pkey` | `_classification_check`, `_profile_label_check` |
| `pm_profiles` | `pm_profiles_pkey` | `_profile_label_check` |
| `previous_addresses` | `previous_addresses_pkey`, `_client_id_fkey`, `_site_id_fkey` | `_target_check` (exactly one of `client_id` and `site_id`, with only its own columns), `_address_check` (a client's row has `billing_address` not null and no site column; a site's row has all four site columns not null and no `billing_address`; the lengths, and for the country the two-letter rule, of the source columns) |
| `worker_rates` | `worker_rates_pkey`, `_worker_id_fkey` (to the profile) | `_rate_check`, `_rate_currency_check` |
| `job_worker_rates` | `job_worker_rates_pkey`, `_job_id_fkey`, `_worker_id_fkey` (to the profile) | `_rate_check`, `_rate_currency_check` |
| `rate_requests` | `rate_requests_pkey`, `_job_id_fkey`, `_worker_id_fkey` (to the profile), `_rate_id_fkey`, `_job_rate_id_fkey`, `_pending_normal_key`, `_pending_special_key` (partial) | `_kind_check`, `_amount_check`, `_currency_check`, `_note_check`, `_status_check`, `_decision_check` |
| `cancellation_requests` | `cancellation_requests_pkey`, `_job_id_fkey`, `_pending_key` (partial) | `_reason_check`, `_status_check`, `_decision_check` |
| `shift_keys` | `shift_keys_pkey` | — |
| `held_shifts` | `held_shifts_pkey`, `_shift_id_fkey` (to `shift_keys`), `_assignment_id_fkey` (three columns) | `_interval_check`, `_break_check`, `_notes_check`, `_device_id_check`, `_entry_reason_check`, `_status_check`, `_decision_check` (nobody decides their own) |
| `jobs` | `jobs_pkey`, `jobs_site_id_fkey` (three columns) | `jobs_title_check`, `_description_check`, `_status_check`, `_end_date_check`, `_completed_at_check`, `_closed_check`, `_closure_notes_check`, `_cancelled_check` |
| `job_assignments` | `job_assignments_pkey`, `_current_key` (partial), `_shift_key`, `_job_id_fkey`, `_worker_id_fkey` (to the profile) | `_removed_check` (both or neither, not before `assigned_at`), `_items_until_check` (`(removed_at IS NULL) = (items_until IS NULL)`, and `items_until` from `removed_at` to `removed_at + interval '720 hours'`) |
| `shifts` | `shifts_pkey`, `shifts_one_open_key` (partial), `shifts_assignment_id_fkey`, `_shift_id_fkey` (to `shift_keys`), `shifts_shift_id_job_id_worker_id_key` | `shifts_status_check`, `_ended_check`, `_interval_check`, `_break_check`, `_notes_check`, `_device_id_check`, `_pm_closed_check` (nobody closes or types their own); `_ended_check` ties `end_received_at` to `ended` too |
| `job_milestones`, `job_deliverables` | `<table>_pkey`, `_job_id_fkey` | `_title_check`, `_description_check`, `_status_check`, `_removed_check` |
| `limit_lifts` | `limit_lifts_pkey`, `_company_id_fkey`, `_user_id_fkey`, `_lifted_by_fkey` (the last two composite, to `identity.users`) | — |

**Triggers**, all raising SQLSTATE `42501` (as Phase 0 and Phase 1), their functions with a fixed `search_path` and no `PUBLIC` execute:

| Trigger | Refuses |
|---|---|
| `<table>_no_delete`, `<table>_no_truncate` | Every delete and truncate |
| `<table>_enforce_rules` on every table but the rate tables, `previous_addresses`, `shift_keys` and `limit_lifts` | A change of an immutable column; on `site_contacts`, `job_assignments`, `job_milestones` and `job_deliverables`, **any change of `removed_at` or `removed_by` once set**, back to `NULL` included; on `job_assignments`, `items_until` too |
| the same on `sites` | Any update of an `archived` row |
| the same on `jobs` | A status change not in §4.2; any update of a `closed` or `cancelled` row; `active → cancelled` without a reason |
| the same on `shifts` | Any update of an `ended` row. An insert whose id has a held record, on any job, unless that record is `held` and has the same job, worker, assignment, start, end, break, notes, recorder, device, offline mark, closer and entry reason, and the record's `received_at` as `end_received_at`; an insert on a `closed` or `cancelled` job with no such record. For a matching record the trigger copies `start_received_at` from the record's `received_at`. A deferred trigger refuses at commit a shift whose held record is not `accepted` |
| the same on the two request tables | Any update of a row that is no longer `pending` |
| the same on `held_shifts` | An insert unless the job is `closed` or `cancelled` and no shift has the id. Any update of a row that is no longer `held`; `accepted` with no shift of that id; `declined` with one |
| `worker_rates_no_update`, `job_worker_rates_no_update`, `shift_keys_no_update`, `previous_addresses_no_update`, `limit_lifts_no_update` | Every update |

That an approved request's rate row is of the same worker, job and amount is the use case's check, not a constraint.

### 3.13 T3-14 `rate_requests`, T3-15 `cancellation_requests`, T3-16 `shift_keys`, T3-17 `held_shifts`

Every key below carries `company_id` (§3.1).

| Table | Columns |
|---|---|
| `rate_requests` (D-26) | `request_id` (made by the caller; PK with `company_id`); `kind` `normal` \| `special`; `job_id`, `worker_id` (FKs; the job is recorded for both kinds); `amount numeric(10,2)` > 0; `currency` = `GBP`; `note` (≤ 1,000, optional); `requested_by`, `requested_at`; `status` `pending` \| `approved` \| `declined` \| `withdrawn`; `decided_by`, `decided_at` (set exactly when not `pending`); `decision_note` (≤ 1,000, optional); `rate_id` (FK to `worker_rates`), `job_rate_id` (FK to `job_worker_rates`): the rate row an approval wrote or found in force, the one of its kind exactly when `approved`, else both `NULL` |
| `cancellation_requests` (D-30) | `request_id` (same); `job_id` (FK); `reason` (1–1,000, required); `requested_by`, `requested_at`; `status`, `decided_by`, `decided_at`, `decision_note` as above |
| `shift_keys` | `shift_id`; PK `(company_id, shift_id)`. One row for each shift id ever stored, so a `shifts` row and a `held_shifts` row can share an id only when the one is the acceptance of the other |
| `held_shifts` (D-27) | `shift_id` (PK; FK to `shift_keys`); `assignment_id`, `job_id`, `worker_id` (one composite FK to `job_assignments`); `started_at`, `ended_at` (both set, end after start); `break_minutes`, `notes`, `device_id`, `offline_queued` as on `shifts`; `received_at` (server clock); `recorded_by`; `entry_reason` (set exactly for a hand entry, when `recorded_by` is not the worker); `status` `held` \| `accepted` \| `declined`; `decided_by`, `decided_at`, `decision_reason` (set together, exactly when not `held`) |

Partial uniques: one `pending` normal-rate request per `(company_id, requested_by, worker_id)`; one `pending` special-rate request per `(company_id, requested_by, job_id, worker_id)`; one `pending` cancellation request per `(company_id, requested_by, job_id)`. Indexes: each request table `(company_id, requested_at, request_id)` and `(company_id, requested_by, requested_at, request_id)`; `held_shifts` `(company_id, received_at, shift_id)`, `(company_id, job_id, received_at, shift_id)`, `(company_id, worker_id, started_at, shift_id)`, `(company_id, worker_id, received_at)` and, partial `WHERE recorded_by <> worker_id`, `(company_id, recorded_by, received_at)`. For the queues, partial `WHERE status = 'held'` on `held_shifts (company_id, received_at, shift_id)` and `WHERE status = 'pending'` on each request table `(company_id, requested_at, request_id)`. Job A5 adds, on each request table, `(company_id, job_id) WHERE status = 'pending'` (`rate_requests_company_id_job_id_pending_idx`, `cancellation_requests_company_id_job_id_pending_idx`): `unfinishedForJob` reads by job, no other index on these tables starts so, and a blocked request stays `pending`, so the set only grows. A rate request is money (§4.4).

### 3.14 T3-18 `limit_lifts` (D-41)

`company_id`; `lift_id` (made by the caller; PK with `company_id`); `user_id`, the account lifted; `lifted_by`; `lifted_at timestamptz NOT NULL DEFAULT clock_timestamp()`. All `NOT NULL`. Append-only: no update, delete or truncate. Index `(company_id, user_id, lifted_at)`. Grants: §3.10. Nothing stops `user_id` = `lifted_by`: a company may have one CEO.

---

## 4. DOMAIN MODEL

**Every command needs a signed-in person** (`actor.kind = 'user'`, no causation). No scheduler, subscriber, script or automation changes anything in this module (D-17). Authority is confirmed inside the unit with `lockAndConfirm` `[Phase 2]` and re-checked against rows read after the locks of §4.10.

### 4.1 Aggregates and value objects

| Aggregate | Contains |
|---|---|
| `Client` | — |
| `Site` | contacts |
| `Job` | assignments, job-and-worker rates, milestones, deliverables |
| `Shift` | — (its own aggregate: one worker's time) |
| `WorkerProfile` | base rates |
| `PmProfile` | — |
| `RateRequest`, `CancellationRequest` | — (§4.13) |
| `HeldShift` | — (§4.14) |

Value objects: `JobStatus`, `SiteStatus`, `SiteType`, `Classification`, `Rate` (decimal text, never a floating-point number), `DateRange` (end defaults to start), `ShiftInterval`, `Reason` (1–1000).

### 4.2 Lifecycles

"PM" in a "Who" column means a PM with the change right of §4.3. A request for the state a row already has, by someone who may change the row, answers with the row and writes nothing.

**Client** (OQ3-05)

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Create | CEO, PM | — | `client_created` | `ClientCreated` |
| Edit | CEO, PM | — | `client_updated` | — |
| `active ↔ inactive` | CEO, PM | Inactive: no new site or job | `client_status_changed` | — |

**Site** (SITE_DOMAIN)

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Create | CEO; PM (assigned to self) | Client active; for a PM, the change right on the client (§4.3, C3-15) | `site_created` | `SiteCreated` |
| Edit, contacts included | CEO, PM | Not archived | `site_updated` | — |
| `active ↔ inactive` | CEO, PM | — | `site_status_changed` | `SiteStatusChanged` |
| Change assigned PM | CEO | Not archived | `site_pm_reassigned` | — |
| `→ archived` | CEO | No job in `draft`, `scheduled`, `active`, `pending_closure` | `site_archived` | `SiteArchived` |

`archived` is final. Making a site `inactive` leaves its jobs running. A change of site PM does not change any job's PM.

**Job** (JOB_DOMAIN)

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Create `→ draft` | CEO, PM (a PM may name another PM: SITE_DOMAIN, Assigned PM) | Site `active`; for a PM, one where they may open a job (§4.3); client active, assigned PM an account with role `pm` or `ceo`, not deactivated | `job_created` and `job_created_at_site` (C3-12) | `JobCreated` |
| Edit title, description | CEO, PM | Not `closed` or `cancelled` | `job_updated` | — |
| Change dates | CEO, PM | `draft`, `scheduled`, `active`; conflict check (§4.5) | `job_schedule_updated` | — |
| `draft → scheduled` | CEO, PM | At least one assigned worker | `job_scheduled` | — |
| `scheduled → active` | Automatic on the first shift start, completed record or hand entry on the job. The actor recorded is whoever sent it: the worker, or for a hand entry the PM or CEO | — | `job_activated` | `JobActivated` |
| `active → pending_closure` | CEO, PM | No shift in progress (OQ3-13) | `job_pending_closure` | `JobPendingClosure` |
| `pending_closure → active` | CEO, PM | Conflict check (§4.5): a `pending_closure` job did not count | `job_reopened` | — |
| `pending_closure → closed` | **CEO, only through the closure port** (§4.9) | No pending submission; no unacknowledged safety or critical issue (D-40); everything else unfinished named (D-39) (all three Phase 4's); no shift in progress | `job_closed`; refusal: `job_closure_blocked` | `JobClosed` |
| `draft`/`scheduled → cancelled` | CEO; PM only if the job has no losses, else by request (§4.13) | No pending submission; no unacknowledged safety or critical issue (D-40); every loss acknowledged (Phase 4) | `job_cancelled` | `JobCancelled` |
| `active → cancelled` | **CEO** (a PM may request, §4.13) | Reason required; no shift in progress (OQ3-14); no pending submission (OQ3-08); no unacknowledged safety or critical issue (D-40); every loss acknowledged | `job_cancelled` | `JobCancelled` |
| Change PM | CEO | Not `closed` or `cancelled` | `job_pm_reassigned` | — |

No other change exists; in particular `pending_closure → cancelled` is refused. `closed` and `cancelled` are final: no edit, assignment, rate, shift or milestone, with one exception: hours the CEO accepts (§4.14) add a shift and change nothing on the job. A PM change affects who acts from then on and no past record.

**Shift** (TIMESHEET_DOMAIN): `(none) → in_progress → ended`, or `(none) → ended` for a completed record (§4.6). `ended` is final.

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Start | The assigned worker | §4.6 | `shift_started` | `ShiftStarted` |
| End | The same worker | §4.6 | `shift_ended_timesheet_created` | `ShiftEnded` |
| PM close | CEO, PM of the job; never their own shift (§4.5) | Shift in progress; end time and reason | `shift_pm_closed` | `ShiftEnded` |
| Hand-entered record (OQ3-16) | CEO, PM of the job; never for themselves | As a completed record; reason | `shift_recorded_manually` | `ShiftEnded` |

**Every path that ends a shift** writes `shift_ended_timesheet_created`. Before Phase 4 no timesheet exists: the entry's destination type and id are both `null` and its metadata says `timesheet: not_created_before_phase_4`. From Phase 4, since December 28, 2026, the destination is the timesheet (OQ3-07).

| Path | Audit entries | Event |
|---|---|---|
| Start | `shift_started` | `ShiftStarted` |
| End | `shift_ended_timesheet_created` | `ShiftEnded` |
| Completed record, id not yet known | `shift_started`, `shift_ended_timesheet_created` | `ShiftEnded` only: a finished shift was never live |
| PM close | `shift_pm_closed`, `shift_ended_timesheet_created` | `ShiftEnded` |
| Hand entry | `shift_recorded_manually`, `shift_ended_timesheet_created` | `ShiftEnded` |

Any of the three that activates a `scheduled` job also writes `job_activated` and `JobActivated`.

**Worker profile** (WORKER_CLASSIFICATION_DOMAIN). The CEO creates it, with classification and base rate, for an account with role `worker`. Creating the account (Phase 2) does not create the profile, so until the CEO does this the worker cannot be assigned. Only the CEO changes classification (`worker_classification_changed`, previous and new); it applies from then on (invariant 23). Creation writes `worker_created` with the classification. The profile has no lifecycle (OQ3-22); role change and deactivation are Identity's. A leaver's open shift is closed by the PM. **Nothing ends automatically**: what is not removed by hand (assignments, managed jobs and sites) resumes on reactivation, whatever the new role (D-19); a cancelled invitation has no reactivation (§4.5). A worker made a PM keeps the profile and assignments, and still shows in crews and conflicts; a PM made a worker is still named on jobs and sites until the CEO changes it, and `listManagedJobIds` does not look at the role.

**Milestones and deliverables** (OQ3-25): CEO or PM adds, edits, changes status and removes, on a job that is not `closed` or `cancelled`. Audit `job_milestone_changed`, `job_deliverable_changed`. No event.

### 4.3 Scope: one place (D-25, D-28)

One domain file, `domain/access-policy.ts`, answers three questions: **what may this actor see**, **may this actor change this**, and **may this actor open a job at this site**. Every repository read, list and update takes a scope value that only this file can make.

- A row the actor may not see (unknown, another company's; for a worker, anything outside the last column) answers `404`.
- A write on a row a PM sees and may not change answers `403 FORBIDDEN`, decided after the row is read.

**Layering** (boundary rules 3 to 6), as Identity is built. Every repository's interface is in `domain/`, its implementation in `infrastructure/`, and the composition file `server/modules/operational/dependencies.ts` wires them. `application/` makes the scope value from the context with `access-policy.ts`, which takes plain values (role, user id, company id) and not the platform's `ExecutionContext` (rule 3), and passes it to the repository; `infrastructure/` imports only its type from `domain/`. `api/` passes the context and never a scope: it imports neither `domain/` nor `infrastructure/`, and takes any type or code list from `application/`.

The CEO sees and changes everything in the company.

| Resource | PM sees | PM changes | Worker |
|---|---|---|---|
| Job, with its assignments, shifts, milestones and deliverables | All | Where `assigned_pm_id` = self | A job they hold a current assignment on; `scheduled`, `active`, `pending_closure`; limited view. Own shifts |
| Site, contacts and access notes included | All | Sites assigned to self | Address for the jobs above; access notes and contacts (removed ones left out) only while the job is `scheduled` or `active` (SITE_DOMAIN) |
| Client | All | Clients they created, and clients with a site **not `archived`** assigned to self: every command on the client, status included (D-28) | None |
| Previous addresses (§3.3) | All | — | None |
| Worker | All: name, label and classification; **no rate of any kind** (D-25, D-26) | Nothing | Self (no classification, no rate) |
| Schedule | All | As jobs | Own assignments. Also, as title and `itemsUntil` only, the jobs of their grace list (Q3-25) |

**Opening a job is a change, not the read rule.** A PM may open one at a site assigned to them, or where they manage a job that is still open (D-42): a job at that site with `assigned_pm_id` = self and status `draft`, `scheduled`, `active` or `pending_closure`. Nowhere else; the CEO at any site. A `closed` or `cancelled` job gives no right. Read by `hasOpenJobManagedBy(uow, scope, siteId, userId)` in the job repository, after the locks (index `(company_id, assigned_pm_id, status, job_id)`). As any right read, it is not locked (§4.10), and a repeat of a job already made answers before it (§4.11).

**Opening a site for a client** needs the change right on the client (C3-15). An archived site gives no right: it can never be passed to another PM.

**No command widens a PM's own rights** over a row that already existed:

| Command | Effect |
|---|---|
| UC3-01 create client | Their own new row only |
| UC3-04 create site | No new client. A further site, while not archived, keeps their change right on the client after the CEO reassigns the first |
| UC3-17 create job | Self as PM: the site already allowed it. Another PM: gives that PM the change right on the new job, and lets them open jobs at the site while it is open |
| UC3-07, 24 reassign PM | CEO only |

Worker shift commands do not use the job row above (§4.6).

**Two things are narrower than "a PM sees everything".** A request (§4.13) is seen by the PM who made it and by CEOs; anyone else gets `404`. A held record (§4.14) is seen by every PM, without a rate or value, and decided by the CEO only.

**Approval authority is not scope.** The review queue, approvals and financial records stay on a PM's own jobs (D-25); Phase 4 asks `isJobManager`.

### 4.4 No financial field reaches a worker, by construction

1. Money exists only in the two rate tables (§3.5) and `rate_requests` (§3.13). A schema test lists every column of `operational` and fails on a new one that is not on the list.
2. The three money tables have one repository. Its interface, `RateRepository`, is alone in **`domain/rate-repository.ts`** (`domain/repositories.ts` neither holds nor re-exports it); its implementation is `infrastructure/rate-repository.ts`. `application/` may not import `infrastructure/`, types included (rule 4), so `dependencies.ts` imports the implementation and hands the object over. It does **not** put it in the shared dependencies that every use case receives, built by `createSharedDependencies`: **it passes the rate repository only to the use cases of the files below, and to no worker query.** Boundary rules, on top of the scanner, written by the test engineer with their fixtures in `server/tests/support/` (G1):
   - `domain/rate-repository.ts` is imported, `import type` included, only by the files below, by `infrastructure/rate-repository.ts` (which implements it) and by `dependencies.ts`;
   - `infrastructure/rate-repository.ts` is imported only by `dependencies.ts`;
   - `createSharedDependencies` does not refer to the rate repository. The module's own test also checks the object it returns;
   - only `infrastructure/rate-repository.ts` and `infrastructure/schema.ts`, which defines them, refer to the three table objects, or name `operational.worker_rates`, `operational.job_worker_rates` or `operational.rate_requests` in SQL.

   `*.test.ts` files are exempt from these rules. The scanner does not follow the hand-off inside `dependencies.ts`: it is checked by each worker query's constructor type having no rate parameter, and at review.

   `getShiftRecord` and the reactivation view are not reached through routers: `dependencies.ts` exports them wired, and `index.ts` (the public function) and the provided port take them from there.

   The application files, under `server/modules/operational/`:

| File | For |
|---|---|
| `application/worker-view.ts` | The `Worker` view. It reads base rates for a **CEO only**; a PM's path reads no rate |
| `application/assignment-view.ts` | The `Assignment` view (special rate), for a **CEO only** |
| `application/worker-rate-service.ts` | UC3-12, 14 |
| `application/assignment-rate-service.ts` | UC3-27 (CEO) |
| `application/request-service.ts` | UC3-40 to 43 and the request reads, both kinds (the limit of §4.13 counts both) |
| `application/held-hours-view.ts` | The held record with its rate and value, for a **CEO only** |
| `application/shift-end.ts` | Resolving the rate, UC3-30 to 33 and 44 |
| `application/shift-record.ts` | `getShiftRecord` (who set the rate) |
| `application/reactivation-view.ts` | The `identity.archivedWork` answer (CEO only) |

   A rate in force is read for a response only by the view files (`held-hours-view.ts` included), `reactivation-view.ts` and the CEO's read of a rate request (`request-service.ts`); commands answer through them. A request's asked amount is shown to the PM who asked, and nothing that PM is answered depends on any rate in force.
3. Worker responses have **their own queries and their own types**. No shared "job" shape with optional money fields that a worker's copy drops.
4. Each worker response passes a strict output schema: an unlisted key is an error, not passed on.
5. The resolved rate goes only into the shift-end port's argument, never into a use case's result.
6. Events and logs carry no amount. Amounts appear in audit values of the two rate entries and the four rate-request entries only; workers have no audit access.

No rate of any kind, `rateCurrency` included, is in any PM type (D-26). `classification` and `payment_terms_days` are absent from worker types.

### 4.5 Assignment, conflicts and the schedule

**Assign:** job `draft`, `scheduled` or `active`; the worker has a profile, role `worker`, and is not deactivated (an `invited` account counts, a reactivated one included, although `listActiveUsers` does not offer it). An invitation never accepted can be cancelled: that frees the address and can never be reactivated (Phase 2 §4.14), so such an assignment will not resume, and a person removes it. A worker already assigned answers with that assignment and writes nothing, archived or not. An archived worker takes no new assignment (`422 NOT_ELIGIBLE`); their existing ones stay, count in conflicts like any other, and can be overridden. Audit `job_worker_assigned`, event `WorkerAssignedToJob`.

**Remove:** any time the worker has no shift in progress on the job (SCHEDULING constraint 4), except the last worker of a `scheduled` job (OQ3-12). Audit `job_worker_removed`, event `WorkerRemovedFromJob`.

**Grace period** (D-34). Whoever removes may send `graceDays`, a whole number from 0 to 30; absent, 3. One statement reads the database clock once and writes both times: `removed_at = t`, `items_until = t + make_interval(hours => 24 * graceDays)`, so a day is 24 hours whatever the time zone. It is never changed: a repeat on a removed assignment answers the stored row and ignores a valid `graceDays`; an invalid one is still `400` (own). A body that was sent but could not be read as JSON is `400`, never "no body": the period could not be put right afterwards. Re-assigning makes a new row, and the latest removal counts. Closing, cancelling and completing a job remove nobody, so they start no grace period. The Review Centre alone refuses by it (Phase 4). **Migration:** rows removed earlier get `removed_at + interval '72 hours'`.

**Special rate** (D-26): CEO only, set from a current assignment of a job that is not `closed` or `cancelled`, and not the actor's own (below). It adds a row for the job and worker (§3.5), `job_assignment_rate_changed`, and changes no past shift (TIMESHEET constraint 5).

**Conflict:** the worker holds current assignments on two jobs in `draft`, `scheduled` or `active` whose date ranges share a day (OQ3-19). Checked when assigning, when changing dates and when reopening (every assigned worker). The query starts from the open jobs in the date window and probes `(company_id, job_id, worker_id)`, so it does not grow with a worker's history.

- With a conflict the request is refused (`409`, listing the clashes) and writes nothing.
- It is repeated with `overrideConflicts`, a list of `{workerId, jobId}` pairs: what the user was shown. It is refused again only if a **present** clash is not named; a named clash that has gone is ignored and writes no override entry or event. `overrideConflicts` and `acknowledgedLosses` (and `confirmedOverlaps`) hold at most 5,000 items, more than any real job has, so that a clash never blocks for good; a longer list is `400` on the field **before any item is looked at**, and a `400` names at most 50 fields: one request must not cost the server minutes or megabytes.
- An accepted override writes the change, `scheduling_conflict_override`, and the events `SchedulingConflictDetected` and `SchedulingConflictOverridden`. A clash never blocks for good: the user may always override it (SCHEDULING constraint 6).

**Nobody acts on their own pay.** A base rate change (UC3-14), a classification change (UC3-13), a special rate, a PM close, a hand entry, a rate request (asked, approved or declined) or held hours (accepted or declined) whose worker is the actor is refused (`403 OWN_PAY`), for a CEO too. It happens when a worker becomes a PM or CEO and keeps their profile and assignments. Someone else must do it; if nobody else is eligible for an open shift, its job cannot be closed.

**Schedule:** a query over jobs in `scheduled`, `active`, `pending_closure` and their assignments. No table. It never creates a shift (SCHEDULING constraint 8). It reads jobs that overlap `[from, to]`, bounded below: `scheduled_date` from `from − 1,095 days` to `to`, and end on or after `from`; and, when today is in `[from, to]`, the overdue jobs (§4.12). Crew (current assignments only), clashes and names come from set queries, never one per job or person.

**Conflict indicators** (SCHEDULING_DOMAIN, Conflict Indicators). Each schedule entry lists, for each of its crew, the other jobs that clash by the rule above. A `pending_closure` entry has none. A PM sees the same as the CEO (D-25).

### 4.6 Shifts and late records

**Clock.** `started_at` and `ended_at` are the device's time of the action. The server stores its own receipt time beside each (OQ3-17). A time more than 5 minutes after the server's clock is refused. No record is refused for being old or long, and nothing closes a shift by itself. A year below 100 (in UTC) is no time a clock gives and is `400` on the field: the driver would read it back as another year.

**Finding the job.** A worker's shift command does **not** pass through the job rules of §4.3, which would hide a job the worker has been removed from, or one that has closed, and so lose records. It finds the job in the company (unknown: `404`) and then checks, in this order:

1. The worker has **never** had an assignment on the job: `404`, so they learn nothing about it.
2. The `shift_id` is already known: the replay table below. Nothing later in this list is looked at.
3. The job is `closed` or `cancelled`. A **start** is `422 JOB_NOT_OPEN` (invariant 28). A completed record or hand entry is not refused: it goes on through check 4, the time checks and the limits, and is **held** for the CEO instead of becoming a shift (§4.14, D-27).
4. No assignment qualifies (next table): `422 NOT_ASSIGNED`.
5. The times, and for an open job its status, the same for a start, a completed record and a hand entry: `scheduled` or `active`, or `pending_closure` with `started_at` before `completed_at`; otherwise (`draft` included) `422 INVALID_TRANSITION`. Then, for a start, another open shift of the worker (`409 SHIFT_ALREADY_OPEN`), before the limit.

**The PM's commands** (close, hand entry) need the change right on the job (§4.3). A hand entry applies check 2 with UC3-33's match rule, then checks 3 to 5.

**Known limit.** A worker removed from a job can still learn that it has since closed or been cancelled, from a refused start or a held record. Accepted, because the app needs to show what happened.

**Which assignment a shift belongs to.** One rule, with no time allowance:

| Record | Assignment |
|---|---|
| Start without an end | The **current** one only. A worker removed while offline keeps the start on the phone and later sends a completed record |
| Completed record | The one whose `[assigned_at, removed_at)` contains `started_at`; else the current one, if there is one. This covers a slow phone and an assignment entered late. On a `closed` or `cancelled` job, failing both, the most recent one: late hours of a worker who was removed are held, not refused (D-27), and the CEO sees the flags of §6.3 |
| Hand entry | The same two; else the worker's most recent assignment on the job. There must have been one |

A record may therefore start before its assignment. It is accepted, and Phase 4 shows the reviewer that it does (§1.5).

**A completed record** (start and end in one request) is stored as `ended`. A queued shift that has already finished is sent this way, so it is accepted even while a newer shift is open.

**Repeats** are recognised by `shift_id`, which the device makes before it first queues the action. An id is known when it is in `shift_keys` (§3.13), whether it names a shift or a held record; every new shift or held record inserts its key first (`ON CONFLICT DO NOTHING`; nothing inserted: read again and apply this table). A retry after a lost reply therefore never meets a refusal for something already saved. The one row that writes, a completed record ending an open shift, still gets every check on its end: future time, interval and break. It takes the locks of a completed record (job as in §4.10, worker `NKU`, shift). The end route finds the shift or held record by id among the sender's own (another's: `404`). **A held record answers as an ended shift in every row below**, in its present state; once accepted, it is the shift.

| Request arrives | Answer |
|---|---|
| Start; id known; same worker, job and `started_at` | The stored shift, whatever its status now; nothing written |
| Completed record; id known, shift `in_progress`; same worker, job and start | **Treated as the end of that shift** (the start arrived, the reply was lost or the phone went offline) |
| Completed record; id known, shift `ended`; same worker, job and start | As the two "End" rows below |
| Same id, different worker, job or start | `409 SHIFT_KEY_REUSED`; nothing changes |
| Start while another shift of the worker is in progress | `409 SHIFT_ALREADY_OPEN` |
| End, shift ended with the same end, break and notes | The stored shift |
| End, shift already ended otherwise, or closed by a PM | `409 SHIFT_ALREADY_ENDED`; the stored shift stands |
| End, unknown id | `404` |

A refused record is never dropped by the server's doing: the answer is a fixed code so the app can keep it and show it to the worker. The recovery path is a hand entry by the PM (TIMESHEET_DOMAIN, Offline Reliability); on a finished job that entry is held. A phone that queued the start and the end apart, and finds the job finished, has its start refused: it must send one completed record (§1.5, Track F).

A deactivated worker cannot upload `[Phase 2]`; they need a hand entry. After reactivation the records still queued on the phone upload under the rules above (same user id). After the archive has ended, only a hand entry.

**Limits on new shift records** (D-22). A stolen session, a manager's too, must not flood a project **with shift records**. Jobs, sites and clients that a PM's session creates are not limited in this phase.

| Counted | For each account | 24 hours | 7 days |
|---|---|---|---|
| A worker's own records (UC3-29, 31) | records where they are both the worker and `recorded_by` | 50 | 100 |
| Hand entries (UC3-33), **every role, CEO included** | records where they are `recorded_by` and not the worker | 200 | 400 |

A record is a `shifts` row or a `held_shifts` row of any status; an accepted one is counted once, as the held record. Windows are rolling, by `start_received_at`, or `received_at` of a held record. Only rows stored **after** the acting account's latest limit lift count (`start_received_at` or `received_at` > `lifted_at`, D-41, §4.15). A limit applies only to a **new** `shift_id`, after all other checks, in a new statement after the locks; the acting user's row lock (`lockAndConfirm`, `NKU`) makes two requests of one account run in turn. A request is over if the rows in a window plus one exceed it: `429 SHIFT_LIMIT`, nothing written, with `Retry-After` in seconds, **until enough counted rows have left every exceeded window, at least 60**, and the same number in `details.retryAfterSeconds` (as Phase 4 §4.15). The module sets the header itself when it maps the refusal, as identity's `toHttpError` does: the platform sets it for `ServiceBusyError` only. The phone keeps a refused record.

**A refusal writes no row.** The module logs one structured `WARN` line with the account id and the window (24 hours or 7 days), **at most one a minute for each account** in each process; refusals in between are not logged. The times last logged are held in memory, for at most 1,000 accounts, the oldest dropped first. Phase 4 warns reviewers earlier from timesheets (§4.15); it sees no held record. Phase 3 stores no warning.

The CEO may lift these limits, clock-in included, for one account (**Decided**, D-41; §4.15).

Repeats and **ending or closing an open shift** (an end, a completed record on an open shift, a PM close) are never limited. A week offline at four shifts a day, and that day's own work, fit (32); a crew of 20 entered by hand for a whole week is 100.

Nothing else in this phase lets a worker create anything: there are no notes, attachments or availability records; `notes` is one bounded field of a shift.

**Rate at shift end** is the rate, resolved after the worker lock, in force at the **pricing moment**: the earlier of `ended_at` and the server's receipt time of the end (`end_received_at`; `received_at` of a held record). So a late upload is not priced by a later change, and a time up to 5 minutes ahead cannot be repriced by a rate set afterwards. TIMESHEET_DOMAIN says "submission time (shift end)", which are two different moments for a late upload (D-31: the one in the system when the shift ended).

### 4.7 Invariants this phase owns

| Invariant | Enforced by |
|---|---|
| 13 Job has a site | `NOT NULL` composite FK |
| 14 Site has a client, and keeps it | `NOT NULL` FK; immutable column |
| 18 One shift in progress per worker | Partial unique index |
| 28 A closed or cancelled job accepts nothing new, except that the CEO may accept hours held for it (D-27) | §4.6 under the job lock; §4.14; the trigger on `shifts`; Phase 4 does the same for submissions |
| 31 Archived is final | Trigger; no use case |
| 21, 22 Classification always, no subcontractor | `NOT NULL` and `CHECK` |
| 24 Demo data stays apart | Every row and reference carries `company_id` |
| 26 Workers see no money | §4.4 |
| `INV3-01` `closed` only from `pending_closure`, by the CEO | §4.9; trigger |
| `INV3-02` A shift has an assignment | Composite FK |
| `INV3-03` No assignment removed while its shift is open | §4.5 under the job lock |
| `INV3-04` Rates are never changed, only added | No `UPDATE` grant; trigger |

Invariant 27 (access notes never reach the portal) is 6a's; this module gives it no function that returns them.

### 4.8 Audit

`who`, `when`, company and actor come from the writer. The source object is the client, site, job, shift or worker named; `jobId`, `siteId`, `clientId` are set where they apply. Worker ids of a scheduling entry go in the values.

- **Values:** previous and new for status, dates, ids, classification, rates, **payment terms and site type**. Old addresses are kept in §3.3, never here (D-29). A change to a contact names its `contactId`. **For personal data and access notes, the names of the changed fields only** (OQ3-06); a request's note or reason and a decision's reason stay on their rows. One exception a frozen domain requires: the reason for cancelling an active job (C3-13), the reason of a cancellation request or the CEO's replacement of it included; it stays for good. This is less than "previous value, new value"; none of the fields named only is financial.
- **`jobRequired`:** true for every `job_*`, `shift_*`, `scheduling_*`, `late_hours_*`, `rate_request*` and `job_cancellation_*` type, `rate_requested` and `job_assignment_rate_changed` included. A base rate and a classification belong to no job, so theirs are false, although Phase 0 asks `jobRequired` of every financially relevant type: they set a price and are no financial event (OQ3-33).
- **Types:** those of §8.1, named by a frozen domain, and those of §8.2, approved by the owner (D-31). The first base rate is written in `worker_created`'s transaction as `worker_rate_changed`.

Events are the roadmap's list and nothing else; their payloads are ids, statuses and dates (§7). Phase 3 consumes none.

### 4.9 Ports and public surface

**Contracts with Phase 4**, defined by Operational:

| Contract | Implemented by | Shape |
|---|---|---|
| `operational.jobClosure` (`roles: ['ceo']`, so people only) | **Operational**; required by the Review Centre | `lockForClosure(uow, jobId)` → job; `unfinishedForJob(uow, jobId)` → `UnfinishedItem[]`; `shiftsInProgress(uow, jobId)` → `{ shiftId, workerId, startedAt }[]`, oldest first (1.1.5: the preview names what `close` would refuse); `close(uow, jobId, notes, acknowledged: UnfinishedItem[])`; `recordBlocked(uow, jobId, pendingCounts)` |
| `operational.pendingSubmissions` | Review Centre | `countForJob(uow, jobId)` → `{ timesheet, report, expense }`, items awaiting review; `lossesForJob(uow, jobId)` → `{ submissionId, type }[]`, the rejected and withdrawn ones not re-sent; `unacknowledgedSeriousIssues(uow, jobId)` → issue ids (`uuid[]`): severity `safety` or `critical`, status `open` (D-40). All three asked on **every** cancellation (UC3-23), under the job lock |
| `operational.shiftEnded` (`humanOnly`) | Review Centre | `onShiftEnded(uow, {shiftId, jobId, assignmentId, assignedAt, workerId, startedAt, endedAt, breakMinutes, notes, deviceId, offlineQueued, startReceivedAt, endReceivedAt, pmClosed, pmClosedBy, pmCloseReason, recordedBy, removedAt, rate, rateCurrency, rateSource, rateSetBy, lateAcceptance})` → `timesheetId`; `lateAcceptance` is `{ heldShiftId, acceptedBy, acceptedAt, confirmedOverlaps: uuid[] }` or `null` |
| `identity.archivedWork` (`humanOnly`, `ceo`; defined by Identity) | **Operational** | `describe(uow, userId)`, as Phase 2 §4.14 (below) |
| `identity.ceoReentry` (`humanOnly`, `ceo`; defined by Identity) | Identity | Required by Operational from job A6 (§4.15). `prepare(uow)` → `{ compare(req, { currentPassword?, code? }) }` → proof; `confirm(uow, proof)` |

- **Closure, in one unit (D-06's order).** (1) The Review Centre confirms its user with `lockAndConfirm`, then calls `lockForClosure`, which locks the job `NKU`, confirms `pending_closure` and no shift in progress, and returns it. It must be the unit's first lock on the job: taking `S` first and upgrading can deadlock. (2) It counts its own pending submissions. Intake needs the job `S`, so none can arrive now. It asks `unfinishedForJob`, adds its own kinds and its unacknowledged serious issues, and refuses what D-39 and D-40 refuse (Phase 4). (3) It calls `close`, which checks the state again under the same lock, or `recordBlocked`. A count made before `lockForClosure` would break invariant 29.
- **A blocked closure returns a result and commits.** It does not throw: that would roll back `job_closure_blocked`.
- **`UnfinishedItem`** (D-39) is `{ kind, id }`. Operational exports the one list of kinds, `UNFINISHED_KINDS` (a `const`), and derives the type and `close`'s parser from it; no other module keeps a list. Now: `rejected_submission`, `withdrawn_submission`, `issue`, `milestone`, `deliverable`, `rate_request`, `cancellation_request`. Phase 4a adds `asset_assignment` and Phase 5 `correction_request`, each in the commit that adds its port.
- **`unfinishedForJob`** gives this module's own kinds: milestones not `completed` and not removed; deliverables not `approved` and not removed; `pending` rate requests (both kinds) and cancellation requests with this `job_id`, blocked ones included. Ordered by the kind's place in the list, then id. A read: no lock and no state check beyond an unknown job (`404`). The closing unit calls it after `lockForClosure`, in a new statement. No new item can then appear, since adding or changing one takes the job lock; declining or withdrawing a request takes none, and only removes one.
- **`close`** takes every kind in the list, at most 5,000 items, each a known kind and a UUID (else refused as the built id parser refuses). It records them and checks nothing: the Review Centre compares. A job with more than 5,000 unfinished items cannot close until some are dealt with.
- **A long list spans several entries.** An audit value holds at most 64 KB (`platform/db/json-input.ts`). `job_closed` carries the first 500 items and `acknowledgedTotal`; the rest follow, in order, in `job_acknowledged_items` entries of at most 500 each, in the same unit, each naming the job and its `part` (from 2). `job_cancelled` does the same with its losses (job A8: the built command fails past about 1,600). The request limit stays 5,000.
- **A departure from Phase 0 §4.9**, whose example for this very case is a direct downward call to `transitionJobStatus`. The port adds the platform's people-and-CEO check and keeps the function off `index.ts` (accepted by the PM; wording recorded under D-06 in BACKEND_OPEN_DECISIONS). `registry/types.ts` describes a provided port as "defined elsewhere"; the start-up checks do not require that, but it is a use the platform has not had (OQ3-09).
- **No other way to `closed`.** `index.ts` exports no function that sets it, there is no route, and no general `transitionJobStatus`. `exposeClosurePort` is off by default (G3-95). Phase 4's registry test pins that only `review_centre` requires `operational.jobClosure`. This narrows the public surface SERVICE_ARCHITECTURE lists (OQ3-09).
- **Since December 28, 2026** (Phase 4 job M1c) Operational requires `operational.pendingSubmissions` and `operational.shiftEnded`, which the Review Centre provides; the placeholders are gone, every shift end returns a timesheet's id, and an acceptance of held hours still answers `503`. The closure port follows in Phase 4 part 4.4. The rest of this point is how it was before.
- **Before Phase 4 exists** none of the three is registered. The platform has `optionalPorts` and `ports.find`, but no module yet requires the closure port or provides the other two, so this phase does not use them. The use cases take the last two as arguments; Phase 3 passes "nothing pending", "no losses" (an empty list) and "no timesheet", which are true while no submission exists; the `shiftEnded` placeholder **refuses** a call with `lateAcceptance` (`503 APPROVAL_UNAVAILABLE`, nothing written), so held hours wait and nothing reads `accepted` without pay following. Phase 4 replaces them with the ports, adds the registrations, and its gate proves no placeholder remains. Shifts ended before then have no timesheet and never get one: **part 3.3 must not be used for real work before Phase 4** (OQ3-30).
- **The module is built by a factory**, `createOperationalModule({ pendingSubmissions?, shiftEnded?, exposeClosurePort? })`, exported from `index.ts` beside `operationalModule`, which is the factory with no argument: the two ports of the Review Centre and, from job A6, `identity.ceoReentry` required, `identity.archivedWork` provided (from part 3.2), and the closure port not provided. Tests pass fakes (a failing one included) and bind the closure port to a test-owned requirer (as Identity's factory does, Phase 2 §9.1).
- **A port's refusal** is the platform's `AppError` (exported by `server/platform`: status, code, message, `details`), thrown by the implementation. Operational catches and maps nothing: its router passes the error to the platform's error handler, and a mapper of the module's own passes an `AppError` through unchanged.
- **No amount in a refusal.** `message` and `details` of an `AppError` of this port, and the message of any other error it throws, hold no rate or value: the first reach the worker or PM who ended the shift, the second the log. Phase 4 has a gate row for it.
- **An acceptance has a timesheet.** A `null` answer to a call with `lateAcceptance` is an error and rolls the unit back.
- **`removedAt`** is when the assignment was removed, or `null`. `rateSetBy` is whoever set the rate used: the special rate of the job and worker if one is in force at the pricing moment (§4.6), else the base rate.
- **`lateAcceptance`** is set only when the CEO accepts held hours (§4.14); `heldShiftId` is the `shiftId`. With it, Phase 4 makes the timesheet **and approves it** as that CEO in the same unit, through its normal approval function, and the effects port makes the financial record. Operational creates no cost. The call may refuse, and Operational catches nothing: `409 OVERLAP_NOT_CONFIRMED` with `details.records: [{ submissionId, jobId, startedAt, endedAt }]` (an id of approved, overlapping hours is missing from `confirmedOverlaps`), `400` for a wrong one, `403 OWN_SUBMISSION` (a backstop: §4.14 refuses first), `503 APPROVAL_UNAVAILABLE` until Phase 5 exists, and from the production placeholder before Phase 4.
- **`shiftEnded` is called after the shift row is written** as `ended`, in the same unit, for a shift end, a completed record, a hand entry and a PM close: Phase 4's row has a foreign key to it.
- A failing hook fails the shift end: the shift stays in progress and the device retries; an acceptance leaves the record held. Hours are never ended without their timesheet.

**The reactivation prompt** (Phase 2 §4.14). It reads this module's tables only, takes no lock, and answers:

| Field | Content |
|---|---|
| `profile` | `{ type, classification, baseRate }` or `null`. `worker` if they have that profile (it carries the rate), else `pm` with both others `null` |
| `assignments` | Current assignments on jobs not `closed` or `cancelled`: `{ assignmentId, jobId, jobName, jobStatus, overrideRate }`; `jobName` is the job's title; `overrideRate` is the special rate of the job and worker in force, else `null` |
| `managedJobs` | Jobs not `closed` or `cancelled` naming them as PM: `{ jobId, name, status }` |
| `managedSites` | Sites not `archived` naming them: `{ siteId, name }` |
| `openShift` | `{ shiftId, startedAt }` or `null` |

Each list is a `PortList`: `{ items, truncated }`, at most 200. `jobStatus` and `status` are this module's status words, as text, so that the CEO sees a job that is completed and waiting to be closed. Phase 2 has both fields, in its port type and in `workAnswer`. An unknown id answers `null`s and empty lists. The registry sets `createIdentityModule({ requireArchivedWork: true })`.

**Public functions** (`index.ts`), each for the unit's company. None returns a rate, writes, or applies a scope: the caller decides who may see the answer.

| Function | Answer |
|---|---|
| `getShiftRecord(uow, shiftId)` | The port's fields except `rate`, `rateCurrency`; the rate's source and setter are those at the pricing moment (§4.6); `lateAcceptance` is `{ heldShiftId, acceptedBy, acceptedAt }` or `null` (the confirmed ids are not stored); `null` for an unknown id or another company's. An **open** shift is answered too: `endedAt`, `endReceivedAt`, `rateSource`, `rateSetBy` and `lateAcceptance` are `null`, as no rate is resolved before the end |
| `getJobContext(uow, jobId)` | `{ jobId, title, status, siteId, assignedPmId, completedAt }`; `null` for an unknown id or another company's |
| `getJobContexts(uow, jobIds)` | The same, for one page: at most 200 ids (more is refused, as a programming error). An unknown id, or another company's, is absent. One query, by the primary key |
| `lockJobForSubmission(uow, jobId)` | Takes `FOR SHARE`, returns the status; `null`, locking nothing, for an unknown id or another company's |
| `isJobManager(uow, jobId, userId)` | Whether the user is the job's PM now |
| `listManagedJobIds(uow, userId, statuses?)` | Ids of the jobs whose PM is the user **now**; with `statuses`, only those in one of them |
| `wasEverAssigned(uow, jobId, workerId)` | Any assignment of the worker on the job, removed ones included (index `(company_id, job_id, worker_id)`) |
| `getLastRemoval(uow, jobId, workerId)` | `{ removedAt, itemsUntil }` of the worker's most recent assignment on the job; `null` when one is current or there never was one (another company's job included). Same index |
| `getLimitLiftedAt(uow, userId)` | The `lifted_at` of the account's latest limit lift, or `null` (an id that is no user's included). Index `(company_id, user_id, lifted_at)` (D-41) |
| `getWorkerClassification(uow, workerId)` | For Phase 5. It reads the profile only: `employee`, `contractor`, or `null` with no worker profile (another company's id included). It answers **whatever the person's account status or role is now**: approved work of an archived person, or of someone back in another role, still has to be costed (D-23) |
| `lockSiteForUse(uow, siteId)` | Takes the site `FOR SHARE`; `{ siteId, status, assignedPmId }`; `null`, locking nothing, for an unknown id or another company's. Index: the primary key |
| `getSiteContexts(uow, siteIds)` | The same fields for one page, no lock; at most 200 ids (more is refused); unknown ids absent. Index: the primary key |
| `listOpenShifts(uow, { jobIds, workerIds })` | `{ shiftId, jobId, workerId }[]` of shifts in progress on any of those jobs or by any of those workers; at most 200 ids each. Index: `shifts_one_open_key`, which holds only the open shifts, so both filters read at most one row per working worker |

**`listManagedJobIds` and its bound.** Without `statuses` the list grows with the PM's whole history (index `(company_id, assigned_pm_id, scheduled_date, job_id)`). Hours and reports wait only on `scheduled`, `active` and `pending_closure` jobs; **late costs wait on `closed` and `cancelled` ones too** (D-35), so Phase 4's queue reads those rows by their late mark, not by this filter alone (Phase 4). With the three statuses the list is bounded by current work (index `(company_id, assigned_pm_id, status, job_id)`). History lists need the unfiltered form.

### 4.10 Lock order

**Order, never going back:** 1 the acting user (the Phase 2 port; this module locks **no other** user row) → 2 client → 3 site → 4 job → 5 worker profiles, ascending `user_id` → 6 assignment → 7 shift, held record, request, milestone or deliverable.

`NKU` is `FOR NO KEY UPDATE`; `S` is `FOR SHARE`. A foreign key's own `KEY SHARE` lock does not conflict with `NKU`, so inserting a child does **not** wait for a cancel or an archive. **Every insert locks its parent explicitly.**

| Path | Locks after the acting user |
|---|---|
| Create site | client S |
| Client edit, status | client NKU |
| Edit, status, PM, archive of a site; its contacts | site NKU |
| Create job | client S, site S |
| Job edit, status change, PM change, closure, cancellation | job NKU |
| Assign, remove | job NKU, worker NKU, then assignment |
| Change dates, reopen | job NKU, every assigned worker NKU |
| Shift start; completed or hand record | job S or NKU (below), worker NKU; then the key |
| Shift end, PM close | job S, worker S, shift NKU |
| Special rate | job S, worker NKU |
| Ask for a rate; approve it | job S, worker NKU, then (approve) the request NKU |
| Ask to cancel a job | job NKU |
| Approve a cancellation | job NKU, request NKU, then as UC3-23 |
| Decline or withdraw a request | the request NKU |
| Accept held hours | job S, worker NKU, held record NKU; the shift row; then the port |
| Decline held hours | worker NKU, held record NKU |
| Base rate, classification, worker label | worker NKU |
| PM profile label | insert if absent, then the PM profile row NKU |
| Milestone, deliverable | job S; to edit or remove, then the row NKU |
| Phase 4 submission intake | job S |
| Lift an account's limits (§4.15) | nothing more: the target's row is not locked |
| Another module's use of a site (`lockSiteForUse`) | site S, before any job lock |

**Job lock of a start or record.** Read the job's status without a lock. `closed` or `cancelled` (final, §4.2): take `S`. `active` or `pending_closure`: take `S`, then check the status again. Otherwise take `NKU`, which first activation needs; a job found `closed` or `cancelled` after the lock keeps that lock and the record is held. **A lock is never upgraded.** `S` is safe there because no transition leads from either status back to `scheduled`. So a crew starting on an active job does not queue on the job.

A path that knows only a shift or assignment id reads it without a lock to find the job (that column never changes), locks in order, then reads it again. Checks that depend on other rows (conflicts, open jobs on a site, open shifts) run in a new statement after the locks.

| Pair | Outcome |
|---|---|
| Accept against decline, or two accepts of one record | Serialise at the held record; one wins, the other sees it decided |
| A request decided twice, or withdrawn while decided | Serialise at the request |
| Two workers send one shift id, one to an open and one to a finished job | The `shift_keys` primary key: the second finds the id used |
| Two PMs schedule one worker, or one changes dates while another assigns | Serialise at the worker profile; the second sees the conflict |
| Shift started twice (one or two devices) | Serialise at the worker profile; same id answers the stored shift, another id `SHIFT_ALREADY_OPEN`; the index is the net |
| Job cancelled while a shift starts | Job lock. Cancel first: start refused. Start first: the job is `active`, so a PM's cancel is refused and the CEO's waits for the shift to end |
| Job cancelled while a correction is sent | Job lock: intake holds `S`, cancel `NKU`. Correction first: it is pending, so the cancel is refused. Cancel first: the correction is `JOB_NOT_OPEN`, except an expense, which waits as a late cost (D-35) |
| A serious issue sent while a job is cancelled | Job lock: issue intake holds `S`. Issue first: the cancel is refused (`ISSUE_UNACKNOWLEDGED`); cancel first: the issue is refused. Whatever raises a severity or reopens an issue must hold the job lock (Phase 4) |
| A limit lifted while the account sends | No common lock. A lift committed before the count statement is seen; one committed after it is not, and the phone sends again |
| Site archived or inactivated while a job opens on it | Site lock: the job is refused, or the archive is |
| Site archived while another module puts something on it | Site lock: the module reads `archived`, or the archive waits for it |
| Closure against a late shift or submission | Job lock |
| Worker removed while their shift starts | Job lock. Removal first: a start is refused, a completed record is still accepted against the ended assignment. Start first: removal is refused |
| Two workers' first starts on one `scheduled` job | Job `NKU`: the second waits, then finds the job `active` |
| A crew starts on an `active` job | All take job `S`; none waits for another. Closure and cancellation still wait for them |
| PM changed while the old PM acts | Job lock; scope is checked after it |
| Account archived, or its role changed, while a command names it: assignment; job or site PM (UC3-04, 07, 17, 24); profile (UC3-12) | Not locked (a second user row would break Phase 2's order), so the command may succeed. A job or site PM is found by `managerUnavailable` (§5.7). An assignment shows `archived`, or stays as after any role change (§4.12); a stray profile does no harm, since assigning checks the role. A person removes what is wrong; after a cancelled invitation nothing resumes. Accepted |

**Inside an acceptance** the port takes Phase 4's lock on the worker's time after the shift row is written. No path that holds it waits for a row of this module, so there is no cycle.

**A right read is not locked.** The change right on a client may rest on a site that is reassigned while the PM's unit runs. A reassignment committed before the unit reads the right refuses the PM; one committed after it does not undo the command, as if the PM came first. Accepted.

**Statements per command (estimates, not measured):** a shift start about 11, plus one count for the record limit (a hand entry too); a first activation about 14; an assignment about 11, plus one audit entry per clash.

### 4.11 Creating twice

A double click or a lost reply must not make two of anything.

| Create | Recognised by |
|---|---|
| Client, site, contact, job, milestone, deliverable | An id the caller makes (UUID), with `company_id` |
| Shift, held record | `shift_id` (§4.6) |
| Request | An id the caller makes; same requester and same kind, job and worker is a repeat, as below |
| Limit lift | An id the caller makes; the same `lifted_by` and `user_id` is a repeat |
| Assignment | A current assignment of that worker to that job |
| Worker profile | The user id (the PM profile label is a plain set: the same value writes nothing) |
| Rate, status change | The value already in force |

**For a caller-made id:** the same id, the same `created_by` and the same parent that never changes (client of a site; client and site of a job; site of a contact; job of a milestone or deliverable; kind, job and worker of a request) is a repeat: the **current** row is returned with `200` and nothing is written, whatever the creator may now change (every CEO and PM sees the row, D-25). Anything else is `409 ID_IN_USE`. The other fields are not compared, because the row may have been edited since, and a stored fingerprint of the request would keep a trace of erased personal data. A profile follows the same rule with the user id (`409 PROFILE_EXISTS`), **except that the classification and base rate sent must equal those now held**: otherwise `409 PROFILE_EXISTS`, so that a CEO re-entering a returner's details is never answered `200` with the old ones. Use UC3-13 and UC3-14.

**Order inside the unit, for a caller-made id:** (1) authority; (2) locks; (3) read by id in a new statement; if found, the rule above; (4) only for a new row: the parent exists (`404`), the actor's right on it (`403`: for a site, the change right on the client; for a job, may open one at the site; for a contact, milestone or deliverable, the change right on the site or job), then its state: for a site, the client `active`; for a job, the site and the client `active`; for a contact, the site not `archived`; for a milestone or deliverable, the job open; for a request, the refusals of §4.13; (5) `INSERT … ON CONFLICT DO NOTHING`; (6) if nothing was inserted, read again in a new statement and apply (3). A unique violation would abort the unit, and there are no savepoints. Audit and events are written only when a row was inserted.

### 4.12 Archived people and current work (D-23)

**Archiving only stops sign-in.** This module registers **no subscriber**, for `UserDeactivated`, `UserReactivated` or anything else, and no row of it changes when a person is archived or reactivated: assignments, rates, profiles, job and site PMs, shifts and schedule stay. Only a person's command changes them.

**Who carries the work on.**

| Archived person | What happens |
|---|---|
| A job's PM | The job is unchanged. Every PM sees it; only the **CEO** can change it until another PM is named (UC3-24, while it is open), who then does all a PM may. A site's PM is changed the same way (UC3-07). The CEO finds both with the `managerUnavailable` filter (§5.7) |
| A job's only worker | The CEO or PM assigns another and may then remove the first (a `scheduled` job keeps at least one, `LAST_WORKER`). Hours they did are entered by hand. A job may be **scheduled** with only an archived worker; the crew entry shows `archived: true`, and there is no separate filter |
| A worker with held hours or a rate request about them | The CEO accepts or declines the hours as for anyone. The request is blocked (§4.13) |
| A worker with an open shift | It stays open until the PM or CEO closes it (not their own: `OWN_PAY`). Until then the job cannot reach pending closure |

**How they are shown.** `getDisplayNames` keeps the name; `getUserContexts` gives the status, in calls of at most 200. Every person in a view carries `archived` (status `deactivated`): job and site PM, crew, assignment, shift, clash and the worker list. The pickers never offer them (`listActiveUsers`); a command naming them for a **new** assignment or PM is refused. A name already on a job is not.

**Current work** is read from the job and the assignment, never from the person's status:

| Term | Rule |
|---|---|
| Open (current) work | `removed_at` is null and the job is `scheduled` or `active` |
| Calendar (`/schedule`, `/workers/me/jobs`) | Jobs `scheduled`, `active` or `pending_closure` (for a worker, with `removed_at` null) whose job dates overlap `[from, to]`, **and, when today is in `[from, to]`, every overdue job**. One entry per job. "Today" is `from = to =` today |
| Overdue | `scheduled` or `active`, and `coalesce(scheduled_end_date, scheduled_date)` before today. The entry carries `overdue: true` |
| Today | The date in `Europe/London`, as Phase 5 §4.9 takes it |
| Finished | `pending_closure` stays in the calendar, on its own dates only, **shown as completed, not current**. `closed` and `cancelled` are not returned. A job on the grace list (Q3-25) is not current work and never in a calendar |

So after a reactivation: jobs closed or cancelled meanwhile, removed assignments and dates outside the window (an overdue open job apart, below) are not current; open work is there, once; work completed meanwhile is there only on its dates, as completed.

**An open job past its end date stays in today's work** until it is declared complete, its dates are moved, it is cancelled or, for a worker, their assignment is removed. It is not finished (D-23), and a worker who still has work there must see it and clock in. A `scheduled` job that never started is treated the same: it is equally open, and hiding it would let planned work vanish unnoticed. `pending_closure`, `closed` and `cancelled` are never overdue. It is added for today only, not for each date after its end. A job with no end date is a one-day job: it shows on `scheduled_date` and is overdue from the next day. Overdue changes no date, so conflicts still go by the job's dates.

The two queries (Q3-13, Q3-15) read the overdue jobs as a second bounded branch, joined to the date window's by `UNION`, under the same paging and order; the indexes of §3.6 and §3.7 serve it (open jobs by status, current assignments by worker), so none is added. **Company and scope are conditions of each branch.**

**The calendar shows today's crew** (current assignments), not who worked on past dates: that is the shift history (Q3-12, Q3-17).

*My shifts* is history, not current work; a shift still open shows as `in_progress`.

**Another role, by reactivation or a live role change** (UC2-12). Nothing moves and nothing changes by itself. Worker made PM: the assignments stay and show in crews, but worker routes answer `403`, so the job's PM or the CEO ends an open shift or enters the hours, exactly as for an archived person, and removes what is no longer wanted. Made a worker again, they upload what is still queued under §4.6: an end for a shift closed meanwhile is `SHIFT_ALREADY_ENDED`. PM made worker: jobs and sites still name them, management routes refuse them, `managerUnavailable` lists them, and the CEO names another PM; callers of `listManagedJobIds` check the role.

The reactivation prompt (§4.9) lists what is still connected, each job with its status: current assignments on jobs not `closed` or `cancelled` (`draft` ones are not yet visible to the worker), managed jobs and sites, and an open shift.

### 4.13 Requests to the CEO (D-26, D-30)

A PM asks; only the CEO decides. A request changes nothing until approved, and nothing about it happens by itself.

| | Rate request | Cancellation request |
|---|---|---|
| Asked by | A PM, for a job they may change | The same |
| About | `kind` `normal` or `special`; a worker **currently assigned** to the job; the amount; an optional note | The job; a reason, required |
| Refused when asked, in this order | Their own pay (`403 OWN_PAY`, right after the change right on the job); job `closed` or `cancelled` (`422 JOB_NOT_OPEN`); an unknown worker (`404`); no current assignment (`422 NOT_ASSIGNED`); one of theirs already pending (`409 REQUEST_PENDING`) | `closed` or `cancelled` (`JOB_NOT_OPEN`); `pending_closure` (`422 INVALID_TRANSITION`); the PM may cancel it alone, being `draft` or `scheduled` with no present loss (`422 REQUEST_NOT_NEEDED`); one of theirs pending for the job (`REQUEST_PENDING`) |

**The amount is never compared with a rate in force** when asked, so an answer to the PM tells nothing about one. A PM reads only their own requests, which show the asked amount and the decision, never a rate.

**Limits.** One account may make 50 requests in 24 hours and 100 in 7 days, both kinds together, by `requested_at`, whatever became of them, counting only those made after the account's latest limit lift (D-41). Over: `429 REQUEST_LIMIT`, with `Retry-After`, `details.retryAfterSeconds` and the `WARN` line as for `SHIFT_LIMIT` (§4.6). Checked for a new id only, after every other check, in a new statement after the locks; the acting user's row lock makes two requests of one account run in turn.

**A requester who becomes CEO** may decide their own request, except about their own pay: as CEO they could set the rate or cancel the job directly, and a company may have one CEO. The history shows both names.

**States:** `pending` → `approved` or `declined` (CEO), or `withdrawn` (the requester). A repeat of the same decision by the same person answers `200` with the row, before any other check; any other decision on a decided request is `409 REQUEST_NOT_PENDING`. A decision is checked in this order: the same decision repeated, not pending, own pay, blocker, `RATE_CHANGED`.

**Blocked.** Computed when read, stored nowhere, for `pending` requests only, a page at a time by set queries, never one per request; the first that applies:

| `blocker` | When | Applies to |
|---|---|---|
| `job_closed`, `job_cancelled` | The job's status | Both |
| `job_pending_closure` | Same | Cancellation (a rate may still be set) |
| `requester_inactive` | The requester's account is not `active`, or their role is now `worker` | Both |
| `requester_not_manager` | They are no longer the job's PM (a CEO's name on the job included) | Both |
| `worker_removed` | No current assignment on the job | Rate |
| `worker_archived` | The worker is deactivated | Rate |

Approving a blocked request is `409 REQUEST_BLOCKED` (`details.blocker`); it can only be declined or withdrawn. The requester's status is read without a lock: a change at the same instant as the approval may be missed, and the CEO is the one deciding.

**Approving a rate** (one unit). The CEO sends what they saw: `normalRateId`, the normal rate row in force, and for a special request `specialRateRowId`, the latest row of the job and worker, a removal included, or `null`. If either differs now: `409 RATE_CHANGED`. Then a rate row is written with the CEO as `set_by`, **in force from that moment**, with its own audit entry (`worker_rate_changed` or `job_assignment_rate_changed`), and the request becomes `approved`, linked to the row. An amount already in force writes no rate row and links the one found; the requester sees no difference. A special request where only the normal rate equals the amount still writes a special row (§3.5). Not the CEO's own pay (`OWN_PAY`, decline too).

**Approving a cancellation** (one unit) runs UC3-23 as that CEO, with the CEO's `reason` if one is sent, else the request's: everything is checked again under the job lock, and the CEO sends `acknowledgedLosses` for **the losses present now**. Another PM's pending request for the job (the manager changed) stays, blocked as `job_cancelled`. A refusal (`SHIFT_IN_PROGRESS`, `PENDING_SUBMISSIONS`, `ISSUE_UNACKNOWLEDGED`, `UNRESOLVED_LOSSES`) writes nothing and the request stays pending.

Asking for a cancellation is not refused for an unacknowledged issue, and `REQUEST_NOT_NEEDED` still holds: the PM can acknowledge it and cancel (own).

The CEO may still set a rate or cancel a job directly. A request then stays as it is, or shows as blocked. Before Phase 7 nobody is notified.

### 4.14 Late hours (D-27)

**Held.** A completed record or hand entry for a `closed` or `cancelled` job that passes §4.6 is stored in `held_shifts`, `held`, and answered `201`. It is no shift: it is in no crew, open-shift or shift list of the job. Audit `late_hours_held`; no event; nothing is sent to Phase 4. Only hours are held: every other write on the job stays refused.

**Who sees it.** The worker: in *My shifts*, marked `held`, `accepted` or `declined`; for `declined` only, with the CEO's reason (`lateDecisionReason`), as a rejection comes with its reason; no reason of an acceptance and no money; an accepted record appears once, as the shift. Every PM: the record, as they see shifts, without rate, value or a decision's reason. The CEO: also what `HeldRecordDetail` adds (§6.3).

**Accept or decline** (CEO only, a reason required for both, kept on the row). Not their own hours (`403 OWN_PAY`); hours they typed for another, yes. An archived or removed worker's hours are decided like any other. The same decision by the same person again answers `200`; another decision is `409 ALREADY_DECIDED`, checked before anything else about the record; own pay comes next.

**Accept, one unit**, in this order: confirm the CEO (`lockAndConfirm(['ceo'])`); lock the job `S`, the worker profile `NKU`, the record `NKU`; read it again; take the time once from the database clock, used both as `acceptedAt` and as `decided_at`; write the `ended` shift (its key exists already); call `shiftEnded` with `lateAcceptance` (§4.9); mark the record `accepted`. Any failure, the port's included, rolls back all of it. Before Phase 4 the production placeholder answers `503 APPROVAL_UNAVAILABLE`: nothing is written and the record stays `held`. The shift has the record's values; `recorded_by` is unchanged; for a hand entry `pm_closed` with that person and `entry_reason`; both receipt times are `received_at`, copied inside SQL and never through a JavaScript `Date`. **The job row does not change** and nothing is activated; the trigger on `shifts` allows this insert and no other on such a job (§3.12).

Audit at acceptance, by the CEO as actor, each entry with `metadata.recordedBy`, who typed the hours: `late_hours_accepted`, and the entries of the path in §4.2 (completed record: `shift_started`, `shift_ended_timesheet_created`; hand entry: `shift_recorded_manually`, `shift_ended_timesheet_created`). Event `ShiftEnded` only. A decline writes `late_hours_declined` and nothing else.

### 4.15 The CEO lifts an account's limits (D-41)

One lift covers **every** limit of one account, in both modules: shift records and hand entries (§4.6), requests (§4.13), and Phase 4's. Rows stored before it no longer count; the limits go on. Any account of the company, the CEO's own and an archived one included.

**The counts filter in SQL.** Each of the three reads (shift and held times in one, rate requests, cancellation requests) adds `> coalesce((SELECT max(lifted_at) FROM operational.limit_lifts WHERE company_id = … AND user_id = …), '-infinity')`. The time is never carried through JavaScript: a `Date` holds milliseconds and the columns microseconds, so a row stored in the lift's millisecond would be counted wrongly. `getLimitLiftedAt` is for other modules and answers a `Date`, cut to the millisecond: a row stored less than a millisecond before the lift may still count there, and none stored after it is missed. That is accepted (Phase 4 §4.15).

**Route** `POST /limit-lifts`, `ceo` only (another role: `403` before anything). Body, strict: `liftId`, `userId` (UUIDs), `currentPassword?` (1 to 256), `code?` (at most 32). Both are optional in the schema so that a missing one is Identity's `403`, not a `400`. The use case copies both before `compare`, which drops them from `req.body`, and keeps no other copy. Answer: `LimitLift` = `{ liftId, userId, liftedBy (PersonRef), liftedAt }`, `201`, or `200` for a repeat.

**Order** (Phase 5 §4.15): (1) a short unit: `lockAndConfirm(['ceo'])`; a lift of this `liftId` answers at once if it is a repeat, **with no password or code**, else `409 ID_IN_USE`; the target is a user of the company, in any status (`getUserContext`, else `404`); `prepare`. (2) `compare`, with no unit open. (3) The writing unit: `lockAndConfirm`; `confirm`; the repeat check again; `INSERT … ON CONFLICT DO NOTHING`; the audit entry `submission_limit_lifted`. A failed check writes no lift and no entry. No event.

**Refusals** of the check carry the status, code and sentence of Identity's routes (its §4.12): `403 PASSWORD_REQUIRED`, `CODE_REQUIRED`, `PASSWORD_INCORRECT`, `CODE_INCORRECT`, `RECOVERY_WAIT`; `429 TOO_MANY_ATTEMPTS`, `TWO_FACTOR_LOCKED`, with `Retry-After`. A recovery code is not accepted. Never `401` or `500`. Passwords count on the `reentry` count, so five wrong ones block these checks and never sign-in. Neither value is stored, logged, audited or put in an event.

**The port** is Phase 5 §4.15's, built in job A1: `CeoReentry { prepare(uow): Promise<PreparedReentry>; confirm(uow, proof): Promise<void> }`, `PreparedReentry { compare(req, { currentPassword?, code? }): Promise<ReentryProof> }`. Identity binds it only with `createIdentityModule({ provideCeoReentry: true })`, off by default. Operational takes the port **only while building its router**: the worker process builds the binding and never calls it.

---

## 5. USE CASES

**Common rules.** One use case is one Unit of Work. A failed check writes nothing. Every command runs: (1) `lockAndConfirm(uow, roles)`, with the roles of the "Who" column; (2) the locks of §4.10, in order; (3) **the row**, read after the locks: unknown `404`; then **the change right** (§4.3), else `403`; then the own-pay refusal where §4.5 names one; (4) "already in that state"; (5) state checks. A decision on a request or a held record follows the order of §4.13 or §4.14 instead of (3) to (5). **For a child** (contact, assignment, shift, milestone, deliverable), step (3) is: parent unknown `404`; no change right on the parent `403`; then the child, unknown or not under it, `404`. **A create with a caller-made id (client, site, contact, job, milestone, deliverable, request) follows §4.11 instead of (3) to (5).** An assignment follows (3) to (5) on its job, so the change right comes before "already assigned"; a worker profile follows its rule in §4.11 (CEO only). (6) the write, then audit and events (§4.2, §7, §8). Phase 2's refusal from `lockAndConfirm` poisons the unit, so no use case catches it. **The worker's shift commands (UC3-29 to 31) replace steps (3) to (5) with the order of §4.6.** PM close and hand entry keep step (3).

**How a use case gets the port.** Ports reach only a module's factories. `createOperationalModule` declares `requiresPorts: [userAuthorityPort]`; while the routers are built, `dependencies.ts` takes `deps.ports.get(userAuthorityPort)` and builds the use cases with it and, for the files of §4.4 only, the rate repository; the routers in `api/` receive them built. `getShiftRecord` and the reactivation view have no router (§4.4). **The port is a required argument of every command**, so no path writes without it. No command is exported on `index.ts`.

Queries run in one unit, take no lock and write nothing. They rely on the request's token check (Phase 2), take a scope value from `access-policy.ts` (§4.3), and use the response type of the caller's role. A CEO's and a PM's queries return the same rows (D-25).

### 5.1 Clients, sites and contacts

| ID | Use case | Who | Locks | Checks after the locks |
|---|---|---|---|---|
| UC3-01 | Create client | CEO, PM | — | §4.11 |
| UC3-02 | Edit client | CEO, PM | client NKU | An `inactive` client can be edited. A changed billing address keeps the old one (§3.3) |
| UC3-03 | Set client status | CEO, PM | client NKU | — |
| UC3-04 | Create site | CEO, PM | client S | Client `active`; for a PM, the change right on the client. For a PM, `assignedPmId` omitted or their own stores themselves; `null` or another id is `403`, before any row is read; a CEO may name a `pm` or `ceo` user who is not deactivated, or none |
| UC3-05 | Edit site | CEO, PM | site NKU | Not archived. A changed address keeps the old one (§3.3) |
| UC3-06 | Set site status | CEO, PM | site NKU | Not archived |
| UC3-07 | Change site PM | CEO | site NKU | Not archived; new PM eligible as in UC3-04 |
| UC3-08 | Archive site | CEO | site NKU | No job in `draft`, `scheduled`, `active`, `pending_closure` |
| UC3-09 | Add contact | CEO, PM | site NKU | Not archived |
| UC3-10 | Edit contact | CEO, PM | site NKU | Same; contact not removed |
| UC3-11 | Remove contact | CEO, PM | site NKU | Same; a removed contact answers as it is |

UC3-05 and 09 to 11 write `site_updated`: names of changed fields, site type previous and new, and `contactId` for a contact (§4.8).

### 5.2 Worker and PM profiles, base rates

| ID | Use case | Who | Locks | Checks after the locks | Writes |
|---|---|---|---|---|---|
| UC3-12 | Create worker profile with classification and base rate | CEO | — (the insert is the arbiter) | `getUserContext`: role `worker`, not deactivated | Profile and first rate row together |
| UC3-13 | Change classification | CEO | worker NKU | Profile exists; not the actor's own | `worker_classification_changed` |
| UC3-14 | Set base rate | CEO | worker NKU | Not the actor's own; differs from the rate in force | A new `worker_rates` row |
| UC3-15 | Edit worker label | CEO | worker NKU | — | `worker_profile_updated` |
| UC3-16 | Set PM profile label (creates it the first time) | CEO | the PM profile: `INSERT … ON CONFLICT DO NOTHING`, then its row NKU and update | User has role `pm` or `ceo`. A plain set: the same label writes nothing | `pm_profile_updated` |

### 5.3 Jobs

All take the job `NKU` unless stated. "Open" means not `closed` or `cancelled`.

| ID | Use case | Who | Locks | Checks after the locks |
|---|---|---|---|---|
| UC3-17 | Create job | CEO, PM | client S, site S | In this order: the site is the client's (`404`); for a PM, one where they may open a job (§4.3); site and client `active`; the assigned PM eligible; range ≤ 1,096 days |
| UC3-18 | Edit title, description | CEO, PM | job | Open |
| UC3-19 | Change dates | CEO, PM | job, every assigned worker NKU | `draft`, `scheduled`, `active`; end ≥ start; range ≤ 1,096 days; conflicts (§4.5) |
| UC3-20 | Schedule | CEO, PM | job | `draft`; at least one current assignment |
| UC3-21 | Declare pending closure | CEO, PM | job | `active`; no shift in progress |
| UC3-22 | Reopen (with `overrideConflicts`) | CEO, PM | job, every assigned worker NKU | `pending_closure`; conflicts (§4.5) |
| UC3-23 | Cancel | CEO, PM (`active`, or with losses: CEO; a PM asks, §4.13) | job | A PM on an `active` job is `403 FORBIDDEN` before anything about its state. §4.2. No shift in progress. From `active`: a reason. From any status: every count of `pendingSubmissions.countForJob` is zero (`422 PENDING_SUBMISSIONS`); `unacknowledgedSeriousIssues` is empty (`422 ISSUE_UNACKNOWLEDGED`, `details.issueIds`; D-40). Then, under the same lock, for a PM any loss at all is `403 FORBIDDEN`; for the CEO every item of `lossesForJob` must be in `acknowledgedLosses`, else `409 UNRESOLVED_LOSSES` and nothing is written; an id that is no present loss is ignored. The role is checked against the status read under the lock |
| UC3-24 | Change PM | CEO | job | Open; new PM eligible |
| UC3-25 | Assign worker (with `overrideConflicts`) | CEO, PM | job, worker NKU, assignment | §4.5 |
| UC3-26 | Remove worker | CEO, PM | job, worker NKU, assignment | Open; no shift in progress on this job; not the last worker of a `scheduled` job. Optional `graceDays` (§4.5) |
| UC3-27 | Set or remove the special rate | CEO | job S, worker NKU | Open; current assignment; not the actor's own. No row if the special rate itself does not change (§3.5) |

### 5.4 Closure (no route in this module)

UC3-28 is the methods of `operational.jobClosure` (§4.9), run inside the **Review Centre's** unit:

| Method | Does |
|---|---|
| `lockForClosure(uow, jobId)` | Locks the job `NKU`. Unknown: `404`. Not `pending_closure`: refused. A shift in progress: refused. Returns the job context |
| `unfinishedForJob(uow, jobId)` | A read (§4.9): the unfinished milestones, deliverables and pending requests |
| `shiftsInProgress(uow, jobId)` | A read: the job's shifts without an end, oldest first |
| `close(uow, jobId, notes, acknowledged)` | Under the same lock: state checked again; sets `closed`, `closed_at`, `closed_by`, `closure_notes`; `job_closed` (with the items given, possibly none; past 500 the rest in `job_acknowledged_items`, §4.9), `JobClosed`. Operational records them and checks nothing: Phase 4 compares under this lock. A `closed` or `cancelled` job, so a second call: `JOB_NOT_OPEN` |
| `recordBlocked(uow, jobId, counts)` | `job_closure_blocked` with the counts; changes no row |

`close` and `recordBlocked` **take the job lock and check the state and open shifts again themselves**, so neither depends on having been preceded. No note is kept between calls: each port call gets a new view of the unit (`adoptUnit`). That the pending count is made after `lockForClosure` is Phase 4's obligation.

### 5.5 Shifts

| ID | Use case | Who | Locks | Notes |
|---|---|---|---|---|
| UC3-29 | Start | Worker (own) | job (§4.10), worker NKU | §4.6, the record limit included |
| UC3-30 | End | Worker (own) | job S, worker S, shift NKU | Calls `shiftEnded` in the same unit |
| UC3-31 | Completed record | Worker (own) | job (§4.10), worker NKU, shift if it exists | §4.6, the record limit included; an open shift with this id is ended (UC3-30's writes); on a finished job it is held (§4.14) |
| UC3-32 | PM close | CEO, PM of the job | job S, worker S, shift NKU | `ended_at` and reason; sets `pm_closed`; not the actor's own shift. A repeat is the same only if end, break and reason all match; otherwise `409 SHIFT_ALREADY_ENDED` |
| UC3-33 | Hand entry | CEO, PM of the job | job (§4.10), worker NKU | As UC3-31, with a reason and `pm_closed`, and `offline_queued = false`; `recorded_by` is the actor. Not for the actor themselves; an archived worker is allowed; the hand-entry limit of §4.6; on a finished job it is held (§4.14). An id in use is a repeat when `recorded_by`, job, worker, `started_at`, `ended_at` and `break_minutes` match, and `409 SHIFT_KEY_REUSED` otherwise; never the end path |

### 5.6 Milestones and deliverables (part 3.4)

UC3-34 to 36 add, edit (status included) and remove a milestone; UC3-37 to 39 the same for a deliverable. CEO or PM; job `S`, then the row `NKU` to edit or remove; job open. A removed row is not edited again. `completed_date` and `issued_date` are given by the caller, not derived.

### 5.7 Queries

| ID | Query | Who |
|---|---|---|
| Q3-01, 02 | List clients; one client | CEO, PM |
| Q3-03, 04 | List sites; one site with contacts | CEO, PM |
| Q3-05, 06 | List workers; one worker | CEO, PM |
| Q3-07 | Assignable workers (id, name, label) | CEO, PM |
| Q3-08 | Project managers (id, name, label) | CEO, PM |
| Q3-09, 10 | List jobs; one job | CEO, PM |
| Q3-11 | Assignments of a job, with the special rate | CEO, PM |
| Q3-12 | Shifts of a job | CEO, PM |
| Q3-13 | Schedule between two dates | CEO, PM |
| Q3-14 | Milestones and deliverables of a job | CEO, PM |
| Q3-15, 16 | My jobs; one of my jobs | Worker |
| Q3-17 | My shifts | Worker |
| Q3-18 | My profile (label only) | Worker |
| Q3-19, 20 | Previous addresses of a client; of a site | CEO, PM |
| Q3-21, 22 | Rate requests, list and one; cancellation requests, the same | CEO; PM (own only) |
| Q3-23, 24 | Held records, list and one | CEO, PM |
| Q3-25 | My grace jobs: `scheduled`, `active` and `pending_closure` jobs where the caller holds no current assignment and their **latest** removal's `items_until` is later than the database clock. Their own rows only. It drops a job once it is `closed` or `cancelled`, although a late cost is still accepted there until `itemsUntil` (the phone may still hold it) | Worker |

Names come from `getDisplayNames` and `archived` from `getUserContexts`, each called once per page (in blocks of 200).

**Q3-07 and Q3-08** page over `listActiveUsers` (§1.5): roles `worker`, and `pm` with `ceo`. They ask for exactly `limit`. A full page gives a `nextCursor` holding the last user id **scanned**; a shorter one is the last. The profiles of the page are then fetched in one query. Q3-07 keeps only users with a worker profile, so **a page may hold fewer than `limit`, even none, and only `nextCursor` says whether there is more** (`hasMore` follows it; `buildPage` is not used). Q3-08 keeps everyone; the label may be `null`. Q3-08 is open to a PM because SITE_DOMAIN lets the creator name another PM. An `invited` worker can be assigned (§4.5) but is not offered by Q3-07.

**Jobs and sites without an active manager** (CEO only). `managerUnavailable=true` on Q3-09 keeps jobs not `closed` or `cancelled`, and on Q3-03 sites not `archived`, whose assigned PM is not `active` (deactivated, or `invited`: reactivated but with no password yet) or no longer has role `pm` or `ceo`. A site with no PM named is not included. The distinct PM ids of those rows are read, checked with `getUserContexts` in blocks of 200, and the list query is filtered by the ones that fail, so paging stays in the database. It combines with the other filters. No notification.

**Management reads return removed contacts, assignments, milestones and deliverables with their `removedAt`; a worker's views leave them out.** My jobs (Q3-15) uses `from` and `to` as the schedule does, with the same 62-day limit and bounded query.

### 5.8 Requests and late hours

| ID | Use case | Who | Rules |
|---|---|---|---|
| UC3-40 | Ask for a rate | PM | §4.13 |
| UC3-41 | Ask to cancel a job | PM | §4.13 |
| UC3-42 | Approve or decline a request | CEO | §4.13 |
| UC3-43 | Withdraw a request | Its requester | §4.13 |
| UC3-44 | Accept held hours | CEO | §4.14 |
| UC3-45 | Decline held hours | CEO | §4.14 |
| UC3-46 | Lift an account's limits | CEO | §4.15 |

---

## 6. API

Under `/api/v1`, platform token and tenant check as built. Namespaces (Phase 0 §4.8): `/clients`, `/sites`, `/workers`, `/jobs`, `/schedule`, `/rate-requests`, `/cancellation-requests`, `/held-hours`, `/limit-lifts`. No portal route, no public route.

**Rules for every route.**
- Every `:param` is `z.string().uuid()`, caller-made ids included. Literal paths are registered before `/:userId`.
- Bodies and queries are strict Zod objects: an unknown key is `400`. No money, name or free text goes in a path or query.
- A role not listed gets `403`, decided before any row is read. An unknown id, another company's, or another PM's request gets `404`. A write on a row a PM sees and may not change gets `403`, after the row is read (§4.3); so do `OWN_PAY`, and a PM who cancels an `active` job or a job with losses.
- `201` for a row made, `200` for a repeat (§4.11). Removal is a `POST …/remove`: there is no `DELETE`.
- Lists use the Phase 1 pagination helper (`cursor`, `limit`) with the orders of §6.5. No free-text search.
- In a `PATCH`, an omitted field is unchanged and `null` clears it; `null` for a required field is `400`. Latitude and longitude are sent together, and `address` is sent whole. `/dates` requires both fields; `scheduledEndDate` may be `null`.
- Every response passes a strict output schema for the caller's role.

### 6.1 Management routes (CEO, PM)

"CEO" marks a CEO-only route.

| Route | Use case or query | Body or query |
|---|---|---|
| `GET /clients`, `GET /clients/:clientId` | Q3-01, 02 | `status`; `mayChange` comes in the view |
| `POST /clients` | UC3-01 | `clientId, name, email?, phone?, billingAddress?, paymentTermsDays?` |
| `PATCH /clients/:clientId` | UC3-02 | any of the above but `clientId` |
| `POST /clients/:clientId/status` | UC3-03 | `status` |
| `GET /clients/:clientId/previous-addresses` | Q3-19 | paged |
| `GET /sites`, `GET /sites/:siteId` | Q3-03, 04 | `clientId`, `status`, `assignedPmId`, `managerUnavailable` (CEO only, else `403`; list only) |
| `POST /sites` | UC3-04 | `siteId, clientId, name, address{street,city,postcode,country}, siteType, assignedPmId?, accessNotes?, latitude?, longitude?` |
| `PATCH /sites/:siteId` | UC3-05 | any of the above but `siteId`, `clientId`, `assignedPmId` |
| `POST /sites/:siteId/status` | UC3-06 | `status`: `active` \| `inactive` |
| `POST /sites/:siteId/pm` (CEO) | UC3-07 | `assignedPmId` (nullable) |
| `POST /sites/:siteId/archive` (CEO) | UC3-08 | — |
| `GET /sites/:siteId/previous-addresses` | Q3-20 | paged |
| `POST /sites/:siteId/contacts` | UC3-09 | `contactId, kind, name, role?, phone?, email?` |
| `PATCH /sites/:siteId/contacts/:contactId`, `POST …/remove` | UC3-10, 11 | |
| `GET /workers`, `GET /workers/:userId` | Q3-05, 06 | |
| `GET /workers/assignable` | Q3-07 | |
| `GET /workers/managers` | Q3-08 | |
| `POST /workers` (CEO) | UC3-12 | `userId, classification, rate, profileLabel?` |
| `POST /workers/:userId/classification` (CEO) | UC3-13 | `classification` |
| `POST /workers/:userId/rate` (CEO) | UC3-14 | `rate` (decimal string) |
| `PATCH /workers/:userId` (CEO) | UC3-15 | `profileLabel` |
| `POST /workers/managers/:userId` (CEO) | UC3-16 | `profileLabel` |
| `GET /jobs`, `GET /jobs/:jobId` | Q3-09, 10 | `status`, `clientId`, `siteId`, `assignedPmId`, `managerUnavailable` (CEO only, else `403`; list only) |
| `POST /jobs` | UC3-17 | `jobId, siteId, clientId, title, description?, assignedPmId, scheduledDate, scheduledEndDate?` |
| `PATCH /jobs/:jobId` | UC3-18 | `title?, description?` |
| `POST /jobs/:jobId/dates` | UC3-19 | `scheduledDate, scheduledEndDate` (or `null`), `overrideConflicts?: {workerId, jobId}[]` |
| `POST /jobs/:jobId/schedule`, `/pending-closure` | UC3-20, 21 | — |
| `POST /jobs/:jobId/reopen` | UC3-22 | `overrideConflicts?: {workerId, jobId}[]` |
| `POST /jobs/:jobId/cancel` | UC3-23 | `reason?, acknowledgedLosses?: uuid[]` |
| `POST /jobs/:jobId/pm` (CEO) | UC3-24 | `assignedPmId` |
| `GET /jobs/:jobId/assignments` | Q3-11 | |
| `POST /jobs/:jobId/assignments` | UC3-25 | `workerId, overrideConflicts?: {workerId, jobId}[]` |
| `POST /jobs/:jobId/assignments/:assignmentId/remove` | UC3-26 | `graceDays?` (integer 0 to 30). The body may be absent |
| `POST /jobs/:jobId/assignments/:assignmentId/rate` | UC3-27 | (CEO) `rate` (decimal string or `null`) |
| `GET /jobs/:jobId/shifts` | Q3-12 | `status` |
| `POST /jobs/:jobId/shifts` | UC3-33, hand entry | `shiftId, workerId, startedAt, endedAt, breakMinutes, notes?, reason` |
| `POST /jobs/:jobId/shifts/:shiftId/close` | UC3-32 | `endedAt, breakMinutes, reason` |
| `GET /jobs/:jobId/milestones`, `/deliverables` | Q3-14 | |
| `POST` the same; `PATCH …/:itemId`; `POST …/:itemId/remove` | UC3-34 to 39 | `milestoneId` or `deliverableId`, `title, description?, status, targetDate?, completedDate?, issuedDate?` |
| `GET /schedule` | Q3-13 | `from`, `to` (at most 62 days), `assignedPmId` |
| `GET /rate-requests`, `GET /rate-requests/:requestId` | Q3-21 | `status` |
| `POST /rate-requests` (PM) | UC3-40 | `requestId, kind, jobId, workerId, amount, note?` |
| `POST /rate-requests/:requestId/approve` (CEO) | UC3-42 | `normalRateId, specialRateRowId?` (`null` or a uuid; required for `special`, `400` with `normal`), `note?` |
| `POST /rate-requests/:requestId/decline` (CEO) | UC3-42 | `note?` |
| `POST /rate-requests/:requestId/withdraw` (PM) | UC3-43 | — |
| `GET /cancellation-requests`, `GET …/:requestId` | Q3-22 | `status` |
| `POST /cancellation-requests` (PM) | UC3-41 | `requestId, jobId, reason` |
| `POST /cancellation-requests/:requestId/approve` (CEO) | UC3-42 | `reason?` (1–1,000), `acknowledgedLosses?: uuid[], note?` |
| `POST …/:requestId/decline` (CEO), `/withdraw` (PM) | UC3-42, 43 | `note?` on decline |
| `GET /held-hours`, `GET /held-hours/:shiftId` | Q3-23, 24 | `status`, `jobId` |
| `POST /held-hours/:shiftId/accept` (CEO) | UC3-44 | `reason, confirmedOverlaps?: uuid[]` (at most 5,000, §4.5) |
| `POST /held-hours/:shiftId/decline` (CEO) | UC3-45 | `reason` |
| `POST /limit-lifts` (CEO) | §4.15 | `liftId, userId, currentPassword?, code?` |

There is **no route** to `closed`.

### 6.2 Worker routes (role `worker` only)

One prefix, its own queries and types (§4.4). The worker is always the token's user; no route takes a worker id.

| Route | Use case or query | Body or query |
|---|---|---|
| `GET /workers/me` | Q3-18 | |
| `GET /workers/me/jobs` | Q3-15 | `from`, `to` (at most 62 days) |
| `GET /workers/me/jobs/:jobId` | Q3-16 | |
| `GET /workers/me/grace-jobs` | Q3-25 | page only |
| `GET /workers/me/shifts` | Q3-17 | `status` |
| `POST /workers/me/shifts` | UC3-29, or UC3-31 when `endedAt` is sent | `breakMinutes` and `notes` only with `endedAt` (on a start they are unknown fields, `400`); `shiftId, jobId, startedAt, endedAt?, breakMinutes?, notes?, deviceId?, offlineQueued` |
| `POST /workers/me/shifts/:shiftId/end` | UC3-30 | `endedAt, breakMinutes, notes?, deviceId?, offlineQueued`; a `deviceId` sent here wins, else the start's stays |

### 6.3 Response shapes

Lists answer the Phase 1 page envelope of the view named. `PersonRef` is `{userId, displayName, archived}`; `Address` is `{street, city, postcode, country}`. In Operational's own views every person named (`assignedPm`, `replacedBy`, `requestedBy`, `decidedBy`, `closedBy`, `pmClosedBy`, `recordedBy`) is a `PersonRef`, `null` where empty; port and public-function records carry ids.

| View | Fields |
|---|---|
| `Client` | `clientId, name, status, email, phone, billingAddress, paymentTermsDays, mayChange, createdAt, updatedAt` |
| `PreviousAddress` | A client's: `billingAddress, replacedAt, replacedBy (PersonRef)`. A site's: `address, replacedAt, replacedBy` |
| `Site` | `siteId, clientId, name, address, siteType, status, assignedPm (PersonRef or null), accessNotes, latitude, longitude, archivedAt, createdAt, updatedAt`; `contacts: SiteContact[]` on the single-site read only |
| `SiteContact` | `contactId, kind, name, role, phone, email, removedAt` |
| `Worker` for CEO | `userId, displayName, archived, profileLabel, classification, baseRate, rateCurrency` |
| `Worker` for PM | `userId, displayName, archived, profileLabel, classification`; never `baseRate`, never `rateCurrency` |
| `ProfileRef` (assignable workers, project managers) | `userId, displayName, profileLabel` |
| `WorkerSelf` | `profileLabel` |
| `Job` (CEO, PM) | `jobId, title, description, status, scheduledDate, scheduledEndDate, clientId, clientName, siteId, siteName, siteAddress, assignedPm, completedAt, closedAt, closedBy, closureNotes, cancelledAt, cancellationReason, createdAt, updatedAt` |
| `ScheduleEntry` | `jobId, title, status, scheduledDate, scheduledEndDate, overdue, siteId, siteName, siteAddress, assignedPm, crew: PersonRef[], conflicts: Clash[]` |
| `Clash` | `workerId, jobId, title, siteName, scheduledDate, scheduledEndDate, assignedPm` |
| `Assignment` | CEO: `assignmentId, jobId, worker (PersonRef), assignedAt, removedAt, itemsUntil, overrideRate, rateCurrency`; PM: the same without `overrideRate` and `rateCurrency` |
| `Shift` (CEO, PM) | `shiftId, jobId, assignmentId, assignedAt, worker (PersonRef), status, startedAt, endedAt, breakMinutes, notes, deviceId, offlineQueued, startReceivedAt, endReceivedAt, pmClosed, pmClosedBy, pmCloseReason, recordedBy`. No rate |
| `RateRequest` | `requestId, kind, jobId, jobTitle, worker (PersonRef), amount, currency, note, requestedBy (PersonRef), requestedAt, status, blocker, decidedBy, decidedAt, decisionNote`; the CEO's single read adds `current: { normalRateId, normalRate, specialRateRowId, specialRate }` |
| `CancellationRequest` | `requestId, jobId, jobTitle, reason, requestedBy, requestedAt, status, blocker, decidedBy, decidedAt, decisionNote`; the CEO's single read adds `current: { jobStatus, shiftsInProgress (added in part 3.3), losses: [{ submissionId, type }], pending: { timesheet, report, expense }, unacknowledgedIssues: uuid[] }`, the last three as `pendingSubmissions` gives them |
| `HeldRecord` | `shiftId, jobId, assignmentId, worker (PersonRef), status, startedAt, endedAt, breakMinutes, notes, deviceId, offlineQueued, receivedAt, recordedBy, entryReason, decidedBy, decidedAt` |
| `LimitLift` | `liftId, userId, liftedBy (PersonRef), liftedAt` |
| `HeldRecordDetail` (CEO) | `HeldRecord` and `decisionReason, jobStatus, completedAt, closedAt, cancelledAt, assignedAt, removedAt, startsBeforeAssignment, endsAfterRemoval, endsAfterCompletion, rate, rateCurrency, rateSource, value, overlaps: {shiftId, jobId, startedAt, endedAt, recordedBy, status}[], overlapsTruncated` (below) |
| `Milestone` | `milestoneId, jobId, title, description, status, targetDate, completedDate, removedAt` |
| `Deliverable` | `deliverableId, jobId, title, description, status, issuedDate, removedAt` |
| `WorkerJob` | `jobId, title, status, scheduledDate, scheduledEndDate, overdue, siteAddress, accessNotes, siteContacts: {kind, name, role, phone, email}[]` (removed contacts left out) |
| `GraceJob` | `jobId, title, itemsUntil`, and nothing else: no address, notes, contacts, dates or client |
| `WorkerShift` | `shiftId, jobId, status, startedAt, endedAt, breakMinutes, notes, pmClosed, offlineQueued, startReceivedAt, late` (`held`, `accepted`, `declined` or `null`; a held or declined record has `status` `ended`), `lateDecisionReason` (`null` unless `declined`). *My shifts* is one list over `shifts` and `held_shifts`, by `(started_at, shift_id)` with one cursor: an accepted record once; the `status` filter counts held and declined as `ended`; `pmClosed` of a held record says someone else typed it |

**`HeldRecordDetail`.** The flags are Phase 4's: `startsBeforeAssignment` is `startedAt < assignedAt`; `endsAfterRemoval`, removed and `endedAt > removedAt`; `endsAfterCompletion`, `completedAt` set and `endedAt > completedAt`. `value` is `round(rate × workedSeconds / 3600, 2)`, rounded once, half away from zero, as Phase 5; `workedSeconds` is the duration **rounded up** to a whole second, less the break (Phase 4 §3.3): pay and cost follow the hours worked (D-47). `overlaps` (at most 200, newest first, `overlapsTruncated` saying there are more) lists the person's shifts and other held records, `declined` ones included, whose time intersects this one (each starts before the other ends, or both are identical; an open shift counts from its start on), each once, without this record's own shift; `status` is `in_progress`, `ended`, `held` or `declined` (hours the CEO refused before are shown, so that typing them again pays nothing unseen; nothing has to be confirmed for them), and `endedAt` is `null` for an open shift. The ids for `confirmedOverlaps` come from the refusal (§4.9), not from this list.

| Routes | Answer |
|---|---|
| Client reads and commands | `Client` |
| `…/previous-addresses` | `PreviousAddress` |
| Site reads and commands | `Site`; contact commands `SiteContact` |
| `/workers`, worker and rate commands | `Worker`; `assignable` and `managers` (the label command too) `ProfileRef` |
| Job reads and commands | `Job` |
| Assignment reads and commands, special rate | `Assignment` |
| Shift reads, hand entry, close | `Shift`; a hand entry that is held answers `HeldRecord`. A close of a held id is `404` |
| Milestone and deliverable routes | `Milestone`, `Deliverable` |
| `/schedule` | `ScheduleEntry` |
| Rate request routes; cancellation request routes | `RateRequest`; `CancellationRequest` |
| `GET /held-hours`; one record, for a PM | `HeldRecord` |
| One record for the CEO; accept, decline | `HeldRecordDetail` |
| `/workers/me`, `…/jobs`, `…/shifts`, `…/grace-jobs` | `WorkerSelf`, `WorkerJob`, `WorkerShift`, `GraceJob` |
| `/limit-lifts` | `LimitLift` |

A worker sees the jobs of §4.3 (`scheduled`, `active`, `pending_closure`). Access notes and contacts come with a `scheduled` or `active` job (SITE_DOMAIN: currently assigned jobs). A `pending_closure` job is finished (§4.12): `accessNotes` is `null` and `siteContacts` is empty; both return if it is reopened. Before Phase 4 no job can close, so without this rule they would stay for good. The job view holds no `description` or site name (OQ3-34).

### 6.4 Refusals

Platform envelope. `details` carries only what is listed. `401`, a suspended tenant (`403`) and a lock timeout (`503 SERVICE_BUSY`) are the platform's.

| Code | Status | Refused when |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Shape, type or unknown key; a reason missing where the body requires one; `to` before `from`; schedule range over 62 days; a job's dates out of order or over 1,096 days |
| `FORBIDDEN` | 403 | Role not listed; `lockAndConfirm` refuses; a write on a row the PM may not change, or a job at a site where they may not open one; PM cancels an `active` job, or a job with a present loss (decided after the pending count); a PM names another user as the PM of a new site |
| `OWN_PAY` | 403 | The actor is the worker concerned (§4.5) |
| `NOT_FOUND` | 404 | Unknown or another company's, a user id named in a body included; an item not under its parent; a worker never assigned to the job; another worker's shift on the end route; another PM's request |
| `ID_IN_USE` | 409 | A caller-made id already used by something that is not a repeat |
| `PROFILE_EXISTS` | 409 | A worker profile exists and this is not its creator's repeat with the same classification and rate |
| `SHIFT_KEY_REUSED` | 409 | §4.6; a hand entry on a used id that does not match, another end or break included |
| `SHIFT_ALREADY_OPEN` | 409 | A second open shift |
| `SHIFT_ALREADY_ENDED` | 409 | End or PM close of an ended shift with other values (a PM close: end, break or reason) |
| `SCHEDULING_CONFLICT` | 409 | A clash not named in `overrideConflicts`. `details`: `{ clashes: Clash[] }`, every present clash |
| `UNRESOLVED_LOSSES` | 409 | A cancellation that does not name a present loss. `details`: `{ losses: [{ submissionId, type }] }`, every present loss |
| `ISSUE_UNACKNOWLEDGED` | 422 | Cancel, or approve a cancellation, with a `safety` or `critical` issue still `open`. `details`: `{ issueIds }`. Comes after `PENDING_SUBMISSIONS` and before anything about losses |
| `PASSWORD_REQUIRED`, `CODE_REQUIRED`, `PASSWORD_INCORRECT`, `CODE_INCORRECT`, `RECOVERY_WAIT` | 403 | From `identity.ceoReentry` on a limit lift (§4.15) |
| `TOO_MANY_ATTEMPTS`, `TWO_FACTOR_LOCKED` | 429 | The same, with `Retry-After` |
| `INVALID_TRANSITION` | 422 | On a job not `closed` or `cancelled`: a command, date change or shift record its status does not allow (assigning in `pending_closure` included). Editing a removed contact, milestone or deliverable |
| `JOB_NOT_OPEN` | 422 | Every write that would change something on a `closed` or `cancelled` job, date changes and status commands included (a request for the state already held still answers `200`; a completed record or hand entry is held instead, §4.14) |
| `NOT_ASSIGNED` | 422 | No assignment qualifies for a shift (§4.6); a special rate from a removed assignment; a rate request for a worker with none current |
| `NOT_ELIGIBLE` | 422 | A user of the company named cannot be PM or worker (status or role); a profile for the wrong role; an inactive client for a new site or job |
| `SITE_NOT_ACTIVE` | 422 | A job at an inactive or archived site |
| `SITE_ARCHIVED` | 422 | A write on an archived site or its contacts that would change something (one that would not is `200`, §5 step 4; so too for a removed contact) |
| `SITE_HAS_OPEN_JOBS` | 422 | Archive with a job not closed or cancelled |
| `SHIFT_IN_PROGRESS` | 422 | Declare pending closure, cancel, remove or close with a shift open |
| `PENDING_SUBMISSIONS` | 422 | Cancel a `draft`, `scheduled` or `active` job with an item pending |
| `REASON_REQUIRED` | 422 | Cancel an `active` job without a reason |
| `NO_ASSIGNED_WORKER` | 422 | Schedule with no assignment |
| `LAST_WORKER` | 422 | Remove the last worker of a `scheduled` job |
| `TIME_IN_FUTURE` | 422 | A shift time more than 5 minutes ahead |
| `INVALID_INTERVAL` | 422 | End not after start; break not shorter than the shift |
| `REQUEST_PENDING` | 409 | One of theirs is waiting (§4.13) |
| `REQUEST_NOT_PENDING` | 409 | Another decision on a decided request |
| `REQUEST_BLOCKED` | 409 | Approving a blocked request. `details`: `{ blocker }` |
| `RATE_CHANGED` | 409 | A rate in force differs from what the CEO was shown |
| `REQUEST_NOT_NEEDED` | 422 | A cancellation the PM may do alone |
| `ALREADY_DECIDED` | 409 | Another decision on a decided held record |
| `OVERLAP_NOT_CONFIRMED` | 409 | From the port, on accept (§4.9). `details`: `{ records }` |
| `OWN_SUBMISSION` | 403 | From the port, on accept |
| `APPROVAL_UNAVAILABLE` | 503 | From the port, on accept, until Phase 5 exists; from the Review Centre until then |
| `REQUEST_LIMIT` | 429 | A new request over a limit of §4.13. `Retry-After`; `details`: `{ retryAfterSeconds }` |
| `SHIFT_LIMIT` | 429 | A new shift record, the worker's own or a hand entry, over a limit of §4.6. `Retry-After`; `details`: `{ retryAfterSeconds }` |

The closure port refuses with `NOT_FOUND`, `JOB_NOT_OPEN` (`closed` or `cancelled`), `INVALID_TRANSITION` or `SHIFT_IN_PROGRESS`. A database refusal (§3.12) never reaches a caller as a designed answer: the use case checks first, and one that slips through is `500`.

### 6.5 Sort keys

Ids, dates and timestamps only, never a name; no nullable column. The cursor holds these keys, a timestamp as text to the microsecond (a JavaScript `Date` would lose it). Indexes are in §3. Lists are therefore not alphabetical across pages.

| List | Order |
|---|---|
| Clients | `client_id` |
| Sites | `site_id` |
| Workers; assignable; project managers | `user_id` |
| Jobs; schedule; my jobs | `scheduled_date, job_id` |
| Assignments of a job | `worker_id, assignment_id` |
| Shifts of a job; my shifts | `started_at, shift_id`, newest first |
| Previous addresses | `replaced_at, address_id`, newest first |
| My grace jobs | `items_until, job_id` |
| Requests | `requested_at, request_id`, newest first |
| Held records | `received_at, shift_id`, newest first |
| Milestones; deliverables | `milestone_id`; `deliverable_id` |

A site's contacts are not paged and come in `contact_id` order.

---

## 7. EVENTS

The roadmap's fifteen and no others (EVENT_ARCHITECTURE, Operational Module Events). All are owned by `operational`, recorded through `uow.events` in the writing unit, and consumed by nothing in this phase. Payloads hold ids, statuses, dates and times: **never an amount, a name, free text, a location or a classification.**

| Event | Source object | `jobRequired` | Payload |
|---|---|---|---|
| `ClientCreated` | client | no | `clientId` |
| `SiteCreated` | site | no | `siteId, clientId` |
| `SiteStatusChanged` | site | no | `siteId, clientId, previousStatus, newStatus` |
| `SiteArchived` | site | no | `siteId, clientId` |
| `JobCreated` | job | yes | `jobId, siteId, clientId, assignedPmId, scheduledDate` |
| `JobActivated` | job | yes | `jobId, shiftId` |
| `JobPendingClosure` | job | yes | `jobId, completedAt` |
| `JobClosed` | job | yes | `jobId, siteId, clientId, closedAt` |
| `JobCancelled` | job | yes | `jobId, previousStatus` (no reason text) |
| `WorkerAssignedToJob`, `WorkerRemovedFromJob` | job | yes | `jobId, assignmentId, workerId` |
| `SchedulingConflictDetected`, `SchedulingConflictOverridden` | job | yes | `jobId, workerId, conflictingJobIds` |
| `ShiftStarted` | shift | yes | `shiftId, jobId, workerId, startedAt` |
| `ShiftEnded` | shift | yes | `shiftId, jobId, workerId, startedAt, endedAt, pmClosed` |

- A repeat, or a change to the state already held, records nothing.
- Both conflict events are recorded only when a conflict is overridden: a refused request writes nothing. One pair per clashing worker.
- Accepting held hours records `ShiftEnded`; holding, declining and requests record no event.
- A completed record records `ShiftEnded` without `ShiftStarted` (§4.2). Consumers must not assume a pair or an order (Phase 0 §4.5).
- **`ShiftEnded` does not create the timesheet** (C3-02, OQ3-07), although EVENT_ARCHITECTURE names the Review Centre as its consumer for that. Phase 4 must not add such a subscriber beside the port, or a shift gets two timesheets.

---

## 8. AUDIT

Every type is registered to `operational` with its `jobRequired` flag. Every entry is written in the unit of the change; a failed write rolls the change back. Values follow §4.8: **no name, address, phone, e-mail, access note or free text** is ever a value, except the reason for cancelling an active job (C3-13). `clientId`, `siteId`, `jobId` are set wherever the object has one.

### 8.1 Domain types (named by a frozen domain)

| Type | Source object | `jobRequired` | Values (previous → new) | Part |
|---|---|---|---|---|
| `site_created` | site | no | — → status, type, `assignedPmId` | 3.1 |
| `site_updated` | site (contacts included) | no | names of changed fields; site type previous → new; `contactId` for a contact | 3.1 |
| `site_status_changed` | site | no | status | 3.1 |
| `site_pm_reassigned` | site | no | `assignedPmId` | 3.1 |
| `site_archived` | site | no | status | 3.1 |
| `worker_created` | worker profile (user id) | no | — → classification | 3.1 |
| `worker_classification_changed` | worker profile | no | classification | 3.1 |
| `job_created` | job | yes | — → status, `assignedPmId`, dates | 3.2 |
| `job_created_at_site` | job, `siteId` set | yes | — → `siteId` | 3.2 |
| `job_scheduled` | job | yes | status, dates, assigned worker ids | 3.2 |
| `job_schedule_updated` | job | yes | dates, assigned worker ids | 3.2 |
| `job_worker_assigned` | job | yes | `assignmentId`, `workerId` | 3.2 |
| `job_worker_removed` | job | yes | `assignmentId`, `workerId`, `itemsUntil` | 3.2 |
| `job_pending_closure` | job | yes | status, `completedAt` | 3.2 |
| `job_cancelled` | job | yes | status; `acknowledgedLosses` (the first 500 submission ids) and `acknowledgedTotal`; **the reason**, when cancelled from `active` (C3-13) | 3.2 |
| `job_pm_reassigned` | job | yes | `assignedPmId` | 3.2 |
| `job_closed` | job | yes | status; `acknowledged: { kind, id }[]`, the first 500 of what was confirmed (D-39), and `acknowledgedTotal`. Entries written before 1.1 keep `acknowledgedLosses` | 3.2 |
| `job_closure_blocked` | job | yes | — → pending counts | 3.2 |
| `scheduling_conflict_override` (one per clashing worker) | job | yes | — → `workerId`, clashing job ids | 3.2 |
| `job_activated` | job | yes | status | 3.3 |
| `shift_started` | shift | yes | — → `startedAt`, `offlineQueued` | 3.3 |
| `shift_ended_timesheet_created` | shift; destination timesheet, or both destination fields `null` before Phase 4 | yes | — → `endedAt`, `breakMinutes`, `pmClosed` | 3.3 |
| `shift_pm_closed` | shift | yes | — → `endedAt`, `breakMinutes` (the reason stays on the row) | 3.3 |

`job_scheduled` is in both JOB_DOMAIN and SCHEDULING_DOMAIN ("date set"). A draft already has a date (OQ3-11), so it is written once, at `draft → scheduled`.

### 8.2 Types approved by the owner (D-31, those of D-26, D-27 and D-30 included)

| Type | Source object | `jobRequired` | Values | Part |
|---|---|---|---|---|
| `client_created` | client | no | — → status, payment terms | 3.1 |
| `client_updated` | client | no | names of changed fields; payment terms previous → new | 3.1 |
| `client_status_changed` | client | no | status | 3.1 |
| `worker_rate_changed` | worker profile | no (OQ3-33) | rate, currency | 3.1 |
| `worker_profile_updated`, `pm_profile_updated` | profile | no | names of changed fields (a label is free text) | 3.1 |
| `job_updated` | job | yes | names of changed fields | 3.2 |
| `job_reopened` | job | yes | status | 3.2 |
| `job_assignment_rate_changed` | job; assignment id in metadata | yes | `workerId`, rate, currency (previous `null` where there was no special rate, never the base rate) | 3.2 |
| `shift_recorded_manually` | shift | yes | — → times, `breakMinutes` | 3.3 |
| `job_milestone_changed`, `job_deliverable_changed` | job | yes | the id of the item, status, dates, `removed`; names of changed fields | 3.4 |
| `rate_requested`, `rate_request_approved`, `rate_request_declined`, `rate_request_withdrawn` | rate request; `jobId` set | yes | — → `kind`, `workerId`, amount, currency, status; a decision has the previous `status` (`pending`) | 3.2 |
| `job_cancellation_requested`, `job_cancellation_approved`, `job_cancellation_declined`, `job_cancellation_withdrawn` | cancellation request; `jobId` set | yes | status; a decision has the previous `status` (`pending`) | 3.2 |
| `late_hours_held`, `late_hours_accepted`, `late_hours_declined` | shift; `jobId` set | yes | held: —; accepted, declined: status `held` → `workerId`, times, `breakMinutes`, status | 3.3 |
| `submission_limit_lifted` (D-41) | `User`, the account lifted | no | — → `liftId` | 3.5 |
| `job_acknowledged_items` | job | yes | — → `of` (`job_closed` or `job_cancelled`), `part` (2 upwards), `items` (at most 500: `{ kind, id }` for a closure, submission ids for a cancellation) | 3.5 |


Metadata that ties an entry to what caused it: `rateRequestId` in `worker_rate_changed` and `job_assignment_rate_changed`, and `cancellationRequestId` in `job_cancelled`, when they come from a request (`requestId` is the platform's key for the HTTP request, which replaces a caller's); `rateId` or `jobRateId` in `rate_request_approved`; `recordedBy` in the three `late_hours_*` entries.

Removing contacts and editing a label are covered above.

Amounts appear only in the values of `worker_rate_changed`, `job_assignment_rate_changed` and the four `rate_request*` and `rate_requested` types. The audit log has no read route in this phase; the phase that adds one must keep these values from workers and PMs (D-26).

---

## 9. GATE TESTS

### 9.1 How the gate is run

Tests live in `server/tests/gate/phase-3-operational/`, written by `backend-test-engineer` from this section, not from the implementation. Phase 1 §9.1 and Phase 2 §9.1 apply, with its refusal rules: **T** (a twin that differs in one fact succeeds), exact status and code, **S** (rows, audit and events unchanged), **C** (SQLSTATE and constraint name), **G** (`42501` as the named role), **L** (hold the request after the earlier check, change the fact). The gate includes every earlier phase.

**Seams.** The app registers the real tenant, identity and Operational modules. Fakes for `pendingSubmissions` and `shiftEnded`, and a test-owned module that requires `operational.jobClosure` (with `lockAndConfirm` first, as Phase 4 must), are built with `createOperationalModule` (§4.9). Files import a module's `index.ts` only (G1-24). **Markers:** rates such as `7391.17`, and marker strings in names, access notes, contacts and titles, so a leak can be searched for.

**Identity** (Phase 2 §4.13, §9.1). The real module needs `TWO_FACTOR_KEYS` in the test environment, and every role signs in in two steps (a worker's second step is the e-mailed code, Phase 2 §4.15): use the harness's `seedUser` and `signInAs` (`server/tests/support/users.ts`). **Every role change and reactivation, and archiving a CEO,** also sends the CEO's `currentPassword` and a fresh `code` (Phase 2 §4.12); the test clock advances a step between two codes.

**A person whose role changed or who was reactivated** cannot use their old token: the change or the archive ended their sessions, so it answers `401 UNAUTHENTICATED` (the status and session are checked before the role, `user-authority-check.ts`). A reactivated account is `invited` until a new password is set. So, to act afterwards, a row completes the invitation where there was a reactivation, then calls `signInAs` again with the new role. A `403` or `409` expected of that person is from the new session.

**Users.** Companies A and B; in A a CEO, PMs P1 and P2, workers W1 and W2.

### 9.2 Schema, grants and database rules

| ID | Attack | Expected |
|---|---|---|
| G3-01 | List the columns of the part's tables against its pinned list; G4: every column of `operational` | Equal; the money columns are in the three money tables of §3 only; no revenue, cost or margin column; G4: no other column |
| G3-02 | `DELETE`, `TRUNCATE` on every table as app, worker and owner | Refused; triggers stop the owner |
| G3-03 | `UPDATE` a rate, shift-key or previous-address row; `UPDATE` each column outside the `UPDATE` grant | Refused (grant for app, trigger for owner) |
| G3-04 | Any read or write as `ledger_worker` | `42501` |
| G3-05 | Insert a row in A naming B's client, site, job, assignment, user | Foreign key, by name; in the catalogue every key to another table of this module or to a person has `company_id` among its columns |
| G3-06 | Every `company_id` has the key to `tenant.companies` (Phase 1 G1-76, rerun) | Holds |
| G3-07 | Two tenants insert the same caller-made id | Both succeed |
| G3-08 | As app and owner: a status change not in §4.2; any update of a `closed` or `cancelled` job, an `archived` site, an `ended` shift | Trigger refuses (invariant 31, `INV3-01`) |
| G3-09 | No function of `operational` is executable by `PUBLIC`, is `SECURITY DEFINER` or changes settings | Holds |

### 9.3 Workers see no money (roadmap gate 2, invariant 26)

| ID | Attack | Expected |
|---|---|---|
| G3-10 | Plant base rates, special rates and a requested amount. As W1, call **every** route of the pinned list (this part's and earlier; G4: every route the app registers), with good and bad input, ids of others, `?include=rate`, extra body keys | No marker rate, and no key `rate*`, `classification`, `paymentTerms*`, in any body, error or header |
| G3-11 | The same calls, plus a shift end with a failing fake: read logs, the outbox and the audit log | No marker outside the three money tables and the audit types of §8 that carry amounts |
| G3-12 | W1 calls every management route of §6.1 | `403`; no statement names the `operational` schema |
| G3-13 | Every `WorkerJob` and `WorkerShift` response | Exactly the keys of §6.3 |
| G3-14 | The boundary rules of §4.4 on the real tree and on planted fixtures: (a) `domain/rate-repository.ts` imported by an unlisted file, once with `import type`; (b) `infrastructure/rate-repository.ts` imported by any file but `dependencies.ts`, a listed one included; (c) `createSharedDependencies` naming the rate repository; (d) another file referring to a money table object, or naming a money table in SQL | The tree, its `*.test.ts` files included, passes; each fixture fails its rule |
| G3-15 | PM reads workers, assignments, jobs, sites, schedule and shifts by every read, own and others', with base and special rates planted | No rate of any kind: no marker, no `baseRate`, `overrideRate` or `rateCurrency` key. `classification` is in the `Worker` view |

### 9.4 Scope and isolation (roadmap gate 3, invariant 24)

| ID | Attack | Expected |
|---|---|---|
| G3-16 | P2 reads P1's job by every read route, then writes to it by every write route: shifts, assignments and milestones included, `schedule` on an already-scheduled job and assigning an already-assigned worker | Reads `200`, with the fields a PM may have; every write `403 FORBIDDEN`, S |
| G3-17 | P2's lists, schedule and conflict details | P1's clients, sites (access notes and contacts included), jobs and crews are all there; no rate |
| G3-18 | P1 posts under P2's job id with an item of P1's own job; then under P1's own job with an `assignmentId`, `shiftId` or item id of P2's job | `403`; `404`; S |
| G3-19 | B's CEO uses every A id, in paths and bodies, user ids included | An id naming a row or a user: `404 NOT_FOUND`, as an unknown id, never `422`. An id only compared with what was shown (`acknowledgedLosses`, `overrideConflicts`, `confirmedOverlaps`, rate row ids): as a made-up one |
| G3-20 | A PM: creates a site naming another user; creates a site for a client they may not change; creates a job at a site they are not assigned to and manage no open job at; edits that site; changes a job's PM; archives a site; moves their own site to another PM, and P1's site to themselves; creates a worker profile; edits a worker label; sets a PM label; sets a base rate; sets a special rate on their own job; sets a classification; cancels an `active` job | `403 FORBIDDEN` for each; S. A PM's new site with `assignedPmId` `null` or another's: `403`; omitted or their own: stored as themselves. T: a job at a site where they are not assigned but manage a job that is still open: `201` |
| G3-21 | The job's PM changes between P1's request check and write (L) | `403`; S |
| G3-22 | P1 is demoted or deactivated mid-request (L), and a CEO is made a PM during a command both may use; every write use case, by the pinned list (G4 compares it with the router) | All refused by `lockAndConfirm`; S |
| G3-23 | A worker reads a job they are not on, or were removed from; a `draft`, `closed`, `cancelled` job | `404` |
| G3-24 | A worker's jobs in `scheduled`, `active`, `pending_closure` | `scheduled` and `active` with access notes and contacts, removed contacts left out; `pending_closure` listed with `accessNotes` `null` and `siteContacts` empty, and both back after a reopen; none for any other job |
| G3-25 | End another worker's shift; send another worker's `shiftId` with a job the sender was assigned to, and one they never were | `404`; `409 SHIFT_KEY_REUSED`, which shows nothing; `404` |
| G3-26 | Demo company data against a real company | As G3-19 |

### 9.5 The other owned invariants

| ID | Attack | Expected |
|---|---|---|
| G3-27 | Inv 13: a job with no site, another client's site, B's site | Refused (API and C) |
| G3-28 | Inv 14: change a site's client by API and as owner | Refused |
| G3-29 | Inv 18: second start, and an owner insert of a second `in_progress` row | `SHIFT_ALREADY_OPEN`; index |
| G3-30 | Inv 28: on a `closed` and a `cancelled` job, each with values that would change something: start, assign, remove, rate, milestone, edit, dates, PM change, the status commands. Then a repeat of the state already held | `422 JOB_NOT_OPEN` for each; S. A completed record and a hand entry are G3-157. The repeat: `200` |
| G3-31 | Inv 31: every write on an archived site, with values that would change something; a new job there | `SITE_ARCHIVED` / `SITE_NOT_ACTIVE` |
| G3-32 | Archive with a job in each of the four open states | `SITE_HAS_OPEN_JOBS`; only cancelled or closed: succeeds |
| G3-33 | Inv 21, 22: profile without classification, or `subcontractor` | Refused (API and C) |
| G3-34 | `INV3-02`: a shift for a job where no assignment qualifies under §4.6 | `NOT_ASSIGNED`; no row without an assignment |
| G3-35 | `INV3-03`: remove a worker with an open shift | `SHIFT_IN_PROGRESS` |
| G3-36 | `INV3-04`: change the base rate, then end a shift whose end is before the change | Old rate reaches the port. The same with a rate request approved after the end |

### 9.6 Job state machine and closure

| ID | Attack | Expected |
|---|---|---|
| G3-37 | Every (status, command) pair, both roles | Only §4.2's succeed; a command for the state already held answers `200` and writes nothing; others are `INVALID_TRANSITION`, or `JOB_NOT_OPEN` on `closed` and `cancelled` |
| G3-38 | Look for any way to `closed`: routes, exports of `index.ts`, the production registry's ports | None |
| G3-39 | `close` as PM, system or subscriber context (a script is wired to no port at all) | Port refuses; unit poisoned |
| G3-40 | `close` with one item of each kind in the list, then with none (two jobs; the audit values are read); `close` on `closed` (a second call), on `active`, on an unknown job; `recordBlocked` outside `pending_closure` | `job_closed` lists exactly the items given, under `acknowledged`; `JOB_NOT_OPEN`; `INVALID_TRANSITION`; `NOT_FOUND`; as `close`; S |
| G3-41 | A blocked closure | Commits `job_closure_blocked`; job unchanged |
| G3-42 | Cancel `draft`, `scheduled` and `active` jobs with the fake reporting one pending of each kind in turn; cancel `active` with no reason | `PENDING_SUBMISSIONS`, S; `REASON_REQUIRED` |
| G3-43 | Declare pending closure, cancel, approve a cancellation request, `lockForClosure` or `close` with a shift open | `SHIFT_IN_PROGRESS`; the CEO's read of that request counts the shift |
| G3-44 | The `shiftEnded` fake throws | Shift stays `in_progress`; no audit, no event; the retry succeeds |
| G3-45 | What the fake received | For a shift end, completed record, hand entry and PM close: the `ended` row is already readable in the unit when called; all fields of §4.9, the right rate and source, `rateSetBy`, notes, device, receipt times, who recorded and closed; `removedAt` for a late record after removal; `lateAcceptance` `null` |

### 9.7 Assignment and schedule

| ID | Attack | Expected |
|---|---|---|
| G3-46 | Assign a `pm`, a deactivated user, a user with no profile; B's worker; an unknown id | `NOT_ELIGIBLE` for the first three; `404` for the last two |
| G3-47 | Overlap by one day, no override | `409` with `details.clashes`, each with `workerId` and `jobId`; S. With the pairs named: written once, audit and both events |
| G3-48 | Override that leaves a present clash unnamed (the right job under another worker included); then one naming all present and one that has gone | `409` again; then accepted, with no override entry for the gone one |
| G3-49 | Move dates onto a clash | As G3-47 |
| G3-50 | Remove the last worker of a `scheduled` job; schedule with none | `LAST_WORKER`; `NO_ASSIGNED_WORKER` |
| G3-51 | Schedule and my-jobs range over 62 days; `to` before `from`; `/dates` without `scheduledEndDate` | `400` |

### 9.8 Shifts and late records

| ID | Attack | Expected |
|---|---|---|
| G3-52 | A time 6 minutes ahead; end before start; break ≥ duration; a record a month old | `TIME_IN_FUTURE`; `INVALID_INTERVAL`; `INVALID_INTERVAL`; accepted |
| G3-53 | Every row of §4.6's replay table | As written; S where nothing is written |
| G3-54 | Replay a saved start or completed record after the job was closed and the worker removed | The stored shift, `200` |
| G3-55 | A queued finished shift while a newer one is open | Accepted as `ended` |
| G3-56 | Completed record for the open shift | Ends it once; port called once |
| G3-57 | First start, completed record and hand entry on a `scheduled` job; on `draft` | `active`, `job_activated`, `JobActivated` once; `INVALID_TRANSITION` |
| G3-58 | Start on `pending_closure` with a start after, and before, `completed_at` | `INVALID_TRANSITION`; accepted |
| G3-59 | For each path of §4.2's table | Exactly those entries and events. Its row for "no timesheet yet" went with Phase 4 (G4-11, G4-120) |
| G3-60 | A worker route sends `pmClosed`, `rate`, `workerId`, `recordedBy` | `400` |

### 9.9 Creating twice

| ID | Attack | Expected |
|---|---|---|
| G3-61 | Each create of §4.11 sent twice, then twice at once | One row, one audit set, one event; `201` then `200` |
| G3-62 | Repeat after another user edited the row | `200`, current row; a worker profile whose classification or rate has changed: `409 PROFILE_EXISTS` |
| G3-63 | Same id, other creator or other parent | `409 ID_IN_USE`, no row data |
| G3-64 | Repeat after the creator lost the change right; another PM sends the same create, id included | `200`, the current row, nothing written; `409 ID_IN_USE` |
| G3-65 | The same rate, status, assignment again | Nothing written |
| G3-82 | P1 creates a client with no site, repeats the request, edits and reads it; P2 reads it, edits it and sends the same create | P1: `200`; P2: read `200`, edit `403`, create `409`; S. A job of P2's on a site of that client gives P2 no change right |

### 9.10 Audit, personal data and logs

| ID | Attack | Expected |
|---|---|---|
| G3-66 | Each command: actor, role, ids, job, values of §8 | Present; registered types and `jobRequired` flags equal §8's list |
| G3-67 | Make the audit write, then the outbox write, fail on each command | Nothing changes |
| G3-68 | Markers in names, labels, contacts, access notes, titles, reasons, request `note`, `decision_note`, `entry_reason` and `decision_reason`; then read audit, events, logs, error bodies | None found, but the active-cancellation reason in `job_cancelled` (C3-13) |
| G3-69 | Another module writes an Operational type or records its event | Refused |
| G3-70 | Every route's params | UUIDs only (route table scan) |
| G3-71 | No table holds a staff name or address: create, then search every text column for the users' markers | None |

### 9.11 Races, both orders (latches)

| ID | Pair (§4.10) | Expected |
|---|---|---|
| G3-72 | Two PMs assign one worker to overlapping jobs; change dates against assign | The second gets the conflict |
| G3-73 | Two starts of one worker | One open shift; same id answers it, another `SHIFT_ALREADY_OPEN` |
| G3-74 | Cancel against start | Never a `cancelled` job with an open shift |
| G3-75 | Archive or inactivate against create job | One is refused |
| G3-76 | Client status against create site and create job | No new child of an inactive client |
| G3-77 | Closure against start and completed record; against the fake's intake (`S` lock) | No shift or submission on a closed job; a record that lost the race is held |
| G3-78 | Remove worker against a start; against a completed record | One of remove and start is refused; remove and the completed record both succeed |
| G3-79 | PM change against the old PM's write | Refused after the change |
| G3-80 | **L**: a shift end with `ended_at` 4 minutes ahead against a base rate change, each order | The change first: the new rate; the end first: the old one |
| G3-81 | All of the above under a seeded stress run | No deadlock (`40P01`) |
| G3-83 | Two workers' first starts on one `scheduled` job, both held after the unlocked status read | Both succeed; `active`, `job_activated` once; no `40P01` |
| G3-84 | Removed while offline: a start without end; then the completed record. A record that starts after the removal, on an open, a `closed` and a `cancelled` job | `NOT_ASSIGNED`; accepted on the ended assignment. `NOT_ASSIGNED`; held on the most recent assignment, both times |
| G3-85 | A phone an hour slow: a completed record that starts before `assigned_at` | Accepted on the current assignment; the port receives `assignedAt` after `startedAt` |
| G3-86 | An assignment entered an hour late: a completed record, then a hand entry | Both accepted |
| G3-87 | Removed and re-assigned, the special rate changed in between; a record in each period | Each is priced by the special rate in force at its end, under its own assignment |
| G3-88 | A worker never assigned: start, completed record; a PM's hand entry for them, and for an unknown id | `404`, `404`; `NOT_ASSIGNED`; `404` |

### 9.12 Added at review rounds 1 and 2

| ID | Attack | Expected |
|---|---|---|
| G3-89 | Reopen onto a clash, without and with the pairs | `409`; then written with the override audit |
| G3-90 | Schedule with a worker on two jobs of one day, one of them another PM's, and a third, `draft`, job on that day | Indicator on the entry, with the other job's title, site, dates and PM; the `draft` job has no entry of its own but is among the clashes of the others |
| G3-91 | A PM creates a job for another PM, repeats, reads it and edits it | `201` with the `Job`; `200`; `200`; `403`, S |
| G3-92 | Every constraint and trigger of §3.12 by name, and every index of §3 by its columns | Present; each refusal carries its SQLSTATE and name |
| G3-93 | Two rate rows with one `set_at` (inserted as owner) | The higher `seq` is in force |
| G3-94 | Milestones and deliverables: each command; edit a removed one; repeat a create | As §6.4 and §4.11; the removed one is listed with `removedAt` |
| G3-95 | `createOperationalModule` with both port fakes | Provides `identity.archivedWork` and no other port; the closure port only when asked. The production module's own list is pinned in `operational/index.test.ts` (Phase 4 §11.2) |
| G3-96 | P2 opens a site for P1's client, on which P2 has no right | `403`; S. After the CEO's site naming P2, P2 changes the client and may open a site for it |
| G3-97 | P2 runs every command of §4.3's table against P1's rows (client id reused; site edit, status, and contact add, edit and remove; job, assign, dates, reopen), sends the status P1's client and site already have, removes a contact already removed, sends `assignedPmId` on a site edit, then retries every write on P1's rows | `403`, or `409 ID_IN_USE` for the reused id; `400` for the extra key; P2 may change nothing it could not before |
| G3-98 | A PM calls UC3-27 on their own job, to set and to remove; a CEO sets a special rate equal to the base rate, twice, then removes one that does not exist; the PM calls every read | `403 FORBIDDEN`, S; the equal override writes a row like any other; nothing; nothing. Neither rate is in any PM response |
| G3-99 | A CEO who holds a profile and an assignment sets or removes their own special rate; a PM in the same position | `403 OWN_PAY`; `403 FORBIDDEN`; S |
| G3-100 | The same actors PM-close their own shift and hand-enter one for themselves, repeats included | `403 OWN_PAY`; S |
| G3-101 | Change payment terms, site type, an address and a contact | Audit holds previous and new for the first two and `contactId`; no address, old or new |
| G3-102 | As app, `INSERT` naming each column §3.10 withholds (a job's `status` and closure columns, a site's `status` and archive columns, `removed_*`, `set_at`, `seq`, `assigned_at`, `start_received_at`, `replaced_at`, `created_at`); compare the grants on the part's tables with §3.10 (G4: no other grant exists); insert an `ended` shift | `42501` each, except `seq`: a plain explicit value is `428C9` (identity `ALWAYS`), and with `OVERRIDING SYSTEM VALUE` `42501`, as for the platform's `sequence_no` (the implementer confirms both on the database); grants equal; the shift is accepted |
| G3-103 | As app and owner, change a set `removed_at` or `removed_by`, to another value and to `NULL`, on all four tables | Trigger refuses |
| G3-104 | A job of 1,097 days by create, date change and owner insert; one of 1,096 | `400`, `400`, check by name; accepted |
| G3-105 | A hand entry resent with another end, then another break | `409 SHIFT_KEY_REUSED`; S |
| G3-106 | A CEO who holds a worker profile (seeded as owner) sets their own base rate, then their own classification | `403 OWN_PAY`; S |
| G3-107 | Q3-07 with a small `limit` and with 200, over more active users than that, profile-less ones at page ends, invited and deactivated workers among them; a PM calls Q3-08 | Following `nextCursor` gives each active profiled worker exactly once; a short or empty page may carry a cursor; `managers` gives id, name and label only |
| G3-108 | On an `active` job, hold one worker's start after its job lock; a second worker starts | The second completes without waiting; a cancellation or closure still waits |
| G3-109 | Page every list of §6.5 with `limit=1`, with equal dates among the rows; decode each cursor | Each row once, in order; no name in a cursor |
| G3-110 | A 1,096-day job that started 1,095 days before `from`, in the schedule and my jobs | Listed |
| G3-111 | `PATCH` omitting a field, then sending `null` for an optional and for a required one; latitude alone | Unchanged; cleared; `400`; `400` |
| G3-112 | PM close repeated with the same values, then another reason; read a hand entry | `200`; `409 SHIFT_ALREADY_ENDED`; `offlineQueued` is `false` |
| G3-113 | `listManagedJobIds` for P1: jobs of P1, of P2 and of company B; one then moved to P2; with and without `statuses`; `isJobManager` for P1 on each of those jobs, before and after the move, and on an unknown id | Exactly P1's present jobs; only the asked statuses; nothing of B; `isJobManager` `true` only for P1's present jobs |
| G3-114 | `wasEverAssigned` for a current, a removed and a never-assigned worker, and B's job | `true`, `true`, `false`, `false` |
| G3-115 | `getJobContexts` with own, unknown and B's ids, none, and 201; `getJobContext`, `lockJobForSubmission` and, from part 3.3, `getShiftRecord` with an unknown id and B's, of an open shift, and of an ended one, read straight after its end | Own only, with the fields of §4.9 and equal to `getJobContext`; empty; refused; `null` for each of the others; the open shift with its end and rate fields `null`; the ended one equals what the `shiftEnded` fake received, without `rate` and `rateCurrency` |
| G3-116 | `getLastRemoval` for a worker who is current, removed, removed and re-added, removed twice and never assigned; then for B's job | `null`; `{ removedAt, itemsUntil }` as stored; `null`; the later removal's pair; `null`; `null` |
| G3-117 | Cancel `draft`, `scheduled` and `active` jobs with the fake reporting two losses: name none, then one; then both and an id that is no loss; with one pending as well | `409 UNRESOLVED_LOSSES` with `details.losses` holding both, each with `submissionId` and `type`, S; accepted, the audit listing the two only; `PENDING_SUBMISSIONS` comes first |
| G3-118 | A fake intake holding the job `S` adds a correction while a cancel waits, and the reverse order (L) | Correction first: `PENDING_SUBMISSIONS`; cancel first: the intake finds the job `cancelled`. The fake's answers are read after the job lock |
| G3-119 | As PM, cancel `draft` and `scheduled` jobs that have losses, naming all and naming none; with one pending as well; then a job with no loss. As CEO, the same job with losses named | `403 FORBIDDEN`, S, the job unchanged; `PENDING_SUBMISSIONS`; the PM succeeds; the CEO succeeds |
| G3-120 | End a shift, and send a completed record, after: (a) a special rate set, the worker removed and re-assigned; (b) removed and re-assigned twice; (c) the special rate removed; (d) never one | The port receives (a), (b) the special rate, `job_assignment_override` and its setter; (c), (d) the base rate, `worker_profile` and its setter |
| G3-121 | `lockSiteForUse` and `getSiteContexts` with own, unknown and B's site ids, none, and 201 | The three fields; `null`, or absent; empty; refused |
| G3-122 | A test unit holds `lockSiteForUse` while the CEO archives the site, and the reverse order (L) | The archive waits; after an archive the function answers `archived` |
| G3-124 | `listOpenShifts` by jobs, by workers, both, neither and 201, with ended shifts and B's ids among them | Exactly the open shifts of A that match either list, each once, three fields; empty; refused |
| G3-125 | Archive and reactivate (with password and code) a worker with a profile, a special rate and assignments; then UC3-12 by the same CEO with another rate, and with another classification | Profile, rates, special rate and assignments are as before; `409 PROFILE_EXISTS`; S. T: the same rate and classification: `200`, nothing written |
| G3-126 | Worker archived and reactivated as PM, later as worker again (password and code each time) | While PM (new password, signed in again): worker routes `403`, the old worker token `401`; the rate is unchanged; own-pay refusals hold. Then, signed in again as a worker (new password if reactivated), the worker routes work with the same assignments |
| G3-127 | A shift record made before the archive, sent after reactivation (with the CEO's password and code), a new password and a new sign-in | The old token `401`; with the new one, stored under the same user id |
| G3-128 | `GET /users/:userId/reactivation` (UC2-27) as CEO for an archived user, over 200 assignments, and with an open shift (part 3.3); for an unknown and B's user; as PM and worker; audit, events and logs searched for the rates | The fields of §4.9 by name, `jobStatus` and `status` included, each list `{ items, truncated }`; `404`; `403`; no rate anywhere else |
| G3-129 | A user inserted as the owner, archived and named `Former user`, with a past assignment and an open shift | Lists show the label; PM close and hand entry work |
| G3-130 | Snapshot every `operational` table; archive a worker with an assignment and an open shift (part 3.3), a job's PM and a site's PM; run the outbox worker; reactivate all three (§9.1) | Rows identical at both points; no `operational` audit entry or event; no subscriber registered |
| G3-131 | With job PM P1 archived (`active` jobs seeded as §11.3 says): CEO edits, redates, assigns, removes, sets a special rate, declares pending closure, reopens, cancels another job (shift close and hand entry from 3.3); P2 writes first, then after being named; a second CEO who is a job's and a site's PM is archived too | All succeed for the CEO; P2 `403`, then succeeds. Before P2 is named, the CEO's `managerUnavailable` job and site lists hold P1's open jobs and site, no closed one and none of an active PM; afterwards the job is gone from it; a PM asking is `403`; the second CEO's job and site are listed. With P1 reactivated but still `invited`, P1's jobs and site are still listed |
| G3-132 | Only worker archived: remove on a `scheduled` job; assign another, remove; repeat the assignment of an archived one on a job where they are still assigned; assign them to a new job; name an archived PM for a job; move another of their jobs' dates onto an archived worker's job | `LAST_WORKER`; succeeds; `200`, nothing written; `422 NOT_ELIGIBLE` twice; `409 SCHEDULING_CONFLICT`. T: an active user |
| G3-133 | Job, schedule, assignments, worker list and site with one archived and one active person; both pickers | Names kept; `archived` true and false; the archived one in no picker |
| G3-134 | **Calendar.** A worker with: a `closed`, a `cancelled` and one closed while they were archived, all past their end; a removed assignment and a removed and re-made one; an open job inside the window; past their end, one `active`, one `scheduled` never started, one with no end date dated yesterday, and one `active` with the assignment removed; a `pending_closure` job with dates including today, declared while they were archived, and one past its end. Seeded as §11.3 says. Archive, change, reactivate, set a new password and sign in again; `GET /workers/me/jobs` for today, for a wide window, and for a past window after the overdue jobs' ends; the CEO's `/schedule` for the same windows; `GET /workers/me/jobs/:jobId` on the excluded ones; a clock-in on an overdue one (part 3.3) | Today: the open job inside and the re-made one; the three overdue ones with `overdue: true`; the `pending_closure` one including today, as completed; each once. Wide window: the same ones once each, plus the `pending_closure` one past its end on its own dates. Past window: no overdue job. Closed, cancelled and removed never; their detail `404`. The clock-in succeeds. On `/schedule` a still open job whose assignment was removed **is** listed, without the worker in its crew. The same before and after reactivation, but for what was changed meanwhile |
| G3-135 | PM reactivated as worker | Jobs and sites still name them; old token `401`; after a new password and sign-in, management routes `403`; `listManagedJobIds` unchanged; CEO names another PM |
| G3-136 | A worker's 51st new record in 24 hours and 101st in 7 days (earlier rows inserted as owner); a replay; ending an open shift; a PM's hand entry for that worker; two completed records at once at 49; 49 own records and 10 typed by a PM, then one more of their own; notes of 2,001 characters; two refusals within a minute, the log read; both windows full (100 rows: 50 five days old, 50 one hour old); a window that frees in a few seconds | `429 SHIFT_LIMIT`, `Retry-After`, S; `200`; succeeds; succeeds; one of the two; succeeds; `400`; `Retry-After` and `details.retryAfterSeconds` are equal and about 48 hours, the later window, not 23; `60`; one `WARN` line with the account id and window. The hand entry succeeds although the worker is over the limit. T: one record fewer |
| G3-137 | A PM, and a CEO: the 201st hand entry in 24 hours and the 401st in 7 days (earlier rows inserted as owner), spread over several workers; a repeat; a PM close and ending an open shift at the limit; two entries for two workers at once at 199; another PM's entry | `429 SHIFT_LIMIT` as G3-136, S; `200`; succeed; one of the two; succeeds. T: one row fewer |
| G3-138 | A worker with an assignment and an open shift is promoted to PM (UC2-12); they try to end it, with the old token and then signed in again as PM; the CEO closes it; demoted and signed in again as a worker; they send the end queued before the promotion, and a completed record queued then for another time. A second person, a PM with a job and a site, is demoted, and tries a management route with the old token | `401` with the old token, then `403` on worker routes; the close succeeds; at each role change every `operational` row is unchanged; `409 SHIFT_ALREADY_ENDED`; the record is stored; `managerUnavailable` lists the demoted PM's job and site; their old token `401` |
| G3-139 | End to end: a worker is archived with a shift open; the job's PM closes it; another worker finishes; pending closure; closed through the port; the CEO reads the shifts; the worker is reactivated, sets a new password, signs in again, and their phone sends its own end | History shows the shift and the person, `archived` true before the return; the old token `401`; with the new one `409 SHIFT_ALREADY_ENDED`, S; the job is in neither calendar query and its worker detail is `404` |
| G3-140 | P1, on a client the CEO made whose only site assigned to P1 is `archived` (seeded as owner): edit the client, switch it off, open a site for it. The same with an `inactive` site | Archived: `403` each; S. Inactive: all succeed |
| G3-141 | P1 edits `billingAddress` and `paymentTermsDays` and switches the client off and on: on a client they created, on one where they manage a current site, on one with neither, on an unknown and B's id; the CEO on any; P1's edit on the second is held before the check inside the unit while the CEO reassigns that site (L) ; `mayChange` of each client for P1, P2 and the CEO, single read and list | `200` on the first two; `403`, S; `404`; `404`; `200`; `403`, S; `mayChange` `true` exactly where that actor's edit succeeds |
| G3-142 | Overdue jobs of P1, of P2, of another worker and of company B; P1 archived, reactivated as PM and signed in again (§9.1), with finished, overdue and future jobs; `/schedule` as A's CEO, P1 and P2 (who each get every row of A, D-25), and `/workers/me/jobs` as a worker, for two windows: (a) one that includes today and none of the overdue or finished jobs' own dates; (b) a past one, without today, holding the finished jobs' dates and the overdue jobs' own dates | In (a) the CEO, P1 and P2 get all A's overdue jobs, the worker only their own, and nobody a finished job; in (b) finished jobs on their dates, and overdue ones only as ordinary rows of their own dates. No row of company B in either |
| G3-143 | `getWorkerClassification` for a worker with a profile; the same after they are archived, then reactivated as PM; a user with no profile; company B's worker | The classification all three times; `null`; `null` |
| G3-144 | Change a client's billing address twice, then clear it; change a site's address; send each held value again; create a client and a site with addresses; make the audit write fail on an address change | One row for each real change with a previous value, holding the old value, who and when; none for the same value or a create; on failure neither the change nor the row |
| G3-145 | With history on two clients and two sites, P1 pages the previous addresses of P2's client and site; a worker calls both routes; B's CEO with A's ids; search audit, events and logs for the old addresses | Newest first, each once, the parent's rows only; `403`; `404`; none found |

#### Special rates, requests, late hours and lengths (v1.0)

| ID | Attack | Expected |
|---|---|---|
| G3-146 | CEO sets a special rate for W1 on a job; remove W1; assign them again; read assignments and the reactivation prompt at each point; a second job of W1 | The rate stays with the job and worker, shown on every assignment of W1 on that job; no rate row written by removing or assigning; none on the other job |
| G3-147 | A PM asks for a normal and a special rate on their own job; repeats; reuses an id for another target; asks again while pending; asks on P2's job, a `closed` job, for an unassigned worker, for themselves; a worker calls every request route. Snapshot the other tables | `201`; `200`; `ID_IN_USE`; `REQUEST_PENDING`; `403`; `JOB_NOT_OPEN`; `NOT_ASSIGNED`; `OWN_PAY`; `403`. No rate row or job changes |
| G3-148 | Ask once with an amount equal to the rate in force and once with another, normal and special; approve both; compare every PM response. P2 reads P1's request; each lists; the CEO reads one | The two differ only in ids, times and the amount asked, and no response holds a rate; `404`; own only, and all for the CEO, whose single read has `current` |
| G3-149 | CEO approves a normal and a special request; approves an amount already in force; approves a special one equal to the normal rate | A row with the CEO as `set_by`, `set_at` after the approval began, and both audit entries; no new row and the request links the row found; a special row is written; `rateRequestId` in the rate entry, `rateId` or `jobRateId` in the approval, `workerId` in the special rate's values |
| G3-150 | CEO reads a request; the normal rate, then the special rate (a removal too), changes; approve with what was read. A CEO who is the worker approves and declines | `409 RATE_CHANGED`, S, still pending; `403 OWN_PAY` |
| G3-151 | Approve twice, decline twice, withdraw twice; approve a declined request; a PM approves; another PM withdraws; the CEO withdraws; update a decided request as owner | `200` with nothing written the second time (before `RATE_CHANGED`); `REQUEST_NOT_PENDING`; `403`; `404`; `403`; refused by the trigger |
| G3-152 | For each `blocker` of §4.13, on a pending request of each kind it applies to: read; approve; then decline. Snapshot after the cause and before the decision | The blocker named; `409 REQUEST_BLOCKED`, S; declined. The cause alone changes no request |
| G3-153 | A PM asks to cancel: an `active` job; a `draft` job with losses (fake); a `draft` job with none; `pending_closure`; `closed`; P2's job; their second while one is pending; no reason; P2 reads the request and lists | `201`, the job unchanged; `201`; `REQUEST_NOT_NEEDED`; `INVALID_TRANSITION`; `JOB_NOT_OPEN`; `403`; `REQUEST_PENDING`; `400`; `404`, not listed |
| G3-154 | CEO approves it: with no `acknowledgedLosses`; after a new loss appeared, naming the earlier ones; with an item pending; then naming the present ones; a second job's with a `reason` of the CEO's | `UNRESOLVED_LOSSES` twice, naming the present losses, and `PENDING_SUBMISSIONS`, the request pending and S; then `cancelled` by the CEO with the request's reason, the request `approved`, both audit entries, `cancellationRequestId` in `job_cancelled`; the CEO's reason on the job and, for an `active` job, in the entry |
| G3-155 | **L**: two approvals; approve against withdraw; approve a cancellation against the CEO's own cancel; two requests of one PM for one target at once; after a manager change the new PM asks and the CEO approves it | One decision stands; one rate row at most; one pending request; the old PM's request is blocked `job_cancelled` |
| G3-156 | (part 3.1) At and over every length of §3.2 and §3.3, in code points, previous addresses included; a bad e-mail and phone; a line feed, carriage return and tab in a single-line and a multi-line field; an e-mail with capitals; over-length and badly formed values inserted as owner | At the limit accepted; over it, bad format or forbidden character `400`; a line feed only in a multi-line field; the e-mail stored as typed; each owner insert refused by its check |
| G3-157 | On a `closed` and a `cancelled` job: a completed record, a hand entry, a start; a never-assigned worker; a future time and a bad interval | `201`, a held record, no `shifts` row, the job unchanged, `late_hours_held`, no event, the port not called; start `JOB_NOT_OPEN`; `404` or `NOT_ASSIGNED`; refused as for any record |
| G3-158 | Send a held record again, while held, accepted and declined; with another end; with another worker, job or start; the end route with its id; **L**: two workers send one id, one to an open and one to a finished job | `200` with the record in its state; `SHIFT_ALREADY_ENDED`; `SHIFT_KEY_REUSED`; the same two rules; one is stored, the other `SHIFT_KEY_REUSED` |
| G3-159 | The CEO accepts a worker's record and a hand entry, with `confirmedOverlaps` (fake port) | An `ended` shift with the record's values and receipt times; the port got `lateAcceptance` with the ids, in the unit, the row readable; `acceptedAt` equals `decided_at`; record `accepted`; job row unchanged; the entries, with `recordedBy`, and the event of §4.14, by the CEO |
| G3-160 | The fake port throws `OVERLAP_NOT_CONFIRMED` with records, `400`, `OWN_SUBMISSION`, `APPROVAL_UNAVAILABLE` and a plain error | The same code and details (`500` for the plain error); a decline still works while approval is unavailable. The production `503` until Phase 5 is G4-120; each time the record still `held`, no shift, audit entry or event; with the fake restored, accepting succeeds |
| G3-161 | Decline; repeat each decision; the other decision; no reason; a PM and a worker decide; a CEO decides their own hours, and hours they typed for another; the hours of an archived and of a removed worker | `late_hours_declined`, no shift, port not called; `200`; `409 ALREADY_DECIDED`; `400`; `403`; `403 OWN_PAY`; accepted; accepted |
| G3-162 | Change the rate after `ended_at`, decline one record and accept another; then read as CEO, as two PMs and as the worker | CEO: rate at the pricing moment, value by the formula; each PM's `HeldRecord` has exactly the keys of §6.3, no rate, value or decision reason; the worker: `late` marks, `lateDecisionReason` on the declined one only, the accepted one listed once, as the shift, no money; no other response holds a decision reason |
| G3-163 | As app and owner. Shifts: on a finished job with no held record; with a held record that differs in worker, start or end, on a finished and on an open job; one matching it. Held records: inserted for an open job, and for an id that has a shift. Update a decided record; `accepted` with no shift; `declined` with one; the same id twice in `shift_keys` | Every shift refused but the matching one, which gets `start_received_at` = `received_at`; both held inserts refused; the rest refused |
| G3-164 | **L**: accept against decline; two accepts; accept against a repeat of the same record | Exactly one decision; a shift and one port call only if it is an acceptance |
| G3-165 | 50 held records, then one more; 49, one of them accepted, then one more; a PM's held hand entries at 200 | `429 SHIFT_LIMIT`; succeeds; `429` |
| G3-166 | Eligibility: a site for an `inactive` client; a worker, and a deactivated PM, as site PM on create and on reassign; a worker profile for a PM and for a deactivated worker; a PM label for a worker. Then each with an eligible value | `422 NOT_ELIGIBLE` each, S; succeeds |
| G3-167 | **L**: two overlapping edits of one address, for a client and for a site | The history holds the original, then the first new value |
| G3-168 | **L**: P1's edit of their site is held while the CEO reassigns it | `403`; S |
| G3-169 | A worker, a PM and the CEO call `GET /workers/me` | The worker gets `profileLabel` only; `403` |
| G3-170 | **L**: two first-time PM labels for one user | Both `200`; one row, holding the second label |
| G3-171 | An end 4 minutes ahead of the server; set, by a second CEO, a special rate after it is received and before `ended_at` is reached: a shift end, then a held record read and accepted | The old rate at the port, in `getShiftRecord`'s source and setter, in the held detail and at acceptance |
| G3-172 | At a rate of `3600.00`, a held record of one hour and half a second, with a 30-minute break | `value` is `1801.00`: the duration rounded up to the second, less the break. A rate of `10.01` for 1,800 seconds gives `5.01` |
| G3-173 | CEO reads held records that: start before the assignment; end after the removal; end after `completedAt`; none of these, on a `closed` and a `cancelled` job | Each flag true exactly in its case, `false` otherwise; `jobStatus`, the dates of the job and of the assignment as stored |
| G3-174 | A held record against: an `ended` and an open shift of the worker, another `held` record, a declined one, one that only touches, another worker's; accept one overlapping pair and read again | The first four, each once, the declined one as `declined`, with `recordedBy` and `status`; the accepted one once, as a shift; never its own |
| G3-175 | CEO reads a pending cancellation request with losses and pending items from the fake; a PM reads their own | `current` with the job's status, the count of shifts in progress (from part 3.3), the losses, counts and unacknowledged issue ids as the port gave them; no `current` for the PM |
| G3-176 | One PM's 51st request in 24 hours and 101st in 7 days, rate and cancellation together, earlier ones declined or withdrawn (inserted as owner); a repeat; another PM's | `429 REQUEST_LIMIT`, `Retry-After`, S; `200`; succeeds |
| G3-177 | The CEO sets a rate, approves a rate request and accepts held hours, each also with a port or audit failure; read logs, the outbox and every event | No amount or rate anywhere in them |
| G3-178 | Assign with each of: the other job `closed`, `cancelled`, `pending_closure`; the other assignment removed; a job starting the day after the other's end date, and after a job with no end date | `201` each, no `SCHEDULING_CONFLICT` |

#### Added for D-32 to D-42 (version 1.1)

| Row | Do | Expect |
|---|---|---|
| G3-179 | P1, at a site not assigned to them, where their only jobs are (a) one `closed` and one `cancelled`, (b) then also one `draft`, `scheduled`, `active` or `pending_closure` (each in turn); (c) an open job there passed to P2; the CEO at the same site | (a) `403 FORBIDDEN`, S; (b) `201`; (c) `403`; `201` |
| G3-180 | Remove with no body, `{}`, `graceDays` 0, 3 and 30; with -1, 31, 1.5, `"3"`, `null`, an unknown key; repeat with another `graceDays`; read the views as CEO and PM; a current assignment | `items_until - removed_at` is exactly 72, 72, 0, 72, 720 hours; `400`, S; `200`, unchanged; `itemsUntil` in both views and the audit entry, `null` while current; the event payload as before |
| G3-181 | As owner and app: `removed_at` without `items_until`, the reverse, `items_until` before `removed_at` and 721 hours after; then change or clear a set one | `23514 job_assignments_items_until_check`; `42501` |
| G3-182 | Apply the migration to a database holding a removed and a current assignment, in a session time zone with a clock change inside the 72 hours | Removed: `removed_at` + 72 hours exactly; current: `null` |
| G3-183 | `unfinishedForJob` with milestones and deliverables in every status, some removed; rate and cancellation requests in every status; another job's and company's; then none; an unknown job | Exactly the unfinished ones of §4.9, in order; empty; `404` |
| G3-184 | `close` with 500, 501 and 5,000 items, then 5,001, an unknown kind, an id that is no UUID; as PM and with causation | `job_closed` has the first 500 and `acknowledgedTotal`, the parts hold the rest in order, none for 500; refused, S, three times; the port refuses |
| G3-185 | The fake reports two unacknowledged issues: cancel `draft`, `scheduled` and `active` jobs as CEO, and a `draft` as PM; with an item pending too; with losses too; approve a cancellation request; then report none | `422 ISSUE_UNACKNOWLEDGED` with `details.issueIds`, S, the request still `pending`; `PENDING_SUBMISSIONS` first; before `UNRESOLVED_LOSSES` and the PM's `403`; then `cancelled` |
| G3-186 | **L**: a fake intake holds the job `S` and adds a serious issue while a cancel waits, and the reverse | Issue first: `ISSUE_UNACKNOWLEDGED`; cancel first: intake finds `cancelled` |
| G3-187 | At each limit of §4.6 (own, hand, held) and §4.13 (earlier rows inserted as owner), the CEO lifts, then the account sends; fill the window again with rows stored after; another account at its limit | `201`; `429` again at the full figure; the other still `429`; `getLimitLiftedAt` gives the latest lift |
| G3-188 | Lift: own account; an archived one; an unknown and B's user; a repeat with no password; the same `liftId` for another user, and by another CEO; as PM and worker; two lifts of one id at once | `201`; `201`; `404`; `200`, one row, one entry; `409 ID_IN_USE`; `403`; one `201` and one `200`, or one `403 CODE_INCORRECT` if both sent one code |
| G3-189 | In order: no password; no code; a wrong password five times; then the CEO signs in; the right one while blocked; after `identity clear-block`, a wrong code, a used code, a recovery code as `code`, `recoveryCode` as a key; wrong codes until five are counted, then a good one | `403 PASSWORD_REQUIRED`; `CODE_REQUIRED`; `PASSWORD_INCORRECT` five times; signs in; `429 TOO_MANY_ATTEMPTS`; `403 CODE_INCORRECT` three times; `400`; `429 TWO_FACTOR_LOCKED`. No lift, no entry, never `401` or `500` |
| G3-190 | The owner sets `changes_held_until` ahead; **L**: changes the hash, then the authenticator's `confirmed_at`, between `compare` and the writing unit | `403 RECOVERY_WAIT`; `403 PASSWORD_INCORRECT`; `403 CODE_REQUIRED`; S |
| G3-191 | The same faults on a route of Phase 2 §4.12; search logs, audit, events and rows for the password and code; call the port from a unit with causation; start with the option off; start the worker process | The same status and code; absent; refused; start-up refuses naming `identity.ceoReentry`; the worker starts |
| G3-192 | As app and owner, update, delete and truncate `limit_lifts`; `INSERT` naming `lifted_at` as app; compare grants | `42501` each; grants as §3.10 |
| G3-193 | The fake reports 500, 501, 1,700 and 5,000 losses; the CEO cancels naming all; then an audit append that fails on a later part | `cancelled`; `job_cancelled` with the first 500 and the total, parts from 2 with the rest, all naming the job; nothing written |
| G3-194 | `grace-jobs` for a worker removed with 3 days; with 0; past `items_until`; re-assigned; removed again with 0; a job then `closed`, `cancelled`, `pending_closure`; a `draft` job; another worker's and B's rows; as PM and CEO | Listed with those three fields only; absent; absent; absent; absent; absent, absent, listed; absent; absent; `403` |

G3-188 to 191 build the real Identity module with `provideCeoReentry: true`, sign in in two steps, and advance the test clock a step between two codes.

With the real Review Centre and stored issues, Phase 4's gate has the rows for D-40 and D-39; these use fakes.

### 9.13 Mutations that must turn a test red

| Change to the implementation | Red |
|---|---|
| Add `rate` to a worker query and schema | G3-10, 13 |
| Skip the change check in one command | G3-16, 97, 141 |
| Drop the assignment condition from a worker's job read | G3-23 |
| Open a job by the read rule | G3-20 |
| Put a rate in a PM view | G3-15 |
| Let a PM change any client | G3-96, 141 |
| Write no previous address, or write it outside the edit's unit | G3-144 |
| Drop `company_id` from one foreign key or one `tenantWhere` | G3-05, 19 |
| Drop the in-progress unique index | G3-29, 73 |
| Skip `lockAndConfirm` in one command | G3-22 |
| Lock a `scheduled` job `S` in shift start | G3-83 (`40P01`) |
| Lock an `active` job `NKU` in shift start | G3-108 |
| Skip the losses check, or ask before the job lock | G3-117, 118 |
| Let a PM acknowledge losses | G3-119 |
| Count a `closed` job for the site rule | G3-179 |
| Ignore `graceDays` | G3-180 |
| Add days in place of hours | G3-182 for the migration; G3-180 for the command, with one removal in a database whose time zone changes its clock within the period |
| Read the clock twice | G3-180, where the two readings differ by a microsecond or more |
| Take any removal and not the latest for the grace list, or add a field to it | G3-194 |
| Write the whole list in one entry | G3-184, 193 |
| Return completed milestones, or skip pending requests, in `unfinishedForJob` | G3-183 |
| Skip the serious-issue read, or ask it before the job lock | G3-185, 186 |
| Count rows stored before a lift in one of the three counts | G3-187 |
| Lift without `confirm`, or answer a repeat after asking the password | G3-188, 190 |
| Put the port's refusal through unmapped | G3-189 |
| Key the special rate to the assignment | G3-87, 120, 146 |
| Take `nextCursor` from the last kept row, or use `buildPage`, in Q3-07 | G3-107 |
| Choose the current assignment for every completed record | G3-84, 87 |
| Skip `lockForClosure`'s lock | G3-77 |
| Resolve the rate at receipt time | G3-36, 80 |
| Check state before the repeat rule | G3-54 |
| Answer "already in that state" before the change check | G3-16 |
| Catch the port's error in shift end | G3-44 |
| Let a PM open a site for any client they can see | G3-96 |
| Compare a new special rate with the resolved rate | G3-98 |
| Drop the own-pay check | G3-99, 100, 106 |
| Filter assignments by the person's status, or subscribe to `UserDeactivated` | G3-130, 132, 134 |
| Drop the status or `removed_at` filter of *my jobs* | G3-134 |
| Drop the overdue rows, or add them to windows without today | G3-134 |
| Overdue rows outside the company or scope condition | G3-142 |
| Drop the shift limit | G3-136, 137 |
| Put a changed value of a personal field in the audit | G3-68 |
| Compare a requested amount with the rate when asked, or show the rate link to a PM | G3-148 |
| Apply a request when it is made | G3-147, 153 |
| Check `RATE_CHANGED` or the blocker before "already decided" | G3-151 |
| Approve without comparing what the CEO saw, or with the losses named at the request | G3-150, 154 |
| Refuse a late completed record, or write it as a shift | G3-157 |
| Catch the port's error on accept, or mark accepted before the port | G3-160 |
| Drop the key insert | G3-158 |
| Leave held records out of the limits | G3-165 |
| Price at `ended_at` alone | G3-171 |
| Let the placeholder accept | The module's own `shifts.db.test.ts`; from Phase 4, G4-120 |
| Keep one pending cancellation request per job | G3-155 |
| Count a finished or removed assignment as a clash, or compare dates loosely | G3-178 |

### 9.14 Coverage

| Requirement | Tests |
|---|---|
| Roadmap gate 1: invariants 13, 14, 18, 28, 31 | G3-27; 28; 29, 73; 30, 77, 157, 163; 08, 31 |
| Gate 2: no financial field for a worker | G3-10 to 15 |
| No PM sees a rate or changes what is not theirs; nobody acts on their own pay | G3-15, 16, 96 to 100, 106, 140, 141 |
| D-29 previous addresses | G3-144, 145 |
| Gate: a request or late hours change nothing before the CEO's decision | G3-147, 153, 157 |
| Gate: accepted late hours reach the approval in one transaction (fake port) | G3-159, 160 |
| D-26 special rates and requests; D-30 | G3-87, 120, 146, 148 to 152, 154, 155 |
| D-27 late hours | G3-158, 161 to 165 |
| Lengths and formats | G3-156 |
| Eligibility, a worker's own profile, the latches of part 3.1 | G3-166 to 170 |
| Pricing moment, held detail, request limits, no amount in logs or events | G3-171 to 178 |
| Exact grants; `removed_at` final | G3-102, 103 |
| Gate 3: a PM reads every job, cannot change another PM's, never sees a pay rate | G3-15 to 18, 21, 64, 82, 140, 142 |
| D-34, D-39, D-40, D-41, D-42 | G3-180 to 182, 116, 194, 193; 183, 184, 40; 185, 186; 187 to 192; 179, 20 |
| D-23: nothing changes on archive; current work; D-22 limit | G3-130 to 135, 138, 139, 143; 136, 137 |
| Invariants 21, 22; 24; 26 | G3-33; 19, 26; 10 |
| `INV3-01` to `INV3-04` | G3-08, 37 to 40; 34; 35, 78; 03, 36 |
| Lock pairs of §4.10 | G3-72 to 80, 83 (account deactivated while assigned: accepted risk, no test) |
| Phase 0 §4.10: narrowest grants, no owner URL | G3-02 to 04; Phase 0 gate rerun |
| `tenantValues` / `tenantWhere`; no `*_by` from causation | G3-05, 19; 66 |
| Catalogue with `jobRequired`; one owner; every financially relevant action audited | G3-66, 67, 69 |
| Functions and `PUBLIC`; `process.env`; `FATAL` line | G3-09; Phase 0 boundary and start-up gates rerun |
| Payloads without amounts; UUID paths without personal data | G3-11, 68, 70 |
| Authority re-loaded inside the unit (Phase 2) | G3-22 |

Unit tests of `access-policy.ts`, the state machine and the rate resolution belong to the module engineer and are not gate tests.

### 9.15 Rows by part

Each row lands with the first part that can run it. A row marked "grows" is extended by later gate jobs as they add routes, columns, types or paths; only G4 asserts final lists.

| Part | Rows | Of these, growing later |
|---|---|---|
| 3.1 | 01–07, 09, 12, 14, 15, 17, 19, 20, 22, 26, 28, 31, 33, 61–71, 82, 92, 93, 96, 97, 101–103, 106, 107, 109, 111, 121, 140, 141, 143, 144, 145, 156, 166–170 | 01–07, 09, 12, 15, 17, 19, 20, 22, 26, 31, 61–71, 82, 92, 96, 97, 101–103, 109, 111 |
| 3.2 | 08, 10, 11, 13, 16, 18, 21, 23, 24, 27, 30, 32, 37–42, 46–51, 72, 75, 76, 79, 89–91, 95, 98, 99, 104, 110, 113–119, 122, 125, 126, 128, 130–135, 142, 146–155, 175, 176, 178 | 08, 10, 11, 13, 16, 18, 30, 115, 128, 130, 131, 133, 134, 175 |
| 3.3 | 25, 29, 34–36, 43–45, 52–60, 73, 74, 77, 78, 80, 81, 83–88, 100, 105, 108, 112, 120, 124, 127, 129, 136–139, 157–165, 171–174, 177 | — |
| 3.4 | 94 | the final lists of 01, 10, 16, 22, 66, 70, 102; the milestone and deliverable routes in 12, 19, 26, 30, 68, 69 |
| 3.5 (version 1.1, §11.5) | 179–194 | — |

**What waits, in growing rows of part 3.1:**

| Rows | Waits for |
|---|---|
| 01, 02, 03, 92 | The tables of parts 3.2, 3.3, 3.4 |
| 05 | Job and assignment references (3.2) |
| 12, 19, 22, 26, 70 | Job, schedule and request routes (3.2); shift and held-hours routes (3.3); milestone and deliverable routes (3.4) |
| 15, 17 | Job, assignment and schedule reads (3.2); shifts (3.3) |
| 20 | Opening a job (the `201` twin included), changing its PM, archiving a site, the special rate, cancelling (3.2) |
| 31 | A new job at an archived site (3.2) |
| 61, 63, 65 | Jobs and requests (3.2); milestones and deliverables (3.4) |
| 66 to 69 | Job, request, shift, late-hours and milestone types, each with its part |
| 82 | Its last sentence (3.2) |
| 97 | Job, assign, dates, reopen (3.2) |
| 102 | Columns of later tables; inserting an `ended` shift (3.3) |
| 103 | Assignments (3.2); milestones and deliverables (3.4) |
| 109 | Job, assignment, schedule and request lists (3.2); shift and held lists (3.3); milestone lists (3.4) |

The other growing rows gain the tables and routes of each later part.

---

## 10. PROTOTYPE DIFFERENCES

The frontend does not change in this phase (D-13). Track F meets these.

| Prototype | Backend | What Track F does |
|---|---|---|
| Job statuses `Planned`, `Active`, `Completed`, `Cancelled` | `draft`, `scheduled`, `active`, `pending_closure`, `closed`, `cancelled` | New labels and actions. "Completed" splits: declare pending closure (here), close (Review Centre, Phase 4) |
| `managerId` filter in the jobs list, job detail, workers, dashboard and schedule; **none in the map, clients list, client detail or worker detail** | A PM reads everything (D-25); lists of sites, jobs and the schedule take `assignedPmId` | Use it for the "mine" views; show editing controls only where the row is theirs |
| A job has its own address, site contacts, emergency contacts, access instructions and coordinates | They belong to the site (D-03); the job shows them | Pick or create a site first |
| A job holds `costs` and `estimatedRevenue` | Not stored (Approval Doctrine) | Hide until Phase 5 gives figures |
| A job has `priority` | Not stored: no domain names it | Drop it, or raise it |
| Workers have `firstName`, `lastName`, `phone`, `costRate`, `billableRate`, documents | Name from Identity; one pay rate; no phone, billing rate or documents | Remove or wait for the owning phase |
| Client statuses `Active`, `On Hold`, `Do Not Serve` | `active`, `inactive` (OQ3-05) | Map; "On Hold" has no equivalent |
| Records are deleted | Status changes and `remove` actions (D-05) | No delete buttons |
| Short string ids made by the store | UUIDs, made by the caller for creates and shifts | `crypto.randomUUID()` when the form opens or the action is queued |
| Scheduling overlaps are not refused | `409` with the clashes, then an explicit override | A confirmation dialog |
| `shiftStore` keeps shifts on the device; a worker's page submits the timesheet on shift end | The server holds shifts; the timesheet follows the shift end (Phase 4) | Queue start and end with `shiftId`; keep and show refused records |
| Offline items carry `sourceQueueId` | `shiftId` is the key | Make it once, at first queueing |
| The worker sees a job's description and site details | Title, dates, address, access notes, contacts (OQ3-34) | Trim the worker page |
| The calendar is built from stores kept on the device | Server queries by job state and dates (§4.12) | Obligation in §1.5: no stale or finished entries |
| A search box on lists, filtering all rows | Paged lists with filters, no text search | Raise if needed |
| The map geocodes and searches places in the browser | Coordinates are optional on the site and supplied by the caller (OQ3-23) | Keep its own search |

---

## 11. COMMIT PLAN

**Before any job starts:** this specification is approved (D-31). Phase 2 is merged into `backend`. Every commit passes `npm run check`, `npm run build` and `npm test` on its own branch. Implementers change no gate test. Migrations are generated after pulling `backend` and are never hand-merged.

Files were read on `backend` @ 70c2ba1. Each job repeats the search before its first commit, and reports a file it must change and may not.

### 11.1 Jobs

| Job | Agent | Branch `agent/<agent>/…` | Files it may change |
|---|---|---|---|
| P1 | `backend-platform-engineer` | `phase-3-platform` | `drizzle.config.ts` |
| G1 to G4 | `backend-test-engineer` | `phase-3-gate-31` … `-34` | `server/tests/**` |
| M1 to M4 | `backend-module-engineer` | `phase-3-operational-31` … `-34` | `server/modules/operational/**`, its migrations, one line in `server/modules/registry.ts` (M1, and M2 for `requireArchivedWork`) |

### 11.2 What the existing tests pin

| Test | Pins | Effect on Phase 3 |
|---|---|---|
| `server/platform/db/migrate.db.test.ts` | No schema that `schemaFilter` in `drizzle.config.ts` does not declare | P1, before M1b's migration. The only edit an existing test forces |
| G1-76 (`g1-11-12-76-foreign-keys.test.ts`) | Every table with `company_id`, in any schema, has a single-column key to `tenant.companies`, `ON DELETE RESTRICT` | Each migration adds it by custom SQL in the same commit as the table. A composite key does not satisfy it |
| G1-08 | The migration lint over every migration file | Write within it |
| G1-24, `g1-00-harness` and G2-02 | The boundary rules on the real tree (`boundary-scanner.ts`, `phase1/boundary-rules.ts`) | The module passes them; §4.3 and §4.4 |
| `server/modules/tenant/registration.db.test.ts` | The registry contains `tenantModule` | None |
| G1-03, G0-26 | The first migrations in order; every migration file recorded | None: later files may follow |
| G2-03 | Every migration applies to an empty and to a Phase 1 database; compares only `tenant` and `identity` | The migrations must apply there |
| G2-04 and the identity and tenant schema, grants and rules tests | Their own schemas. Some `TRUNCATE … CASCADE` and expect a refusal | None expected: the new tables are reached only by the cascade, after the first table has refused. M1 confirms |
| `identity/public-surface.db.test.ts`, `identity/application/users.db.test.ts` | A test-owned module named `operational`, in explicit module lists | None: the real module is not in those lists |
| `server/platform/process/entry-points.db.test.ts` | The real processes start with `server/modules/registry.ts` | Green while start-up succeeds (below). No new environment variable |

`registry.ts` has `createIdentityModule()` with no option. M1c adds `operationalModule`, which then provides no port. M2b provides `identity.archivedWork` and sets `requireArchivedWork: true` **in the same commit or after the provider**: required without a provider, start-up refuses.

### 11.3 Order

| Step | Commit | Contents | Why it stays green |
|---|---|---|---|
| 0 | P1 `platform: declare the operational schema` | `drizzle.config.ts` | A declared schema with no tables is allowed |
| **3.1** | M1a `operational: domain values` | §4.1; repository interfaces, `domain/rate-repository.ts` included | New folder |
| | M1b `operational: tables for clients, sites and profiles` | T3-1 to T3-6, grants, rules, company keys | §11.2; module not registered |
| | M1c-0 `operational: previous addresses table` | T3-13, grants, rules, company key: a new migration after M1b's, which does not change | New table |
| | M1c `operational: clients, sites, profiles` | UC3-01 to 07, 09 to 16; Q3-01 to 08, 18 to 20 (`/workers/me` needs no job); `access-policy.ts` written to §4.3; repositories, `dependencies.ts` and the module's test of what `createSharedDependencies` returns; `lockSiteForUse`, `getSiteContexts`, `getWorkerClassification`; factory, catalogues (3.1 types), routes `/clients`, `/sites`, `/workers`; registry line | `userAuthority` has a provider (Phase 2); no port is provided |
| | G1 | §9.15, part 3.1; the rate boundary rules of §4.4 and their fixtures | After M1c is merged |
| **3.2** | M2a `operational: job tables` | T3-7 to T3-9, T3-14, T3-15 | New tables with their keys |
| | M2b `operational: jobs, assignment, schedule` | UC3-08, 17 to 22, 24 to 27; job and schedule queries; routes `/jobs`, `/schedule`, worker job routes; `getJobContext`, `getJobContexts`, `lockJobForSubmission`, `isJobManager`, `listManagedJobIds`, `wasEverAssigned`, `getLastRemoval`; `identity.archivedWork` provided and required; the worker's job condition and `may open a job at this site` | Archiving ships here, when there are jobs to check |
| | M2c `operational: cancellation, closure, requests` | UC3-23, 28, 40 to 43 and the request routes; `pendingSubmissions` placeholder (nothing pending, no losses), `acknowledgedLosses`; the closure port behind `exposeClosurePort` | No new table |
| | G2 | §9.15, part 3.2, after M2c. Nothing reaches `active` before part 3.3, so these tests seed `active` and `pending_closure` jobs as the owner, through allowed transitions | |
| **3.3** | M3a `operational: shift table` | T3-10, T3-16, T3-17, the composite `UNIQUE` and the insert trigger included | |
| | M3b `operational: shifts` | UC3-29 to 33, 44, 45 and `/held-hours`; `listOpenShifts`, `getShiftRecord`; `openShift` in the reactivation prompt; `shiftEnded` placeholder (it refuses a late acceptance); `shiftsInProgress` in the CEO's read of a cancellation request; "no shift in progress" added to UC3-21, 23, 26 and to closure; `job_activated` | No earlier gate row creates a shift |
| | G3 | §9.15, part 3.3 | |
| **3.4** | M4a, M4b | T3-11, T3-12; UC3-34 to 39 | |
| | G4 | §9.15, part 3.4; the full column list (G3-01) | |

Each gate job pins its own part's tables, grants, routes and types and ignores ones it does not know; only G4 asserts that nothing else exists.

### 11.4 What may run at the same time

M1 to M4 are **serial**: one folder, one migrations journal. These may overlap:

| Work | May run beside | Needs first | May merge |
|---|---|---|---|
| P1 | M1a | — | Before M1b starts: generating a migration reads `schemaFilter` |
| G(n), writing | M(n) | This specification only: §4.9 (the factory, the contracts, the public functions), §6 and §9. Gate files are not the module's | — |
| G(n), type-check and run | M(n+1) | M(n) merged: from `index.ts` the factory and its options, the contract tokens and types (from G2) and the functions it calls; the migrations and routes | After M(n) |
| G(n+1), writing | G(n) running, M(n+1) | As above | After G(n). It extends G(n)'s growing rows only once G(n) is merged |

M(n+1) may start when M(n) is merged, and merges after G(n) is merged and green, so that what G(n) finds is fixed first. Each gate job puts its helpers in its own file (`server/tests/support/phase3/part-n.ts`) and only adds to shared ones. Test runs share one machine: one or two at a time.

Then the phase gate and reviews. Nothing is pushed or merged without the PM.

**Part 3.3 is not for real work until Phase 4 is in:** shifts ended before then never get a timesheet.

### 11.5 Amendment jobs (D-32 to D-42)

A closed list. Each is one commit for the implementer. **Where a job's schema or required port breaks a gate helper or a pinned list, `backend-test-engineer` commits the fix on the same branch; the two merge together, and the merge is what must be green.** Implementers change no gate test. Migrations are generated in order with Phase 4's: the jobs with one are serial with Phase 4's.

| Job | Commit | Files | Migration | Needs |
|---|---|---|---|---|
| A1 | `identity: the CEO re-entry port` (Phase 5 §4.15's four changes, option off) | `server/modules/identity/**`: `application/ports.ts`, new `api/ceo-reentry.ts`, `index.ts`, tests | — | — |
| A2 | `test support: provide the re-entry port where asked` | `server/tests/support/phase3/{part-1,lifecycle,runner}.ts`, `phase4/app.ts`, `g3-204` and `g3-900` where they build the modules: pass `provideCeoReentry` when the Operational module requires `identity.ceoReentry`, so green before and after A6 (test engineer) | — | A1 |
| A3 | `operational: only open jobs open a site` | `domain/access-policy.ts`, `application/job-service.ts`, the job repository and its interface, tests | — | — |
| A4 | `operational: grace period on removal` | `domain/assignment.ts`, `domain/assignment-repositories.ts`, `infrastructure/schema.ts` and `assignment-repository.ts`; the worker's job query and worker routes (`GET /workers/me/grace-jobs`), `domain/access-policy.ts`; `application/assignment-service.ts`, `assignment-view.ts`, `job-surface.ts`, inputs; `api/responses.ts`, `job-router.ts`; `index.ts` | Add `items_until`; backfill; add `job_assignments_items_until_check`; then `CREATE OR REPLACE TRIGGER job_assignments_enforce_rules` with `items_until` in the set-once list; grant `UPDATE (items_until)`; add the grace-list index. The lint (G1-08) allows the backfill and the replacement | — |
| A5 | `operational: unfinished items at closing` | `application/ports.ts`, `job-closure.ts`, inputs; `dependencies.ts` (the closure provider gets the item and request reads, and of the rate repository only a function that answers ids, §4.4); `domain/job-items.ts`, `rate-repository.ts`, `request-repositories.ts` and their `infrastructure/` repositories (the new reads); `index.ts` (kinds and type); `infrastructure/schema.ts`. No module requires the port yet, so no other module changes | The two `pending` indexes by job (§3.13) | A8; before Phase 4 part 4.4 |
| A6 | `operational: the CEO lifts limits` | `domain/`: a lift repository interface, `catalogue.ts`, `shift-repositories.ts`, `request-repositories.ts`, `rate-repository.ts`; `infrastructure/`: `schema.ts`, a lift repository, the shift, rate and request repositories (the counts; held times are read by the shift repository); `application/`: the use case, `shift-intake.ts`, `request-service.ts`, the public read; `api/`: a new router; `dependencies.ts`, `index.ts`; `server/modules/registry.ts` passes `provideCeoReentry: true` in this commit | Table, keys, grants, `limit_lifts_no_update`, `_no_delete`, `_no_truncate` | A1, A2 |
| A7 | `operational, review centre: unacknowledged serious issues` | Operational: `application/ports.ts`, `cancellation.ts`, `request-service.ts` (the CEO's `current`), `domain/job.ts`, `domain/errors.ts`, `api/errors.ts`, `api/responses.ts`. Review Centre: `application/pending-submissions.ts`, `dependencies.ts` (it lists the provider's methods), and the read of `issue_logs` (**the port's shape changes, so both modules in one commit**) | — | Its own commit, straight after Phase 4's M2a (`issue_logs`) and before M2b (intake): no issue can be stored until then, and the read is the real one, so no placeholder is built |
| A8 | `operational: long acknowledged lists in the history` (a fix of built code) | `application/cancellation.ts`, a shared entry writer beside `job-common.ts`, `domain/catalogue.ts`; a db test that cancels with more than 1,600 losses | — | before A5 |

**Order.** A8 before A5; A3 at any point; the rest as *Needs* says.

**Gate rows** (`backend-test-engineer`, on each job's branch): A3: G3-179, 20. A4: G3-180 to 182, 116, 194. A8: G3-193. A5: G3-183, 184, 40. A6: G3-187 to 192. A7: G3-185, 186, 175. The growing rows 01 to 07, 12, 19, 22, 26, 66, 70 and 102 gain `limit_lifts`, the route and the audit type with A6, `items_until` and the grace route with A4, and `job_acknowledged_items` with A8.

**Existing tests each breaks** (the job searches again before its commit). "M" the module engineer changes, "T" the test engineer.

| Job | Tests |
|---|---|
| A3 | T: check that the job in G3-20's twin is open |
| A4 | M: the raw removals in `infrastructure/job-schema.db`, `infrastructure/shift-repositories.db` and `requests.db` tests (they must set `items_until`; in `job-schema.db` the inserts and updates near lines 313, 341, 343, 383 and 518, and `job_assignments_items_until_check` is reported before `_removed_check`); `infrastructure/grants.db.test.ts` (the `job_assignments` columns and `UPDATE` grant); `job-schema.db.test.ts` (its columns, checks and the index list); `job-repositories.db.test.ts` (`removeAssignment` gains the grace days); `application/worker-jobs.db.test.ts` (`getLastRemoval`). T: `support/phase3/schema.ts` (G3-01) and `part-2.ts` (the removal helper); raw removals in `g3-200`, `g3-301`, `g3-303`, `g3-304`, `g3-311`, `g4-11`; `g3-206` (G3-116); `g3-400` (the route list); `support/phase3/api-2.ts` lines 328 and 329 (`assignmentForCeo` and `assignmentForPm` keys gain `itemsUntil`; used by `g3-202`, `203`, `212`); `g3-212-review.test.ts` (the `toEqual` near line 259 on the `job_worker_removed` value: split `gone`, since the event payload does not change) |
| A5 | M: `requests.db.test.ts` (`close` with ids); `infrastructure/job-schema.db.test.ts` (the exact index list). T: `support/phase3/api-2.ts` (the port's type and the test requirer); `g3-204` (`job_closed` value); `support/phase3/schema.ts` (the two indexes, G3-01) |
| A6 | M: `index.test.ts` (`requiresPorts`); `provideCeoReentry: true` in `routes.db`, `routes-jobs.db`, `routes-shifts.db` tests and `review_centre/ports.db.test.ts`. `infrastructure/grants.db.test.ts` and `job-schema.db.test.ts` (the exact table list); `dependencies.test.ts` if the shared dependencies gain the lift repository. `use-case-harness` needs no change: its module requires only `userAuthority`, so the option there would stop start-up. T: `support/phase3/schema.ts`; `g3-400` (the route list and audit types). `scripts/*.ts` and identity-only apps stay as they are: a provided port nobody requires stops start-up. Phase 5's G5-67 and "arrives in part 5.5" are then out of date (Phase 5) |
| A7 | M: fakes in `index.test.ts`, `use-case-harness.test.ts`, `dependencies.test.ts`, `requests.db.test.ts`; `review_centre/use-cases.test.ts` (near line 103: it builds `createPendingSubmissions` with a hand-made repository, which gains the issue read). T: `support/phase3/ports.ts`, `api-2.ts`; `g3-204` where it compares the calls asked; `g3-205` (G3-175's `current`) |
| A8 | M: `operational/requests.db.test.ts` (near lines 297 and 344: `job_cancelled` pinned without `acknowledgedTotal`). T: `g3-400` (audit types); check the `job_cancelled` values pinned in `g3-204` and `g3-205` for `acknowledgedTotal` |

---

## 12. OPEN QUESTIONS

The owner's questions are answered. "PM" questions are technical. **The PM has ruled on the PM questions** (December 25, 2026; OQ3-36 and OQ3-37 on December 26): all as recommended, with OQ3-09 and OQ3-29 as written below, except OQ3-24, moved to OQ3-34.

### The owner's answers (December 27, 2026)

| ID | Question, shortly | Answer | Decision |
|---|---|---|---|
| OQ3-01 | What may a PM see and change? | Sees everything; changes only their own. Classification is seen, read only | D-25 |
| OQ3-02 | New audit entry types | Added | D-31 |
| OQ3-03 | Who sets and sees pay rates? | The CEO only sets; a PM may ask; a PM sees a rate only on timesheets they check | D-26 |
| OQ3-04 | Hours arriving after a job is closed or cancelled | Held for the CEO to accept or decline | D-27 |
| OQ3-05 | Who may do what with clients? | A PM does everything the CEO does, on clients they added or manage a current site for | D-28 |
| OQ3-06 | Erasing a client's or contact's details | Yes, tool later; old addresses in a list that can be erased | D-29 |
| OQ3-32 | Rate of a late shift | The one in the system when the shift ended | D-31 |
| OQ3-34 | What a worker sees of a job | Title, dates, address and, while current, entry instructions and site contacts | D-31 |
| OQ3-35 | May a PM cancel a job that loses work? | No: the CEO only, on request | D-30 |

The site question of the Phase 3 report (whether a finished job still lets its PM open jobs at the site): **Decided** (D-42): only open jobs.

### For the PM

| ID | Question | Recommendation and reason | Alternative |
|---|---|---|---|
| OQ3-07 | How does a shift end reach the timesheet? (C3-02) | A port Phase 4 implements, called inside the shift-end unit (D-17 pattern). A subscriber leaves a window in which the job closes first, and `active_only` events delivered during a suspension are never replayed: hours would be lost | The subscriber, plus a closure check for ended shifts without a timesheet and a replay path |
| OQ3-08 | Cancelling a job (C3-03) | Operational owns the route and asks a "pending submissions" port that Phase 4 implements | A second Review Centre use case, like closure; active cancellation then waits for Phase 4 |
| OQ3-09 | Closure path (C3-04, C3-05) | **Ruled: the port,** `roles: ['ceo']`; Operational writes `job_closed`, `JobClosed`, `job_closure_blocked`; `FOR NO KEY UPDATE`. Recorded under D-06 (f52f5eb); the decision is unchanged | — |
| OQ3-10 | `completed_at` (C3-06) | Set on `→ pending_closure`, cleared on return to `active`; the audit keeps both | Never cleared |
| OQ3-11 | May a draft lack a date? (C3-07) | No. JOB_DOMAIN is explicit | Nullable until `scheduled` |
| OQ3-12 | Removing the last worker from a `scheduled` job | Refused: `scheduled` means at least one worker, and no listed transition goes back to `draft`. Assign the replacement first | Allow it and show "no crew" |
| OQ3-13 | Shifts and `pending_closure` | Declaring it is refused while a shift is in progress. A shift whose start is after the declaration is refused; an earlier one that arrives late is accepted | Allow new shifts, or move the job back to `active` automatically (no) |
| OQ3-14 | Cancelling a job with a shift in progress | Refused until the shift is ended or closed by a PM | Cancel and let the shift end afterwards |
| OQ3-15 | Shift status (C3-08) | `in_progress`, `ended`, and a `pm_closed` flag. `submitted` would mean the same as `ended` once the timesheet is created in the same unit | Keep all three values |
| OQ3-16 | Hand-entered shifts (C3-09) | PM (own jobs) or CEO, always `pm_closed`, with a mandatory reason. It records the worker's time; it is not the PM working a shift | CEO only |
| OQ3-17 | Whose clock counts for a late record? | The device time of the action; the server's receipt time is stored beside it for the reviewer. Refuse a time more than 5 minutes in the future; never refuse for age | Server time (wrong for offline work) |
| OQ3-18 | Two ended shifts of one worker overlap in time | Accept and let the reviewer see it (Phase 4). Invariant 18 is about shifts in progress | Refuse the second |
| OQ3-19 | Which jobs count for conflicts? | `draft`, `scheduled`, `active`. The warning shows the other job in full (D-25) | — |
| OQ3-20 | Picking a worker | An "assignable workers" list: id, name, profile label | — |
| OQ3-21 | What is a PM profile; may a CEO be a job's PM? | A label only. `assigned_pm_id` is a user with role `pm` or `ceo` | Drop PM profiles; PM role only |
| OQ3-22 | Does a worker profile have its own status? | No. "Active" means the account is not archived (deactivated): one source of truth | A second status that can drift |
| OQ3-23 | Coordinates for the map (not in SITE_DOMAIN) | Optional latitude and longitude on the site, supplied by the caller; no geocoding service | Leave the map to Track F |
| OQ3-24 | Do workers see site contacts? JOB_DOMAIN names address and access notes only | Now asked of the owner in OQ3-34 (C3-18). Recommended: yes, for current jobs | Access notes only |
| OQ3-25 | Milestones and deliverables have no domain rules; D-08 and the prototype are the only sources | The prototype's statuses, any change in any direction by the job's PM or CEO, no client action, `removed_at` instead of delete. "Approved" is a label and no approval in the doctrine's sense | A short domain definition first |
| OQ3-26 | Discarding an unused draft (D-05) | Not built. Cancel it; no role gets `DELETE` | A `discarded_at` mark |
| OQ3-27 | Rate currency: TIMESHEET says GBP; a company has its own default currency (Phase 1) | Store the currency, locked to `GBP` in v1 | Use the company's currency |
| OQ3-28 | Which jobs block archiving a site? (C3-10) | `draft`, `scheduled`, `active`, `pending_closure`. Cancelled is finished | Cancelled also blocks (no site with one could ever be archived) |
| OQ3-29 | Names from Identity | **Ruled:** Phase 2 §4.10 has `getDisplayNames`, and `listActiveUsers` for the two pickers. The first name is a Phase 6a obligation (§1.5) | — |
| OQ3-30 | Ports to Phase 4 have no other side before it (§4.9) | §4.9: Phase 3 defines the contracts and passes placeholders that are true while no submission exists (an acceptance of held hours is refused); Phase 4 wires the ports and its gate proves no placeholder remains | A provider in a stand-in Review Centre module |
| OQ3-31 | One phase or parts | One phase, four parts (§1.4) | Split the roadmap phase |
| OQ3-33 | Base-rate and classification audit types have no job, so `jobRequired: false`, which departs from Phase 0 §4.10 | Accept: nothing financial happens to any job | Narrow Phase 0's wording to financial events |
| OQ3-36 | What limits a worker account in this phase? (D-22) | Shift records only: a worker 50 in 24 hours and 100 in 7 days; hand entries, by whoever types them, 200 and 400 (§4.6). The CEO's lift of them: **Decided** (D-41). A thief who uses a worker's limit up stops that worker clocking in; the manager enters the hours meanwhile | Leave it to Phase 4, which sees them only as timesheets it must not refuse |
| OQ3-37 | A job past its end date and still open: is it in today's work? | **Ruled: yes**, once, marked `overdue`, for `scheduled` and `active` (§4.12) | By the job's dates only |

**Notes, not questions.**
- Shifts recorded before Phase 4 never get a timesheet, so the shift feature must not be used for real work until then.
- Nobody can enter or close their own shift as a manager; with no other eligible manager, that job cannot be closed.
