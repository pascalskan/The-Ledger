# PHASE 3 — OPERATIONAL MODULE

Version: DRAFT v0.1 — sections 1 to 4, and the open questions (§12). Sections 5 to 11 follow after the PM's review.
Status: **DRAFT.** Nothing is approved.
Author: `backend-architect`
Branch: `agent/backend-architect/phase-3-spec` (from `backend` @ 2e6a508)

Every choice the sources do not settle is a question in §12, numbered `OQ3-nn`. The text describes the recommended answer. Where sources disagree, §2.3 lists the disagreement (`C3-nn`).

**Depends on an unapproved specification.** Phase 2 is at v0.6 and not approved by the owner. Anything that rests on it is marked `[OQ2-nn]` or `[Phase 2]`.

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
| **Start-up refuses a port that is required with no provider, or provided with no requirer** (`registry/build-registries.ts`) | A port to or from Phase 4 cannot be registered in Phase 3 (§4.9, OQ3-30) |
| Pagination helper | Every list |

The obligations of Phase 0 §4.10 that apply to every phase apply here; §9 will map each to a test.

**Phase 1 (tenant).**

| Input | Used for |
|---|---|
| `company_id uuid NOT NULL` referencing `tenant.companies`, added by custom migration (§3.1.5) | Every table |
| `getTenantContext`; `tenant.*` is never read directly | Demo flag, default currency (OQ3-27) |
| The platform's tenant-status check | Suspended and terminated companies are refused before any use case |

**Phase 2 (identity) — unapproved.**

| Input | Used for | If the owner answers otherwise |
|---|---|---|
| `identity.users` with `UNIQUE (company_id, user_id)` | Composite foreign keys for every staff reference | — |
| `getUserContext(uow, userId)`: id, role, status | Role and status of an assignee | — |
| `platform.userAuthority.lockAndConfirm(uow, roles)` | Authority on every write (Phase 2 §4.9) | — |
| A leaver who returns gets a **new account** `[OQ2-02]` | A new worker profile; classification and rate are entered again; history stays under the old id; no link between the two | With reactivation, the old profile simply resumes. No schema change either way: the profile is keyed by user id |
| Name and address of former staff may be erased `[OQ2-27]` | This module copies no staff name or address into any table, event or audit value | Nothing to change here |
| Display tags move to Phase 3 profiles (Phase 2 §1.2) | `profile_label` | — |

**Gaps in Phase 2 that Phase 3 or 6a will meet (OQ3-29):** `getUserContext` returns no name, and lists of crews and schedules need one (a batch lookup is needed); only `display_name` exists, while the portal shows a **first name** only (CLIENT_PORTAL_DOMAIN, Crew Visibility).

**What later phases get from this one.**

| Phase | Needs | Given by |
|---|---|---|
| 4 | Job context; the job row lock; closure; a guard for active cancellation; the shift-end hook with the resolved rate; "may this PM act on this job" | §4.5, §4.9 |
| 4a | Sites and jobs to attach assets to; `ShiftStarted` / `ShiftEnded` for `in_use` (ASSET_DOMAIN, Lifecycle) | §7 |
| 5 | Classification at approval time (Invariant 23); job attribution | §4.9 |
| 6a | Sites by client, jobs by status, crew, milestones, deliverables | §3, D-08 |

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
| C3-03 | JOB_DOMAIN: cancelling an active job needs every pending submission resolved. Operational Core cannot see submissions; D-06 covers closure only | 08 |
| C3-04 | D-06 says `SELECT … FOR UPDATE`. The project uses `FOR NO KEY UPDATE`, because `FOR UPDATE` conflicts with foreign-key checks | 09 |
| C3-05 | D-06 step 4: the closure use case writes the audit entry and `JobClosed`. SERVICE_ARCHITECTURE: `transitionJobStatus` writes them. The catalogue gives a type one owning module. The same applies to `job_closure_blocked` | 09 |
| C3-06 | JOB_DOMAIN: `completed_at` is set on the status `completed`, which does not exist | 10 |
| C3-07 | JOB_DOMAIN invariant 1: no job without a `scheduled_date`. SCHEDULING_DOMAIN invariant 1: a draft may have none | 11 |
| C3-08 | TIMESHEET_DOMAIN: shift status `in_progress`, `ended`, `submitted`, and `pm_closed` as a flag. Summary and roadmap draw `pm_closed` as a state | 15 |
| C3-09 | TIMESHEET_DOMAIN and SCHEDULING_DOMAIN: a PM may create a shift record by hand. TIMESHEET RBAC: a PM cannot start or end a shift | 16 |
| C3-10 | SITE_DOMAIN: archive needs no job "in a non-closed state", then lists "open, active, or pending-closure". A cancelled job is not closed | 28 |
| C3-11 | EVENT_ARCHITECTURE lists Operational as a consumer of `ClientRequestJobCreated`. CLIENT_REQUEST_DOMAIN: only a PM or CEO creates a job. Phase 3 has no subscriber; Phase 6a must call a use case with the human's context | — |

---

## 3. DATA MODEL

### 3.1 Conventions

1. One schema, `operational`. Phase 0 §3.1 and Phase 1 §3.1 apply: `uuid` keys, `timestamptz`, explicit constraint names, no hard deletes (no runtime role has `DELETE` or `TRUNCATE`, and triggers refuse both).
2. **Every table has `company_id uuid NOT NULL`**, with the foreign key to `tenant.companies` added by custom migration.
3. **Every reference between tables is a composite key that includes `company_id`**, so a row can never name another company's row. Each referenced table has `UNIQUE (company_id, <id>)`. Every read uses `tenantWhere`; another company's id answers exactly as an unknown id (`404`).
4. **Staff are referred to by `(company_id, user_id)`** to `identity.users` `[Phase 2]`. `worker_id` and `pm_id` in domain language are the user id. No table holds a staff name or address `[OQ2-27]`.
5. Text rule of Phase 1 §3.1.9. Multi-line fields (`description`, `notes`, `access_notes`, reasons) also allow a line feed.
6. "Immutable" below is enforced by the column grant and a trigger. `company_id`, primary keys, `created_at` and `created_by` are immutable in every table and are not repeated. Mutable tables carry `updated_at`.

### 3.2 T3-1 `operational.clients`

| Column | Type | Null | Rules |
|---|---|---|---|
| `client_id` | `uuid` | no | PK |
| `name` | `text` | no | 1–200. May be a person's name |
| `status` | `text` | no | `active` \| `inactive`; default `active` |
| `email`, `phone`, `billing_address` | `text` | yes | Personal data possible |
| `payment_terms_days` | `integer` | yes | 0–365. Commercial: CEO and PM only |
| `created_by`, `created_at` | | no | |

Index `(company_id, status, name, client_id)`. No portal flag: Phase 6a owns portal accounts, and a flag here would be a second source of truth (SITE_DOMAIN lists one).

### 3.3 T3-2 `operational.sites` and T3-3 `operational.site_contacts`

`sites`:

| Column | Type | Null | Rules |
|---|---|---|---|
| `site_id` | `uuid` | no | PK; also `UNIQUE (company_id, site_id, client_id)` |
| `client_id` | `uuid` | no | FK `(company_id, client_id)`. **Immutable** (SITE_DOMAIN constraint 1; invariant 14) |
| `name` | `text` | no | 1–200 |
| `address_street`, `address_city`, `address_postcode`, `address_country` | `text` | no | Country is ISO 3166 alpha-2 |
| `site_type` | `text` | no | The ten codes of SITE_DOMAIN, Site Types |
| `status` | `text` | no | `active` \| `inactive` \| `archived` |
| `assigned_pm_id` | `uuid` | yes | User reference |
| `access_notes` | `text` | yes | ≤ 4000. Sensitive: never in audit values, events or logs |
| `latitude`, `longitude` | `double precision` | yes | Both or neither; in range (OQ3-23) |
| `archived_at`, `archived_by` | | yes | Set together, only with `archived` |

An archived row refuses every update (invariant 31). Indexes `(company_id, client_id)`, `(company_id, assigned_pm_id)`.

`site_contacts` (D-03): `contact_id` PK; `site_id` (immutable, FK); `kind` (`site` \| `emergency`); `name` (1–200); `role`, `phone`, `email` (nullable); `removed_at`, `removed_by` (nullable, set once). All personal data.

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
| `worker_rates` | `rate_id` PK; `worker_id` (FK to the profile); `rate numeric(10,2)` > 0; `rate_currency` = `GBP` (OQ3-27); `set_by`; `set_at` |
| `assignment_rates` | `assignment_rate_id` PK; `assignment_id` (FK); `rate numeric(10,2)` > 0 or `NULL` (override removed); `rate_currency`; `set_by`; `set_at` |

The rate at a moment is the newest row with `set_at` ≤ that moment. Rate resolution (TIMESHEET_DOMAIN, Rate Model): the assignment's rate if one is in force, else the profile's base rate, with `rate_source` `job_assignment_override` or `worker_profile`. If a device time is earlier than the first base-rate row, the first row applies. A profile is created together with its first rate (one transaction), so a rate always exists (OQ3-03). Indexes `(company_id, worker_id, set_at)`, `(company_id, assignment_id, set_at)`.

### 3.6 T3-8 `operational.jobs`

| Column | Type | Null | Rules |
|---|---|---|---|
| `job_id` | `uuid` | no | PK |
| `client_id`, `site_id` | `uuid` | no | FK `(company_id, site_id, client_id)` to `sites`, so the client is always the site's (invariant 13). **Immutable** |
| `title` | `text` | no | 1–200 |
| `description` | `text` | yes | ≤ 4000 |
| `status` | `text` | no | `draft`, `scheduled`, `active`, `pending_closure`, `closed`, `cancelled` |
| `assigned_pm_id` | `uuid` | no | User reference |
| `scheduled_date` | `date` | no | OQ3-11 |
| `scheduled_end_date` | `date` | yes | `>= scheduled_date` |
| `completed_at` | `timestamptz` | yes | Non-null exactly in `pending_closure` and `closed` (OQ3-10) |
| `closed_at`, `closed_by` | | yes | Set together, exactly in `closed` |
| `closure_notes` | `text` | yes | Only in `closed` |
| `cancelled_at`, `cancelled_by` | | yes | Set together, exactly in `cancelled` |
| `cancellation_reason` | `text` | yes | Required when cancelled from `active` |

A trigger allows only the status changes of §4.2 and freezes every column of a `closed` or `cancelled` job. Indexes `(company_id, assigned_pm_id, status)`, `(company_id, site_id, status)`, `(company_id, status, scheduled_date, job_id)`.

No revenue, cost, estimate or margin column (Approval Doctrine).

### 3.7 T3-9 `operational.job_assignments`

`assignment_id` PK; `job_id`, `worker_id` (FKs; immutable); `assigned_by`, `assigned_at`; `removed_by`, `removed_at` (set once, together). Partial unique `(company_id, job_id, worker_id) WHERE removed_at IS NULL`. Also `UNIQUE (company_id, assignment_id, job_id, worker_id)` for shifts. Index `(company_id, worker_id) WHERE removed_at IS NULL`. Rows are history: a removal and re-adding make two rows.

### 3.8 T3-10 `operational.shifts`

| Column | Type | Null | Rules |
|---|---|---|---|
| `shift_id` | `uuid` | no | **Made by the client.** PK is `(company_id, shift_id)` |
| `assignment_id`, `job_id`, `worker_id` | `uuid` | no | One composite FK to `job_assignments`, so no shift exists without an assignment (TIMESHEET constraint 4). Immutable |
| `status` | `text` | no | `in_progress` \| `ended` (OQ3-15) |
| `started_at` | `timestamptz` | no | Device time (OQ3-17). Immutable |
| `ended_at` | `timestamptz` | yes | Null exactly when `in_progress`; `> started_at` |
| `break_minutes` | `integer` | no | Default 0; ≥ 0 and less than the duration, so hours are positive (TIMESHEET constraint 2) |
| `notes` | `text` | yes | Entered at end |
| `device_id` | `text` | yes | 1–100 |
| `offline_queued` | `boolean` | no | Set if either action was queued |
| `start_received_at` | `timestamptz` | no | Server clock. Immutable |
| `end_received_at` | `timestamptz` | yes | Server clock |
| `pm_closed` | `boolean` | no | Default false |
| `pm_closed_by`, `pm_close_reason` | | yes | Present exactly when `pm_closed` |
| `recorded_by` | `uuid` | no | The worker, or the PM or CEO who entered it by hand |

**Partial unique `(company_id, worker_id) WHERE status = 'in_progress'`** (invariant 18). An `ended` row refuses every update. Indexes `(company_id, job_id, status)`, `(company_id, worker_id, started_at)`.

A shift under one minute is stored; the warning is Phase 4's (TIMESHEET, Minimum Shift Duration).

### 3.9 T3-11 `job_milestones` and T3-12 `job_deliverables` (D-08, OQ3-25)

| Table | Columns |
|---|---|
| `job_milestones` | `milestone_id` PK; `job_id` (FK, immutable); `title`; `description`; `status` `upcoming` \| `in_progress` \| `completed` \| `delayed`; `target_date`; `completed_date`; `removed_at`, `removed_by` |
| `job_deliverables` | `deliverable_id` PK; `job_id`; `title`; `description`; `status` `pending` \| `submitted` \| `approved`; `issued_date`; `removed_at`, `removed_by` |

Both may be shown to a client later, so neither is for internal notes.

### 3.10 Grants

`ledger_app` only: `SELECT`, column-level `INSERT`, and `UPDATE` of the mutable columns named above; no `UPDATE` on either rate table. `ledger_worker` and `ledger_runtime` get **nothing** in `operational`: this phase has no subscriber. A later phase that needs a read adds its own narrow grant, and never on the rate tables.

### 3.11 Where personal data sits

| Person | Columns | Erasure (OQ3-06) |
|---|---|---|
| Client (may be a person) | `clients.name`, `email`, `phone`, `billing_address`; `sites.name`, address, coordinates, `access_notes` | Overwritten in place; ids and history stay |
| Site and emergency contacts | `site_contacts.name`, `role`, `phone`, `email` | Same |
| Staff | **No name, address or phone in this module** `[OQ2-27]` | Identity's job |

Free text (titles, descriptions, notes, reasons) can name anyone. It is not guaranteed erasable by rule; the erasure command must be able to overwrite it.

---

## 12. OPEN QUESTIONS

"Owner" is a business choice. "PM" is technical.

### For the owner

| ID | Question | Recommendation | Alternative |
|---|---|---|---|
| OQ3-01 | Until the roles redesign, what may a project manager see and do? (C3-01) | **As the documents say: own jobs, own sites.** The prototype already filters a PM's jobs, job detail, workers, dashboard and schedule to their own, so this changes little. It enforces no permission key | (B) see everything, change only their own; (C) see and change everything, as CEO minus the CEO-only actions. Each is a change to one policy (§4.3); B and C also change roadmap gate 3 |
| OQ3-02 | The frozen documents name no audit entry type for: client created, changed, deactivated, reactivated; base rate and override changes; PM or worker profile edits; job details edited; `pending_closure → active`; hand-entered shift; milestones and deliverables. An unrecorded change breaks the Audit Doctrine | Approve adding the types listed in §4.8. They are proposals until you do | Do not build the changes that would go unrecorded |
| OQ3-03 | Who may set and see a worker's pay rate? No source says for the base rate | The CEO sets the base rate, required with the classification. A PM sets an override on own jobs (TIMESHEET_DOMAIN) and sees rates only for workers on own jobs. Workers never | PM never sees the base rate, only the override they set |
| OQ3-04 | A phone was offline. Its shift reaches us after the job was closed or cancelled. JOB_DOMAIN and invariant 28 allow no new submission | Refuse it, keep it on the phone, and tell the worker to tell their manager. The job is not reopened. Pay is then settled outside the system | Accept it into a held list for the CEO, which is new scope |
| OQ3-05 | There is no Client domain document. Who creates, edits and deactivates clients, and what does `inactive` stop? | CEO and PM create and edit; only the CEO deactivates; an inactive client gets no new site or job; existing jobs continue | CEO only for clients, which stops a PM adding a new customer |
| OQ3-06 | Clients and site contacts are people. May their details be erased on request, and does the permanent audit log hold them? | Audit entries name which personal fields changed, never their values. A later operator command overwrites them in place (extends `[OQ2-27]`) | Keep old and new values: nothing can then ever be erased |

### For the PM

| ID | Question | Recommendation and reason | Alternative |
|---|---|---|---|
| OQ3-07 | How does a shift end reach the timesheet? (C3-02) | A port Phase 4 implements, called inside the shift-end unit (D-17 pattern). A subscriber leaves a window in which the job closes first, and `active_only` events delivered during a suspension are never replayed: hours would be lost | The subscriber, plus a closure check for ended shifts without a timesheet and a replay path |
| OQ3-08 | Cancelling an active job (C3-03) | Operational owns the route and asks a "pending submissions" port that Phase 4 implements | A second Review Centre use case, like closure; active cancellation then waits for Phase 4 |
| OQ3-09 | Closure path (C3-04, C3-05) | A port with `roles: ['ceo']`; Operational writes `job_closed`, `JobClosed` and `job_closure_blocked`; lock `FOR NO KEY UPDATE`. Needs a wording change to D-06 | Export a public function and rely on review |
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
| OQ3-22 | Does a worker profile have its own status? | No. "Active" means the account is not deactivated: one source of truth | A second status that can drift |
| OQ3-23 | Coordinates for the map (not in SITE_DOMAIN) | Optional latitude and longitude on the site, supplied by the caller; no geocoding service | Leave the map to Track F |
| OQ3-24 | Do workers see site contacts? JOB_DOMAIN names address and access notes only | Yes, for current jobs: the notes already hold "contacts on site" and D-03 moves contacts there | Access notes only |
| OQ3-25 | Milestones and deliverables have no domain rules; D-08 and the prototype are the only sources | The prototype's statuses, any change in any direction by the job's PM or CEO, no client action, `removed_at` instead of delete. "Approved" is a label and no approval in the doctrine's sense | A short domain definition first |
| OQ3-26 | Discarding an unused draft (D-05) | Not built. Cancel it; no role gets `DELETE` | A `discarded_at` mark |
| OQ3-27 | Rate currency: TIMESHEET says GBP; a company has its own default currency (Phase 1) | Store the currency, locked to `GBP` in v1 | Use the company's currency |
| OQ3-28 | Which jobs block archiving a site? (C3-10) | `draft`, `scheduled`, `active`, `pending_closure`. Cancelled is finished | Cancelled also blocks (no site with one could ever be archived) |
| OQ3-29 | Names and first names from Identity (§1.5) | Add a batch name lookup to Identity's surface in part 3.1. Raise first and last name with Phase 2 before it is approved | The portal splits `display_name` |
| OQ3-30 | Ports to Phase 4 cannot be registered before it (§1.5) | §4.9: Phase 3 defines the contracts; Phase 4 wires them | A stub provider (a gate that says "nothing pending" in production) |
| OQ3-31 | One phase or parts | One phase, four parts (§1.4) | Split the roadmap phase |
