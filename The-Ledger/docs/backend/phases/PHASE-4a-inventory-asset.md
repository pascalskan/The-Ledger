# PHASE 4a — INVENTORY & ASSET MODULE

Version: DRAFT v0.1 — sections 1 to 4 and the open questions. Sections 5 to 11 follow.
Status: **DRAFT.** Nothing is approved.
Author: `backend-architect`
Branch: `agent/backend-architect/phase-4a-spec` (from `backend`)

Every choice the sources do not settle is a question in §12, numbered `OQ4a-nn`. The text describes the recommended answer. Where sources disagree, or this draft departs from one, §2.3 says so (`C4a-nn`). A rule marked **own** is this specification's, not a frozen domain's.

**Depends on unapproved specifications.** Phase 2 (v0.6.1), Phase 3 (draft v0.6) and Phase 4 (draft v0.5) wait for the owner. What rests on an open answer is marked `[OQ2-nn]`, `[OQ3-nn]` or `[OQ4-nn]` (§1.6).

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 4a)

| ID | Item |
|---|---|
| S4a-01 | `inventory` schema: stock items, locations, levels, movements, assets, assignments, maintenance, usage history |
| S4a-02 | Stock catalogue: items, units, unit cost and its history |
| S4a-03 | Locations: depot, vehicle, site |
| S4a-04 | Replenishment, transfer and write-off (CEO), each audited |
| S4a-05 | One asset register for the prototype's "equipment" and "assets"; lifecycle; retirement terminal and CEO only |
| S4a-06 | Assignment to a job, worker or site; one open assignment per asset |
| S4a-07 | Cost model per hour or per use, with its history |
| S4a-08 | Low stock alert (a record and an event; it only notifies) |
| S4a-09 | Stock levels and asset history from approved usage (built here, switched on by Phase 5) |
| S4a-10 | The `review_centre.usageCatalogue` port and the foreign keys on the report lines |
| S4a-11 | Stock and Asset audit types and events |

### 1.2 Excluded

| Not in Phase 4a | Where |
|---|---|
| `InventoryMutation`, `EquipmentUsageRecord`, any cost on a job, any invoice line | Phase 5 |
| Voids and adjustments, and what they do to a stock level (C4a-20) | Phase 5 |
| Sending a notification | Phase 7 |
| Purchase orders, suppliers, reservation, batch costing, barcodes, stock budgets | Not in v1 (STOCK_DOMAIN) |
| Vehicle fleet records, depreciation, maintenance scheduling, client-owned or hired equipment | Not in v1 (ASSET_DOMAIN) |
| A stock-count correction movement | Not built (OQ4a-03) |
| Any frontend change | Track F (D-13) |

### 1.3 Roadmap gate (proven in §9, later)

1. Invariant 20 (an asset is on one active job at a time) and invariant 32 (retirement is terminal).
2. A stock level changes only through an approved report's mutation, or an audited replenishment, transfer or write-off.

Doctrines to verify: Approval, Audit, Job Attribution, automation never approves, worker financial invisibility, demo and company isolation.

### 1.4 Build order and what is usable when

| Part | Holds | Needs the code of |
|---|---|---|
| 4a.1 | Catalogue, locations, levels, movements by people, alerts | Phases 1 to 3 |
| 4a.2 | Assets, assignments, maintenance, retirement | Phases 1 to 3 |
| 4a.3 | The `usageCatalogue` port and the two foreign keys | Phase 4 |
| 4a.4 | The usage subscriber, **off** in the real registry | Phase 4 |

The roadmap says 4a depends on Phase 3 only. Parts 4a.3 and 4a.4 also need Phase 4.

**Who changes a stock level, and when**

| Stage | Levels change by | Report lines |
|---|---|---|
| 4a.1 | Replenishment, transfer, write-off | Refused (`USAGE_NOT_AVAILABLE`, Phase 4 §4.6) |
| 4a.3, before Phase 5 | The same | Accepted and held. **No report can be approved** (Phase 4 §4.7), so no usage is lost |
| With Phase 5 | The same, and every approved stock line, a few seconds after its approval | Accepted |

So until Phase 5 the levels leave out all usage reported so far. When those old reports are approved later, they are deducted then. A starting count typed in after the goods were used would deduct them twice. §12 tells the owner this.

### 1.5 Inputs and obligations

**Phase 0 (platform).** Unit of Work and `adopt`; audit and outbox writers; type catalogues; `tenantScope`, `tenantWhere`, `tenantValues`; ports; subscribers; pagination. From §4.10 of that specification:

| Obligation | Where here |
|---|---|
| Narrowest grants; `ledger_worker` gets nothing in `financial` | §3.9, §4.7 |
| `*_by` only from `ctx.actor` of a user context | §4.3 |
| Every type listed with its `jobRequired` flag, owned by one module | §4.12 |
| Event payloads carry identifiers, never amounts | §4.7, §4.12 |
| Path parameters are UUIDs | §6 (later) |
| Functions: `REVOKE EXECUTE … FROM PUBLIC`; no `set_config`; no `SECURITY DEFINER` | §3.10 |
| **Name a detection path for a dead-lettered event whose subscribers have effects** | §4.7 |

**Phase 2 (identity), unapproved:** `platform.userAuthority.lockAndConfirm`, `getUserContext`, `getDisplayNames`, `identity.users` with `UNIQUE (company_id, user_id)`.

**Phase 3 (operational), unapproved.** Used as written: `getJobContext`, `getJobContexts`, `isJobManager`, `listManagedJobIds`, `lockJobForSubmission` (taken here as the public job `S` lock, whatever its name).

**Needed from Phase 3 and not given.** This specification does not edit it.

| Function | Answer | Why |
|---|---|---|
| `lockSiteForUse(uow, siteId)` | Takes the site `S`; `{ siteId, status, assignedPmId }`, or `null` | A site location or a site assignment; the race with archiving; the PM's scope |
| `getSiteContexts(uow, siteIds)` | The same fields for one page, no lock | Flags and scope on lists |
| `listOpenShifts(uow, { jobIds, workerIds })` | `{ shiftId, jobId, workerId }[]` for shifts in progress on any of those jobs or by any of those workers; at most 200 ids each | `in_use` (§4.9), for a page in one query |
| `listJobIdsBySite(uow, siteId, statuses)` | Ids of the site's jobs in those statuses | Which site-stationed assets a job sees |

**Needed from Phase 4** (§4.6 gives the reasons):

| Change to Phase 4 | Why |
|---|---|
| `usageCatalogue` refuses a line only when the id is **unknown**, not when the item or asset is inactive | A late report must not be lost (OQ4a-02) |
| Reviewer flags `item_discontinued`, `asset_retired`, `asset_in_maintenance`, `asset_not_assigned`, `asset_elsewhere`; all of them in the review token | The reviewer is the control that replaces the refusal |
| The port gains `describeUsage` and `suggestStockLocations`, and the reviewer's view shows their answers | Names, status and the suggested location; Review cannot import Inventory |
| Approval of a report takes `stockLocations: [{ lineNo, locationId }]` and passes it to `reportApproved` | The location override (C4-17) |

**Obligations this specification puts on Phase 5:**

| Obligation | Where |
|---|---|
| Call `priceUsage` for the location, unit cost and rate of each line; never read `inventory` tables | §4.6 |
| Record `InventoryMutationCreated` and `EquipmentUsageRecorded` with the payloads of §4.7, one per record, in the approval's unit; write `inventory_mutation_created` and `equipment_usage_recorded` | §4.7 |
| Switch the subscriber on and prove it in the Phase 5 gate | §4.7 |
| Provide the check that finds usage never applied, with `findUnappliedUsage` | §4.7 |
| Say what a void or an adjustment does to stock (C4a-20) | §12 |

### 1.6 Open answers of earlier phases that this draft rests on

| Question | Assumed | If answered otherwise |
|---|---|---|
| OQ2-02 | A returning person is a new account | With reactivation a returner keeps their van and equipment. No schema change |
| OQ3-01 | A PM acts on own jobs and sites | §4.3's PM rows follow the new answer |
| OQ3-02 | Missing audit types may be added with approval | OQ4a-04 follows it |
| OQ3-27 | Money is GBP | The `currency` checks of §3 change |
| OQ4-13 | Lines are refused until this phase | — |
| OQ4-23 | A module's folder name may differ from its schema | Not needed here: both are `inventory` |

---

## 2. SOURCES

### 2.1 Doctrine and decisions

| Source | Used for |
|---|---|
| `CLAUDE.md`; LEDGER_CANONICAL_CONTEXT | No inventory deduction without approval; automation never approves; workers see no money |
| D-02 | Four doctrine roles only |
| D-05 | No hard deletes: discontinue, deactivate, retire, end |
| D-17 | Approval and financial records in one transaction; the mutation events follow asynchronously |

No other approved decision names stock or assets.

### 2.2 Domains, architecture and code

| Source | Used for |
|---|---|
| STOCK_DOMAIN, ASSET_DOMAIN | All of §3 and §4 |
| REPORT_DOMAIN | Usage lines, "active" catalogue, offline reliability, audit types |
| SITE_DOMAIN (equipment and stock; archive), JOB_DOMAIN (mini-ledger) | Site stationing and archiving; job attribution |
| FINANCIAL_RECORD_CORRECTION_DOMAIN | Mutations are corrected there, not here |
| DOMAIN_MODEL_SUMMARY | Invariants 20, 32 |
| BACKEND_DOMAIN, SERVICE, DATA, EVENT, API, AUTH architecture; roadmap | Ownership, events, dependency direction |
| Phase 0 §3.5, §4.5, §4.9, §4.10; Phase 2 §4.9–§4.10; Phases 3 and 4 drafts; `server/platform/registry/types.ts` | Platform rules |
| `client/src/lib/mockData.ts` | Behaviour only. The prototype merges stock by name, deletes records, drops a deduction without a word when the count is too low, and prices equipment with a client day rate. None of that carries over |

### 2.3 Where the sources disagree, and where this draft departs

| ID | Conflict | Treatment |
|---|---|---|
| C4a-01 | STOCK calls a replenishment, transfer and write-off an `InventoryMutation`. DATA_ARCHITECTURE puts `InventoryMutation` in `financial`, where a job and an approval are mandatory, and Phase 4a comes before Phase 5 | `inventory.stock_movements` holds every movement, people's and usage. `InventoryMutation` in `financial` is job usage only (§4.2) |
| C4a-02 | DATA_ARCHITECTURE: levels change "only via mutation events from Financial Normalization". STOCK and the roadmap gate: also by audited replenishment, transfer and write-off | The gate's wording is followed |
| C4a-03 | A write-off reduces company assets, with `job_id` null. Job Attribution Doctrine: nothing financially significant exists without a job. Phase 0: every financially relevant type is `jobRequired` | STOCK is followed: no job, no financial record, `jobRequired: false` (OQ4a-12) |
| C4a-04 | STOCK constraint 6: a level "cannot go below zero in the system". Its summary table and the rest of constraint 6: the approval proceeds and the negative is flagged | A level may be negative. It is the true sum; holding it at zero would hide usage (§4.4) |
| C4a-05 | SERVICE_ARCHITECTURE: Inventory depends on Financial Normalization. But Phase 5 must read the unit cost, rate and location from Inventory, and the roadmap has Phase 5 depend on 4a | Financial Normalization imports Inventory. Inventory hears from it by event **name** only, which needs no import. SERVICE_ARCHITECTURE's two dependency lines want changing (OQ4a-05) |
| C4a-06 | STOCK resolves a location from "the worker's assigned vehicle stock". No domain links a worker to a vehicle. ASSET puts vehicles outside its scope, yet gives one as an example of a worker's equipment | A vehicle **location** may name its holder (own). A vehicle is not an asset record |
| C4a-07 | STOCK names one "company depot" and one stock at a site. Nothing says there is only one | One default depot; one active location per site (§4.5) |
| C4a-08 | REPORT: equipment cost rate is "per hour/day". ASSET: per hour or per use | ASSET, the more specific and later in detail |
| C4a-09 | STOCK constraint 2 and REPORT constraints 4 and 5: only active items and assets in a report. REPORT and Phase 4: an offline report must survive | **A departure:** "active only" is what the pickers offer. A line naming a known but inactive one is accepted and flagged (OQ4a-02) |
| C4a-10 | ASSET: `in_use` is "a shift is in progress that has this asset". A shift names no asset. Phase 3 §1.5 expects a `ShiftStarted` subscriber; EVENT_ARCHITECTURE does not list Inventory as its consumer | `in_use` is worked out when read, not stored (§4.9). No shift event is consumed |
| C4a-11 | ASSET transitions: maintenance and retirement from `available` or `assigned`, never from `in_use`; an assignment ends from `assigned` | **A departure:** `in_use` blocks nothing, because it may be a phone that is offline (§4.9) |
| C4a-12 | ASSET transitions: `assigned → retired`. ASSET retirement and constraint 8: end the assignment first | The stricter text: `409 ASSIGNMENT_OPEN` |
| C4a-13 | `other` items and assets: "description mandatory". Neither field table has a description | A `description` column, required for `other` |
| C4a-14 | ASSET: a site-stationed asset's `current_location` is the site location. A site need not have a stock location | Where an asset is stationed comes from its open assignment; `location_id` is where it is kept otherwise |
| C4a-15 | SITE: stock items "may be assigned to a site". STOCK has no such assignment | It is a stock location of type `site` holding a level |
| C4a-16 | ASSET: an asset may be assigned to a job or a worker, with both fields on one record. Nothing says whether both at once | One open assignment of any kind (own; follows `available → assigned`) |
| C4a-17 | The Canonical Context lists Inventory Usage and Equipment Usage as submission types | As C4-21: they are lines of a report, and pass review with it |
| C4a-18 | No domain says who creates items or assets, or who sets a unit cost, except a PM or CEO at replenishment | OQ4a-01 |
| C4a-19 | No audit type is named for editing an item, a location or an asset, a cost change, or stationing at a site. No event for a transfer | Proposed types, OQ4a-04. A transfer records `StockLevelUpdated` |
| C4a-20 | An adjustment may say 8 units were used, not 10. No source says the level gets 2 back, and Inventory is not listed as hearing of corrections | Left to Phase 5's specification |
| C4a-21 | STOCK: an approval that would take a level below zero raises an alert. No audit or event type is named for it | The low stock alert type, with a reason (§4.4) |

---

## 3. DATA MODEL

### 3.1 Conventions

1. One schema, `inventory`, in `server/modules/inventory/`. Phase 3 §3.1 items 2 to 6 apply: `company_id` on every table, composite keys that include it, no id unique on its own, staff referred to by `(company_id, user_id)`, no staff name stored, the Phase 1 text rule, no hard delete.
2. Keys to other schemas (`tenant.companies`, `identity.users`, `operational.sites`, `operational.jobs`) are added by custom SQL. So are the two keys from `review` into this schema (§3.11).
3. Every table has `company_id`; it is not repeated below. `created_at`, `updated_at`, `recorded_at`, `set_at`, `assigned_at` and `started_at` default to `clock_timestamp()`. `seq` is `bigint` identity. **No column default is ever granted for insert.**
4. **Money is only in the four cost tables** (T4a-2, T4a-6, T4a-8, T4a-9). No catalogue, level, movement, asset or usage row holds any.

### 3.2 Stock: T4a-1 `stock_items`, T4a-2 `stock_item_costs`

| `stock_items` column | Type | Null | Rules |
|---|---|---|---|
| `stock_item_id` | `uuid` | no | Made by the caller. PK with `company_id` |
| `name` | `text` | no | 1–200. Not unique (own) |
| `sku` | `text` | yes | 1–64. Not unique |
| `category` | `text` | no | The eight codes of STOCK_DOMAIN |
| `description` | `text` | yes | 1–500. Required when `category = 'other'` |
| `unit` | `text` | no | 1–20. **Immutable**: a change would change what every past quantity means |
| `reorder_threshold` | `integer` | yes | ≥ 1. Null means no low stock alert |
| `status` | `text` | no | `active` \| `discontinued`; default `active`. One way (own) |
| `discontinued_at`, `discontinued_by` | | yes | Together, exactly when `discontinued` |
| `created_by`, `created_at`, `updated_at` | | no | |

`stock_item_costs`, append-only: `cost_id` (PK with `company_id`), `stock_item_id`, `unit_cost numeric(12,4)` ≥ 0, `currency` = `GBP`, `set_by`, `set_at`, `seq`. An item gets its first row in the transaction that creates it. **The cost in force** is the newest row by `set_at`, then `seq`.

### 3.3 T4a-3 `stock_locations`

| Column | Type | Null | Rules |
|---|---|---|---|
| `location_id` | `uuid` | no | Made by the caller. PK with `company_id` |
| `location_type` | `text` | no | `depot` \| `vehicle` \| `site`. Immutable |
| `name` | `text` | no | 1–100 |
| `site_id` | `uuid` | yes | Set exactly for `site`. Immutable |
| `holder_worker_id` | `uuid` | yes | `vehicle` only (own, C4a-06): whose van stock it is |
| `is_default` | `boolean` | no | `depot` and `active` only |
| `status` | `text` | no | `active` \| `inactive`; default `active` |
| `created_by`, `created_at`, `updated_at` | | no | |

Partial unique keys: one active location per site; one active vehicle location per holder; one default per company.

### 3.4 T4a-4 `stock_levels`, T4a-5 `stock_movements`, T4a-6 `stock_movement_costs`

`stock_levels`: `level_id` (default `gen_random_uuid()`), `stock_item_id`, `location_id`, `quantity_available numeric(15,3)` (**may be negative**), `updated_at`. PK `(company_id, stock_item_id, location_id)`. A row appears with the first movement.

`stock_movements`, append-only:

| Column | Type | Null | Rules |
|---|---|---|---|
| `movement_id` | `uuid` | no | PK with `company_id`. Made by the caller; by the server for `usage` and for the two rows of a transfer |
| `kind` | `text` | no | `usage` \| `replenishment` \| `transfer_out` \| `transfer_in` \| `writeoff` |
| `stock_item_id`, `location_id` | `uuid` | no | FKs |
| `quantity` | `numeric(12,3)` | no | Never 0. Negative for `usage`, `transfer_out`, `writeoff`; positive for the others |
| `transfer_id` | `uuid` | yes | Made by the caller; exactly on the two transfer kinds |
| `job_id`, `worker_id`, `submission_id`, `source_mutation_id` | `uuid` | yes | All set exactly for `usage` |
| `note` | `text` | yes | 1–500. **Required** for `writeoff` (the reason); never on `usage` |
| `recorded_by` | `uuid` | yes | The person. Null exactly for `usage` |
| `recorded_at` | `timestamptz` | no | Default |

Unique: `(company_id, source_mutation_id)` where not null; `(company_id, transfer_id, kind)` where not null.

`stock_movement_costs`, append-only: `movement_id` (PK with `company_id`), `unit_cost numeric(12,4)` ≥ 0, `currency`. Written for a replenishment (the batch's cost) and a write-off (the cost in force then; own). Total cost is computed when read.

### 3.5 Assets: T4a-7 `assets`, T4a-8 `asset_rates`, T4a-9 `asset_purchase_costs`

| `assets` column | Type | Null | Rules |
|---|---|---|---|
| `asset_id` | `uuid` | no | Made by the caller. PK with `company_id`. One row is one physical item |
| `name` | `text` | no | 1–200 |
| `asset_type` | `text` | no | The seven codes of ASSET_DOMAIN |
| `description` | `text` | yes | 1–500. Required when `asset_type = 'other'` |
| `serial_number` | `text` | yes | 1–100. Not unique |
| `purchase_date` | `date` | yes | |
| `location_id` | `uuid` | yes | FK to `stock_locations`: where it is kept |
| `status` | `text` | no | `available` \| `assigned` \| `maintenance` \| `retired`; default `available`. **`in_use` is not stored** (§4.9) |
| `retired_at`, `retired_by` | | yes | Together, exactly when `retired` |
| `created_by`, `created_at`, `updated_at` | | no | |

`asset_rates`, append-only: `rate_id`, `asset_id`, `cost_model` (`per_hour` \| `per_use`), `cost_rate numeric(10,2)` ≥ 0, `currency`, `set_by`, `set_at`, `seq`. First row with the asset. **The rate in force** is the newest by `set_at`, then `seq`.

`asset_purchase_costs`, append-only: `purchase_cost_id`, `asset_id`, `purchase_cost numeric(12,2)` ≥ 0, `currency`, `set_by`, `set_at`, `seq`. Optional.

### 3.6 T4a-10 `asset_assignments`

| Column | Type | Null | Rules |
|---|---|---|---|
| `assignment_id` | `uuid` | no | Made by the caller. PK with `company_id` |
| `asset_id` | `uuid` | no | FK |
| `target_type` | `text` | no | `job` \| `worker` \| `site` |
| `job_id`, `worker_id`, `site_id` | `uuid` | yes | Exactly the one that matches `target_type` |
| `assigned_by`, `assigned_at` | | no | |
| `ended_at`, `ended_by`, `end_reason` | | yes | Together, set once. `returned` \| `moved` \| `job_over` \| `maintenance` |

**Partial unique `(company_id, asset_id) WHERE ended_at IS NULL`**: invariant 20, and more (C4a-16).

### 3.7 T4a-11 `asset_maintenance`, T4a-12 `asset_usage`

`asset_maintenance`: `maintenance_id` (made by the caller), `asset_id`, `started_at`, `started_by`, `notes` (≤ 1000), `completed_at`, `completed_by`, `completion_notes` (≤ 1000). At most one open row per asset.

`asset_usage`, append-only (the history EVENT_ARCHITECTURE asks for; no money): `equipment_record_id` (PK with `company_id`; Phase 5's id), `asset_id`, `job_id`, `worker_id`, `submission_id`, `duration_minutes` (> 0), `recorded_at`.

### 3.8 What a level is, and why it is right

`stock_levels` is a running total of `stock_movements`, kept by one trigger.

1. `stock_movements_apply`, **`AFTER INSERT`** on `stock_movements`: `INSERT INTO stock_levels … ON CONFLICT (company_id, stock_item_id, location_id) DO UPDATE SET quantity_available = stock_levels.quantity_available + EXCLUDED.quantity_available, updated_at = clock_timestamp()`. It must be `AFTER`: a `BEFORE` trigger also fires for a row that `ON CONFLICT DO NOTHING` then skips, and a redelivered event would count twice.
2. `stock_levels_from_movements_only`, `BEFORE INSERT OR UPDATE` on `stock_levels`: refuses (`42501`) unless `pg_trigger_depth() > 1`. A runtime role holds the grant the first trigger needs, but cannot use it directly. It cannot create triggers.
3. Movements are never updated or deleted, and levels never deleted.

So for every item and location, `quantity_available = sum(quantity)`. The gate proves it with that query after every stock test, races included. The same query is the operator's check.

### 3.9 Grants

`ledger_runtime` gets nothing in `inventory`. `ledger_app` has `SELECT` on every table. Inserts name exactly the granted columns (Phase 3 §3.10); every list below includes `company_id`.

| Table | `ledger_app` `INSERT` | `ledger_app` `UPDATE` | Left to a default |
|---|---|---|---|
| `stock_items` | `stock_item_id, name, sku, category, description, unit, reorder_threshold, created_by` | `name, sku, category, description, reorder_threshold, status, discontinued_at, discontinued_by, updated_at` | `status`, times |
| `stock_item_costs` | `cost_id, stock_item_id, unit_cost, currency, set_by` | none | `set_at, seq` |
| `stock_locations` | `location_id, location_type, name, site_id, holder_worker_id, is_default, created_by` | `name, holder_worker_id, is_default, status, updated_at` | `status`, times |
| `stock_levels` | `stock_item_id, location_id, quantity_available, updated_at` (through the trigger only) | `quantity_available, updated_at` (same) | `level_id` |
| `stock_movements` | `movement_id, kind, stock_item_id, location_id, quantity, transfer_id, note, recorded_by` | none | `recorded_at` |
| `stock_movement_costs` | `movement_id, unit_cost, currency` | none | — |
| `assets` | `asset_id, name, asset_type, description, serial_number, purchase_date, location_id, created_by` | `name, asset_type, description, serial_number, purchase_date, location_id, status, retired_at, retired_by, updated_at` | `status`, times |
| `asset_rates` | `rate_id, asset_id, cost_model, cost_rate, currency, set_by` | none | `set_at, seq` |
| `asset_purchase_costs` | `purchase_cost_id, asset_id, purchase_cost, currency, set_by` | none | `set_at, seq` |
| `asset_assignments` | `assignment_id, asset_id, target_type, job_id, worker_id, site_id, assigned_by` | `ended_at, ended_by, end_reason` | `assigned_at` |
| `asset_maintenance` | `maintenance_id, asset_id, started_by, notes` | `completed_at, completed_by, completion_notes` | `started_at` |
| `asset_usage` | none | none | — |

**`ledger_worker`** (the usage subscriber, §4.7), and nothing else:

| Table | `SELECT` | `INSERT` | `UPDATE` |
|---|---|---|---|
| `stock_items`, `stock_locations` | yes | none | none |
| `stock_levels` | yes | as above, through the trigger | as above |
| `stock_movements` | yes | `movement_id, kind, stock_item_id, location_id, quantity, job_id, worker_id, submission_id, source_mutation_id` | none |
| `asset_usage` | yes | `equipment_record_id, asset_id, job_id, worker_id, submission_id, duration_minutes` | none |

The two insert lists for movements make the kinds separate by grant and check together: `ledger_app` cannot write the four usage columns, so it cannot make a `usage` row; `ledger_worker` cannot write `recorded_by` or `note`, so it can make nothing else. `ledger_worker` has no grant on any cost table.

### 3.10 Constraint names and triggers

Every table has `<table>_pkey`, `<table>_company_id_fkey`, and `<table>_<column>_fkey` for each reference. A check breaks with `23514`, a unique key with `23505`, a foreign key with `23503`.

| Table | Unique keys | Checks |
|---|---|---|
| `stock_items` | — | `_name_check`, `_sku_check`, `_category_check`, `_description_check`, `_unit_check`, `_threshold_check`, `_status_check`, `_discontinued_check` |
| `stock_item_costs` | — | `_cost_check`, `_currency_check` |
| `stock_locations` | `stock_locations_site_key`, `stock_locations_holder_key`, `stock_locations_default_key` (all partial) | `_type_check`, `_name_check`, `_site_check`, `_holder_check`, `_default_check`, `_status_check` |
| `stock_movements` | `stock_movements_source_key`, `stock_movements_transfer_key` (partial) | `_kind_check`, `_sign_check`, `_transfer_check`, `_usage_check` (the four usage columns and a null `recorded_by` exactly for `usage`), `_note_check` |
| `stock_movement_costs` | — | `_cost_check`, `_currency_check` |
| `assets` | — | `_name_check`, `_type_check`, `_description_check`, `_serial_check`, `_status_check`, `_retired_check` |
| `asset_rates`, `asset_purchase_costs` | — | `_model_check` (rates), `_rate_check` or `_cost_check`, `_currency_check` |
| `asset_assignments` | `asset_assignments_open_key` (partial) | `_target_check`, `_ended_check`, `_reason_check` |
| `asset_maintenance` | `asset_maintenance_open_key` (partial) | `_notes_check`, `_completed_check` |
| `asset_usage` | — | `_duration_check` |

`stock_levels` has no further check: a level may be any sign.

**Triggers.** All refuse with `42501`; functions have a fixed `search_path`, are invoker's, call no `set_config`, and have `EXECUTE` revoked from `PUBLIC`.

| Trigger | Refuses or does |
|---|---|
| `<table>_no_delete`, `<table>_no_truncate` (all) | Every delete and truncate, the owner's included |
| `<table>_no_update` (the four cost tables, `stock_movements`, `asset_usage`) | Every update |
| `stock_movements_apply`, `stock_levels_from_movements_only` | §3.8 |
| `stock_items_enforce_rules` | A change of `unit` or another immutable column; any change of `status` but `active → discontinued` |
| `stock_locations_enforce_rules` | A change of `location_type` or `site_id` |
| `stock_locations_default_kept` (constraint trigger, deferred) | A commit that leaves a company that has a depot without exactly one default |
| `assets_enforce_rules` | **Any update of a `retired` row** (invariant 32) |
| `asset_assignments_insert_rule` | An insert unless the asset is `available` or `assigned` |
| `asset_assignments_enforce_rules`, `asset_maintenance_enforce_rules` | Any change of an ended or completed row, or of an immutable column |
| `assets_status_pairing` (constraint trigger, deferred; on `assets`, assignments and maintenance) | A commit where `assigned` does not match an open assignment, or `maintenance` an open maintenance row |

### 3.11 Keys on the report lines

The 4a.3 migration adds `report_stock_lines (company_id, stock_item_id)` and `report_equipment_lines (company_id, asset_id)` as foreign keys into this schema. No row exists to break them: Phase 4 refuses every line until then. Lines take a `KEY SHARE` lock, which no command here blocks.

### 3.12 Indexes and sort keys

No list sorts by a name. Every sort ends with an id. Discontinued, retired, inactive and ended rows are in their indexes, with a filter.

| List or look-up | Sort | Index |
|---|---|---|
| Items; items by status | `created_at, stock_item_id` | `stock_items (company_id, created_at, stock_item_id)`; `(company_id, status, created_at, stock_item_id)` |
| Locations | `created_at, location_id` | `stock_locations (company_id, created_at, location_id)` |
| Levels of an item | `location_id` | the primary key |
| Levels at a location | `stock_item_id` | `stock_levels (company_id, location_id, stock_item_id)` |
| Negative levels | `location_id, stock_item_id` | `stock_levels (company_id, location_id, stock_item_id) WHERE quantity_available < 0` |
| Movements: all; of an item, a location, a job | `recorded_at, movement_id`, newest first | `stock_movements (company_id, recorded_at, movement_id)` and the same with `stock_item_id`, `location_id` or `job_id` after `company_id` |
| Cost or rate in force; history | `set_at, seq` | `(company_id, <item or asset id>, set_at, seq)` on each of the three history tables |
| Assets; assets by status | `created_at, asset_id` | `assets (company_id, created_at, asset_id)`; `(company_id, status, created_at, asset_id)` |
| Open assignments of a job, worker, site | `asset_id` | `asset_assignments (company_id, job_id, asset_id) WHERE ended_at IS NULL`, and the same for `worker_id` and `site_id` |
| Assignment history of an asset | `assigned_at, assignment_id` | `(company_id, asset_id, assigned_at, assignment_id)` |
| Maintenance and usage of an asset | `started_at, maintenance_id`; `recorded_at, equipment_record_id` | the same columns after `company_id, asset_id` |

`recorded_at` is the time a movement was written, not the order two concurrent movements reached one level. No running balance is shown.

### 3.13 Personal data and erasure

| Columns | Note |
|---|---|
| `stock_movements.note`, `asset_maintenance.notes`, `completion_notes` | Free text; can name a person or a supplier's contact |
| `stock_locations.name`, `holder_worker_id` | A van may be named after its driver |
| `description` on items and assets | Free text |
| Write-off reason | Also copied to the permanent audit log (as Phase 4 C4-13) |

The later erasure command `[OQ2-27]` needs one narrow exception to `stock_movements_no_update` and the maintenance trigger, for those text columns only, in its own migration. Ids, quantities, money and dates are never erased.

---
