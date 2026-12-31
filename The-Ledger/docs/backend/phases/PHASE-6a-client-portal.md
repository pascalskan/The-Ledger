# THE LEDGER — PHASE 6a SPECIFICATION: CLIENT PORTAL MODULE

Version: 0.1 — December 31, 2026
Status: DRAFT for the owner. Nothing is built before the questions of §12 are answered and the plan is approved
Author: backend architect
Branch: `agent/backend-architect/phase-6a-spec`, cut from `backend` at `16cbd565`
Depends on: Phases 0 to 5 and 6.1 to 6.3, built and tested. Next free migration: 0071.

**Who is who.** "CEO" and "manager" (PM) are people at the company that uses The Ledger. A "client" is that company's customer; a "portal user" is the person signing in for a client. "The owner" owns The Ledger.

---

## 1. SCOPE

### 1.1 Parts

Each part is built, reviewed and gated on its own.

| Part | Contents | If left for later |
|---|---|---|
| 6a.1 | Platform amendments (§4.1), portal accounts, sign-in, sessions, sites, jobs, crew, milestones, deliverables, dashboard | Cannot be |
| 6a.2 | Client requests | Clients keep ringing and writing |
| 6a.3 | Sharing approved reports (text, then photos) | No documents in the portal |
| 6a.3u | Uploading certificates, method statements and risk assessments, then sharing them | Little loss at first; document requests are answered outside the portal |
| 6a.4 | Conversations | **Least loss**: a general enquiry does the same job |

Order: 6a.1 first; 6a.2 and 6a.3 in either order; 6a.3u after 6a.3; 6a.4 last.

### 1.2 Excluded

- **Money** (D-07, D-58): no invoice, payment, quote, variation or credit note, and no amount in any portal answer. The portal's Invoices section says "Not available yet". The dashboard has no money line.
- **Notifications** (Phase 7): nothing is sent or pushed about requests, messages or documents. The portal's Notifications section says "Not available yet". Events are recorded for Phase 7.
- Client file upload, more than one account for a client, permissions inside a client, MFA and single sign-on (frozen: deferred), signing in as a client by staff (forbidden).
- Screens (Track F).

### 1.3 Roadmap gate

(a) Invariant 25: a portal user sees only their own client's sites and jobs. (b) Invariant 27: access notes never appear. (c) A portal token never works on `/api/v1`, a staff token never on `/portal/v1`. (d) No portal answer has a field outside §4.4.

### 1.4 What is usable when

| Needs | Until then |
|---|---|
| The Resend e-mail transport of D-57 (decided, **not in this tree**: `start-api.ts` and `start-worker.ts` pass the no-provider transport) | Nobody, staff or client, can get a link, so no portal user can sign in |
| zod 4 upgrade (CURRENT_DEVELOPMENT_STATE: before sign-in is exposed) | Sign-in is not opened to the internet |
| A production file store (Phase 9; `default-storage.ts` refuses in production) | 6a.3 photos and 6a.3u work only in development |
| Phase 9 lock-out fix (roadmap) | Someone who knows an address can keep its owner from signing in, client or staff |

---

## 2. SOURCES

Used: the canonical context; `CLIENT_PORTAL_DOMAIN` 1.1 and `CLIENT_REQUEST_DOMAIN` 1.0 (frozen); the client-visibility parts of the Report, Job, Site, Issue and Rejection domains and `DOMAIN_MODEL_SUMMARY` invariants 25 and 27; the architecture documents' portal parts; D-07, D-08, D-18 to D-29, D-34, D-38, D-52 to D-58; Phases 0, 2, 3 (§1.5 obligations to 6a) and 4 (§4.16a).

### 2.1 What the merged code does (checked)

| Fact | Where |
|---|---|
| Portal tokens are signed and verified, carry `sub`, `company_id`, `client_id`, `role` and **no `sid`**; the company's status is checked, the account never is | `platform/auth/jwt.ts`, `tenant-context.ts` (`createPortalAuth`) |
| `deps.auth` and `deps.email` are for `identity` only. `auth` signs **staff** tokens, makes staff contexts and opens two-factor secrets | `platform/registry/capabilities.ts` |
| E-mail has four message kinds with fixed staff paths; no daily count | `capabilities.ts`, `email-capability.ts` |
| The refresh cookie's name and path are fixed to `/api/v1/auth/refresh` | `platform/http/refresh-cookie.ts` |
| D-55's five-second tolerance for `iat` is **not built** | `jwt.ts` |
| Milestones and deliverables **exist** (tables, rules, staff routes), without internal notes; removed rows are marked, not deleted | migrations 0027 to 0030, `operational/domain/job-items.ts` |
| A client is `active` or `inactive`; there is no archived client | `operational` `clients_status_check` |
| A job has one `description` and no `source_request_id`; a user has one `display_name` | `operational` and `identity` schemas |
| Stored files are receipts and report, observation and issue photos only. No certificate, method statement or job document can be uploaded | `review.files` |
| `operational` exports no client, site list, job list, crew or job-item read; `review_centre` exports no report or file read | each `index.ts` |
| A download link lasts 15 minutes and works for whoever holds it | `platform/files/signed-url.ts`, `keys.ts` |
| One password queue serves every caller; the API reads no client address | `platform/auth/passwords.ts`, `http/app.ts` |

### 2.2 Where sources disagree

| ID | Conflict | Ruling |
|---|---|---|
| C6a-01 | Canonical "15 portal audit types" omits the frozen `client_portal_deactivated` and `client_request_submitted`, and has `client_created_request` for the same act as the latter | The union, with one type for submission: `client_request_submitted` (§8). Money types are registered by the phase that builds those pages |
| C6a-02 | Portal documents give one 15-minute token and nothing to renew or end it; Phase 2 has rotating refresh, revocable sessions and a per-request check | Phase 2's rules (§4.2). The canonical doctrine of human control needs access that can be ended at once |
| C6a-03 | Auth document claim `portal_id`; code `sub` | `sub` (Phase 0 §4.3) |
| C6a-04 | Frozen "temporary password or invitation link"; Phase 2: nobody types another person's password | Link only |
| C6a-05 | Frozen: PM sees requests "for jobs they are assigned to"; D-25: a PM sees every client, site, job and worker | Frozen stands for requests and conversations: D-25 does not list them (§5.3) |
| C6a-06 | D-28: a PM has CEO rights on own clients; frozen and roadmap: only the CEO provisions and deactivates | CEO only. A PM can still switch an own client to `inactive`, which closes the portal (§4.3, question 4) |
| C6a-07 | Frozen "a new job carries `source_request_id`"; `operational` cannot import `portal` and has no column | A link record in `portal`, made by a person (§5 UC6a-15). Same chain, no change to jobs |
| C6a-08 | Frozen: resolved becomes `closed` "automatically after 7 days"; no automation may act on requests | Worked out when read, as `issueStatusAt` does; no task writes it. A person may close earlier |
| C6a-09 | Frozen list of audit types has `client_request_escalated`; escalation is worked out when read | Nothing writes it in 6a. Phase 7 writes it when it tells the CEO |
| C6a-10 | Infrastructure document "portal-scoped signed URLs"; a link already issued outlives a revocation | Portal links last 60 seconds (PA6a-10) |
| C6a-11 | Prototype: several accounts per client, per-account permissions, "Pending" | Frozen: one account per client, no permissions |
| C6a-12 | Prototype: money pages, a Messages section, job timeline, drawing and ZIP documents, restore of a revoked share, routing and escalation shown to the client, "not found" messages that differ | The frozen documents and §10 |
| C6a-13 | Frozen crew "first name + role"; the backend has neither a first name nor a client-safe role (Phase 3 §1.5) | Staff enter both (§3, `staff_client_names`). Nothing is split or guessed |
| C6a-14 | Brief: "milestones and deliverables do not exist in Operational yet"; they do | Shown in 6a.1. Cost: one public read and two entries in the field table |

**Proposed wording changes (not made).** Portal domain: sign-in is by invitation link; a session may be renewed for up to 30 days; "switched off" (`inactive`) client closes the portal; the audit list adds the types of §8. Request domain: the chain to a job is a link record; `closed` after 7 days is read, not written. API architecture: add the staff namespace `/api/v1/client-portal`. Canonical context: 15 portal types become the list of §8. Auth document: claim `sub`, plus `sid`.

---

## 3. DATA MODEL

New schema `portal`, in `drizzle.config.ts` `schemaFilter`. Every table but `sign_in_attempts` has `company_id uuid NOT NULL` referencing `tenant.companies`, a primary key starting with it, and composite foreign keys inside `portal`. Keys to `operational` and `identity` rows are composite and `ON DELETE RESTRICT`. Times are `timestamptz`. Text rules (trimmed, no control characters) are Operational's. No row is ever deleted by the application: **no role has `DELETE` or `TRUNCATE`**.

### 3.1 Accounts and sign-in (copies of Identity's tables, in their own store)

| Table | Columns | Keys, checks |
|---|---|---|
| `accounts` | `account_id`, `client_id`, `email` (≤254, normalised as Identity does), `contact_name` (1–100), `status` (`invited`, `active`, `deactivated`), `all_sites boolean` (default true), `link_sent_at?`, `last_login_at?`, `deactivated_at?`, `deactivated_by?`, `created_by`, `created_at`, `updated_at` | Unique `(company_id, client_id)`: one account per client, reactivated, never replaced. Unique `email` across the table. FK client. `status='deactivated'` iff `deactivated_at` and `deactivated_by` set |
| `account_sites` | `account_id`, `site_id`, `added_by`, `added_at`, `removed_at?`, `removed_by?` | Unique `(account_id, site_id) WHERE removed_at IS NULL`. The site's client is the account's (trigger). At most 200 live |
| `credentials` | `account_id`, `password_hash`, `changed_at` | One per account. Kept apart so that account reads never select it |
| `password_tokens` | As `identity.password_tokens`; `purpose` `invitation` or `reset` | Same hashes, lifetimes (72 h, 1 h), one live link per account, used-or-superseded check |
| `sessions` | As `identity.sessions`: `session_id`, `account_id`, `created_at`, `absolute_expires_at` (+30 days), `lifecycle_version`, `revoked_at?`, `revoked_reason?` | At most 20 live per account |
| `refresh_tokens` | As `identity.refresh_tokens` | Unique `token_hash`; one unrotated per session |
| `sign_in_attempts` | `address_hash`, `purpose` (`sign_in`, `reset`, `invitation`), `failure_count`, `window_started_at`, `blocked_until?` | No company (unknown addresses have none). **Its own table**, so the portal's forms can never block a staff address |

An address may also be a member of staff's: the stores, tokens and counters are separate, and neither side is told. The same address cannot serve two clients (`409 ADDRESS_IN_USE`, own).

### 3.2 What staff write for clients

| Table | Columns | Rules |
|---|---|---|
| `job_summaries` | `job_id`, `summary` (1–2000), `written_by`, `updated_at` | The client's summary of a job. `job.description` is never shown. Mutable, audited |
| `staff_client_names` | `user_id`, `first_name` (1–50), `role_label` (1–50), `set_by`, `updated_at` | What a client is told about a crew member. No entry: no name and no role |

### 3.3 Documents

| Table | Columns | Rules |
|---|---|---|
| `uploads` (6a.3u) | `upload_id`, `site_id`, `job_id?`, `content_type` (pdf, jpeg, png), `size_bytes` (≤10 MB), `storage_key?`, `uploaded_by`, `created_at` | As `review.files`: an incoming key, checked, copied to a stored key, once |
| `document_shares` | `share_id`, `client_id`, `site_id`, `job_id?`, `kind` (`report_summary`, `report_photo`, `file`), `category` (`work_report`, `qa_summary`, `site_photo`, `risk_assessment`, `method_statement`, `certificate`, `other`), `title` (1–150, written by the sharer), `report_submission_id?`, `source_file_id?`, `upload_id?`, `correction_no?`, `visit_date?`, `work_summary?`, `storage_key?`, `content_type?`, `size_bytes?`, `status` (`active`, `revoked`), `shared_by`, `shared_at`, `revoked_by?`, `revoked_at?` | Checks tie each `kind` to its columns. FK client, site, job, and `(job, site, client)` consistent. `revoked` iff `revoked_*` set |
| `share_observations` | `share_id`, `line_no`, `type`, `description` (≤500) | The chosen QA observations, as they read when shared |

A share is **a copy**: text with its corrections, or a new stored file. Later corrections, resubmissions or cancellations change nothing in it. To give the client the new text, staff revoke and share again.

### 3.4 Requests and conversations

| Table | Columns | Rules |
|---|---|---|
| `client_requests` | `request_id` (made by the client's screen), `client_id`, `account_id`, `type` (the eight codes), `subject` (1–150), `details` (1–2000), `site_id?`, `job_id?`, `status` (`open`, `acknowledged`, `in_progress`, `resolved`, `closed`, `declined`), `submitted_at`, `acknowledged_by?/at?`, `started_by?/at?`, `resolved_by?/at?`, `resolution_note?` (1–2000), `declined_by?/at?`, `decline_reason?` (1–2000), `closed_by?/at?` | `job_id` set means `site_id` set, both the client's. Resolved or closed iff note and resolver; declined iff reason and decliner; `closed` iff `closed_*` |
| `request_jobs` | `request_id`, `job_id`, `linked_by`, `linked_at` | Primary key `(company_id, request_id)`; unique `job_id` |
| `threads` | `thread_id` (client-made), `client_id`, `account_id`, `subject` (1–150), `topic` (`general_enquiry`, `project_question`, `documentation_query`), `site_id?`, `job_id?`, `created_at`, `last_message_at` | No status, routing or escalation (frozen) |
| `messages` | `message_id` (sender-made), `thread_id`, `account_id?` **xor** `user_id?`, `body` (1–2000), `created_at` | Insert only |

There are no internal notes: none are asked for, so there is none to leak (own).

### 3.5 Triggers, indexes, grants

Triggers (each raises `23514` or `55000`, as Phase 4's):

- `accounts`: `client_id`, `created_*` never change. `account_sites`: only the two removal columns, once.
- `password_tokens`, `refresh_tokens`, `sessions`: as Identity's (used, superseded, rotated, revoked once).
- `document_shares`, `share_observations`: nothing changes but `active` to `revoked`, once; observations never.
- `client_requests`: content never changes (frozen constraint 2); status only along §5.3; a set stamp never changes. A `resolved`, `closed` or `declined` request has a staff id in the matching `*_by`.
- `messages`, `request_jobs`: no update.
- One exception everywhere, for erasure (§3.6): a free-text column may become exactly `[erased]`.

Indexes: `accounts (company_id, client_id)`; `sessions (account_id) WHERE revoked_at IS NULL`; `document_shares (company_id, client_id, shared_at, share_id) WHERE status='active'` and `(company_id, job_id)`; `client_requests (company_id, client_id, submitted_at, request_id)`, `(company_id, status, submitted_at)`, `(company_id, job_id)`, `(company_id, site_id)`; `threads (company_id, client_id, last_message_at, thread_id)`; `messages (company_id, thread_id, created_at, message_id)`.

| Role | Grants in `portal` |
|---|---|
| `ledger_app` | `SELECT` all; `INSERT` all; column `UPDATE` only of the columns named mutable above (status, stamps, counters, hashes, erasable text) |
| `ledger_worker` | `SELECT` `accounts`, `password_tokens`, `sessions`; `INSERT`/`UPDATE` `password_tokens` (sending links); `UPDATE` `accounts.link_sent_at`, `sessions.revoked_*` (suspension). Nothing else |

Neither role gains any right in `review`, `financial`, `accounting`, `inventory`, `identity` or `operational` for this phase.

### 3.6 Personal data and erasure (D-19, D-29; the command is Phase 9's)

Personal data: the account's `email` and `contact_name`, its hashes, text the portal user typed (subjects, details, messages) and whatever staff text names a person. Erasing a client's contact deactivates the account, revokes sessions, sets `email` to `erased-<account_id>@erased.invalid`, the name and typed text to `[erased]`, and nulls the password hash; the address counters for the old address go by age (Phase 9). Audit entries stay. `staff_client_names` of an erased worker becomes `[erased]`, which the portal shows as no name.
