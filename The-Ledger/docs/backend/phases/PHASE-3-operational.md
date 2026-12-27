# PHASE 3 — OPERATIONAL MODULE

Version: DRAFT v0.9.7 — corrections from the independent check (change log below)
Status: **DRAFT.** Nothing is approved.
Author: `backend-architect`
Branch: `agent/backend-architect/phase-3-spec` (from `backend` @ 2e6a508)

Every choice the sources do not settle is a question in §12, numbered `OQ3-nn`. The text describes the recommended answer. Where sources disagree, §2.3 lists the disagreement (`C3-nn`).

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

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 3)

| ID | Item | Part (§1.4) |
|---|---|---|
| S3-01 | `operational` schema and the Client → Site → Job hierarchy (D-03) | 3.1, 3.2 |
| S3-02 | Client lifecycle | 3.1 |
| S3-03 | Site lifecycle (`active ↔ inactive`, `→ archived` by the CEO only, no open jobs) | 3.1 |
| S3-04 | Worker profiles with classification (CEO only, audited); PM profiles | 3.1 |
| S3-05 | Rates: profile base rate and job assignment override | 3.1, 3.2 |
| S3-06 | Job state machine, cancellation, PM reassignment; `closed` only through the Review Centre (D-06) | 3.2 |
| S3-07 | Worker assignment with date-level conflict detection and audited override | 3.2 |
| S3-08 | Schedule view as a projection of jobs and assignments | 3.2 |
| S3-09 | PM scope; the worker's view of assigned jobs with no financial field | all |
| S3-10 | Shift start and end, one in-progress shift per worker, `pm_closed`, late offline records | 3.3 |
| S3-11 | Lifecycle exits instead of deletes (D-05) | all |
| S3-12 | Job milestones and deliverables (D-08) | 3.4 |
| S3-13 | The Job, Site, Scheduling and Worker Classification audit types, and the roadmap's events | all (§7, §8) |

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
3. A PM cannot read or change another PM's job (see OQ3-01).

Doctrines verified: job attribution, structural invariants, worker financial invisibility.

### 1.4 Build it as one phase in four parts (OQ3-31)

The module is too large for one implementation job. One specification, one phase gate, one owner stop at the end; each part is its own implementation job with its own tests, merged in order.

| Part | Contents | Needs |
|---|---|---|
| 3.1 | Clients, sites, contacts, worker and PM profiles, rates, the scope policy | Phase 2 merged |
| 3.2 | Jobs, state machine, assignment, conflicts, schedule | 3.1 |
| 3.3 | Shifts and late offline records | 3.2 |
| 3.4 | Milestones and deliverables | 3.2 |

Phase 4 needs 3.1 to 3.3. Only Phase 6a needs 3.4.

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
| 4 | **Self-approval.** A PM can set a rate override, enter a shift by hand or close one, and may then approve the timesheet for it. Phase 3 records who did each (`set_by`, `recorded_by`, `pm_closed_by`) and hands all three over (§4.9). Phase 4 puts the question to the owner: may the same person approve? |
| 4 | **Nobody approves their own timesheet**, the CEO included (Phase 3 already refuses a base rate, rate override, PM close or hand entry on one's own work: `OWN_PAY`) |
| 4 | Flag a shift that ends after the worker's removal (`endedAt` after `removedAt`, §4.9) or after the job's `completed_at` (read with `getJobContext` at intake: reopening clears it) |
| 4 | Flag overlapping shifts of one worker across **all** jobs, whoever manages them, by comparing its own timesheet records (every shift ended from Phase 4 on reaches it through the port) |
| 4 | Decide what a PM sees of rate and value on a timesheet. TIMESHEET_DOMAIN lets a PM approve own-job timesheets, which carry both; the rate equals the base rate where there is no override (OQ3-03) |
| 4 | A rejected timesheet is corrected on a **new timesheet submission** (hours, break, notes: TIMESHEET_DOMAIN, Correction and Resubmission). The shift stays as recorded |
| 4 | Call `lockAndConfirm(uow, ['ceo'])` before `lockForClosure` (a port implementation cannot call another port), and count pending submissions **after** it, never before |
| 4 | Answer `lossesForJob` with what cancelling or closing a job would lose for good: hours and costs rejected or withdrawn and not re-sent |
| 4 | Wire the three ports, require them, and prove no placeholder remains (§4.9). **Part 3.3 is not for real work before this** |
| 4 | Show the reviewer that a shift starts before its assignment (`startedAt` before `assignedAt`, §4.6) |
| 4 | Submission limits (D-22) never count or refuse the timesheet made by `shiftEnded`: a refusal there would keep the shift open. Shift records are bounded here (§4.6) |
| 4 | Warn reviewers before the shift limits of §4.6 are reached (Phase 4 §4.15 holds the figures). Phase 3 only logs a refusal |
| 4 | A reactivated worker can correct work rejected before they left, and work already decided does not come back as theirs to do (D-23) |
| Track F | **Calendar screen (D-23).** Build it only from `/schedule` and `/workers/me/jobs`; fetch again after every sign-in and drop cached entries the answer no longer holds; show a `pending_closure` job as completed; show an `archived` person's name, marked, and never offer them in a picker; one entry per job; show an `overdue` job in Today, marked, on today and on its own dates, not on the days between; give the CEO's job and site lists the `managerUnavailable` filter. Test with the data of G3-134 |
| Track F | **By Worker view** (SCHEDULING_DOMAIN): built from `/schedule` crew lists and the worker list. A PM's view covers their own jobs; a clash elsewhere shows when assigning |
| Track F | **Client form.** A project manager's edit form leaves out `paymentTermsDays` and `billingAddress`: a `PATCH` naming either is `403`. The create form may send them (§4.3) |
| 9 | **End of an archive** also waits for an open shift (D-19). Through a port, Operational takes the leaver's worker profile `FOR NO KEY UPDATE`, which a PM's close holds `FOR SHARE`, then reads `listOpenShifts(uow, { jobIds: [], workerIds })`. No new read is needed and none is built here |
| 9 | At the end of an archive and on erasure, have Operational overwrite `shifts.device_id` and the person's `profile_label`s (§3.11) |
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
| D-02 | Four roles; "PM scope stays as documented (own jobs and sites). No change to what a PM sees" |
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
| C3-01 | Roadmap and gate: a PM acts only on own jobs and sites. The owner: roles and permissions will be redesigned entirely, do not enforce permission keys or change PM visibility meanwhile. D-02 reads the two as compatible | 01 |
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
| C3-15 | SITE_DOMAIN says neither who may create a site nor that a PM's new site is assigned to them. **Both rules are this specification's own:** CEO or PM; a PM only for a client in their change scope (§4.3), and is then the assigned PM | OQ3-05 |
| C3-16 | JOB_DOMAIN: a PM or the CEO cancels a `draft` or `scheduled` job. But a PM can reject a cost, cancel and acknowledge the loss alone. **This specification is narrower than the frozen domain:** a job with losses is cancelled by the CEO only | OQ3-35 |
| C3-17 | TIMESHEET_DOMAIN: a shift captured offline is kept and completes on reconnection (Open Shifts; the timesheet queued with the shift end). The limit of §4.6 refuses a record for a while, and if the job closes or is cancelled first the offline shift is lost (OQ3-04). **The limit stands, on the owner's authority:** D-22 | OQ3-36 |
| C3-18 | JOB_DOMAIN (Worker visibility of job details) and SITE_DOMAIN (Worker) list the title, address, access notes and own submissions, **not site contacts**. This specification shows them for current work, because D-03 puts site contacts on the site record, kept here apart from the access notes | OQ3-34 |
| C3-19 | TIMESHEET_DOMAIN (Job Attribution; constraint 4): a shift starts only on a job the worker is **currently** assigned to. §4.6 accepts a completed record or hand entry on an earlier or later assignment. **The plan is followed:** work done offline must not be lost, and the reviewer sees that it starts outside the assignment | — |
| C3-20 | SCHEDULING_DOMAIN (By Worker view) asks which workers are free on a date. No query of its own is built: the screen is made from `/schedule`'s crew lists and the worker list. A PM sees who is free only among their own jobs, and otherwise learns of a clash when assigning | — |
| C3-21 | SITE_DOMAIN (Worker; Access Notes) and JOB_DOMAIN (Worker visibility of job details) give access notes to an assigned worker, and an assignment outlasts the work. **This specification stops them at `pending_closure`** (§6.3), as SITE_DOMAIN's summary supports: current jobs only | OQ3-34 |

---

## 3. DATA MODEL

### 3.1 Conventions

1. One schema, `operational`. Phase 0 §3.1 and Phase 1 §3.1 apply: `uuid` keys, `timestamptz`, explicit constraint names, no hard deletes (no runtime role has `DELETE` or `TRUNCATE`, and triggers refuse both).
2. **Every table has `company_id uuid NOT NULL`**, with the foreign key to `tenant.companies` added by custom migration.
3. **Every reference between tables is a composite key that includes `company_id`**, so a row can never name another company's row. Each referenced table has a primary key or `UNIQUE` on `(company_id, <id>)`. **An id a caller supplies is never unique on its own**: a single-column key would tell one company that another holds an id. Every read uses `tenantWhere`; another company's id answers exactly as an unknown id (`404`).
4. **Staff are referred to by `(company_id, user_id)`** to `identity.users` `[Phase 2]`; like the keys to `tenant.companies`, these are added by custom SQL, because a module cannot import another's tables. The exception is `worker_id` on `worker_rates` and `job_assignments`, which references the worker profile only (the profile references the user), and on `shifts`, where it has no key of its own: the composite key to `job_assignments` covers it. **Every table with a caller-made id has `created_by` and `created_at`**, whether or not its table below lists them; on `shifts` the creator is `recorded_by` and there is no separate `created_by`. `worker_id` and `pm_id` in domain language are the user id. No table holds a staff name or address (D-19).
5. Text rule of Phase 1 §3.1.9. Multi-line fields (`description`, `notes`, `access_notes`, reasons) also allow a line feed.
6. "Immutable" below is enforced by the column grant and a trigger. `company_id`, primary keys, `created_at` and `created_by` are immutable in every table and are not repeated. Mutable tables carry `updated_at`.

### 3.2 T3-1 `operational.clients`

| Column | Type | Null | Rules |
|---|---|---|---|
| `client_id` | `uuid` | no | Made by the caller (§4.11). PK is `(company_id, client_id)` |
| `name` | `text` | no | 1–200. May be a person's name |
| `status` | `text` | no | `active` \| `inactive`; default `active` |
| `email`, `phone`, `billing_address` | `text` | yes | Personal data possible |
| `payment_terms_days` | `integer` | yes | 0–365. Commercial: CEO and PM only |
| `created_by`, `created_at` | | no | |

Indexes `(company_id, client_id)` (the key), `(company_id, status, client_id)`. No portal flag: Phase 6a owns portal accounts, and a flag here would be a second source of truth (SITE_DOMAIN lists one).

### 3.3 T3-2 `operational.sites` and T3-3 `operational.site_contacts`

`sites`:

| Column | Type | Null | Rules |
|---|---|---|---|
| `site_id` | `uuid` | no | Made by the caller. PK `(company_id, site_id)`; also `UNIQUE (company_id, site_id, client_id)` |
| `client_id` | `uuid` | no | FK `(company_id, client_id)`. **Immutable** (SITE_DOMAIN constraint 1; invariant 14) |
| `name` | `text` | no | 1–200 |
| `address_street`, `address_city`, `address_postcode`, `address_country` | `text` | no | Country is ISO 3166 alpha-2 |
| `site_type` | `text` | no | The ten codes of SITE_DOMAIN, Site Types |
| `status` | `text` | no | `active` \| `inactive` \| `archived`; default `active` |
| `assigned_pm_id` | `uuid` | yes | User reference |
| `access_notes` | `text` | yes | ≤ 4000. Sensitive: never in audit values, events or logs |
| `latitude`, `longitude` | `double precision` | yes | Both or neither; in range (OQ3-23) |
| `archived_at`, `archived_by` | | yes | Set together, only with `archived` |

An archived row refuses every update (invariant 31). Indexes `(company_id, client_id, site_id)`, `(company_id, assigned_pm_id, site_id)`.

`site_contacts` (D-03): `contact_id` (made by the caller; PK with `company_id`); `created_by`; `site_id` (immutable, FK); `kind` (`site` \| `emergency`); `name` (1–200); `role`, `phone`, `email` (nullable); `removed_at`, `removed_by` (nullable, set once). All personal data. Index `(company_id, site_id, contact_id)`.

### 3.4 T3-4 `operational.worker_profiles` and T3-5 `operational.pm_profiles`

| Table | Columns | Key |
|---|---|---|
| `worker_profiles` | `user_id`; `classification` `NOT NULL`, `employee` \| `contractor` (invariant 21); `profile_label` (nullable, ≤ 50, **not authorisation**, D-02) | PK `(company_id, user_id)`; FK to `identity.users` |
| `pm_profiles` | `user_id`; `profile_label` | Same (OQ3-21) |

No name, phone, address or status column (OQ3-22). There is no `subcontractor` value (invariant 22).

### 3.5 T3-6 `operational.worker_rates` and T3-7 `operational.assignment_rates`

**The only two tables that hold money.** Both are append-only: no `UPDATE` at all.

| Table | Columns |
|---|---|
| `worker_rates` | `rate_id` PK; `worker_id` (FK to the profile); `rate numeric(10,2)` > 0; `rate_currency` = `GBP` (OQ3-27); `set_by`; `set_at`; `seq bigint GENERATED ALWAYS AS IDENTITY` |
| `assignment_rates` | `assignment_rate_id` PK; `assignment_id` (FK); `rate numeric(10,2)` > 0 or `NULL` (override removed); `rate_currency`; `set_by`; `set_at`; `seq bigint GENERATED ALWAYS AS IDENTITY` |

`set_at` is `clock_timestamp()`, taken after the worker lock (§4.10; for a new profile, after its insert), so the order of rows is the order of the writes. The rate at a moment is the newest row with `set_at` ≤ that moment, **newest meaning by `set_at`, then by `seq`** where two are equal. Rate resolution (TIMESHEET_DOMAIN, Rate Model): the assignment's rate if one is in force, else the profile's base rate, with `rate_source` `job_assignment_override` or `worker_profile`. If a device time is earlier than the first base-rate row, the first row applies. A profile is created together with its first rate (one transaction), so a rate always exists (OQ3-03). A request to set the rate already in force writes no row; for an assignment it is compared with that assignment's own override rows only, **never with the base rate**, or the answer would reveal it. Indexes `(company_id, worker_id, set_at)`, `(company_id, assignment_id, set_at)`.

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
| `closure_notes` | `text` | yes | Only in `closed` |
| `cancelled_at`, `cancelled_by` | | yes | Set together, exactly in `cancelled` |
| `cancellation_reason` | `text` | yes | Required when cancelled from `active` |

A trigger allows only the status changes of §4.2 and freezes every column of a `closed` or `cancelled` job. Indexes, each ending `scheduled_date, job_id`: `(company_id, …)`, `(company_id, assigned_pm_id, …)`, `(company_id, site_id, …)`, `(company_id, client_id, …)`, `(company_id, status, …)`. Also `(company_id, assigned_pm_id, status, job_id)`, for `listManagedJobIds`.

No revenue, cost, estimate or margin column (Approval Doctrine).

### 3.7 T3-9 `operational.job_assignments`

`assignment_id` (PK with `company_id`); `job_id`, `worker_id` (FKs; immutable); `assigned_by`, `assigned_at`; `removed_by`, `removed_at` (set once, together). Both times are `clock_timestamp()`, taken after the worker lock (`assigned_at` as the column default). Partial unique `(company_id, job_id, worker_id) WHERE removed_at IS NULL`. Also `UNIQUE (company_id, assignment_id, job_id, worker_id)` for shifts. Indexes `(company_id, worker_id) WHERE removed_at IS NULL` and `(company_id, job_id, worker_id)` with no predicate. Rows are history: a removal and re-adding make two rows. **Closing or cancelling a job ends no assignment**, so a worker's "current" rows build up over the years; conflict, schedule and worker queries select by the job's status and dates.

### 3.8 T3-10 `operational.shifts`

| Column | Type | Null | Rules |
|---|---|---|---|
| `shift_id` | `uuid` | no | **Made by the client.** PK is `(company_id, shift_id)` |
| `assignment_id`, `job_id`, `worker_id` | `uuid` | no | One composite FK to `job_assignments`, so no shift exists without an assignment (TIMESHEET constraint 4). Immutable |
| `status` | `text` | no | `in_progress` \| `ended` (OQ3-15) |
| `started_at` | `timestamptz` | no | Device time (OQ3-17). Immutable |
| `ended_at` | `timestamptz` | yes | Null exactly when `in_progress`; `> started_at` |
| `break_minutes` | `integer` | no | Default 0; ≥ 0 and less than the duration, so hours are positive (TIMESHEET constraint 2) |
| `notes` | `text` | yes | Entered at end; 1–2,000 |
| `device_id` | `text` | yes | 1–100 |
| `offline_queued` | `boolean` | no | Set if either action was queued |
| `start_received_at` | `timestamptz` | no | Server clock. Immutable |
| `end_received_at` | `timestamptz` | yes | Server clock |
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

`ledger_app` only: `SELECT`, and column-level `INSERT` and `UPDATE` exactly as below. `ledger_worker` and `ledger_runtime` get **nothing** in `operational`: this phase has no subscriber. A later phase that needs a read adds its own narrow grant, and never on the rate tables.

**Inserts name exactly the granted columns**, in parameterised `sql` templates: PostgreSQL checks the privilege on every column named, `DEFAULT` included, and Drizzle's insert builder names them all (Phase 0 §3.5, "Writers use explicit column lists"; Phase 1 §3.5).

| Table | `INSERT` columns (all with `company_id`) | `UPDATE` columns |
|---|---|---|
| `clients` | `client_id, name, email, phone, billing_address, payment_terms_days, created_by` | `name, status, email, phone, billing_address, payment_terms_days, updated_at` |
| `sites` | `site_id, client_id, name, address_street, address_city, address_postcode, address_country, site_type, assigned_pm_id, access_notes, latitude, longitude, created_by` | `name`, the four address columns, `site_type, status, assigned_pm_id, access_notes, latitude, longitude, archived_at, archived_by, updated_at` |
| `site_contacts` | `contact_id, site_id, kind, name, role, phone, email, created_by` | `kind, name, role, phone, email, removed_at, removed_by, updated_at` |
| `worker_profiles` | `user_id, classification, profile_label, created_by` | `classification, profile_label, updated_at` |
| `pm_profiles` | `user_id, profile_label, created_by` | `profile_label, updated_at` |
| `worker_rates` | `rate_id, worker_id, rate, rate_currency, set_by` | none |
| `assignment_rates` | `assignment_rate_id, assignment_id, rate, rate_currency, set_by` | none |
| `jobs` | `job_id, client_id, site_id, title, description, assigned_pm_id, scheduled_date, scheduled_end_date, created_by` | `title, description, status, assigned_pm_id, scheduled_date, scheduled_end_date, completed_at, closed_at, closed_by, closure_notes, cancelled_at, cancelled_by, cancellation_reason, updated_at` |
| `job_assignments` | `assignment_id, job_id, worker_id, assigned_by` | `removed_at, removed_by, updated_at` |
| `shifts` | `shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at, break_minutes, notes, device_id, offline_queued, end_received_at, pm_closed, pm_closed_by, pm_close_reason, recorded_by` | `status, ended_at, break_minutes, notes, device_id, offline_queued, end_received_at, pm_closed, pm_closed_by, pm_close_reason, updated_at` |
| `job_milestones` | `milestone_id, job_id, title, description, status, target_date, completed_date, created_by` | `title, description, status, target_date, completed_date, removed_at, removed_by, updated_at` |
| `job_deliverables` | `deliverable_id, job_id, title, description, status, issued_date, created_by` | `title, description, status, issued_date, removed_at, removed_by, updated_at` |

So a client is inserted only `active`, a site only `active`, a job only `draft`; no closure, cancellation, archive or `removed_*` column can be inserted. `set_at`, `seq`, `assigned_at`, `start_received_at`, `created_at` and `updated_at` are **column defaults and not granted**; `clock_timestamp()` runs at the insert, so after the lock. A shift may be inserted as `ended`, because a completed or hand-entered record is. A milestone's or deliverable's `status` is granted: it gates nothing (OQ3-25). A test that needs a past `set_at` or `assigned_at` inserts as owner.

### 3.11 Where personal data sits

| Person | Columns | Erasure (OQ3-06) |
|---|---|---|
| Client (may be a person) | `clients.name`, `email`, `phone`, `billing_address`; `sites.name`, address, coordinates, `access_notes` | Overwritten in place; ids and history stay |
| Site and emergency contacts | `site_contacts.name`, `role`, `phone`, `email` | Same |
| Staff | **No name, address or phone in this module** (D-19). About a worker or PM: `shifts.device_id`, `worker_profiles.profile_label`, `pm_profiles.profile_label` | Identity's job for the account; these three are overwritten at the end of the archive and on erasure (§1.5, Phase 9) |

Free text (titles, descriptions, notes, reasons) can name anyone. It is not guaranteed erasable by rule; the erasure command must be able to overwrite it.

**Obligation on that later command (not built now).** The triggers freeze archived sites, `closed` and `cancelled` jobs and `ended` shifts, for the owner too. Its migration must open a narrow exception, for these columns only: `clients.name`, `email`, `phone`, `billing_address`; `sites.name`, the four address columns, `latitude`, `longitude`, `access_notes`; `site_contacts.name`, `role`, `phone`, `email`; `jobs.title`, `description`, `closure_notes`, `cancellation_reason`; `shifts.notes`, `pm_close_reason`, `device_id`; `profile_label` of both profile tables; `title` and `description` of milestones and deliverables. The copy of a cancellation reason in the audit log stays (C3-13).

### 3.12 Constraint names and triggers

Pattern of Phase 1 §3.1.10. Every table also has `<table>_company_id_fkey` (to `tenant.companies`) and, for each user column, `<table>_<column>_fkey` (to `identity.users`), except `worker_id` on `worker_rates` and `job_assignments`, whose key of that name is to `worker_profiles`, and on `shifts`, where `shifts_assignment_id_fkey` covers it (§3.1). All names are under PostgreSQL's 63 characters.

| Table | Keys and foreign keys | Checks |
|---|---|---|
| `clients` | `clients_pkey` | `clients_name_check`, `_status_check`, `_email_check`, `_phone_check`, `_billing_address_check`, `_payment_terms_days_check` |
| `sites` | `sites_pkey`, `sites_site_id_client_id_key`, `sites_client_id_fkey` | `sites_name_check`, `_address_check`, `_site_type_check`, `_status_check`, `_access_notes_check`, `_coordinates_check`, `_archived_check` |
| `site_contacts` | `site_contacts_pkey`, `_site_id_fkey` | `_kind_check`, `_name_check`, `_role_check`, `_phone_check`, `_email_check`, `_removed_check` |
| `worker_profiles` | `worker_profiles_pkey` | `_classification_check`, `_profile_label_check` |
| `pm_profiles` | `pm_profiles_pkey` | `_profile_label_check` |
| `worker_rates` | `worker_rates_pkey`, `_worker_id_fkey` (to the profile) | `_rate_check`, `_rate_currency_check` |
| `assignment_rates` | `assignment_rates_pkey`, `_assignment_id_fkey` | `_rate_check`, `_rate_currency_check` |
| `jobs` | `jobs_pkey`, `jobs_site_id_fkey` (three columns) | `jobs_title_check`, `_description_check`, `_status_check`, `_end_date_check`, `_completed_at_check`, `_closed_check`, `_closure_notes_check`, `_cancelled_check` |
| `job_assignments` | `job_assignments_pkey`, `_current_key` (partial), `_shift_key`, `_job_id_fkey`, `_worker_id_fkey` (to the profile) | `_removed_check` (both or neither, not before `assigned_at`) |
| `shifts` | `shifts_pkey`, `shifts_one_open_key` (partial), `shifts_assignment_id_fkey`, `shifts_shift_id_job_id_worker_id_key` | `shifts_status_check`, `_ended_check`, `_interval_check`, `_break_check`, `_notes_check`, `_device_id_check`, `_pm_closed_check` |
| `job_milestones`, `job_deliverables` | `<table>_pkey`, `_job_id_fkey` | `_title_check`, `_description_check`, `_status_check`, `_removed_check` |

**Triggers**, all raising SQLSTATE `42501` (as Phase 0 and Phase 1), their functions with a fixed `search_path` and no `PUBLIC` execute:

| Trigger | Refuses |
|---|---|
| `<table>_no_delete`, `<table>_no_truncate` | Every delete and truncate |
| `<table>_enforce_rules` on every table but the rate tables | A change of an immutable column; on `site_contacts`, `job_assignments`, `job_milestones` and `job_deliverables`, **any change of `removed_at` or `removed_by` once set**, back to `NULL` included |
| the same on `sites` | Any update of an `archived` row |
| the same on `jobs` | A status change not in §4.2; any update of a `closed` or `cancelled` row; `active → cancelled` without a reason |
| the same on `shifts` | Any update of an `ended` row |
| `worker_rates_no_update`, `assignment_rates_no_update` | Every update |

---

## 4. DOMAIN MODEL

**Every command needs a signed-in person** (`actor.kind = 'user'`, no causation). No scheduler, subscriber, script or automation changes anything in this module (D-17). Authority is confirmed inside the unit with `lockAndConfirm` `[Phase 2]` and re-checked against rows read after the locks of §4.10.

### 4.1 Aggregates and value objects

| Aggregate | Contains |
|---|---|
| `Client` | — |
| `Site` | contacts |
| `Job` | assignments, assignment rates, milestones, deliverables |
| `Shift` | — (its own aggregate: one worker's time) |
| `WorkerProfile` | base rates |
| `PmProfile` | — |

Value objects: `JobStatus`, `SiteStatus`, `SiteType`, `Classification`, `Rate` (decimal text, never a floating-point number), `DateRange` (end defaults to start), `ShiftInterval`, `Reason` (1–1000).

### 4.2 Lifecycles

"PM" means within the scope of §4.3. A request for the state a row already has answers with the row and writes nothing. Proposed audit types are marked `*` and need OQ3-02.

**Client** (OQ3-05)

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Create | CEO, PM | — | `client_created`* | `ClientCreated` |
| Edit | CEO, PM; the billing fields: CEO only (§4.3) | — | `client_updated`* | — |
| `active ↔ inactive` | CEO | Inactive: no new site or job | `client_status_changed`* | — |

**Site** (SITE_DOMAIN)

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Create | CEO; PM (assigned to self) | Client active; for a PM, in change scope (§4.3, C3-15) | `site_created` | `SiteCreated` |
| Edit, contacts included | CEO, PM | Not archived | `site_updated` | — |
| `active ↔ inactive` | CEO, PM | — | `site_status_changed` | `SiteStatusChanged` |
| Change assigned PM | CEO | Not archived | `site_pm_reassigned` | — |
| `→ archived` | CEO | No job in `draft`, `scheduled`, `active`, `pending_closure` | `site_archived` | `SiteArchived` |

`archived` is final. Making a site `inactive` leaves its jobs running. A change of site PM does not change any job's PM.

**Job** (JOB_DOMAIN)

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Create `→ draft` | CEO, PM (a PM may name another PM: SITE_DOMAIN, Assigned PM) | Site `active` and readable by the actor, client active, assigned PM an account with role `pm` or `ceo`, not deactivated | `job_created` and `job_created_at_site` (C3-12) | `JobCreated` |
| Edit title, description | CEO, PM | Not `closed` or `cancelled` | `job_updated`* | — |
| Change dates | CEO, PM | `draft`, `scheduled`, `active`; conflict check (§4.5) | `job_schedule_updated` | — |
| `draft → scheduled` | CEO, PM | At least one assigned worker | `job_scheduled` | — |
| `scheduled → active` | Automatic on the first shift start, completed record or hand entry on the job. The actor recorded is whoever sent it: the worker, or for a hand entry the PM or CEO | — | `job_activated` | `JobActivated` |
| `active → pending_closure` | CEO, PM | No shift in progress (OQ3-13) | `job_pending_closure` | `JobPendingClosure` |
| `pending_closure → active` | CEO, PM | Conflict check (§4.5): a `pending_closure` job did not count | `job_reopened`* | — |
| `pending_closure → closed` | **CEO, only through the closure port** (§4.9) | No pending submission (Phase 4); no shift in progress | `job_closed`; refusal: `job_closure_blocked` | `JobClosed` |
| `draft`/`scheduled → cancelled` | CEO; PM only if the job has no losses (C3-16) | No pending submission; every loss acknowledged (Phase 4) | `job_cancelled` | `JobCancelled` |
| `active → cancelled` | **CEO** | Reason required; no shift in progress (OQ3-14); no pending submission (OQ3-08); every loss acknowledged | `job_cancelled` | `JobCancelled` |
| Change PM | CEO | Not `closed` or `cancelled` | `job_pm_reassigned` | — |

No other change exists; in particular `pending_closure → cancelled` is refused. `closed` and `cancelled` are final: no edit, assignment, rate, shift or milestone. A PM change affects who acts from then on and no past record.

**Shift** (TIMESHEET_DOMAIN): `(none) → in_progress → ended`, or `(none) → ended` for a completed record (§4.6). `ended` is final.

| Change | Who | Condition | Audit | Event |
|---|---|---|---|---|
| Start | The assigned worker | §4.6 | `shift_started` | `ShiftStarted` |
| End | The same worker | §4.6 | `shift_ended_timesheet_created` | `ShiftEnded` |
| PM close | CEO, PM of the job; never their own shift (§4.5) | Shift in progress; end time and reason | `shift_pm_closed` | `ShiftEnded` |
| Hand-entered record (OQ3-16) | CEO, PM of the job; never for themselves | As a completed record; reason | `shift_recorded_manually`* | `ShiftEnded` |

**Every path that ends a shift** writes `shift_ended_timesheet_created`. Before Phase 4 no timesheet exists: the entry's destination type and id are both `null` and its metadata says `timesheet: not_created_before_phase_4`. From Phase 4 the destination is the timesheet (OQ3-07).

| Path | Audit entries | Event |
|---|---|---|
| Start | `shift_started` | `ShiftStarted` |
| End | `shift_ended_timesheet_created` | `ShiftEnded` |
| Completed record, id not yet known | `shift_started`, `shift_ended_timesheet_created` | `ShiftEnded` only: a finished shift was never live |
| PM close | `shift_pm_closed`, `shift_ended_timesheet_created` | `ShiftEnded` |
| Hand entry | `shift_recorded_manually`*, `shift_ended_timesheet_created` | `ShiftEnded` |

Any of the three that activates a `scheduled` job also writes `job_activated` and `JobActivated`.

**Worker profile** (WORKER_CLASSIFICATION_DOMAIN). The CEO creates it, with classification and base rate, for an account with role `worker`. Creating the account (Phase 2) does not create the profile, so until the CEO does this the worker cannot be assigned. Only the CEO changes classification (`worker_classification_changed`, previous and new); it applies from then on (invariant 23). Creation writes `worker_created` with the classification. The profile has no lifecycle (OQ3-22); role change and deactivation are Identity's. A leaver's open shift is closed by the PM. **Nothing ends automatically**: what is not removed by hand (assignments, managed jobs and sites) resumes on reactivation, whatever the new role (D-19); a cancelled invitation has no reactivation (§4.5). A worker made a PM keeps the profile and assignments, and still shows in crews and conflicts; a PM made a worker is still named on jobs and sites until the CEO changes it, and `listManagedJobIds` does not look at the role.

**Milestones and deliverables** (OQ3-25): CEO or PM adds, edits, changes status and removes, on a job that is not `closed` or `cancelled`. Audit `job_milestone_changed`*, `job_deliverable_changed`*. No event.

### 4.3 Scope: one place (OQ3-01)

One domain file, `domain/access-policy.ts`, answers two questions: **what may this actor see** and **may this actor change this**. Every repository read, list and update takes a scope value that only this file can make. A row outside scope answers `404`, the same as an unknown id. The owner's answer to OQ3-01 changes this file and its tests, and nothing else.

**Layering** (boundary rules 3 to 6), as Identity is built. Every repository's interface is in `domain/`, its implementation in `infrastructure/`, and the composition file `server/modules/operational/dependencies.ts` wires them. `application/` makes the scope value from the context with `access-policy.ts`, which takes plain values (role, user id, company id) and not the platform's `ExecutionContext` (rule 3), and passes it to the repository; `infrastructure/` imports only its type from `domain/`. `api/` passes the context and never a scope: it imports neither `domain/` nor `infrastructure/`, and takes any type or code list from `application/`.

| Resource | CEO | PM (recommended) | Worker |
|---|---|---|---|
| Job | All | `assigned_pm_id` = self | Holds a current assignment; `scheduled`, `active`, `pending_closure`; limited view |
| Site, read | All | Assigned to self, or has a job of theirs | Address for the jobs above; access notes and contacts (removed ones left out) only while the job is `scheduled` or `active` (SITE_DOMAIN: currently assigned jobs) |
| Site, change | All | Assigned to self | None |
| Client, read | All | Clients of sites in read scope, and clients the PM created (a new client has no site yet) | None |
| Client, change | All | Clients with a site **not `archived`** assigned to the PM, and clients the PM created | None |
| Worker | All, with classification and base rate | Workers on own jobs (**name and label only: no classification, no base rate**, OQ3-03); the assignable list (OQ3-20) and the project managers' names. Overrides show on own jobs' assignments | Self (no classification, no rate) |
| Shift | All | Shifts of own jobs | Own |
| Schedule | All | Own jobs | Own assignments |

**Which scope applies.** A job may be opened on any site the PM can **read**: JOB_DOMAIN and SITE_DOMAIN let a PM create jobs and do not tie them to assigned sites. Editing a client or a site needs **change** scope, and so does **opening a site for a client**: a PM may do it only for a client they created or one with a site, not `archived`, assigned to them (C3-15). An archived site gives no right: it can never be passed to another PM. For any other client, one they can only read included, it is `404`; the CEO opens the site and names the PM. **A client's billing fields** (`paymentTermsDays`, `billingAddress`) are set by whoever creates the client, a PM included; afterwards only the CEO changes them (OQ3-05). A PM's `PATCH` naming either key is `403`, before any row is read. A "worker on own jobs" is one with an assignment, current or removed, on a job whose PM is the actor now.

**No command widens a PM's own scope** over a row that already existed. The commands that touch scope:

| Command | Effect |
|---|---|
| UC3-01 create client | Their own new row only |
| UC3-04 create site | No new client. A further site, while not archived, keeps their change right on the client after the CEO reassigns the first (OQ3-05) |
| UC3-17 create job | Self as PM: the site was already readable, but the job keeps it readable. Another PM: widens that PM's read scope |
| UC3-25, 19, 22 | Show a clash's dates and PM (OQ3-19) |
| UC3-07, 24 reassign PM | CEO only |

Worker shift commands do not use the job row above (§4.6).

**Approval authority is not scope.** Phase 4's rule that a PM approves only on own jobs comes from the frozen domains; it asks `isJobManager` and does not move if the owner widens what a PM may see.

### 4.4 No financial field reaches a worker, by construction

1. Money exists only in the two rate tables (§3.5). A schema test lists every column of `operational` and fails on a new one that is not on the list.
2. The rate tables have one repository. Its interface, `RateRepository`, is alone in **`domain/rate-repository.ts`** (`domain/repositories.ts` neither holds nor re-exports it); its implementation is `infrastructure/rate-repository.ts`. `application/` may not import `infrastructure/`, types included (rule 4), so `dependencies.ts` imports the implementation and hands the object over. It does **not** put it in the shared dependencies that every use case receives, built by `createSharedDependencies`: **it passes the rate repository only to the use cases of the files below, and to no worker query.** Boundary rules, on top of the scanner, written by the test engineer with their fixtures in `server/tests/support/` (G1):
   - `domain/rate-repository.ts` is imported, `import type` included, only by the files below, by `infrastructure/rate-repository.ts` (which implements it) and by `dependencies.ts`;
   - `infrastructure/rate-repository.ts` is imported only by `dependencies.ts`;
   - `createSharedDependencies` does not refer to the rate repository. The module's own test also checks the object it returns;
   - only `infrastructure/rate-repository.ts` and `infrastructure/schema.ts`, which defines them, refer to the two rate table objects, or name `operational.worker_rates` or `operational.assignment_rates` in SQL.

   `*.test.ts` files are exempt from these rules. The scanner does not follow the hand-off inside `dependencies.ts`: it is checked by each worker query's constructor type having no rate parameter, and at review.

   `getShiftRecord` and the reactivation view are not reached through routers: `dependencies.ts` exports them wired, and `index.ts` (the public function) and the provided port take them from there.

   The application files, under `server/modules/operational/`:

| File | For |
|---|---|
| `application/worker-view.ts` | The `Worker` view. It reads base rates for a **CEO only**; the PM's path reads no rate |
| `application/assignment-view.ts` | The `Assignment` view (override rate) |
| `application/worker-rate-service.ts` | UC3-12, 14 |
| `application/assignment-rate-service.ts` | UC3-27 |
| `application/shift-end.ts` | Resolving the rate, UC3-30 to 33 |
| `application/shift-record.ts` | `getShiftRecord` (who set the rate) |
| `application/reactivation-view.ts` | The `identity.archivedWork` answer (CEO only) |

   Only the two view files and `reactivation-view.ts` read rates for a response; the commands answer through the view files.
3. Worker responses have **their own queries and their own types**. No shared "job" shape with optional money fields that a worker's copy drops.
4. Each worker response passes a strict output schema: an unlisted key is an error, not passed on.
5. The resolved rate goes only into the shift-end port's argument, never into a use case's result.
6. Events and logs carry no amount. Rates appear in audit values of the two rate entries only; workers have no audit access.

`classification` is likewise absent from PM and worker types; `payment_terms_days` from worker types.

### 4.5 Assignment, conflicts and the schedule

**Assign:** job `draft`, `scheduled` or `active`; the worker has a profile, role `worker`, and is not deactivated (an `invited` account counts, a reactivated one included, although `listActiveUsers` does not offer it). An invitation never accepted can be cancelled: that frees the address and can never be reactivated (Phase 2 §4.14), so such an assignment will not resume, and a person removes it. A worker already assigned answers with that assignment and writes nothing, archived or not. An archived worker takes no new assignment (`422 NOT_ELIGIBLE`); their existing ones stay, count in conflicts like any other, and can be overridden. Audit `job_worker_assigned`, event `WorkerAssignedToJob`.

**Remove:** any time the worker has no shift in progress on the job (SCHEDULING constraint 4), except the last worker of a `scheduled` job (OQ3-12). Audit `job_worker_removed`, event `WorkerRemovedFromJob`.

**Rate override:** CEO or PM, on a current assignment of a job that is not `closed` or `cancelled`, and not the actor's own (below). It adds a row, `job_assignment_rate_changed`*, and changes no past shift (TIMESHEET constraint 5).

**Conflict:** the worker holds current assignments on two jobs in `draft`, `scheduled` or `active` whose date ranges share a day (OQ3-19). Checked when assigning, when changing dates and when reopening (every assigned worker).

- With a conflict the request is refused (`409`, listing the clashes) and writes nothing.
- It is repeated with `overrideConflicts`, a list of `{workerId, jobId}` pairs: what the user was shown. It is refused again only if a **present** clash is not named; a named clash that has gone is ignored and writes no override entry or event.
- An accepted override writes the change, `scheduling_conflict_override`, and the events `SchedulingConflictDetected` and `SchedulingConflictOverridden`. A clash never blocks for good: the user may always override it (SCHEDULING constraint 6).

**Nobody acts on their own pay.** A base rate change (UC3-14), a rate override, a PM close or a hand entry whose worker is the actor is refused (`403 OWN_PAY`), for a CEO too. It happens when a worker becomes a PM or CEO and keeps their profile and assignments. Someone else must do it; if nobody else is eligible for an open shift, its job cannot be closed.

**Schedule:** a query over jobs in `scheduled`, `active`, `pending_closure` and their assignments. No table. It never creates a shift (SCHEDULING constraint 8). It reads jobs that overlap `[from, to]`, bounded below: `scheduled_date` from `from − 1,095 days` to `to`, and end on or after `from`; and, when today is in `[from, to]`, the overdue jobs (§4.12). Crew (current assignments only), clashes and names come from set queries, never one per job or person.

**Conflict indicators** (SCHEDULING_DOMAIN, Conflict Indicators). Each schedule entry lists, for each of its crew, the other jobs that clash by the rule above. A PM sees of another PM's job only `jobId`, dates and PM (OQ3-19).

### 4.6 Shifts and late records

**Clock.** `started_at` and `ended_at` are the device's time of the action. The server stores its own receipt time beside each (OQ3-17). A time more than 5 minutes after the server's clock is refused. No record is refused for being old or long, and nothing closes a shift by itself.

**Finding the job.** A worker's shift command does **not** pass through the job scope of §4.3, which would hide a job the worker has been removed from, or one that has closed, and so lose records. It finds the job in the company (unknown: `404`) and then checks, in this order:

1. The worker has **never** had an assignment on the job: `404`, so they learn nothing about it.
2. The `shift_id` is already known: the replay table below. Nothing later in this list is looked at.
3. The job is `closed` or `cancelled`: `422 JOB_NOT_OPEN` (invariant 28, OQ3-04).
4. No assignment qualifies (next table): `422 NOT_ASSIGNED`.
5. The job's status and the times: a start needs `scheduled` or `active`, or `pending_closure` with `started_at` before `completed_at`; otherwise (`draft` included) `422 INVALID_TRANSITION`.

**The PM's commands** (close, hand entry) keep the job scope of §4.3. A hand entry then applies checks 3 to 5.

**Known limit.** A worker removed from a job can still learn that it has since closed or been cancelled: check 3 comes before check 4. Accepted, because the app needs the reason.

**Which assignment a shift belongs to.** One rule, with no time allowance:

| Record | Assignment |
|---|---|
| Start without an end | The **current** one only. A worker removed while offline keeps the start on the phone and later sends a completed record |
| Completed record | The one whose `[assigned_at, removed_at)` contains `started_at`; else the current one, if there is one. This covers a slow phone and an assignment entered late |
| Hand entry | The same two; else the worker's most recent assignment on the job. There must have been one |

A record may therefore start before its assignment. It is accepted, and Phase 4 shows the reviewer that it does (§1.5).

**A completed record** (start and end in one request) is stored as `ended`. A queued shift that has already finished is sent this way, so it is accepted even while a newer shift is open.

**Repeats** are recognised by `shift_id`, which the device makes before it first queues the action. A retry after a lost reply therefore never meets `JOB_NOT_OPEN` for something already saved. The one row that writes, a completed record ending an open shift, still gets every check on its end: future time, interval and break. It takes the locks of a completed record (job as in §4.10, worker `NKU`, shift). The end route finds the shift by id among the sender's own (another's: `404`).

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

A refused record is never dropped by the server's doing: the answer is a fixed code so the app can keep it and show it to the worker. The recovery path is a hand entry by the PM (TIMESHEET_DOMAIN, Offline Reliability), which a closed or cancelled job also refuses.

A deactivated worker cannot upload `[Phase 2]`; they need a hand entry. After reactivation the records still queued on the phone upload under the rules above (same user id). After the archive has ended, only a hand entry.

**Limits on new shift records** (D-22). A stolen session, a manager's too, must not flood a project **with shift records**. Jobs, sites and clients that a PM's session creates are not limited in this phase.

| Counted | For each account | 24 hours | 7 days |
|---|---|---|---|
| A worker's own records (UC3-29, 31) | rows where they are both `worker_id` and `recorded_by` | 50 | 100 |
| Hand entries (UC3-33), **every role, CEO included** | rows where they are `recorded_by` and not `worker_id` | 200 | 400 |

Windows are rolling, by `start_received_at`. A limit applies only to a **new** `shift_id`, after all other checks, in a new statement after the locks; the acting user's row lock (`lockAndConfirm`, `NKU`) makes two requests of one account run in turn. A request is over if the rows in a window plus one exceed it: `429 SHIFT_LIMIT`, nothing written, with `Retry-After` in seconds, **until enough counted rows have left every exceeded window, at least 60**, and the same number in `details.retryAfterSeconds` (as Phase 4 §4.15). The module sets the header itself when it maps the refusal, as identity's `toHttpError` does: the platform sets it for `ServiceBusyError` only. The phone keeps a refused record.

**A refusal writes no row.** The module logs one structured `WARN` line with the account id and the window (24 hours or 7 days), **at most one a minute for each account** in each process; refusals in between are not logged. The times last logged are held in memory, for at most 1,000 accounts, the oldest dropped first. Reviewers are warned earlier, before a limit is reached, by Phase 4 (§4.15). Phase 3 stores no warning.

Whether the CEO may lift a limit, clock-in included, is Phase 4's OQ4-32 (recommended there: no).

Repeats and **ending or closing an open shift** (an end, a completed record on an open shift, a PM close) are never limited. A week offline at four shifts a day, and that day's own work, fit (32); a crew of 20 entered by hand for a whole week is 100.

Nothing else in this phase lets a worker create anything: there are no notes, attachments or availability records; `notes` is one bounded field of a shift.

**Rate at shift end** is the rate in force at `ended_at` (§3.5), so a late upload is not priced by a later change. TIMESHEET_DOMAIN says "submission time (shift end)", which are two different moments for a late upload (OQ3-32).

### 4.7 Invariants this phase owns

| Invariant | Enforced by |
|---|---|
| 13 Job has a site | `NOT NULL` composite FK |
| 14 Site has a client, and keeps it | `NOT NULL` FK; immutable column |
| 18 One shift in progress per worker | Partial unique index |
| 28 Closed job accepts nothing new | §4.6 under the job lock; Phase 4 does the same for submissions |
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

- **Values:** previous and new for status, dates, ids, classification, rates, **payment terms and site type**. A change to a contact names its `contactId`. **For personal data and access notes, the names of the changed fields only** (OQ3-06), with one exception a frozen domain requires: the reason for cancelling an active job (C3-13). This is less than "previous value, new value"; none of the fields named only is financial.
- **`jobRequired`:** true for every `job_*`, `shift_*` and `scheduling_*` type and for `job_assignment_rate_changed`. A base rate and a classification belong to no job, so theirs are false, although Phase 0 asks `jobRequired` of every financially relevant type: they set a price and are no financial event (OQ3-33).
- **Domain types used:** those named in §4.2 and §4.5 without `*` (listed in §8).
- **Proposed, not to be registered until OQ3-02 is approved:** `client_created`, `client_updated`, `client_status_changed`, `job_updated`, `job_reopened`, `shift_recorded_manually`, `worker_rate_changed`, `job_assignment_rate_changed`, `worker_profile_updated`, `pm_profile_updated`, `job_milestone_changed`, `job_deliverable_changed`. The first base rate is written in `worker_created`'s transaction as `worker_rate_changed`.

Events are the roadmap's list and nothing else; their payloads are ids, statuses and dates (§7). Phase 3 consumes none.

### 4.9 Ports and public surface

**Contracts with Phase 4**, defined by Operational:

| Contract | Implemented by | Shape |
|---|---|---|
| `operational.jobClosure` (`roles: ['ceo']`, so people only) | **Operational**; required by the Review Centre | `lockForClosure(uow, jobId)` → job; `close(uow, jobId, notes, acknowledgedLosses)`; `recordBlocked(uow, jobId, pendingCounts)` |
| `operational.pendingSubmissions` | Review Centre | `countForJob(uow, jobId)` → `{ timesheet, report, expense }`, items awaiting review; `lossesForJob(uow, jobId)` → `{ submissionId, type }[]`, what cancelling or closing would lose for good. Both asked on **every** cancellation (UC3-23) |
| `operational.shiftEnded` (`humanOnly`) | Review Centre | `onShiftEnded(uow, {shiftId, jobId, assignmentId, assignedAt, workerId, startedAt, endedAt, breakMinutes, notes, deviceId, offlineQueued, startReceivedAt, endReceivedAt, pmClosed, pmClosedBy, pmCloseReason, recordedBy, removedAt, rate, rateCurrency, rateSource, rateSetBy, overrideRemovedBy})` → `timesheetId` |
| `identity.archivedWork` (`humanOnly`, `ceo`; defined by Identity) | **Operational** | `describe(uow, userId)`, as Phase 2 §4.14 (below) |

- **Closure, in one unit (D-06's order).** (1) The Review Centre confirms its user with `lockAndConfirm`, then calls `lockForClosure`, which locks the job `NKU`, confirms `pending_closure` and no shift in progress, and returns it. It must be the unit's first lock on the job: taking `S` first and upgrading can deadlock. (2) It counts its own pending submissions. Intake needs the job `S`, so none can arrive now. (3) It calls `close`, which checks the state again under the same lock, or `recordBlocked`. A count made before `lockForClosure` would break invariant 29.
- **A blocked closure returns a result and commits.** It does not throw: that would roll back `job_closure_blocked`.
- **A departure from Phase 0 §4.9**, whose example for this very case is a direct downward call to `transitionJobStatus`. The port adds the platform's people-and-CEO check and keeps the function off `index.ts` (accepted by the PM; wording recorded under D-06 in BACKEND_OPEN_DECISIONS). `registry/types.ts` describes a provided port as "defined elsewhere"; the start-up checks do not require that, but it is a use the platform has not had (OQ3-09).
- **No other way to `closed`.** `index.ts` exports no function that sets it, there is no route, and no general `transitionJobStatus`. `exposeClosurePort` is off by default (G3-95). Phase 4's registry test pins that only `review_centre` requires `operational.jobClosure`. This narrows the public surface SERVICE_ARCHITECTURE lists (OQ3-09).
- **Before Phase 4 exists** none of the three is registered. The platform has `optionalPorts` and `ports.find`, but no module yet requires the closure port or provides the other two, so this phase does not use them. The use cases take the last two as arguments; Phase 3 passes "nothing pending", "no losses" (an empty list) and "no timesheet", which are true while no submission exists. Phase 4 replaces them with the ports, adds the registrations, and its gate proves no placeholder remains. Shifts ended before then have no timesheet and never get one: **part 3.3 must not be used for real work before Phase 4** (OQ3-30).
- **The module is built by a factory**, `createOperationalModule({ pendingSubmissions?, shiftEnded?, exposeClosurePort? })`, exported from `index.ts` beside `operationalModule`, which is the factory with no argument: placeholders, `identity.archivedWork` provided (from part 3.2), and the closure port not provided. Tests pass fakes (a failing one included) and bind the closure port to a test-owned requirer (as Identity's factory does, Phase 2 §9.1).
- **`removedAt`** is when the assignment was removed, or `null`. With an override in force at `endedAt`, `rateSetBy` is whoever set the override; without one, whoever set the base rate.
- **`overrideRemovedBy`** names who dropped an override, and is `null` otherwise. With no override in force on the shift's assignment at `endedAt`, take the latest override row (by `set_at`, then `seq`, set by `endedAt`) of this worker on this job, on this assignment or an earlier one (`assigned_at`):
  - that row is a removal: whoever removed the override;
  - that row is a rate, on an earlier assignment: whoever removed that assignment;
  - there is no such row: `null`.
- **`shiftEnded` is called after the shift row is written** as `ended`, in the same unit, for a shift end, a completed record, a hand entry and a PM close: Phase 4's row has a foreign key to it.
- A failing hook fails the shift end: the shift stays in progress and the device retries. Hours are never ended without their timesheet.

**The reactivation prompt** (Phase 2 §4.14). It reads this module's tables only, takes no lock, and answers:

| Field | Content |
|---|---|
| `profile` | `{ type, classification, baseRate }` or `null`. `worker` if they have that profile (it carries the rate), else `pm` with both others `null` |
| `assignments` | Current assignments on jobs not `closed` or `cancelled`: `{ assignmentId, jobId, jobName, jobStatus, overrideRate }`; `jobName` is the job's title |
| `managedJobs` | Jobs not `closed` or `cancelled` naming them as PM: `{ jobId, name, status }` |
| `managedSites` | Sites not `archived` naming them: `{ siteId, name }` |
| `openShift` | `{ shiftId, startedAt }` or `null` |

Each list is a `PortList`: `{ items, truncated }`, at most 200. `jobStatus` and `status` are this module's status words, as text, so that the CEO sees a job that is completed and waiting to be closed. Phase 2 has both fields, in its port type and in `workAnswer`. An unknown id answers `null`s and empty lists. The registry sets `createIdentityModule({ requireArchivedWork: true })`.

**Public functions** (`index.ts`), each for the unit's company. None returns a rate, writes, or applies a scope: the caller decides who may see the answer.

| Function | Answer |
|---|---|
| `getShiftRecord(uow, shiftId)` | The port's fields except `rate`, `rateCurrency`; `null` for an unknown id or another company's. An **open** shift is answered too: `endedAt`, `endReceivedAt`, `rateSource`, `rateSetBy` and `overrideRemovedBy` are `null`, as no rate is resolved before the end |
| `getJobContext(uow, jobId)` | `{ jobId, title, status, siteId, assignedPmId, completedAt }`; `null` for an unknown id or another company's |
| `getJobContexts(uow, jobIds)` | The same, for one page: at most 200 ids (more is refused, as a programming error). An unknown id, or another company's, is absent. One query, by the primary key |
| `lockJobForSubmission(uow, jobId)` | Takes `FOR SHARE`, returns the status; `null`, locking nothing, for an unknown id or another company's |
| `isJobManager(uow, jobId, userId)` | Whether the user is the job's PM now |
| `listManagedJobIds(uow, userId, statuses?)` | Ids of the jobs whose PM is the user **now**; with `statuses`, only those in one of them |
| `wasEverAssigned(uow, jobId, workerId)` | Any assignment of the worker on the job, removed ones included (index `(company_id, job_id, worker_id)`) |
| `getLastRemoval(uow, jobId, workerId)` | `removed_at` of the worker's most recent assignment on the job; `null` when one is current or there never was one (another company's job included). Same index |
| `getWorkerClassification(uow, workerId)` | For Phase 5. It reads the profile only: `employee`, `contractor`, or `null` with no worker profile (another company's id included). It answers **whatever the person's account status or role is now**: approved work of an archived person, or of someone back in another role, still has to be costed (D-23) |
| `lockSiteForUse(uow, siteId)` | Takes the site `FOR SHARE`; `{ siteId, status, assignedPmId }`; `null`, locking nothing, for an unknown id or another company's. Index: the primary key |
| `getSiteContexts(uow, siteIds)` | The same fields for one page, no lock; at most 200 ids (more is refused); unknown ids absent. Index: the primary key |
| `listOpenShifts(uow, { jobIds, workerIds })` | `{ shiftId, jobId, workerId }[]` of shifts in progress on any of those jobs or by any of those workers; at most 200 ids each. Index: `shifts_one_open_key`, which holds only the open shifts, so both filters read at most one row per working worker |

**`listManagedJobIds` and its bound.** Without `statuses` the list grows with the PM's whole history (index `(company_id, assigned_pm_id, scheduled_date, job_id)`). A queue of pending items passes `scheduled`, `active`, `pending_closure`: only those can hold one, since `draft` takes no submission and neither closure nor cancellation passes with one pending. That is bounded by current work (index `(company_id, assigned_pm_id, status, job_id)`). History lists need the unfiltered form.

### 4.10 Lock order

**Order, never going back:** 1 the acting user (the Phase 2 port; this module locks **no other** user row) → 2 client → 3 site → 4 job → 5 worker profiles, ascending `user_id` → 6 assignment → 7 shift.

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
| Shift start; completed or hand record | job S or NKU (below), worker NKU |
| Shift end, PM close | job S, worker S, shift NKU |
| Assignment rate | job S, worker NKU |
| Base rate, classification, worker label | worker NKU |
| PM profile label | the PM profile row NKU |
| Milestone, deliverable | job S |
| Phase 4 submission intake | job S |
| Another module's use of a site (`lockSiteForUse`) | site S, before any job lock |

**Job lock of a start or record.** Read the job's status without a lock. `active` or `pending_closure`: take `S`, then check the status again. Otherwise take `NKU`, which first activation needs. **A lock is never upgraded.** `S` is safe there because no transition leads from either status back to `scheduled`. So a crew starting on an active job does not queue on the job.

A path that knows only a shift or assignment id reads it without a lock to find the job (that column never changes), locks in order, then reads it again. Checks that depend on other rows (conflicts, open jobs on a site, open shifts) run in a new statement after the locks.

| Pair | Outcome |
|---|---|
| Two PMs schedule one worker, or one changes dates while another assigns | Serialise at the worker profile; the second sees the conflict |
| Shift started twice (one or two devices) | Serialise at the worker profile; same id answers the stored shift, another id `SHIFT_ALREADY_OPEN`; the index is the net |
| Job cancelled while a shift starts | Job lock. Cancel first: start refused. Start first: the job is `active`, so a PM's cancel is refused and the CEO's waits for the shift to end |
| Job cancelled while a correction is sent | Job lock: intake holds `S`, cancel `NKU`. Correction first: it is pending, so the cancel is refused. Cancel first: the correction is `JOB_NOT_OPEN` |
| Site archived or inactivated while a job opens on it | Site lock: the job is refused, or the archive is |
| Site archived while another module puts something on it | Site lock: the module reads `archived`, or the archive waits for it |
| Closure against a late shift or submission | Job lock |
| Worker removed while their shift starts | Job lock. Removal first: a start is refused, a completed record is still accepted against the ended assignment. Start first: removal is refused |
| Two workers' first starts on one `scheduled` job | Job `NKU`: the second waits, then finds the job `active` |
| A crew starts on an `active` job | All take job `S`; none waits for another. Closure and cancellation still wait for them |
| PM changed while the old PM acts | Job lock; scope is checked after it |
| Account archived, or its role changed, while a command names it: assignment; job or site PM (UC3-04, 07, 17, 24); profile (UC3-12) | Not locked (a second user row would break Phase 2's order), so the command may succeed. A job or site PM is found by `managerUnavailable` (§5.7). An assignment shows `archived`, or stays as after any role change (§4.12); a stray profile does no harm, since assigning checks the role. A person removes what is wrong; after a cancelled invitation nothing resumes. Accepted |

**Statements per command (estimates, not measured):** a shift start about 11, plus one count for the record limit (a hand entry too); a first activation about 14; an assignment about 11, plus one audit entry per clash.

### 4.11 Creating twice

A double click or a lost reply must not make two of anything.

| Create | Recognised by |
|---|---|
| Client, site, contact, job, milestone, deliverable | An id the caller makes (UUID), with `company_id` |
| Shift | `shift_id` (§4.6) |
| Assignment | A current assignment of that worker to that job |
| Worker profile | The user id (the PM profile label is a plain set: the same value writes nothing) |
| Rate, status change | The value already in force |

**For a caller-made id:** the same id, the same `created_by` and the same parent that never changes (client of a site; client and site of a job; site of a contact; job of a milestone or deliverable) is a repeat: the **current** row is returned with `200` and nothing is written. Anything else is `409 ID_IN_USE`, which says nothing about the row. The other fields are not compared, because the row may have been edited since, and a stored fingerprint of the request would keep a trace of erased personal data. A repeat by a creator who has since lost scope answers `404`, like any read. **One exception: a job.** A PM may name another PM for a job they create, so a create or its repeat by the creator whose job is outside their scope answers `{ jobId }` and nothing else. A profile follows the same rule with the user id (`409 PROFILE_EXISTS`), **except that the classification and base rate sent must equal those now held**: otherwise `409 PROFILE_EXISTS`, so that a CEO re-entering a returner's details is never answered `200` with the old ones. Use UC3-13 and UC3-14.

**Order inside the unit:** (1) authority; (2) locks; (3) read by id in a new statement; if found, **scope first** (outside it: `404`), then the rule above; (4) the parent's scope and state (active, open): for a site, the client in **change** scope; for a job, the site in **read** scope; (5) `INSERT … ON CONFLICT DO NOTHING`; (6) if nothing was inserted, read again in a new statement and apply (3). A unique violation would abort the unit, and there are no savepoints. Audit and events are written only when a row was inserted.

### 4.12 Archived people and current work (D-23)

**Archiving only stops sign-in.** This module registers **no subscriber**, for `UserDeactivated`, `UserReactivated` or anything else, and no row of it changes when a person is archived or reactivated: assignments, rates, profiles, job and site PMs, shifts and schedule stay. Only a person's command changes them.

**Who carries the work on.**

| Archived person | What happens |
|---|---|
| A job's PM | The job is unchanged. The **CEO** can see it and do every step, and can name another PM while it is open (UC3-24); that PM then does all a PM may. No other PM sees it before. A site's PM is changed the same way (UC3-07). The CEO finds both with the `managerUnavailable` filter (§5.7) |
| A job's only worker | The CEO or PM assigns another and may then remove the first (a `scheduled` job keeps at least one, `LAST_WORKER`). Hours they did are entered by hand. A job may be **scheduled** with only an archived worker; the crew entry shows `archived: true`, and there is no separate filter |
| A worker with an open shift | It stays open until the PM or CEO closes it (not their own: `OWN_PAY`). Until then the job cannot reach pending closure |

**How they are shown.** `getDisplayNames` keeps the name; `getUserContexts` gives the status, in calls of at most 200. Every person in a view carries `archived` (status `deactivated`): job and site PM, crew, assignment, shift, clash and the worker list. The pickers never offer them (`listActiveUsers`); a command naming them for a **new** assignment or PM is refused. A name already on a job is not.

**Current work** is read from the job and the assignment, never from the person's status:

| Term | Rule |
|---|---|
| Open (current) work | `removed_at` is null and the job is `scheduled` or `active` |
| Calendar (`/schedule`, `/workers/me/jobs`) | Jobs `scheduled`, `active` or `pending_closure` (for a worker, with `removed_at` null) whose job dates overlap `[from, to]`, **and, when today is in `[from, to]`, every overdue job**. One entry per job. "Today" is `from = to =` today |
| Overdue | `scheduled` or `active`, and `coalesce(scheduled_end_date, scheduled_date)` before today. The entry carries `overdue: true` |
| Today | The date in `Europe/London`, as Phase 5 §4.9 takes it |
| Finished | `pending_closure` stays in the calendar, on its own dates only, **shown as completed, not current**. `closed` and `cancelled` are not returned |

So after a reactivation: jobs closed or cancelled meanwhile, removed assignments and dates outside the window (an overdue open job apart, below) are not current; open work is there, once; work completed meanwhile is there only on its dates, as completed.

**An open job past its end date stays in today's work** until it is declared complete, its dates are moved, it is cancelled or, for a worker, their assignment is removed. It is not finished (D-23), and a worker who still has work there must see it and clock in. A `scheduled` job that never started is treated the same: it is equally open, and hiding it would let planned work vanish unnoticed. `pending_closure`, `closed` and `cancelled` are never overdue. It is added for today only, not for each date after its end. A job with no end date is a one-day job: it shows on `scheduled_date` and is overdue from the next day. Overdue changes no date, so conflicts still go by the job's dates.

The two queries (Q3-13, Q3-15) add the overdue rows as one more `OR` under the same paging and order; the indexes of §3.6 and §3.7 serve it (open jobs by status, current assignments by worker), so none is added. **Company and scope are conditions on the whole query**: the overdue `OR` sits inside them, never beside them.

**The calendar shows today's crew** (current assignments), not who worked on past dates: that is the shift history (Q3-12, Q3-17).

*My shifts* is history, not current work; a shift still open shows as `in_progress`.

**Another role, by reactivation or a live role change** (UC2-12). Nothing moves and nothing changes by itself. Worker made PM: the assignments stay and show in crews, but worker routes answer `403`, so another PM of the job or the CEO ends an open shift or enters the hours, exactly as for an archived person, and removes what is no longer wanted. Made a worker again, they upload what is still queued under §4.6: an end for a shift closed meanwhile is `SHIFT_ALREADY_ENDED`. PM made worker: jobs and sites still name them, management routes refuse them, `managerUnavailable` lists them, and the CEO names another PM; callers of `listManagedJobIds` check the role.

The reactivation prompt (§4.9) lists what is still connected, each job with its status: current assignments on jobs not `closed` or `cancelled` (`draft` ones are not yet visible to the worker), managed jobs and sites, and an open shift.

---

## 5. USE CASES

**Common rules.** One use case is one Unit of Work. A failed check writes nothing. Every command runs: (1) `lockAndConfirm(uow, roles)`, with the roles of the "Who" column; (2) the locks of §4.10, in order; (3) **scope** (§4.3) of the row that exists, or that a repeat would return, read after the locks: outside it, `404`; then, for UC3-14, 27, 32 and 33, the own-pay refusal (§4.5); (4) the repeat rule of §4.11 or "already in that state"; (5) state checks, and for a create the parent's scope and state; (6) the write, then audit and events (§4.2, §7, §8). Phase 2's refusal from `lockAndConfirm` poisons the unit, so no use case catches it. **The worker's shift commands (UC3-29 to 31) replace steps (3) to (5) with the order of §4.6.** PM close and hand entry keep step (3).

**How a use case gets the port.** Ports reach only a module's factories. `createOperationalModule` declares `requiresPorts: [userAuthorityPort]`; while the routers are built, `dependencies.ts` takes `deps.ports.get(userAuthorityPort)` and builds the use cases with it and, for the files of §4.4 only, the rate repository; the routers in `api/` receive them built. `getShiftRecord` and the reactivation view have no router (§4.4). **The port is a required argument of every command**, so no path writes without it. No command is exported on `index.ts`.

Queries run in one unit, take no lock and write nothing. They rely on the request's token check (Phase 2), take a scope value from `access-policy.ts` (§4.3), and use the response type of the caller's role.

### 5.1 Clients, sites and contacts

| ID | Use case | Who | Locks | Checks after the locks |
|---|---|---|---|---|
| UC3-01 | Create client | CEO, PM | — | §4.11 |
| UC3-02 | Edit client | CEO, PM | client NKU | In **change** scope (§4.3). An `inactive` client can be edited. A PM's body naming `paymentTermsDays` or `billingAddress`: `403` before any row is read. A body naming either calls `lockAndConfirm(uow, ['ceo'])`, so a CEO demoted meanwhile cannot change them |
| UC3-03 | Set client status | CEO | client NKU | — |
| UC3-04 | Create site | CEO, PM | client S | Client `active`; for a PM, in **change** scope. A PM is the assigned PM (a body naming anyone else: `403`, before any row is read); a CEO may name a `pm` or `ceo` user who is not deactivated, or none |
| UC3-05 | Edit site | CEO, PM | site NKU | In scope, not archived |
| UC3-06 | Set site status | CEO, PM | site NKU | In scope, not archived |
| UC3-07 | Change site PM | CEO | site NKU | Not archived; new PM eligible as in UC3-04 |
| UC3-08 | Archive site | CEO | site NKU | No job in `draft`, `scheduled`, `active`, `pending_closure` |
| UC3-09 | Add contact | CEO, PM | site NKU | In scope, not archived |
| UC3-10 | Edit contact | CEO, PM | site NKU | Same; contact not removed |
| UC3-11 | Remove contact | CEO, PM | site NKU | Same; a removed contact answers as it is |

UC3-05 and 09 to 11 write `site_updated`: names of changed fields, site type previous and new, and `contactId` for a contact (§4.8).

### 5.2 Worker and PM profiles, base rates

| ID | Use case | Who | Locks | Checks after the locks | Writes |
|---|---|---|---|---|---|
| UC3-12 | Create worker profile with classification and base rate | CEO | — (the insert is the arbiter) | `getUserContext`: role `worker`, not deactivated | Profile and first rate row together |
| UC3-13 | Change classification | CEO | worker NKU | Profile exists | `worker_classification_changed` |
| UC3-14 | Set base rate | CEO | worker NKU | Not the actor's own; differs from the rate in force | A new `worker_rates` row |
| UC3-15 | Edit worker label | CEO | worker NKU | — | `worker_profile_updated` |
| UC3-16 | Set PM profile label (creates it the first time) | CEO | worker profile level, the PM profile row NKU | User has role `pm` or `ceo`. A plain set: the same label writes nothing | `pm_profile_updated` |

### 5.3 Jobs

All take the job `NKU` unless stated. "Open" means not `closed` or `cancelled`.

| ID | Use case | Who | Locks | Checks after the locks |
|---|---|---|---|---|
| UC3-17 | Create job | CEO, PM | client S, site S | Site `active`, client `active`, site in **read** scope; assigned PM eligible; range ≤ 1,096 days |
| UC3-18 | Edit title, description | CEO, PM | job | In scope, open |
| UC3-19 | Change dates | CEO, PM | job, every assigned worker NKU | `draft`, `scheduled`, `active`; end ≥ start; range ≤ 1,096 days; conflicts (§4.5) |
| UC3-20 | Schedule | CEO, PM | job | `draft`; at least one current assignment |
| UC3-21 | Declare pending closure | CEO, PM | job | `active`; no shift in progress |
| UC3-22 | Reopen (with `overrideConflicts`) | CEO, PM | job, every assigned worker NKU | `pending_closure`; conflicts (§4.5) |
| UC3-23 | Cancel | CEO, PM (`active`, or with losses: CEO) | job | §4.2. No shift in progress. From `active`: a reason. From any status: every count of `pendingSubmissions.countForJob` is zero (`422 PENDING_SUBMISSIONS`). Then, under the same lock, for a PM any loss at all is `403 FORBIDDEN`; for the CEO every item of `lossesForJob` must be in `acknowledgedLosses`, else `409 UNRESOLVED_LOSSES` and nothing is written; an id that is no present loss is ignored. The role is checked against the status read under the lock |
| UC3-24 | Change PM | CEO | job | Open; new PM eligible |
| UC3-25 | Assign worker (with `overrideConflicts`) | CEO, PM | job, worker NKU, assignment | §4.5 |
| UC3-26 | Remove worker | CEO, PM | job, worker NKU, assignment | Open; no shift in progress on this job; not the last worker of a `scheduled` job |
| UC3-27 | Set or remove the rate override | CEO, PM | job S, worker NKU | Open; current assignment; not the actor's own. No row if the override itself does not change (§3.5) |

### 5.4 Closure (no route in this module)

UC3-28 is the three methods of `operational.jobClosure` (§4.9), run inside the **Review Centre's** unit:

| Method | Does |
|---|---|
| `lockForClosure(uow, jobId)` | Locks the job `NKU`. Unknown: `404`. Not `pending_closure`: refused. A shift in progress: refused. Returns the job context |
| `close(uow, jobId, notes, acknowledgedLosses)` | Under the same lock: state checked again; sets `closed`, `closed_at`, `closed_by`, `closure_notes`; `job_closed` (with the submission ids given, possibly none), `JobClosed`. Operational records them and checks nothing: Phase 4 checks the losses under this lock. A `closed` or `cancelled` job, so a second call: `JOB_NOT_OPEN` |
| `recordBlocked(uow, jobId, counts)` | `job_closure_blocked` with the counts; changes no row |

`close` and `recordBlocked` **take the job lock and check the state and open shifts again themselves**, so neither depends on having been preceded. No note is kept between calls: each port call gets a new view of the unit (`adoptUnit`). That the pending count is made after `lockForClosure` is Phase 4's obligation.

### 5.5 Shifts

| ID | Use case | Who | Locks | Notes |
|---|---|---|---|---|
| UC3-29 | Start | Worker (own) | job (§4.10), worker NKU | §4.6, the record limit included |
| UC3-30 | End | Worker (own) | job S, worker S, shift NKU | Calls `shiftEnded` in the same unit |
| UC3-31 | Completed record | Worker (own) | job (§4.10), worker NKU, shift if it exists | §4.6, the record limit included; an open shift with this id is ended (UC3-30's writes) |
| UC3-32 | PM close | CEO, PM of the job | job S, worker S, shift NKU | `ended_at` and reason; sets `pm_closed`; not the actor's own shift. A repeat is the same only if end, break and reason all match; otherwise `409 SHIFT_ALREADY_ENDED` |
| UC3-33 | Hand entry | CEO, PM of the job | job (§4.10), worker NKU | As UC3-31, with a reason and `pm_closed`, and `offline_queued = false`; `recorded_by` is the actor. Not for the actor themselves; an archived worker is allowed; the hand-entry limit of §4.6. An id in use is a repeat when `recorded_by`, job, worker, `started_at`, `ended_at` and `break_minutes` match, and `409 SHIFT_KEY_REUSED` otherwise; never the end path |

For all five: `ended_at > started_at`; `break_minutes` less than the duration; no time more than 5 minutes ahead; the rate is resolved at `ended_at` after the worker lock and goes only into the port. A thrown port error rolls the whole unit back.

### 5.6 Milestones and deliverables (part 3.4)

UC3-34 to 36 add, edit (status included) and remove a milestone; UC3-37 to 39 the same for a deliverable. CEO or PM; job `S`, then the row `NKU` to edit or remove; job open and in scope. A removed row is not edited again. `completed_date` and `issued_date` are given by the caller, not derived.

### 5.7 Queries

| ID | Query | Who |
|---|---|---|
| Q3-01, 02 | List clients; one client | CEO, PM |
| Q3-03, 04 | List sites; one site with contacts | CEO, PM |
| Q3-05, 06 | List workers; one worker | CEO, PM |
| Q3-07 | Assignable workers (id, name, label) | CEO, PM |
| Q3-08 | Project managers (id, name, label) | CEO, PM |
| Q3-09, 10 | List jobs; one job | CEO, PM |
| Q3-11 | Assignments of a job, with override rate | CEO, PM |
| Q3-12 | Shifts of a job | CEO, PM |
| Q3-13 | Schedule between two dates | CEO, PM |
| Q3-14 | Milestones and deliverables of a job | CEO, PM |
| Q3-15, 16 | My jobs; one of my jobs | Worker |
| Q3-17 | My shifts | Worker |
| Q3-18 | My profile (label only) | Worker |

Names come from `getDisplayNames` and `archived` from `getUserContexts`, each called once per page (in blocks of 200).

**Q3-07 and Q3-08** page over `listActiveUsers` (§1.5): roles `worker`, and `pm` with `ceo`. They ask for exactly `limit`. A full page gives a `nextCursor` holding the last user id **scanned**; a shorter one is the last. The profiles of the page are then fetched in one query. Q3-07 keeps only users with a worker profile, so **a page may hold fewer than `limit`, even none, and only `nextCursor` says whether there is more** (`hasMore` follows it; `buildPage` is not used). Q3-08 keeps everyone; the label may be `null`. Q3-08 is open to a PM because SITE_DOMAIN lets the creator name another PM. An `invited` worker can be assigned (§4.5) but is not offered by Q3-07.

**Jobs and sites without an active manager** (CEO only). `managerUnavailable=true` on Q3-09 keeps jobs not `closed` or `cancelled`, and on Q3-03 sites not `archived`, whose assigned PM is not `active` (deactivated, or `invited`: reactivated but with no password yet) or no longer has role `pm` or `ceo`. A site with no PM named is not included. The distinct PM ids of those rows are read, checked with `getUserContexts` in blocks of 200, and the list query is filtered by the ones that fail, so paging stays in the database. It combines with the other filters. No notification.

**Management reads return removed contacts, assignments, milestones and deliverables with their `removedAt`; a worker's views leave them out.** My jobs (Q3-15) uses `from` and `to` as the schedule does, with the same 62-day limit and bounded query.

---

## 6. API

Under `/api/v1`, platform token and tenant check as built. Namespaces (Phase 0 §4.8): `/clients`, `/sites`, `/workers`, `/jobs`, `/schedule`. No portal route, no public route.

**Rules for every route.**
- Every `:param` is `z.string().uuid()`, caller-made ids included. Literal paths are registered before `/:userId`.
- Bodies and queries are strict Zod objects: an unknown key is `400`. No money, name or free text goes in a path or query.
- A role not listed gets `403`, decided before any row is read. A row outside scope or company gets `404`. **Two exceptions:** `OWN_PAY` is a `403` decided after the row is read; and a PM who cancels an `active` job, or a job with losses, gets `403` after the row is read, because the role needed depends on the status and the losses. A PM's job outside their scope is `404` first.
- `201` for a row made, `200` for a repeat (§4.11). Removal is a `POST …/remove`: there is no `DELETE`.
- Lists use the Phase 1 pagination helper (`cursor`, `limit`) with the orders of §6.5. No free-text search.
- In a `PATCH`, an omitted field is unchanged and `null` clears it; `null` for a required field is `400`. Latitude and longitude are sent together. `/dates` requires both fields; `scheduledEndDate` may be `null`.
- Every response passes a strict output schema for the caller's role.

### 6.1 Management routes (CEO, PM)

"CEO" marks a CEO-only route.

| Route | Use case or query | Body or query |
|---|---|---|
| `GET /clients`, `GET /clients/:clientId` | Q3-01, 02 | `status` |
| `POST /clients` | UC3-01 | `clientId, name, email?, phone?, billingAddress?, paymentTermsDays?` |
| `PATCH /clients/:clientId` | UC3-02 | any of the above but `clientId`; `billingAddress` and `paymentTermsDays` CEO only |
| `POST /clients/:clientId/status` (CEO) | UC3-03 | `status` |
| `GET /sites`, `GET /sites/:siteId` | Q3-03, 04 | `clientId`, `status`, `managerUnavailable` (CEO only, else `403`; list only) |
| `POST /sites` | UC3-04 | `siteId, clientId, name, address{street,city,postcode,country}, siteType, assignedPmId?, accessNotes?, latitude?, longitude?` |
| `PATCH /sites/:siteId` | UC3-05 | any of the above but `siteId`, `clientId`, `assignedPmId` |
| `POST /sites/:siteId/status` | UC3-06 | `status`: `active` \| `inactive` |
| `POST /sites/:siteId/pm` (CEO) | UC3-07 | `assignedPmId` (nullable) |
| `POST /sites/:siteId/archive` (CEO) | UC3-08 | — |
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
| `GET /jobs`, `GET /jobs/:jobId` | Q3-09, 10 | `status`, `clientId`, `siteId`, `managerUnavailable` (CEO only, else `403`; list only) |
| `POST /jobs` | UC3-17 | `jobId, siteId, clientId, title, description?, assignedPmId, scheduledDate, scheduledEndDate?` |
| `PATCH /jobs/:jobId` | UC3-18 | `title?, description?` |
| `POST /jobs/:jobId/dates` | UC3-19 | `scheduledDate, scheduledEndDate` (or `null`), `overrideConflicts?: {workerId, jobId}[]` |
| `POST /jobs/:jobId/schedule`, `/pending-closure` | UC3-20, 21 | — |
| `POST /jobs/:jobId/reopen` | UC3-22 | `overrideConflicts?: {workerId, jobId}[]` |
| `POST /jobs/:jobId/cancel` | UC3-23 | `reason?, acknowledgedLosses?: uuid[]` |
| `POST /jobs/:jobId/pm` (CEO) | UC3-24 | `assignedPmId` |
| `GET /jobs/:jobId/assignments` | Q3-11 | |
| `POST /jobs/:jobId/assignments` | UC3-25 | `workerId, overrideConflicts?: {workerId, jobId}[]` |
| `POST /jobs/:jobId/assignments/:assignmentId/remove` | UC3-26 | |
| `POST /jobs/:jobId/assignments/:assignmentId/rate` | UC3-27 | `rate` (decimal string or `null`) |
| `GET /jobs/:jobId/shifts` | Q3-12 | `status` |
| `POST /jobs/:jobId/shifts` | UC3-33, hand entry | `shiftId, workerId, startedAt, endedAt, breakMinutes, notes?, reason` |
| `POST /jobs/:jobId/shifts/:shiftId/close` | UC3-32 | `endedAt, breakMinutes, reason` |
| `GET /jobs/:jobId/milestones`, `/deliverables` | Q3-14 | |
| `POST` the same; `PATCH …/:itemId`; `POST …/:itemId/remove` | UC3-34 to 39 | `milestoneId` or `deliverableId`, `title, description?, status, targetDate?, completedDate?, issuedDate?` |
| `GET /schedule` | Q3-13 | `from`, `to` (at most 62 days) |

There is **no route** to `closed`.

### 6.2 Worker routes (role `worker` only)

One prefix, its own queries and types (§4.4). The worker is always the token's user; no route takes a worker id.

| Route | Use case or query | Body or query |
|---|---|---|
| `GET /workers/me` | Q3-18 | |
| `GET /workers/me/jobs` | Q3-15 | `from`, `to` (at most 62 days) |
| `GET /workers/me/jobs/:jobId` | Q3-16 | |
| `GET /workers/me/shifts` | Q3-17 | `status` |
| `POST /workers/me/shifts` | UC3-29, or UC3-31 when `endedAt` is sent | `shiftId, jobId, startedAt, endedAt?, breakMinutes?, notes?, deviceId?, offlineQueued` |
| `POST /workers/me/shifts/:shiftId/end` | UC3-30 | `endedAt, breakMinutes, notes?, deviceId?, offlineQueued` |

### 6.3 Response shapes

Lists answer the Phase 1 page envelope of the view named. `PersonRef` is `{userId, displayName, archived}`; `Address` is `{street, city, postcode, country}`.

| View | Fields |
|---|---|
| `Client` | `clientId, name, status, email, phone, billingAddress, paymentTermsDays, createdAt, updatedAt` |
| `Site` | `siteId, clientId, name, address, siteType, status, assignedPm (PersonRef or null), accessNotes, latitude, longitude, archivedAt, createdAt, updatedAt`; `contacts: SiteContact[]` on the single-site read only |
| `SiteContact` | `contactId, kind, name, role, phone, email, removedAt` |
| `Worker` for CEO | `userId, displayName, archived, profileLabel, classification, baseRate, rateCurrency` |
| `Worker` for PM | `userId, displayName, archived, profileLabel`; never `classification`, never `baseRate` |
| `ProfileRef` (assignable workers, project managers) | `userId, displayName, profileLabel` |
| `WorkerSelf` | `profileLabel` |
| `Job` (CEO, PM) | `jobId, title, description, status, scheduledDate, scheduledEndDate, clientId, clientName, siteId, siteName, siteAddress, assignedPm, completedAt, closedAt, closedBy, closureNotes, cancelledAt, cancellationReason, createdAt, updatedAt` |
| `JobIdOnly` (§4.11, the job exception) | `jobId` |
| `ScheduleEntry` | `jobId, title, status, scheduledDate, scheduledEndDate, overdue, siteId, siteName, siteAddress, assignedPm, crew: PersonRef[], conflicts: Clash[]` |
| `Clash` | `workerId, jobId, scheduledDate, scheduledEndDate, assignedPm`; `title, siteName` only when the job is in the actor's scope |
| `Assignment` | `assignmentId, jobId, worker (PersonRef), assignedAt, removedAt, overrideRate, rateCurrency` |
| `Shift` (CEO, PM) | `shiftId, jobId, assignmentId, assignedAt, worker (PersonRef), status, startedAt, endedAt, breakMinutes, notes, deviceId, offlineQueued, startReceivedAt, endReceivedAt, pmClosed, pmClosedBy, pmCloseReason, recordedBy`. No rate |
| `Milestone` | `milestoneId, jobId, title, description, status, targetDate, completedDate, removedAt` |
| `Deliverable` | `deliverableId, jobId, title, description, status, issuedDate, removedAt` |
| `WorkerJob` | `jobId, title, status, scheduledDate, scheduledEndDate, overdue, siteAddress, accessNotes, siteContacts: {kind, name, role, phone, email}[]` (removed contacts left out) |
| `WorkerShift` | `shiftId, jobId, status, startedAt, endedAt, breakMinutes, notes, pmClosed, offlineQueued, startReceivedAt` |

| Routes | Answer |
|---|---|
| Client reads and commands | `Client` |
| Site reads and commands | `Site`; contact commands `SiteContact` |
| `/workers`, worker and rate commands | `Worker`; `assignable` and `managers` (the label command too) `ProfileRef` |
| Job reads and commands | `Job`; a create outside the creator's scope `JobIdOnly` |
| Assignment reads and commands, rate override | `Assignment` |
| Shift reads, hand entry, close | `Shift` |
| Milestone and deliverable routes | `Milestone`, `Deliverable` |
| `/schedule` | `ScheduleEntry` |
| `/workers/me`, `…/jobs`, `…/shifts` | `WorkerSelf`, `WorkerJob`, `WorkerShift` |

A worker sees the jobs of §4.3 (`scheduled`, `active`, `pending_closure`). Access notes and contacts come with a `scheduled` or `active` job (SITE_DOMAIN: currently assigned jobs). A `pending_closure` job is finished (§4.12): `accessNotes` is `null` and `siteContacts` is empty; both return if it is reopened. Before Phase 4 no job can close, so without this rule they would stay for good. The job view holds no `description` or site name (OQ3-34).

### 6.4 Refusals

Platform envelope. `details` carries only what is listed. `401`, a suspended tenant (`403`) and a lock timeout (`503 SERVICE_BUSY`) are the platform's.

| Code | Status | Refused when |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Shape, type or unknown key; a reason missing where the body requires one; `to` before `from`; schedule range over 62 days; a job's dates out of order or over 1,096 days |
| `FORBIDDEN` | 403 | Role not listed; `lockAndConfirm` refuses; PM cancels an `active` job, or a job with a present loss (decided after the pending count); a PM names another user as the PM of a new site; a PM's client edit names a billing field |
| `OWN_PAY` | 403 | The worker of a base rate change, rate override, PM close or hand entry is the actor |
| `NOT_FOUND` | 404 | Unknown, another company, outside scope; an item not under its parent; a worker never assigned to the job; another worker's shift on the end route |
| `ID_IN_USE` | 409 | A caller-made id already used by something that is not a repeat |
| `PROFILE_EXISTS` | 409 | A worker profile exists and this is not its creator's repeat with the same classification and rate |
| `SHIFT_KEY_REUSED` | 409 | §4.6; a hand entry on a used id that does not match, another end or break included |
| `SHIFT_ALREADY_OPEN` | 409 | A second open shift |
| `SHIFT_ALREADY_ENDED` | 409 | End or PM close of an ended shift with other values (a PM close: end, break or reason) |
| `SCHEDULING_CONFLICT` | 409 | A clash not named in `overrideConflicts`. Details: `Clash[]` |
| `UNRESOLVED_LOSSES` | 409 | A cancellation that does not name a present loss. `details`: `{ losses: [{ submissionId, type }] }`, every present loss |
| `INVALID_TRANSITION` | 422 | On a job not `closed` or `cancelled`: a command, date change or shift record its status does not allow (assigning in `pending_closure` included). Editing a removed contact, milestone or deliverable |
| `JOB_NOT_OPEN` | 422 | Every write that would change something on a `closed` or `cancelled` job, date changes and status commands included (a request for the state already held still answers `200`) |
| `NOT_ASSIGNED` | 422 | No assignment qualifies for a shift (§4.6); a rate override on a removed assignment |
| `NOT_ELIGIBLE` | 422 | The named user cannot be PM or worker; a profile for the wrong role; an inactive client for a new site or job |
| `SITE_NOT_ACTIVE` | 422 | A job at an inactive or archived site |
| `SITE_ARCHIVED` | 422 | A write on an archived site or its contacts |
| `SITE_HAS_OPEN_JOBS` | 422 | Archive with a job not closed or cancelled |
| `SHIFT_IN_PROGRESS` | 422 | Declare pending closure, cancel, remove or close with a shift open |
| `PENDING_SUBMISSIONS` | 422 | Cancel a `draft`, `scheduled` or `active` job with an item pending |
| `REASON_REQUIRED` | 422 | Cancel an `active` job without a reason |
| `NO_ASSIGNED_WORKER` | 422 | Schedule with no assignment |
| `LAST_WORKER` | 422 | Remove the last worker of a `scheduled` job |
| `TIME_IN_FUTURE` | 422 | A shift time more than 5 minutes ahead |
| `INVALID_INTERVAL` | 422 | End not after start; break not shorter than the shift |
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
| `job_worker_assigned`, `job_worker_removed` | job | yes | `assignmentId`, `workerId` | 3.2 |
| `job_pending_closure` | job | yes | status, `completedAt` | 3.2 |
| `job_cancelled` | job | yes | status; the acknowledged submission ids; **the reason**, when cancelled from `active` (C3-13) | 3.2 |
| `job_pm_reassigned` | job | yes | `assignedPmId` | 3.2 |
| `job_closed` | job | yes | status; the acknowledged submission ids | 3.2 |
| `job_closure_blocked` | job | yes | — → pending counts | 3.2 |
| `scheduling_conflict_override` (one per clashing worker) | job | yes | — → `workerId`, clashing job ids | 3.2 |
| `job_activated` | job | yes | status | 3.3 |
| `shift_started` | shift | yes | — → `startedAt`, `offlineQueued` | 3.3 |
| `shift_ended_timesheet_created` | shift; destination timesheet, or both destination fields `null` before Phase 4 | yes | — → `endedAt`, `breakMinutes`, `pmClosed` | 3.3 |
| `shift_pm_closed` | shift | yes | — → `endedAt`, `breakMinutes` (the reason stays on the row) | 3.3 |

`job_scheduled` is in both JOB_DOMAIN and SCHEDULING_DOMAIN ("date set"). A draft already has a date (OQ3-11), so it is written once, at `draft → scheduled`.

### 8.2 Proposed types (OQ3-02: not registered until the owner approves)

| Type | Source object | `jobRequired` | Values | Part |
|---|---|---|---|---|
| `client_created` | client | no | — → status | 3.1 |
| `client_updated` | client | no | names of changed fields; payment terms previous → new | 3.1 |
| `client_status_changed` | client | no | status | 3.1 |
| `worker_rate_changed` | worker profile | no (OQ3-33) | rate, currency | 3.1 |
| `worker_profile_updated`, `pm_profile_updated` | profile | no | names of changed fields (a label is free text) | 3.1 |
| `job_updated` | job | yes | names of changed fields | 3.2 |
| `job_reopened` | job | yes | status | 3.2 |
| `job_assignment_rate_changed` | job; assignment id in metadata | yes | rate, currency | 3.2 |
| `shift_recorded_manually` | shift | yes | — → times, `breakMinutes` | 3.3 |
| `job_milestone_changed`, `job_deliverable_changed` | job | yes | status, dates, `removed`; names of changed fields | 3.4 |

Removing contacts and editing a label are covered above. **A use case whose type is refused is not built** (OQ3-02, alternative). Client creation is one, so the question must be answered before part 3.1 starts.

Rates appear only in the values of `worker_rate_changed` and `job_assignment_rate_changed`. The audit log has no read route in this phase; the phase that adds one must keep these values from workers and keep base rates from a PM (OQ3-03).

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
| G3-01 | List every column of `operational` against the pinned list | Equal; the money columns are in the two rate tables only; no revenue, cost or margin column |
| G3-02 | `DELETE`, `TRUNCATE` on every table as app, worker and owner | Refused; triggers stop the owner |
| G3-03 | `UPDATE` a rate row; `UPDATE` each immutable column | Refused (grant for app, trigger for owner) |
| G3-04 | Any read or write as `ledger_worker` | `42501` |
| G3-05 | Insert a row in A naming B's client, site, job, assignment, user | Foreign key, by name |
| G3-06 | Every `company_id` has the key to `tenant.companies` (Phase 1 G1-76, rerun) | Holds |
| G3-07 | Two tenants insert the same caller-made id | Both succeed |
| G3-08 | As app and owner: a status change not in §4.2; any update of a `closed` or `cancelled` job, an `archived` site, an `ended` shift | Trigger refuses (invariant 31, `INV3-01`) |
| G3-09 | No function of `operational` is executable by `PUBLIC`, is `SECURITY DEFINER` or changes settings | Holds |

### 9.3 Workers see no money (roadmap gate 2, invariant 26)

| ID | Attack | Expected |
|---|---|---|
| G3-10 | Plant base and override rates. As W1, call **every** route the app registers, with good and bad input, ids of others, `?include=rate`, extra body keys | No marker rate, and no key `rate*`, `classification`, `paymentTerms*`, in any body, error or header |
| G3-11 | The same calls, plus a shift end with a failing fake: read logs, the outbox and the audit log | No marker outside the rate tables and the two rate audit types |
| G3-12 | W1 calls every management route of §6.1 | `403`; no statement names the `operational` schema |
| G3-13 | Every `WorkerJob` and `WorkerShift` response | Exactly the keys of §6.3 |
| G3-14 | The boundary rules of §4.4 on the real tree and on planted fixtures: (a) `domain/rate-repository.ts` imported by an unlisted file, once with `import type`; (b) `infrastructure/rate-repository.ts` imported by any file but `dependencies.ts`, a listed one included; (c) `createSharedDependencies` naming the rate repository; (d) another file referring to a rate table object, or naming a rate table in SQL | The tree, its `*.test.ts` files included, passes; each fixture fails its rule |
| G3-15 | PM reads workers, on their jobs and not, by every read | No base rate and never `classification` |

### 9.4 Scope and isolation (roadmap gate 3, invariant 24)

| ID | Attack | Expected |
|---|---|---|
| G3-16 | P2 reads and changes P1's job by **every** job route, shifts, assignments, rates and milestones included; among them `schedule` on an already-scheduled job and assigning an already-assigned worker | `404`, body equal to an unknown id (CEO-only routes: `403`); S |
| G3-17 | P2's lists, schedule and conflict details | Nothing of P1's but a clash's `jobId`, dates and PM (OQ3-19) |
| G3-18 | P1 posts under P2's job id with an `assignmentId`, `shiftId` or item id of their own job, and the reverse | `404` |
| G3-19 | B's CEO uses every A id, path and body | `404` / `422` exactly as for unknown ids |
| G3-20 | A PM: creates a site naming another user; creates a site for a client outside their change scope; creates a job at a site they cannot read; changes a job's PM; archives a site; sets a base rate; sets a classification; cancels an `active` job | `403 FORBIDDEN`; `404 NOT_FOUND`; `404 NOT_FOUND`; then `403 FORBIDDEN` for each of the other five; S |
| G3-21 | The job's PM changes between P1's request check and write (L) | P1 refused |
| G3-22 | P1 is demoted or deactivated mid-request (L); every write use case, by a list built from the router | All refused by `lockAndConfirm`; S |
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
| G3-30 | Inv 28: on a `closed` and a `cancelled` job, each with values that would change something: start, completed record, hand entry, assign, remove, rate, milestone, edit, dates, PM change, the status commands. Then a repeat of the state already held | `422 JOB_NOT_OPEN` for each; S. The repeat: `200` |
| G3-31 | Inv 31: every write on an archived site; a new job there | `SITE_ARCHIVED` / `SITE_NOT_ACTIVE` |
| G3-32 | Archive with a job in each of the four open states | `SITE_HAS_OPEN_JOBS`; only cancelled or closed: succeeds |
| G3-33 | Inv 21, 22: profile without classification, or `subcontractor` | Refused (API and C) |
| G3-34 | `INV3-02`: a shift for a job where no assignment qualifies under §4.6 | `NOT_ASSIGNED`; no row without an assignment |
| G3-35 | `INV3-03`: remove a worker with an open shift | `SHIFT_IN_PROGRESS` |
| G3-36 | `INV3-04`: change the base rate, then end a shift whose end is before the change | Old rate reaches the port |

### 9.6 Job state machine and closure

| ID | Attack | Expected |
|---|---|---|
| G3-37 | Every (status, command) pair, both roles | Only §4.2's succeed; a command for the state already held answers `200` and writes nothing; others are `INVALID_TRANSITION`, or `JOB_NOT_OPEN` on `closed` and `cancelled` |
| G3-38 | Look for any way to `closed`: routes, exports of `index.ts`, the production registry's ports | None |
| G3-39 | `close` as PM, system, subscriber or script context | Port refuses; unit poisoned |
| G3-40 | `close` with two ids, then with none (two jobs; the audit values are read); `close` on `closed` (a second call), on `active`, on an unknown job; `recordBlocked` outside `pending_closure` | `job_closed` lists exactly the ids given, or none; `JOB_NOT_OPEN`; `INVALID_TRANSITION`; `NOT_FOUND`; as `close`; S |
| G3-41 | A blocked closure | Commits `job_closure_blocked`; job unchanged |
| G3-42 | Cancel `draft`, `scheduled` and `active` jobs with the fake reporting one pending of each kind in turn; cancel `active` with no reason | `PENDING_SUBMISSIONS`, S; `REASON_REQUIRED` |
| G3-43 | Declare pending closure, cancel, `lockForClosure` or `close` with a shift open | `SHIFT_IN_PROGRESS` |
| G3-44 | The `shiftEnded` fake throws | Shift stays `in_progress`; no audit, no event; the retry succeeds |
| G3-45 | What the fake received | For a shift end, completed record, hand entry and PM close: the `ended` row is already readable in the unit when called; all fields of §4.9, the right rate and source, `rateSetBy`, notes, device, receipt times, who recorded and closed; `removedAt` for a late record after removal; `overrideRemovedBy` after an override was removed, else `null` |

### 9.7 Assignment and schedule

| ID | Attack | Expected |
|---|---|---|
| G3-46 | Assign a `pm`, a deactivated user, a user with no profile, B's worker | `NOT_ELIGIBLE` |
| G3-47 | Overlap by one day, no override | `409` with `{workerId, jobId}` clashes; S. With the pairs named: written once, audit and both events |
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
| G3-59 | For each path of §4.2's table | Exactly those entries and events; before Phase 4 both destination fields `null` |
| G3-60 | A worker route sends `pmClosed`, `rate`, `workerId`, `recordedBy` | `400` |

### 9.9 Creating twice

| ID | Attack | Expected |
|---|---|---|
| G3-61 | Each create of §4.11 sent twice, then twice at once | One row, one audit set, one event; `201` then `200` |
| G3-62 | Repeat after another user edited the row | `200`, current row; a worker profile whose classification or rate has changed: `409 PROFILE_EXISTS` |
| G3-63 | Same id, in scope, other creator or other parent | `409 ID_IN_USE`, no row data |
| G3-64 | Repeat after the creator lost scope; another PM's id outside the sender's scope | `404` (a job's creator: `200` with `{jobId}`, §4.11) |
| G3-65 | The same rate, status, assignment again | Nothing written |
| G3-82 | P1 creates a client with no site, then repeats the request, edits and reads it; P2 does the same with its id | P1: `200`; P2: `404`. A job of P2's on a site of that client lets P2 read it, not edit it |

### 9.10 Audit, personal data and logs

| ID | Attack | Expected |
|---|---|---|
| G3-66 | Each command: actor, role, ids, job, values of §8 | Present; registered types and `jobRequired` flags equal §8's list |
| G3-67 | Make the audit write, then the outbox write, fail on each command | Nothing changes |
| G3-68 | Markers in names, labels, contacts, access notes, titles and reasons; then read audit, events, logs, error bodies | None found, but the active-cancellation reason in `job_cancelled` (C3-13) |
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
| G3-77 | Closure against start and completed record; against the fake's intake (`S` lock) | No shift or submission on a closed job |
| G3-78 | Remove worker against a start; against a completed record | One of remove and start is refused; remove and the completed record both succeed |
| G3-79 | PM change against the old PM's write | Refused after the change |
| G3-80 | Rate change against shift end | One rate, the one in force at `ended_at` |
| G3-81 | All of the above under a seeded stress run | No deadlock (`40P01`) |
| G3-83 | Two workers' first starts on one `scheduled` job, both held after the unlocked status read | Both succeed; `active`, `job_activated` once; no `40P01` |
| G3-84 | Removed while offline: a start without end; then the completed record | `NOT_ASSIGNED`; accepted on the ended assignment |
| G3-85 | A phone an hour slow: a completed record that starts before `assigned_at` | Accepted on the current assignment; the port receives `assignedAt` after `startedAt` |
| G3-86 | An assignment entered an hour late: a completed record, then a hand entry | Both accepted |
| G3-87 | Removed and re-assigned with different override rates; a record in each period | Each gets its own assignment's rate |
| G3-88 | A worker never assigned: start, completed record; a PM's hand entry for them | `404`, `404`; `NOT_ASSIGNED` |

### 9.12 Added at review rounds 1 and 2

| ID | Attack | Expected |
|---|---|---|
| G3-89 | Reopen onto a clash, without and with the pairs | `409`; then written with the override audit |
| G3-90 | Schedule with a worker on two jobs of one day, one of them another PM's | Indicator on the entry; of the other job only `jobId`, dates and PM |
| G3-91 | A PM creates a job for another PM, then repeats | `201`, then `200`, each `{jobId}` only; reading it is `404` |
| G3-92 | Every constraint and trigger of §3.12 by name, and every index of §3 by its columns | Present; each refusal carries its SQLSTATE and name |
| G3-93 | Two rate rows with one `set_at` (inserted as owner) | The higher `seq` is in force |
| G3-94 | Milestones and deliverables: each command; edit a removed one; repeat a create | As §6.4 and §4.11; the removed one is listed with `removedAt` |
| G3-95 | The production `operationalModule` and `createOperationalModule()` | Provide `identity.archivedWork` and no other port |
| G3-96 | P2 opens a site for P1's client, by id: one outside P2's scope, then one P2 can only read | `404` both; S. The CEO's site naming P2 gives P2 the client |
| G3-97 | P2 runs every command of §4.3's table against P1's rows (client id reused, site, job, assign, dates, reopen), then repeats all its reads; also sends `assignedPmId` on a site edit | P2 reads and changes nothing more than before, but for clash dates and PM; `400` for the extra key |
| G3-98 | PM assigns any worker to a draft job and calls every read and command; sets an override equal to the hidden base rate, twice; removes an override that does not exist | The base rate is in no response; the equal override writes a row like any other value; then nothing; nothing |
| G3-99 | A CEO, and a PM, who hold a profile and an assignment set or remove their own override | `403 OWN_PAY`; S |
| G3-100 | The same actors PM-close their own shift and hand-enter one for themselves, repeats included | `403 OWN_PAY`; S |
| G3-101 | Change payment terms, site type, an address and a contact | Audit holds previous and new for the first two and `contactId`; no address, old or new |
| G3-102 | As app, `INSERT` naming each column §3.10 withholds (a job's `status` and closure columns, a site's `status` and archive columns, `removed_*`, `set_at`, `seq`, `assigned_at`, `start_received_at`, `created_at`); compare every grant with §3.10; insert an `ended` shift | `42501` each, except `seq`: a plain explicit value is `428C9` (identity `ALWAYS`), and with `OVERRIDING SYSTEM VALUE` `42501`, as for the platform's `sequence_no` (the implementer confirms both on the database); grants equal; the shift is accepted |
| G3-103 | As app and owner, change a set `removed_at` or `removed_by`, to another value and to `NULL`, on all four tables | Trigger refuses |
| G3-104 | A job of 1,097 days by create, date change and owner insert; one of 1,096 | `400`, `400`, check by name; accepted |
| G3-105 | A hand entry resent with another end, then another break | `409 SHIFT_KEY_REUSED`; S |
| G3-106 | A CEO who holds a worker profile (seeded as owner) sets their own base rate | `403 OWN_PAY`; S |
| G3-107 | Q3-07 with a small `limit` and with 200, over more active users than that, profile-less ones at page ends, invited and deactivated workers among them; a PM calls Q3-08 | Following `nextCursor` gives each active profiled worker exactly once; a short or empty page may carry a cursor; `managers` gives id, name and label only |
| G3-108 | On an `active` job, hold one worker's start after its job lock; a second worker starts | The second completes without waiting; a cancellation or closure still waits |
| G3-109 | Page every list of §6.5 with `limit=1`, with equal dates among the rows; decode each cursor | Each row once, in order; no name in a cursor |
| G3-110 | A 1,096-day job that started 1,095 days before `from`, in the schedule and my jobs | Listed |
| G3-111 | `PATCH` omitting a field, then sending `null` for an optional and for a required one; latitude alone | Unchanged; cleared; `400`; `400` |
| G3-112 | PM close repeated with the same values, then another reason; read a hand entry | `200`; `409 SHIFT_ALREADY_ENDED`; `offlineQueued` is `false` |
| G3-113 | `listManagedJobIds` for P1: jobs of P1, of P2 and of company B; one then moved to P2; with and without `statuses`; `isJobManager` for P1 on each of those jobs, before and after the move, and on an unknown id | Exactly P1's present jobs; only the asked statuses; nothing of B; `isJobManager` `true` only for P1's present jobs |
| G3-114 | `wasEverAssigned` for a current, a removed and a never-assigned worker, and B's job | `true`, `true`, `false`, `false` |
| G3-115 | `getJobContexts` with own, unknown and B's ids, none, and 201; `getJobContext`, `lockJobForSubmission` and, from part 3.3, `getShiftRecord` with an unknown id and B's, of an open shift, and of an ended one, read straight after its end | Own only, with the fields of §4.9 and equal to `getJobContext`; empty; refused; `null` for each of the others; the open shift with its end and rate fields `null`; the ended one equals what the `shiftEnded` fake received, without `rate` and `rateCurrency` |
| G3-116 | `getLastRemoval` for a worker who is current, removed, removed and re-added, removed twice and never assigned; then for B's job | `null`; the removal time; `null`; the later removal time; `null`; `null` |
| G3-117 | Cancel `draft`, `scheduled` and `active` jobs with the fake reporting two losses: name none, then one; then both and an id that is no loss; with one pending as well | `409 UNRESOLVED_LOSSES` with `details.losses` holding both, each with `submissionId` and `type`, S; accepted, the audit listing the two only; `PENDING_SUBMISSIONS` comes first |
| G3-118 | A fake intake holding the job `S` adds a correction while a cancel waits, and the reverse order (L) | Correction first: `PENDING_SUBMISSIONS`; cancel first: the intake finds the job `cancelled`. The fake's answers are read after the job lock |
| G3-119 | As PM, cancel `draft` and `scheduled` jobs that have losses, naming all and naming none; with one pending as well; then a job with no loss. As CEO, the same job with losses named | `403 FORBIDDEN`, S, the job unchanged; `PENDING_SUBMISSIONS`; the PM succeeds; the CEO succeeds |
| G3-120 | End a shift after: (a) override set, worker removed and re-assigned; (b) the same, removed and re-assigned twice; (c) override removed, then removed and re-assigned; (d) the new assignment given its own override; (e) no override ever | `overrideRemovedBy` is (a), (b) who removed the assignment that carried it; (c) who removed the override; (d), (e) `null` |
| G3-121 | `lockSiteForUse` and `getSiteContexts` with own, unknown and B's site ids, none, and 201 | The three fields; `null`, or absent; empty; refused |
| G3-122 | A test unit holds `lockSiteForUse` while the CEO archives the site, and the reverse order (L) | The archive waits; after an archive the function answers `archived` |
| G3-124 | `listOpenShifts` by jobs, by workers, both, neither and 201, with ended shifts and B's ids among them | Exactly the open shifts of A that match either list, each once, three fields; empty; refused |
| G3-125 | Archive and reactivate (with password and code) a worker with a profile, an override and assignments; then UC3-12 by the same CEO with another rate, and with another classification | Profile, rates, override and assignments are as before; `409 PROFILE_EXISTS`; S. T: the same rate and classification: `200`, nothing written |
| G3-126 | Worker archived and reactivated as PM, later as worker again (password and code each time) | While PM (new password, signed in again): worker routes `403`, the old worker token `401`; the rate is unchanged; own-pay refusals hold. Then, signed in again as a worker (new password if reactivated), the worker routes work with the same assignments |
| G3-127 | A shift record made before the archive, sent after reactivation (with the CEO's password and code), a new password and a new sign-in | The old token `401`; with the new one, stored under the same user id |
| G3-128 | `GET /users/:userId/reactivation` (UC2-27) as CEO for an archived user, over 200 assignments, and with an open shift (part 3.3); for an unknown and B's user; as PM and worker; audit, events and logs searched for the rates | The fields of §4.9 by name, `jobStatus` and `status` included, each list `{ items, truncated }`; `404`; `403`; no rate anywhere else |
| G3-129 | A user inserted as the owner, archived and named `Former user`, with a past assignment and an open shift | Lists show the label; PM close and hand entry work |
| G3-130 | Snapshot every `operational` table; archive a worker with an assignment and an open shift (part 3.3), a job's PM and a site's PM; run the outbox worker; reactivate all three (§9.1) | Rows identical at both points; no `operational` audit entry or event; no subscriber registered |
| G3-131 | With job PM P1 archived (`active` jobs seeded as §11.3 says): CEO edits, redates, assigns, removes, sets an override, declares pending closure, reopens, cancels another job (shift close and hand entry from 3.3); P2 tries first, then after being named; a second CEO who is a job's and a site's PM is archived too | All succeed for the CEO; P2 `404`, then succeeds. Before P2 is named, the CEO's `managerUnavailable` job and site lists hold P1's open jobs and site, no closed one and none of an active PM; afterwards the job is gone from it; a PM asking is `403`; the second CEO's job and site are listed. With P1 reactivated but still `invited`, P1's jobs and site are still listed |
| G3-132 | Only worker archived: remove on a `scheduled` job; assign another, remove; repeat the assignment of an archived one on a job where they are still assigned; assign them to a new job; name an archived PM for a job; move another of their jobs' dates onto an archived worker's job | `LAST_WORKER`; succeeds; `200`, nothing written; `422 NOT_ELIGIBLE` twice; `409 SCHEDULING_CONFLICT`. T: an active user |
| G3-133 | Job, schedule, assignments, worker list and site with one archived and one active person; both pickers | Names kept; `archived` true and false; the archived one in no picker |
| G3-134 | **Calendar.** A worker with: a `closed`, a `cancelled` and one closed while they were archived, all past their end; a removed assignment and a removed and re-made one; an open job inside the window; past their end, one `active`, one `scheduled` never started, one with no end date dated yesterday, and one `active` with the assignment removed; a `pending_closure` job with dates including today, declared while they were archived, and one past its end. Seeded as §11.3 says. Archive, change, reactivate, set a new password and sign in again; `GET /workers/me/jobs` for today, for a wide window, and for a past window after the overdue jobs' ends; the CEO's `/schedule` for the same windows; `GET /workers/me/jobs/:jobId` on the excluded ones; a clock-in on an overdue one (part 3.3) | Today: the open job inside and the re-made one; the three overdue ones with `overdue: true`; the `pending_closure` one including today, as completed; each once. Wide window: the same ones once each, plus the `pending_closure` one past its end on its own dates. Past window: no overdue job. Closed, cancelled and removed never; their detail `404`. The clock-in succeeds. On `/schedule` a still open job whose assignment was removed **is** listed, without the worker in its crew. The same before and after reactivation, but for what was changed meanwhile |
| G3-135 | PM reactivated as worker | Jobs and sites still name them; old token `401`; after a new password and sign-in, management routes `403`; `listManagedJobIds` unchanged; CEO names another PM |
| G3-136 | A worker's 51st new record in 24 hours and 101st in 7 days (earlier rows inserted as owner); a replay; ending an open shift; a PM's hand entry for that worker; two completed records at once at 49; notes of 2,001 characters; two refusals within a minute, the log read; both windows full (100 rows: 50 five days old, 50 one hour old); a window that frees in a few seconds | `429 SHIFT_LIMIT`, `Retry-After`, S; `200`; succeeds; succeeds; one of the two; `400`; `Retry-After` and `details.retryAfterSeconds` are equal and about 48 hours, the later window, not 23; `60`; one `WARN` line with the account id and window. The hand entry succeeds although the worker is over the limit. T: one record fewer |
| G3-137 | A PM, and a CEO: the 201st hand entry in 24 hours and the 401st in 7 days (earlier rows inserted as owner), spread over several workers; a repeat; a PM close and ending an open shift at the limit; two entries for two workers at once at 199; another PM's entry | `429 SHIFT_LIMIT` as G3-136, S; `200`; succeed; one of the two; succeeds. T: one row fewer |
| G3-138 | A worker with an assignment and an open shift is promoted to PM (UC2-12); they try to end it, with the old token and then signed in again as PM; the CEO closes it; demoted and signed in again as a worker; they send the end queued before the promotion, and a completed record queued then for another time. A second person, a PM with a job and a site, is demoted, and tries a management route with the old token | `401` with the old token, then `403` on worker routes; the close succeeds; at each role change every `operational` row is unchanged; `409 SHIFT_ALREADY_ENDED`; the record is stored; `managerUnavailable` lists the demoted PM's job and site; their old token `401` |
| G3-139 | End to end: a worker is archived with a shift open; the job's PM closes it; another worker finishes; pending closure; closed through the port; the CEO reads the shifts; the worker is reactivated, sets a new password, signs in again, and their phone sends its own end | History shows the shift and the person, `archived` true before the return; the old token `401`; with the new one `409 SHIFT_ALREADY_ENDED`, S; the job is in neither calendar query and its worker detail is `404` |
| G3-140 | P1, on a client the CEO made whose only site assigned to P1 is `archived`: edit the client; open a site for it | `404` both; S. T: with a second, non-archived site assigned to P1, both succeed |
| G3-141 | P1 `PATCH`es a client with `paymentTermsDays` (the value held), then `billingAddress` `null`, on their own client and on an unknown and B's id; then without those keys, on their own client; a CEO's `PATCH` naming a key is held after the request check while another CEO makes them a PM (L); P1 creates a client with both; the CEO changes both | `403 FORBIDDEN` for every `PATCH` naming a key, S; `200`; `403 FORBIDDEN`, S; `201`; `200` |
| G3-142 | Overdue jobs of P1, of P2, of another worker and of company B; P1 archived, reactivated as PM and signed in again (§9.1), with finished, overdue and future jobs; `/schedule` as A's CEO, P1 and P2, and `/workers/me/jobs` as a worker, for two windows: (a) one that includes today and none of the overdue or finished jobs' own dates; (b) a past one, without today, holding the finished jobs' dates and the overdue jobs' own dates | In (a) the overdue jobs, each only to those whose scope holds it (the CEO all of A's), and no finished job; in (b) finished jobs on their dates, and overdue ones only as ordinary rows of their own dates. No row of company B in either |
| G3-143 | `getWorkerClassification` for a worker with a profile; the same after they are archived, then reactivated as PM; a user with no profile; company B's worker | The classification all three times; `null`; `null` |

### 9.13 Mutations that must turn a test red

| Change to the implementation | Red |
|---|---|
| Add `rate` to a worker query and schema | G3-10, 13 |
| Remove the scope value from one repository read | G3-16 |
| Drop `company_id` from one foreign key or one `tenantWhere` | G3-05, 19 |
| Drop the in-progress unique index | G3-29, 73 |
| Skip `lockAndConfirm` in one command | G3-22 |
| Lock a `scheduled` job `S` in shift start | G3-83 (`40P01`) |
| Lock an `active` job `NKU` in shift start | G3-108 |
| Skip the losses check, or ask before the job lock | G3-117, 118 |
| Let a PM acknowledge losses | G3-119 |
| Look only at the shift's own, or only at the previous, assignment for a dropped override | G3-120 |
| Take `nextCursor` from the last kept row, or use `buildPage`, in Q3-07 | G3-107 |
| Choose the current assignment for every completed record | G3-84, 87 |
| Skip `lockForClosure`'s lock | G3-77 |
| Resolve the rate at receipt time | G3-36, 80 |
| Check state before the repeat rule | G3-54 |
| Answer the repeat or "already in that state" before checking scope | G3-16, 64 |
| Catch the port's error in shift end | G3-44 |
| Let a PM open a site with read scope on the client | G3-96 |
| Compare a new override with the resolved rate | G3-98 |
| Drop the own-pay check | G3-99, 100, 106 |
| Filter assignments by the person's status, or subscribe to `UserDeactivated` | G3-130, 132, 134 |
| Drop the status or `removed_at` filter of *my jobs* | G3-134 |
| Drop the overdue rows, or add them to windows without today | G3-134 |
| Overdue rows outside the company or scope condition | G3-142 |
| Drop the shift limit | G3-136, 137 |
| Put a changed value of a personal field in the audit | G3-68 |

### 9.14 Coverage

| Requirement | Tests |
|---|---|
| Roadmap gate 1: invariants 13, 14, 18, 28, 31 | G3-27; 28; 29, 73; 30, 77; 08, 31 |
| Gate 2: no financial field for a worker | G3-10 to 15 |
| No PM sees a base rate or widens their own scope; nobody acts on their own pay | G3-15, 96 to 100, 106, 140, 141 |
| Exact grants; `removed_at` final | G3-102, 103 |
| Gate 3: a PM cannot read or change another PM's job | G3-16 to 18, 21, 64, 82, 140, 142 |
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
| 3.1 | 01–07, 09, 12, 14, 19, 22, 26, 28, 31, 33, 61–71, 82, 92, 93, 96, 101–103, 106, 107, 109, 111, 121, 141, 143 | 01–07, 09, 12, 19, 22, 31, 61–71, 82, 92, 96, 101–103, 109, 111 |
| 3.2 | 08, 10, 11, 13, 15–18, 20, 21, 23, 24, 27, 30, 32, 37–42, 46–51, 72, 75, 76, 79, 89–91, 95, 97–99, 104, 110, 113–119, 122, 125, 126, 128, 130–135, 140, 142 | 08, 10, 11, 13, 16, 18, 30, 115, 128, 130, 131, 133, 134 |
| 3.3 | 25, 29, 34–36, 43–45, 52–60, 73, 74, 77, 78, 80, 81, 83–88, 100, 105, 108, 112, 120, 124, 127, 129, 136–139 | — |
| 3.4 | 94 | the final lists of 01, 10, 16, 66, 70 |

---

## 10. PROTOTYPE DIFFERENCES

The frontend does not change in this phase (D-13). Track F meets these.

| Prototype | Backend | What Track F does |
|---|---|---|
| Job statuses `Planned`, `Active`, `Completed`, `Cancelled` | `draft`, `scheduled`, `active`, `pending_closure`, `closed`, `cancelled` | New labels and actions. "Completed" splits: declare pending closure (here), close (Review Centre, Phase 4) |
| `managerId` filter in the jobs list, job detail, workers, dashboard and schedule; **none in the map, clients list, client detail or worker detail** | One server-side scope on every read (OQ3-01) | Those four pages show a PM less than today |
| A job has its own address, site contacts, emergency contacts, access instructions and coordinates | They belong to the site (D-03); the job shows them | Pick or create a site first |
| A job holds `costs` and `estimatedRevenue` | Not stored (Approval Doctrine) | Hide until Phase 5 gives figures |
| A job has `priority` | Not stored: no domain names it | Drop it, or raise it |
| Workers have `firstName`, `lastName`, `phone`, `costRate`, `billableRate`, documents | Name from Identity; one pay rate; no phone, billing rate or documents | Remove or wait for the owning phase |
| Client statuses `Active`, `On Hold`, `Do Not Serve` | `active`, `inactive` (OQ3-05) | Map; "On Hold" has no equivalent |
| A project manager edits a client's payment terms and billing address | CEO only after creation | Leave both keys out of the PM's edit form |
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

**Before any job starts:** this specification is approved, **including OQ3-02**, without which client creation and most of part 3.1 cannot be built (§8.2). Phase 2 is merged into `backend`. Every commit passes `npm run check`, `npm run build` and `npm test` on its own branch. Implementers change no gate test. Migrations are generated after pulling `backend` and are never hand-merged.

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
| **3.1** | M1a `operational: domain, scope policy` | §4.1, §4.3 for clients, sites, profiles; repository interfaces, `domain/rate-repository.ts` included | New folder |
| | M1b `operational: tables for clients, sites and profiles` | T3-1 to T3-6, grants, rules, company keys | §11.2; module not registered |
| | M1c `operational: clients, sites, profiles` | UC3-01 to 07, 09 to 16; repositories, `dependencies.ts` and the module's test of what `createSharedDependencies` returns; `lockSiteForUse`, `getSiteContexts`, `getWorkerClassification`; factory, catalogues (3.1 types), routes `/clients`, `/sites`, `/workers`; registry line | `userAuthority` has a provider (Phase 2); no port is provided |
| | G1 | §9.15, part 3.1; the rate boundary rules of §4.4 and their fixtures | After M1c is merged |
| **3.2** | M2a `operational: job tables` | T3-7 to T3-9 | New tables with their keys |
| | M2b `operational: jobs, assignment, schedule` | UC3-08, 17 to 28; `pendingSubmissions` placeholder (nothing pending, no losses), `acknowledgedLosses`; closure port behind `exposeClosurePort`; routes `/jobs`, `/schedule`, worker job routes; `getJobContext`, `getJobContexts`, `lockJobForSubmission`, `isJobManager`, `listManagedJobIds`, `wasEverAssigned`, `getLastRemoval`; `identity.archivedWork` provided and required; job scope for sites and workers | Archiving ships here, when there are jobs to check |
| | G2 | §9.15, part 3.2. Nothing reaches `active` before part 3.3, so these tests seed `active` and `pending_closure` jobs as the owner, through allowed transitions | |
| **3.3** | M3a `operational: shift table` | T3-10, its composite `UNIQUE` included | |
| | M3b `operational: shifts` | UC3-29 to 33; `listOpenShifts`, `getShiftRecord`; `openShift` in the reactivation prompt; `shiftEnded` placeholder; "no shift in progress" added to UC3-21, 23, 26 and to closure; `job_activated` | No earlier gate row creates a shift |
| | G3 | §9.15, part 3.3 | |
| **3.4** | M4a, M4b | T3-11, T3-12; UC3-34 to 39 | |
| | G4 | §9.15, part 3.4; the full column list (G3-01) | |

Rows that list "every column", "every route" or "every type" grow with each gate job; only G4 asserts the final list, so a later part cannot turn an earlier gate red. The module's own registration test changes with each part.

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

---

## 12. OPEN QUESTIONS

"Owner" is a business choice. "PM" is technical. **The PM has ruled on the PM questions** (December 25, 2026; OQ3-36 and OQ3-37 on December 26): all as recommended, with OQ3-09 and OQ3-29 as written below, except OQ3-24, moved to OQ3-34. The owner's questions are open; a plain-English table of them closes this section.

### For the owner

| ID | Question | Recommendation | Alternative |
|---|---|---|---|
| OQ3-01 | Until the roles redesign, what may a project manager see and do? (C3-01) | **As the documents say: own jobs, own sites** (a site where the PM only has a job is read-only, §4.3). Beyond those a PM also sees the name and label of every assignable worker, the names of the other managers, and the dates and PM of another PM's clashing job. The prototype is mixed: the jobs list, job detail, workers list, dashboard and schedule show a PM their own jobs only; the **map, clients list, client detail and worker detail show every job or client of the company**. So this narrows what a PM sees on those four. It enforces no permission key | (B) see everything, change only their own; (C) see and change everything, as CEO minus the CEO-only actions. Each is a change to one policy (§4.3); B and C also change roadmap gate 3 |
| OQ3-02 | The frozen documents name no audit entry type for: client created, changed, deactivated, reactivated; base rate and override changes; PM or worker profile edits; job details edited; `pending_closure → active`; hand-entered shift; milestones and deliverables. An unrecorded change breaks the Audit Doctrine | Approve adding the types listed in §4.8. They are proposals until you do | Do not build the changes that would go unrecorded |
| OQ3-03 | Who may set and see a worker's pay rate? No source says for the base rate | Only the CEO sets and views normal pay rates, required with the classification. A PM can set a special rate on their own jobs without seeing the normal one. From Phase 4, when they approve a timesheet with no special rate, the rate shown is the normal rate (TIMESHEET_DOMAIN, RBAC; §1.5). Nobody sets their own base rate. Workers never see any | PMs see normal rates of workers on own jobs; then any PM could look up any worker's, by assigning them to a draft job |
| OQ3-04 | A phone was offline. Its shift reaches us after the job was closed or cancelled. JOB_DOMAIN and invariant 28 allow no new submission | Refuse it, keep it on the phone, and tell the worker to tell their manager. **Consequences:** the hours never reach the job, so its labour cost stays too low; the server keeps no trace of them; a hand entry is refused too. It happens **whenever** a job is closed or cancelled before a phone has sent its hours, a running or finished job included; the limit of §4.6 is a second way to it (C3-17). An archived person's unsent hours can only be typed in by a manager, or sent after they return. The job is not reopened; pay is settled outside the system | Accept it into a held list for the CEO, which is new scope |
| OQ3-05 | There is no Client domain document. Who creates, edits and deactivates clients, what does `inactive` stop, and who opens a site? (C3-15) | CEO and PM create and edit (a PM edits clients they added and those with a site, not archived, assigned to them; only the CEO changes payment terms and billing address after creation); only the CEO deactivates. A switched-off client gets no new sites or jobs; current work continues. **This specification's own rules:** CEO or PM opens a site, a PM only for a client they may already edit, and is its assigned PM; otherwise the CEO opens it and names the PM. A PM keeps the right to edit, and open sites for, a client they added even after the CEO gives its sites to someone else; a second site of theirs, while not archived, keeps that right too | Only the CEO adds clients, so a manager cannot add a new customer. Or: managers change payment terms and billing address too |
| OQ3-06 | Clients and site contacts are people. May their details be erased on request, and does the permanent audit log hold them? | Audit entries name which personal fields changed, never their values. The records are designed so that details can be removed, but the removal tool is a later operator command (for staff, removal is decided, D-19; for clients and contacts it is not). Exception: the reason for cancelling an active job (C3-13). **Cost:** a corrected address also changes what a closed job shows, and the old one is kept nowhere | Keep old addresses in a table of their own, which can be erased |
| OQ3-32 | Which rate prices a shift that arrives late, when the rate has changed since? (affects pay) | The rate that had been set by the end time the phone or the PM gives. A rate entered later never applies, even on the same day (one exception: an end before the worker's first rate takes the first) | The rate in force when the server receives the end, the literal reading of "submission time" (TIMESHEET_DOMAIN, Rate Model) |
| OQ3-34 | What does a worker see of a job besides its title, address and access notes? | Nothing more than the site contacts, and those only for current jobs. The frozen documents list the title, address and access notes, **not** contacts (C3-18); D-03 puts contacts on the site record, outside the notes. Say if the task description should be shown | Without contacts; or also add `description` and the site name |
| OQ3-35 | May a PM cancel a job when doing so loses rejected or withdrawn hours or costs? (C3-16) | No: only the CEO, so the person who rejected a cost cannot also make it disappear. With no losses a PM cancels as before | As JOB_DOMAIN reads: the PM acknowledges the losses and cancels, and the audit entry is the only check |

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
| OQ3-19 | Which jobs count for conflicts, and what does the warning show of a job outside the PM's scope? | `draft`, `scheduled`, `active`. Outside scope: the clashing dates and the job's PM, no title, client or site | Show the job title (SCHEDULING says "showing the conflicting job") |
| OQ3-20 | A PM must pick from workers who are not yet on their jobs | An "assignable workers" list: id, name, profile label only | Only the CEO adds a worker new to that PM |
| OQ3-21 | What is a PM profile; may a CEO be a job's PM? | A label only. `assigned_pm_id` is a user with role `pm` or `ceo` | Drop PM profiles; PM role only |
| OQ3-22 | Does a worker profile have its own status? | No. "Active" means the account is not archived (deactivated): one source of truth | A second status that can drift |
| OQ3-23 | Coordinates for the map (not in SITE_DOMAIN) | Optional latitude and longitude on the site, supplied by the caller; no geocoding service | Leave the map to Track F |
| OQ3-24 | Do workers see site contacts? JOB_DOMAIN names address and access notes only | Now asked of the owner in OQ3-34 (C3-18). Recommended: yes, for current jobs | Access notes only |
| OQ3-25 | Milestones and deliverables have no domain rules; D-08 and the prototype are the only sources | The prototype's statuses, any change in any direction by the job's PM or CEO, no client action, `removed_at` instead of delete. "Approved" is a label and no approval in the doctrine's sense | A short domain definition first |
| OQ3-26 | Discarding an unused draft (D-05) | Not built. Cancel it; no role gets `DELETE` | A `discarded_at` mark |
| OQ3-27 | Rate currency: TIMESHEET says GBP; a company has its own default currency (Phase 1) | Store the currency, locked to `GBP` in v1 | Use the company's currency |
| OQ3-28 | Which jobs block archiving a site? (C3-10) | `draft`, `scheduled`, `active`, `pending_closure`. Cancelled is finished | Cancelled also blocks (no site with one could ever be archived) |
| OQ3-29 | Names from Identity | **Ruled:** Phase 2 §4.10 has `getDisplayNames`, and `listActiveUsers` for the two pickers. The first name is a Phase 6a obligation (§1.5) | — |
| OQ3-30 | Ports to Phase 4 have no other side before it (§4.9) | §4.9: Phase 3 defines the contracts and passes placeholders that are true while no submission exists; Phase 4 wires the ports and its gate proves no placeholder remains | A provider in a stand-in Review Centre module |
| OQ3-31 | One phase or parts | One phase, four parts (§1.4) | Split the roadmap phase |
| OQ3-33 | Base-rate and classification audit types have no job, so `jobRequired: false`, which departs from Phase 0 §4.10 | Accept: nothing financial happens to any job | Narrow Phase 0's wording to financial events |
| OQ3-36 | What limits a worker account in this phase? (D-22) | A worker: 50 new shift records in 24 hours, 100 in 7 days. Hand entries, by whoever types them: 200 and 400 (§4.6). Honest use fits; a refused record stays on the phone. **If a thief has used up a real worker's limit,** that worker cannot clock in through the app until the window passes (up to a day, or up to a week if the 7-day limit is used up). Their manager enters the hours by hand meanwhile: the worker's limit does not block that. A closed or cancelled job still refuses it | Leave it to Phase 4, which sees them only as timesheets it must not refuse |
| OQ3-37 | A job past its end date and still open: is it in today's work? | **Ruled: yes**, once, marked `overdue`, for `scheduled` and `active` (§4.12) | By the job's dates only |

### The owner's questions in plain words

| No. | Question | What we recommend, and why | The other choice, and what it means |
|---|---|---|---|
| OQ3-01 | How much should a project manager see until roles are redesigned? (This confirms your decision D-02.) | Their own jobs and sites, as your documents say. They also see the names of workers they could assign and of other managers. **A manager sees the dates and manager of a person's other jobs in those dates when they schedule someone, and on their own schedule** (not those jobs' title, client or site). Four screens of today's demo (the map, the client list, a client's page and a worker's page) would then show a manager less. | Managers see everything but change only their own; or they see and change everything except what only the CEO may do. |
| OQ3-02 | Your documents require a permanent history, but name no history entry for some actions (adding or changing a client, changing pay rates, editing a job, typing in a shift and others). May we add them? | Yes. An action that cannot be recorded should not be built, so work cannot start until you answer. | We do not build those actions, adding clients and workers included. |
| OQ3-03 | Who may set and see what a worker is paid per hour? | Only the CEO sets and views normal pay rates, and nobody sets their own. Managers can set a special rate on their own jobs without seeing the normal one. As soon as a timesheet is waiting for a manager to review it, it shows its rate; with no special rate that is the normal rate. Workers never see any. | Managers see normal rates; then any manager could look up any worker's. |
| OQ3-04 | A worker's phone had no signal and their hours arrive after the job was closed or cancelled. Accept them? | No, but know the cost: the hours never appear on the job, so its labour cost stays too low; the system keeps no trace, and a manager cannot type them in either. This can happen **whenever** a job is closed or cancelled before a phone has sent its hours, whether the work was still going on or finished; the daily limit on clock-ins can delay a phone long enough to cause it too. If an account is archived, hours still on that phone can only be typed in by a manager, or sent after the person returns. The phone keeps the record and tells the worker to speak to their manager, who settles pay outside the system. | Late hours wait in a list for the CEO to decide, which is extra work to build. |
| OQ3-05 | Who may add, change and switch off clients, and add their sites? | The CEO and project managers add clients; only the CEO switches one off. A switched-off client gets no new sites or jobs; current work continues. A manager can change only clients they added or manage a current site for. A manager may add a site only for a client they added or already manage a current site for, and then manages it; otherwise you add it and choose the manager. A manager keeps this right for a client they added even after you give its sites to someone else. A manager who adds a client may fill in everything; **after that only you change its payment terms and billing address**. | Only the CEO adds clients, so a manager cannot add a new customer. Or managers may change payment terms and billing address too. |
| OQ3-06 | If a client or a site contact asks to have their details removed, can we do it? (Staff are already settled.) | The records are designed so that details can be removed, but the removal tool is built later. The history notes that a detail changed but never copies it. So a corrected address also changes what finished jobs show, and the old one is gone. One exception, which your documents require: the reason for cancelling a job already under way is kept for good, so it should not name people. | Old addresses are kept in a separate list that can be erased. |
| OQ3-32 | A shift reaches us late and the pay rate has changed since. Which rate pays it? | The rate that was already typed into the system when the shift ended. A pay rise typed in later, even the same day, does not apply to that shift, and neither does a special job rate typed in late. One exception: if a shift ended before the worker had any rate typed in at all, it is paid at their first rate. | The rate in force when the phone's record reaches us. |
| OQ3-34 | What should a worker see of a job? Your documents list the title, address and entry instructions, not the site contacts. | Workers see the title, dates and address, and, while the job is current, the entry instructions and the site contacts' names, roles, phone numbers and e-mail addresses; not the description or the site name. | Without the contacts; or show the description and site name too. |
| OQ3-35 | May a manager cancel a job if that would permanently lose hours or costs that were rejected or withdrawn and not re-sent? | No, only the CEO, so that a manager cannot reject a cost and then make it vanish. Your documents let managers cancel a job that has not started; this is stricter. | Managers may cancel after confirming the losses; the history records it. |

**Notes, not questions.**
- Shifts recorded before Phase 4 never get a timesheet, so the shift feature must not be used for real work until then.
- Nobody can enter or close their own shift as a manager; with no other eligible manager, that job cannot be closed.
- A job past its end date that is still open stays on Today, marked overdue, until it is declared complete, moved to new dates or cancelled; removing a worker takes it off that worker's list only.
- A worker's account can clock in at most 50 shifts a day and 100 a week. A thief with that account could use this up; the manager then types in that worker's hours until it clears, which takes up to a week.
