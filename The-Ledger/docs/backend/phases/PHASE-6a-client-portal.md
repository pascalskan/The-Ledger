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

---

## 4. DOMAIN MODEL AND RULES

Module `server/modules/portal`. It uses the public surfaces of `identity`, `operational`, `review_centre` and `tenant`; none of them uses it. Who may do what, which job and site statuses a client sees and which request steps exist are in **one file**, `domain/access-policy.ts`. There is no settings screen.

### 4.1 Platform amendments to Phase 0 (PA6a)

| ID | Amendment |
|---|---|
| PA6a-01 | A new capability, `portal_auth`, listed for `portal` only: unit with no company, system context, portal-account context, `signPortalToken`, passwords. `portal` is **not** added to `auth`. The portal signing key is passed to `buildRegistries` (today only the platform key is) |
| PA6a-02 | Portal claims gain `sid`, in the schema and the signer (an unknown claim is silently dropped today). D-55's tolerance is built for `iat` |
| PA6a-03 | Port `platform.portalAuthority`, provided by `portal`: `check(uow, accountId, sessionId)`. PS-11 runs it on every request as PS-10 runs `userAuthority` (system context, 2 s limit, fail closed) and compares the answered `clientId` with the claim. `deps.sessionIdOf` answers on portal routes. Added as optional, then required; an API with portal routers and no provider does not start |
| PA6a-04 | Portal refresh cookie `ledger_portal_refresh`: `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/portal/v1/auth/refresh` |
| PA6a-05 | A public route under `/auth` must declare its origin rule on **both** surfaces |
| PA6a-06 | E-mail: the capability is opened to `portal` with its own kinds, `portal_invitation` and `portal_reset` (link `<origin>/portal/set-password#token=`). A module can send only its own kinds. Each link message says `public` (asked by someone signed out) or `person` |
| PA6a-07 | The daily e-mail budget of §4.6 |
| PA6a-08 | Password queue: calls for the portal hold at most 5 places, waiting or working. Above that, `SERVICE_BUSY` |
| PA6a-09 | A request limit per portal account, in the process: 60 a minute, 1,000 a day; `429 RATE_LIMITED` |
| PA6a-10 | `FileStorage`: a copy that removes photo metadata (§4.5), and a download link with a shorter life (the portal asks for 60 s). The Phase 9 adapter must keep both |

**In other modules.**

| Module | Change |
|---|---|
| `identity` | Its index exports, for application code only (Phase 0 import rule 3 keeps them out of `domain/`): password rules, address normalisation, secret token, sensitive wrapper, link and attempt figures, refresh judgement. `portal` writes none of these again. Identity marks its link messages `public` or `person` and treats a budget refusal as dealt with |
| `operational` | Public reads, each filtering by client in SQL: client name and status; sites of a client (ids optional, paged); jobs of a client (site, status, paged) and one job; current crew (assignments not removed) of up to 200 jobs; milestones and deliverables not removed |
| `review_centre` | Public reads: approved reports of a job; one approved report with its corrections applied, its job, visit date and last correction number; one arrived photo of an approved report; last correction numbers of up to 200 reports. **Nothing of a pending, rejected or withdrawn item** |
| `tenant` | A public read of the company's name, contact e-mail and phone |

### 4.2 Sign-in and sessions

Phase 2 §4.4 to §4.7 apply to portal accounts, with these differences only:

- One step: e-mail and password, then a session. No second step (question 1). No re-entry of the password inside a session.
- Access token: the portal token (HS256, `aud ledger-portal`, 15 minutes) with `sid`. Refresh: 7 days, 30 days at most, the reuse rule, 20 live sessions, cookie of PA6a-04. Every `/portal/v1/auth` route checks `Origin`.
- One `401 INVALID_CREDENTIALS` for an unknown address, a wrong password, an invited or deactivated account and a client that is `inactive`. A suspended company is named only after a right password.
- Links are asked for by the CEO (invitation) or by a signed-out person (reset), recorded as an event and sent by the worker. The reset answer is the same whatever the address. While an account is `invited`, every link is an invitation.
- The Phase 9 lock-out obligation covers the portal too.

### 4.3 How access ends

| Cause | What happens | When it bites |
|---|---|---|
| Account deactivated | Sessions and links revoked in the same unit | Next request |
| Client set `inactive` (CEO, or its PM) | Nothing is written to the account. The portal authority check, sign-in and refresh read the client's status each time | Next request. Active again: access returns (question 4) |
| Company suspended or terminated | The tenant check refuses at once; a subscriber revokes sessions of an older lifecycle version; reactivation restores none | Next request |
| Address changed, password set, reuse of a rotated token | Sessions revoked (all, all, that one) | Next request |
| Scope narrowed | Nothing revoked: scope is read on every request | Next request |
| A download link already issued | Cannot be recalled | Within 60 seconds |

The check refuses with the answer staff get for an ended session (`401 TOKEN_EXPIRED`); a suspended company as today.

### 4.4 What a client may see

**Scope.** Always the `client_id` of the token, never one sent in a request. Sites: of that client, `active` or `inactive`, and, where `all_sites` is false, listed. Jobs: of a site in scope, `scheduled`, `active`, `pending_closure` or `closed`. A site that is archived leaves the site list; its visible jobs stay and still name it. Anything outside scope answers `404 NOT_FOUND`, **byte for byte as an id that does not exist**, another company's included. A share, request or thread tied to a site out of scope is out of scope; one tied to a job that is no longer visible stays, with `job: null`. All of this is worked out on every read.

**The field table.** Every portal answer is built by naming these fields; nothing is made by removing fields from a record. A field not marked "shown" never leaves.

| Thing and field | Source | Shown | Why |
|---|---|---|---|
| Company name, contact e-mail, phone | `tenant` | Yes | Who to ring |
| Account: `email`, `contactName`; client `name` | `accounts`, `operational` | Yes | Their own |
| Client e-mail, phone, billing address, payment terms | `operational` | No | Commercial or unneeded |
| Site: `siteId`, `name`, address (4 parts), `siteType`, `status` | `operational` | Yes | Frozen |
| Site access notes | | **Never** | Invariant 27 |
| Site coordinates, contacts, manager, address history | | No | Internal |
| Job: `jobId`, `title`, `site {siteId, name}`, `scheduledDate`, `scheduledEndDate`, `status` | `operational` | Yes | Frozen. The end date belongs to the schedule (own) |
| Job `summary` | `job_summaries` | Yes, or `null` | Frozen "summary" |
| Job `managerName` | the PM's `display_name` | Yes | Frozen "PM name" |
| Job `description`, closure notes, cancellation reason, internal ids | | No | Internal |
| Crew: `name`, `role`, `onSite` (only for `scheduled` and `active` jobs) | `staff_client_names` for the current assignees; `onSite` = an open shift on the job | Yes; `name` and `role` `null` without an entry | Frozen; question 3 |
| Surname, display name, contacts, classification, `profile_label`, rate, hours, shift times, user ids | | **Never** | Frozen; canonical |
| Milestone: `title`, `status`, `targetDate`, `completedDate` | `operational`, not removed | Yes | D-08 |
| Deliverable: `title`, `status`, `issuedDate` | `operational`, not removed | Yes | D-08 |
| Milestone and deliverable descriptions | | No | Written before anyone knew a client would read them (own) |
| Share: `shareId`, `title`, `category`, `site`, `job`, `sharedAt`, `visitDate`, `contentType`, `sizeBytes`; for a report `workSummary`, `observations {type, description}` | `document_shares` | Yes | Only `active` shares |
| Share: who shared, source ids, `correction_no`, storage key, revoked shares | | No | Internal |
| Request: `requestId`, `type`, `subject`, `details`, `site`, `job`, `status`, `submittedAt`, `resolutionNote`, `declineReason`, `resolvedAt`, `declinedAt` | `client_requests` | Yes | Frozen |
| Request routing, escalation, who acted, linked job | | No | Frozen |
| Thread and message: `subject`, `topic`, `site`, `job`, `body`, `from` (`you` or `company`), `senderName`, `createdAt` | `threads`, `messages`; staff `display_name` | Yes | Only CEOs and PMs write |
| Money of any kind; unapproved, rejected or withdrawn work; reasons for rejection; issues; expenses; timesheets; review comments; audit entries; sync state; stock and equipment | | **Never** | D-07; canonical |

Text written by staff (titles, summaries, notes) is shown as written and could itself name an amount or a person; the screen that writes it says that the client reads it (Track F).

### 4.5 Documents

- **Who:** the CEO, or the PM who manages the job now; for a site document, the site's PM. The CEO's and that PM's act is the approval to show it.
- **`report_summary`:** an **approved** report of a visible-status job. The work summary and the observations chosen (none, some or all) are copied with every correction applied (Phase 4 §4.16a). The staff list marks a share `correctedSince` when the report has a later correction; the client is told nothing until staff share again.
- **`report_photo`:** one arrived photo of an approved report. The bytes are **copied to a new key without metadata**: JPEG application segments other than JFIF, colour profile and Adobe, comments, and everything after the end of the picture (the video of a "motion photo" included); PNG `eXIf`, `tEXt`, `iTXt`, `zTXt`. Orientation is kept. The original is not touched (D-38). What is visible **in** the picture is the sharer's to check.
- **`file`** (6a.3u): an upload by the CEO or that PM, checked as Phase 4's files; pictures are stripped as above; a PDF is shared as it is, author name and all, and the screen says so.
- **Never:** receipts, expense or issue photos, anything not approved.
- **Download:** the share is `active` and in scope; a 60-second link; audited. **Revoke** sets `revoked`, keeps the row and file, and is final; sharing again makes a new share.

### 4.6 E-mail volume (D-57)

100 messages a day cover the whole Resend account, sign-in codes included. **The portal adds** one for each invitation, resend or address change, and one for each reset. Signing in adds none.

**The risk.** Public forms send e-mail. Per address (one in 5 minutes, five a day), 20 known addresses, staff or client, would use all 100 and no worker could sign in. This is true of Identity's reset today.

**The budget** (platform, both modules): a counter per UTC day and class in `intelligence.email_daily_counts (day, class, count)`, reserved in its own short transaction **before** the provider is called and never given back.

| Class | Limit (defaults, all configurable) |
|---|---|
| All messages of this instance | 90 (`EMAIL_DAILY_LIMIT`). Instances sharing one Resend account are given shares that add up to under 100 |
| Everything but sign-in codes and authenticator set-up links | 40, so **50 stay for signing in** |
| Portal, all | 20 |
| Public-form links | 10 for staff, 10 for the portal |

So an outsider can use at most 20 of the 90 and cannot touch the reserve. Over a limit: a public request gets its usual answer and nothing is sent (one warning line a day); a CEO's invitation shows as not sent (`link_sent_at` empty) and can be sent again. The cost: an outsider can stop **password resets** for a day, not sign-in with a password or code.

### 4.7 Other limits

| What | Limit |
|---|---|
| Sign-in attempts; links per address; the bucket of all link requests | As Phase 2 (5 in 15 minutes; 1 per 5 minutes and 5 a day; 30, refilled 1 per 2 s), counted in `portal` |
| Requests per client | 20 a day, 100 `open` |
| Threads / messages per account | 10 / 50 a day |
| Pages | 50 by default, 200 at most, keyset cursor |
| Active shares per job | 200 |

---

## 5. USE CASES

One unit each: authority, locks, read, check, write, audit, event. A repeat that changes nothing answers `200` and writes nothing. No request calls an e-mail provider.

### 5.1 Staff, accounts and words

| UC | Command | Who | Checks and refusals |
|---|---|---|---|
| UC6a-01 | Provision: `clientId`, `email`, `contactName`, `siteIds` or all. Account `invited`, link event | CEO | Client `active` (`422 CLIENT_INACTIVE`); `409 CLIENT_HAS_ACCOUNT`, `409 ADDRESS_IN_USE`; sites of the client (`404`) |
| UC6a-02 | Change `contactName` or `email`. A new address revokes sessions and links, clears the password, returns to `invited`, sends a link | CEO | As above |
| UC6a-03 | Set site scope | CEO | |
| UC6a-04 | Deactivate / reactivate (to `invited`, password cleared, link sent) | CEO | |
| UC6a-05 | Send a link again (also the CEO's "reset password") / end all sessions | CEO | Account not `deactivated` (`409 ACCOUNT_DEACTIVATED`); Phase 2's link limits |
| UC6a-06 | Write a job summary | CEO; the job's PM | Any job status |
| UC6a-07 | Set a crew member's client-facing name and role | CEO, PM | The user is a worker |
| UC6a-08 | Upload; share; revoke (6a.3) | §4.5 | `422 NOT_SHAREABLE`; `409 SHARE_LIMIT` |

### 5.2 Portal user

| UC | Command | Checks |
|---|---|---|
| UC6a-09 | Sign in, refresh, sign out, ask for a reset, set a password by link | §4.2 |
| UC6a-10 | Submit a request: `requestId`, `type`, `subject`, `details`, `siteId?`, `jobId?` | Site and job visible (`404`); job on that site. Same id and content: `200`; else `409 ID_IN_USE`. `429` |
| UC6a-11 | Start a thread; send a message | As above; the thread in scope |
| UC6a-12 | Read (§6), download | Scope |

### 5.3 Staff, requests and conversations

**Routing is worked out on each read:** the request's job's manager; with no job, the site's manager; with neither, the CEO. The CEO sees all; a PM sees and acts on those routed to them now; a worker nothing.

**Steps** (all by a person; a system context is refused): `open → acknowledged → in_progress`; `acknowledged` or `in_progress` `→ resolved` (note required); `open`, `acknowledged` or `in_progress` `→ declined` (reason required); `resolved → closed`. A declined request is never reopened. Read as `closed` seven days after `resolved_at`. Note and reason are shown to the client.

**Escalation, worked out on each read**, while `status = open`: `emergency` at once; `additional_service` after 24 hours; `scheduling_change` after 4; others after 48. The staff list has `escalated: boolean` and can filter on it. Nothing is stored and **nobody is told until Phase 7** (question 2).

| UC | Command | Who |
|---|---|---|
| UC6a-13 | Acknowledge, start, resolve, decline, close | CEO; the routed PM. `409 STEP_NOT_ALLOWED` |
| UC6a-14 | Reply in a thread | CEO; the PM of the thread's job or site |
| UC6a-15 | Link a job to an `additional_service` or `emergency` request. The job is made first, by a person, on the normal route | CEO; the routed PM, who also manages the job. Same client, same site when the request names one; `409 ALREADY_LINKED` |

A request creates and changes nothing outside `portal`, and nothing about it enters the Review Centre. A `site_access` request changes a site only when a person edits the site. A `document_request` is answered by sharing and then resolving.

### 5.4 Races and lock order

Order: the acting staff user (`lockAndConfirm`) → Operational rows, through its public locks → `portal.accounts` → other `portal` rows. No portal unit takes an Operational or Identity lock after a `portal` one, so no cycle with Phases 2 to 5.

| Race | Settled by |
|---|---|
| Deactivate vs sign-in, refresh, submit | These lock the account `FOR SHARE` and confirm `active` and a live session; deactivate takes `FOR NO KEY UPDATE` |
| Two provisions | The unique keys |
| PM removed from a job or site vs their answer or share | `lockJobForSubmission` then `isJobManager`; `lockSiteForUse` for a site |
| Two answers to one request | The request row locked; the second finds the new status |
| Correction vs share | The share stores the correction number it read; a later one shows as `correctedSince` |
| Job cancelled, site archived, scope narrowed, client switched off vs a read or submit | No lock: visibility is recomputed on the next read. A request that just beat a switch-off stays and staff see it |
| Revoke vs download | The download reads the share in its unit; a link made just before lives 60 s |

---

## 6. API

Shapes name the fields of §4.4; lists are `{ items, nextCursor }`. Every schema refuses unknown fields.

### 6.1 `/portal/v1` (portal token; public routes marked *)

| Method and path | Answer |
|---|---|
| `POST /auth/login`*, `/auth/refresh`*, `/auth/refresh/logout`* | `{ accessToken }` and the cookie; logout `204` |
| `POST /auth/password-reset`* `{email}`; `POST /auth/password`* `{token, password}` | `202` always; `204` |
| `GET /me` | company name, contact; client name; account |
| `GET /dashboard` | counts of sites, jobs by status and open requests; next 5 jobs; latest 5 documents |
| `GET /sites`, `/sites/:siteId` | Site |
| `GET /jobs?siteId&status`, `/jobs/:jobId` | Job summary in the list; with crew, milestones, deliverables in the detail |
| `GET /documents?siteId&jobId`, `/documents/:shareId`; `POST /documents/:shareId/download` | Share; `{ url, expiresAt }` |
| `GET /requests`, `/requests/:requestId`; `POST /requests` | Request; `201` |
| `GET /threads`, `/threads/:threadId`; `POST /threads`; `POST /threads/:threadId/messages` | Thread with messages; `201` |

### 6.2 `/api/v1` (staff token)

| Method and path | UC |
|---|---|
| `GET, POST /client-portal/accounts`; `GET, PATCH …/:accountId`; `PUT …/:accountId/sites`; `POST …/:accountId/deactivate`, `/reactivate`, `/send-link`, `/end-sessions` | 01 to 05 (CEO only, reads included) |
| `GET, PUT /client-portal/job-summaries/:jobId` | 06 |
| `GET /client-portal/crew-names`; `PUT …/:userId` | 07 |
| `GET /client-portal/shareable?jobId`; `GET, POST /client-portal/shares`; `POST …/:shareId/revoke`; `POST /client-portal/uploads` | 08 (CEO all; PM own) |
| `GET /client-requests?status&escalated`, `…/:requestId`; `POST …/:requestId/acknowledge`, `/start`, `/resolve`, `/decline`, `/close`, `/job` | 13, 15 |
| `GET /client-requests/threads`, `…/threads/:threadId`; `POST …/threads/:threadId/messages` | 14 |

Staff answers carry ids, names, stamps, routing and `escalated`; never a hash or a token.

### 6.3 Refusals

`400`; `401` `INVALID_CREDENTIALS`, `TOKEN_EXPIRED` and Phase 2's others; `403` (role, origin, suspended company); `404 NOT_FOUND`; `409` `CLIENT_HAS_ACCOUNT`, `ADDRESS_IN_USE`, `ACCOUNT_DEACTIVATED`, `ID_IN_USE`, `STEP_NOT_ALLOWED`, `ALREADY_LINKED`, `SHARE_LIMIT`; `422` `CLIENT_INACTIVE`, `NOT_SHAREABLE`; `429` `TOO_MANY_ATTEMPTS`, `RATE_LIMITED`; `503 SERVICE_BUSY`. On `/portal/v1`, `403` is never an answer about another client's thing: that is `404`.

---

## 7. EVENTS

Payloads are ids, types and statuses: **never an address, token or typed text** (a `site_access` request may hold a door code).

| Event | When | Consumer |
|---|---|---|
| `PortalPasswordLinkRequested` | UC6a-01, 02, 04, 05, reset | `portal.sendLink` (worker, `active_only`): send, then store the token, as Identity |
| `ClientPortalProvisioned`, `ClientPortalDeactivated`, `ClientPortalLogin` | As named | Later |
| `ClientRequestSubmitted`, `ClientRequestAcknowledged`, `ClientRequestInProgress`, `ClientRequestResolved`, `ClientRequestDeclined`, `ClientRequestJobCreated` | As named (the last: job linked) | Phase 7 |
| `ClientMessagePosted` | UC6a-11, 14 | Phase 7 |
| `DocumentSharedWithClient`, `DocumentAccessRevoked` | UC6a-08 | Phase 7 |

`portal` also subscribes `TenantSuspended` and `TenantTerminated` (policy `any`) to revoke sessions.

## 8. AUDIT

Every entry has who (`client` with the account id, or the staff role and user), what, when, the source object, and `clientId`; `jobId` and `siteId` where there is one; previous and new values on changes. No password, token, door code or message body; a request's and message's text stays in its own row.

| Type | When | Values |
|---|---|---|
| `client_portal_provisioned` / `_deactivated` | UC6a-01, 04 | account, sites; previous → new status |
| `client_portal_reactivated` / `_scope_changed` / `_account_changed` / `_link_sent` / `_sessions_ended` (**new**) | UC6a-02 to 05, reuse of a token | previous → new (addresses included) |
| `client_portal_password_set` (**new**), `_login`, `_logout` | §4.2 | session |
| `client_viewed_dashboard`, `client_viewed_job`, `client_viewed_document`, `client_viewed_thread` | Each detail read and each download (`downloaded: true`); lists are not logged. Growth is bounded by PA6a-09 | the object |
| `client_request_submitted`, `_acknowledged`, `_in_progress`, `_resolved`, `_declined`; `client_request_closed` (**new**) | UC6a-10, 13 | previous → new; the note or reason on resolve and decline |
| `job_created_from_client_request` | UC6a-15 | source request, destination job |
| `client_created_thread`, `client_thread_message_sent` (**new**) | UC6a-11, 14 | thread |
| `document_shared_with_client`, `document_access_revoked` | UC6a-08 | kind, category, source ids, correction number |
| `client_job_summary_changed`, `client_crew_name_changed` (**new**) | UC6a-06, 07 | previous → new |

Registered later by their own phases: `client_request_escalated` (7); `client_viewed_invoice`, `_quote`, `_payment`, `client_downloaded_invoice` (the money pages). `client_created_request` is not used (C6a-01). `jobRequired` is false for every type here.
