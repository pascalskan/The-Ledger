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
