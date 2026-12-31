# THE LEDGER — BACKEND DOMAIN ARCHITECTURE

Version: 2.6
Status: AUTHORITATIVE
Date: June 4, 2026
Authority: Backend Architecture Refinement Pass

---

## CHANGE LOG

| Version | Date | Changes |
|---|---|---|
| 1.0 | June 4, 2026 | Initial architecture definition — 9 bounded contexts |
| 2.0 | June 4, 2026 | Refinement pass: Tenant Context extracted from Identity; Financial Intelligence Context added; Notification Centre promoted to defined sub-domain; total 11 bounded contexts |
| 2.1 | October 20, 2026 | Reconciliation pass: produced-event lists aligned with the event catalogue (per-type withdrawal events, correction events, sync retry, workflow blocked, governance, scheduler, report viewed) |
| 2.2 | October 20, 2026 | Owner-approved decisions applied (BACKEND_OPEN_DECISIONS.md, October 20, 2026): worker outcome notices (D-01), job closure via the Review Centre (D-06), portal conversations and job milestones/deliverables (D-08) |
| 2.3 | October 20, 2026 | Financial Normalization runs inside the approval transaction instead of consuming approval events (D-17) |
| 2.4 | December 26, 2026 | Phase 2 approved: the provisioning script creates the first CEO, not a subscriber; three Identity events added |
| 2.5 | December 28, 2026 | The owner's Phase 4 answers (D-32 to D-42): late costs, corrections on top, what closing confirms |
| 2.6 | December 31, 2026 | How the accounting queue is filled, and what a financial control may do (D-53) |

---

## PURPOSE

This document defines the bounded contexts, context ownership, context boundaries, domain event boundaries, aggregate ownership, and source-of-truth ownership for The Ledger backend.

All decisions derive from the frozen domain model (docs/domain/) and the canonical platform doctrine (docs/ai-context/LEDGER_CANONICAL_CONTEXT.md).

---

## BOUNDED CONTEXTS

The Ledger backend is organised into eleven bounded contexts. Each context owns its aggregates, enforces its invariants, and communicates with other contexts exclusively through domain events or well-defined API contracts.

---

### 1. Tenant Context

**Owns:**
- Company
- Subscription
- Plan
- TenantConfiguration
- TenantMetadata
- TenantLifecycle record

**Responsibilities:**
- Own the fundamental unit of tenancy: the Company
- Manage tenant provisioning lifecycle (active → suspended → terminated)
- Own subscription and plan details (feature flags, limits, tier)
- Own tenant-level configuration (default currency, notification preferences, feature toggles)
- Provide `TenantContext` to all other contexts (company_id, plan, configuration)
- Enforce: demo company data never mixes with real company data (Domain Invariant #24)

**Source of Truth for:** What tenants exist, their lifecycle state, their configuration, and their plan

**Produces Events:**
- `TenantProvisioned`
- `TenantSuspended`
- `TenantReactivated`
- `TenantTerminated`
- `TenantConfigurationUpdated`
- `TenantPlanChanged`

**Consumes Events:** None (authoritative source for tenancy)

**Rationale for extraction from Identity:**
Company (Tenant) has a distinct lifecycle (active/suspended/terminated), subscription model, plan tier, and configuration that have nothing to do with authentication. Identity's single responsibility is: who is the user and what are they allowed to do. Tenant's responsibility is: which business entity does this user belong to, and what is that entity's operational state. These are separate concerns that will grow independently (subscription management, billing, plan enforcement) without polluting the authentication domain.

---

### 2. Identity & Access Context

**Owns:**
- User (CEO, PM, Worker)
- Role
- Permission
- Session
- Refresh Token

**Responsibilities:**
- Authenticate all primary platform users (CEO, PM, Worker)
- Issue JWT access tokens and refresh tokens
- Resolve role and permission for every inbound request
- Enforce RBAC rules across the platform
- Provide `UserContext` to all other contexts (user_id, role, company_id)

**Source of Truth for:** Who may act, under what role, within which tenant

**Produces Events:**
- `UserCreated`
- `UserRoleChanged`
- `UserDeactivated`
- `UserReactivated`
- `TwoFactorChanged`
- `PasswordLinkRequested`
- `SessionStarted`
- `SessionRevoked`

**Consumes Events:**
- `TenantSuspended` (from Tenant) — to revoke all active sessions for the tenant

**Isolated from:** Financial data, operational data, audit records, tenant business configuration

---

### 3. Operational Core Context

**Owns:**
- Job (aggregate root)
- Site
- Client
- Shift
- Worker Profile
- PM Profile
- Worker Assignment
- Scheduling Record
- Job Milestone and Job Deliverable (shown to clients only through portal projections — D-08)

**Responsibilities:**
- Manage the Client → Site → Job hierarchy
- Control job lifecycle (draft → scheduled → active → pending_closure → closed / cancelled)
- Manage shift start/end lifecycle
- Enforce worker assignment and scheduling conflict detection
- Enforce: closed jobs accept no new submissions, with two exceptions: hours that arrive late are held for the CEO (D-27), and late costs wait in the Review Centre (D-35)
- Enforce: job cannot close financially with pending submissions (checked by the Review Centre's `ConfirmJobFinancialClosure` use case under a job row lock — D-06), nor with an unacknowledged safety or critical problem, nor before everything else unfinished is confirmed (D-39, D-40)

**Source of Truth for:** Operational reality — what jobs exist, who is assigned, what sites exist, what clients exist

**Produces Events:**
- `JobCreated`, `JobActivated`, `JobClosed`, `JobCancelled`, `JobPendingClosure`
- `ShiftStarted`, `ShiftEnded`
- `WorkerAssignedToJob`, `WorkerRemovedFromJob`
- `SchedulingConflictDetected`, `SchedulingConflictOverridden`
- `SiteCreated`, `SiteStatusChanged`, `SiteArchived`
- `ClientCreated`

**Consumes Events:** None. Financial closure (`pending_closure → closed`, CEO only) is confirmed by the Review Centre's `ConfirmJobFinancialClosure` use case, which calls this context's public `transitionJobStatus()` in the same transaction (D-06).

---

### 4. Submission & Review Context

**Owns:**
- TimesheetSubmission
- ReportSubmission
- ExpenseSubmission
- IssueLog
- Rejection Record
- Resubmission Reference
- Correction on top of a decided item (D-36)

**Responsibilities:**
- Accept all worker submissions (timesheet, report, expense, issue)
- Place submissions into pending_review state
- Route submissions to PM or CEO based on approval authority model
- Enforce rejection doctrine: mandatory reason, immutable after rejection, permanent retention
- Produce correction submission with `rejected_submission_ref`
- Keep corrections on top of decided items: append-only, moving no money and changing no decision (D-36)
- Enforce: automation may never approve
- Enforce: withdrawal only before reviewer opens

**Source of Truth for:** Pending operational events awaiting financial reality

**Produces Events:**
- `TimesheetSubmitted`, `TimesheetApproved`, `TimesheetRejected`, `TimesheetResubmitted`
- `ReportSubmitted`, `ReportApproved`, `ReportRejected`, `ReportResubmitted`
- `ExpenseSubmitted`, `ExpenseApproved`, `ExpenseRejected`, `ExpenseResubmitted`
- `IssueSubmitted`, `IssueAcknowledged`, `IssueInProgress`, `IssueResolved`, `IssueClosed`
- `TimesheetWithdrawn`, `ReportWithdrawn`, `ExpenseWithdrawn`
- `SubmissionCorrected`

**Consumes Events:**
- `JobClosed` (from Operational Core) — to close correction windows

---

### 5. Financial Normalization Context

**Owns:**
- TimesheetEntry
- ExpenseEntry
- InventoryMutation
- EquipmentUsageRecord
- InvoiceLineItem
- PayrollRecord
- Void Record
- Adjustment Record

**Responsibilities:**
- Transform approved operational events into normalized financial records
- Enforce: no financial record without approval reference (`approved_by`, `approved_at`)
- Enforce: financial records are immutable after creation (only `status` may change)
- Enforce: corrections are append-only (Void Record, Adjustment Record)
- Enforce: job attribution is mandatory on all records
- Enforce: unit cost and classification frozen at approval time
- Aggregate Job Mini-Ledger values (labour, expense, material and equipment cost, recharged expenses); revenue and margin wait for D-07
- Create the invoice line of a billable expense (`pending_inclusion`); the rest of its lifecycle waits for D-07

**Source of Truth for:** Financial reality — what has been approved and normalized

**Produces Events:**
- `TimesheetEntryCreated`
- `ExpenseEntryCreated`
- `InventoryMutationCreated`
- `EquipmentUsageRecorded`
- `InvoiceLineItemCreated`
- `VoidRecordCreated`
- `AdjustmentRecordCreated`
- `PayrollRecordContributed`
- `CorrectionRequestCreated`
- `CorrectionApproved`
- `CorrectionRejected`

**Consumes Events:** None for record creation. Financial records are created inside the Review Centre's approval transaction, through the approval-effects port this context implements (D-17).

---

### 6. Financial Intelligence Context

**Owns:**
- MarginSnapshot
- ForecastRecord
- ExposureRecord
- FinancialKPISnapshot
- PortfolioInsight
- FinancialExplorerView (read model)

**Responsibilities:**
- Aggregate approved financial records into advisory intelligence
- Compute job-level and portfolio-level margin analysis
- Compute exposure analysis (approved costs vs. projected revenue)
- Produce financial forecasts (clearly labelled as advisory projections)
- Maintain financial KPI snapshots (labour cost ratio, expense ratio, revenue per job, gross margin)
- Maintain Financial Explorer read models for CEO navigation
- Enforce: all outputs are advisory and informational only
- Enforce: Financial Intelligence never creates, modifies, or approves financial records
- Enforce: forecasts are always labelled "Advisory Projection — Not Financial Advice"

**Source of Truth for:** Advisory financial analysis and projections (informational layer over Financial Normalization)

**Produces Events:**
- `MarginSnapshotComputed`
- `ForecastUpdated`
- `ExposureAlertTriggered` (when exposure exceeds threshold)
- `FinancialKPISnapshotRefreshed`

**Consumes Events:**
- `TimesheetEntryCreated`, `ExpenseEntryCreated`, `InventoryMutationCreated`, `EquipmentUsageRecorded`, `InvoiceLineItemCreated`, `VoidRecordCreated`, `AdjustmentRecordCreated` (from Financial Normalization) — to update intelligence models
- `JobClosed` (from Operational Core) — to finalise job-level profitability analysis

**Rationale:**
Financial Normalization transforms operational events into financial records — this is a write concern. Financial Intelligence analyses those records to produce advisory insights — this is a read/analysis concern. Combining them in a single context would conflate two very different responsibilities. The Financial Explorer, Margin Intelligence, Exposure Tracking, Forecasting, and Profitability Analysis capabilities in the platform frontend each require dedicated analytical models that are derived from but separate from the normalized financial records.

**Never to be confused with:**
- Financial Normalization (transforms; creates records) — Financial Intelligence only reads from it
- Reporting (produces distributable artifacts) — Financial Intelligence produces live advisory views, not reports

---

### 7. Inventory & Asset Context

**Owns:**
- Stock Item (catalogue)
- Stock Location
- Stock Level
- Asset
- Asset Assignment

**Responsibilities:**
- Maintain stock catalogue (items, units, unit cost)
- Track stock levels per item per location via InventoryMutation
- Process stock replenishment, transfer, and write-off
- Maintain asset register (lifecycle: available → assigned → in_use → maintenance → retired)
- Enforce asset assignment exclusivity (one active job at a time)
- Enforce asset retirement as terminal

**Source of Truth for:** Physical resources — what stock exists, where it is, what assets exist, where they are assigned

**Produces Events:**
- `StockLevelUpdated`, `StockLowAlertTriggered`
- `StockReplenishmentRecorded`, `StockWriteOffApproved`
- `AssetCreated`, `AssetAssigned`, `AssetAssignmentEnded`, `AssetRetired`
- `AssetMaintenanceStarted`, `AssetMaintenanceCompleted`

**Consumes Events:**
- `InventoryMutationCreated` (from Financial Normalization) — to update stock levels
- `EquipmentUsageRecorded` (from Financial Normalization) — to update asset usage history
- `VoidRecordCreated`, `AdjustmentRecordCreated` (from Financial Normalization) — to put stock levels and usage history in line with a correction

---

### 8. Client Portal Context

**Owns:**
- Client Portal Account
- Client Portal Session
- Document Share Record
- Client Request
- Conversation Thread and Conversation Message (D-08; not built for now, D-59)

**Responsibilities:**
- Provision and manage client portal accounts (CEO-only)
- Authenticate portal users (separate credential model from Identity Context)
- Enforce client data visibility rules: own sites and jobs only
- Process client request submissions and route to PM
- Enforce: access notes never visible to portal users
- Enforce: documents shared explicitly (no automatic exposure)
- Enforce: document share revocation is a status change (`active → revoked`), audited, never a delete (D-08)
- Enforce: client requests never enter Review Centre

**Source of Truth for:** Client-facing access state and client-initiated requests

**Produces Events:**
- `ClientPortalProvisioned`, `ClientPortalDeactivated`
- `ClientPortalLogin`
- `ClientRequestSubmitted`, `ClientRequestAcknowledged`, `ClientRequestDeclined`
- `ClientRequestJobCreated`
- `DocumentSharedWithClient`

**Consumes Events:**
- `JobCreated`, `JobClosed` (from Operational Core) — to update portal visibility

---

### 9. Accounting Integration Context

**Owns:**
- Accounting Provider Configuration
- Sync Record
- Reconciliation Record
- Exception Record
- Financial Control Record

**Responsibilities:**
- Manage accounting provider connections (QuickBooks, Xero, FreshBooks, Zoho)
- Execute sync of approved financial records to downstream providers
- Enforce sync lifecycle: Pending → Syncing → Synced | Failed → Retry
- Run reconciliation against downstream provider data (this and the next two: built with the first real accounting system, D-52)
- Surface exceptions with traceable source events
- Manage financial controls (accept a difference, or leave an item out of the comparison; never a change to an approved record, D-53)
- Enforce: sync never creates or modifies financial records in The Ledger
- Enforce: accounting systems are downstream consumers only

**Source of Truth for:** Sync state — what has been exported to accounting systems; what reconciliation discrepancies exist

**Produces Events:**
- `AccountingSyncRequested`, `AccountingSyncSucceeded`, `AccountingSyncFailed`, `AccountingSyncRetryQueued`
- Later, built with the first real accounting system, D-52: `ReconciliationRunCompleted`, `ReconciliationExceptionDetected`
- `ExceptionResolved`, `ExceptionRejected`
- `FinancialControlApproved`, `FinancialControlRejected` (the last three lines together)

**Consumes Events:** none. It fills its queue by checking the approved records at short intervals (D-53).

---

### 10. Intelligence & Automation Context

**Owns:**
- Automation Rule
- Automation Schedule
- Automation Governance Record
- Workflow Definition
- Workflow Execution Record
- Activity Feed Event
- Event Bus Record

**Sub-domain: Notification Centre** (formally defined below)

**Responsibilities:**
- Evaluate automation rules against platform events (read-only evaluation)
- Execute scheduled evaluations and queued actions (never approve, never create financial records)
- Enforce governance over automation rules (CEO-managed risk levels)
- Coordinate cross-module workflow orchestration (escalation, notification, assignment)
- Publish events to Activity Feed
- Enforce all forbidden actions at engine level

**Source of Truth for:** Automation state and platform event history (informational)

**Produces Events:**
- `AutomationTriggered`, `AutomationExecutionAudited`
- `WorkflowStarted`, `WorkflowCompleted`, `WorkflowFailed`, `WorkflowBlocked`
- `GovernanceStatusChanged`, `ScheduledEvaluationTriggered`
- `ActivityFeedEventPublished`

**Consumes Events:** All domain events from all contexts (for evaluation, activity feed population)

---

#### Notification Centre Sub-Domain

**Formally defined as a sub-domain of Intelligence & Automation.** The Notification Centre has sufficient complexity to warrant explicit architectural definition with its own schema, API surface, lifecycle, and delivery model. It may be extracted to an independent bounded context in a future architecture revision if delivery channel complexity or notification volume warrants it.

**Owns:**
- NotificationRecord
- NotificationDeliveryRecord
- NotificationPreference

**Notification Lifecycle:**
```
created (unread) → read → dismissed (terminal)
created (unread) → dismissed (terminal, without reading)
```

**Notification Types:**

| Type | Trigger Source | Recipients |
|---|---|---|
| `review_required` | TimesheetSubmitted, ReportSubmitted, ExpenseSubmitted | PM (own jobs), CEO |
| `review_approved` | TimesheetApproved, ReportApproved, ExpenseApproved | Submitting worker |
| `review_rejected` | TimesheetRejected, ReportRejected, ExpenseRejected | Submitting worker |
| `sync_failed` | AccountingSyncFailed | CEO |
| `sync_succeeded` | AccountingSyncSucceeded | CEO (optional, configurable) |
| `governance_action` | GovernanceStatusChanged | CEO |
| `automation_alert` | AutomationTriggered (high/critical risk) | CEO |
| `financial_alert` | ExposureAlertTriggered, ReconciliationExceptionDetected | CEO |
| `client_portal_event` | ClientRequestSubmitted | PM (relevant job), CEO |
| `scheduling_conflict` | SchedulingConflictDetected | PM (relevant job), CEO |
| `stock_alert` | StockLowAlertTriggered | PM (relevant job), CEO |

**Notification RBAC:**
- CEO: all notification types, all jobs
- PM: notifications scoped to assigned jobs only
- Worker: own submission outcome notices only — `review_approved` / `review_rejected` for their own submissions, carrying submission type, job name, outcome and (for rejections) the reason; never amounts or other financial values; no Notification Centre access (D-01)
- Client Portal User: no notification access

**Delivery Channels (v1):** In-platform only (Notification Centre inbox)
**Delivery Channels (future):** Email, mobile push

**Produces Events (within Intelligence sub-domain):**
- `NotificationCreated`
- `NotificationRead`
- `NotificationDismissed`
- `NotificationDelivered` (for each delivery channel)

**Doctrine:**
- Notifications are informational only — they never create financial mutations
- Notifications never approve submissions
- Notifications never bypass approval workflows
- Notification interactions generate immutable audit records
- Deep links navigate to source pages only — they never execute actions

---

### 11. Reporting & Analytics Context

**Owns:**
- Report Definition
- Generated Report
- Export Record
- Distribution Record
- Operational Analytics Snapshot

**Responsibilities:**
- Generate executive, governance, financial, and operational reports
- Export reports as PDF/board-pack artifacts
- Distribute exports (email, portal, download)
- Produce operational health scores across 5 dimensions (workflow, automation, governance, operational, financial operations)
- Surface operational analytics and trends
- Enforce: reports are read-only; exports are read-only derivatives
- Enforce: no report, export, or analytics action approves, modifies, or creates financial records

**Note on Analytics Division:**
Operational/governance/workflow analytics live here. Financial analytics (margin, exposure, profitability forecasts) live in the Financial Intelligence Context (Context 6). The 5-dimension health scoring model in this context covers operational dimensions, not financial profitability analysis.

**Source of Truth for:** Report and export state (informational artifacts); operational health scoring

**Produces Events:**
- `ReportGenerated`, `ReportViewed`, `ReportArchived`
- `ExportGenerated`, `ExportDownloaded`, `ExportArchived`
- `DistributionCreated`, `DistributionDelivered`, `DistributionFailed`

**Consumes Events:** All contexts (for aggregating KPIs and report data)

---

## CONTEXT MAP

```
Tenant Context
  ├── authoritative source for company existence and configuration
  └── the provisioning script creates the company and, through Identity, its first CEO in one transaction

Identity & Access Context
  ├── provides UserContext (user_id, role, company_id) to all other contexts
  └── consumes TenantSuspended and TenantTerminated → revokes all sessions

Operational Core Context
  ├── Client → Site → Job hierarchy (authoritative)
  ├── Shift lifecycle (owned here)
  └── publishes → Review Centre, Intelligence, Client Portal

Submission & Review Context
  ├── all worker submissions live here (pre-approval)
  ├── receives from → Operational Core (job/shift context)
  └── publishes approved events → Financial Normalization, Intelligence (notifications)

Financial Normalization Context
  ├── all financial records live here (post-approval)
  ├── receives from → Review Centre (approval-effects port, same transaction — D-17)
  ├── read by → Accounting Integration (its repeated check, D-53)
  └── publishes to → Financial Intelligence, Intelligence, Reporting

Financial Intelligence Context
  ├── advisory analysis layer over Financial Normalization
  ├── reads from → Financial Normalization (financial records), Operational Core (job context)
  ├── never writes to → any operational or financial context
  └── publishes advisory insights → Intelligence (alerts), Reporting (financial KPIs)

Inventory & Asset Context
  ├── physical resources (stock, assets)
  ├── receives from → Financial Normalization (mutation events)
  └── publishes to → Intelligence (low stock alerts, asset events)

Client Portal Context
  ├── client-facing access layer (separate auth from Identity)
  ├── reads from → Operational Core (job/site data)
  └── publishes requests → Operational Core (client requests)

Accounting Integration Context
  ├── downstream sync layer
  ├── reads from → Financial Normalization (approved records)
  └── publishes sync/reconciliation events → Intelligence (notifications, activity)

Intelligence & Automation Context (incl. Notification Centre sub-domain)
  ├── consumes events from all contexts
  ├── Notification Centre routes events to user inboxes (advisory only)
  ├── never produces financial mutations
  └── publishes notifications, activity, workflow events

Reporting & Analytics Context
  ├── reads from all contexts (aggregate data)
  ├── reads from Financial Intelligence (financial KPIs for reports)
  ├── never produces financial mutations
  └── produces informational report/export artifacts
```

---

## AGGREGATE OWNERSHIP

| Aggregate Root | Owning Context | Key Invariants Enforced |
|---|---|---|
| Company | **Tenant** | Tenant isolation, lifecycle state |
| TenantConfiguration | **Tenant** | Plan-based feature flags |
| User | Identity & Access | Role assignment, RBAC |
| Job | Operational Core | Lifecycle, attribution, closure rules |
| Site | Operational Core | Client hierarchy, archive irreversibility |
| Client | Operational Core | Structural parent of Sites |
| Shift | Operational Core | Single active shift per worker |
| WorkerProfile | Operational Core | Classification owned here |
| TimesheetSubmission | Submission & Review | Rejection doctrine |
| ReportSubmission | Submission & Review | All-or-nothing approval |
| ExpenseSubmission | Submission & Review | Approval authority thresholds |
| IssueLog | Submission & Review | Operational communication only |
| TimesheetEntry | Financial Normalization | Immutability, approval reference |
| ExpenseEntry | Financial Normalization | Immutability, approval reference |
| InventoryMutation | Financial Normalization | Immutability, job attribution |
| EquipmentUsageRecord | Financial Normalization | Immutability, job attribution |
| VoidRecord | Financial Normalization | CEO-only, append-only |
| AdjustmentRecord | Financial Normalization | CEO-only, append-only |
| MarginSnapshot | **Financial Intelligence** | Advisory only, never modifies financial records |
| ForecastRecord | **Financial Intelligence** | Advisory projection, clearly labelled |
| ExposureRecord | **Financial Intelligence** | Advisory only |
| StockItem | Inventory & Asset | Catalogue master |
| StockLevel | Inventory & Asset | Per-item per-location |
| Asset | Inventory & Asset | Assignment exclusivity, retirement terminal |
| ClientPortalAccount | Client Portal | CEO-provisioned only |
| ClientRequest | Client Portal | Never enters Review Centre |
| AccountingProvider | Accounting Integration | Downstream only |
| SyncRecord | Accounting Integration | Sync lifecycle |
| AutomationRule | Intelligence & Automation | Forbidden actions blocked |
| Workflow | Intelligence & Automation | Approval doctrine preserved |
| NotificationRecord | Intelligence & Automation (Notification sub-domain) | Informational only |
| GeneratedReport | Reporting & Analytics | Read-only artifact |

---

## SOURCE-OF-TRUTH OWNERSHIP

| Truth Domain | Owning Context |
|---|---|
| What tenants exist and their lifecycle state | **Tenant** |
| Tenant configuration and plan | **Tenant** |
| Who is authenticated and what role they hold | Identity & Access |
| What clients, sites, and jobs exist | Operational Core |
| What workers are assigned and scheduled | Operational Core |
| What submissions are pending review | Submission & Review |
| What has been financially approved and normalized | Financial Normalization |
| Advisory financial analysis and projections | **Financial Intelligence** |
| What stock exists and at what levels | Inventory & Asset |
| What assets exist and where they are assigned | Inventory & Asset |
| What has been exported to accounting systems | Accounting Integration |
| What reconciliation discrepancies exist | Accounting Integration |
| What notification records exist and their state | Intelligence & Automation (Notification sub-domain) |
| What automation rules and workflows are configured | Intelligence & Automation |
| What platform events have occurred | Intelligence & Automation |
| What reports and exports exist | Reporting & Analytics |

---

## DOMAIN DEPENDENCY DIRECTION

```
Reporting & Analytics
  └── reads from all (no writes to operational contexts)

Intelligence & Automation (incl. Notification Centre)
  └── reads from all, writes only to own context (notification, activity, audit)

Financial Intelligence
  └── reads from Financial Normalization and Operational Core; writes only to own context

Accounting Integration
  └── reads from Financial Normalization; never writes to it

Financial Normalization
  └── implements Submission & Review's approval-effects port (D-17)

Inventory & Asset
  └── reads mutation events from Financial Normalization

Submission & Review
  └── reads job/shift context from Operational Core

Client Portal
  └── reads from Operational Core; publishes requests back

Operational Core
  └── reads identity/user context from Identity & Access
  └── reads tenant context from Tenant

Identity & Access
  └── consumes TenantSuspended and TenantTerminated from Tenant; otherwise independent

Tenant
  └── authoritative source; reads nothing from other contexts
```

The dependency direction is strictly: Tenant → Identity → Operational → Review → Financial → (Intelligence reads all). No financial context writes back to operational contexts. No intelligence context writes to financial contexts. Financial Intelligence is a read-only analytical layer over Financial Normalization.
