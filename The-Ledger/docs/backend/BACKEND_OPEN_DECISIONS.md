# THE LEDGER — BACKEND OPEN DECISIONS

Version: 1.9
Status: APPROVED — D-01 … D-16 approved by the owner on October 20, 2026; D-17 decided by the PM under the owner's delegation the same day; D-18 … D-24 decided by the owner on December 26, 2026, D-25 … D-31 on December 27, 2026, D-32 … D-42 on December 28, 2026, D-43 … D-51 on December 30, 2026, and D-52 and D-53 on December 31, 2026; D-59 and D-60 the same day; D-54 … D-58 decided by the PM the same day, left to the PM by the owner
Date: December 31, 2026
Authority: Backend Documentation Reconciliation Pass

---

## PURPOSE

The backend documents, the frozen domain documents, the canonical context and the frontend prototype disagree in a number of places. Some disagreements are mechanical (wrong schema name, stale phase number) and have been corrected directly — see the Reconciliation Log at the end of this document. The rest need an owner decision. This document lists each one with a recommended answer.

D-01 to D-16 were approved as written on October 20, 2026, and their "Docs changed on approval" lists have been applied. Changing an approved decision needs a new owner decision recorded here.

---

## PRECEDENCE RULE (for reference)

When sources disagree, the order is:

1. `docs/ai-context/LEDGER_CANONICAL_CONTEXT.md` (doctrine)
2. Frozen domain documents (`docs/domain/`)
3. Backend architecture documents (`docs/backend/`)
4. Frontend prototype behaviour (`client/src/lib/` engines, `mockData.ts`)

The frontend engines are reference behaviour, not specification. Where an engine disagrees with a frozen domain document, the domain document wins and the difference is listed in the phase handoff.

---

## DECISION INDEX

| ID | Topic | Blocks | Status |
|---|---|---|---|
| D-01 | Worker notifications | Phase 7 | APPROVED |
| D-02 | Role model in the backend | Phase 2 | APPROVED |
| D-03 | Site as an entity | Phase 3 | APPROVED |
| D-04 | Typed submissions vs the generic review item | Phase 4 | APPROVED |
| D-05 | Hard deletes | Phase 3 onward | APPROVED |
| D-06 | Where the job-closure check lives | Phase 4 | APPROVED |
| D-07 | Commercial documents (invoices, quotes, variations, credit notes, payments) | Invoice parts of Phase 5, Phase 6a financial views | APPROVED |
| D-08 | Client Portal additions (conversations, milestones, deliverables, revocation) | Phase 6a | APPROVED |
| D-09 | Payroll export format | Payroll export in Phase 5 | APPROVED |
| D-10 | Redis | Phase 0, Phase 9 | APPROVED |
| D-11 | File storage | Phase 4 (uploads) | APPROVED |
| D-12 | Database hosting for development and tests | Phase 0 | APPROVED |
| D-13 | Frontend integration strategy | Track F | APPROVED |
| D-14 | Backend tooling | Phase 0 | APPROVED |
| D-15 | Tenant provisioning surface | Phase 1 | APPROVED |
| D-16 | CLAUDE.md backend instruction | Phase 0 | APPROVED |
| D-17 | Approval → financial record: one transaction | Phases 4 and 5 | APPROVED (PM, owner-delegated) |
| D-18 | One instance and one database per company | Phase 2, Phase 9, Track O | APPROVED (owner, December 26, 2026) |
| D-19 | Leavers: archive, reactivate, end of archive, erase | Phase 2 (archive and reactivate); Phase 9 (the rest) | APPROVED (owner, December 26, 2026) |
| D-20 | Two-factor sign-in | Phase 2 | APPROVED (owner, December 26, 2026) |
| D-21 | The other Phase 2 answers | Phase 2 | APPROVED (owner, December 26, 2026) |
| D-22 | Workers' second sign-in step; submission limits | Phases 2, 3, 4 | APPROVED (owner, December 26, 2026) |
| D-23 | Archiving only stops sign-in | Phases 3, 4, 4a, 5, Track F | APPROVED (owner, December 26, 2026) |
| D-24 | Checks before an operator helps someone back in | Phase 2 | APPROVED (owner, December 26, 2026); the text of the procedure is not agreed yet |
| D-25 | Managers see everything, change only their own | Phases 3, 4a | APPROVED (owner, December 27, 2026) |
| D-26 | Pay rates: CEO only; managers ask | Phases 3, 4, 5 | APPROVED (owner, December 27, 2026) |
| D-27 | Late hours wait for the CEO | Phases 3, 4, 5 | APPROVED (owner, December 27, 2026) |
| D-28 | Clients: managers' rights | Phase 3 | APPROVED (owner, December 27, 2026) |
| D-29 | Removing client and contact details; old addresses | Phase 3, Phase 9 | APPROVED (owner, December 27, 2026) |
| D-30 | Cancelling a job that loses work | Phases 3, 4 | APPROVED (owner, December 27, 2026) |
| D-31 | The other Phase 3 answers | Phase 3 | APPROVED (owner, December 27, 2026) |
| D-32 | A manager approves hours they typed in or closed | Phases 4, 5 | APPROVED (owner, December 28, 2026) |
| D-33 | A worker's correction of hours: the ceiling | Phase 4 | APPROVED (owner, December 28, 2026) |
| D-34 | A grace period after a worker is taken off a job | Phases 3, 4 | APPROVED (owner, December 28, 2026) |
| D-35 | Late costs wait | Phases 4, 5 | APPROVED (owner, December 28, 2026) |
| D-36 | A leaver's rejected work, and corrections on decided items | Phases 4, 5 | APPROVED (owner, December 28, 2026) |
| D-37 | Costs in another currency | Phase 4 | APPROVED (owner, December 28, 2026) |
| D-38 | The place stored in a photo | Phase 4 | APPROVED (owner, December 28, 2026) |
| D-39 | Closing a job: everything unfinished is confirmed | Phases 3, 4, 4a, 5 | APPROVED (owner, December 28, 2026) |
| D-40 | Unacknowledged safety and critical problems | Phases 3, 4 | APPROVED (owner, December 28, 2026) |
| D-41 | The CEO lifts an account's limits | Phases 2, 3, 4 | APPROVED (owner, December 28, 2026) |
| D-42 | Only open jobs let a manager open jobs at a site | Phase 3 | APPROVED (owner, December 28, 2026) |
| D-43 | Equipment: a manager may add it; the CEO approves | Phase 4a | APPROVED (owner, December 30, 2026) |
| D-44 | Missing stock: a manager's write-off request | Phase 4a | APPROVED (owner, December 30, 2026) |
| D-45 | Stock at another manager's site | Phase 4a | APPROVED (owner, December 30, 2026) |
| D-46 | The other Phase 4a answers | Phase 4a | APPROVED (owner, December 30, 2026) |
| D-47 | Pay follows the hours worked | Phases 3, 4, 5 | APPROVED (owner, December 30, 2026) |
| D-48 | A cost added by a manager or the CEO | Phases 4, 5 | APPROVED (owner, December 30, 2026) |
| D-49 | The client charge does not follow the cost | Phase 5 | APPROVED (owner, December 30, 2026) |
| D-50 | A manager sees their job's full labour cost | Phases 4, 5 | APPROVED (owner, December 30, 2026) |
| D-51 | The other Phase 5 answers | Phase 5 | APPROVED (owner, December 30, 2026) |
| D-52 | Phase 6 is built in part | Phase 6 | APPROVED (owner, December 31, 2026) |
| D-53 | What accounting receives, and who sees it | Phase 6 | APPROVED (owner, December 31, 2026) |
| D-54 | The first accounting system | Phase 6, part 6.4 | DECIDED (PM, left to the PM by the owner, December 31, 2026) |
| D-55 | A pass issued a moment "in the future" | Phase 0 | DECIDED (PM, left to the PM by the owner, December 31, 2026) |
| D-56 | Two older lines of the canonical context | Canonical context | DECIDED (PM, left to the PM by the owner, December 31, 2026) |
| D-57 | The e-mail service | Phases 0, 2 | DECIDED (PM; the owner asked for a free option, December 31, 2026) |
| D-58 | The client portal is planned before financial intelligence | Phases 6a, 6b | DECIDED (PM, left to the PM by the owner, December 31, 2026) |
| D-59 | The client portal: seven answers | Phase 6a | APPROVED (owner, December 31, 2026) |
| D-60 | E-mail is not set up for now | Phases 2, 6a | APPROVED (owner, December 31, 2026) |

---

## D-01 — Worker notifications

**Conflict.**
- Canonical context, Notification Doctrine: "Worker: no access".
- Backend docs (Domain, Service, Auth): "Worker: no notification access", yet the same docs route `review_approved` and `review_rejected` to the submitting worker.
- `REJECTION_DOMAIN.md` (frozen): the submitter must be notified in-platform with the rejection reason verbatim; approval of a resubmission also notifies the submitter.

**Options.**
- A. Workers get no notifications; they see outcomes only in their submission history.
- B. Workers get a narrow, worker-scoped outcome feed: their own `review_approved` / `review_rejected` notices only.
- C. Workers get full Notification Centre access.

**Recommendation: B.** It satisfies the frozen Rejection Domain without giving workers the Notification Centre. Worker notices carry submission type, job name, outcome and (for rejections) the reason. They never carry amounts, rates or other financial values. Workers cannot see any other notification type. The Notification Centre itself stays CEO/PM only.

**Docs changed on approval.** Canonical context (Notification Doctrine RBAC line), BACKEND_DOMAIN_ARCHITECTURE.md (Notification RBAC), BACKEND_SERVICE_ARCHITECTURE.md, BACKEND_INFRASTRUCTURE_ARCHITECTURE.md (Notification RBAC), BACKEND_ARCHITECTURE_SUMMARY.md (Notification Model table).

---

## D-02 — Role model in the backend

**Conflict.**
- Backend Auth doc: four fixed roles (`ceo`, `pm`, `worker`; `client` via the portal), one role per user, permissions derived from role and job assignment, no permission table in v1. It also says the role should be stored as a relation to allow multi-role later.
- Frontend: users hold several `roleIds`; the role editor saves editable permission keys (`view_jobs`, `manage_invoicing`, …) and display tags (Owner, Supervisor, Driver, …). Nothing enforces the keys (audit R4-21).
- Owner note: roles and permissions are to be redesigned entirely; until then, permission keys are not enforced and PM visibility is not changed.

**Recommendation.**
- The backend enforces only the four **doctrine roles**. They are what the Approval, Financial Visibility and Portal rules are written against, and the redesign must keep them (CLAUDE.md RBAC rules).
- Store role as a relation (`identity.user_roles`), but allow exactly one doctrine role per user in v1.
- Store the frontend's custom roles and permission keys as data (`identity.custom_roles`) so nothing is lost, but **do not enforce them**. Enforcement is designed in the roles redesign.
- PM scope stays as documented (own jobs and sites). No change to what a PM sees. *(Replaced by D-25 for what a PM sees; what a PM may change is as here.)*
- Display tags (Owner, Supervisor, …) are profile labels, not authorisation.

**Docs changed on approval.** BACKEND_AUTH_ARCHITECTURE.md (Role Assignment, Multi-Role), BACKEND_DATA_ARCHITECTURE.md (identity aggregates).

---

## D-03 — Site as an entity

**Conflict.** The frozen Site Domain requires Client → Site → Job, and invariants 13–14 require every job to have a site. The frontend has no Site entity; a job carries `locationAddress`, coordinates, access instructions and site contacts directly.

**Recommendation.** Implement Site exactly as frozen. When frontend data is imported or seeded, create one site per distinct (client, address) pair and move access instructions and site contacts onto it. Job keeps a read-only `siteAddress` in API responses so the frontend can migrate gradually. Access notes stay excluded from all portal projections (invariant 27).

**Docs changed on approval.** None (the backend docs already follow the Site Domain). Track F gains a "Site screens" item.

---

## D-04 — Typed submissions vs the generic review item

**Conflict.** The domain defines separate Timesheet, Report, Expense and Issue submissions, with timesheets created automatically at shift end and stock/equipment usage embedded in the report. The frontend uses one generic `ReviewItem` carrying arrays of labour, material, equipment, expense and upload payloads.

**Recommendation.** The backend follows the domain: four typed submission aggregates. The Review Centre exposes a **unified queue query** (`GET /api/v1/review-centre/queue`) that returns all pending submissions in one list with a common summary shape, so the Review Centre screens keep a single list. Mixed payloads from the prototype's offline queue are split into typed submissions at intake.

**Docs changed on approval.** BACKEND_API_ARCHITECTURE.md (queue endpoint note).

---

## D-05 — Hard deletes

**Conflict.** The frontend hard-deletes clients, workers, jobs, equipment, stock items, assets, invoices and roles. Doctrine forbids deleting rejected submissions, financial records and audit entries, and the domains define lifecycle exits (job cancellation, site archive, asset retirement, stock item discontinuation, worker deactivation).

**Recommendation.** No hard delete endpoints in API v1. Every "delete" becomes the entity's lifecycle exit: archive, deactivate, discontinue, cancel or retire, each audited. The only exception is a **draft** record with no references (for example a draft job with no assignments), which may be discarded and is still audited.

**Docs changed on approval.** BACKEND_API_ARCHITECTURE.md (new "No hard deletes" rule), BACKEND_DATA_ARCHITECTURE.md (write model characteristics).

---

## D-06 — Where the job-closure check lives

**Conflict.** BACKEND_DOMAIN_ARCHITECTURE.md says Operational Core consumes a `SubmissionApproved` event "to check pending submission count before financial closure". No module produces `SubmissionApproved`, and counting via events would be eventually consistent, so a job could close while a submission is still pending (breaks invariant 29). Calling the Review Centre from Operational Core would break the downward dependency direction.

**Recommendation.** Financial closure (`pending_closure → closed`, CEO only) is a Review Centre use case, `ConfirmJobFinancialClosure`, matching the Review Centre permissions table, which already lists "Job Financial Closure — CEO only". In one transaction it:
1. locks the job row (`SELECT … FOR UPDATE`),
2. checks there are no pending submissions for the job in its own schema,
3. calls Operational Core's public `transitionJobStatus(jobId, 'closed')`,
4. writes the audit entry and the `JobClosed` outbox event.

Submission intake takes the same job row lock, so a submission cannot slip in during closure. Operational Core consumes no submission events.

**Technical wording (PM, December 25, 2026; the decision is unchanged).** The Phase 3 specification describes how this is built: the lock is `FOR NO KEY UPDATE` on the job row (intake takes `FOR SHARE`), because a plain `FOR UPDATE` conflicts with foreign-key checks; step 3 is a CEO-only port that Operational implements, not a public `transitionJobStatus`, so nothing else can close a job; and Operational writes the audit entry and `JobClosed`, because each type has one owning module. All of it stays in the one transaction.

**Docs changed on approval.** BACKEND_DOMAIN_ARCHITECTURE.md (Operational Core "Consumes Events"), BACKEND_SERVICE_ARCHITECTURE.md (Review Centre public API), BACKEND_DATA_ARCHITECTURE.md (transaction boundary 7).

---

## D-07 — Commercial documents

**Conflict.**
- The domain model marks the invoice lifecycle as PARTIAL (structure exists; line selection, sending and payment tracking undefined).
- The frontend has two separate invoice stores: Invoice Builder drafts (`INV-…`) and Finance invoices (`EXB-…`).
- `CLIENT_PORTAL_DOMAIN.md` v1.1 shows quotes, approved variations, credit notes and payment history to clients, but no backend document defines these entities, their owners or how a credit note or payment relates to the Approval Doctrine.

**Recommendation.**
- Before any invoice, quote, variation, credit note or payment backend work, run a short domain definition session to produce a frozen `COMMERCIAL_DOCUMENTS_DOMAIN.md`.
- Proposed starting position for that session:
  - one Invoice aggregate with a status lifecycle starting at `draft` (this answers the two-list question: a builder draft *is* an invoice in `draft`),
  - quotes and variations are commercial documents, not financial records,
  - a credit note is a financial correction and needs CEO approval,
  - payments are recorded against invoices, are audited, and never alter approved records.
- Phases 0–4 do not depend on this. Phase 5 builds `InvoiceLineItem` creation from approved billable expenses (already frozen) but not the invoice document itself.

**Docs changed on approval.** New domain document; BACKEND_DATA_ARCHITECTURE.md and BACKEND_SERVICE_ARCHITECTURE.md gain owners for the new aggregates once the domain is frozen.

---

## D-08 — Client Portal additions

**Conflict.** The frontend portal has conversation threads, project milestones and deliverables, and audited document-access revocation. The backend docs' `portal` schema lists only accounts, sessions, document shares and client requests.

**Recommendation.**
- Conversations (threads and messages): owned by the Client Portal module, `portal` schema. Staff replies come through `/api/v1/client-requests/` (PM/CEO); portal users through `/portal/v1/`. *(Not built for now: D-59.)*
- Milestones and deliverables: owned by Operational Core as part of the job (they describe the work), shown to clients only through portal projections.
- Document revocation: a status change on `DocumentShareRecord` (`active → revoked`), audited, never a delete.
- The 15 portal audit event types in the canonical context are adopted as the portal audit catalogue. *(Since D-59: the list in Phase 6a §8.)*

**Docs changed on approval.** BACKEND_DOMAIN_ARCHITECTURE.md, BACKEND_DATA_ARCHITECTURE.md, BACKEND_SERVICE_ARCHITECTURE.md (Client Portal and Operational Core sections).

---

## D-09 — Payroll export format

**Conflict.** The domain fixes the employee/contractor split but not the export file format or field mapping (PARTIAL).

**Recommendation.** Phase 5 builds `PayrollRecord` aggregation by worker, period and classification, plus one generic CSV export per classification segment, matching the prototype's payroll export columns. Provider-specific formats wait for a named payroll provider.

**Amended by D-51 and D-47 (December 30, 2026).** The columns differ from the prototype's, and the file pays the hours worked.

**Docs changed on approval.** BACKEND_IMPLEMENTATION_ROADMAP.md already reflects this proposal.

---

## D-10 — Redis

**Conflict.** The summary and infrastructure docs list Redis (rate limiting, caching), but v1 runs as a single instance on Replit and the queue is already in PostgreSQL.

**Recommendation.** No Redis in v1. Rate limiting uses an in-process token bucket behind an interface; caching is not added until measured. Redis (or a Postgres-backed limiter) comes in only with horizontal scaling.

**Docs changed on approval.** BACKEND_INFRASTRUCTURE_ARCHITECTURE.md (environment variables), BACKEND_API_ARCHITECTURE.md (rate limiting implementation), BACKEND_ARCHITECTURE_SUMMARY.md (API and infrastructure tables).

---

## D-11 — File storage

**Conflict.** The docs require S3-compatible object storage with signed URLs; no provider is chosen and Replit is the only current host.

**Recommendation.** A `FileStorage` interface (put via signed upload, get via signed URL, tenant-prefixed keys). A local-disk adapter for development and tests; the production adapter (any S3-compatible service) is chosen in Phase 9. File bytes never go in the database (unchanged).

**Docs changed on approval.** BACKEND_INFRASTRUCTURE_ARCHITECTURE.md (File Storage).

---

## D-12 — Database hosting for development and tests

**Question.** Where do the development and test databases run? The integration tests need a real PostgreSQL (schemas, RLS, database roles).

**Options.**
- A. A hosted PostgreSQL project (for example Neon, which Replit also uses) with separate `dev` and `test` databases.
- B. Local PostgreSQL installed on Windows.
- C. Docker with Testcontainers (needs Docker Desktop).

**Recommendation: A**, unless you would rather keep everything local. It needs no local install, matches what Replit will use, and supports RLS and roles. Only synthetic seed data goes into it. Tests read `DATABASE_URL_TEST` and refuse to run against any database whose name does not end in `_test`.

**Docs changed on approval.** BACKEND_INFRASTRUCTURE_ARCHITECTURE.md (environment variables).

---

## D-13 — Frontend integration strategy

**Question.** When and how does the frontend switch from mock data to the API?

**Recommendation.**
- Backend phases are built API-first while the frontend stays on mock data. Each phase is tested at the API level only.
- After the Phase 5 gate (the full submission → approval → financial record pipeline works), Track F switches the frontend one page group at a time behind a data-source switch (`VITE_DATA_SOURCE=mock|api`), with the Playwright suite run in both modes.
- `deploy/replit-public` stays mock-only permanently and never receives backend wiring.

**Docs changed on approval.** BACKEND_IMPLEMENTATION_ROADMAP.md already reflects this proposal.

---

## D-14 — Backend tooling

**Recommendation.**
- Tests: Vitest for unit tests, Vitest + Supertest for API integration tests against the test database. Playwright stays for the UI.
- JWT: `jose`, with ES256 keys for the platform token and a separate key for the portal token.
- Passwords: `bcryptjs`, cost 12 (pure JavaScript, so no native build on Windows or Replit).
- Logging: `pino` structured JSON with `requestId`; the current request logger that prints whole response bodies is removed (it breaks the "no financial amounts in logs" rule).
- Migrations: `drizzle-kit generate` with committed SQL migrations. `drizzle-kit push` is not used outside throwaway local databases.
- `passport`, `passport-local`, `express-session`, `memorystore` and `connect-pg-simple` are removed once JWT auth lands.

**Docs changed on approval.** BACKEND_INFRASTRUCTURE_ARCHITECTURE.md (runtime section).

---

## D-15 — Tenant provisioning surface

**Conflict.** The summary lists `/api/v1/tenant/ (admin provisioning)`, but the multi-tenancy doc says platform administrators work outside the tenant JWT model in a separate console.

**Recommendation.** v1 provisioning, suspension, reactivation and termination run through a command-line script (`npm run -s tenant -- provision …`), audited, with no HTTP surface. `/api/v1/tenant/` exposes only the signed-in CEO's own company configuration (read and update). An admin console is future work.

**Docs changed on approval.** BACKEND_API_ARCHITECTURE.md (namespace row is already annotated), BACKEND_MULTITENANCY_ARCHITECTURE.md (provisioning step 1).

---

## D-16 — CLAUDE.md backend instruction

**Conflict.** `CLAUDE.md` says "Backend implementation is intentionally deferred. Do not introduce backend architecture unless explicitly requested." Every backend session would have to be told otherwise.

**Recommendation.** Replace that paragraph with:

> Backend implementation is authorised (October 2026) and follows `docs/backend/BACKEND_IMPLEMENTATION_ROADMAP.md`. Backend work happens only on branches from `main`. The frontend stays mock-driven until Track F switches each page group; `deploy/replit-public` stays mock-only.

**Docs changed on approval.** CLAUDE.md.

---

## D-17 — Approval → financial record: one transaction

**Conflict.** Raised by the Phase 0 specification (OQ-16).
- BACKEND_DATA_ARCHITECTURE.md (Write Consistency Requirements, Transaction Boundary 2, "How operational truth becomes financial truth" step 4) requires approval status, financial record, audit entry and outbox event in **one ACID transaction**.
- BACKEND_EVENT_ARCHITECTURE.md (catalogue and subscriber registry), BACKEND_SERVICE_ARCHITECTURE.md (inter-module example) and the roadmap's Phase 5 had Financial Normalization create the record later, in a `TimesheetApproved` / `ReportApproved` / `ExpenseApproved` **subscriber**.
- A direct call from the Review Centre to Financial Normalization would point upward in the module dependency direction, which the architecture forbids.

**Decision (PM, under the owner's delegation, October 20, 2026).**
- Approving a submission and creating its financial records happen in **one transaction**. An approved submission can never exist without its financial records, and a failure creates neither.
- The dependency stays downward through **dependency inversion**: the Review Centre's public surface defines an approval-effects port (one handler per submission type, called with the approval's Unit of Work and the approval reference). Financial Normalization implements it. The composition root (the process entry points, via the module registry) wires the implementation in. Review Centre code never imports Financial Normalization.
- The approval events (`TimesheetApproved`, `ReportApproved`, `ExpenseApproved`) are still written to the outbox in the same transaction, for notifications, the activity feed and reporting. Financial Normalization no longer subscribes to them.
- The `*EntryCreated` / `*RecordCreated` events Financial Normalization writes in that transaction are unchanged, so Accounting Integration, Financial Intelligence, Inventory & Asset and Reporting still react asynchronously.
- The Phase 0 platform provides what this needs (passing the caller's Unit of Work across modules; a registry slot or typed port registration) as specified in PHASE-0-infrastructure.md.

**Why.** It is the only option that meets the data architecture's explicit consistency requirement. A subscriber could leave a human-approved item with no financial record for as long as delivery takes, or for ever if the subscriber dead-letters, which is a silent financial gap. The approval reference and the record are created together, which keeps the Phase 5 gate simple. Dependency inversion keeps the dependency direction intact.

**Docs changed.** BACKEND_EVENT_ARCHITECTURE.md (catalogue consumers, subscriber registry), BACKEND_SERVICE_ARCHITECTURE.md (Review Centre and Financial Normalization public surfaces, inter-module example), BACKEND_DOMAIN_ARCHITECTURE.md (Financial Normalization "Consumes Events"), BACKEND_IMPLEMENTATION_ROADMAP.md (Phase 4 and Phase 5).

---

## D-18 — One instance and one database per company

**Decision (owner, December 26, 2026).**
- Each company gets its own running copy of The Ledger (an **instance**) and its own database, set up by an operator. Several companies never share one instance. A demo company is a company: it has an instance of its own.
- Everyone runs the same code. Only settings and secrets differ. There is no per-company branch or patch.
- `company_id` and all four isolation layers stay, as a safety net. Phase 1 is not reworked.
- An e-mail address is unique within an instance.
- The `provision` command refuses a second company. Tests that need two companies keep working.
- A repeatable process to set up, update and back up each company joins the roadmap (Track O).

**Design rulings (PM).**
- The refusal lives in the use case, not only in the command line. It counts companies **of every status**, terminated ones included, under a lock, so that two runs at once cannot both succeed.
- It is on by default. The tests' way round it is explicit and works only against a database whose name ends in `_test` (the D-12 rule). It cannot be switched on for a real company's database.
- Phase 9's Row Level Security must not hide the existing company from this count. The count needs a stated exemption, or the refusal would silently stop working.
- A company that leaves has its whole instance closed: a last backup if it is owed one, then the database is removed. Nothing has to be freed inside a shared database.

**Replaces.** The "all tenants share a single database instance" strategy of BACKEND_MULTITENANCY_ARCHITECTURE.md v2.1.

**Docs changed.** BACKEND_MULTITENANCY_ARCHITECTURE.md, BACKEND_ARCHITECTURE_SUMMARY.md, BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, BACKEND_IMPLEMENTATION_ROADMAP.md.

---

## D-19 — Leavers: archive, reactivate, end of archive, erase

**Decision (owner, December 26, 2026).**

1. **Archive.** Deactivating someone archives their account and holds their e-mail address. The word people see is "archived", never "erased".
2. **Reactivate.** While the account is archived, a CEO can reactivate it. The CEO must confirm the role first, and is prompted to check the e-mail address, current jobs, pay rate and equipment (the last three as those phases are built). The person sets a new password by link. Old sessions stay ended.
3. **How long.** Each company sets it: 60 days as standard, shorter, longer, or permanent. Permanent may become a paid extra later.
4. **When it ends,** the name and e-mail address are removed. Work and audit records stay, under an anonymous label. The address is free again, and someone who returns gets a new account.
5. **Erase.** A real erase command exists for legal requests. It does not wait for the archive to end.
6. The setting, the timer and the erase command may be a later phase (Phase 9). Phase 2 must not block them.

**Design rulings (PM).**
- Stored names stay as they are: status `deactivated`, event `UserDeactivated`, audit type `user_deactivated`. Screens and messages say "archived".
- After a reactivation neither the old password nor the old two-factor set-up works.
- Every reactivation needs the CEO's password and code, whatever the role. It ends the person's old two-factor set-up, and it could otherwise be used from an unlocked screen to let a dismissed person back in.
- A changed e-mail address is kept in a history that a CEO can read, because whoever holds the address can act as that person. It is removed with the name.
- Creating a user with an archived person's address is refused, and the answer points to the reactivation.
- Someone who was invited and never signed up has nothing to archive. Cancelling the invitation frees the address at once.
- Until the timer exists nothing expires: every leaver stays archived.
- **The end of an archive waits** while the person still has a submission in review (REJECTION_DOMAIN, Submitter No Longer Employed), an open shift, late hours that no CEO has decided on (D-27), or approved hours that no payroll export contains. Without this, a last pay file could name nobody. It does not wait for equipment or a van still held; those stay on the attention lists. The Phase 9 job learns all of these through ports, because Identity cannot read those modules.
- A backup taken before a name was removed still holds it. After any restore, finished archives and erasures are applied again (Track O).

**Docs changed.** BACKEND_IMPLEMENTATION_ROADMAP.md (Phases 2 and 9). The event and audit additions (`UserReactivated`, `user_reactivated`) join their documents when the Phase 2 specification is approved.

---

## D-20 — Two-factor sign-in

**Decision (owner, December 26, 2026).**
- Two-factor sign-in is part of Phase 2. It is **required for every CEO and project manager**, with a standard authenticator app such as Microsoft Authenticator.
- Changing who is a CEO needs the acting CEO's password **and** a code.
- The design covers first-time set-up, recovery codes, a lost phone (a CEO resets staff; the operator resets a CEO), encrypted secrets, reused codes and guess limits.
- The owner is asked before anything else is installed.

**Design rulings (PM).**
- Time-based codes as every common app expects: RFC 6238, SHA-1, six digits, 30 seconds. Built on Node's own `crypto`. **No package is installed for it.**
- A correct password alone gives a short-lived challenge, never a session.
- **A password alone never sets up an authenticator.** Set-up also needs proof from the person's mailbox, by link. Otherwise someone with a stolen password could enrol their own phone first.
- A password reset neither skips nor clears two-factor.
- A reset by a CEO or the operator ends the person's sessions, and they set up again by link. A CEO resets project managers and workers only. A CEO who is locked out uses a recovery code or the operator.
- A worker who becomes a project manager sets up two-factor before their first session in the new role. (Workers: replaced by D-22, a code by e-mail.)
- Secrets are encrypted with a key that belongs to one instance, is kept outside the database and carries a key id, so that it can be replaced.

**Replaces.** "Multi-Factor Authentication (Future)" in BACKEND_AUTH_ARCHITECTURE.md v2.2.

**Docs changed.** BACKEND_AUTH_ARCHITECTURE.md, BACKEND_INFRASTRUCTURE_ARCHITECTURE.md, BACKEND_IMPLEMENTATION_ROADMAP.md (Phase 2 scope and gate).

---

## D-21 — The other Phase 2 answers

**Decision (owner, December 26, 2026).**
- The e-mail service is chosen later (OQ2-07).
- `bcryptjs` may be installed from the official npm registry at a pinned version (OQ2-43). Version **3.0.3**, exact, with no range. It has no dependencies and ships its own type definitions, so no second package is needed. It is installed when Phase 2's code starts, not before.
- The operator can rescue a CEO who is locked out (OQ2-40).
- The operator's commands to free e-mail addresses are **removed** (OQ2-41: UC2-24, UC2-25), with their tests and the terminated-company exception to the last-CEO rule. D-18 makes them unnecessary.
- A CEO's password is asked for again for changes to who is a CEO (OQ2-42), now with a code (D-20).

**Design ruling (PM).** Against a hostile or taken-over CEO account, the operator's rescue replaces that account in one step, so that it cannot undo the rescue. It may archive the only active CEO, because the same step creates the new one. No route in the product can do this.

---

## D-22 — A second sign-in step for site workers, and limits on what one account can submit

**Decision (owner, December 26, 2026).**
- Site workers also need a second step: a **one-time code sent to their e-mail**, not an authenticator app.
- CEOs and project managers keep the app and **cannot use e-mail codes instead**.
- The codes have an expiry, single use, guess limits and resend limits, with tests.
- Workers cannot sign in without the e-mail service, so this stays off outside tests until the owner chooses one.
- A worker who becomes a project manager must set up the app.
- Someone who gets into a worker's account must not be able to flood a project with reports: Phase 4 gets sensible submission limits.

**Design rulings (PM).**
- One second step per role, decided from the role at that moment. App codes and recovery codes are refused for a worker; e-mail codes are refused for a CEO or project manager.
- A project manager who becomes a worker uses e-mail codes from then on. Their app set-up stays stored and unused, and works again if they are promoted back; otherwise a demotion and promotion would be a way round the checks on a two-factor reset.
- The API sends the code itself during sign-in, and only after a right password. The code is never in an event, the outbox, the audit log or a log file.
- **Every** change of role needs the CEO's password and code, not only one that touches a CEO. Otherwise an unlocked CEO screen could turn a project manager into a worker and so swap their app for an e-mailed code.
- **Submission limits** (Phase 4 §4.15, Phase 3 §4.6) cover reports, expenses, issues, corrections, shift records and hours entered by hand, for every role. Per account: 100 items in 24 hours and 200 in 7 days; on one job 80 and 150; own shift records 50 and 100; hours entered for others 200 and 400. Reviewers are warned earlier. This departs from the frozen REJECTION and EXPENSE texts, which set no limit on corrections, and from TIMESHEET, because a waiting item can miss a job that closes.
- A code lives 10 minutes and works once. Wrong codes: 5 in 15 minutes, 30 in 30 days. Codes sent: 1 a minute, 5 an hour, 10 a day. The way out is to wait or to reset the password.

**Replaces.** "Workers are not offered it in v1" in D-20's rulings.

**Docs changed.** BACKEND_AUTH_ARCHITECTURE.md, BACKEND_IMPLEMENTATION_ROADMAP.md (Phases 2 and 4). The detail is in the Phase 2, 3 and 4 specifications.

---

## D-23 — Archiving only stops the person signing in

**Decision (owner, December 26, 2026).**
- Archiving an account only stops that person signing in. Their jobs, assignments, rates and history stay connected, and other people can carry on and finish the jobs.
- After a reactivation, finished work must not come back as current work, for example in the calendar.
- Someone who is reactivated **can correct work that was rejected before they left**. REJECTION_DOMAIN's "no correction is possible because the submitter no longer has platform access" holds only while they are archived; its text is not changed.
- Each phase that builds one of these parts tests it: Phases 3, 4, 4a and 5, and Track F for the calendar screen.

**Design rulings (PM).**
- No module reacts to `UserDeactivated` by unassigning, closing, ending or hiding work.
- **The same hours are not paid twice without a person confirming it.** A returner can correct old hours that a manager has typed in meanwhile. Approving hours that overlap approved hours needs a named confirmation, and not from a project manager who typed either of them. A CEO may confirm hours they typed themselves, since a company may have one CEO and no one else to ask; the audit entry then says that they did (Phase 4 §4.3 and §4.7, Phase 5 §4.7). **Changed by D-32:** a project manager who typed either of them may now confirm too, and the entry says so.
- An open job past its end date still shows today, marked overdue. It is not finished work.
- What counts as current work is read from the state of the job and the assignment, never only from whether the person's account is active.

---

## D-24 — Checks before an operator helps someone back in

**Decision (owner, December 26, 2026).** Two-factor protects an account only once it is set up; that is accepted, because CEOs and project managers must set up their app at first sign-in, before they get in (OQ2-51). A short written procedure says how an operator checks who is asking before a rescue, a reset of a CEO's two-factor or a corrected address (OQ2-52): ring back on a number already on file, never use contact details from the request, log every case. The draft is OPERATOR_IDENTITY_CHECK.md; it takes effect when the owner agrees its text.

---

## D-25 — Managers see everything, and change only their own

**Decision (owner, December 27, 2026).** A project manager sees all of the company's clients, sites, jobs, workers and schedule. They can change only their own. The one exception is pay rates (D-26). This replaces "no change to what a PM sees" in D-02; permission keys are still not enforced until the roles redesign.

**Design rulings (PM).**
- "Their own" keeps its meaning: jobs and sites whose assigned PM they are, and clients under D-28.
- **Opening a job is a change.** A PM may open one at a site assigned to them or where they already have a job, as before, and not at every site they can now see. The CEO opens it elsewhere. **Narrowed by D-42:** only an open job there counts.
- A write on a row the PM can see and may not change answers `403`; `404` stays for unknown ids and other companies.
- **Submissions and money are not in the list.** The review queue, approvals and financial records stay on a PM's own jobs.
- **A PM sees a worker's classification** (employee or contractor), read only. WORKER_CLASSIFICATION_DOMAIN hid it; asked separately, the owner answered the same day that it should be available, and the document is amended. Only the CEO sets or changes it. Workers do not see it.

---

## D-26 — Only the CEO sets pay rates; a manager asks

**Decision (owner, December 27, 2026).** Only the CEO sets pay rates, normal and special. A manager can ask for a rate in the app; the CEO approves or declines. Managers see a worker's rate only on timesheets they check. A request changes nothing until the CEO approves it. The request and the decision are in the history. The rate that prices a shift is the one already in the system when the shift ended.

**Design rulings (PM).**
- A request is for the normal rate or a special job rate of a worker on one of the PM's own open jobs. Only the person who asked and the CEO see it. It never shows the PM the rate in force.
- An approved rate counts from the moment of approval, never from the request.
- **A special rate belongs to the job and the worker, not to one assignment.** Otherwise a PM could change someone's pay by removing them from a job and adding them again.
- Nobody asks for, approves or sets their own rate.
- "Timesheets they check" means timesheets of jobs they manage. A PM's financial records of labour show hours, not the rate or the value of a single record. The rate stays hidden on hours the PM typed or closed for someone, and on late hours: they do not check those. The labour total of their own job counts only the entries whose rate they may see, and says how many hours it leaves out; otherwise the change in the total would give the rate away. The owner confirms this with the Phase 5 plan. **Changed by D-32:** hours the PM typed or closed for someone are now checked by them, so their price shows; late hours and the PM's own stay hidden.

---

## D-27 — Late hours wait for the CEO

**Decision (owner, December 27, 2026).** Hours that arrive after a job is closed or cancelled are not refused. They wait in a list for the CEO to accept or decline. If accepted, they count towards that job's costs and the worker's pay. Who decided, and why, is recorded.

**Design rulings (PM).**
- "Hours" are a finished shift from a phone, or hours typed in by a manager or the CEO. A clock-in without an end holds no hours yet: the phone keeps it and sends the whole shift later. Nobody can clock in on a finished job.
- The CEO decides once. **Accepting is the approval**: in one transaction the Review Centre makes the timesheet, approved by that CEO, and the financial record follows from the approval as always. Operational never makes a cost itself.
- The job stays `closed` or `cancelled`. Nothing else about it changes.
- A reason is required to accept and to decline. Nobody decides their own hours. A CEO may accept hours they typed in for someone else; the history says so (as D-23).
- Held records count towards the submission limits of D-22.
- **Only hours.** Costs, reports, issues and corrections for a closed job are still refused (invariants 28 and 30). Whether late costs should wait too is asked with the Phase 4 plan. **Answered by D-35:** late costs wait too.

---

## D-28 — Clients: managers have the CEO's rights on their own

**Decision (owner, December 27, 2026).** A manager can do everything for a client that the CEO can, switching it off and changing its billing address and payment terms included, for clients they added or manage a current site for. The CEO can do it for any client. A "current" site is one that is not archived.

---

## D-29 — Removing a client's or site contact's details

**Decision (owner, December 27, 2026).** Their details can be removed on request, with a tool built later. Job and money records stay. Old addresses are kept in a separate list that can be erased, not in the permanent history.

**Design ruling (PM).** One table, written whenever a client's billing address or a site's address changes. The audit entry names the changed field only, as before.

---

## D-30 — Cancelling a job that loses work

**Decision (owner, December 27, 2026).** Only the CEO can cancel a job when that loses rejected or withdrawn hours or costs. A manager can ask for it in the app; the CEO approves or declines. The request changes nothing until then. The request and the decision are in the history.

**Design rulings (PM).**
- The same request serves the other cancellation a manager may not do alone: a job already under way (`active`), with its mandatory reason.
- Approving runs the CEO's own cancel command: everything is checked again at that moment, and the CEO names the losses present then, not those present when the manager asked.

---

## D-31 — The other Phase 3 answers

**Decision (owner, December 27, 2026).** The Phase 3 plan v0.9.7 is approved with D-25 to D-30. The proposed history entries are approved (OQ3-02), and so are the entries that the requests and late hours need. A late shift is priced at the rate already in the system when it ended (OQ3-32). A worker sees a job's title, dates and address and, while it is current, the entry instructions and site contacts (OQ3-34). Changes that follow from these answers are reviewed as usual and need no new approval unless they raise a new question.

**Docs changed for D-25 to D-31.** The canonical context (Role Model), CLAUDE.md, JOB_, SITE_, SCHEDULING_, TIMESHEET_, WORKER_CLASSIFICATION_DOMAIN, DOMAIN_MODEL_SUMMARY, BACKEND_AUTH_ and BACKEND_DOMAIN_ARCHITECTURE, the roadmap, and the Phase 3, 4, 4a and 5 specifications.

---

## D-32 — A manager approves hours they typed in or closed

**Terms, from the owner (December 28, 2026).** In D-32 to D-42, and wherever a rule of the platform names a role, "CEO" is the CEO of the company that uses The Ledger. It is never the owner of The Ledger, who approves these documents.

**Decision (owner, December 28, 2026).** A project manager may approve hours they typed in or closed themselves, on their own jobs, and so may the CEO. A warning says that the same person entered them, and it is recorded. Nobody approves their own hours. This is not what we recommended; TIMESHEET_DOMAIN's rule that a PM approves all timesheets on their jobs stands unchanged.

**Design rulings (PM).**
- The approval entry records that the approver entered the hours. The warning is part of what the approver was shown, so an approval without it is refused as changed content.
- **They check those hours, so they see the price** (D-26). A PM can therefore learn the rate of a worker on their job by typing a shift for them. The price stays hidden on late hours and on the PM's own.
- **Overlaps.** Hours that overlap approved hours still need every one named. A PM who typed one of them may confirm, as the CEO may, and the entry says so.
- Late hours stay with the CEO only (D-27).

---

## D-33 — A worker's correction of hours: the ceiling

**Decision (owner, December 28, 2026).** A worker who corrects rejected hours may claim more than the clock recorded, with a warning, up to the clocked time or 16 hours, whichever is more. More than that is typed in by a manager.

---

## D-34 — A grace period after a worker is taken off a job

**Decision (owner, December 28, 2026).** Costs and problems from a worker who was taken off a job that is still running are accepted with a warning during a grace period. It is set when the worker is taken off; the default is 3 days. What arrives after it is refused, and the worker is told to speak to their manager.

**Design rulings (PM).**
- Whoever removes the worker sets it, in whole days from 0 to 30, counted as 24 hours each from the removal. It is stored with the removal, is in its history entry and is not changed afterwards.
- **Arrival on the server counts, by the server's clock.** The phone's clock is never used. A repeat of something already stored is answered as before, whenever it comes.
- A worker who is on the job again has no limit. After several removals the latest one counts.
- **Only first-time costs and problems.** Correcting a rejected cost that was sent in time is not refused, also when it moves to the job it belonged to (its first sending counts), and hours and reports follow from the shift, not from the assignment.
- It applies on a finished job too: a late cost (D-35) from someone whose grace period is over is refused.
- While it runs, and until the job is closed or cancelled, the worker's app can still name the job, by its title only.

---

## D-35 — Late costs wait

**Decision (owner, December 28, 2026).** A cost that reaches the server after its job is closed or cancelled waits; reports and problems are still refused. The CEO or that job's manager accepts or declines it, within the manager's usual limits. Late hours stay with the CEO only (D-27).

**Design rulings (PM).**
- A late cost is an ordinary expense submission marked as late. Accepting is approving and declining is rejecting, with the same authority, checks and history; a reason is required to decline.
- **A corrected cost counts as a cost.** A correction of a rejected cost that arrives late waits too. Refusing it would only make the worker send the same cost as a new one, without its history.
- The job stays `closed` or `cancelled`. Its totals change, as for late hours. A billable late cost can add an invoice line to a closed job, and only the CEO approves it.

---

## D-36 — A leaver's rejected work, and corrections on decided items

**Decision (owner, December 28, 2026).**
1. The CEO or the job's manager may enter a departed worker's rejected cost or report again. Someone else approves it, unless the company has only the CEO.
2. Every decided item, approved or rejected, goes into an archive and can still be corrected later. The original and its decision stay locked and unchanged. The CEO or the job's manager adds a correction on top, with who, when and why. Nobody corrects their own items. Once something has become a money record, the correction goes through Phase 5's correction records.

**Design rulings (PM).**
- **Two different things, with two names.** A *re-entry* (1) is a new submission that waits for approval. A *correction on top* (2) is a note of the right facts beside a decided item.
- **A correction on top never moves money and never changes a decision.** A rejected cost that ought to be paid needs a new submission and an approval; nothing is financially real without one. A correction on a rejected item only records what was right.
- "Nobody corrects their own items" is about corrections on top. A worker still corrects their own rejected work and sends it again (REJECTION_DOMAIN, D-33): that is a new submission which someone else decides.
- What already is a money record is refused here and pointed to Phase 5: an approved timesheet, an approved cost, and the stock and equipment lines of an approved report. The text of an approved report can be corrected on top.
- It is allowed at any time, on a finished job too, and a correction can be followed by another.
- **Phase 5 follows the same rule:** a job's manager may ask for a correction of a money record after the job is closed or cancelled; only the CEO approves it, as before.
- The "archive" is the list of decided items. Nothing is moved. The word is not used in the system, where "archived" means a person who left.
- Declined late hours are in Operational's own list; they are put right by typing the hours in again, which waits for the CEO.
- The worker does not see corrections on top.
- **"Unless the company has only the CEO"** means that nobody else could decide it: no other CEO is active (the author, if they came back as a CEO, does not count: it is their own work), and the item needs the CEO or the job's manager is not someone else who can still approve (gone, or no longer a manager). Where the job's manager could approve, they do. The entry says that the only CEO decided it.
- **Money records from a re-entry.** The person whose work it is never asks for or decides a correction. Whoever entered it again never asks for one, and decides one only as the only active CEO (again not counting the person whose work it is), on someone else's request. So whoever entered it again can never correct it alone; where the job has no active manager to ask, a company with one CEO waits for a second.
- An approved cost's category, date and description are corrected through Phase 5 too, without changing the amount.
- A returned worker sees, of a manager's rejected re-entry, only the files that came from their own item (D-38).

---

## D-37 — Costs in another currency

**Decision (owner, December 28, 2026).** Only the CEO approves them: the £500 limit cannot be applied to another currency.

---

## D-38 — The place stored in a photo

**Decision (owner, December 28, 2026).** Files are kept as sent, the place included. Only the sender, the job's manager and the CEO see them. *(D-59 adds: a client sees a copy, without the place or any other hidden data, of a photo of an approved report that the CEO or the job's manager shares with them.)*

**Design ruling (PM).** A manager who entered a departed worker's report or cost again sees its photos as the job's manager, not as their sender: once they are taken off the job, no longer.

---

## D-39 — Closing a job: everything unfinished is confirmed

**Decision (owner, December 28, 2026).** Whoever closes a job sees everything unfinished on it, not only rejected or withdrawn items, and must confirm all of it before it closes. Items still waiting for a decision must be decided first, as now.

**Design rulings (PM).**
- Closing stays with the CEO (D-06).
- **Blocks:** a submission waiting for a decision, a shift in progress, an unacknowledged safety or critical problem (D-40).
- **Must be confirmed, each one by name:** rejected and withdrawn submissions not sent again; problems that are not resolved; milestones and deliverables not finished; requests for a rate or a cancellation that nobody has decided. Phases 4a and 5 add theirs: assets still assigned to the job, and correction requests waiting.
- Something unfinished that appeared after the list was shown stops the closing until it is confirmed too. The history lists what was confirmed.
- Cancelling keeps its own rule (D-30): the losses are confirmed.

---

## D-40 — Unacknowledged safety and critical problems

**Decision (owner, December 28, 2026).** A job cannot be closed or cancelled while a safety or critical problem on it has not been acknowledged. This includes approving a manager's request to cancel.

---

## D-41 — The CEO lifts an account's limits

**Decision (owner, December 28, 2026).** The CEO may lift the submission limits (D-22) for one account, with their password and code. It is recorded.

**Design rulings (PM).**
- One lift covers every limit of that account, clocking in and hours typed in included. What was sent before it no longer counts; the limits themselves go on.
- Reviewers' warnings are information, not limits: a lift does not restart them.
- The password and code check planned for payroll exports (Phase 5 §4.15) is built now and used by both.

---

## D-42 — Only open jobs let a manager open jobs at a site

**Decision (owner, December 28, 2026).** A project manager may open a job at a site assigned to them, or where they manage a job that is still open. Finished and cancelled jobs no longer count.

**Design ruling (PM).** "Open" is every status but `closed` and `cancelled`.

**Docs changed for D-32 to D-42.** REJECTION_, EXPENSE_, ISSUE_, JOB_, TIMESHEET_, SCHEDULING_, SITE_, REPORT_ and FINANCIAL_RECORD_CORRECTION_DOMAIN, DOMAIN_MODEL_SUMMARY, the roadmap, and the Phase 3, 4, 4a and 5 specifications.

---

## D-43 — Equipment: a manager may add it and set its cost; the CEO approves

**How D-43 to D-51 came about.** The owner answered the 20 questions of the Phase 4a and Phase 5 plans on December 30, 2026 and approved both plans with those answers. The numbers in brackets are the questions. "CEO" and "manager" are people at the company that uses The Ledger.

**Decision (owner, December 30, 2026; question 1).** Managers can also add equipment and set its cost, but it needs the CEO's approval before it counts. The rest is as recommended: the CEO and managers see prices; managers may add stock items and change unit prices; the CEO sees a list of recent price changes.

**The rules may differ per company later**, so they must stay easy to change. No settings screen is built now.

**Design rulings (PM).**
- A manager **asks**, as for a pay rate (D-26): for new equipment with its cost model, rate, optional purchase cost and place; for another rate or cost model; for another purchase cost. The request changes nothing: until the CEO approves it, the equipment is in no register, cannot be chosen, assigned or used, and the old rate stays in force. It counts from the approval, never backwards.
- The manager may withdraw it. The CEO approves or declines, with a reason to decline. The request and its outcome are in the history, with the amounts.
- The CEO still does all of this directly. Correcting a name, serial number, description or place, and retiring, stay with the CEO.
- **One place for the rules.** Who may do what, and what needs whose approval, is declared only in the module's `domain/access-policy.ts`. No route, repository, trigger or constraint names a role for them. This holds for every rule of D-43 to D-50.

---

## D-44 — Missing stock: a manager may ask for a write-off

**Decision (owner, December 30, 2026; question 3).** No stock count screen, and extra stock goes in as a receipt. A manager can also enter a write-off for missing stock, but it only takes effect when the CEO approves it.

**Design rulings (PM).**
- The entry is a request, as in D-43: item, place, quantity and a reason. The count and every money figure stay as they are until the CEO approves.
- At approval the count is checked again and the unit cost is the one in force then. If the count no longer covers it, it cannot be approved: the CEO declines it, or it waits.
- The CEO sees who asked and why. A CEO writes off directly, as before.
- A manager asks only for a store they may move stock at (D-45).

---

## D-45 — Stock at another manager's site

**Decision (owner, December 30, 2026; question 6).** A manager can't move stock into or out of a store at another manager's site. They can take back equipment left on a finished job or held by a person, and send broken items for repair, with their name recorded.

**Design rulings (PM).**
- It covers every movement a manager makes or asks for: receipts, both ends of a transfer, and write-off requests. "Their" site is one whose assigned manager they are, as for creating the store. A store at a site without a manager is the CEO's.
- **Approving a report.** Stock may always be drawn from the store of the job's own site, whoever manages that site, because that is where the work was done. A manager who names another place by hand is bound by this rule.
- Depots and vans belong to no manager and are open to all, as before.

---

## D-46 — The other Phase 4a answers

**Decision (owner, December 30, 2026; questions 2, 4 and 5), as recommended.**
- (2) A late report naming an item no longer in use, or equipment since retired or in repair, is accepted with a warning to the reviewer.
- (4) History entries are added for the changes the frozen documents do not name (the types marked `*` in Phase 4a §8), and for the requests of D-43 and D-44.
- (5) A manager does not see which job or worker used materials or equipment on another manager's job.

---

## D-47 — Pay follows the hours worked

**Decision (owner, December 30, 2026; question 9).** The worker's pay does not fall when a manager cuts the billable hours. Pay, and the job's labour cost, follow the approved hours worked. Billable hours only affect what the client is charged. If the hours worked are wrong, the manager rejects the timesheet so it can be corrected. The pay file pays the hours worked, and can still show billable hours (questions 15 and 19).

**This replaces** TIMESHEET_DOMAIN's `gross value = billable hours × rate`.

**Design rulings (PM).**
- **Gross value = approved hours worked × rate**, everywhere: the price stored with a timesheet, the value the CEO sees on late hours, the labour cost entry, corrections, payroll and the file.
- Billable hours stay as they are: 1 second up to the hours worked, equal to them unless a reviewer lowers them with a reason. Until invoicing is designed (D-07) they are recorded and change no figure.
- Time spent on another job is not a billable cut: the hours worked on *this* job are wrong, so the timesheet is rejected and corrected.
- **After approval** the CEO corrects the hours worked or the rate, and pay follows. A correction of billable hours alone moves no money and does not flag a pay file. Billable may never end above worked: lowering the hours worked below the billable hours needs the new billable figure in the same request.
- (15) The CEO may pay hours above the recorded shift, with a reason, up to 16 hours or the shift's start to end, whichever is more. The mark for a shift that pays more than it lasted looks at the hours worked.
- The worker is still not shown the billable hours. They no longer touch their pay.

---

## D-48 — A cost added by a manager or the CEO

**Decision (owner, December 30, 2026; question 13).** Yes. A manager or the CEO can add a cost to a job without a worker submitting anything. It needs a reason and a history entry. If a manager adds it, the CEO approves it before it counts.

**Design rulings (PM).**
- It is called a **direct cost**. **It goes through the Review Centre**, as an expense submission marked as direct, so that nothing becomes financially real without a recorded human approval. It has the fields of an expense and a required reason.
- A manager adds one only on a job they manage. The CEO approves it, whatever the amount.
- **The CEO's own counts at once.** Entering it is the approval, recorded as such in the same transaction. With a receipt to attach, it waits, and the CEO confirms it once the file has arrived. If the file never arrives, the rule for a missing receipt applies, as for any expense: a reason above £25. This is the only case in which someone decides what they entered themselves: a direct cost, and a CEO.
- It is nobody's work and no worker is owed it. It creates one expense entry (and one client charge if billable): never pay, hours or stock. It has no worker, so no assignment or grace period is asked for.
- Only an amount above zero. Taking money off a job is done by correcting the record that put it there.
- On a finished job it is a late cost (D-35), decided by the CEO only.
- **Correcting it** follows D-36: whoever entered it never asks for a correction, and decides on one only as the only active CEO, at someone else's request.

---

## D-49 — What the client is charged does not follow the cost

**Decision (owner, December 30, 2026; question 14).** What the client is charged is agreed for the job, so it does not change when a cost is corrected or cancelled. The CEO is shown a warning when the charge no longer matches the cost, and changes it by hand.

**Design rulings (PM).**
- A billable cost still creates its client charge at the cost's amount when it is approved. From then on each is corrected alone. The charge may be above or below the cost, and may stand when the cost is cancelled. Its text is fixed too.
- **The warning** is worked out when read: the two current amounts differ. It is shown on both records, in a list of the job and of the company, and **before** a correction or cancellation of a billable cost is approved. The approval screen also says that the charge will stand.
- The danger it is there for: a cost cancelled on the wrong job and entered again on the right one leaves the first charge standing, and the client could be charged twice.
- The warning stays while the amounts differ, also when the CEO set the charge on purpose. It blocks nothing.
- **A CEO may correct any client charge**, also where the cost was their own or one they entered. D-36 (nobody corrects their own items) still holds for the cost itself. The charge is what was agreed with the client and pays nobody at the company; without this, a company with one CEO could not put an overcharge right.

---

## D-50 — A manager sees the full labour cost of their own job

**Decision (owner, December 30, 2026; question 18).** A manager sees the full labour cost of their own job, with nothing left out, including late hours and their own hours from when they were a worker. The owner accepts that they could sometimes work out a rate from the total. Individual pay rates still follow D-26 and D-32.

**Design ruling (PM).** One total for everybody. The rate and value of a single labour record or correction stay hidden from managers, as before.

---

## D-51 — The other Phase 5 answers

**Decision (owner, December 30, 2026; questions 7, 8, 10, 11, 12, 15, 16, 17, 19 and 20), as recommended.**
- (7) Until invoicing is designed a job shows its costs and what is marked to charge the client. No margin.
- (8) Costs in other currencies are listed beside the pound totals, never in them.
- (10) The stock count follows what the records say was used. Goods really gone are written off.
- (11) A cost or hours on the wrong job are cancelled and entered again. There is no "move".
- (12) An export takes everything approved and not yet exported up to its end date, late hours included.
- (15) See D-47.
- (16) Making a pay file asks for the CEO's password and authenticator code. Corrections and downloads do not.
- (17) A payroll record adds up a person's hours across jobs; every entry in it names its job.
- (19) **Amends D-09.** The file leaves out labour revenue, margin and the total row, and adds classification, billable hours and the earliest work date. It pays the hours worked (D-47).
- (20) Two frozen sentences change: a void takes a record to zero from its current value, and a `PayrollRecord` is made once, at export.

**Docs changed for D-43 to D-51.** The canonical context where it names these rules, STOCK_, ASSET_, TIMESHEET_, EXPENSE_, JOB_ and FINANCIAL_RECORD_CORRECTION_DOMAIN, DOMAIN_MODEL_SUMMARY, BACKEND_AUTH_ and BACKEND_SERVICE_ARCHITECTURE, the roadmap, and the Phase 3, 4, 4a and 5 specifications.

---

## D-52 — Phase 6 is built in part

**Decision (owner, December 31, 2026; question 1).** Phase 6 builds the part that keeps track, sends and handles corrections (parts 6.1 to 6.3 of its plan). Comparing the two sets of books, exceptions and financial controls (part 6.4, the plan's appendix) wait until the first real accounting system is connected. No real company can send anything until then.

**Design rulings (PM).**
- Nothing in 6.1 to 6.3 depends on 6.4. The roadmap gate "sync and reconciliation never write to `financial`" is proved for sending now, and for comparison when it is built.
- Connecting a real system is its own job. It also decides where its keys live.

---

## D-53 — What accounting receives, and who sees it

**Decision (owner, December 31, 2026; questions 2 to 6), as recommended.**
- (2) Only expenses are sent. Hours worked are not, nor stock and equipment use.
- (3) Charges to clients wait until invoices are designed (D-07).
- (4) Only the CEO sees any of it. Managers do not.
- (5) A financial control only accepts a difference or leaves an item out of the comparison. An approved figure changes only by a correction (Phase 5).
- (6) When accounting is switched on, the expenses approved on or after a date the CEO chooses are sent; the date is today unless changed.

**Design rulings (PM), told to the owner with the plan.**
- Sending is manual until the CEO makes it automatic.
- A send whose outcome is unknown waits for the CEO and is never sent again by itself.
- Each expense goes to one accounting system only.
- A request to send ends if the person who asked may no longer send.
- What was sent is recorded only in `accounting`, never on a financial record. The names `synced`, `*_post_sync` and `sync_correction_required` are worked out for display.
- The queue is filled by a repeated check of the records, not by events, because an event delivered earlier or given up would leave a gap.
- A CEO decides their own control only while no other CEO is active (as D-36).

**Docs changed for D-52 and D-53.** The canonical context (Financial Controls), FINANCIAL_RECORD_CORRECTION_DOMAIN, DOMAIN_MODEL_SUMMARY, BACKEND_EVENT_, BACKEND_DATA_, BACKEND_INFRASTRUCTURE_ and BACKEND_SERVICE_ARCHITECTURE, the roadmap, and the Phase 6 specification.

---

## D-54 — The first accounting system

**Decision.** Left to the PM by the owner, December 31, 2026: **Xero, for now.** If the first company uses another system, that one comes first instead. Nothing is built for it yet: part 6.4 and the real connection stay one later job with its own plan (D-52).

**Why.** Its interface takes a key with each request that stops a repeated send from being entered twice, which Phase 6 relies on.

**To check in that job:** how long Xero remembers the key, that it covers the kind of entry we send, what a connection costs a developer, and a test company to try it on.

---

## D-55 — A pass issued a moment "in the future"

**Decision.** Left to the PM by the owner, December 31, 2026: an access token whose issue time is **at most 5 seconds** ahead of the server's clock is accepted. More than that is refused, as before. The expiry stays exact, and a token still lasts at most 15 minutes.

**Why.** A small step back of the clock refused a person who had just signed in (Phase 6 handoff 8.4). A token must still carry our signature, so nobody can use the 5 seconds to make one.

**Changes** the Phase 0 rule R2-14 (§4.3), for platform and portal tokens alike.

---

## D-56 — Two older lines of the canonical context

**Decision.** Left to the PM by the owner, December 31, 2026. Wording only, to match D-52 and D-53:
- "Entity mapping (which entities sync to which providers)" is now "Which records are sent (approved expenses only, D-53)".
- "Under Investigation — Being reviewed by assigned user" is now "Being reviewed by the CEO".

---

## D-57 — The e-mail service

**Question (owner).** Use what MGDrivePro uses if it fits; look for a free option.

**Found.** MGDrivePro names no service. It signs in to an ordinary mailbox over SMTP. A mailbox is a poor fit here: sign-in codes must arrive within seconds and not in spam.

**Decision (PM): Resend, on its free plan.** 3,000 e-mails a month, 100 a day, 3 domains (its own pages, December 31, 2026). It works over plain HTTPS, so no package is installed. It adds no logo and does not rewrite links unless asked to. Brevo allows 300 a day and keeps data in the EU, but its help pages say the free plan always shows its logo.

**What that means.**
- **At 100 e-mails in a day nothing more is sent** until midnight UTC: no worker can sign in and no link arrives. The limit counts for the whole Resend account, so for every company on it. The paid plan has no daily limit.
- **A link that cannot be sent is lost, not kept for later** (existing rule of the event queue: five attempts, about 15 seconds). After a full day or a short outage somebody must ask for the link again. The Phase 6a plan proposes a slower retry, and a daily budget that keeps e-mails back for sign-in codes. Both should be in place before sign-in is opened.
- Resend keeps the messages for 30 days, in the United States. Its agreement covers transfers from the UK. Whoever can open that account could read a code or link that still works: the account needs two-step sign-in, and the key may only send.
- A web domain is needed, to send from. Without one Resend sends only to the account's own address.

**Built switched off** (December 31, 2026). `RESEND_API_KEY` and `EMAIL_FROM` switch it on, for the API and the worker, both or neither. Without them, and on a database whose name ends in `_test`, nothing is sent. It has never been tried with a real key.

**Only the owner can do:** open the account, accept its terms, confirm the domain, and put the key and the sender's address in Replit's Secrets.

**Changes** D-21 and OQ2-07 ("chosen later").

---

## D-58 — The client portal is planned before financial intelligence

**Decision.** Left to the PM by the owner, December 31, 2026: Phase 6a is planned next, without its money pages. Phase 6b waits until invoices are designed (D-07).

**Why.** Phase 6b is mostly margin, profit and exposure, which need what clients are invoiced. Phase 5 shows no margin on any job for that reason (D-51). Built now, 6b would show costs and little else, and would have to be built again. The PM had first recommended 6b and was wrong.

---

## D-59 — The client portal: seven answers

**Decision (owner, December 31, 2026).** The Phase 6a plan is approved with these answers:
1. A password is enough for clients to sign in. The risk was stated: a thief of it could read that client's sites, jobs, crew first names, documents and requests, door codes in them included, and send requests in their name.
2. Nobody is told of a request, an answer or a shared document until notifications exist, "Emergency" included. Every screen says so, and the emergency one shows the company's phone number.
3. Clients see who is coming: a first name and a job title typed in by staff.
4. Marking a client `inactive` closes their portal at once. A manager may do it for their own clients, and may switch them on again.
5. Documents: approved reports, then photos with the hidden data removed, then uploaded certificates and method statements. This widens D-38. Photos and uploads work live only once a file store is chosen.
6. Message threads are left out. A request gets one answer.
7. One sign-in for each client. Two people who share it cannot be told apart.

**Changes** the two frozen portal documents (approved with the plan), the canonical context, D-08 (the audit list; threads not built now), D-38, and the authentication and API architecture documents.

---

## D-60 — E-mail is not set up for now

**Decision (owner, December 31, 2026).** "Try avoid setting up the email stuff for now."

**Read by the PM as:** Resend stays off, and the two e-mail jobs of the Phase 6a plan (the daily budget, and the retry of links that could not be sent) are not built now. The portal is built and tested without sending anything; a link asked for meanwhile is noted in the log and not sent, as for staff today.

**So before sign-in is opened to anybody,** staff or client: those two jobs, then the owner's steps of D-57.

---

## RECONCILIATION LOG (mechanical fixes already applied)

These corrections needed no decision and are applied in this pass.

| # | Document | Fix |
|---|---|---|
| R-1 | BACKEND_IMPLEMENTATION_ROADMAP.md | Rewritten as v2.0: Tenant and Financial Intelligence phases added, phase numbers aligned with the summary, `notification` schema used, Track F and phase gates added |
| R-2 | BACKEND_DATA_ARCHITECTURE.md | Change log said 12 schemas (body says 13); notification source of truth pointed at `intelligence.notifications` instead of `notification.notification_records` |
| R-3 | BACKEND_INFRASTRUCTURE_ARCHITECTURE.md | Notification queue and records moved from `intelligence` to `notification` schema; sync pipeline trigger now names the events Accounting Integration actually consumes |
| R-4 | BACKEND_ARCHITECTURE_SUMMARY.md | Background worker count 5 → 6 (report distribution worker was missing); implementation sequence and document index updated |
| R-5 | BACKEND_DOMAIN_ARCHITECTURE.md | `SubmissionWithdrawn` replaced by the catalogued per-type events; produced-event lists brought in line with the event catalogue (`CorrectionRequestCreated`, `CorrectionApproved`, `AccountingSyncRetryQueued`, `WorkflowBlocked`, `GovernanceStatusChanged`, `ScheduledEvaluationTriggered`, `ReportViewed`) |
| R-6 | BACKEND_AUTH_ARCHITECTURE.md | Auth routes given their `/api/v1` and `/portal/v1` prefixes; approval example changed from `DELETE` to `POST` |
| R-7 | BACKEND_API_ARCHITECTURE.md | Added the `/api/v1/tenant/` and `/api/v1/financial-intelligence/` namespaces the summary already listed |
| R-8 | `LEDGER_CANONICAL_CONTEXT.md` (repo root) and `docs/LEDGER_CANONICAL_CONTEXT.md` | Stale June copies replaced with pointers to `docs/ai-context/LEDGER_CANONICAL_CONTEXT.md` (their only unique content was superseded status text) |
| R-9 | CURRENT_DEVELOPMENT_STATE.md and canonical context | "Next target: Phase 6.1 Notification Centre (backend)" replaced with the backend programme's actual next step |
