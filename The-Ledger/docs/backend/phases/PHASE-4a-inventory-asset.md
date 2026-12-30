# PHASE 4a — INVENTORY & ASSET MODULE

Version: 1.0.3
Status: **APPROVED** by the owner, December 30, 2026 (D-43 to D-46). Reviews of the amendments complete; 1.0.3 holds the points of the closing review of the built phase.
Author: `backend-architect`
Branch: merged into `backend`

| Version | What changed |
|---|---|
| 0.1 – 0.6.2 | Drafted, reviewed in three rounds, and stock corrections added (§4.16) |
| 0.7 | D-19: the `identity.archivedEquipment` port (F4a-6), the list of vans whose holder is not a live worker, gate rows G4a-79 to 81 |
| 0.7.1 | Phase 2 v0.7.2 confirms the port's entry shape; G4a-79 and 80 send the CEO's password and code |
| 0.7.2 | D-23: archiving only stops the person signing in (§4.10); what a PM may take back; gate rows G4a-82 and 83 |
| 0.7.3 | Citations of the other phases brought up to date |
| 0.7.4 | Workers' two-step sign-in in the citations and seams; `PersonRef.archived`; gate row G4a-84 |
| 0.7.5 | The assignment view names a worker holder (`worker`) |
| 0.8 | D-25: a PM sees every job and worker and changes only their own, refused `403`; D-26 and D-27 noted; OQ3-01 answered |
| 0.9 | Another PM's job use is hidden again; repeats before the change right; OQ4a-25 and 26 to the owner |
| 0.10 | D-39: equipment still on a job is confirmed at closing (§4.6, F4a-7); D-36: usage of a re-entered report is the author's; gate rows G4a-85 to 87 |
| 0.10.1 | `requireUnfinishedAssets`: a missing provider stops start-up |
| 0.10.2 | `409 UNFINISHED_ITEMS` lists everything unfinished at that moment (G4a-85) |
| 0.10.3 | An assignment racing a closing is only refused (§4.13, G4a-33) |
| 0.11 | Phase 4 is built; this text was compared with it (December 29, 2026). Tests to change first, Phase 3's included (§11.2), a new job T0b; the catalogue port spelled out (§4.6); goods written off while a report waits (§4.4); stock at a closed place listed (§4.10); the owner's questions 1, 2, 3 and 6 completed |
| 1.0 | The owner's answers (D-43 to D-46): a manager's requests for equipment, its cost and a write-off (§3.14, §4.17); a manager's stores, with `judgeNamedLocations` at approval (§4.3, §4.6); gate rows G4a-88 to 97 |
| 1.0.1 | Review round 1: other waiting requests and later write-offs shown with a write-off request; a purchase-cost request is checked against the row it was asked on; request ids company-wide; smaller corrections |
| 1.0.2 | Review round 2: recent write-offs shown with a write-off request; `asset_request_paired`; the lock against a change of site manager (G4a-98); who may see and replay a request; `requestedBy` in the audit |
| 1.0.3 | Closing review of the phase: an item answers its total stock; movements, assets and their requests name the item and the place; histories newest first; a direct write-off asks the store rule too; both rows of a transfer go in `out` first (§3.12, §4.3, §4.13, §6.3, §6.5) |

Choices the sources did not settle are numbered `OQ4a-nn` and are all decided (§12). Where sources disagree, or this document departs from one, §2.3 says so (`C4a-nn`). A rule marked **own** is this specification's, not a frozen domain's.

**Depends on other specifications.** The owner approved Phase 2 on December 26, 2026 (v0.7.3); its current text is v0.8.9, with the e-mailed codes for workers (D-22), and its code is in `backend`. The owner approved Phase 3 on December 27, 2026, and the Phase 4 plan on December 28, 2026; both are built as of D-42, and later decisions amend their texts. The owner approved the Phase 5 plan with D-47 to D-51 on December 30, 2026.

---

## 1. SCOPE

### 1.1 Included (roadmap, Phase 4a)

| ID | Item |
|---|---|
| S4a-01 | `inventory` schema: stock items, locations, levels, movements, assets, assignments, maintenance, usage history |
| S4a-02 | Stock catalogue: items, units, unit cost and its history |
| S4a-03 | Locations: depot, vehicle, site |
| S4a-04 | Replenishment, transfer and write-off (CEO), each audited; a manager moves stock only at stores open to them (D-45) |
| S4a-05 | One asset register for the prototype's "equipment" and "assets"; lifecycle; retirement terminal and CEO only |
| S4a-06 | Assignment to a job, worker or site; one open assignment per asset |
| S4a-07 | Cost model per hour or per use, with its history |
| S4a-08 | Low stock alert (a record and an event; it only notifies) |
| S4a-09 | Stock levels and asset history from approved usage (built here, switched on by Phase 5) |
| S4a-10 | The `review_centre.usageCatalogue` port and the foreign keys on the report lines |
| S4a-11 | Stock and Asset audit types and events |
| S4a-12 | What an archived person still holds, shown to the CEO before reactivation (D-19; §4.6) |
| S4a-13 | The equipment still on a job, shown to the CEO when closing it (D-39; §4.6) |
| S4a-14 | A manager's request for a new asset, another rate or another purchase cost, decided by the CEO (D-43) |
| S4a-15 | A manager's request for a write-off, decided by the CEO (D-44) |

### 1.2 Excluded

| Not in Phase 4a | Where |
|---|---|
| `InventoryMutation`, `EquipmentUsageRecord`, any cost on a job, any invoice line | Phase 5 |
| Voids and adjustments. Their stock effect is specified here (§4.16) and built in Phase 5 part 5.4 | Phase 5 |
| Sending a notification | Phase 7 |
| Purchase orders, suppliers, reservation, batch costing, barcodes, stock budgets | Not in v1 (STOCK_DOMAIN) |
| Vehicle fleet records, depreciation, maintenance scheduling, client-owned or hired equipment | Not in v1 (ASSET_DOMAIN) |
| A stock-count correction movement or screen | Not built (D-44) |
| Any frontend change | Track F (D-13) |

### 1.3 Roadmap gate (proven in §9)

1. Invariant 20 (an asset is on one active job at a time) and invariant 32 (retirement is terminal).
2. A stock level changes only through an approved report's mutation, or an audited replenishment, transfer or write-off (a CEO's own, or a manager's request the CEO approved). From Phase 5 part 5.4 also through an approved correction (§4.16); 4a's gate does not cover it.

Doctrines to verify: Approval, Audit, Job Attribution, automation never approves, worker financial invisibility, demo and company isolation.

### 1.4 Build order and what is usable when

| Part | Holds | Needs the code of |
|---|---|---|
| 4a.1 | Catalogue, locations, levels, movements by people, alerts, write-off requests | Phases 1 to 3 |
| 4a.2 | Assets, assignments, maintenance, retirement, asset requests; what closing a job shows | Phases 1 to 4 |
| 4a.3 | The `usageCatalogue` port and the two foreign keys | Phase 4 |
| 4a.4 | The usage subscriber, **off** in the real registry | Phase 4 |

The roadmap says 4a depends on Phase 3 only. The closing list of 4a.2 (job M2c), and parts 4a.3 and 4a.4, also need Phase 4.

**Who changes a stock level, and when**

| Stage | Levels change by | Report lines |
|---|---|---|
| 4a.1 | Replenishment, transfer, write-off (direct or by approved request) | Refused (`USAGE_NOT_AVAILABLE`, Phase 4 §4.6) |
| 4a.3, before Phase 5 | The same | Accepted and held. **No report can be approved** (Phase 4 §4.7), so no usage is lost |
| With Phase 5 | The same, and every approved stock line, a few seconds after its approval | Accepted |

So until Phase 5 the levels leave out all usage reported so far; the opening count is made as §12 says.

### 1.5 Inputs and obligations

**Phase 0 (platform).** Unit of Work and `adopt`; audit and outbox writers; type catalogues; `tenantScope`, `tenantWhere`, `tenantValues`; ports; subscribers; pagination. From §4.10 of that specification:

| Obligation | Where here |
|---|---|
| Narrowest grants; `ledger_worker` gets nothing in `financial` | §3.9, §4.7 |
| `*_by` only from `ctx.actor` of a user context | §4.3 |
| Every type listed with its `jobRequired` flag, owned by one module | §4.12 |
| Event payloads carry identifiers, never amounts | §4.7, §4.12 |
| Path parameters are UUIDs | §6 |
| Functions: `REVOKE EXECUTE … FROM PUBLIC`; no `set_config`; no `SECURITY DEFINER` | §3.10 |
| **Name a detection path for a dead-lettered event whose subscribers have effects** | §4.7 |

**Phase 2 (identity), v0.8.9, built** (approved by the owner on December 26, 2026 at v0.7.3; D-22 adds the worker's e-mailed code, so every role signs in in two steps, §4.15): `platform.userAuthority.lockAndConfirm`, `getUserContext`, `getDisplayNames`, `identity.users` with `UNIQUE (company_id, user_id)`, and `getUserContexts(uow, userIds)` → role and status of each known id, at most 200 (Phase 2 §4.10). Phase 2 §4.14 also **defines** `identity.archivedEquipment`, which this phase provides (§4.6).

**Phase 3 (operational), built.** Used as written: `getJobContext`, `getJobContexts`, `isJobManager`, `listManagedJobIds`, `lockJobForSubmission` (taken here as the public job `S` lock, whatever its name), and `getLimitLiftedAt` for the limits of §4.17 (D-41). Phase 3 §4.13 is the model for requests.

**Given by Phase 3** (§4.9; this job does not edit it). None takes more than 200 ids.

| Function | Answer | Why |
|---|---|---|
| `lockSiteForUse(uow, siteId)` | Takes the site `S`; `{ siteId, status, assignedPmId }`, or `null` | A site location or a site assignment; the race with archiving; the PM's scope |
| `getSiteContexts(uow, siteIds)` | The same fields for one page, no lock | Flags and scope on lists |
| `listOpenShifts(uow, { jobIds, workerIds })` | `{ shiftId, jobId, workerId }[]` for shifts in progress on any of those jobs or by any of those workers; at most 200 ids each | `in_use` (§4.9), for a page in one query |

**Given by Phase 4** (built) (§4.6, §4.7): intake refuses only an unknown id (C4-30); the five usage flags, in the review token; `describeUsage` and `suggestStockLocations`; `stockLocations` on a report approval; `ApprovalRefused`; and `reportApproved` returning `{ records, applied }`, shown in the approval's answer. For D-39, the closing screen and `UnfinishedItem = { kind, id }`; this phase adds, to Operational's exported list of kinds, the kind `asset_assignment` and the port `review_centre.unfinishedAssets` (§4.6). For D-45 it adds one method to the catalogue port, `judgeNamedLocations`, and its call at approval (§4.6).

**Obligations this specification puts on Phase 5:**

| Obligation | Where |
|---|---|
| Call `priceUsage` for each line, never reading `inventory` tables; return `{ records, applied }` from the values it froze (Phase 4 §4.7) | §4.6 |
| Record `InventoryMutationCreated` and `EquipmentUsageRecorded` with the payloads of §4.7, one per record, in the approval's unit; write `inventory_mutation_created` and `equipment_usage_recorded` | §4.7 |
| Switch the subscriber on and prove it in the Phase 5 gate | §4.7 |
| Add foreign keys from `stock_movements.source_mutation_id` and `asset_usage.equipment_record_id` to its records, in its migration; tie each record to its approval, for a key proves only that a record exists, and an API that can also insert records is not stopped by it; prove `ledger_worker` needs no grant in `financial` for them; seed records in this phase's usage tests | §3.10 |
| Provide the check that finds usage never applied, or differing from its record, with `findUnappliedUsage` | §4.7 |
| Say what a void or an adjustment does to stock (C4a-20) | §12 |
| **Inside the effects port, turn `priceUsage`'s `LOCATION_NOT_AVAILABLE` into Phase 4's `ApprovalRefused`, keeping every `lineNos`** | §4.6 |
| Hold `total_cost` wide enough for the largest quantity times the largest unit cost (`999,999,999.999 × 99,999,999.9999`), or an approval fails | §4.4 |


### 1.6 Answers of earlier phases that this document rests on

| Question | Assumed | If answered otherwise |
|---|---|---|
| D-19 (answers OQ2-02) | A deactivated person is archived. A CEO may reactivate them on the same user id, perhaps in another role. After the archive ends, a returner is a new account | — |
| D-25 (answers OQ3-01) | A PM sees all of the company's sites, jobs and workers, and changes only their own | — |
| D-31 (answers OQ3-02) | Phase 3's history entries are approved. This phase's own are approved by D-46 | — |
| OQ3-27 (stands with Phase 3's approval) | Money is GBP | — |
| OQ4-13 | Lines are refused until this phase | — |
| OQ4-23 | A module's folder name may differ from its schema | Not needed here: both are `inventory` |
| D-36 (answers OQ4-33) | A departed worker's rejected report may be entered again by the CEO or the job's manager. The usage is the worker's (§4.6) | — |

---

## 2. SOURCES

### 2.1 Doctrine and decisions

| Source | Used for |
|---|---|
| `CLAUDE.md`; LEDGER_CANONICAL_CONTEXT | No inventory deduction without approval; automation never approves; workers see no money |
| D-02 | Four doctrine roles only |
| D-05 | No hard deletes: discontinue, deactivate, retire, end |
| D-17 | Approval and financial records in one transaction; the mutation events follow asynchronously |
| D-04 | Stock and equipment usage are parts of a report, not submissions |
| D-23 | Archiving only stops the person signing in (§4.10) |
| D-25 | A PM sees everything and changes only their own; pay rates excepted (D-26) |
| D-27 | Late hours accepted by the CEO make a shift on a closed job, and no report or usage |
| D-36 | Re-entry of a leaver's work; corrections on top move no money |
| D-39 | Closing a job confirms everything unfinished, equipment still assigned included |
| D-41 | A limit lift covers this phase's request limits (§4.17) |
| D-43 to D-46 | Requests for equipment, its cost and a write-off; a manager's stores; late usage accepted; history entries; hidden use |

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

### 2.3 Where the sources disagree, and where this plan departs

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
| C4a-09 | STOCK constraint 2 and REPORT constraints 4 and 5: only active items and assets in a report. REPORT and Phase 4: an offline report must survive | **A departure** (D-46): "active only" is what the pickers offer. A line naming a known but inactive one is accepted and flagged |
| C4a-10 | ASSET: `in_use` is "a shift is in progress that has this asset". A shift names no asset. EVENT_ARCHITECTURE does not list Inventory as a consumer of shift events, and Phase 3 §1.5 (v1.0) says the same | `in_use` is worked out when read, not stored (§4.9). No shift event is consumed |
| C4a-11 | ASSET transitions: maintenance and retirement from `available` or `assigned`, never from `in_use`; an assignment ends from `assigned` | **A departure:** `in_use` blocks nothing, because it may be a phone that is offline (§4.9) |
| C4a-12 | ASSET transitions: `assigned → retired`. ASSET retirement and constraint 8: end the assignment first | The stricter text: `409 ASSIGNMENT_OPEN` |
| C4a-13 | `other` items and assets: "description mandatory". Neither field table has a description | A `description` column, required for `other` |
| C4a-14 | ASSET: a site-stationed asset's `current_location` is the site location. A site need not have a stock location | Where an asset is stationed comes from its open assignment; `location_id` is where it is kept otherwise |
| C4a-15 | SITE: stock items "may be assigned to a site". STOCK has no such assignment | It is a stock location of type `site` holding a level |
| C4a-16 | ASSET: an asset may be assigned to a job or a worker, with both fields on one record. Nothing says whether both at once | One open assignment of any kind (own; follows `available → assigned`) |
| C4a-17 | The Canonical Context lists Inventory Usage and Equipment Usage as submission types | As C4-21: they are lines of a report, and pass review with it |
| C4a-18 | No domain said who creates items or assets, or who sets a unit cost, except a PM or CEO at replenishment | D-43 |
| C4a-19 | No audit type was named for editing an item, a location or an asset, a cost change, or stationing at a site. No event for a transfer | The types of §8 (D-46). A transfer records `StockLevelUpdated` |
| C4a-20 | An adjustment may say 8 units were used, not 10. No source says the level gets 2 back, and Inventory is not listed as hearing of corrections | Settled by Phase 5 §4.8: the count follows the recorded quantity (§4.16; D-51) |
| C4a-21 | STOCK: an approval that would take a level below zero raises an alert. No audit or event type is named for it | The low stock alert type, with a reason (§4.4) |
| C4a-22 | Phase 1 §4.6 and §10: a subscriber declares `any` only to act on a lifecycle event or an inactive tenant. Phase 2 §1.5 repeats it | **A departure** by PM ruling: both usage subscribers declare `any` (§4.7). The sentence is to be amended |

---

## 3. DATA MODEL

### 3.1 Conventions

1. One schema, `inventory`, in `server/modules/inventory/`. Phase 3 §3.1 items 2 to 6 apply: `company_id` on every table, composite keys that include it, no id unique on its own, staff referred to by `(company_id, user_id)`, no staff name stored, the Phase 1 text rule, no hard delete.
2. Keys to other schemas (`tenant.companies`, `identity.users`, `operational.sites`, `operational.jobs`) are added by custom SQL. So are the two keys from `review` into this schema (§3.11).
3. Every table has `company_id`; it is not repeated below. `created_at`, `updated_at`, `recorded_at`, `set_at`, `assigned_at`, `started_at` and `requested_at` default to `clock_timestamp()`. A column that §3.9 leaves to a default is not granted. The one time that is granted is `stock_levels.updated_at`, which the trigger of §3.8 names.
4. **Money is only in the four cost tables and `asset_requests`** (T4a-2, T4a-6, T4a-8, T4a-9, T4a-13). No catalogue, level, movement, asset, usage or write-off request row holds any.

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

`stock_item_costs`, append-only: `cost_id` (PK with `company_id`), `stock_item_id`, `unit_cost numeric(12,4)` ≥ 0, `currency` = `GBP`, `set_by`, `set_at`. An item gets its first row in the transaction that creates it. **The cost in force** is the newest row by `set_at`: writes queue on the item lock, and a key forbids a tie.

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

`stock_levels`: `level_id` (default `gen_random_uuid()`), `stock_item_id`, `location_id`, `quantity_available numeric(24,3)` (**may be negative**; width in §4.4), `updated_at`. PK `(company_id, stock_item_id, location_id)`. A row appears with the first movement.

`stock_movements`, append-only:

| Column | Type | Null | Rules |
|---|---|---|---|
| `movement_id` | `uuid` | no | PK with `company_id`. Made by the caller; by the server for `usage`, for the two rows of a transfer and for an approved write-off request |
| `kind` | `text` | no | `usage` \| `replenishment` \| `transfer_out` \| `transfer_in` \| `writeoff` |
| `stock_item_id`, `location_id` | `uuid` | no | FKs |
| `quantity` | `numeric(12,3)` | no | Never 0. Negative for `usage`, `transfer_out`, `writeoff`; positive for the others |
| `transfer_id` | `uuid` | yes | Made by the caller; exactly on the two transfer kinds |
| `job_id`, `worker_id`, `submission_id`, `source_mutation_id` | `uuid` | yes | All set exactly for `usage` |
| `note` | `text` | yes | 1–500. **Required** for `writeoff` (the reason); never on `usage` |
| `recorded_by` | `uuid` | yes | The person. Null exactly for `usage` |
| `write_off_request_id`, `requested_by` | `uuid` | yes | Set together, only on a `writeoff` made by approving a request (§4.17): the request and who asked |
| `recorded_at` | `timestamptz` | no | Default |
| `created_xact` | `xid8` | no | Default `pg_current_xact_id()` |

Unique: `(company_id, source_mutation_id)` where not null; `(company_id, transfer_id, kind)` where not null; `(company_id, write_off_request_id)` where not null.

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

`asset_rates`, append-only: `rate_id`, `asset_id`, `cost_model` (`per_hour` \| `per_use`), `cost_rate numeric(10,2)` ≥ 0, `currency`, `set_by`, `set_at`. First row with the asset. **The rate in force** is the newest by `set_at`, under the asset lock.

`asset_purchase_costs`, append-only: `purchase_cost_id`, `asset_id`, `purchase_cost numeric(12,2)` ≥ 0, `currency`, `set_by`, `set_at`. Optional.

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

`asset_maintenance`: `maintenance_id` (made by the caller), `asset_id`, `started_at`, `started_by`, `ended_assignment_id` (the assignment it ended, or null), `notes` (≤ 1000), `completed_at`, `completed_by`, `completion_notes` (≤ 1000). At most one open row per asset.

`asset_usage`, append-only (the history EVENT_ARCHITECTURE asks for; no money): `equipment_record_id` (PK with `company_id`; Phase 5's id), `asset_id`, `job_id`, `worker_id`, `submission_id`, `duration_minutes bigint` (> 0; no narrower than a report line), `recorded_at`.

### 3.8 What a level is, and why it is right

`stock_levels` is a running total of `stock_movements`, kept by one trigger.

1. `stock_movements_apply`, **`AFTER INSERT`** on `stock_movements`: `INSERT INTO stock_levels … ON CONFLICT (company_id, stock_item_id, location_id) DO UPDATE SET quantity_available = stock_levels.quantity_available + EXCLUDED.quantity_available, updated_at = clock_timestamp()`. It must be `AFTER`: a `BEFORE` trigger also fires for a row that `ON CONFLICT DO NOTHING` then skips, and a redelivered event would count twice.
2. `stock_levels_from_movements_only`, `BEFORE INSERT OR UPDATE` on `stock_levels`: refuses (`42501`) unless `pg_trigger_depth() > 1`. A runtime role holds the grant the first trigger needs, but cannot use it directly. It cannot create triggers.
3. Movements are never updated or deleted, and levels never deleted.

So for every item and location, `quantity_available = sum(quantity)`. The gate proves it with that query after every stock test, races included. The same query is the operator's check.

### 3.9 Grants

`ledger_app` and `ledger_worker` have `USAGE` on schema `inventory`. `ledger_runtime` gets nothing there. `ledger_app` has `SELECT` on every table. Inserts name exactly the granted columns (Phase 3 §3.10); every list below includes `company_id`.

| Table | `ledger_app` `INSERT` | `ledger_app` `UPDATE` | Left to a default |
|---|---|---|---|
| `stock_items` | `stock_item_id, name, sku, category, description, unit, reorder_threshold, created_by` | `name, sku, category, description, reorder_threshold, status, discontinued_at, discontinued_by, updated_at` | `status`, times |
| `stock_item_costs` | `cost_id, stock_item_id, unit_cost, currency, set_by` | none | `set_at` |
| `stock_locations` | `location_id, location_type, name, site_id, holder_worker_id, is_default, created_by` | `name, holder_worker_id, is_default, status, updated_at` | `status`, times |
| `stock_levels` | `stock_item_id, location_id, quantity_available, updated_at` (through the trigger only) | `quantity_available, updated_at` (same) | `level_id` |
| `stock_movements` | `movement_id, kind, stock_item_id, location_id, quantity, transfer_id, note, recorded_by, write_off_request_id, requested_by` | none | `recorded_at, created_xact` |
| `stock_movement_costs` | `movement_id, unit_cost, currency` | none | — |
| `assets` | `asset_id, name, asset_type, description, serial_number, purchase_date, location_id, created_by` | `name, asset_type, description, serial_number, purchase_date, location_id, status, retired_at, retired_by, updated_at` | `status`, times |
| `asset_rates` | `rate_id, asset_id, cost_model, cost_rate, currency, set_by` | none | `set_at` |
| `asset_purchase_costs` | `purchase_cost_id, asset_id, purchase_cost, currency, set_by` | none | `set_at` |
| `asset_assignments` | `assignment_id, asset_id, target_type, job_id, worker_id, site_id, assigned_by` | `ended_at, ended_by, end_reason` | `assigned_at` |
| `asset_maintenance` | `maintenance_id, asset_id, started_by, ended_assignment_id, notes` | `completed_at, completed_by, completion_notes` | `started_at` |
| `asset_usage` | none | none | — |
| `asset_requests` | `request_id, kind, new_asset_id, asset_id, name, asset_type, description, serial_number, purchase_date, location_id, cost_model, cost_rate, purchase_cost, currency, against_rate_id, against_purchase_cost_id, requested_by` | `status, asset_id, rate_id, purchase_cost_id, decided_by, decided_at, decision_note` | `status, requested_at` |
| `write_off_requests` | `request_id, stock_item_id, location_id, quantity, reason, requested_by` | `status, decided_by, decided_at, decision_note` | `status, requested_at` |

**`ledger_worker`** (the usage subscriber, §4.7), and nothing else:

| Table | `SELECT` | `INSERT` | `UPDATE` |
|---|---|---|---|
| `stock_items` | yes | none | none |
| `stock_levels` | yes | as above, through the trigger | as above |
| `stock_movements` | yes | `movement_id, kind, stock_item_id, location_id, quantity, job_id, worker_id, submission_id, source_mutation_id` | none |
| `asset_usage` | yes | `equipment_record_id, asset_id, job_id, worker_id, submission_id, duration_minutes` | none |

The two insert lists for movements make the kinds separate by grant and check together: `ledger_app` cannot write the four usage columns, so it cannot insert a `usage` row **directly**; `ledger_worker` cannot write `recorded_by` or `note`, so it can make nothing else. `ledger_app` can still put a made-up usage event in the outbox, which the worker would apply, until Phase 5's keys (§3.10). `ledger_worker` has no grant on any cost table or request table.

### 3.10 Constraint names and triggers

Every table has `<table>_pkey`, `<table>_company_id_fkey`, and `<table>_<column>_fkey` for each reference. A check breaks with `23514`, a unique key with `23505`, a foreign key with `23503`. References to items, assets, locations, users, sites and jobs are keys, each with `company_id`. `against_rate_id`, `against_purchase_cost_id`, `rate_id` and `purchase_cost_id` of a request are keys that include its `asset_id`, so the row is the same asset's. `submission_id` has none: it is copied from Phase 5's record, and Phase 5's check compares it (§4.6). `source_mutation_id` and `equipment_record_id` have none **yet**: their records are Phase 5's, which adds the keys, so that an event without a record dead-letters (§1.5).

| Table | Unique keys | Checks |
|---|---|---|
| `stock_items` | — | `_name_check`, `_sku_check`, `_category_check`, `_description_check`, `_unit_check`, `_threshold_check`, `_status_check`, `_discontinued_check` |
| `stock_item_costs` | `stock_item_costs_set_at_key` on `(company_id, stock_item_id, set_at)` | `_cost_check`, `_currency_check` |
| `stock_locations` | `stock_locations_site_key`, `stock_locations_holder_key`, `stock_locations_default_key` (all partial) | `_type_check`, `_name_check`, `_site_check`, `_holder_check`, `_default_check`, `_status_check` |
| `stock_movements` | `stock_movements_source_key`, `stock_movements_transfer_key`, `stock_movements_request_key` (partial) | `_kind_check`, `_sign_check`, `_transfer_check`, `_usage_check` (the four usage columns and a null `recorded_by` exactly for `usage`), `_note_check`, `_request_check` (both request columns or neither, and only on a `writeoff`) |
| `stock_movement_costs` | — | `_cost_check`, `_currency_check` |
| `assets` | — | `_name_check`, `_type_check`, `_description_check`, `_serial_check`, `_status_check`, `_retired_check` |
| `asset_rates`, `asset_purchase_costs` | `<table>_set_at_key` on `(company_id, asset_id, set_at)`; `asset_rates_asset_key` on `(company_id, asset_id, rate_id)` and `asset_purchase_costs_asset_key` on `(company_id, asset_id, purchase_cost_id)`, the targets of the request keys, so that a linked row is the same asset's | `_model_check` (rates), `_rate_check` or `_cost_check`, `_currency_check` |
| `asset_assignments` | `asset_assignments_open_key` (partial); `asset_assignments_asset_key` on `(company_id, asset_id, assignment_id)`, the target of `asset_maintenance_ended_assignment_id_fkey`, so that the assignment is the same asset's | `_target_check`, `_ended_check`, `_reason_check` |
| `asset_maintenance` | `asset_maintenance_open_key` (partial) | `_notes_check`, `_completed_check` |
| `asset_usage` | — | `_duration_check` |
| `asset_requests` | `asset_requests_pending_key` on `(company_id, requested_by, asset_id, kind)` `WHERE status = 'pending'` (a waiting new asset has no `asset_id`) | `_kind_check`, `_fields_check` (the columns of §3.14 by kind), `_name_check`, `_type_check`, `_description_check`, `_serial_check`, `_model_check`, `_rate_check`, `_cost_check`, `_currency_check`, `_status_check`, `_decision_check`, `_result_check` |
| `write_off_requests` | `write_off_requests_pending_key` on `(company_id, requested_by, stock_item_id, location_id)` `WHERE status = 'pending'` | `_quantity_check`, `_reason_check`, `_status_check`, `_decision_check` |

`_result_check`: an `approved` request has `asset_id`, a `new_asset`'s equal to `new_asset_id`; `rate_id` is set exactly for an approved `new_asset` or `rate`, `purchase_cost_id` exactly for an approved `purchase_cost` or a `new_asset` that asked one; any other row has neither, and a `new_asset` no `asset_id`.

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
| `stock_movements_transfer_pair` (constraint trigger, deferred; `WHEN transfer_id IS NOT NULL`) | A commit where a transfer is not exactly one `transfer_out` and one `transfer_in`, of one item, at two different locations, with quantities summing to zero |
| `stock_movement_costs_insert_rule` | A cost row unless its movement is a `replenishment` or `writeoff` whose `created_xact` is this transaction |
| `stock_movements_cost_present` (constraint trigger, deferred; `WHEN kind IN ('replenishment','writeoff')`) | A commit of such a movement with no cost row. The `WHEN` matters: `ledger_worker` writes `usage` and cannot read the cost table |
| `stock_items_cost_present`, `assets_rate_present` (constraint triggers, deferred, on insert) | A commit of a new item with no unit cost, or a new asset with no rate: `priceUsage` would fail an approval |
| `asset_assignments_enforce_rules`, `asset_maintenance_enforce_rules` | Any change of an ended or completed row, or of an immutable column (`ended_assignment_id` included) |
| `assets_status_pairing` (constraint trigger, deferred; on `assets`, assignments and maintenance) | A commit where `assigned` does not match an open assignment, or `maintenance` an open maintenance row |
| `asset_requests_enforce_rules`, `write_off_requests_enforce_rules` | Any change of a decided row; a change of any column but `status`, the three decision columns, `rate_id`, `purchase_cost_id` and a new asset's `asset_id` |
| `write_off_movement_paired` (constraint triggers, deferred; `AFTER INSERT OR UPDATE` on `write_off_requests` when `approved`, on `stock_movements` `WHEN write_off_request_id IS NOT NULL`) | A commit where an approved request has no `writeoff` movement of its item, location, quantity and requester with `recorded_by` = `decided_by`, or a movement names a request that is not approved |
| `asset_request_paired` (constraint trigger, deferred; `AFTER INSERT OR UPDATE` on `asset_requests` when `approved`) | A commit where a linked rate or purchase-cost row has not the asked model and amount, is not of the request's asset (`asset_id` = `new_asset_id` for a new one), or has `set_by` other than `decided_by` |

### 3.11 Keys on the report lines

The 4a.3 migration adds `report_stock_lines (company_id, stock_item_id)` and `report_equipment_lines (company_id, asset_id)` as foreign keys into this schema. No row exists to break them: Phase 4 refuses every line until then. Lines take a `KEY SHARE` lock, which no command here blocks.

### 3.12 Indexes and sort keys

No list sorts by a name. Every sort ends with an id, or with a `set_at` that a key makes unique. Discontinued, retired, inactive and ended rows are in their indexes, with a filter.

| List or look-up | Sort | Index |
|---|---|---|
| Items; items by status | `created_at, stock_item_id` | `stock_items (company_id, created_at, stock_item_id)`; `(company_id, status, created_at, stock_item_id)` |
| Locations | `created_at, location_id` | `stock_locations (company_id, created_at, location_id)` |
| Stores of sites | `site_id, location_id` | `stock_locations (company_id, site_id, location_id) WHERE site_id IS NOT NULL` |
| Levels of an item | `location_id` | the primary key |
| Levels at a location | `stock_item_id` | `stock_levels (company_id, location_id, stock_item_id)` |
| Below threshold (levels joined to active items with a threshold and to active locations) | `location_id, stock_item_id` | the levels-at-a-location index and the primary keys |
| Negative levels; levels at inactive locations | `location_id, stock_item_id` | the levels-at-a-location index, filtered (the second joined to `stock_locations` by its primary key) |
| Movements: all; of an item, a location, a job; made by people (`recorded_by` set) | `recorded_at, movement_id`, newest first | `stock_movements (company_id, recorded_at, movement_id)`; the same with `stock_item_id` or `location_id` after `company_id`; with `job_id`, `WHERE job_id IS NOT NULL`; the first `WHERE recorded_by IS NOT NULL` |
| Cost or rate in force; history | `set_at`, newest first | the `_set_at_key` of each of the three history tables |
| Recent unit cost changes; recent rate changes (company) | `set_at`, then `cost_id` or `rate_id`, newest first. `previous` is the next older row **of the same item or asset** | `stock_item_costs (company_id, set_at, cost_id)`; `asset_rates (company_id, set_at, rate_id)` |
| Stores with stock at a site (archived-site list) | `site_id, location_id` | the site-stores index above and `stock_levels (company_id, location_id, stock_item_id)` |
| Active vans with a holder (holder-inactive vans list) | `holder_worker_id, location_id` | `stock_locations_holder_key` |
| Assets; assets by status | `created_at, asset_id` | `assets (company_id, created_at, asset_id)`; `(company_id, status, created_at, asset_id)` |
| Open assignments of a job, worker, site; the asset list filtered by one of them | the target id, then `asset_id` | `asset_assignments (company_id, job_id, asset_id) WHERE ended_at IS NULL`, and the same for `worker_id` and `site_id` |
| Assignment history of an asset | `assigned_at, assignment_id`, newest first | `(company_id, asset_id, assigned_at, assignment_id)` |
| Maintenance and usage of an asset | `started_at, maintenance_id`; `recorded_at, equipment_record_id`; newest first | the same columns after `company_id, asset_id` |
| Requests of either table: all; one requester's (and the count of §4.17); waiting | `requested_at, request_id`: with `status=pending` oldest first, a queue; otherwise newest first | `(company_id, requested_at, request_id)`; `(company_id, requested_by, requested_at, request_id)`; `(company_id, requested_at, request_id) WHERE status = 'pending'` |
| Other waiting write-off requests of an item and place | `requested_at, request_id`, newest first | `write_off_requests (company_id, stock_item_id, location_id, requested_at, request_id) WHERE status = 'pending'` |
| Recent write-offs of an item and place | `recorded_at`, newest first | `stock_movements (company_id, stock_item_id, location_id, recorded_at) WHERE kind = 'writeoff'`, read backwards |

`in_use` is computed (§4.9), so no list filters by it: a filter on `assigned` includes it.

**Filters with no index of their own** (locations `type` and `status`; assets `status` beside a target; requests `status` other than `pending`) are applied while reading the list's index. Movements take one of `itemId`, `locationId`, `jobId` from an index and apply the others, `madeBy` included, the same way: `madeBy=people` with an item or a location walks that item's or location's movements, which is accepted. The asset list takes at most one of `jobId`, `workerId`, `siteId` (more is `400`) and is then ordered by `asset_id`. Its `status` is one of the four stored values.

`recorded_at` is the time a movement was written, not the order two concurrent movements reached one level. No running balance is shown.

### 3.13 Personal data and erasure

| Columns | Note |
|---|---|
| `stock_movements.note`, `asset_maintenance.notes`, `completion_notes` | Free text; can name a person or a supplier's contact |
| `stock_locations.name`, `holder_worker_id` | A van may be named after its driver |
| `description` on items and assets | Free text |
| `name`, `description`, `serial_number` on asset requests; `reason` on write-off requests; `decision_note` on both | Free text |
| Write-off reason; old and new item `name` and `sku`, asset `name` and `serial_number`, the asked ones included | Also copied to the permanent audit log (as Phase 4 C4-13) |

D-19's erase command (Phase 9) needs one narrow exception to `stock_movements_no_update` and the maintenance trigger, for those text columns, `assets_enforce_rules` one for a retired asset's `name`, `description` and `serial_number`, and the two request triggers one for a decided row's text, in its own migration. Ids, quantities, money and dates are never erased.

The end of an archive removes the name and e-mail in Identity only, and ids here then show the anonymous label. A van named after a person keeps that name until it is renamed or erased. Equipment or a van still held does not delay that end (Phase 2 §4.14).

### 3.14 Requests: T4a-13 `asset_requests`, T4a-14 `write_off_requests`

A request is what a manager asks the CEO for (§4.17). It is not the thing asked: no asset, rate, cost or movement exists before approval.

| `asset_requests` column | Type | Null | Rules |
|---|---|---|---|
| `request_id` | `uuid` | no | Made by the caller. PK with `company_id` |
| `kind` | `text` | no | `new_asset` \| `rate` \| `purchase_cost` |
| `new_asset_id` | `uuid` | yes | `new_asset` only: the id the asset will get, made by the server when asked |
| `asset_id` | `uuid` | yes | FK to `assets`. The asset a `rate` or `purchase_cost` request is about; for `new_asset`, null until approved, then `new_asset_id` |
| `name`, `asset_type`, `description`, `serial_number`, `purchase_date`, `location_id` | as `assets` | yes | `new_asset` only, with the rules of §3.5 |
| `cost_model`, `cost_rate` | as `asset_rates` | yes | Set for `new_asset` and `rate` |
| `purchase_cost` | `numeric(12,2)` | yes | ≥ 0. Set for `purchase_cost`; optional for `new_asset` |
| `currency` | `text` | no | `GBP` |
| `against_rate_id` | `uuid` | yes | `rate` only: the rate row in force when asked |
| `against_purchase_cost_id` | `uuid` | yes | `purchase_cost` only: the purchase-cost row in force when asked; null when the asset had none |
| `requested_by`, `requested_at` | | no | |
| `status` | `text` | no | `pending` \| `approved` \| `declined` \| `withdrawn`; default `pending` |
| `decided_by`, `decided_at` | | yes | Set exactly when not `pending` |
| `decision_note` | `text` | yes | 1–1,000. **Required** when `declined`; optional when `approved`; else null |
| `rate_id`, `purchase_cost_id` | `uuid` | yes | The cost rows an approval wrote. Set exactly when `approved` and the request asked that amount |

`write_off_requests`: `request_id` (as above); `stock_item_id`, `location_id` (FKs); `quantity numeric(12,3)` > 0; `reason` (1–500, required: it becomes the movement's note); `requested_by`, `requested_at`, `status`, `decided_by`, `decided_at`, `decision_note` as above. It holds no money and no movement id: the movement names the request (§3.4).

`decided_by` of a `withdrawn` row is `requested_by` (`_decision_check`). No constraint or trigger asks anyone's role, or otherwise who may decide.

---

## 4. DOMAIN MODEL

### 4.1 Aggregates

| Aggregate | Holds | Changed by |
|---|---|---|
| Stock item | Catalogue entry and its cost history | §4.2 |
| Stock location | A depot, a van or a site store | §4.2 |
| Stock level | Per item and location | Only by movements (§3.8) |
| Stock movement | One change of one level; written once | §4.2, §4.7 |
| Asset | One physical item, its rates, assignments and maintenance | §4.8 |
| Asset request, write-off request | What a manager asks the CEO for | §4.17 |

### 4.2 Stock: lifecycles and movements

| Act | Conditions | Audit | Event |
|---|---|---|---|
| Create item, with its unit cost | An active depot exists (`409 NO_DEPOT`, §4.5) | `stock_item_created` | — |
| Edit item; set threshold | Not discontinued | `stock_item_updated` | — |
| Set unit cost | Not discontinued. The cost already in force writes nothing | `stock_item_cost_changed` | — |
| Discontinue (one way, own) | Levels may still hold stock | `stock_item_discontinued` | — |
| Create or edit a location | A site location needs a site that is not archived, and for a PM one they are the assigned PM of. A holder is a live `worker` account (own) | `stock_location_created`, `…_updated` | — |
| Move the default depot (CEO, own) | The new one is an active depot | `stock_location_updated` | — |
| Reactivate a location | The unique keys of §3.3 are free; the site is not archived; a holder is still a live worker (else cleared in the same command) | `stock_location_updated` | — |
| Deactivate a location | Every level is 0 (`409 LOCATION_HOLDS_STOCK`); not the default (`409 DEFAULT_LOCATION`) | `stock_location_updated` | — |
| **Replenish** (CEO, PM) | Any item status; location active and its site not archived (but see *Clearing a negative level*); quantity > 0; unit cost given; a note if the cost is 0 or the level is below 0. With `updateCatalogueCost`, also a cost row, and then the item is `active` | `stock_replenishment_recorded`; with a new cost row also `stock_item_cost_changed` | `StockReplenishmentRecorded`, `StockLevelUpdated` |
| **Transfer** (CEO, PM) | Two different locations; the destination active and its site not archived (but see *Clearing a negative level*); any source and any item status, so stock can be cleared out; quantity ≤ the source level | `stock_transfer_recorded` (one, naming both rows) | `StockLevelUpdated` ×2 |
| **Write off** | CEO only (a PM asks, §4.17); a reason; any item and location status; quantity ≤ the level | `stock_writeoff_approved` | `StockWriteOffApproved`, `StockLevelUpdated` |
| **Usage** | Only the subscriber of §4.7 | none here (Phase 5's `inventory_mutation_created`) | `StockLevelUpdated` |

A PM replenishes and transfers only at stores open to them (§4.3).

**A discontinued item** may still be replenished: STOCK forbids only naming it in a new report, and a mistyped write-off must be undoable.

**Clearing a negative level** (own). A replenishment, or a transfer in, is allowed **whatever the status of the location or the site**, if the level there is below 0 and stays at or below 0 afterwards. At another PM's site store only the CEO or that PM does it (§4.3). Late usage can take a closed store below zero, and this is the way back, so that a van can always be deactivated. The level is read under its lock.

A transfer or write-off of more than the level is `409 INSUFFICIENT_STOCK` (own). These are typed by a person who can first record the missing receipt. An approved usage is never refused (§4.4).

**A wrong count** (D-44). More on the shelf than the system says: a replenishment of the difference. Fewer: a write-off by the CEO, or a PM's request for one, with the reason. A mistyped receipt is undone the same way. There is no other way to change a level.

### 4.3 Who may act, and what needs approval

One domain file, `domain/access-policy.ts`, holds who may do what and what needs whose approval (D-43). Every "Who" column and "(CEO)" mark in this document describes it, and use cases and routes ask it. **No route, repository, trigger or constraint names a role.** Every command needs a live human user with no causation, confirmed by `lockAndConfirm`. Clients have no access.

| Act | CEO | PM | Worker |
|---|---|---|---|
| See the catalogue and register | All | All | Names only (§4.11) |
| See levels, movements, assignments | All | All (D-25; §4.11) | — |
| See unit costs, rates, purchase costs | Yes | Yes (D-43) | — |
| Create, edit, discontinue items; set unit cost | Yes | Yes (D-43) | — |
| Create, edit locations | Yes | Yes (own) | — |
| Replenish, transfer | Yes | At stores open to them (D-45) | — |
| Write off | Yes | Asks only, at stores open to them (D-44) | — |
| Create assets; set rate and purchase cost | Yes | Asks only (D-43) | — |
| Edit assets (name, serial, description, place) | Yes | No | — |
| Decide a request | Yes | No | — |
| See requests | All | Their own | — |
| Withdraw a request | — | Their own | — |
| Assign, end, move | Any | By target, below (D-25) | — (ASSET constraint 9) |
| Maintenance | Yes | Start: any asset (ASSET RBAC). Complete: as below | — |
| Retire | Yes | **No** (ASSET) | — |

**A PM's site stores:** created or changed only for a site whose assigned PM they are (D-25). Depots and vans: any PM. On another PM's store they are refused `403 FORBIDDEN`; an unknown or another company's id is `404`.

**Stores open to a PM for goods** (D-45): every depot and van, and the store of a site whose assigned PM they are. A store of a site with no PM is the CEO's. It is asked of a replenishment, both ends of a transfer, a write-off and a request for one (`403 FORBIDDEN`, clearing a negative level included), and of a location a PM names by hand when approving a report, where the store of the job's own site is open too, whoever manages that site (`422 LOCATION_NOT_ALLOWED`, §4.6). The automatic choice of §4.5 and approved usage never ask it.

**Maintenance ends any assignment** (own, OQ4a-24): broken equipment is taken out of use by whoever learns of it. **If it ended one** (`ended_assignment_id`), only the CEO, or a PM whose scope covers that assignment at completion, completes the maintenance, whoever started it (`403 NOT_YOUR_ASSIGNMENT`). One whose job is over counts as covered, since any PM may replace it. So start, complete and assign cannot take equipment from another PM.

**A PM's assignments:** to a job they manage (`isJobManager`); to any live worker; to a site whose assigned PM they are. They end or move an assignment whose target is in that scope, and every worker assignment is in it, whatever the holder's status or role now. **Only the scope is judged, not whether the target is still open**, so a PM can return a deactivated worker's equipment. An assignment whose job is over may be ended or replaced by any PM (D-45, §4.8). A job or site that is not theirs as a **new** target is `403 FORBIDDEN`. Ending or replacing an assignment outside their scope is `403 NOT_YOUR_ASSIGNMENT`. `404` is only for an unknown or another company's id.

**What a PM may do on another PM's side** (D-45): end or replace an assignment left on a finished job; end any person's assignment; start maintenance, which ends the assignment. Equipment is the company's, and every act carries the PM's name.

**Approval.**

| Change with financial meaning | Whose approval |
|---|---|
| Stock or equipment used on a job | The report's approval (Phase 4). Phase 5 creates the records |
| Write-off | The CEO. A CEO's recording it is the approval (STOCK); a PM's is a request (D-44) |
| New asset, another rate or cost model, another purchase cost | The CEO. A CEO's own command is the approval; a PM's is a request (D-43) |
| Replenishment, transfer | None (STOCK). Audited |
| Unit cost | None. Audited. It prices only what is approved afterwards |

Nothing here creates a cost, a revenue or an invoice line. No automation approves anything: the only automatic acts are applying usage that a person has approved, and recording an alert.

### 4.4 Levels, discrepancies and the low stock alert

A level is the sum of its movements (§3.8). An approved usage always applies, so a level may go below zero. That means the count was wrong, not the report.

**Goods missing because a report still waits.** A count taken while a report waits finds its goods gone. If they are written off and the report is then approved, they are taken off twice, and both movements look right. Nothing here can tell (a stated limit, own); the next stock count puts it right. So whoever writes off, or approves a write-off request, looks at the waiting reports first.

**Widths.** A report line, a person's movement and an asset's duration keep Phase 4's limits: a quantity is `numeric(12,3)`, at most 999,999,999.999, and more is `400`. A level is `numeric(24,3)`: it would take more than 10¹² movements of the largest size to overflow it, so a usage event never dead-letters for size.

After each movement the same unit reads the level, which it now holds locked. `new` is that figure; `old` is `new − quantity`. At most one alert per movement, the first that fits:

| Reason | Rule |
|---|---|
| `negative` | The movement is `usage` and `new < 0`. Every such usage alerts, with or without a threshold |
| `below_threshold` | The item is `active`, has a threshold `T`, `old ≥ T > new`, and the location is active and not an archived site's store |

An alert writes `stock_low_alert_triggered` and `StockLowAlertTriggered` with the reason. It notifies only (Phase 7 chooses who); it orders nothing and makes no submission.

- **How often:** once per crossing. It re-arms by itself when the level is back at or above `T`. Concurrent movements queue on the level, so exactly one sees the crossing.
- Changing a threshold raises nothing. Lists show `belowThreshold` and `negative`, computed when read, so nothing stays hidden. `belowThreshold` is false at an inactive location and an archived site's store: they are closed, not short. A transfer or write-off learns the site's status from its lock. The usage subscriber cannot read sites, so late usage at such a store may alert once, and so may late usage at an inactive location that a correction (§4.16) filled again.
- A location that never held the item has no level and raises nothing.

### 4.5 Which location a line is drawn from

One function, used for the reviewer's suggestion and for pricing. The first that fits:

1. The reviewer's override. It must be an active location of the company whose site, if it has one, is not archived (`422 LOCATION_NOT_AVAILABLE`).
2. The active location of the **job's site**, if that site is not archived and its level of the item is above 0.
3. The active vehicle location **held by the report's worker**, if its level is above 0.
4. **The default depot**, whatever its level.

**A PM's override** is also bound by D-45 (§4.3, `judgeNamedLocations` of §4.6). Steps 2 to 4 never ask it, and whatever they pick is open to a PM, so sending the suggestion back as the override is never refused for it.

There is always a step 4: the first depot becomes the default; no item can be created before a depot exists; the default cannot be deactivated or cleared without naming another. So a wrong count or a missing van never fails an approval.

**The first depot.** The command inserts it as default with `ON CONFLICT DO NOTHING`. Two people doing this at once: the second inserts nothing, reads by its own id (a repeat), and otherwise inserts again as not default. To move the default, clear the old one first and then set the new: the partial unique index is checked at once.

Limits. The levels and the van holder are those at approval, not at the visit. **So the location used, and the unit cost and rate used, may differ from what the reviewer was shown.** Neither is a flag, so the review token does not cover them. The approval's answer shows what was used (`applied`, Phase 4 §4.7), only in the answer to the approval that did the work. A screen that wants the location fixed sends it as the override. Usage approved a moment ago may not be applied yet.

### 4.6 Public surface and ports

`index.ts` exports the module registration and factory, and the functions below. All work in the caller's unit, for its company, by set. None writes.

**`review_centre.usageCatalogue`** (its methods are Phase 4's, provided here). Phase 4 built it as a **factory option with a default that knows nothing**, not as a port. M3 makes the token (`definePort`, no `humanOnly`, for workers, PMs and CEOs send reports), exports it, adds it to `requiresPorts` unless a test passes a fake, removes the default, and binds Inventory's provider. `submit-report.ts` does not change:

| Method | Answer |
|---|---|
| `resolveStock(uow, ids)` | `{ id, unit, active }` for each **known** id, discontinued ones included. An unknown id, or another company's, is absent |
| `resolveAssets(uow, ids)` | `{ id, active }`, the same way; `active` is false for `retired` and `maintenance` |
| `describeUsage(uow, { jobId, workerId, from, to, stockItemIds, assetIds })` | `{ stock: [{ id, name, unit, status }], assets: [{ id, name, status, assignment }] }`, every id asked. `status` is the stored one. `assignment` is `here` (an assignment to this job, this worker or the job's site is open now or overlapped `[from, to]`), else `elsewhere` (open now to another target; one that only overlapped the shift does not count), else `none` |
| `suggestStockLocations(uow, { jobId, workerId, stockItemIds })` | `[{ stockItemId, locationId, name }]`, by §4.5 |
| `judgeNamedLocations(uow, { jobId, actor: { userId, role }, lines: [{ lineNo, locationId }] })` | `null`, or `{ code: 'LOCATION_NOT_ALLOWED', lineNos }` (D-45, below) |

The names and shapes of the first four are Phase 4 §4.6's. No method returns money: intake runs as a worker.

**A location named by hand** (D-45). `judgeNamedLocations` answers every line whose location is a site store the actor may not name: the actor is a PM, the site's assigned PM is not them, and the site is not the job's own (`getJobContext`). The sites are read with `getSiteContexts`, **without a lock**: the job is already locked, and sites come before jobs, so a change of site manager at that instant may be missed. An unknown or another company's id is not listed; `priceUsage` refuses it. For the CEO the answer is `null`. The Review Centre calls it in approval step 7 (Phase 4 §4.7) whenever `stockLocations` is sent, after the review token and the line numbers and before any write, and refuses with that code, `422`, `details.lineNos`. It holds no copy of the rule, and Phase 5 adds nothing.

An unknown id is refused (`422 USAGE_NOT_AVAILABLE`); with no hard delete that is a fault in the client. Anything known is accepted and flagged as Phase 4 §4.5 says: ASSET does not make assignment a condition of use.

**Whose use it is.** In `describeUsage`, `suggestStockLocations` and `priceUsage`, and in the usage events, `workerId` is the person whose work the report is: `coalesce(work_of, submitter_id)` (Phase 4). For a report entered again for a departed worker (D-36), the flags compare with that worker's assignments, open or overlapping the shift, and the suggested van is theirs. The manager who sent it counts for nothing here (own). The resolve methods run as the sender and judge the company only. A correction on top never changes a line's item or asset, so it needs no resolve call. A correction on top (D-36) changes no level and no usage.

**`review_centre.unfinishedAssets`** (the token is the Review Centre's, built here; provided here; D-39). `humanOnly`, roles `['ceo']`:

| Method | Answer |
|---|---|
| `listForJob(uow, jobId)` | `{ kind: 'asset_assignment', id }` for every **open** assignment whose target is that job, `id` being the `assignmentId`, ordered by `asset_id`. An unknown job, or another company's: `[]` |

- Only job assignments count (own). Equipment a worker holds, or stationed at the site, is not assigned to the job.
- One statement, on the open-job index of §3.12. It writes nothing and locks nothing: the caller holds the job lock, which assigning to the job takes too.
- The Review Centre finds the port in `optionalPorts`. Its factory takes `requireUnfinishedAssets`, off in Phase 4; M2c switches it on in `server/modules/registry.ts`, as `requireArchivedEquipment` is: a missing provider then stops start-up. The screen names each item from `GET /assets?jobId=` (§6.2), whose rows carry the `assignmentId`.
- **Confirming returns nothing.** After closing, the assignment stays open and is listed `job_over`, until the CEO or any PM returns it (D-45) or the next assignment ends it (ASSET: assigned until returned). Cancelling asks for no such confirmation (D-30).

**`identity.archivedEquipment`** (defined by Identity, Phase 2 §4.14; provided here). `describe(uow, userId)` answers, with no money:

| List | Holds | Entry |
|---|---|---|
| `assetAssignments` | Open worker assignments of that user, by `asset_id` | `assignmentId, assetId, name` |
| `vans` | The active vehicle location they hold: at most one (§3.3) | `locationId, name` |

Phase 2 §4.14 has the same entry fields, and one `truncated` flag for each list.

**`priceUsage(uow, { jobId, workerId, stock, assets })`**, for Phase 5 only. Stock lines give `lineNo`, `stockItemId` and any override; asset lines `lineNo`, `assetId`. It returns for each stock line `lineNo`, `locationId`, `locationName`, `unit`, **`unitCost`** and `currency`; for each asset line `lineNo`, **`costModel`, `costRate`** and `currency`. Phase 5 builds Phase 4's `applied` from these. The sites of the locations are read with one `getSiteContexts` call. It answers for any status of item and asset. All overrides are checked, by set, before any is refused: a bad one throws `422 LOCATION_NOT_AVAILABLE` with **`details.lineNos` naming every refused line**, so the reviewer can correct them in one go. Phase 5 translates it (§1.5). It is the only business refusal `priceUsage` makes. **It takes no actor and never asks D-45**: that is `judgeNamedLocations`, a call of its own, made only by the approval and only on the reviewer's own `stockLocations`. So a call with locations already stored, as Phase 5's repeat makes, is never refused for who may name them. It throws unless the context is a live CEO or PM with no causation. A boundary test lets only `financial_normalization` import it.

**Which cost prices a line:** the one in force **when the report is approved** (STOCK and ASSET), not at the visit. A report approved weeks late takes the newer price. Phase 5 freezes it on its record; history here is never rewritten.

**`findUnappliedUsage(uow, { mutations, equipmentRecords })`**: each entry has the payload of §4.7. Returns the ids with no movement or usage row, or one that differs. A row with no record cannot exist once Phase 5's keys do.

### 4.7 Approved usage arrives

Two subscribers, `inventory.applyStockUsage` and `inventory.applyAssetUsage`. They run as `ledger_worker`, cannot read `financial`, and so need everything in the event:

| Event (owned by Financial Normalization) | Payload this specification requires |
|---|---|
| `InventoryMutationCreated` | `mutationId, jobId, workerId, submissionId, stockItemId, locationId, quantity` (positive, a decimal string) |
| `EquipmentUsageRecorded` | `equipmentRecordId, jobId, workerId, submissionId, assetId, durationMinutes` |

The schema is strict: `quantity` above 0, at most 3 decimals and within `numeric(12,3)`; `durationMinutes` a whole number above 0; no unknown field, so no cost.

1. Insert the movement (`source_mutation_id = mutationId`, quantity negated) or the usage row, `ON CONFLICT DO NOTHING`.
2. Nothing inserted: read the row by that id. The same content: done. Different content: throw, so the event dead-letters and is seen.
3. Inserted: the trigger has moved the level. Record `StockLevelUpdated`, and any alert.

So a redelivered event changes a level once, and order does not matter. **The handler refuses nothing for a business reason:** a discontinued item, an inactive location, a closed job and a negative level all apply.

**Both subscribers declare `tenantStatusPolicy: 'any'`.** They finish work that a person approved while the company was active, and nothing else redelivers it: under `active_only`, usage approved just before a suspension would be marked delivered and lost. This departs from Phase 1 (C4a-22).

**Off until Phase 5.** Start-up refuses a subscription to an event type that no module registers. So `createInventoryModule` takes `consumeUsage`, false in the real registry. Tests set it, with a test-owned module that registers the two types and records such events. Phase 5 sets it, and its gate proves one approval moves one level once. No event is missed: none exists before Phase 5.

**A dead letter** leaves a level too high. The worker logs `ERROR` (Phase 0). That alone is not enough, so Phase 5, which owns the records, provides a check: records older than 15 minutes that `findUnappliedUsage` returns as not applied, or applied differently. There is no requeue tool until Phase 9. Until then nobody patches the level by hand, or a later requeue would count twice.

### 4.8 Assets: lifecycle and assignment

Stored: `available`, `assigned`, `maintenance`, `retired`. Every change of stored status also writes `asset_status_changed`.

| Change | Who | Conditions and effect | Audit | Event |
|---|---|---|---|---|
| `→ available` | CEO (a PM asks, §4.17) | With its rate | `asset_created` | `AssetCreated` |
| Edit; set rate or purchase cost | CEO (a PM asks for a cost) | Not retired | `asset_updated`, `asset_cost_changed` | — |
| `available → assigned` | CEO, PM | Target open (below) | `asset_assigned_to_job`, `…_to_worker`, `…_to_site` | `AssetAssigned` |
| Move (`assigned → assigned`) | CEO, PM | Names the assignment it replaces; ends it (`moved`) and makes the new one in one unit | ended, then assigned | both |
| `assigned → available` | CEO, PM | `returned` | `asset_assignment_ended` | `AssetAssignmentEnded` |
| `available`/`assigned → maintenance` | CEO, PM | Any open assignment ends (`maintenance`), because completion leads to `available` (own) | `asset_maintenance_started` | `AssetMaintenanceStarted` |
| `maintenance → available` | CEO, PM | Completion notes optional; who may: §4.3 | `asset_maintenance_completed` | `AssetMaintenanceCompleted` |
| `available`/`maintenance → retired` | CEO | An open assignment: `409 ASSIGNMENT_OPEN`. An open maintenance row is completed with it. **Terminal** | `asset_retired` | `AssetRetired` |

**Target open:** a job in `draft`, `scheduled` or `active`; a live worker; a site that is not archived.

**Live worker**, wherever this document says it: an account with role `worker` whose status is not `deactivated`. An `invited` account is one, whether a new starter or a returner (Phase 2 §4.14).

**Exclusivity, under a race.** Lock the target job (`S`), then the asset (`NKU`), then read its open assignment in a new statement:

| Open assignment | Answer |
|---|---|
| None | Insert |
| The same target | Answer with it; write nothing |
| To a job that is `closed` or `cancelled` | End it (`job_over`), then insert. Such a job is not "active" (invariant 20), and both states are final, so no lock on it is needed |
| Any other | `409 ASSET_ALREADY_ASSIGNED`. A move must name it |

The partial unique index is the net. Two requests for one free asset: the second waits for the asset lock and gets the `409`.

An asset held by a worker is available on all that worker's jobs; an asset stationed at a site, to all jobs there. Neither makes a row per job.

### 4.9 `in_use`

`in_use` is what an `assigned` asset is called while, as far as the server knows, someone is working with it. It is computed when read, by one `listOpenShifts` call for the page.

| Open assignment | Shows `in_use` when |
|---|---|
| Job | Any shift on that job is in progress |
| Worker | That worker has a shift in progress, on any job |
| Site | Never. ASSET: site-stationed assets remain `assigned` |

- **Shift events late, twice, out of order or never have no effect:** nothing is stored and no event is consumed (C4a-10).
- A start still on an offline phone: the asset shows `assigned`. An end still on the phone: it shows `in_use` until the end arrives. A completed record sent at once never shows it.
- **`in_use` says that, not where.** No answer about an asset, a list's or a command's, carries a shift. A PM sees jobs and the schedule through Phase 3 (D-25).
- Hours accepted on a closed job (D-27) are a finished shift with no report: they change nothing in this module.
- **`in_use` blocks nothing** (C4a-11): not a return, a move or maintenance. Otherwise a lost phone would lock equipment, and freeing it by closing the shift for the worker would refuse the hours the phone still holds (Phase 3, `SHIFT_ALREADY_ENDED`). The answer to such a command says that a shift is open. Retirement of an assigned asset is refused (`409 ASSIGNMENT_OPEN`) because of the assignment, whether or not it is `in_use`.
- No audit entry records `in_use`: nobody did anything.

### 4.10 When jobs, sites, vans and people change

Nothing here blocks a site, or a job beyond the confirmation at closing (D-39), and nothing is returned or moved automatically: nobody has confirmed where the thing is. A request belongs to no job, so closing never lists one.

| Change | What happens |
|---|---|
| A job is closed or cancelled with assets on it | Closing shows them and the CEO confirms each one (D-39, §4.6). Either way they stay assigned, listed as `job_over`. The CEO or any PM returns them (D-45); the next assignment ends the old one. No subscriber |
| A job changes PM | The new PM holds the assignment's rights |
| A site becomes inactive | Nothing |
| A site is archived | SITE_DOMAIN's condition is about jobs only. Its store takes nothing in; transfer out and write-off work. The store and its stationed assets are listed as `site_archived`. An approval still waiting does not draw on it (§4.5); usage already recorded against it applies |
| A van leaves | Transfer its stock out, record the missing receipt or transfer for any negative level, then deactivate. Assets kept in it keep it as their place; their view shows `locationInactive` |
| A worker changes van | Clear the old holder, set the new. Unapproved reports then draw from the new van unless overridden |
| A worker is archived or changes role | Their equipment and van are listed as `holder_inactive`, each in its own list. Nothing is moved or cleared. Reactivated as a worker, they hold both again; in another role, both stay listed until returned or cleared. The reactivation check shows them (§4.6). Their late reports are still accepted by Phase 4 |
| An item is discontinued, an asset retired | Waiting reports are still approved and priced |
| An asset with a request waiting is retired | The request stays `pending` and cannot be approved (`422 ASSET_RETIRED`): it is declined or withdrawn |
| The place a new-asset request names is deactivated | The same, with `422 LOCATION_NOT_AVAILABLE` |
| A location with a write-off request waiting is deactivated | Allowed. It holds nothing by then, so approval is `409 INSUFFICIENT_STOCK` |
| A requester is archived or changes role, or a site changes PM | Their requests stay, and the CEO decides them (§4.17) |

**Use that never reaches the count.** A report that is rejected, withdrawn or refused, and not sent or entered again (D-36), takes nothing off. Stock is corrected by a stock count: a write-off or a receipt of the difference (§4.4). A late cost on a finished job (D-35) is an expense: it carries no usage.

**Archiving a person only stops them signing in (D-23).**

- Inventory subscribes to no user event. Archiving and reactivating write no row here: assets, assignments, van holders, levels and movements stay as they were.
- Others carry on. The CEO or a PM returns or moves what the person holds (§4.3), and clears or changes a van's holder. Stock is transferred out of the van or into it as for any other. Other people use the job's equipment and stock as before; an asset the archived person holds may still be named on a report (§4.6).
- What is current is read from open rows. An ended assignment stays ended after a reactivation and shows only in history. A cleared or changed holder stays so. What the person still holds is there once: one open assignment to an asset (§3.6), one active van to a holder (§3.3).
- An archived person is refused as the target of a new assignment and as a new holder (`HOLDER_NOT_ALLOWED`). Changing a van's name, or clearing its holder, does not judge the holder it has.

**"Needs attention"** is one screen made of separate lists, each paged on its own:

| List | How it is read | Sort key and cursor |
|---|---|---|
| `negative` | One query, `quantity_available < 0` | `location_id, stock_item_id` |
| `below_threshold` | The site stores' site ids, their status by `getSiteContexts` (200 a call), then one joined query leaving out archived sites' stores | `location_id, stock_item_id` |
| `job_over` | Open job assignments in batches of 200; `getJobContexts`; keep `closed` and `cancelled` | `job_id, asset_id` |
| `holder_inactive`, equipment | Open worker assignments in batches; `getUserContexts`; keep holders who are not live workers | `worker_id, asset_id` |
| `holder_inactive`, vans | Active vehicle locations with a holder, in batches; `getUserContexts`; keep the same | `holder_worker_id, location_id` |
| `site_archived`, equipment | Open site assignments in batches; `getSiteContexts` | `site_id, asset_id` |
| `site_archived`, stores | Site locations with a level that is not 0, in batches; `getSiteContexts` | `site_id, location_id` |
| `location_inactive`, stock | One query: a level that is not 0 at an inactive location of any type. Late usage moves such a level, and from Phase 5's part 5.4 a void can put goods back there (§4.16). An archived site's store that is also inactive is on both lists | `location_id, stock_item_id` |

All but `negative`, `below_threshold` and `location_inactive` depend on another module's status, so one query cannot page them. A page reads batches until it has `limit + 1` **matching** rows or the rows end; the cursor is the last row **returned**. The work is bounded by the open assignments, site stores and held vans. §3.12 has the indexes.

### 4.11 Who sees what; workers see no money

| Actor | Sees |
|---|---|
| CEO | All |
| PM | The whole catalogue, register, levels, costs and assignments (D-25): an assignment shows its job, title, site and holder, whoever's job it is. **Hidden** (D-46): on a movement that names another PM's job (usage, and a correction), or usage history of one, quantity and date show, **not** the job, worker or submission. That is a report's content, and with the unit cost it is money (D-25). Requests: their own only; another's is `404` |
| Worker | Items: id, name, SKU, category, unit; active ones, and by id any one, to correct an old report. Assets: id, name, type, serial number, and whether they hold it; those not in `maintenance` or `retired`, and by id any one, with `active: false` |

A worker sees no level, threshold, location, movement, assignment of others, date of purchase or money.

**A hidden usage still shows its `locationId`**, hence the van's holder or the site. Accepted: a PM sees every store and its level (D-25), which shows the use.

**Pay rates** (D-26) are people's rates. An asset's cost rate is not one: a PM sees it and asks for another (D-43).

**A price changed by the person who then approves** is not refused (D-43). It is visible instead: each management view names who set the price in force, and the CEO has the two change lists (§6).

**By construction:** money is only in the four cost tables and `asset_requests`; one repository reads the cost tables and one the asset requests, and a boundary test names their importers (cost commands, request commands and views, management views, `priceUsage`); worker responses have their own queries, types and strict output schemas; a schema test fails on a new column not listed; `ledger_worker` has no grant on those tables; events carry no amount.

### 4.12 Audit and events

§8 lists the audit types and §7 the events. Both are written in the unit of the change. `inventory_mutation_created` and `equipment_usage_recorded` are Phase 5's. `jobRequired` is true for `asset_assigned_to_job` only, since the rest concern no job, or only sometimes (C4a-03).

Values give previous and new for costs, rates, thresholds, status, quantities and levels, an item's `name` and `sku`, and an asset's `name`, `serial_number` and `purchase_date`. A write-off's reason is a value, asked or approved. A decision's note is not copied: the request keeps it. Other free text, a location's name included (it may be a person's), is named as changed, not copied (OQ3-06 as Phase 3).

### 4.13 Lock order

After every level of Phases 3 and 4 (and Phase 5's records): **10 asset `NKU` → 11 stock item → 12 location → 13 stock level `NKU` → 14 request `NKU`.** Rows of one level are taken in ascending id. A site lock is Phase 3's level 3, so it comes before the job. Never `FOR UPDATE`; never an upgrade.

| Path | Locks after the acting user |
|---|---|
| Move the default depot | every active depot `NKU`, ascending; then the current default is read again |
| Assign or move | for the new target and, with `replaces`, the replaced one: sites `S` ascending, then jobs `S` ascending; then asset `NKU`. A worker target takes no lock. A row's target never changes, so it is read before the locks; that it is still open is checked after the asset lock |
| Start or complete maintenance, retire, asset edit, rate, purchase cost | asset `NKU` |
| Item edit, threshold, cost, discontinue | item `NKU` |
| Create an item or asset | none |
| Create or edit a location; deactivate; reactivate | site `S` if a site store; location `NKU` |
| End an assignment | site `S` or job `S` of its target (read without a lock first), asset `NKU` |
| Replenish, transfer, write off | site `S` for each site store, ascending; item `S`, **or `NKU` from the start for a transfer and for a replenishment with `updateCatalogueCost`**; locations `S`; then the level or both levels `NKU`, to check quantity and status rules. A transfer inserts its `out` row first, whatever the ids, so that two with one `transferId` meet at one key and the second is `409 ID_IN_USE` (the item lock orders its levels already) |
| Usage subscriber | only the level row, through the trigger |
| Ask for a new asset | none |
| Ask for a rate or purchase cost | asset `S` |
| Ask for a write-off | site `S` for a site store; item `S`; location `S` |
| Approve an asset request | asset `NKU` (a rate or purchase cost), then the request `NKU`. Kind and asset are read without a lock first |
| Approve a write-off request | as a write off, then the request `NKU`. Item and location are read without a lock first |
| Decline or withdraw a request | the request `NKU` |
| `priceUsage`, `usageCatalogue`, `unfinishedAssets`, `archivedEquipment` | none of their own |

| Pair | Outcome |
|---|---|
| Two transfers of one item, any directions | Item `NKU`: the second sees the first and may be `409` |
| Two write-offs of one level | Level lock: the second sees the first |
| Deactivate a location / a transfer into it | Location lock: one is refused |
| Deactivate / usage arriving | Not locked against. The level of an inactive location may move; it is listed |
| Discontinue / replenish | Item lock |
| Two cost changes, or a cost change and a replenishment that updates the cost | Item `NKU`: the second sees the first |
| Write off / usage | Level row: whichever is second applies to the new figure; usage may take it below zero |
| Assign / retire or maintenance | Asset lock |
| Assign / close or cancel the job | Job lock. Against closing the assignment is refused (`JOB_NOT_OPEN`): a job closes only from `pending_closure`, which is not a target. Against cancelling it is refused, or the asset is then listed `job_over` |
| Return or maintain / close the job | An item named that has gone is ignored |
| Two decisions of one request | Request lock: the second is a repeat or `409 REQUEST_NOT_PENDING` |
| Approve a rate or purchase-cost request / set that value, or retire | Asset lock: `409 RATE_CHANGED` or `422 ASSET_RETIRED` |
| Approve a write-off request / a write-off, a transfer or usage | Level lock: approval checks the new figure |
| Two asks of one PM for one target | The acting user's row lock; the partial unique index is the net (`409 REQUEST_PENDING`) |
| A movement or write-off request at a site store / change of the site's PM | Site lock: the one that waits sees the new manager |
| Assign / archive the person | Not locked against: an assignment that slips through is listed `holder_inactive` |

**Why a transfer takes the item `NKU`.** A level row that does not yet exist cannot be locked. With `S`, a transfer B→A could hold level B, a replenishment create level A, and a transfer A→B then hold A and wait for B while the first one's insert waits for A. Only a transfer touches two levels of an item in one unit; every other path, a usage event included, touches one, so no other path has this hole. A transfer inserts both rows in one statement, `out` first (the table above).

**Races on a unique key.** A violation aborts the unit, so it is mapped by constraint name: `stock_locations_holder_key` to `409 HOLDER_HAS_VAN`, `stock_locations_site_key` to `409 SITE_HAS_STORE` (UC4a-06, 08). Inserts do not raise it (§4.14).

### 4.14 Repeats

As Phase 3 §4.11: authority, locks, read by id, **then the repeat rule, before the change right**. So a repeat is `200` even if the sender may no longer change the row. Only a new row is checked for its parent (`404`), the right (`403`) and its state. A change to an existing row still checks the right first (Phase 3 §5).

| Command | Recognised by |
|---|---|
| Create item, asset | The caller's id and the same `created_by` |
| Create location | The caller's id, the same `created_by`, and the same `type` and `siteId`, which never change. Other fields are not compared (Phase 3 §4.11) |
| Replenish, write off | `movement_id`; the same `recorded_by`, kind, item, location, quantity, note and unit cost: `200`, nothing written. `updateCatalogueCost` is not stored and not compared, so a repeat never updates the cost |
| Transfer | `transfer_id`, the same way |
| Assign, move; start maintenance | `assignment_id`; `maintenance_id`; the same sender, asset and target, even if since ended |
| Cost, rate, status | The value already in force |
| Ask (either request) | `request_id`, looked up company-wide (another requester's is `409 ID_IN_USE`); the same `requested_by` and the same asked values, `againstRateId` and `againstPurchaseCostId` included: `200` with the row in its present state |
| Approve, decline, withdraw | The row already has that status, decided by the same person: `200`, nothing written, before any other check |

Anything else with a known id is `409 ID_IN_USE`. A doubled click never doubles stock. The repeat is answered before state checks.

**Every insert under a caller's id is `ON CONFLICT DO NOTHING`**, then, if nothing was inserted, a new read and the rule above (Phase 3 §4.11), so two copies sent at once never answer `500`. For a location, a row absent under its id means a partial key was taken. For a site or van store: `409 SITE_HAS_STORE` or `HOLDER_HAS_VAN`. For a first depot it is the default key: the depot is inserted again as not default (§4.5).

### 4.15 Invariants

| Invariant | Enforced by |
|---|---|
| 20 One active job per asset | Partial unique index; asset lock; §4.8 |
| 32 Retirement is terminal | `assets_enforce_rules`; no command leaves `retired` |
| `INV4a-01` A level is the sum of its movements | §3.8 |
| `INV4a-02` A level changes only by a replenishment, transfer, write-off (audited) or approved usage or, from part 5.4, approved correction (against a compromised API, only as far as the Phase 5 keys go) | No grant works without a movement; §3.9's two insert lists; §4.7, §4.16 |
| `INV4a-03` One usage mutation changes a level once | `stock_movements_source_key`, `AFTER INSERT` |
| `INV4a-04` Cost history is only added to | No `UPDATE` grant; trigger |
| `INV4a-05` Workers see no money | §4.11 |
| `INV4a-06` No approved report fails on a count, a location or a status | §4.4, §4.5, §4.6. The refusals are an override naming an unusable location, or one not open to the reviewer, which the reviewer changes |
| `INV4a-07` A request changes nothing until the CEO approves it, and is decided once | Separate tables; request lock; `_enforce_rules`; `_result_check`; `write_off_movement_paired`; `asset_request_paired` |
| `INV4a-08` A PM moves no goods into or out of another PM's site store | `access-policy.ts`, asked in UC4a-10, 11, 27 and `judgeNamedLocations` |

Invariant 24 (demo data stays apart): every row and reference carries `company_id`.

### 4.16 Stock corrections: specified here, built in Phase 5 part 5.4

**Nothing in this section is built or tested by 4a.** 4a's kind check has five kinds and its grants are those of §3.9. Phase 5 §4.8 is the source.

**The count follows the recorded quantity** (D-51). An approved void or adjustment of a material record moves the level by *previous minus corrected*, at the original location, active or not. A change of unit cost moves nothing.

| Added to | Addition |
|---|---|
| `stock_movements` | Kind `correction`: `quantity` not 0, either sign; `job_id`, `worker_id`, `submission_id` set; `recorded_by`, `note`, `source_mutation_id`, `transfer_id`, `write_off_request_id`, `requested_by` null. Column `source_correction_id uuid`, set exactly for `correction`, unique per company, with Phase 5's key to `correction_records` |
| Checks | `_kind_check`, `_sign_check`, `_usage_check` widened; `_note_check` widened to refuse a `note` on a correction, as on usage; new `stock_movements_correction_check` (`source_correction_id` set exactly for `correction`); unique `stock_movements_correction_key` |
| Grants | `ledger_worker` inserts `source_correction_id` too; `ledger_app` does not |

**Subscriber `inventory.applyStockCorrection`**, on `VoidRecordCreated` and `AdjustmentRecordCreated`, under `consumeUsage`, with `tenantStatusPolicy: 'any'`. The payload is strict: `correctionId, recordId, recordType, jobId, workerId, submissionId, stock`, where `workerId` is a uuid, or `null` for a direct cost, which has no worker (D-48); `stock` is `null` or `{ stockItemId, locationId, quantity }`, `quantity` being the **signed change to the count**: not 0, at most 3 decimals, within `numeric(12,3)` either way. A `null` `stock` does nothing, as for every record that is not stock, a direct cost included. A `stock` with a `null` `workerId` does not parse. Otherwise the steps of §4.7, with `source_correction_id = correctionId` and the quantity **as sent**; `movement_id` is made by the server. Same content means item, location, quantity, job, worker and submission. **No business refusal.** Events have no order; a correction applied before its usage gives the same sum.

**Alerts** follow §4.4, with `correction` counted as `usage` is: `negative` when a correction takes goods (`quantity < 0`) and `new < 0`; `below_threshold` when it takes the level through `T`. A correction that puts goods back never alerts, though it re-arms the threshold by rising above it. Every movement records `StockLevelUpdated`. Inventory writes no audit entry for the movement (the correction's is Phase 5's), only `stock_low_alert_triggered`.

**`findUnappliedUsage`** also takes `corrections`, each the payload above, at most 200. With `stock` set it returns the ids not applied or applied differently; with `stock: null`, those for which a movement **exists**, since the key also accepts a record that changed no stock. Asset history is not corrected.

### 4.17 Requests to the CEO (D-43, D-44)

A PM asks; the CEO decides. A request changes nothing until approved: no asset, rate, cost, movement or level, and the thing asked is in no register, picker or count. It counts from the approval, never backwards. Modelled on Phase 3 §4.13. Nothing about it happens by itself.

**States:** `pending` → `approved` or `declined` (CEO), or `withdrawn` (the requester). A repeat of the same decision by the same person answers `200` with the row, before any other check; any other decision on a decided request is `409 REQUEST_NOT_PENDING`. Then the approval's own checks. A decline needs a reason; an approval may carry a note.

| Asked | Refused when asked, in this order | Checked again at approval | Approval writes |
|---|---|---|---|
| `new_asset`: every field of UC4a-13 but the id | `description` when `other` (`400`); the place is an active location (`422 LOCATION_NOT_AVAILABLE`) | the place | As UC4a-13, with `new_asset_id` |
| `rate`: `assetId`, `costModel`, `costRate`, `againstRateId` (the rate row the PM was shown) | asset (`404`); retired (`422 ASSET_RETIRED`); `againstRateId` not in force (`409 RATE_CHANGED`); model and rate already in force (`422 REQUEST_NOT_NEEDED`); one of theirs waiting for this asset's rate (`409 REQUEST_PENDING`) | retired; `againstRateId` still in force (`409 RATE_CHANGED`) | As UC4a-15 |
| `purchase_cost`: `assetId`, `purchaseCost`, `againstPurchaseCostId` (the row the PM was shown; `null` if none) | asset (`404`); retired (`422 ASSET_RETIRED`); `againstPurchaseCostId` not the row in force, both `null` included (`409 RATE_CHANGED`); amount in force (`422 REQUEST_NOT_NEEDED`); one waiting (`409 REQUEST_PENDING`) | retired; `againstPurchaseCostId` still the row in force (`409 RATE_CHANGED`) | As UC4a-16 |
| Write-off: `itemId`, `locationId`, `quantity`, `reason` | item and location (`404`); store not open to them (`403`, §4.3); one of theirs waiting for this item and location (`REQUEST_PENDING`); quantity above the level (`409 INSUFFICIENT_STOCK`) | quantity ≤ the level, under its lock; else `INSUFFICIENT_STOCK` and it stays `pending` | As UC4a-12: the same movement, the unit cost in force **then**, note = the reason, `write_off_request_id`, `requested_by` |

- **An approval is the CEO's own command,** run through the same code with its checks and its entries. `created_by`, `set_by` and `recorded_by` are the approving CEO; who asked stays on the request.
- **A request that cannot be approved** stays `pending` until declined or withdrawn. After `RATE_CHANGED` it never can be: the PM asks again.
- **The requester is not judged again:** not their status, role or store. The CEO is deciding and could do it directly (D-23). A former PM who is now the CEO may decide their own. Withdrawal is by the requester, in a role that may ask.
- **What the CEO sees.** A waiting write-off request read alone by the CEO adds `current`: the present level, the present unit cost and the value (`quantity × unit cost`, computed as `totalCost` is); `otherWaiting`, the other waiting requests for this item and place, at most 20, newest first; and `recentWriteOffs`, the newest 20 write-offs of this item at this place recorded from 30 days before `requestedAt`. So the same missing goods are not written off twice unseen: two PMs asking, a direct write-off, or one approved just before a second request made from the same count. Nothing is refused for it. A waiting `rate` or `purchase_cost` request read alone by the CEO gives the asset's present status, rate and purchase cost.
- **Limits** (as Phase 3 §4.13). One account makes at most 50 requests in 24 hours and 100 in 7 days, both tables together, by `requested_at`, whatever became of them, counting only those after its latest limit lift (`getLimitLiftedAt`, D-41). Over: `429 REQUEST_LIMIT`, with `Retry-After`, `details.retryAfterSeconds` and a `WARN` line. The rule and the line are this module's own, shaped as Phase 3's, on the database clock. Checked for a new id only, after every other check; the acting user's row lock makes two requests of one account run in turn.

---

## 5. USE CASES

### 5.1 Common rules

One use case is one Unit of Work. A failed check writes nothing. Every command runs:

1. A live human user with no causation; `lockAndConfirm` with the roles of the "Who" column. No use case catches its refusal.
2. The locks of §4.13, in order.
3. Read by id in a new statement; for the two asks (UC4a-24, 27), a request id is looked up company-wide, another requester's is `409 ID_IN_USE`. Decisions follow scope: the CEO sees all, a PM's withdraw of another's is `404`. **Scope first** (§4.3), then the repeat rule of §4.14 or "already in that state", which answers with the row and writes nothing. The exception: UC4a-10, 11, 24 and 27 answer the sender's own exact repeat before the store is judged.
4. State checks, and for a create the parent's scope and state.
5. The write, then audit and events (§7, §8).

The shape and limits of a body are checked before the unit opens (`400`); one `400` needs the level lock and comes after it (UC4a-10, a note below 0). The port is a required argument of every command. No command is exported from `index.ts`. Every command also answers `403 FORBIDDEN` for a role not listed and `404` for an unknown or another company's id; those are not repeated below.

### 5.2 Stock

| ID | Use case | Who | Checks, in order | Writes |
|---|---|---|---|---|
| UC4a-01 | CreateStockItem | CEO, PM | repeat; a default depot exists (`409 NO_DEPOT`) | item and first cost, with `ON CONFLICT DO NOTHING` |
| UC4a-02 | UpdateStockItem (name, SKU, category, description, threshold) | CEO, PM | same values: nothing; not discontinued (`422 ITEM_DISCONTINUED`); `description` when `other` (`400`) | item |
| UC4a-03 | SetStockItemCost | CEO, PM | cost in force: nothing; not discontinued | one cost row |
| UC4a-04 | DiscontinueStockItem | CEO, PM | already: answer | status |
| UC4a-05 | CreateLocation | CEO, PM | a site store: the site exists (`404 SITE_NOT_FOUND`); repeat (§4.14); PM scope (`403 FORBIDDEN`); site not archived (`422 SITE_ARCHIVED`); no store yet (`409 SITE_HAS_STORE`). A holder: live worker (`422 HOLDER_NOT_ALLOWED`), no van yet (`409 HOLDER_HAS_VAN`). The first depot: §4.5 | location |
| UC4a-06 | UpdateLocation (name, holder) | CEO, PM | PM scope of a site store (`403 FORBIDDEN`); same values: nothing; holder rules | location |
| UC4a-07 | DeactivateLocation | CEO, PM | scope; already; not the default (`409 DEFAULT_LOCATION`); every level 0, read after the lock (`409 LOCATION_HOLDS_STOCK`) | status |
| UC4a-08 | ReactivateLocation | CEO, PM | scope; already; site not archived; unique keys free (`409`); a holder no longer a live worker is cleared | status, holder |
| UC4a-09 | MoveDefaultDepot | CEO | after the locks, the current default is read again: already it: answer; the named one an active depot (`422 NOT_A_DEPOT`) | old cleared, then new set |
| UC4a-10 | Replenish | CEO, PM | repeat; item and location exist (`404`); the store is open to the actor (`403 FORBIDDEN`, D-45); read the level under lock; location active and site not archived unless the clearing rule admits it (`422 LOCATION_INACTIVE`, `SITE_ARCHIVED`); a note if `unitCost` is 0 or the level is below 0 (`400`). `updateCatalogueCost` on a discontinued item is `422 ITEM_DISCONTINUED` | movement, its cost; a catalogue cost row if asked and different |
| UC4a-11 | Transfer | CEO, PM | repeat; two different locations (`400`); **both** open to the actor (`403 FORBIDDEN`, D-45); destination rules as above; source level ≥ quantity (`409 INSUFFICIENT_STOCK`); no note is required, also into a level below 0, since the goods come from a counted place | two movements in **one** insert, in ascending location id |
| UC4a-12 | WriteOff | CEO | repeat; a reason (`400`); level ≥ quantity | movement, its cost in force |

A repeat of UC4a-10 or 11 is answered before the store is judged, so it is `200` even if the site has since changed PM (§4.14).

### 5.3 Assets

| ID | Use case | Who | Checks, in order | Writes |
|---|---|---|---|---|
| UC4a-13 | CreateAsset, with its rate, optional purchase cost and place | CEO | repeat; `description` when `other`; the place is an active location (`422 LOCATION_NOT_AVAILABLE`) | asset, rate, purchase cost |
| UC4a-14 | UpdateAsset | CEO | same values: nothing; not retired (`422 ASSET_RETIRED`); `description` when `other` (`400`); place as above if it changes | asset |
| UC4a-15 | SetAssetRate | CEO | the model and rate in force: nothing; not retired | rate row |
| UC4a-16 | SetPurchaseCost | CEO | in force: nothing; not retired | purchase cost row |
| UC4a-17 | AssignAsset, or move with `replaces` | CEO, PM | target exists (`404 TARGET_NOT_FOUND`); repeat (§4.14); a job or site target is in the actor's scope (`403 FORBIDDEN`); with `replaces`, that row is this asset's (`404`) and the actor may end it or its job is `closed` or `cancelled` (else `403 NOT_YOUR_ASSIGNMENT`, §4.3); asset not retired or in maintenance (`422 ASSET_RETIRED`, `ASSET_IN_MAINTENANCE`); target open (`422 JOB_NOT_OPEN`, `HOLDER_NOT_ALLOWED`, `SITE_ARCHIVED`). With `replaces`: that row is still open (`409 ASSIGNMENT_CHANGED`). Without: §4.8's table | assignment (and the ended one), status |
| UC4a-18 | EndAssignment | CEO, PM | the assignment exists; the actor may end it (`403 NOT_YOUR_ASSIGNMENT`, §4.3); already ended: answer | assignment, status `available` |
| UC4a-19 | StartMaintenance | CEO, PM | repeat; not retired; not already in maintenance by another record (`409 ALREADY_IN_MAINTENANCE`) | maintenance with the assignment it ended, status |
| UC4a-20 | CompleteMaintenance | CEO, PM | the record is this asset's (`404`); if it ended an assignment, the actor may complete it (`403 NOT_YOUR_ASSIGNMENT`, §4.3); completed: answer | record, status |
| UC4a-21 | RetireAsset | CEO | already retired: answer; no open assignment (`409 ASSIGNMENT_OPEN`) | open maintenance completed; status |

### 5.3a Requests (§4.17)

A repeat is §4.14's. The decisions check, after the repeat: the request is `pending` (`409 REQUEST_NOT_PENDING`).

| ID | Use case | Who | Checks, in order | Writes |
|---|---|---|---|---|
| UC4a-24 | AskForAsset (`new_asset`, `rate`, `purchase_cost`) | PM | repeat; §4.17's row of the kind; the limit (`429 REQUEST_LIMIT`) | request |
| UC4a-25 | ApproveAssetRequest | CEO | §4.17 | UC4a-13, 15 or 16's writes; the request |
| UC4a-26 | DeclineAssetRequest (CEO, a reason: `400`); WithdrawAssetRequest (its requester; another PM's is `404`) | as named | repeat; pending | the request |
| UC4a-27 | AskForWriteOff | PM | repeat; §4.17's write-off row; the limit | request |
| UC4a-28 | ApproveWriteOffRequest | CEO | §4.17 | UC4a-12's movement and cost; the request |
| UC4a-29 | DeclineWriteOffRequest (CEO, a reason); WithdrawWriteOffRequest (its requester) | as named | repeat; pending | the request |

### 5.4 Subscribers

| ID | Use case | Who | Steps | Writes |
|---|---|---|---|---|
| UC4a-22 | ApplyStockUsage (`InventoryMutationCreated`) | system, `ledger_worker` | §4.7; a payload that does not parse throws | movement; `StockLevelUpdated`; alert |
| UC4a-23 | ApplyAssetUsage (`EquipmentUsageRecorded`) | same | §4.7 | usage row |

### 5.5 Functions for other modules

Each runs in the caller's unit, writes nothing and reads by set: one statement per kind of thing asked, never one per id. More than 200 ids is refused; a report has at most 50 lines of each kind.

| ID | Function | Caller | Checks |
|---|---|---|---|
| F4a-1 | `resolveStock`, `resolveAssets` | Review intake (any of the three roles) | none; company scope |
| F4a-2 | `describeUsage` | Review detail (CEO, PM) | none of its own: the caller has decided who may see the submission. `workerId` is whose work it is (§4.6) |
| F4a-3 | `suggestStockLocations` | Review detail | same |
| F4a-4 | `priceUsage` | Financial Normalization | live CEO or PM, no causation; every override, all refused lines named (§4.6) |
| F4a-5 | `findUnappliedUsage` | Phase 5's check | company scope; at most 200 entries in each list; returns ids only |
| F4a-6 | `identity.archivedEquipment.describe` (§4.6) | Identity's reactivation check | `humanOnly`, roles `ceo` (Phase 2 §4.14); company scope |
| F4a-7 | `review_centre.unfinishedAssets.listForJob` (§4.6) | Closing a job and its preview | `humanOnly`, roles `ceo`; company scope |
| F4a-8 | `judgeNamedLocations` (§4.6, D-45) | Review approval | live CEO or PM; company scope; returns line numbers only; at most 50 lines |

### 5.6 Queries

One unit, no lock, no write. Scope is §4.11's for the caller's role.

| ID | Query | Who |
|---|---|---|
| Q4a-01 | Items; one item (with the cost in force) | CEO, PM |
| Q4a-02 | Cost history of an item | CEO, PM |
| Q4a-03 | Locations; one location | CEO, PM |
| Q4a-04 | Levels of an item; levels at a location | CEO, PM |
| Q4a-05 | Movements | CEO, PM |
| Q4a-06 | Recent unit cost changes | **CEO** |
| Q4a-07 | Stock lists needing attention: negative, below threshold, stores at archived sites, vans whose holder is not a live worker, stock at an inactive location | CEO, PM |
| Q4a-08 | Assets; one asset | CEO, PM |
| Q4a-09 | An asset's assignments, maintenance, usage, rates and purchase costs | CEO, PM |
| Q4a-10 | Equipment needing attention: job over, holder inactive, site archived | CEO, PM |
| Q4a-11 | Catalogue for a report: items | worker, PM, CEO |
| Q4a-12 | Catalogue for a report: equipment | worker, PM, CEO |
| Q4a-13 | Recent rate changes | **CEO** |
| Q4a-14 | Asset requests; one asset request | CEO (all), PM (own) |
| Q4a-15 | Write-off requests; one write-off request | CEO (all), PM (own) |

**Statement estimates** (not measured; the acting user's confirmation included):

| Path | Statements |
|---|---|
| Create item | 7 |
| Replenish | about 20 |
| Transfer | about 23 |
| Assign to a job | 10; a move 12 |
| A page of 50 items with cost and names | 3 |
| A page of 50 assets: rows, rates, purchase costs, open and ended assignments, maintenance, jobs, shifts, places, people | about 11, whatever the page size |
| `resolveStock` and `resolveAssets` for a report | 2 |
| `priceUsage` for a report of 50 and 50 lines | 7 |
| One usage event | 5 |

---

## 6. API

Two namespaces, `/api/v1/stock` and `/api/v1/assets` (API_ARCHITECTURE), owned by this module. Platform token and tenant check as built. No portal route, no public route.

**Rules for every route** are Phase 3 §6's: UUID parameters, strict schemas, the role refused before any row is read, `403` for a row the caller sees and may not change and `404` only for an unknown or another company's id (D-25), `201` and `200`, no `DELETE`, a strict output schema for the route and role. Quantities and money are decimal strings. Under `/assets`, the fixed paths `/catalogue`, `/attention`, `/rate-changes` and `/requests` are registered before `/:assetId`.

### 6.1 Stock routes (CEO, PM unless marked)

| Route (under `/stock`) | Use case | Body or query | Order (§3.12 row) |
|---|---|---|---|
| `GET /items`, `GET /items/:itemId` | Q4a-01 | `status` | Items |
| `POST /items` | UC4a-01 | `itemId, name, sku?, category, description?, unit, reorderThreshold?, unitCost` | — |
| `PATCH /items/:itemId` | UC4a-02 | any of `name, sku, category, description, reorderThreshold` | — |
| `POST /items/:itemId/cost` | UC4a-03 | `unitCost` | — |
| `POST /items/:itemId/discontinue` | UC4a-04 | — | — |
| `GET /items/:itemId/costs` | Q4a-02 | | Cost history |
| `GET /items/:itemId/levels` | Q4a-04 | | Levels of an item |
| `GET /locations`, `GET /locations/:locationId` | Q4a-03 | `type`, `status` | Locations |
| `GET /locations/:locationId/levels` | Q4a-04 | | Levels at a location |
| `POST /locations` | UC4a-05 | `locationId, type, name, siteId?, holderWorkerId?` | — |
| `PATCH /locations/:locationId` | UC4a-06 | `name?, holderWorkerId?` (`null` clears) | — |
| `POST /locations/:locationId/{deactivate\|reactivate}` | UC4a-07, 08 | — | — |
| `POST /locations/:locationId/make-default` (CEO) | UC4a-09 | — | — |
| `POST /replenishments` | UC4a-10 | `movementId, itemId, locationId, quantity, unitCost, note?, updateCatalogueCost?` | — |
| `POST /transfers` | UC4a-11 | `transferId, itemId, fromLocationId, toLocationId, quantity, note?` | — |
| `POST /write-offs` (CEO) | UC4a-12 | `movementId, itemId, locationId, quantity, reason` | — |
| `GET /write-off-requests`, `GET /write-off-requests/:requestId` | Q4a-15 | `status` | Requests |
| `POST /write-off-requests` (PM) | UC4a-27 | `requestId, itemId, locationId, quantity, reason` | — |
| `POST /write-off-requests/:requestId/approve` (CEO) | UC4a-28 | `note?` | — |
| `POST /write-off-requests/:requestId/decline` (CEO) | UC4a-29 | `note` | — |
| `POST /write-off-requests/:requestId/withdraw` (PM) | UC4a-29 | — | — |
| `GET /movements` | Q4a-05 | `itemId`, `locationId`, `jobId`, `madeBy=people` (`recorded_by` set) | Movements |
| `GET /price-changes` (CEO) | Q4a-06 | | Recent unit cost changes |
| `GET /attention/{negative\|below-threshold\|archived-site-stores\|holder-inactive-vans\|inactive-locations}` | Q4a-07 | | §4.10 |
| `GET /catalogue` (worker, PM, CEO) | Q4a-11 | `ids` (up to 50) | Items |

A PM filtering movements by a job they do not manage gets `404`, as for an unknown one.

### 6.2 Asset routes (CEO, PM unless marked)

| Route (under `/assets`) | Use case | Body or query | Order (§3.12 row) |
|---|---|---|---|
| `GET /`, `GET /:assetId` | Q4a-08 | `status`, `jobId`, `siteId`, `workerId` (of the open assignment) | Assets |
| `POST /` (CEO) | UC4a-13 | `assetId, name, type, description?, serialNumber?, purchaseDate?, locationId?, costModel, costRate, purchaseCost?` | — |
| `PATCH /:assetId` (CEO) | UC4a-14 | any of `name, type, description, serialNumber, purchaseDate, locationId` | — |
| `POST /:assetId/rate` (CEO) | UC4a-15 | `costModel, costRate` | — |
| `POST /:assetId/purchase-cost` (CEO) | UC4a-16 | `purchaseCost` | — |
| `POST /:assetId/assignments` | UC4a-17 | `assignmentId, targetType, jobId?, workerId?, siteId?, replaces?` | — |
| `POST /:assetId/assignments/:assignmentId/end` | UC4a-18 | — | — |
| `POST /:assetId/maintenance` | UC4a-19 | `maintenanceId, notes?` | — |
| `POST /:assetId/maintenance/:maintenanceId/complete` | UC4a-20 | `notes?` | — |
| `POST /:assetId/retire` (CEO) | UC4a-21 | — | — |
| `GET /:assetId/{assignments\|maintenance\|usage}` | Q4a-09 | | Assignment history; maintenance and usage |
| `GET /:assetId/{rates\|purchase-costs}` | Q4a-09 | | Cost history |
| `GET /rate-changes` (CEO) | Q4a-13 | | Recent rate changes |
| `GET /requests`, `GET /requests/:requestId` | Q4a-14 | `status` | Requests |
| `POST /requests` (PM) | UC4a-24 | `requestId, kind`, then by kind, strictly: `new_asset`: `name, type, description?, serialNumber?, purchaseDate?, locationId?, costModel, costRate, purchaseCost?`; `rate`: `assetId, costModel, costRate, againstRateId`; `purchase_cost`: `assetId, purchaseCost, againstPurchaseCostId` (nullable, required) | — |
| `POST /requests/:requestId/approve` (CEO) | UC4a-25 | `note?` | — |
| `POST /requests/:requestId/decline` (CEO) | UC4a-26 | `note` | — |
| `POST /requests/:requestId/withdraw` (PM) | UC4a-26 | — | — |
| `GET /attention/{job-over\|holder-inactive\|site-archived}` | Q4a-10 | | §4.10 |
| `GET /catalogue` (worker, PM, CEO) | Q4a-12 | `ids` (up to 50) | Assets |

Filtering assets by `jobId` answers for any job of the company, since it reads assignments; an unknown one is `404`. The scheduling view of ASSET_DOMAIN (equipment of a job, of its site, of its workers) is these three filters; the screen knows the crew from the job.

### 6.3 Response shapes

`PersonRef` is `{userId, displayName, archived}`, as in Phase 3 §4.12: `getDisplayNames` keeps the name, and `archived` (status `deactivated`) comes from `getUserContexts`. Each is called once per page, in blocks of 200.

| Type | Fields |
|---|---|
| `ItemView` | `itemId, name, sku, category, description, unit, reorderThreshold, status, totalQuantity` (its levels at every place, active or not, summed)`, unitCost, currency, costSetBy: PersonRef, costSetAt, createdAt` |
| `CostRow` | `id, unitCost` or `costModel, costRate` or `purchaseCost`; `currency, setBy: PersonRef, setAt` |
| `PriceChange` | `CostRow` plus the item's or asset's id and name, and `previous` (the row before it for the same item or asset, or `null`) |
| `LocationView` | `locationId, type, name, siteId, holder: PersonRef\|null, isDefault, status, siteArchived` |
| `LevelView` | `itemId, itemName, unit, locationId, locationName, quantity, negative, belowThreshold, updatedAt` |
| `MovementView` | `movementId, kind, itemId, itemName, unit, locationId, locationName, quantity, transferId, note, recordedBy: PersonRef\|null, recordedAt, unitCost, totalCost, jobId, jobTitle, worker: PersonRef\|null, submissionId, writeOffRequestId, requestedBy: PersonRef\|null`. Cost only on replenishments and write-offs. `jobId`, `jobTitle`, `worker` (who used it), `submissionId` only on movements that name a job, and `null` for a PM on another PM's job. The last two only on a write-off asked by a PM |
| `AssetView` | `assetId, name, type, description, serialNumber, purchaseDate, locationId, locationName, locationInactive, status` (`in_use` included), `rate: CostRow, purchaseCost: CostRow\|null, assignment\|null, openMaintenance: MaintenanceRow\|null`, `shiftOpen` |
| `assignment` | `assignmentId, targetType, jobId, jobTitle, managerId, workerId, worker: PersonRef\|null, siteId, assignedBy: PersonRef, assignedAt, jobOver`. `worker` is `null` exactly when `workerId` is |
| `AssignmentRow` | `assignment` plus `endedAt, endedBy: PersonRef\|null, endReason` |
| `MaintenanceRow` | `maintenanceId, startedAt, startedBy: PersonRef, notes, endedAssignment: assignment\|null, completedAt, completedBy: PersonRef\|null, completionNotes` |
| `UsageRow` | `equipmentRecordId, recordedAt, durationMinutes, jobId, jobTitle, worker: PersonRef, submissionId`, the last four `null` for a PM on another PM's job |
| `CatalogueItem` (worker routes) | `itemId, name, sku, category, unit, active` |
| `CatalogueAsset` (worker routes) | `assetId, name, type, serialNumber, mine, active` |
| `AssetRequestView` | `requestId, kind, assetId, name, type, description, serialNumber, purchaseDate, locationId, locationName, costModel, costRate, purchaseCost, currency, againstRateId, againstPurchaseCostId, requestedBy: PersonRef, requestedAt, status, decidedBy: PersonRef\|null, decidedAt, decisionNote`; fields a kind does not have are `null`, except that `name` is the asset's for a `rate` or `purchase_cost`. The CEO's single read of a waiting one adds `current: {assetStatus, rate: CostRow, purchaseCost: CostRow\|null}` (`null` for `new_asset`) |
| `WriteOffRequestView` | `requestId, itemId, itemName, unit, locationId, locationName, quantity, reason, requestedBy: PersonRef, requestedAt, status, decidedBy: PersonRef\|null, decidedAt, decisionNote, movementId`. The CEO's single read of a waiting one adds `current: {level, unitCost, value, currency, otherWaiting: [{requestId, quantity, requestedBy: PersonRef, requestedAt}], recentWriteOffs: [{movementId, quantity, recordedAt, requestedBy: PersonRef\|null, recordedBy: PersonRef}]}` (§4.17; `quantity` positive) |

Attention lists answer `LevelView` (`negative`, `below-threshold`, `inactive-locations`), `LocationView` (`archived-site-stores`, `holder-inactive-vans`) and `AssetView` (the three equipment lists). `mine` is true when the caller holds the asset by an open worker assignment.

The catalogue types are separate types with their own queries, not the views above with fields removed. Without `ids`, the catalogue lists active ones only.

`shiftOpen` is true exactly when `status` would read `in_use`, or did before the command. It carries no id (§4.9).

**Answers of commands** (`201` or `200`; a repeat answers the same type): item commands `ItemView`; location commands `LocationView`; replenish and write-off `MovementView`; transfer `{movements: MovementView[2]}`; asset commands `AssetView`; request commands, approvals included, `AssetRequestView` or `WriteOffRequestView`.

### 6.4 Refusals

| Code | Status | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Shape and limits of §3; a field required for the type that is missing, or one that must be absent; transfer to the same location; after the level lock, a missing note at a level below 0 |
| `FORBIDDEN` | 403 | Role not listed; `lockAndConfirm` refuses; a PM changes another PM's store, moves or asks to write off stock at a store not open to them, or assigns to another PM's job or site |
| `NOT_YOUR_ASSIGNMENT` | 403 | §4.3 |
| `NOT_FOUND` | 404 | Unknown, or another company's |
| `SITE_NOT_FOUND`, `TARGET_NOT_FOUND` | 404 | The named site or assignment target, unknown or another company's |
| `ID_IN_USE` | 409 | §4.14 |
| `NO_DEPOT`, `DEFAULT_LOCATION`, `LOCATION_HOLDS_STOCK` | 409 | UC4a-01, 07 |
| `SITE_HAS_STORE` | 409 | UC4a-05, 08 |
| `HOLDER_HAS_VAN` | 409 | UC4a-05, 06, 08 |
| `INSUFFICIENT_STOCK` | 409 | UC4a-11, 12, 27, 28 |
| `REQUEST_PENDING`, `REQUEST_NOT_PENDING`, `RATE_CHANGED` | 409 | §4.17 |
| `REQUEST_NOT_NEEDED` | 422 | A rate or purchase cost already in force (§4.17) |
| `REQUEST_LIMIT` | 429 | A new request over a limit of §4.17. `Retry-After`; `details`: `{ retryAfterSeconds }` |
| `ASSET_ALREADY_ASSIGNED` (`details`: target kind, and for a job its id and manager), `ASSIGNMENT_CHANGED`, `ASSIGNMENT_OPEN`, `ALREADY_IN_MAINTENANCE` | 409 | §4.8 |
| `ITEM_DISCONTINUED`, `LOCATION_INACTIVE`, `SITE_ARCHIVED`, `NOT_A_DEPOT`, `HOLDER_NOT_ALLOWED`, `LOCATION_NOT_AVAILABLE` | 422 | §5.2, §5.3, §4.6, §4.17 |
| `ASSET_RETIRED`, `ASSET_IN_MAINTENANCE`, `JOB_NOT_OPEN` | 422 | §5.3, §4.17 |

`422 LOCATION_NOT_ALLOWED` is raised by the Review Centre's approval route from `judgeNamedLocations` (§4.6); it is added to that module's codes.

A database refusal of §3.10 that slips through is `500`.

### 6.5 Lists

The Phase 1 pagination helper. The order and index of each list are in §3.12, the one place they are stated. The cursor holds the sort keys and, for the request lists, whose direction depends on `status`, the direction: under the other filter it is a bad cursor (`400`); a timestamp as text to the microsecond. No free-text search.

---

## 7. EVENTS

Owned by `inventory`, recorded through `uow.events` in the writing unit, `jobRequired: false`, consumed by nothing yet. `jobId` is set on the envelope where there is a job. A repeat or an "already in that state" answer records nothing. Never a cost, a rate, a name or free text.

Asking, declining and withdrawing a request record no event (as Phase 3). An approval records the events of the command it runs.

| Event | Source object | When | Payload |
|---|---|---|---|
| `StockLevelUpdated` | the movement | every movement | `movementId, stockItemId, locationId, kind, quantity, level` |
| `StockReplenishmentRecorded` | the movement | UC4a-10 | `movementId, stockItemId, locationId, quantity` |
| `StockWriteOffApproved` | the movement | UC4a-12, 28 | the same |
| `StockLowAlertTriggered` | the movement | §4.4 | `movementId, stockItemId, locationId, reason, level, threshold` |
| `AssetCreated` | the asset | UC4a-13, 25 | `assetId, assetType` |
| `AssetAssigned` | the asset | UC4a-17 | `assetId, assignmentId, targetType, jobId?, workerId?, siteId?` |
| `AssetAssignmentEnded` | the asset | UC4a-17, 18, 19 | the same, plus `reason` |
| `AssetMaintenanceStarted`, `AssetMaintenanceCompleted` | the asset | UC4a-19, 20 (and 21 for an open record) | `assetId, maintenanceId` |
| `AssetRetired` | the asset | UC4a-21 | `assetId` |

**Consumed** (§4.7, only with `consumeUsage`): `InventoryMutationCreated`, `EquipmentUsageRecorded`.

A transfer records two `StockLevelUpdated`. Catalogue and location changes record no event: EVENT_ARCHITECTURE names none.

---

## 8. AUDIT

Every type is registered to `inventory` and written in the unit of the change; a failed write rolls the change back. `sourceObjectType` is `stock_item`, `stock_location`, `stock_movement`, `asset`, `asset_request` or `write_off_request`. `externalReference` and `jobId` are the job where there is one.

| Type | `jobRequired` | When | Values (previous → new) | Part |
|---|---|---|---|---|
| `stock_item_created` | no | UC4a-01 | — → category, unit, threshold, unit cost | 4a.1 |
| `stock_item_updated` | no | UC4a-02 | `name`, `sku`, threshold, category; names of other changed fields | 4a.1 |
| `stock_item_cost_changed` | no | UC4a-03, and 10 with a new cost row | unit cost | 4a.1 |
| `stock_item_discontinued` | no | UC4a-04 | status | 4a.1 |
| `stock_location_created` | no | UC4a-05 | — → type, `siteId`, holder, default | 4a.1 |
| `stock_location_updated` | no | UC4a-06 to 09 (two for a default move) | holder, status, default; names of other fields | 4a.1 |
| `stock_replenishment_recorded` | no | UC4a-10 | — → item, location, quantity, unit cost; level before and after | 4a.1 |
| `stock_transfer_recorded` | no | UC4a-11 (one) | — → item, both locations, quantity; both levels before and after. Metadata: `transferId`, both movement ids | 4a.1 |
| `stock_writeoff_approved` | no | UC4a-12, 28 | — → item, location, quantity, unit cost, **reason**; level before and after. From a request, metadata `writeOffRequestId`, `requestedBy` | 4a.1 |
| `stock_writeoff_requested` | no | UC4a-27 | — → item, location, quantity, reason, status | 4a.1 |
| `stock_writeoff_declined`, `_withdrawn` | no | UC4a-29 | status `pending` → new; item, location, quantity | 4a.1 |
| `stock_low_alert_triggered` | no | §4.4 | level both ways. Metadata: threshold, alert reason | 4a.1 (`negative`: 4a.4) |
| `asset_created` | no | UC4a-13, 25 | — → type, status, cost model, rate, purchase cost. From a request, metadata `assetRequestId`, `requestedBy` | 4a.2 |
| `asset_updated` | no | UC4a-14 | place, `name`, `serial_number`, `purchase_date`; names of other fields | 4a.2 |
| `asset_cost_changed` | no | UC4a-15, 16, 25 | model and rate, or purchase cost. From a request, metadata `assetRequestId`, `requestedBy` | 4a.2 |
| `asset_assigned_to_job` | **yes** | UC4a-17 | — → assignment, job | 4a.2 |
| `asset_assigned_to_worker` | no | UC4a-17 | — → assignment, worker | 4a.2 |
| `asset_assigned_to_site` | no | UC4a-17 | — → assignment, site | 4a.2 |
| `asset_assignment_ended` | no | UC4a-17, 18, 19 | assignment, target, end reason | 4a.2 |
| `asset_maintenance_started`, `_completed` | no | UC4a-19, 20, 21 | maintenance id | 4a.2 |
| `asset_retired` | no | UC4a-21 | status | 4a.2 |
| `asset_status_changed` | no | every change of stored status, UC4a-17 to 21 | status | 4a.2 |
| `asset_requested` | no | UC4a-24 | — → kind, status, and what was asked: asset id, name, type, serial number, purchase date, place, cost model, rate, purchase cost | 4a.2 |
| `asset_request_approved`, `_declined`, `_withdrawn` | no | UC4a-25, 26 | status `pending` → new; kind, asset id, the amounts asked. An approval: metadata `requestedBy` | 4a.2 |

A movement entry's source is the movement, with the item id in its values. Its levels are read after the insert, which holds each level row: before = after − quantity, also where no row existed. Not written here: `inventory_mutation_created`, `equipment_usage_recorded` (Phase 5). The metadata keys are not `requestId`, which the platform uses for the HTTP request.

A decision's note, a decline's reason included, is not in the audit entry, as with Phase 3's requests: the decided row cannot be changed and keeps it. The audit log has no read route; the phase that adds one keeps cost values from workers.

An item's first cost and an asset's first rate are inside `stock_item_created` and `asset_created`.

---

## 9. GATE TESTS

### 9.1 How the gate is run

Tests live in `server/tests/gate/phase-4a-inventory/`. `backend-test-engineer` writes them from this document. Phase 3 §9.1 applies with its refusal words: **T** (a twin differing in one fact succeeds), exact status and code, **S** (rows, audit and events unchanged), **C** (SQLSTATE and constraint name), **G** (`42501` as the named role), **L** (hold the request after the earlier check, change the fact). Every refusal implies **S** and **T**. The gate includes every earlier phase.

**Seams.** The app registers the real tenant, identity, Operational, Review Centre and Inventory modules, with Phase 4's fake effects port. From part 4a.2 it sets `requireArchivedEquipment` and `requireUnfinishedAssets` (§4.6). With the real Identity module it needs `TWO_FACTOR_KEYS`, and every role signs in in two steps (the app's code for a CEO or PM, an e-mailed code for a worker, Phase 2 §4.15): use `seedUser` and `signInAs` of `server/tests/support/users.ts`, which make the session directly. For usage: `createInventoryModule({ consumeUsage: true })` and a test-owned module that registers the two event types and records them; the **real** outbox worker delivers as `ledger_worker`. Test files import a module's `index.ts` only.

**Seeding as the owner.** The triggers stop the owner too. A level is seeded only through movements. An item needs its cost row, an asset its rate, a transfer both legs, a status its assignment or maintenance row, a cost row its movement, each in one transaction.

**After every row that writes a movement**, the test asserts that every level equals the sum of its movements.

**Users.** Companies A and B. In A: CEO C1, PMs P1 and P2, workers W1 and W2. P1 manages job J1 on site S1, P2 job J2 on site S2; P1 is S1's assigned PM, P2 S2's, and S3 has none. Where a row names no actor, C1 acts. **Markers:** unit costs and rates such as `7391.1700` and a marker string in every free text.

### 9.2 Part 4a.1: storage, items, locations, movements

| ID | Attack (protects) | Expected |
|---|---|---|
| G4a-01 | List every column of `inventory` against a pinned list | Equal; money only in the four cost tables and `asset_requests` |
| G4a-02 | Compare every grant with §3.9; `INSERT` a withheld column as app and worker; any access as `ledger_runtime`; `SELECT` a cost table or a request table as worker | Equal; **G** |
| G4a-03 | `DELETE`, `TRUNCATE` every table as app, worker, runtime and owner; the owner's `TRUNCATE … CASCADE` (D-05) | Refused; the triggers stop the owner's `DELETE` and `CASCADE` (without `CASCADE` a referenced table answers `0A000` first) |
| G4a-04 | `UPDATE` each append-only table as app and as owner | **G**; trigger |
| G4a-05 | Every constraint, trigger and index of §3 by name or columns; break each check and key as owner | Present; **C** |
| G4a-06 | A row in A naming B's item, location, user, site or job (Inv 24) | Foreign key, by name |
| G4a-07 | `INSERT` or `UPDATE` a level directly as app, as worker, as owner (Gate 2) | `42501` each, despite the grants; level unchanged |
| G4a-08 | As app insert a `usage` movement; as worker a replenishment, a write-off, a movement with `note` (Gate 2) | `_usage_check` or **G** |
| G4a-09 | As owner commit one transfer leg; two items; one location; quantities not summing to zero | Refused at commit, `stock_movements_transfer_pair` |
| G4a-10 | A replenishment or write-off with no cost row; a cost row for an earlier movement or a transfer; an item with no cost | Refused |
| G4a-11 | Every command of §5.2 and §5.3a as a worker, with a portal token, and in system and subscriber contexts; a PM writes off directly | `403` or refused |
| G4a-12 | Every route with B's ids, and in bodies | `404`; B's user as a van's holder `422 HOLDER_NOT_ALLOWED`, as the target of an assignment `404`; B's location as a place or override `422 LOCATION_NOT_AVAILABLE`; each as for an unknown id |
| G4a-13 | First item with no depot; deactivate the default; PM moves it; move it; two first depots at once; two default moves at once (L) | `409 NO_DEPOT`; `409`; `403`; one default; one of each; both answer, one default; no `500` |
| G4a-14 | Second store on a site; second van for a holder; holder a PM or deactivated; store on an archived site; P1 creates a store on S2, and reads, renames, deactivates and reactivates C1's store there; deactivate with stock; reactivate over a newer store. Races (L): two vans given one holder; reactivate a site store while another is created | §6.4 codes; for P1, the read answers and the four changes are `403`; one succeeds, the other `409 HOLDER_HAS_VAN`, `409 SITE_HAS_STORE`; never `500` |
| G4a-15 | Change `unit`; edit or re-cost a discontinued item; `other` without description; set `status` back as owner | `400`; `422`; `400`; trigger |
| G4a-16 | Set a cost, set it again, replenish with `updateCatalogueCost` at a new and at the same cost | History grows only on change; both audit entries on change |
| G4a-17 | Replenish a discontinued item, without and with `updateCatalogueCost`; write off by mistake and replenish it back. Replenish an inactive location and an archived store: with a level of 0, and of −5 receiving 5 and 6 | Accepted; `422 ITEM_DISCONTINUED`; accepted. `422`; admitted at 5, `422` at 6 (§4.2). Without a note at a level below 0, or at cost 0: `400`. A transfer into a level below 0 with no note: accepted |
| G4a-18 | Transfer and write off more than the level, and from a level never held; write off with no reason; transfer to the same place; two transfers of the last units at once, and two write-offs; opposite transfers at once. **With level A missing**, location ids seeded with A before B (L): hold transfer B→A after its level check, replenish A, start transfer A→B | `409 INSUFFICIENT_STOCK`; `400`; one succeeds; no deadlock; all three finish |
| G4a-19 | Resend each create, replenishment, transfer, write-off; change one value; resend as another user; resend with only `updateCatalogueCost` changed. A location resent with another name, and with another `type` or `siteId`. Two copies of one create and one replenishment at once | `200`, nothing written; `409 ID_IN_USE` for a changed movement, `200` with the current row for a changed item or asset; `409`; `200`, cost unchanged. `200`; `409`. `201` and `200`, one row |
| G4a-20 | Two cost changes held together; a cost change against a replenishment with `updateCatalogueCost`; two replenishments with `updateCatalogueCost` at one new cost (L) | Serialised; rows in order; no duplicate value: one cost row for the pair |
| G4a-21 | Cross a threshold, move again below it, recover, cross again; two movements crossing at once; change the threshold; a discontinued item | Alerts: one, none, none, one; exactly one; none; none |
| G4a-22 | Make the audit append fail for a transfer | No movement, level, cost or event |
| G4a-71 | (L), both orders: deactivate a location against a transfer into it; discontinue against a replenishment with `updateCatalogueCost` | One waits and sees the other: no stock in an inactive location; no cost row after discontinuation; never `500` |
| G4a-88 | **D-45.** P1 replenishes S2's store and S3's; transfers out of each and into each; asks to write off at each; replenishes S2's store at a level of −5. P1 does the same at S1's store, a depot and a van; P2 and C1 at S2's. P1 replenishes S1's store, C1 gives S1 to P2, P1 sends the same request and then a new one | `403 FORBIDDEN`, S, for each at S2 and S3; all the rest succeed; `200` with nothing written, then `403` |
| G4a-89 | **A write-off request.** P1 asks at a depot; read levels, movements, costs, events. C1 reads it; the unit cost changes; C1 approves; approves again. P2 then asks for the same item and place, from the same count, and C1 reads it. A second request for more than a later write-off leaves: approve, receive the goods, approve. C1 also writes off directly, then reads P2's. P1 asks again beside P2's, and C1 reads P1's; then with 21 other waiting requests and 21 write-offs seeded as owner, one more recorded 31 days before `requestedAt` | Nothing but the request and its entry. The detail has the level, the cost and the value. One movement at the **new** cost, `recorded_by` C1, `requested_by` P1, the request id; `stock_writeoff_approved` with `writeOffRequestId`; events; `200`, nothing written. P2's `recentWriteOffs` has P1's movement, `requestedBy` P1, `recordedBy` C1. `409 INSUFFICIENT_STOCK`, still `pending`, then approved. The direct write-off works, names no request and is listed with `requestedBy` `null`. `otherWaiting` lists P2's; then 20 of each, newest first, the old one never |
| G4a-90 | Decline with no reason; decline, withdraw and approve twice; approve a declined one; P1 approves; P2 reads and withdraws P1's; C1 withdraws; C1 asks; ask above the level; a second waiting request for one item and location; P1 asks, becomes CEO, approves. Resend a request unchanged, with another quantity, and P2 with its id. As owner: update a decided row; set an approved row with no movement; insert a movement naming a waiting request. P2 lists requests; P1 reads their own waiting write-off. As owner: approve with a movement whose `recorded_by` is not `decided_by` | `400`; `200` with nothing written; `409 REQUEST_NOT_PENDING`; `403`; `404`; `403`; `403`; `409 INSUFFICIENT_STOCK`; `409 REQUEST_PENDING`; approved. `200`; `409 ID_IN_USE` twice. Triggers, by name. None of P1's; no `current`. Refused at commit |
| G4a-91 | (L): two approvals of one request; approve against withdraw; approvals of a P1 and a P2 request for the same last units, at a depot or a van; approve against a direct write-off of them | One decision; one movement; the second is `409 INSUFFICIENT_STOCK` and stays `pending`; no deadlock, never `500` |
| G4a-92 | P1's 51st request in 24 hours and 101st in 7 days, earlier ones declined or withdrawn (inserted as owner); a repeat; P2's; after C1 lifts P1's limits. From 4a.2: the count spread over both tables | `429 REQUEST_LIMIT`, `Retry-After`, S; `200`; succeeds; succeeds |
| G4a-97 | **Roles in one place** (D-43). Scan the module's source outside `domain/access-policy.ts` and every test file (`*.test.ts`, `*.db.test.ts`), and its migrations, for `ceo` and `pm` as string literals, a comparison on `.role`, and any constant list of roles; read every constraint and trigger function of `inventory` | None found |
| G4a-98 | (L), both orders: P1's replenishment, transfer and write-off request at S1's store against C1 giving S1 to P2 | The one that waits sees the new manager: after the change `403 FORBIDDEN`, S; before it, made. Never `500` |
| G4a-62 | **Table of every stock command,** write-off requests included: run it, read audit and events | Type, actor, source and values (previous → new, levels) of §8; events of §7; none on a repeat |
| G4a-64 | P1 lists all movements, filters by item, location and `jobId=J2`; `madeBy=people` | J2's usage without job, worker or submission; `404`; every person's movement with its maker, no usage |
| G4a-65 | Seed rows in B; read A's lists, attention lists, request lists, price list with `previous`, and catalogue | Nothing of B, and no `previous` from B |
| G4a-67 | As owner: change a location's `type` and `site_id`; commit a company with a depot and no default | Triggers, by name |
| G4a-69 | List the functions of `inventory` | No `EXECUTE` for `PUBLIC`; invoker's rights; fixed `search_path` |
| G4a-23 | Cost changes on two items, interleaved, as P1 and C1, with equal `set_at` seeded on the two: the CEO's list and a PM's call (price visibility) | Newest first by `set_at`, then id, stable across pages, previous value and setter right; PM `403` |
| G4a-24 | The five stock lists, page size 2, matches spread unevenly over more than one batch; a deactivated location and an archived site's store with items under threshold; a deactivated van, and a deactivated store of a live site, each with a level planted above 0; transfer out of that store across a threshold; vans held by an archived person, a worker made PM and an `invited` worker | Every match once, in §4.10's order; the vans list holds the first two vans only, `holder.archived` true for the first and false for the second; neither closed place in `below_threshold`; flag false; no alert |
| G4a-25 | Quantities `0`, `-1`, 4 decimals, `1000000000`, a number instead of a string | `400` |
| G4a-26 | Count statements for pages of 1 and of 50 items with different setters | Equal |
| G4a-27 | Sweep logs, events and errors after the part's commands for the markers | No cost, no free text |

### 9.3 Part 4a.2: equipment

| ID | Attack | Expected |
|---|---|---|
| G4a-28 | A PM creates, edits, re-rates, sets a purchase cost, retires; the CEO edits, re-rates twice with one value and sets a purchase cost twice; as owner an asset with no rate | `403`; the edit saved, one row each; refused at commit |
| G4a-29 | Assign one free asset to J1 and J2 at once, both orders; the same target twice (Inv 20) | One `201`, one `409`; `200` |
| G4a-30 | As owner insert a second open assignment | `asset_assignments_open_key` |
| G4a-31 | Move with `replaces`; with a `replaces` already ended; assign over a closed job's assignment; over an open job's without `replaces` | Moved; `409 ASSIGNMENT_CHANGED`; old ended `job_over`; `409` |
| G4a-32 | P1 assigns to J2, to S2, to an unknown job; ends or moves P2's job assignment, open or already ended; moves with a `replaces` of P2's that has ended; assigns to any worker; returns a deactivated worker's equipment; assigns over P2's finished job's, on one asset without `replaces` and on another naming it; P1 assigns to J1, J1 passes to P2, and P1, then P2, sends the same request | `403`; `403`; `404`; `403`; `403`, not `409`; `201`; `200`; `201` both; `200` with nothing written, then `409 ID_IN_USE` |
| G4a-33 | Assign to a draft, pending-closure, closed, cancelled job, a deactivated user, a PM, an archived site; assign against closing the job, and against cancelling it (L) | Draft accepted, the rest refused. Against closing: refused (`JOB_NOT_OPEN`). Against cancelling: refused, or listed `job_over` |
| G4a-34 | Maintenance on an assigned asset, one of them P1's on P2's job; assign during it; start twice; P1, then P2, completes that one; the CEO starts on another of P2's and P1 completes it; complete twice | Assignment ended `maintenance`, P1 in the audit; `422`; `409` or `200`; `403 NOT_YOUR_ASSIGNMENT`, `200`; `403`; `200` |
| G4a-35 | Retire assigned; retire in maintenance; every new change to a retired asset; repeats on it (retire, the rate in force, the same edit); `UPDATE` it as owner (Inv 32). Deactivate a van that is an asset's place | `409 ASSIGNMENT_OPEN`; record completed; `422`; `200`, nothing written; trigger. `locationInactive` true |
| G4a-36 | As owner: `assigned` with no open row, `available` with one, `maintenance` with no record | Refused at commit |
| G4a-72 | (L), both orders: assign against retire; assign against starting maintenance | The second sees the first: `409 ASSIGNMENT_OPEN`, `422 ASSET_RETIRED` or `ASSET_IN_MAINTENANCE`, or maintenance ends the new assignment; never `500` |
| G4a-79 | C1 archives W1, who holds a van and an asset; reads the reactivation check; reactivates them as a worker, sending C1's password and a fresh code (Phase 2 §4.12) | The check lists both; both `holder_inactive` lists showed them, with `archived` true; while still `invited` they are on neither and hold both. From 4a.3: their van is still suggested (§4.5) |
| G4a-80 | The same, reactivated as PM, with C1's password and a fresh code | Both stay listed; C1 returns the asset and clears the holder; both lists are then empty |
| G4a-81 | The check for an archived person who holds nothing, and for one with 201 open assignments. The port called directly for B's user, and as a PM, a worker and a system context | Both lists empty; 200 entries and `truncated`; no money in any answer. B's user: empty lists; the other three refused |
| G4a-82 | W1 holds an asset and a van with stock. Read every `inventory` table as the owner; C1 archives W1; the real worker delivers; read; reactivate; deliver; read | The three reads are equal |
| G4a-83 | W1 holds three assets and a van with stock. While W1 is archived: P1 returns one, C1 moves one to W2, P1 transfers stock out of the van. Reactivate W1 as a worker; W1 reads the catalogue, C1 the assignments by `workerId` and the reactivation lists | Each command succeeds. W1 is `mine` on the third asset only, listed once; the other two show ended, in history only; the van is theirs with the reduced level. From 4a.3: W2's report on J1 naming the third asset is accepted |
| G4a-85 | J1 holds two assets by job assignment and one ended one; a crew worker holds one, S1 has one, J2 has one. C1 closes J1 naming nothing, then one, then both. A second job: name an item, return the asset, close. Start with `requireUnfinishedAssets` and no Inventory provider; build the production registry | `409 UNFINISHED_ITEMS` both times, each listing both items (everything unfinished at that moment, named or not); nothing written. Closed, `job_closed` lists both; both assignments still open and `job_over`; no `inventory` row changed. The second closes. Start-up is refused, naming the port. The production registry requires it and Inventory provides it |
| G4a-86 | The port called as a PM, a worker and a system context, for B's job and an unknown one. C1 cancels a job holding an asset | Refused; `[]`; cancelled with no asset named, listed `job_over` |
| G4a-93 | **A new-asset request.** P1 asks; C1 and P1 list assets, rates, purchase costs and the catalogue, and try to assign the reserved id. C1 approves, twice. Others: C1 deactivates the named place first; C1 declines one | Nothing in `assets` or the cost tables, no event; `404`. One asset with `new_asset_id`, its rate and purchase cost, `created_by` C1; `asset_created` with `assetRequestId` and `requestedBy`, `asset_request_approved`, `AssetCreated`; `200`. `422 LOCATION_NOT_AVAILABLE`, still `pending`. No asset |
| G4a-94 | **Rate and purchase-cost requests.** Read the values while waiting; approve. Ask with an `againstRateId` or `againstPurchaseCostId` no longer in force, `null` for an asset that has a purchase cost included; ask the values in force; C1 changes the rate, then approves the waiting request; C1 sets a purchase cost, the first one included, then approves a waiting request; retire the asset, then approve, decline and withdraw waiting ones | The old value in force until approval, then one row, `set_by` C1, `asset_cost_changed` with `assetRequestId`. `409 RATE_CHANGED`; `422 REQUEST_NOT_NEEDED`; `409 RATE_CHANGED`, `pending`; the same; `422 ASSET_RETIRED`, then declined and withdrawn |
| G4a-95 | The attacks of G4a-90 on asset requests, a new asset's included; a second waiting `rate` request of one PM for one asset; a PM's direct create and re-rate. (L): two approvals of one new-asset request; approve a rate against setting it, and against retiring. As owner: link another asset's rate row. As owner: approve with a rate or purchase-cost row of another amount or model, or whose `set_by` is not `decided_by` | As G4a-90; `409 REQUEST_PENDING`; `403`. One asset; `409 RATE_CHANGED`, `422 ASSET_RETIRED`, never `500`; foreign key, by name. Refused at commit, `asset_request_paired` |
| G4a-37 | Start and end shifts on a job-held and a worker-held asset; a completed record; a shift never ended; return, move, maintain, retire while `in_use`; a site-held asset during a shift | `in_use` and back; return, move and maintain succeed, `shiftOpen` true; retire `409 ASSIGNMENT_OPEN`; site asset stays `assigned` |
| G4a-38 | W1 holds an asset (worker assignment) and works on J2; P1 lists, reads, returns it | `in_use`; no shift in any answer; returned |
| G4a-39 | P1 reads an asset on J2, its history and usage, and the assets of `jobId=J2` | Assignment with job, title and worker; usage without job, worker or submission; the filter answers |
| G4a-40 | The three equipment lists over more than one batch, page size 2 | Every match once |
| G4a-63 | **Table of every equipment command,** asset requests included: run it, read audit and events | As G4a-62 |
| G4a-66 | Every §5.3 and §5.3a command and every read route in portal, system and subscriber contexts | Refused |
| G4a-68 | As owner: rewrite an ended assignment and a completed record; insert an assignment on an asset in maintenance | Triggers, by name |
| G4a-41 | A worker on every management route, the request routes included; both catalogue routes swept for money, level, threshold, location and another's assignment (Inv 26); a retired asset asked by id | `403`; none; `active: false` |
| G4a-61 | Rate changes on two assets by C1, with equal `set_at` seeded: the CEO's list, and a PM's call | Newest first by `set_at`, then id, stable across pages, previous value and setter right; PM `403` |

### 9.4 Part 4a.3: the Review Centre

| ID | Attack | Expected |
|---|---|---|
| G4a-42 | A report naming a discontinued item, a retired asset, one in maintenance; an unknown id; B's id | `201` with the flags; `422 USAGE_NOT_AVAILABLE` |
| G4a-43 | As owner insert a report line with a random item or asset id | Foreign key, by name |
| G4a-44 | Flags for an asset assigned to the job, the worker, the site; ended before the shift; ended during it; assigned elsewhere now; elsewhere during the shift and ended; never | §4.6; the last but one is `none` |
| G4a-45 | Suggested location with site stock above 0, at 0, inactive, on an archived site; van above 0 and not; none | §4.5 in order |
| G4a-46 | After opening a report change the unit cost and the levels, then approve; discontinue an item, then approve with the old token | Approved; `409 CONTENT_CHANGED` |
| G4a-47 | The fake port calls `priceUsage` and translates its refusal as Phase 5 must. Approve with four lines overridden to an inactive, B's, an unknown location and an archived site's store; then with good ones | `422 LOCATION_NOT_AVAILABLE` naming all four lines, the row still pending; approved, and `applied` has those locations, their names, costs and currency |
| G4a-48 | `priceUsage` as worker, system, subscriber; after a price change between visit and approval; for a retired asset; scan importers | Refused; the new price; answered; only Financial Normalization (and the gate's fake) |
| G4a-49 | Start with `reviewCentreModule` and no inventory | Refused, naming `review_centre.usageCatalogue` |
| G4a-50 | Each port method for 50 lines: count statements, sweep the answers | One per kind; no money |
| G4a-84 | W1 holds a van with the item in it; J1's site has no store. W1's report on J1 is left pending and W1 is archived. The fake port calls `priceUsage` at approval: once with the van still W1's; once, on a second such report, after C1 has given the van to W2 | Both approved; `applied` names W1's van, then the default depot (the stated limit of §4.5) |
| G4a-87 | W1's report on J1, naming an asset W1 held at the shift and an item in W1's van, is rejected; W1 is archived; P1 enters it again; C1 opens and approves it, with the fake port calling `priceUsage` | The asset is not flagged as unassigned; the van suggested and applied is W1's |
| G4a-96 | **D-45 at approval**, with the fake port calling `priceUsage`. P1 approves a report of J1 naming S2's store on two lines and S1's on a third; S3's store; an unknown and B's location. C1 gives S1 to P2; P1 approves naming S1's store, a depot, a van; and one with no override. C1 approves naming S2's. `judgeNamedLocations` asked directly for C1 naming S2's store, and for P1 naming B's | `422 LOCATION_NOT_ALLOWED` naming the two lines, the row pending, nothing written; the same for S3; `422 LOCATION_NOT_AVAILABLE`. Approved, the job's own site store included; approved, whatever was picked automatically. Approved. `null` |

### 9.5 Part 4a.4: approved usage

| ID | Attack | Expected |
|---|---|---|
| G4a-51 | Record one of each event; run the real worker | One movement and level change, one usage row, as `ledger_worker`; `StockLevelUpdated` |
| G4a-52 | Deliver the same mutation again; in two events; to two workers at once (L) | Level moved once |
| G4a-53 | The same id with another quantity; a payload naming an unknown item; a malformed one | Dead letter with an `ERROR` line; level unchanged |
| G4a-54 | Usage on a discontinued item, an inactive location, an archived store, a closed job, beyond the level twice (`INV4a-06`) | All apply; two `negative` alerts |
| G4a-55 | Deliver ten events in shuffled order | The same level |
| G4a-56 | A level seeded above `numeric(15,3)`'s range, then usage | Applied; no dead letter |
| G4a-57 | A write-off against usage of the same units, both orders | Usage always applies; the write-off is refused if it comes second and short |
| G4a-58 | `findUnappliedUsage` with applied, dead-lettered, altered and B's entries; 201 entries | Exactly those not applied, or differing, in A; refused |
| G4a-59 | Start the API and worker with the real registry | They start; no inventory subscriber |
| G4a-60 | Record one of each event, suspend the company, then run the worker | Both applied |
| G4a-70 | Events in A naming B's item, location, asset, job and worker, one each; quantities `0`, `-1`, 4 decimals; an unknown field | Dead letter each: the composite foreign keys for B's ids (by name), the schema for the rest; nothing changed |

### 9.6 Mutations that must turn a test red

| Change to the implementation | Red |
|---|---|
| `AFTER INSERT` → `BEFORE INSERT` on `stock_movements_apply` | G4a-52 |
| Drop the depth guard on levels | G4a-07 |
| Drop the `WHEN` on `stock_movements_cost_present` | G4a-51 |
| Item lock `S` for a replenishment that updates the cost | G4a-20 |
| Level check before the level lock | G4a-18 |
| Item lock `S` for a transfer | G4a-18 |
| Subscriber declares `active_only` | G4a-60 |
| Map no constraint name for the location keys | G4a-14 |
| Refuse an inactive item in the port | G4a-42 |
| Refuse any usage for a status | G4a-54 |
| Clamp a level at zero | G4a-54, and the sum check |
| Drop the clearing rule | G4a-17 |
| Drop `asset_assignments_open_key` | G4a-05, 30 |
| Block a command while `in_use` | G4a-37 |
| Return a shift id with `shiftOpen` | G4a-38 |
| Price at the visit date | G4a-48 |
| Name only the first refused override | G4a-47 |
| Remove the masking of another PM's job | G4a-64, 39 |
| Check the change right before the repeat rule | G4a-32 |
| Hide another PM's job title from a PM | G4a-39 |
| Answer `404` for a row a PM sees and may not change | G4a-14, 32 |
| Let any PM complete maintenance that ended an assignment | G4a-34 |
| Drop the location lock of deactivate | G4a-71 |
| Drop the asset lock of assign, retire and maintenance | G4a-72 |
| Answer `identity.archivedEquipment` with an empty list for an archived user | G4a-79 |
| Count an `invited` account as not a live worker | G4a-79 |
| End or clear what an archived person holds, on `UserDeactivated` | G4a-82 |
| Count ended assignments in `mine` | G4a-83 |
| `listForJob` returns ended, worker or site assignments | G4a-85 |
| Closing ends the job assignments | G4a-85 |
| Leave `requireUnfinishedAssets` off in the production registry | G4a-85 |
| Pass the sender, not the author, as `workerId` for a re-entry | G4a-87 |
| Skip step 3 of §4.5 for an archived worker | G4a-84 |
| List closed places as below threshold | G4a-24 |
| Narrow `quantity_available` to `numeric(15,3)` | G4a-56 |
| Use the last examined row as an attention cursor | G4a-24 |
| Read names per row | G4a-26 |
| Judge one end of a transfer only, or no store when a write-off is asked | G4a-88 |
| Drop the site `S` lock of a movement or a write-off request, or judge the store before it | G4a-98 |
| Drop the job-site exception | G4a-96 (that the automatic choice is never asked about changes no answer: a module test counts the calls) |
| Write the asset or the rate when it is asked | G4a-93, 94 |
| Price an approved write-off at the cost when asked | G4a-89 |
| Approve a write-off request without the level check under its lock | G4a-91 |
| Skip the `against_rate_id` or `against_purchase_cost_id` check at approval | G4a-94 |
| Skip the not-pending check, or the request lock | G4a-90, 91, 95 |
| Count one request table only, or ignore a lift | G4a-92 |
| Drop the requester filter of the request lists and reads | G4a-90 |
| Give a PM `current` | G4a-90 |
| Name a role in a route or a use case instead of asking `access-policy.ts` | G4a-97 |

### 9.7 Coverage

| Requirement | Tests |
|---|---|
| Gate 1: invariants 20, 32 | 29, 30, 33; 35 |
| Gate 2: levels change only by mutation or audited movement (and, in 5.4, correction) | 07, 08, 09, 22, 51, 89; 73, 78 |
| Invariants 24, 26 | 06, 12; 27, 41, 50 |
| `INV4a-01` to `08` | sum check, 07; 07–09; 52; 04, 16; 27, 41; 17, 47, 54; 89, 90, 93, 94; 88, 96 |
| Lock pairs of §4.13 | 18; 13, 14, 71; 20, 71; 57; 29, 34, 72; 33; 91, 95; 98 |
| Every use case | 01, 02: G4a-13, 15; 03: 16; 04: 15; 05–09: 13, 14; 10: 17, 88; 11, 12: 18, 88; 13–16: 28; 17, 18: 29–33; 19, 20: 34; 21: 35; 22, 23: 51–56, 60; 24–26: 93–95; 27–29: 89–92 |
| Price visibility | 23, 61 |
| Audit and events of every command; isolation of lists | 62, 63; 65, 70 |
| Masking; contexts; triggers; functions | 64; 66; 67, 68; 69 |
| D-39 at closing; D-36 re-entry | 85, 86; 87 |
| D-43; D-44; D-45; D-41 | 93–95, 97; 89–91; 88, 96; 92 |

### 9.8 Rows by part

| Part | Rows | Grow later |
|---|---|---|
| 4a.1 | 01–27, 62, 64, 65, 67, 69, 71, 88–92, 97, 98 | 01–06 (equipment tables), 11, 12, 27, 65, 69, 92, 97 |
| 4a.2 | 28–41, 61, 63, 66, 68, 72, 79–83, 85, 86, 93–95 | 37, 79, 83 |
| 4a.3 | 42–50, 84, 87, 96 | — |
| 4a.4 | 51–60, 70 | — |
| Phase 5 part 5.4, not in 4a's gate | 73–78 | — |

"Grow later" rows are extended as tables and routes arrive; only the last part asserts final lists.

### 9.9 Rows for Phase 5 part 5.4 (not in 4a's gate)

G4a-73 and 75 to 78 seed their correction records (and usage records) with the shared helper of Phase 5 §9.1: the keys refuse an invented id. The unknown id of G4a-78 is the one exception.

| ID | Attack | Expected |
|---|---|---|
| G4a-73 | After an applied usage: adjust down, adjust up, void, adjust after the void; the real worker | The level follows each signed change and equals the sum of movements; as `ledger_worker`; `StockLevelUpdated` |
| G4a-74 | A cost-only adjustment; a correction of a timesheet (`stock: null`); a void and an adjustment of a direct cost (`stock: null`, `workerId: null`) | No movement and no `StockLevelUpdated`; delivered, no dead letter |
| G4a-75 | Redeliver; two workers at once; the same id with another quantity; an extra field, quantity 0, 4 decimals, B's location | Applied once; dead letter for each of the rest; level unchanged |
| G4a-76 | A correction delivered before its usage; on an inactive location, a discontinued item, a suspended company | All apply; the same sum |
| G4a-77 | Corrections that take the level through the threshold and below 0; one that puts it back above | `below_threshold`; `negative`; no alert |
| G4a-78 | As app insert a `correction`; as worker one with an unknown correction id; P1 reads one of J2's; `madeBy=people`; `findUnappliedUsage` with unapplied and altered corrections, and a movement seeded on a cost-only one, entered with `stock: null` | `stock_movements_correction_check` or **G**; the foreign key; job, worker and submission null; not listed; exactly those |

A mutation that negates the payload's quantity turns G4a-73 red; one that requires `workerId` turns G4a-74 red.

---

---

## 10. PROTOTYPE DIFFERENCES

The frontend does not change in this phase (D-13). Track F meets these.

| Prototype (`mockData.ts` and the stock and equipment pages) | Backend | Rule that requires it |
|---|---|---|
| Two registers: `Equipment` with a quantity and day rate, and `Asset` | One register; one record per physical item | ASSET |
| Asset statuses Active, In Service, Needs Service, Broken, Under Repair; Available, Rented | `available`, `assigned`, `maintenance`, `retired`, with `in_use` shown | ASSET |
| `dayRate`, `clientDayRate`; cost as day rate ÷ 8; a billed rate and margin | Cost per hour or per use; no client price anywhere | ASSET; Financial Integrity |
| A stock item row holds one quantity and one location | A catalogue item with a level per location | STOCK |
| Adding an item with the same name and SKU merges into it and overwrites the cost | Items are never merged; receipts are movements; cost has a history | Audit |
| A deduction larger than the count is dropped without a word | Applied; the level goes negative and alerts | STOCK constraint 6 |
| Deduction at once, from the browser | From approved usage only | Approval |
| Delete stock item, asset, equipment | Discontinue, deactivate, retire | D-05 |
| Location types `warehouse`, `storage` | `depot`, `vehicle`, `site` | STOCK |
| Free-text category | Eight codes | STOCK |
| Roles decide what the screen shows; workers get records holding costs | Own worker types with no money | Invariant 26 |
| A manager adds equipment, or writes stock off, at once | A request the CEO approves | Approval (D-43, D-44) |
| Service dates and status reasons on assets | Maintenance records with notes | ASSET |

---

## 11. COMMIT PLAN

**Before any job starts:** Phases 2 to 4 are built, gated and merged into `backend`, Phases 3 and 4 with their amendments for D-32 to D-42; this document is approved. Every commit passes `npm run check`, `npm run build` and `npm test` on its own branch. The code of Phases 0 to 4 is in `backend`, and this text was compared with it on December 29, 2026. Each job first repeats §11.2's search on the merged `backend` and reports any file it must change and may not. **The Phase 4 amendment job (D-47, D-48: pricing and direct costs) is merged before this phase's first edit of `review_centre`**, which is M2c.

### 11.1 Jobs

| Job | Agent | Branch `agent/<agent>/…` | Files it may change |
|---|---|---|---|
| P | `backend-platform-engineer` | `phase-4a-platform` | `drizzle.config.ts` (add `inventory`) |
| T0b | `backend-test-engineer` | `phase-4a-gate-prep-modules` | Phase 3 and 4 tests under `server/tests/**` |
| T0a | `backend-test-engineer` | `phase-4a-gate-prep-closing` | The same |
| T0 | `backend-test-engineer` | `phase-4a-gate-prep` | The same |
| G1 to G4 | `backend-test-engineer` | `phase-4a-gate-1` … `-4` | `server/tests/**` |
| M1 to M4 | `backend-module-engineer` | `phase-4a-inventory-1` … `-4` | `server/modules/inventory/**` and its migrations; M1 one line in `server/modules/registry.ts`, M2 the `requireArchivedEquipment` flag there; M2c and M3 also `server/modules/review_centre/**` (M3: the port method, its call in the approval and the code `LOCATION_NOT_ALLOWED`); M2c also the `requireUnfinishedAssets` flag in `server/modules/registry.ts` and, in `server/modules/operational/**`, the exported list of `UnfinishedItem` kinds |

The platform needs no new feature.

### 11.2 What earlier tests pin

**Phase 4's.** This phase breaks these unless T0 changes them first.

| Test or list | Why it breaks | Change |
|---|---|---|
| Every row that stores a report line with a fake catalogue and an invented item or asset id (G4-27, 50, 79, 83 to 86 and others found by search) | The new foreign keys: `23503` | **Seed real items and assets** as the owner, by the rules of §9.1. This needs this phase's tables, so T0 comes after M2 and before the foreign keys |
| Every app that builds the Review Centre with no `usageCatalogue` option (the "default" rows) | The port becomes required: start-up refuses | Pass a fake that knows no id |
| G4-27's default-catalogue half | The production default goes | It runs with that fake |
| The Review Centre's registration and registry port tests | A new required port | M3 |
| **Fakes typed `UsageCatalogue`** in the Review Centre's own tests, and its unit tests' part-fakes that approve with `stockLocations` | The port gets `judgeNamedLocations`: they stop compiling or fail, and cannot have it earlier | M3, in the commit that adds the method, answering `null` |
| Gate fakes of the catalogue that approve a report with `stockLocations` (G4-84 and others found by search) | The approval calls `judgeNamedLocations` | T0 gives them the method, answering `null`, in a form that type-checks before and after |
| Any list pinning the Review Centre's refusal codes | `LOCATION_NOT_ALLOWED` is added | T0 narrows to "at least" |
| **The Review Centre's own tests** that store or send lines with invented ids: `review`, `approval`, `api/intake` and `infrastructure/content` (`.db.test.ts`); `content.db.test.ts` also pins the line tables' keys exactly | The new foreign keys | M3, in its own commit: real items and assets, "at least" for the keys |
| Those that use the default factory: `advisory`, `closure`, `issues`, `ports` (`.db.test.ts`) | The port becomes required | M3: a fake that knows no id |
| G4-09 or any exact list of constraints on the report line tables | Two new foreign keys | T0 narrows to "at least" |
| Phase 4 rows that pin the Review Centre's optional ports, its factory options, or Operational's list of `UnfinishedItem` kinds. G4-70 (registry: providers and requirers) and `g4-900-final-lists.test.ts` are the ones to check | A port, an option and a kind are added | T0a, before M2c |
| The review column list (G4-05), grants, triggers | Unchanged | — |

**Phase 3's and earlier.**

| Test or list | Effect |
|---|---|
| `g3-900-closing.test.ts` (G3-10): the registered modules, exactly | M1c registers `inventory`. T0b, before M1c: "at least" |
| The same row builds the Review Centre with no catalogue | M3 requires one. T0: a fake that knows no id |
| `g3-204-closure-cancel.test.ts` (G3-40): `UNFINISHED_KINDS`, exactly | M2c adds `asset_assignment`. T0a: "at least", in order |
| The rest of the Phase 3 gate | None: the functions of §1.5 are Phase 3's own, and this phase only calls them. The new keys into `operational` are on `inventory` tables |
| Phase 2 gate | None: `getUserContexts` is Phase 2's, and its apps register only Identity and Tenant (Phase 2 §9.1; G2-178 names no Inventory) and do not set `requireArchivedEquipment` |
| `server/platform/db/migrate.db.test.ts` | `inventory` must be in `drizzle.config.ts` before the first migration (P) |
| G1-76 | Each new table gets the single-column `company_id` key by custom SQL, in the commit that creates it |
| G1-08, G1-24 | Written within: migration lint; test files import `index.ts` only |
| `entry-points.db.test.ts` | Real processes must start: no subscriber, every required port provided. M1 and M3 confirm |
| `server/modules/tenant/registration.db.test.ts`, G1-03 | Relaxed by Phase 2; confirm |
| `g0-20-26-grants.test.ts` | Its lists are of `audit`, `intelligence` and `drizzle`; unaffected |
| Any test listing every module's audit or event types | Narrow to its own module |
| `.env.example`, environment tests | No new variable |

### 11.3 Order

**The wiring rule.** A required port with no provider, or a provided one with no requirer, stops start-up. So the catalogue port is switched on in **one commit** that changes both modules.

| Step | Commit | Contents | Why it stays green |
|---|---|---|---|
| 0 | P1 `platform: declare the inventory schema` | Job P | A declared, empty schema is allowed |
| **4a.1** | M1a `inventory: domain and access policy` | §4.3, level, location and request rules as pure code, unit tests | New folder |
| | M1b `inventory: stock tables` | T4a-1 to 6 and 14, grants, triggers, company keys | Not registered |
| | T0b (`backend-test-engineer`) | §11.2, the module list | Passes before and after |
| | M1c `inventory: catalogue, locations and movements` | UC4a-01 to 12 and 27 to 29, Q4a-01 to 07, 11 and 15 (no asset table is read); `/stock`; types; registry line | Requires only `userAuthority`; Operational's functions are exported already |
| | G1 | §9.2 | After M1c |
| **4a.2** | M2a `inventory: asset tables` | T4a-7 to 13 | New tables |
| | M2b `inventory: equipment` | UC4a-13 to 21 and 24 to 26, Q4a-08 to 10, 12 to 14; `/assets`; F4a-6, with `requireArchivedEquipment: true` in the real registry | Provider and requirement arrive in one commit; Inventory is registered since M1c |
| | T0a (`backend-test-engineer`) | §11.2, the rows M2c changes | Passes before and after |
| | M2c `inventory, review: equipment on closing` | The token in `review_centre`, in its `optionalPorts`, asked by the closing and its preview; `requireUnfinishedAssets`, on in `server/modules/registry.ts`; the kind `asset_assignment` in Operational's list; F4a-7 | Provider, caller and requirement arrive in one commit |
| | G2 | §9.3 | |
| **4a.3** | T0 | §11.2 | A real seed and a fake catalogue work before and after |
| | M3 `inventory: the usage catalogue port` | F4a-1 to 4 and 8; `review_centre.usageCatalogue` required, `judgeNamedLocations` in it and called by the approval, its default removed from production; the two foreign keys | **Atomic wiring commit** |
| | G3 | §9.4 | |
| **4a.4** | M4 `inventory: approved usage` | UC4a-22, 23, F4a-5, `consumeUsage` off | Nothing is subscribed in production |
| | G4 | §9.5 and the final column, route, type and port lists | |

The factory `createReviewCentreModule({ usageCatalogue })` still switches the requirement off for a test, as it does in Phase 4.

**Merge order:** P1 → M1a, M1b → T0b → M1c → G1 → M2a, M2b → (the Phase 4 amendment job is merged) → T0a → M2c → G2 → T0 → M3 → G3 → M4 → G4 → phase gate and reviews. A gate job may be written while the next module job runs. Nothing is pushed or merged without the PM.

### 11.4 The correction movement: Phase 5 part 5.4

Part 5.4's `backend-module-engineer` job builds §4.16; for this it may change `server/modules/inventory/**` and add **one new** migration, `migrations/NNNN_inventory_correction.sql` (the column also in `server/modules/inventory/infrastructure/schema.ts`). No earlier migration is edited. The column, its grant, checks and key arrive together. Phase 5 §11.2 lists the changes this phase's tests need and which job (T0 or M2) makes each before the commit that would break them.

---

## 12. OPEN QUESTIONS

None is open. "Owner" is a business choice; "PM" is technical, or clear from the documents.

### Decided by the owner (December 30, 2026)

| ID | Question | Decided |
|---|---|---|
| OQ4a-01 | Who may see and set prices, and add items and equipment? (C4a-18) | D-43: the CEO and PMs see prices; PMs add stock items and change unit costs, and the CEO has the list of changes; a PM asks for equipment and its cost |
| OQ4a-02 | A late report naming an item no longer in use, or equipment retired or in repair (C4a-09) | D-46: accepted, with a warning to the reviewer |
| OQ4a-03 | A wrong count | D-44: no count screen; extra stock is a receipt; a PM may ask for a write-off |
| OQ4a-04 | History entries the frozen documents do not name (C4a-19) | D-46: added |
| OQ4a-25 | May a PM see materials and equipment use on other PMs' jobs? | D-46: no |
| OQ4a-26 | May a PM act on goods and equipment on another PM's side? | D-45: not on stock at another PM's site; equipment as §4.3 |

### Decided by the PM

The PM accepted the recommendations for OQ4a-05 to 24.

| ID | Question | Decided |
|---|---|---|
| OQ4a-05 | Dependency direction (C4a-05) | Financial Normalization imports Inventory; events by name. SERVICE_ARCHITECTURE wants amending |
| OQ4a-06 | Where do people's movements live? (C4a-01, 02) | `inventory.stock_movements` |
| OQ4a-07 | Negative levels (C4a-04) | Allowed and shown |
| OQ4a-08 | A transfer or write-off above the count | Refused |
| OQ4a-09 | One open assignment of any kind (C4a-16) | Yes |
| OQ4a-10 | `in_use` computed, and blocking nothing (C4a-10, 11) | Yes |
| OQ4a-11 | Closing a job or archiving a site with things still there | Listed, not blocked, for a site and a cancellation. Closing a job asks the CEO to confirm each assignment: Decided (D-39) |
| OQ4a-12 | A write-off has no job (C4a-03) | Follow STOCK; narrow Phase 0's wording, as OQ3-33 |
| OQ4a-13 | Default depot, one store per site, a van's holder, "above 0" (C4a-06, 07) | §4.5 |
| OQ4a-14 | Subscriber built but off until Phase 5 | Yes (§4.7) |
| OQ4a-15 | May a discontinued item come back? | No. A new item |
| OQ4a-16 | Maintenance ends the assignment | Yes |
| OQ4a-17 | New functions from Phases 2 and 3 | Given (Phase 2 §4.10; Phase 3 v0.7) |
| OQ4a-18 | Changes to Phase 4 | Given (Phase 4 v0.6, v0.7); `judgeNamedLocations` in job M3 |
| OQ4a-19 | Stock effect of a void or adjustment (C4a-20) | Phase 5 §4.8, specified in §4.16 (D-51) |
| OQ4a-20 | Show the price and location used at approval | Yes: `applied` (Phase 4 v0.7) |
| OQ4a-21 | One price-change list or two | Two; purchase costs left out |
| OQ4a-22 | `listJobIdsBySite`, unused | Phase 3 removed it (v0.7.1) |
| OQ4a-23 | Where a PM creates stores, and moves stock | Own sites; moving stock is D-45 |
| OQ4a-24 | Maintenance ends an assignment the PM could not otherwise end | Allowed, audited; completion then needs a scope covering the ended assignment (§4.3) |

### Notes; nothing to decide

- Stock counts go down only when a report is approved, and approval starts with the money records (Phase 5). **Make the opening stock count after that, in this order:** approve or reject every waiting report; wait until the counts have changed; then, for each item and place, enter as a receipt the figure counted **minus** the figure shown (shown −5, counted 20: enter 25), with a note. Where the count is less than shown, write the difference off. A report arriving later for work done before the count takes its goods off again; enter them back.
- Approving a report never fails because a count is wrong. The count goes below zero and it is shown.
- A report approved late is priced at the price on the day of approval, as the frozen documents say.
- A write-off belongs to no job, because goods missing from a store were not used on one. It is a loss of the company, recorded with who, when and why, and it appears in no job's cost.
- A PM could still hide missing goods by moving them to a van on paper, even a made-up one, or by entering a receipt that never happened. Every such entry has their name, and the CEO can list them.
- A PM could raise a unit cost and then approve a report on their own job, or lower one before a write-off. Nobody is asked first; the CEO has the list of price changes, and a write-off shows the price used.
- Closing a job shows the equipment still assigned to it, and the CEO confirms each piece. It is not marked returned by that: it is listed until someone says it is back.
