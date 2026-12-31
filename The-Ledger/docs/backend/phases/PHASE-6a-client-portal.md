# THE LEDGER — PHASE 6a SPECIFICATION: CLIENT PORTAL MODULE

Version: 0.3.1 — December 31, 2026 (PM rulings after reviews A, B and C, and the last check)
Status: DRAFT for the owner. Nothing is built before the questions of §12 are answered and the plan is approved
Author: backend architect
Branch: `agent/backend-architect/phase-6a-spec`, cut from `backend` at `16cbd565`
Depends on: Phases 0 to 5 and 6.1 to 6.3, built and tested, and the branch `agent/backend-platform-engineer/email-and-clock` (D-55, D-57), not yet merged. Next free migration: 0071. D-55 and D-57 are built on that branch only.

**Who is who.** "CEO" and "manager" (PM) are people at the company that uses The Ledger. A "client" is that company's customer; a "portal user" is the person signing in for a client. "The owner" owns The Ledger.

---

## 1. SCOPE

### 1.1 Parts

Each part is built, reviewed and gated on its own. **Jobs P2 and I0 (§11.1), the e-mail budget and waiting links, protect the staff sign-in that exists today: they are built and merged first, on their own, with nothing of the portal.**

| Part | Contents | If left for later |
|---|---|---|
| 6a.1 | Platform amendments (§4.1), portal accounts, sign-in, sessions, sites, jobs, crew, milestones, deliverables, dashboard | Cannot be |
| 6a.2 | Client requests | Clients keep ringing and writing |
| 6a.3 | Sharing approved reports (text, then photos) | No documents in the portal |
| 6a.3u | Uploading certificates, method statements and risk assessments, then sharing them | Little loss at first; document requests are answered outside the portal |
| 6a.4 | Conversations | Least: clients use requests, each answered once |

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
| The `email-and-clock` branch merged, and Resend configured (D-57) | Nobody, staff or client, can get a link |
| zod 4 upgrade (CURRENT_DEVELOPMENT_STATE: before sign-in is exposed) | Sign-in is not opened to the internet |
| A production file store (Phase 9; `default-storage.ts` refuses in production) | 6a.3 photos and 6a.3u work only in development |
| Phase 9 lock-out fix (roadmap) | Someone who knows an address can keep its owner from signing in, client or staff |

---

## 2. SOURCES

Used: the canonical context; the two frozen portal domains; the client-visibility parts of the other domains (invariants 25, 27); the decisions log; Phases 0, 2, 3 (§1.5) and 4 (§4.16a).

### 2.1 What the merged code does (checked)

| Fact | Where |
|---|---|
| Portal tokens are signed and verified, carry `sub`, `company_id`, `client_id`, `role` and **no `sid`**; the company's status is checked, the account never is | `platform/auth/jwt.ts`, `tenant-context.ts` (`createPortalAuth`) |
| `deps.auth` and `deps.email` are for `identity` only. `auth` signs **staff** tokens, makes staff contexts and opens two-factor secrets | `platform/registry/capabilities.ts` |
| E-mail has four message kinds with fixed staff paths; no daily count. A link event is given up after 5 attempts, about 15 seconds | `capabilities.ts`, `email-capability.ts`, `events/outbox-worker.ts` |
| The refresh cookie's name and path are fixed to `/api/v1/auth/refresh` | `platform/http/refresh-cookie.ts` |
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
| C6a-04 | Frozen "temporary password or invitation link"; Phase 2: nobody types another person's password | Link only |
| C6a-05 | Frozen: PM sees requests "for jobs they are assigned to"; D-25: a PM sees every client, site, job and worker | Frozen stands for requests and conversations: D-25 does not list them (§5.3) |
| C6a-06 | D-28: a PM has CEO rights on own clients; frozen and roadmap: only the CEO provisions and deactivates | CEO only. A PM can still switch an own client to `inactive`, which closes the portal (§4.3, question 4) |
| C6a-07 | Frozen "a new job carries `source_request_id`"; `operational` cannot import `portal` and has no column | Columns on the request in `portal`, set by a person (UC6a-15). Same chain, no change to jobs |
| C6a-08 | Frozen: resolved becomes `closed` after 7 days, and escalation is audited; no automation may act on requests | Both are worked out when read; nothing writes them in 6a. A person may close earlier; Phase 7 writes `client_request_escalated` when it tells the CEO |
| C6a-10 | Infrastructure document "portal-scoped signed URLs"; a link already issued outlives a revocation | Portal links last 60 seconds (PA6a-10) |
| C6a-13 | Frozen crew "first name + role"; the backend has neither a first name nor a client-safe role (Phase 3 §1.5) | Staff enter both (§3, `staff_client_names`). Nothing is split or guessed |
| C6a-15 | D-38: files are kept as sent, and **only the sender, the job's manager and the CEO** see them. Frozen portal: photos shown if shared | A client sees a photo only if the CEO or that manager shares it, and sees a **copy without metadata** (§4.5). This widens D-38 (question 5) |

**Proposed wording changes (not made).** Portal domain: sign-in by invitation link; a session renewable for up to 30 days; an `inactive` client closes the portal; the audit types of §8 (the canonical context and D-08 count them too). Request domain: the job is held on the request; `closed` is read, not written. API architecture: the staff namespace `/api/v1/client-portal`. Auth document: claim `sub`, plus `sid`. D-38: a client sees a stripped copy of a photo shared with them.

---

## 3. DATA MODEL

New schema `portal`, in `drizzle.config.ts` `schemaFilter`. Every table but `sign_in_attempts` has `company_id uuid NOT NULL` referencing `tenant.companies`, a primary key starting with it, and composite foreign keys inside `portal`. Keys to `operational` and `identity` rows are composite and `ON DELETE RESTRICT`. Unless a table says otherwise: `*_id` and `*_by` are `uuid`, `*_at` is `timestamptz`, `*_date` is `date`, counts and sizes are `integer`, hashes are `bytea`, `all_sites` is `boolean`, everything else is `text`; `?` marks a nullable column, all others are `NOT NULL`. Text rules (trimmed, no control characters) are Operational's. No row is ever deleted by the application: **no role has `DELETE` or `TRUNCATE`**.

### 3.1 Accounts and sign-in (copies of Identity's tables, in their own store)

| Table | Columns | Keys, checks |
|---|---|---|
| `accounts` | `account_id`, `client_id`, `email` (≤254, normalised as Identity does), `contact_name` (1–100), `status` (`invited`, `active`, `deactivated`), `all_sites boolean` (default true), `last_login_at?`, `deactivated_at?`, `deactivated_by?`, `created_by`, `created_at`, `updated_at` | Unique `(company_id, client_id)`: one account per client, reactivated, never replaced. `email` unique **among accounts not deactivated**. FK client. `status='deactivated'` iff `deactivated_at` and `deactivated_by` set |
| `account_sites` | `account_id`, `site_id`, `added_by`, `added_at`, `removed_at?`, `removed_by?` | Unique `(account_id, site_id) WHERE removed_at IS NULL`. The site's client is the account's (trigger). At most 200 live |
| `credentials` | `account_id`, `password_hash?` (null: no usable password), `changed_at` | One per account. Kept apart so that account reads never select it |
| `password_tokens` | As `identity.password_tokens`; `purpose` `invitation` or `reset` | Same hashes, lifetimes (72 h, 1 h), one live link per account, used-or-superseded check |
| `sessions` | As `identity.sessions`: `session_id`, `account_id`, `created_at`, `absolute_expires_at` (+30 days), `lifecycle_version`, `client_switch_offs integer`, `revoked_at?`, `revoked_reason?` | At most 20 live per account |
| `refresh_tokens` | As `identity.refresh_tokens` | Unique `token_hash`; one unrotated per session |
| `sign_in_attempts` | `address_hash`, `purpose` (`sign_in`, `reset`, `invitation`), `failure_count`, `window_started_at`, `blocked_until?` | No company (unknown addresses have none). **Its own table**, so the portal's forms can never block a staff address |
| `link_waits` | `account_id`, and the columns of §4.6 | Primary key `(company_id, account_id)` |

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
| `document_shares` | `share_id`, `client_id`, `site_id`, `job_id?`, `kind` (`report_summary`, `report_photo`, `file`), `category` (`work_report`, `qa_summary`, `site_photo`, `risk_assessment`, `method_statement`, `certificate`, `other`), `title` (1–150, written by the sharer), `report_submission_id?`, `source_file_id?`, `upload_id?`, `correction_no?`, `work_summary?`, `storage_key?`, `content_type?`, `size_bytes?`, `status` (`active`, `revoked`), `shared_by`, `shared_at`, `revoked_by?`, `revoked_at?` | Checks tie each `kind` to its columns. FK `(site, client)` to sites and `(job, site, client)` to jobs (Operational adds that unique key). `revoked` iff `revoked_*` set |
| `share_observations` | `share_id`, `line_no`, `type`, `description` (≤500) | The chosen QA observations, as they read when shared |

A share is **a copy**: text with its corrections, or a new stored file. Later corrections, resubmissions or cancellations change nothing in it. To give the client the new text, staff revoke and share again.

### 3.4 Requests and conversations

| Table | Columns | Rules |
|---|---|---|
| `client_requests` | `request_id` (server-made), `request_key` (made by the client's screen), `client_id`, `account_id`, `type` (the eight codes), `subject` (1–150), `details` (1–2000), `site_id?`, `job_id?`, `status` (`open`, `acknowledged`, `in_progress`, `resolved`, `closed`, `declined`), `submitted_at`, `acknowledged_by?/at?`, `started_by?/at?`, `resolved_by?/at?`, `resolution_note?` (1–2000), `declined_by?/at?`, `decline_reason?` (1–2000), `closed_by?/at?`, `resulting_job_id?`, `linked_by?/at?` | Unique `(company_id, client_id, request_key)`, so another client's key answers as a free one. `job_id` set means `site_id` set, both the client's. Resolved or closed iff note and resolver; declined iff reason and decliner; `closed` iff `closed_*`. `resulting_job_id` unique, set once with its `linked_*` |
| `threads` | `thread_id` (server-made), `thread_key` (client-made), `client_id`, `account_id`, `subject` (1–150), `topic` (`general_enquiry`, `project_question`, `documentation_query`), `site_id?`, `job_id?`, `created_at`, `last_message_at` | Unique `(company_id, client_id, thread_key)`. No status, routing or escalation (frozen) |
| `messages` | `message_id` (server-made), `message_key` (sender-made), `thread_id`, `account_id?` **xor** `user_id?`, `body` (1–2000), `created_at` | Unique `(company_id, thread_id, message_key)`. Insert only |

There are no internal notes (own).

### 3.5 Triggers, indexes, grants

Triggers (each raises `23514` or `55000`, as Phase 4's):

- `accounts`: `client_id`, `created_*` never change. `account_sites`: only the two removal columns, once.
- `password_tokens`, `refresh_tokens`, `sessions`: as Identity's (used, superseded, rotated, revoked once).
- `document_shares`, `share_observations`: nothing changes but `active` to `revoked`, once; observations never.
- `client_requests`: content never changes (frozen constraint 2); status only along §5.3; a set stamp never changes. A `resolved`, `closed` or `declined` request has a staff id in the matching `*_by`.
- `messages`: no update. `uploads`: `storage_key` set once, on completion.
- One exception everywhere, for erasure (§3.6): a free-text column may become exactly `[erased]`.

Indexes: one for each list's keyset, by company and by client, every one ending in the id; `status`, `job_id` and `site_id` where a list filters or routes on them; `sessions (account_id) WHERE revoked_at IS NULL`; `password_tokens (account_id, expires_at)`; `link_waits (company_id, next_try_at)`.

| Role | Grants in `portal` |
|---|---|
| `ledger_app` | `SELECT` all; `INSERT` all but `link_waits`; column `UPDATE` only of the columns named mutable above (status, stamps, counters, hashes, erasable text), `link_waits.closed_at` among them |
| `ledger_worker` | `SELECT` `accounts`, `password_tokens`, `sessions`; `INSERT`/`UPDATE` `password_tokens`; `SELECT`, `INSERT`, `UPDATE` `link_waits`; `UPDATE` `sessions.revoked_*` (suspension). Nothing else |

`portal` gives neither role any right in another schema. The new columns and table of §4.1 come with their own modules' grants.

**One platform table** (PA6a-07), in the existing `intelligence` schema, with no company:

| Table | Columns | Keys, checks | Grants |
|---|---|---|---|
| `intelligence.email_daily_counts` | `day date` (UTC), and `integer` columns `code`, `ceo_public`, `person`, `public` | Primary key `(day)`; each `>= 0`, default 0 | `ledger_app`, `ledger_worker`: `SELECT`, `INSERT`, `UPDATE` |

### 3.6 Personal data and erasure (D-19, D-29; the command is Phase 9's)

Personal data: the account's `email` and `contact_name`, its hashes, text the portal user typed (subjects, details, messages) and whatever staff text names a person. Erasing a client's contact deactivates the account, revokes sessions, sets `email` to `erased-<account_id>@erased.invalid`, the name and typed text to `[erased]`, and nulls the password hash; the address counters for the old address go by age (Phase 9). A shared photo or document that shows the person is revoked and its stored copy deleted. Audit entries stay. `staff_client_names` of an erased worker becomes `[erased]`, which the portal shows as no name.

---

## 4. DOMAIN MODEL AND RULES

Module `server/modules/portal`. It uses the public surfaces of `identity`, `operational`, `review_centre` and `tenant`; none of them uses it. Who may do what, which job and site statuses a client sees and which request steps exist are in **one file**, `domain/access-policy.ts`. There is no settings screen.

### 4.1 Platform amendments to Phase 0 (PA6a)

| ID | Amendment |
|---|---|
| PA6a-01 | A new capability, `portal_auth`, listed for `portal` only: unit with no company, system context, portal-account context, `signPortalToken`, passwords. `portal` is **not** added to `auth`. The portal signing key is passed to `buildRegistries` (today only the platform key is) |
| PA6a-02 | Portal claims gain `sid`, in the schema and the signer (an unknown claim is silently dropped today) |
| PA6a-03 | Port `platform.portalAuthority`, provided by `portal`: `check(uow, accountId, sessionId)` answers `clientId`, session live, and the session's `lifecycle_version`. PS-11 runs it on every request as PS-10 runs `userAuthority` (system context, 2 s limit, fail closed), compares the client with the claim and the version with the company's. `deps.sessionIdOf` answers on portal routes. Optional, then required; an API with portal routers and no provider does not start |
| PA6a-04 | Portal refresh cookie `ledger_portal_refresh`: `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/portal/v1/auth/refresh` |
| PA6a-05 | A public route under `/auth` must declare its origin rule on **both** surfaces |
| PA6a-06 | E-mail: the capability is opened to `portal` with its own kinds, `portal_invitation` and `portal_reset` (words in `linkEmail`, link `<origin>/portal/set-password#token=`). A module can send only its own kinds |
| PA6a-07 | The daily e-mail budget of §4.6; `EmailRefused` and `EmailDeliveryError` gain `dayLimit` (the Resend transport sets it for `daily_quota_exceeded`, which it now reduces to a plain refusal) |
| PA6a-08 | Password queue: calls for the portal hold at most 5 places, waiting or working. Above that, `SERVICE_BUSY` |
| PA6a-09 | A request limit per portal account, in the process: 60 a minute; `429 RATE_LIMITED` |
| PA6a-10 | `FileStorage`: a copy that removes photo metadata (§4.5), and a download link with a shorter life (the portal asks for 60 s). The Phase 9 adapter must keep both |

**In other modules.**

| Module | Change |
|---|---|
| `identity` | Its index exports, for application code only (Phase 0 import rule 3 keeps them out of `domain/`): password rules, address normalisation, secret token, sensitive wrapper, link and attempt figures, refresh judgement. These are plain functions and types, so rule 7 holds; rule 3 stops the platform owning them. For §4.6: table `link_waits` (and `sort`: `password` or `set_up`; primary key `(company_id, user_id, sort)`; `ledger_worker` `SELECT`, `INSERT`, `UPDATE`; `ledger_app` `SELECT`, `UPDATE (closed_at)`), the task `identity.sendWaitingLinks`, `linkWaitingSince` in its user answers, the asker and recipient's role on each link message, and the day-spent answer |
| `operational` | Public reads, each filtering in SQL: client name, status and `switch_offs`; sites of a client (ids optional, paged); jobs of a client for a **set** of sites and a set of statuses, paged, and one job; job counts by status and the next jobs, for the dashboard; the sites a manager manages (`listManagedJobIds` exists); current crew (assignments not removed) of up to 200 jobs; milestones and deliverables not removed. One column, `clients.switch_offs integer`, raised each time a client becomes `inactive`; the unique key of §3.3 |
| `review_centre` | Public reads: approved reports of a job; one approved report with its corrections applied and its last correction number, **from one statement**; one arrived photo of an approved report; last correction numbers of up to 200 reports. **Nothing of a pending, rejected or withdrawn item** |
| `tenant` | A public read of the company's name, contact e-mail and phone |

### 4.2 Sign-in and sessions

Phase 2 §4.4 to §4.7 apply to portal accounts, with these differences only:

- One step: e-mail and password, then a session. As Identity's `sign-in.ts`, the hash is compared with no lock held, then **checked unchanged under the account lock** before a session is made. The client's `status` and `switch_offs` are read in one statement, and the session stores that value; a refresh never renews it. Sign-in and reset look only at the account that is not deactivated. No second step (question 1). No re-entry of the password inside a session.
- Access token: the portal token (HS256, `aud ledger-portal`, 15 minutes) with `sid`. Refresh: 7 days, 30 days at most, the reuse rule, 20 live sessions, cookie of PA6a-04. Every `/portal/v1/auth` route checks `Origin`.
- One `401 INVALID_CREDENTIALS` for an unknown address, a wrong password, an invited or deactivated account and a client that is `inactive`. A suspended company is named only after a right password.
- Links are asked for by the CEO (invitation) or by a signed-out person (reset), recorded as an event and sent by the worker. The reset answer is the same whatever the address. While an account is `invited`, every link is an invitation. While the client is `inactive`, none is asked for and none sets a password; one already waiting may still arrive (the worker cannot see the client), and does nothing. The worker gains no right in `operational`.
- A CEO who puts an address of their own on an account can sign in as the client, and the audit says `client`. The account change is audited under the CEO's name.
- The Phase 9 lock-out obligation covers the portal too.

### 4.3 How access ends

| Cause | What happens | When it bites |
|---|---|---|
| Account deactivated | Sessions and links revoked in the same unit | Next request |
| Client set `inactive` (CEO, or its PM) | Nothing is written to the account. The check, sign-in, refresh and set-by-link read the client each time; a session works only while its `client_switch_offs` **equals** the client's `switch_offs` | Next request. Active again: the password works, old sessions never do (question 4) |
| Company suspended or terminated | The tenant check refuses at once; a subscriber revokes sessions of an older lifecycle version; reactivation restores none | Next request |
| Address changed, password reset or set, reactivation, reuse of a rotated token | Sessions revoked (the last: that one); the first two and reactivation also revoke the live links, in the same unit | Next request |
| Scope narrowed | Nothing revoked: scope is read on every request | Next request |
| A download link already issued | Cannot be recalled | Within 60 seconds |

The check refuses with what staff's ended session answers (`user-authority-check.ts`: `401`, not authenticated, invalid token); a suspended company as today. **A contact who has left is dealt with by deactivating the account or changing its address; `inactive` is not the tool for that.** A new contact on an account sees the client's earlier requests, messages and documents.

### 4.4 What a client may see

**Scope.** Always the `client_id` of the token, never one sent in a request. A site is **in scope** if it is the client's and, where `all_sites` is false, in the account's list, **whatever its status**. A site is **listed** if it is in scope and `active` or `inactive`. A job is **visible** if its site is in scope and it is `scheduled`, `active`, `pending_closure` or `closed`. A share, request or thread is in scope if it names no site or a site in scope; one tied to a job no longer visible stays, with `job: null`. An archived site itself answers `404`; what belongs to it stays readable. Anything else answers `404 NOT_FOUND`, **byte for byte as an id that does not exist**, another company's included. All of this is worked out on every read, in SQL, before paging.

**The field table.** Every portal answer is built by naming these fields; nothing is made by removing fields from a record. A field not marked "shown" never leaves.

| Thing and field | Source | Shown | Why |
|---|---|---|---|
| Company name, contact e-mail, phone; `emergencyAvailable` | `tenant` | Yes | Who to ring |
| Account: `email`, `contactName`; client `name` | `accounts`, `operational` | Yes | Their own |
| Client e-mail, phone, billing address, payment terms | `operational` | No | Commercial or unneeded |
| Site: `siteId`, `name`, address (4 parts), `siteType`, `status` | `operational` | Yes | Frozen |
| Site access notes | | **Never** | Invariant 27 |
| Site coordinates, contacts, manager, address history | | No | Internal |
| Job: `jobId`, `title`, `site {siteId, name}`, `scheduledDate`, `scheduledEndDate`, `status` | `operational` | Yes | Frozen. The end date belongs to the schedule (own) |
| Job `summary` | `job_summaries` | Yes, or `null` | Frozen "summary" |
| Job `managerName` | the PM's `display_name` | Yes; `null` if that person is deactivated or no longer a manager | Frozen "PM name" |
| Job `description`, closure notes, cancellation reason, internal ids | | No | Internal |
| Crew: `name`, `role`, `onSite` (only for `scheduled` and `active` jobs) | `staff_client_names` for the current assignees; `onSite` = an open shift on the job | Yes; `name` and `role` `null` without an entry | Frozen; question 3 |
| Surname, display name, contacts, classification, `profile_label`, rate, hours, shift times, user ids | | **Never** | Frozen; canonical |
| Milestone: `title`, `status`, `targetDate`, `completedDate` | `operational`, not removed | Yes | D-08 |
| Deliverable: `title`, `status`, `issuedDate` | `operational`, not removed | Yes | D-08 |
| Milestone and deliverable descriptions | | No | Written before anyone knew a client would read them (own) |
| Share: `shareId`, `title`, `category`, `site`, `job`, `sharedAt`, `contentType`, `sizeBytes` | `document_shares` | Yes | Only `active` shares. Lists carry no report text |
| In the share detail only: `workSummary`, `observations {type, description}` | `document_shares` | Yes | The detail is audited |
| Share: who shared, source ids, `correction_no`, storage key, revoked shares | | No | Internal |
| Request: `requestId`, `type`, `subject`, `site`, `job`, `status`, `submittedAt`, `resolutionNote`, `declineReason`, `resolvedAt`, `declinedAt`; `details` in the detail only | `client_requests` | Yes | Frozen |
| Request routing, escalation, who acted, linked job | | No | Frozen |
| Thread and message: `subject`, `topic`, `site`, `job`, `body`, `from` (`client` or `company`), `senderName`, `createdAt` | `threads`, `messages`; `senderName`: the client's name, or the staff `display_name` | Yes | Only CEOs and PMs write |
| Money of any kind; unapproved, rejected or withdrawn work; reasons for rejection; issues; expenses; timesheets; review comments; audit entries; sync state; stock and equipment | | **Never** | D-07; canonical |

Text written by staff (titles, summaries, notes) is shown as written and could itself name an amount or a person; the screen that writes it says that the client reads it (Track F).

### 4.5 Documents

- **Who:** the CEO, or the PM who manages the job now; for a site document, the site's PM. Their act is the approval to show it. The server takes client, site and job **from the source** (report, photo or upload), never from the request.
- **`report_summary`:** an **approved** report of a visible-status job. The sharer previews it and names the correction number seen; if it is no longer the last, `409 CONTENT_CHANGED`: look again. The summary and the observations chosen (none, some or all) are copied with every correction applied (Phase 4 §4.16a). The staff list marks a share `correctedSince` when the report has a later correction; the client is told nothing until staff share again.
- **`report_photo`:** one arrived photo of an approved report, **copied to a new key without metadata**: only what is needed to draw the picture is kept. **Every kept segment and chunk is rebuilt, or its length checked against its content**, so nothing rides along inside one. JPEG: the frame, table, restart, scan and Adobe segments; a **new** JFIF header without a thumbnail, only where there is no Adobe segment; and, where the original had an orientation, a new EXIF segment holding that one tag. PNG: `IHDR`, `PLTE`, `IDAT`, `IEND`, `tRNS`, `gAMA`, `cHRM`, `sRGB`, `pHYs`, `sBIT`, `bKGD`. Everything else goes, the colour profile and what follows the end of the picture included (the video of a "motion photo"), so **some photos look slightly duller**. A file that cannot be parsed is refused (`422 NOT_SHAREABLE`). The original is not touched (D-38). What is visible **in** the picture is the sharer's to check.
- **`file`** (6a.3u): an upload by the CEO or that PM, checked as Phase 4's files; pictures are stripped as above; a PDF is shared as it is, author name and all, and the screen says so.
- **Never:** receipts, expense or issue photos, anything not approved.
- **Download:** the share is `active` and in scope; a 60-second link; audited. **Revoke** sets `revoked`, keeps the row and file, and is final; sharing again makes a new share.

### 4.6 E-mail budget and waiting links (D-57)

100 messages a day cover the whole Resend account, sign-in codes included. **The portal adds** one for each invitation, resend or address change and one for each reset; signing in adds none. **The risk**, true of Identity today: public forms send e-mail, five a day per address, so 20 known addresses would use all 100 and no worker could sign in.

**The budget** (platform). A unit is reserved **before** the provider is called, by **one conditional upsert** on the day's row, so the condition is tested on its latest version. The counter has **its own one-connection pool**, made and closed by the two entry points: one committed statement that holds nothing else and waits for nothing. A unit is **given back**, to the day it was reserved on, only if one was reserved and the service surely refused (`EmailDeliveryError.refused`); an unknown outcome keeps it.

Settings: total `T` 90 (instances sharing one Resend account get shares adding to under 100); kept for signing in `R` 50; kept for CEOs' own resets `C` 5; public `S` 10. Every class also needs the day's total under `T`.

| Column | Counts | Also needs |
|---|---|---|
| `code` | Sign-in codes; authenticator set-up links | — |
| `ceo_public` | Public resets addressed to a CEO | own < `C`; all but `code` < `T−R` |
| `person` | Links asked by a signed-in person or the operator, staff or portal | all but `code` and `ceo_public` < `T−R−C` |
| `public` | Other links asked while signed out, staff or portal | as `person`, and own < `S` |

Every setting is at least 1, `R + C < T` and `S ≤ T−R−C`, else the start stops with a `ConfigError`. So 50 always stay for signing in, and **an outsider can use at most 15**: 10, and 5 that go to a CEO's own mailbox. A flood of either public form can stop the other's resets for a day.

- **A CEO's own reset:** `C` protects it from requests for other people's addresses, not from codes using up the day, nor from five requests for that CEO's own address. No operator command sends a reset to an active CEO, hence kept units.
- **Public or person:** public means the event has no actor and its purpose is `reset`.
- A counter error, a busy counter pool and a budget refusal leave as `EmailDeliveryError(refused)`, and a sign-in challenge ends as today. `dayLimit` is set when the budget refuses for the day or Resend's daily quota is spent, never for a counter fault. With it Identity answers `503 EMAIL_UNAVAILABLE`, saying that no more codes can be sent today, `Retry-After` to midnight UTC.

**Waiting links.** The outbox does not change: a link event is tried once, at once, and is then finished. **Only** if the send fails as `EmailDeliveryError` does the subscriber read the person again and, if a link of the same kind is still due, write in its own unit one row in `identity.link_waits` or `portal.link_waits` (any other error keeps today's event retries). Columns: `asked_at` (the newest request's), `by_person` (asked by a signed-in person or the operator; it decides the budget class of a retry), `attempts integer`, `next_try_at?` (null: no longer tried), `leased_until?`, `closed_at?`. A newer request starts the tries again but never turns `by_person` off while the row is open; **reopening a closed row resets every column**; an open row keeps its `leased_until`. **Every unit that touches both takes the waiting row before the tokens**, setting a password included.

- **The task** (`<module>.sendWaitingLinks`, `server/platform/tasks`, every minute, a company at a time) takes at most three due rows. An unknown answer (a time-out included) **stops the run**, so an outage costs one slow send; a refusal (a cap, a bad address, a service that could not be reached at all, which fails fast) reschedules that row and goes on. It reads status, address and kind of link **when it sends**, and first closes its tries if the limit below has passed since `asked_at`, as after a suspension.
- **Lease,** as `accounting.send`: one unit takes a row `FOR NO KEY UPDATE SKIP LOCKED` and sets `leased_until` two minutes ahead; the send is outside any unit; a second unit locks the row and writes (token stored and row closed, or next try) **only if it is still open with the `leased_until` this worker set**. So two workers never send the same row, and a link made or a password set meanwhile is not superseded. **A worker that dies between send and store** leaves a dead link in the mailbox; when the lease passes the row is sent again, costing one more unit.
- **Next try**, worked out from the row as it then is, after 1, 5 and 15 minutes, then every 15 minutes, and hourly once an hour has passed; after `dayLimit`, after midnight UTC. No longer tried after 48 hours (invitation) or 1 hour (reset, set-up), so a reset held by a spent day is normally lost.
- **Closed** when a link of its sort is made, a password is set (`password`), the authenticator is set up (`set_up`), or the person no longer qualifies. Storing a token checks that the address is still the one it was sent to, as `delivery.ts` does.
- **What the CEO sees:** `linkWaitingSince`, the `asked_at` of an open password row of an `invited` person. An unsent invitation stays visible; an unsent public reset does not.

### 4.7 Other limits

| What | Limit |
|---|---|
| Sign-in attempts; links per address; the bucket of all link requests | As Phase 2 (5 in 15 minutes; 1 per 5 minutes and 5 a day; 30, refilled 1 per 2 s), counted in `portal` |
| Requests per client | 20 a day, 100 `open` |
| Threads / messages per account | 10 / 50 a day |
| Pages | 50 by default, 200 at most, keyset cursor |

---

## 5. USE CASES

One unit each: authority, locks, read, check, write, audit, event. A repeat that changes nothing answers `200` and writes nothing. No request calls an e-mail provider.

### 5.1 Staff, accounts and words

| UC | Command | Who | Checks and refusals |
|---|---|---|---|
| UC6a-01 | Provision: `clientId`, `email`, `contactName`, `siteIds` or all. Account `invited`, link event | CEO | Client `active` (`422 CLIENT_INACTIVE`); `409 CLIENT_HAS_ACCOUNT`, `409 ADDRESS_IN_USE`; sites of the client (`404`) |
| UC6a-02 | Change `contactName` or `email`. A new address revokes sessions and links, clears the password, returns to `invited`, sends a link. It never reactivates | CEO | As above; `409 ACCOUNT_DEACTIVATED` |
| UC6a-03 | Set site scope | CEO | |
| UC6a-04 | Deactivate / reactivate, which asks for the address again (`invited`, password cleared, old links revoked, new link sent) | CEO | `409 ADDRESS_IN_USE` |
| UC6a-05 | Send an invitation again / **reset password** (clears it, revokes sessions and links, `invited`, new link) / end all sessions | CEO | Account not `deactivated` (`409 ACCOUNT_DEACTIVATED`); Phase 2's link limits |
| UC6a-06 | Write a job summary | CEO; the job's PM | Any job status |
| UC6a-07 | Set a crew member's client-facing name and role | CEO for any worker; a PM only for workers now on a job they manage | The user is a worker; `403` |
| UC6a-08 | Upload; share; revoke (6a.3) | §4.5 | `422 NOT_SHAREABLE`; `409 CONTENT_CHANGED` |

### 5.2 Portal user

| UC | Command | Checks |
|---|---|---|
| UC6a-09 | Sign in, refresh, sign out, ask for a reset, set a password by link | §4.2 |
| UC6a-10 | Submit a request: `requestKey`, `type`, `subject`, `details`, `siteId?`, `jobId?` | A named job is visible and gives the site, archived or not (a different `siteId` is `404`); a site named alone is listed. Same key and content: `200`; else `409 ID_IN_USE`. `emergency` only with a company contact phone (`422 EMERGENCY_UNAVAILABLE`). `429` |
| UC6a-11 | Start a thread; send a message | As above; the thread in scope |
| UC6a-12 | Read (§6), download | Scope |

### 5.3 Staff, requests and conversations

**One routing rule, for requests and threads, worked out on each read:** the job's manager; with no job, the site's manager; else, or if that person is deactivated or no longer a manager, the CEO. The CEO sees all; a PM sees and acts on those routed to them now; a worker nothing.

**Steps** (all by a person; a system context is refused): `open → acknowledged → in_progress`; `acknowledged` or `in_progress` `→ resolved` (note required); `open`, `acknowledged` or `in_progress` `→ declined` (reason required); `resolved → closed`. A declined request is never reopened. Read as `closed` seven days after `resolved_at`. Note and reason are shown to the client.

**Escalation, worked out on each read**, while `status = open`: `emergency` at once; `additional_service` after 24 hours; `scheduling_change` after 4; others after 48. The staff list has `escalated: boolean` and can filter on it. Nothing is stored and **nobody is told until Phase 7** (question 2).

| UC | Command | Who |
|---|---|---|
| UC6a-13 | Acknowledge, start, resolve, decline, close | CEO; the routed PM. `409 STEP_NOT_ALLOWED` |
| UC6a-14 | Reply in a thread | CEO; the routed PM |
| UC6a-15 | Link a job to an `additional_service` or `emergency` request (`resulting_job_id`). The job is made first, by a person, on the normal route | CEO; the routed PM, who also manages the job. Same client, same site when the request names one; `409 ALREADY_LINKED` |

A request creates and changes nothing outside `portal`, and nothing about it enters the Review Centre.

### 5.4 Races and lock order

Order: the acting staff user (`lockAndConfirm`) → Operational rows, through its public locks → `portal.accounts` → other `portal` rows. No portal unit takes an Operational or Identity lock after a `portal` one, so no cycle with Phases 2 to 5.

| Race | Settled by |
|---|---|
| Deactivate vs sign-in, refresh, submit, message; counts (requests, threads, sessions) | Each locks the account `FOR NO KEY UPDATE`, as Identity's `lockUsers`, then confirms `active` and a live session |
| Two provisions; two answers to one request | The unique keys; the request row locked, and the second finds the new status |
| PM removed from a job or site vs their answer or share | `lockJobForSubmission` then `isJobManager`; `lockSiteForUse` for a site |
| Two workers, one waiting link | The row lease of §4.6 |
| Correction vs share | The share stores the correction number it read; a later one shows as `correctedSince` |
| Job cancelled, site archived, scope narrowed, client switched off vs a read or submit | No lock: visibility is recomputed on the next read. A request that just beat a switch-off stays and staff see it |
| Revoke vs download | The download reads the share in its unit; a link made just before lives 60 s |

---

## 6. API

Shapes name the fields of §4.4; lists are the platform's `{ data, pagination }`. Every schema refuses unknown fields.

### 6.1 `/portal/v1` (portal token; public routes marked *)

| Method and path | Answer |
|---|---|
| `POST /auth/login`*, `/auth/refresh`*, `/auth/refresh/logout`* | `{ accessToken }` and the cookie; logout `204` |
| `POST /auth/password-reset`* `{email}`; `POST /auth/password`* `{token, password}` | `202` always; `204` |
| `GET /me` | company name, contact, `emergencyAvailable`; client name; account |
| `GET /dashboard` | counts of sites, jobs by status and open requests; next 5 jobs; latest 5 documents |
| `GET /sites`, `/sites/:siteId` | Site |
| `GET /jobs?siteId&status`, `/jobs/:jobId` | Job summary in the list; with crew, milestones, deliverables in the detail |
| `GET /documents?siteId&jobId&category`, `/documents/:shareId`; `POST /documents/:shareId/download` | Share; `{ url, expiresAt }` |
| `GET /requests?jobId`, `/requests/:requestId`; `POST /requests` | Request; `201` |
| `GET /threads?jobId`, `/threads/:threadId`; `POST /threads`; `POST /threads/:threadId/messages` | Thread, with its messages as a page; `201` |

### 6.2 `/api/v1` (staff token)

| Method and path | UC |
|---|---|
| `GET, POST /client-portal/accounts`; `GET, PATCH …/:accountId`; `PUT …/:accountId/sites`; `POST …/:accountId/deactivate`, `/reactivate`, `/send-link`, `/reset-password`, `/end-sessions` | 01 to 05 (CEO only, reads included) |
| `GET, PUT /client-portal/job-summaries/:jobId` | 06 |
| `GET /client-portal/crew-names`; `PUT …/:userId` | 07 |
| `GET /client-portal/shareable?jobId&siteId`; `GET, POST /client-portal/shares`; `POST …/:shareId/revoke`; `POST /client-portal/uploads` (a signed upload link); `POST …/uploads/:uploadId/complete` (checks and keeps the file, as Phase 4's) | 08 (CEO all; PM own) |
| `GET /client-requests?status&escalated`, `…/:requestId`; `POST …/:requestId/acknowledge`, `/start`, `/resolve`, `/decline`, `/close`, `/job` | 13, 15 |
| `GET /client-requests/threads`, `…/threads/:threadId`; `POST …/threads/:threadId/messages` | 14 |

Staff answers carry ids, names, stamps, routing and `escalated` (request lists no `details`); a thread says who wrote last; `shareable` (for a job or a site) says `hasPortalAccess`, whether the client can sign in, and no more about the account. Never a hash or a token.

### 6.3 Refusals

`400`; `401` `INVALID_CREDENTIALS`, `TOKEN_EXPIRED` and Phase 2's others; `403` (role, origin, suspended company); `404 NOT_FOUND`; `409` `CLIENT_HAS_ACCOUNT`, `ADDRESS_IN_USE`, `ACCOUNT_DEACTIVATED`, `ID_IN_USE`, `STEP_NOT_ALLOWED`, `ALREADY_LINKED`, `CONTENT_CHANGED`; `422` `CLIENT_INACTIVE`, `NOT_SHAREABLE`, `EMERGENCY_UNAVAILABLE`; `429` `TOO_MANY_ATTEMPTS`, `RATE_LIMITED`; `503 SERVICE_BUSY`. On `/portal/v1`, `403` is never an answer about another client's thing: that is `404`.

---

## 7. EVENTS

Every payload has `companyId` from the envelope and only the fields below: **never an address, name or typed text** (a `site_access` request may hold a door code).

| Event | Payload | When; consumer |
|---|---|---|
| `PortalPasswordLinkRequested` | `accountId`, `purpose` | UC6a-01, 02, 04, 05, reset. `portal.sendLink` (worker, `active_only`): send, then store the token, as Identity |
| `ClientPortalProvisioned`, `ClientPortalDeactivated`, `ClientPortalLogin` | `accountId`, `clientId` | As named; no consumer yet |
| `ClientRequestSubmitted`, `ClientRequestAcknowledged`, `ClientRequestInProgress`, `ClientRequestResolved`, `ClientRequestDeclined` | `requestId`, `clientId`, `type`, `siteId?`, `jobId?` | UC6a-10, 13; Phase 7 |
| `ClientRequestJobCreated` | `requestId`, `clientId`, `jobId` | UC6a-15; Phase 7 |
| `ClientMessagePosted` | `threadId`, `messageId`, `clientId`, `from` | UC6a-11, 14; Phase 7 |
| `DocumentSharedWithClient`, `DocumentAccessRevoked` | `shareId`, `clientId`, `jobId?`, `kind` | UC6a-08; Phase 7 |

`portal` also subscribes `TenantSuspended` and `TenantTerminated` (policy `any`) to revoke sessions.

## 8. AUDIT

Every entry has who (`client` with the account id, or the staff role and user), what, when, the source object, and `clientId`; `jobId` and `siteId` where there is one; previous and new statuses and ids on changes. **No name, e-mail address, password, token or typed text** (subject, details, message, note, reason, summary, title), as Identity (INV2-5) and Operational (changed field names only) do: the text stays in its own row, where §3.6 can erase it. An earlier job summary is not kept.

| Type | When | Values |
|---|---|---|
| `client_portal_provisioned` / `_deactivated` | UC6a-01, 04 | account, sites; previous → new status |
| `client_portal_reactivated` / `_scope_changed` / `_account_changed` / `_link_requested` / `_sessions_ended` (**new**) | UC6a-02 to 05, reuse of a token | changed field names, statuses, site ids; no name or address |
| `client_portal_password_set` (**new**), `_login`, `_logout` | §4.2 | session |
| `client_viewed_dashboard`, `client_viewed_job`, `client_viewed_document`, `client_viewed_thread`, `client_viewed_site`, `client_viewed_request` (the last two **new**) | Each detail read and each download (`downloaded: true`); lists are not logged. Growth is bounded by PA6a-09 | the object |
| `client_request_submitted`, `_acknowledged`, `_in_progress`, `_resolved`, `_declined`; `client_request_closed` (**new**) | UC6a-10, 13 | previous → new status; no note or reason |
| `job_created_from_client_request` | UC6a-15 | source request, destination job |
| `client_created_thread`, `client_thread_message_sent` (**new**) | UC6a-11, 14 | thread |
| `document_shared_with_client`, `document_access_revoked` | UC6a-08 | kind, category, source ids, correction number |
| `client_job_summary_changed`, `client_crew_name_changed` (**new**) | UC6a-06, 07 | the job or user; changed field names |

Registered later by their own phases: `client_request_escalated` (7); `client_viewed_invoice`, `_quote`, `_payment`, `client_downloaded_invoice` (the money pages). `client_created_request` is not used (C6a-01). `jobRequired` is false for every type here.

---

## 9. GATE TESTS

Rows in `server/tests/gate/phase-6a-client-portal/`. **A** attack refused, **G** allowed, **R** race, with the first party's locks held while the second tries. A gate job tests only what exists by then.

**The fixture:** two companies; in one, clients X and Y, each with two sites, jobs in all six statuses, an account, shares, requests and threads; an archived site; a staff address that is also X's account. **Every column that must not leave holds a distinct marker text**, another for Y and for the second company.

| Row | Attempt | Expected | Kind |
|---|---|---|---|
| G6a-01 | **Every** `/portal/v1` route with an id of Y (path, query and body), then the second company's, then a random one | `404`, the three answers identical; lists hold only X; nothing written. **Invariant 25** | A |
| G6a-02 | Every route's answer against a strict schema written from §4.4; walk the router and fail on a route with no schema | No extra field; no marker of a forbidden column or of anyone else in any body or header, the signed download link excepted (it names its storage key) | A |
| G6a-03 | Set access notes; search every answer, event, audit value and log line. **Invariant 27** | Never there | A |
| G6a-04 | Staff tokens (CEO, PM, worker) on every portal route; a portal token on **every** `/api/v1` route; either signed with the other key, algorithm or audience; a portal token with no `sid` | `401` | A |
| G6a-05 | An ended session, deactivated account, `inactive` client, suspended company, changed address: each with a still-valid token and with its refresh cookie, on every route | Refused on the next request; sessions of a suspended company stay dead after reactivation | A |
| G6a-06 | Port throws, times out or answers another client id | Refused (fail closed) | A |
| G6a-07 | Draft and cancelled jobs; archived site; narrowed scope; cancel a job that has a share and a request | Absent or `404`; `job: null`; an archived site's jobs, shares, requests and threads stay readable, and a new request about its job is taken | A, G |
| G6a-08 | Sign-in: unknown, wrong, invited, deactivated, switched off; guesses; parallel guesses | One answer; blocked at five; a decoy compare each time | A |
| G6a-09 | Refresh token reused; 21st session; refresh racing deactivation | Session revoked; oldest ended; nothing issued | A, R |
| G6a-10 | A set-password link used twice, expired, after an address change; a staff link on the portal and the reverse | Refused | A |
| G6a-11 | Block the portal counters for an address that is also staff; ask staff resets for the portal account | The other side unaffected | A |
| G6a-12 | Flood both public reset forms with known addresses, two of staff first; then a worker signs in, a CEO invites and a CEO resets their own password | At most 15 sent for the outsider; code, invitation and the CEO's reset are sent | A |
| G6a-13 | Flood portal sign-in; a member of staff signs in | Portal gets `SERVICE_BUSY`; staff sign in | R |
| G6a-14 | CEO-only commands as PM, worker, portal; a second account; an address in use | `403` / `401` / `409`; nothing written | A |
| G6a-15 | Unnamed crew member; named one; removed assignee; completed job; a manager deactivated or made a worker, with a request and a thread open | No name; the entered name; absent; no crew; `managerName` `null`, routed to the CEO | A, G |
| G6a-16 | Share a pending, rejected or withdrawn report, a receipt, an issue photo; a PM on another's job; send `clientId`, `siteId` or `jobId` with a share; insert a mismatched share row; share a preview a correction has overtaken | `422` / `403` / `400` / `23503` / `409`; nothing copied | A |
| G6a-17 | Share, then correct the report; photograph with GPS, EXIF, XMP, comment, thumbnail, colour-profile text, trailing video and **extra bytes inside a JFIF header and an Adobe segment**; a broken file | The share is unchanged and marked for staff; the downloaded bytes hold none of them but the orientation, it draws the same way up, the original still has all; broken: `422` | A, G |
| G6a-18 | Revoke; then list, read, download; use the old link after 60 s; `UPDATE` or `DELETE` a share as `ledger_app` | Gone; refused | A |
| G6a-19 | Request: every step out of order; no note; no reason; as system, as worker, as a PM it is not routed to; repeat key with other content; over the limits; `emergency` with no company phone | Refused | A |
| G6a-20 | Requests of each type; move the clock past each threshold and past seven days | `escalated` and `closed` as §5.3 with **no row changed** | G |
| G6a-21 | Submit every request type; count rows in `review`, `financial`, `operational` | Unchanged | A |
| G6a-22 | Two provisions; two answers; correction vs share; manager removed vs answer | One wins | R |
| G6a-23 | Every command and detail read | The audit type of §8, with its values; none on a refusal or repeat | G |
| G6a-24 | Schema and grants against §3; no `DELETE`; content updates of a request and a message; the worker's rights | Equal; refused | A |
| G6a-25 | Events, **audit values** and logs searched for names, addresses, tokens and typed text | None | A |
| G6a-26 | Link a job: another client's, another site's, one already linked, a request of the wrong type, by a PM who does not manage the job or is not routed | `404` / `409` / `403`; nothing written | A |
| G6a-27 | Reply or read a thread as a PM it is not routed to, or as a worker | `403`; nothing written | A |
| G6a-28 | Upload: wrong type, false content type, over 10 MB, another company's or client's site, complete twice, share before completing | Refused; no stored copy | A |
| G6a-29 | More than 60 requests a minute on one account; another account at the same time | `429`; the other unaffected | A |
| G6a-30 | **Every** `/api/v1/client-portal` and `/client-requests` route as a worker, and as a PM who does not manage the job or site, crew names included | Worker: `403`. Manager: `403`, `404` or an empty list. Nothing written | A |
| G6a-31 | Client `inactive`, then `active`: old access and refresh tokens; the password; a set-password link used meanwhile; **a sign-in held across the switch off and on** | Old sessions dead; password works; link refused; the held session never works | A, G, R |
| G6a-32 | Budget: parallel reservations at a limit; a refused and an unknown send; counter down; day spent at sign-in; impossible settings | Never over; refunded and kept; challenge ended; "today"; start refused | A, R |
| G6a-33 | Waiting links: provider down, then up; day spent; a public reset while the CEO's invitation waits; two workers; a worker killed between send and store; user deactivated or address changed meanwhile; a password set during a send; a public reset after a CEO's row has closed; past 48 hours and 1 hour | Sent once; after midnight; the invitation still goes, as a person's; one sends; sent again, the second link works; none, or to the new address; nothing written; counted as public; not tried | A, R, G |

### 9.1 Deliberate breaks (each must turn a row red)

Drop the client filter from one list query (01); add one field to one answer (02); select `access_notes` in the site read (02, 03); skip the portal authority check (05); read the client's status only at sign-in (05); let the check pass with no provider (06); give `portal` the `auth` capability (04, registry test); show `display_name` for crew (02, 15); copy a photo unstripped (17); read a share's text from the report instead of the copy (17); share the portal's counters with Identity's (11); remove the public-form limit (12); put `cancelled` in the visible statuses (07); read the counter before updating it (32); ignore the row lease, or keep `by_person` when a row reopens (33).

---

## 10. DIFFERENCES FROM THE PROTOTYPE (for Track F)

| Prototype | Built |
|---|---|
| Invoices, quotes, variations, payments, credit notes, outstanding totals | "Not available yet"; no amounts |
| Several accounts per client, permissions, `Pending`, sign-in without a password | One account; invitation link; `invited`, `active`, `deactivated` |
| Different "not found" messages | One |
| Crew initial and first name from data; full description; site addresses derived from jobs | Staff-entered name and role; client summary; real sites |
| Timeline; document categories drawing, DWG, ZIP, other files | None of the first two; §3.3 categories; PDF, JPEG, PNG |
| Revoked share restored | A new share |
| Request routing, escalation and resulting job shown | Not shown to the client |
| Messages section; thread statuses Open, Awaiting, Closed | A tab of Requests; no status |
| Audit log in the browser | Server audit |
| Company name on the sign-in page | Not built |
| Recent activity | Not built |
| Job counts per site | Not built |
| Crew count on job cards | Not built |
| Other contacts | Not built |
| Visit time window | Not built |
| Request number | Not built |
| Document search and sort | Not built |
| Message count | Not built |

No screen may say that somebody "has been notified". Screens must also: say on every field staff write for clients that the client reads it; warn about pictures and PDF author names; on an `emergency` request show the company's phone and say that nobody is told at once (question 2).

---

## 11. COMMIT PLAN

### 11.1 Jobs, in order

| Job | Agent | Contents | May change |
|---|---|---|---|
| P2 | platform | **First, after `email-and-clock` is merged:** PA6a-07 | `server/platform/**`, its migration |
| I0 | module | **With P2:** Identity's part of §4.6 | `identity/**`, its migration, its pins in §11.2 |
| G0 | test | 32, 33, the staff half of 12 | tests |
| P1, T0 | platform, test | PA6a-01 to 06, 08, 09; port optional; §11.2. **Merged together** | `server/platform/**`, `server/tests/**` |
| I1 | module | Identity's exports | `identity/**` |
| O1 | module | Operational reads, column and key; tenant contact read | `operational/**`, `tenant/**`, migration, its pins in §11.2 |
| M1a | module | Schema, triggers, grants for §3.1, 3.2; accounts, links, waiting links | `portal/**`, migrations, registry, `drizzle.config.ts` |
| M1b | module | Sign-in, sessions, port provider | `portal/**` |
| P3 | platform | Make the port required | `server/platform/**` |
| M2 | module | Sites, jobs, crew, dashboard, names, summaries, field schemas | `portal/**` |
| G1 | test | 01 to 15, 23 to 25, 29 to 31 so far | tests |
| M3 | module | Requests | `portal/**` |
| G2 | test | 19 to 22, 26 | tests |
| R1 | module | Review Centre reads | `review_centre/**` |
| P4 | platform | PA6a-10 | `server/platform/files/**` |
| M4a / M4b | module | Share reports and photos / uploads | `portal/**` |
| G3 | test | 16 to 18, 28, rest of 22 | tests |
| M5, G4 | module, test | Conversations; G4: 27, and 01, 02, 23, 25, 30 on the new routes | `portal/**`, tests |

The platform, module and test engineers are the roster's three. Each commit passes `npm run check`, `npm run build` and `npm test`; each job first searches merged `backend` for tests that pin old behaviour. Migrations start at 0071.

### 11.2 Existing tests that will pin old behaviour (found by search; not run)

| Test | Pins | By |
|---|---|---|
| `platform/auth/jwt.test.ts`, `tenant-context.test.ts`; G0 `g0-31-35-tokens`, `g0-27-30`, `g0-37-38`; G1 `g1-28-31`; `platform/http/app.test.ts`, `testing-surface.test.ts`, `tenant-status-check.test.ts`, `user-authority-check.db.test.ts`, `modules-http.test.ts`, `tenant-api.db.test.ts`, `script-runtime.db.test.ts`; G3 `g3-400`, `g3-900`; G5 `g5-26` | Some sign or probe portal tokens with no `sid` and no account | P1, P3, T0 |
| `registry/build-registries.test.ts`, `platform/index.test.ts` | Capability lists, port requirements, origin rule, the export allowlist | P1, P2, P3 |
| `operational` and `identity` `infrastructure/schema.db.test.ts`; `g2-04-schema`, `g2-05-grants`, `g3-01-catalogue`, `g3-400-final`; identity `grants.db.test.ts` | Columns, tables and grants, the worker's included | O1, I0 |
| `platform/process/worker-pool.test.ts`, `platform/email/email-capability.test.ts` | Pool sizes (the counter adds one); message kinds and failures | P1, P2 |
| `platform/db/migrate.db.test.ts` | Schemas and `intelligence` tables | P2, M1a |
| Identity's e-mail, link and user tests | Message shape, delivery, user answers | I0, P2 |

---

## 12. QUESTIONS

### For the owner

**1. Is a password enough for clients to sign in?**
We suggest yes: clients only read, and ask, the frozen document leaves a second step for later, and e-mailed codes would take from the 100 e-mails a day that workers need. But someone who stole a client's password could read that client's sites, jobs, crew first names, shared documents, past requests and messages (**including any door code typed into one**) and send requests in their name. A code by e-mail at each sign-in is safer, and changes the frozen document.

**2. Nothing is sent to anybody when a client asks for something, or when you answer or share, until notifications are built. Is that acceptable for now, "Emergency" requests included?**
We suggest yes. Every screen says so, and the emergency one shows the company's phone number; without a number, "Emergency" is not offered. An e-mail alert now means more work and more of the 100 e-mails a day.

**3. Should clients see who is attending?**
We suggest yes: a first name and job title that the CEO or a manager types in for each worker, and until then "Team member". The system holds only one full name per person and should not guess. Showing no crew is less work, and changes the frozen document.

**4. If a client is marked "inactive", should their portal close at once?**
We suggest yes. A manager can mark their own clients inactive, and switch them on again, which opens the portal again, although only the CEO can remove portal access. Leaving it open until the CEO removes it is easy to forget.

**5. What documents should the portal carry at first?**
We suggest approved work reports, then photos (with the location removed), then certificates and method statements that the CEO or a manager uploads, as the frozen document lists. Photos go further than your earlier decision (D-38) that only the sender, the job's manager and the CEO see them: a client would see those shared one by one. Photos and uploads work only once the file store is chosen (the last phase). Leaving out uploads saves about three jobs.

**6. Are message threads needed at the start?**
We suggest building them last, and leaving them out if time matters. Without them a client can still ask (a "General enquiry"), but gets one answer and it ends there; a thread goes back and forth. Threads are about two more jobs.

**7. Is one sign-in for each client enough?**
We suggest accepting it for now, as the frozen document says. Two people at a client would share it, and the record cannot tell them apart. A sign-in for each person changes the frozen document and adds work.

### Settled by the architect (own)

Phase 2's sessions and links, in the portal's own tables; invitation link only; an address serves one client at a time, and may also be a staff address; `inactive` is read, never copied to the account; job descriptions never, a separate client summary; shares are copies, revocation final; a report photo is stripped, a PDF is not; visibility worked out on every read; requests and threads go to the routed PM, not every PM; the job link is on the request; every detail read audited; waiting links and budget figures of §4.6; the CEO alone manages accounts; a PM names only workers now on their jobs.

### Inherited by later phases

- **The job that builds commercial documents (D-07):** the money pages, their fields added to §4.4 and their audit types; amounts for this client only, never costs; `billing_query` can then name an invoice. Phase 6b (financial intelligence) waits for invoices (D-58) and adds nothing to the portal.
- **7 (notifications and automation):** telling the CEO and PM of new, emergency and escalated requests (writing `client_request_escalated`), and clients of answers and shares, inside the e-mail budget or another channel; portal Notifications. Automation may notify and escalate; never answer, decline, resolve or share.
- **8, 9:** reports and exports keep the field and scope rules; erasure of §3.6; lock-out; rate limits per address of caller once a proxy is trusted; Row Level Security on `portal`; production file store; pruning `sign_in_attempts` and the e-mail counts.
- **Track F:** §10.
