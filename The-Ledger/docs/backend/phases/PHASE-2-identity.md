# PHASE 2 — IDENTITY MODULE

Version: 0.8.10: e-mail codes for site workers (D-22) and what archiving leaves connected (D-23).
Status: **APPROVED by the owner on December 26, 2026** (v0.7.3, with the Phase 0 and Phase 1 amendments and the answers to OQ2-51 and OQ2-52, D-24, and addition A, D-22; v0.8.x reviewed three times).
Author: `backend-architect`
Branch: `agent/backend-architect/phase-2-spec` (to v0.6); `agent/backend-architect/phase-2-amendments` (from v0.6.1)

Every choice the sources do not settle is a recommendation in §12, numbered `OQ2-nn`. The text describes the recommended choice.

| Version | What changed |
|---|---|
| 0.1 – 0.7 | Written and reviewed in steps; the earlier rows are in git history |
| 0.7.1 | Review round 1 (correctness). Link tokens: only password links are one per user; a link is used up conditionally. A set-up password no longer counts against sign-in. A session made with a recovery code may replace the authenticator. Reactivation with a changed address needs the CEO's password and code |
| 0.7.2 | Review round 2 (security and doctrine). Every reactivation needs password and code. Password checks in a session have their own count per user. The recovery-code right lasts 15 minutes and always needs the password; a replacement made that way holds §4.12 for 24 hours. Address history. `create-recovery-ceo --replace`. Challenges no longer end each other. Phase 9 list completed |
| 0.7.3 | Review round 3 (efficiency, wording, agreement). Input cap for `code`; indexes; fewer units for §4.12; commit plan split; documents to change listed; repeated text cut |
| 0.8 | The owner's additions: a second step for site workers by e-mailed code (D-22, §4.15), with the project manager's rulings; sign-in never gives a session from a password alone; the password queue's length comes from the measurement; rows for D-23. Commits changed: P3b, I1 to I8 (§11.2) |
| 0.8.1 | Review round 1 of v0.8 (correctness): a worker's reset ends their codes and is audited; the unit after a send outlives a dropped connection (`runForSend`); ended challenges are never ended twice; race rows; the role is read again at set-up; `two-factor-keys` names the users. P2 and P3a change (§11.2) |
| 0.8.2 | Review round 2 of v0.8 (security): **every role change needs the CEO's password and code** (the PM's ruling); refunds are capped; a worker locked out by someone with their password, and the CEO's remedy, are stated; e-mail wording; `runForSend` 30 seconds |
| 0.8.3 | The PM's ruling on the measurement: password hashing and comparing run in `worker_threads`, owned by the platform with the queue (PA2-12, commit P3d). OQ2-31 |
| 0.8.4 | Review round 3: `withTurn`, so a password turn cannot leak; a gone client leaves the queue; no shutdown hook; queue places sized on 8 of the 10 seconds; H3 changes |
| 0.8.5 | The recheck's three small points: one job per turn, the dropped waiter's error, two gate rows |
| 0.8.6 | From building I1 to I3, by the project manager: an active user has `activated_at`; the last-CEO trigger takes the guard lock itself; a stored time from before the clock went back no longer blocks; the exact `aad` of a code; `metadata.window` when both limits are reached |
| 0.8.7 | From building and reviewing I3 and I4, by the project manager: a replacement needs its own session to be live under the lock, and records `SessionRevoked`; the one-hour pending secret at set-up; `Retry-After` of a blocked password check is the seconds left; what `method` and `endedSessionId` say; how unnamed checks are pinned |
| 0.8.8 | From writing the sign-in gate tests, by the project manager: a set-up link for a user with no password; `sessionId` when sessions end as a group; what a recovery code's hash is taken over |
| 0.8.9 | From reviewing I5 to I7, by the project manager: at most 200 new accounts a company in 24 hours (OQ2-53); a caller archived before UC2-08 reads them; the script's unknown company |
| 0.8.10 | From the final reviews of the merged code, by the project manager: an invitation link works only while the account is `invited` (UC2-07); the reactivation check shows the status of each job (§4.14); five passages brought into line with the code |

Read these first, because they are departures or gaps that change what the owner gets:

1. **Until the e-mail service is switched on (Resend, D-57; Phase 0 §4.11.3), nobody can set a first password or set up two-factor sign-in, and no site worker can sign in at all** (D-22). So nobody can sign in outside the tests. The frontend stays on mock data (D-13), so no user is waiting for it in this phase (OQ2-07; D-21; D-57).
2. **Each company has its own installation and database (D-18).** `provision` refuses a second company (Phase 1 UC-01).
3. **The initial CEO is created by the provisioning script, not by a `TenantProvisioned` subscriber** as the roadmap says (OQ2-06).
4. **Two-factor sign-in protects an account once it is set up, not before.** Until a person has set it up, whoever holds their mailbox can reset the password and set it up themselves (§4.13).
5. **Every sign-in has a second step.** CEOs and project managers use an authenticator app. Site workers get a code by e-mail, in the same mailbox that resets their password (§4.15).

---

## 1. SCOPE

### 1.1 Included

| ID | Roadmap item or decision | Delivered as |
|---|---|---|
| S2-01 | `identity` schema: users, user roles (D-02), refresh tokens, password tokens, two-factor enrolments, recovery codes, sign-in challenges | §3 |
| S2-02 | Custom roles stored but not enforced (D-02) | Two tables with no writer and no route in this phase (§3.8, OQ2-20) |
| S2-03 | The initial CEO of a company | Created by the provisioning script in the provisioning transaction; a second script command does the same for companies provisioned in Phase 1 (§4.8) |
| S2-04 | `TenantSuspended` and `TenantTerminated` revoke all sessions | Two subscribers, and a check at refresh that does not depend on them (§4.6) |
| S2-05 | Login with a tenant-active check; 15-minute access token; rotating refresh token in an HTTP-only cookie, 7 days | §4.5, §4.6 |
| S2-06 | Refresh, logout, revoke all sessions, password reset | §4.6, §4.7 |
| S2-07 | Passwords: at least 12 characters, bcrypt cost 12 | §4.4 |
| S2-08 | `requireRole`, and `UserContext` for all modules | §4.9, §4.10 |
| S2-09 | Events `UserCreated`, `UserRoleChanged`, `UserDeactivated`, `UserReactivated`, `TwoFactorChanged`, `SessionStarted`, `SessionRevoked`; audit entries for role changes, archives, reactivations, two-factor changes and session revocations | §7, §8 |
| S2-10 | User management by the CEO: create a user, read one, list, change role, deactivate (archive), reactivate | §5, §6. The gate items "expects 404" and "only the CEO can change a role" need these |
| S2-11 | E-mail delivery, with no provider behind it in this phase (Resend since, D-57) | §4.7 |
| S2-12 | Removal of `passport`, `passport-local`, `express-session`, `memorystore`, `connect-pg-simple` and their `@types` packages | §1.5 (PA2-07) |
| S2-13 | Recovering a company that has lost its CEO (owner, D-21) | Script commands (§5.8) |
| S2-14 | The password and a two-factor code again for changes to a CEO (owner, D-20), for every reactivation and for every change of role | §4.12 |
| S2-15 | Archive and reactivate (D-19) | §4.14 |
| S2-16 | Two-factor sign-in for CEOs and project managers (D-20) | §4.13 |
| S2-17 | One company per instance (D-18) | Phase 1 UC-01 (its amendment); the address rule of §3.3 stays as a second line |
| S2-18 | A second step for site workers: a one-time code by e-mail (D-22) | §4.15 |

### 1.2 Excluded

| Not in Phase 2 | Where it belongs | Why |
|---|---|---|
| Portal accounts, portal login and portal tokens | Phase 6a | BACKEND_AUTH_ARCHITECTURE.md, Client Portal Authentication |
| Editing or enforcing custom roles and permission keys; any change to what a PM sees | Roles redesign | D-02 |
| The archive period, its timer, the anonymous label at its end, and the erase command | Phase 9 | D-19. §4.14 says what Phase 9 must change |
| Drawing a QR code for the authenticator set-up | Track F | The API answers the key and the `otpauth` address; a screen needs a library (the owner's approval) or its own code to draw them. The key can be typed by hand |
| A signed-in user changing their own password or e-mail address | Later | Not on the roadmap. Password reset covers a password change. The script can correct the address of a user who has never signed in |
| An e-mail provider | A later phase (chosen since: Resend, D-57) | No new outside service |
| Rate limits by client address | Phase 9 | Phase 0 §4.10: `trust proxy` stays `false` |
| Any frontend change | Track F | D-13 |
| Display tags and profile labels (Owner, Supervisor, Driver) | With worker profiles, Phase 3 | D-02: not authorisation |

### 1.3 Roadmap gate (to be proven in §9)

1. A token for Company A can never read Company B's users (expects `404`).
2. Expired, revoked and rotated-out refresh tokens are refused.
3. Only the CEO can change a role.
4. Nobody gets a session from a password alone. A CEO or project manager needs a code from their app (or a recovery code); a code works once; a stolen password alone cannot enrol a device. A site worker needs the code sent to their e-mail (D-22).
5. A reactivated person cannot use an old password, authenticator or session.
6. A second company is refused, two runs at once included.
7. Passwords and tokens never appear in logs.

The doctrines verified at this gate are tenant isolation and RBAC.

### 1.4 Obligations recorded by earlier phases

| Obligation | Recorded in | Settled in |
|---|---|---|
| Login, refresh, logout, password reset, refresh-token storage, `bcryptjs` | Phase 0 §1; D-14 | §3, §4.4–§4.7; §5, §6 |
| `requireRole` and `UserContext` resolution | Phase 0 §1, PS-10 | §4.9, §4.10; §6 |
| Remove `passport` and the session packages | Phase 0 §1, §10.2; D-14 | PA2-07 |
| First callers of `signPlatformToken` | Phase 0 §4.3, PS-09 | §4.5; PA2-01 |
| Module privileges both processes need go to `ledger_runtime` | Phase 0 §3.5 | §3.11 |
| Approval and authority paths re-load role and active status from `identity` | Phase 0 §4.1, §4.10; Phase 1 §4.6, OQ1-13 | §4.9; PA2-02, PA2-03 |
| Close the tenant-suspension window | Phase 0 §4.10, OQ-12 | Phase 1 PA-02 did the request side. Phase 2 does the sessions: §4.6 |
| Refresh cookie `HttpOnly`, `Secure`, `SameSite=Strict`, `Path` limited to the refresh route; the refresh endpoint checks `Origin` | Phase 0 §4.10, §6.2 | §4.6 (OQ2-11); §6 |
| The cookie sets `Secure` explicitly and never reads `req.secure` | Phase 0 §6.2 | §4.6 |
| `FORBIDDEN` is first used here; `TOKEN_EXPIRED` lets a client refresh | Phase 0 §6.3, PS-07 | §4.9; §6 |
| PS-10 checks that the user still exists and is active | Phase 0 PS-10 | §4.9; PA2-02 |
| Session audit entries, revocations included | Phase 0 §8.1 | §8 |
| `server/storage.ts` was removed; users belong to this module | Phase 0 §10.2 | §3 |
| Login and refresh refuse an inactive tenant themselves, by a lookup this phase designs | Phase 1 §4.5, §4.6, §5.6, OQ1-12 | §4.5, §4.6; PA2-01 |
| A suspended tenant's refresh tokens stop working | Phase 1 §4.6 | §4.6 |
| Each subscriber declares `tenantStatusPolicy` by the rule of Phase 1 §4.6; this phase's values are in §7 | Phase 1 §4.6, §5.8 | §4.6, §4.7; §7 |
| Subscribers revoke or restore sessions | Phase 1 §4.6 | §4.6 (nothing is restored, OQ2-14) |
| Subscribers must not depend on event order; `lifecycleVersion` orders lifecycle events | Phase 1 §7.3 | §4.6 |
| The subscriber for the initial CEO keys on `companyId` | Phase 1 §7.3 | §4.8: there is no subscriber; the database allows one first CEO (OQ2-06) |
| Decide how the initial CEO is identified, with no personal data in an event | Phase 1 §4.6, OQ1-06 | §4.8 |
| `tenant.configurations.updated_by` gets its foreign key, or a stated reason | Phase 1 §3.4, §4.6 | §3.10 |
| `ledger_worker` writes nothing to tenant tables; subscribers read through `getTenantContext` | Phase 1 §3.5 | §3.11 |
| One company per instance, refused in the use case under a lock | D-18 | Phase 1 UC-01; §9 |
| Archive, reactivate, what a return keeps | D-19 | §4.14 |
| Two-factor sign-in, its key and its limits | D-20 | §4.13; §5.11; Phase 0 §4.11.8 |
| `bcryptjs` exact 3.0.3, with its own type definitions | D-21 | PA2-07 |
| Each list endpoint uses the shared pagination helper and has a repository cursor test | Phase 1 §5.5, §9 | §6, §9 |
| A new table with tenant data has `company_id uuid NOT NULL` referencing `tenant.companies`; no module reads `tenant.*` directly | Phase 1 §3.1, §4.6 | §3.1 |
| Narrowest role per table; no `financial.*` privilege and no approval-state `UPDATE` for the shared or worker role | Phase 0 §4.10 | §3.11. This module has neither |
| Runtime code, scripts included, never uses the owner URL | Phase 0 §4.10 | §4.8; §5 |
| `tenantValues` for every insert, `tenantWhere` for every read and update | Phase 0 §4.10 | §3.1. Two named exceptions (§3.3, §3.9) |
| No `*_by` field from causation | Phase 0 §4.10 | §3.1 |
| Audit and event types listed with `jobRequired`; one owner each; financially relevant actions gate-tested | Phase 0 §4.10 | §7, §8. None is financial, so none is `jobRequired` |
| Functions: `REVOKE EXECUTE … FROM PUBLIC`; no `SECURITY DEFINER`; no `set_config` or `SET` | Phase 0 §4.10 | §3.12 |
| No backend secret or variable name in `client/.env*`; nothing reads `process.env` after start-up; the `FATAL` line before exit | Phase 0 §4.10 | §5, §9. No client file changes |
| Event payloads carry no financial amount; every path parameter is a UUID and no path carries personal data | Phase 0 §4.10 | §6, §7 |

### 1.5 Platform and tenant changes this phase needs

Modules cannot create a context, sign a token or read across companies (Phase 0 §4.1, §4.8). These additions are what Identity needs. The platform engineer designs and builds them.

| ID | Addition | Why |
|---|---|---|
| PA2-01 | A capability for authentication, `deps.auth`, built by the platform **in the API only** and only for `identity`: (a) run a unit with no company, for the sign-in lookup (§3.3) and the attempt counter (§3.9); (b) create a context for a company id, as a system actor; (c) create a context for a user whose password or token has just been verified; (d) sign a platform access token. (b) and (c) take the request, copy its `requestId` and expire when the response finishes or closes (Phase 0 §4.11.3). (e) encrypts and decrypts two-factor secrets (PA2-11); (f) `runForSend`, a context that outlives the response while a sign-in code is sent (Phase 0 §4.11.3) | OQ1-12, OQ2-05 |
| PA2-02 | A platform port `platform.userAuthority`, implemented by Identity. PS-10 reads the user's status and role, whether the session is live and its lifecycle version, on every authenticated `/api/v1` request. The platform token gains a session id claim, `sid` (a change to Phase 0 §4.3). The port is optional until Identity is registered, then required in both processes (§11). PS-10 also makes the checked `sid` available to the route handler, which replacing an authenticator needs | §4.9, §4.13, OQ2-25 |
| PA2-03 | The same port's second method, for use inside another module's unit: lock the acting user's row and confirm status and role. It refuses with the platform's `ForbiddenError` | §4.9 |
| PA2-04 | Public routes at or under `/api/v1/auth` that read one cookie and set it, with an `Origin` check against a configured origin. A request with **more than one** cookie of that name is treated as having none. **Mechanism (v0.6.1):** `PublicRoute` gains an optional `origin: 'required' \| 'same_if_sent'`, which the platform enforces before the handler runs, after the body parse; `buildRegistries` refuses (`RegistryError`) a public route at or under `/api/v1/auth` that declares none. The refresh cookie's reader, writer and clearer are platform functions exported from the index, with the attributes and the duplicate rule inside them. `APP_ORIGIN` still reaches no module (Phase 0 §4.11.4) | §4.6 |
| PA2-05 | E-mail delivery as a member of `ModuleDeps`, `deps.email`, built by the platform in the API and the worker (never in a script), over a transport that tests can inject. Every failure it reports is one fixed error that carries nothing from the transport (§5.6), but for whether the message was definitely not accepted. It also sends a worker's sign-in code (§4.15). It is **not a port**: a port's methods take a unit first and only a module can provide one | §4.7 |
| PA2-06 | Configuration variables for the above, named in §5.9: `APP_ORIGIN` is read by the loaders and used only inside the platform, by the `Origin` check (PA2-04) and the link builder (PA2-05) | Phase 0 rule 13 |
| PA2-07 | Remove the five packages and their types; add `bcryptjs`, **exact version 3.0.3**, no range, with its own type definitions (no `@types` package); add the `identity` npm script to `package.json`; tidy the bundle list in `script/build.ts` | D-14, D-21 |
| PA2-08 | The script runtime can give a script a view of its unit bound to another of the modules it was opened with (the tenant script opens `[tenantModule, identityModule]`). Today only a module's factories receive `adopt`, and a script runtime calls none, so Identity's writes in the tenant script's unit would be refused as another module's | §4.8 |
| PA2-09 | A prompt, exported from `platform/system`, that reads a line from a terminal with the typing hidden, or from standard input when that is not a terminal. Both scripts use it | §5.8 |
| PA2-10 | A registration may list `optionalPorts`, and `deps.ports.find(token)` answers the implementation or nothing (Phase 0 §4.11.9) | §4.14: the reactivation prompts come from modules that do not exist yet |
| PA2-11 | The two-factor key, `TWO_FACTOR_KEYS`, and the encrypting box in `deps.auth`; the module never sees the key (Phase 0 §4.11.8). The command line's allowlist gains `LEDGER_TEST_SECOND_COMPANY` (Phase 1 UC-01) | §4.13; D-18 |
| PA2-12 | `deps.auth.passwords.withTurn`: hashing and comparing in Node `worker_threads`, with the queue, in the platform (Phase 0 §4.11.3, commit P3d). No package | §5.3 |

Changes to the tenant module, built by the module engineer: the foreign key on `updated_by` (§3.10); UC-06 calls PA2-03, and `updateTenantConfiguration` leaves the public surface (§11); `provision` **requires** the first CEO's name and address (§4.8).

A further change to Phase 1: its status port gains a second method, `getStatusAndVersion`, which returns the company's `lifecycleVersion` with the status from the same row (§4.9). The existing method stays.

**The Phase 1 specification amendment** covers these and the changes to its gate (§11): G1-04 and the new key, G1-24 and the second script and `admin.ts`, `provision`'s input, and the public surface. It also settles a contradiction in Phase 1: its §9.1 says in-process `run` tests call `resetDefaultRunnerForTests`, while G1-24 bans that name under `server/scripts/**`. **G1-24 wins there:** those tests reload the modules instead.

**The Phase 0 specification amendment is written**, as Phase 0 §4.11: how each addition above works, who may declare a capability, and the Phase 0 gate assertions that H1 changes.

**Before PA2-07 is finished**, measure `bcryptjs` (§5.3).

**Effect on the earlier tests.**
- Phase 0 and Phase 1 gate tests sign platform tokens for users and sessions that do not exist, and without a `sid`. PA2-02 breaks them. A stub of `platform.userAuthority` comes first, and a `seedUser` fixture later.
- The foreign key on `updated_by` needs the same seeded users.
- Phase 1's `provision` tests must supply the first CEO's name and address on standard input.

The commit plan (§11) fixes the order.

---

## 2. SOURCES

### 2.1 Doctrine and decisions

| Source | Used for |
|---|---|
| `CLAUDE.md`: RBAC, Audit, Tenant isolation | Doctrine roles; clients never manage; every action attributable |
| D-02 | Four roles, one per user; custom roles stored, not enforced |
| D-05 | No hard deletes. This overrides "deleted from identity.refresh_tokens" in the Auth document (OQ2-08) |
| D-10 | No Redis; counters live in PostgreSQL or in process |
| D-13 | The frontend stays on mock data |
| D-14 | `jose`, `bcryptjs` cost 12, removal of `passport` |
| D-15 | Tenant provisioning is a script |
| D-17 | Approval effects are not subscribers |
| D-18 | One instance and database per company; tenant isolation stays |
| D-19 | Archive, reactivate, and the end of an archive |
| D-20 | Two-factor sign-in |
| D-21 | E-mail later; `bcryptjs` 3.0.3; rescue; freeing commands removed |

### 2.2 Architecture

| Source | Used for |
|---|---|
| BACKEND_AUTH_ARCHITECTURE.md (v2.3), all of it | Authentication flow, token claims and storage, roles, session security, password reset, two-factor sign-in, archived accounts |
| BACKEND_DOMAIN_ARCHITECTURE.md, Identity & Access Context | What the module owns and its events |
| BACKEND_DATA_ARCHITECTURE.md, aggregates and sources of truth | Schema and ownership |
| BACKEND_SERVICE_ARCHITECTURE.md, Module 2 | Public functions. `authenticateUser(email, password, companyId)` differs from the Auth document, which has no company at login (OQ2-01) |
| BACKEND_EVENT_ARCHITECTURE.md, Identity events and Subscriber Registry | Events consumed and produced |
| BACKEND_API_ARCHITECTURE.md, namespaces, rate limits, security standards | `/api/v1/auth/`, 10 requests a minute on auth routes, CSRF |
| BACKEND_MULTITENANCY_ARCHITECTURE.md (v3.0) | One company per instance; per-instance secrets; the initial CEO; revocation on suspension |
| BACKEND_OBSERVABILITY_ARCHITECTURE.md | What is never logged |
| Phase 0 specification §3.5, §4, §5 | Database roles, contexts, ports, Unit of Work, events, pipeline |
| Phase 1 specification §3, §4.5, §4.6, §5.6, §5.8, §7 | Tenant status, `getTenantContext`, subscriber policy, `updated_by` |

---

## 3. DATA MODEL

### 3.1 Conventions

Phase 0 §3.1 and Phase 1 §3.1 apply: schema `identity`, explicit constraint names, the forbidden-character class, `timestamptz`, no hard deletes, database rules as triggers. In addition:

- Every table with tenant data has `company_id uuid NOT NULL REFERENCES tenant.companies(company_id) ON DELETE RESTRICT`. The exception is `identity.sign_in_attempts` (§3.9), which holds no tenant data.
- A child of a user references `(company_id, user_id)` on `identity.users`, so a row can never point at a user of another company.
- Every key is a `uuid` from `gen_random_uuid()` unless stated.
- A token or password is never stored as itself. Only a hash is stored.
- Nothing here prevents replacing a former user's name and address later (§4.14, Phase 9).
- A two-factor secret is stored encrypted, never hashed, because a code is computed from it (§4.13).
- `*_by` columns are filled only from a `user` actor (Phase 0 §4.10).

### 3.2 T2-1 `identity.users`

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `user_id` | `uuid` | no | `gen_random_uuid()` | **Primary key**; also `UNIQUE (company_id, user_id)` | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `display_name` | `text` | no | — | 1–200 characters, trimmed, no forbidden characters | no route or command changes it (§3.11) |
| `status` | `text` | no | `'invited'` | `CHECK (status IN ('invited','active','deactivated'))`. `deactivated` is what people see as **archived** (§4.14) | §4.2 |
| `created_by` | `uuid` | yes | — | `NULL` when the script created the user. `(company_id, created_by)` references this table | never |
| `created_at` | `timestamptz` | no | `now()` | — | never |
| `activated_at` | `timestamptz` | yes | — | Set when the **first** password is set, and never again. It says whether the account was ever used. `CHECK (status <> 'active' OR activated_at IS NOT NULL)` | once |
| `deactivated_at` | `timestamptz` | yes | — | `CHECK ((status = 'deactivated') = (deactivated_at IS NOT NULL))`. The time of the current archive; cleared by reactivation, set again by the next one. History is in the audit log | with the status |
| `updated_at` | `timestamptz` | no | `now()` | — | yes |

Index: `(company_id, created_at, user_id)` for the user list.

The e-mail address is **not** a column here (§3.3).

### 3.3 T2-2 `identity.sign_in_addresses`

The only home of a user's **current** e-mail address (earlier ones are in T2-15), and the only table read without a company. It holds what is needed to find the user and nothing else (OQ2-04).

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `user_id` | `uuid` | no | — | **Primary key**; `(company_id, user_id)` references `identity.users` | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `email` | `text` | no | — | ≤ 254; printable ASCII; lower case: `CHECK (email ~ '^[!-~]+$' AND email = lower(email COLLATE "C"))`, plus the e-mail shape check of Phase 1 §3.4 | only while the user is `invited` |
| `released_at` | `timestamptz` | yes | — | The address is no longer held. Set only when an invitation **that was never accepted** is cancelled (`activated_at IS NULL`), and, from Phase 9, when an archive ends. Never cleared | once |

Unique index `sign_in_addresses_email_key` on `(email) WHERE released_at IS NULL`: an address belongs to at most one account of the instance, **an archived account included**. An archived account holds its address until the archive ends (D-19).

**The cross-company read** is one query: `SELECT company_id, user_id … WHERE email = $1 AND released_at IS NULL`. Sign-in and the reset request use it. It and the counter in `sign_in_attempts` (§3.9) are the only statements in the module without `tenantWhere`. Phase 9's Row Level Security leaves these two tables out by design; every other table gets a company policy. With one company per instance (D-18) the lookup can only find that company; the lookup and the rules above stay as a second line.

**T2-15 `identity.address_history`**: every change of a user's address, so that a CEO can see who has held an account's mailbox. Append only: every column is "never".

| Column | Type | Null | Rules |
|---|---|---|---|
| `change_id` | `uuid` | no | **Primary key**, default `gen_random_uuid()` |
| `company_id`, `user_id` | `uuid` | no | `(company_id, user_id)` references `identity.users` |
| `previous_email`, `new_email` | `text` | no | The rules of `sign_in_addresses.email` |
| `changed_by` | `uuid` | yes | `(company_id, changed_by)` references `identity.users`; `NULL` for the operator's script |
| `changed_at` | `timestamptz` | no | Default `now()` |

Index `(company_id, user_id, changed_at)`. Written by reactivation (UC2-26) and `correct-address` (UC2-16) when the normalised address changes, and by nothing else. Read by GetUser only. **The addresses are never put in an audit entry, an event or a log.**

### 3.4 T2-3 `identity.credentials`, and the three two-factor tables

**T2-3 `identity.credentials`** is kept apart from `users` so that the worker has no privilege at all on password hashes (OQ2-17).

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `user_id` | `uuid` | no | — | **Primary key**; `(company_id, user_id)` references `identity.users` | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `password_hash` | `text` | yes | — | bcrypt, cost 12: `CHECK (password_hash ~ '^\$2[aby]\$12\$[./A-Za-z0-9]{53}$')`. `NULL` after an archive: no password is usable | yes |
| `password_set_at` | `timestamptz` | yes | — | `CHECK ((password_hash IS NULL) = (password_set_at IS NULL))` | yes |
| `reentry_count` | `integer` | no | `0` | Password checks counted for this user (§4.5); ≥ 0 | yes |
| `reentry_window_started_at` | `timestamptz` | no | `now()` | — | yes |
| `reentry_blocked_until` | `timestamptz` | yes | — | — | yes |
| `email_code_sends` | `timestamptz[]` | no | `'{}'` | When sign-in codes were asked for, at most 10, none older than 24 hours (§4.15) | yes |
| `email_code_last_send_at` | `timestamptz` | yes | — | The last one, a refused send included | yes |
| `email_code_failures` | `timestamptz[]` | no | `'{}'` | The times of wrong e-mailed codes, at most 30, none older than 30 days | yes |
| `email_code_refunds` | `timestamptz[]` | no | `'{}'` | When a send was given back, at most 10, none older than 24 hours | yes |

A user who has never set a password has no row. **A user with no usable password** is one with no row or a `NULL` hash, and is treated the same everywhere.

**T2-12 `identity.authenticators`**: at most one row per user, made at the first set-up.

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `user_id` | `uuid` | no | — | **Primary key**; `(company_id, user_id)` references `identity.users` | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `secret_box` | `bytea` | yes | — | The confirmed secret, encrypted (ciphertext and tag); 36 bytes | yes |
| `secret_nonce` | `bytea` | yes | — | 12 bytes | yes |
| `key_id` | `text` | yes | — | Which key of `TWO_FACTOR_KEYS` | yes |
| `confirmed_at` | `timestamptz` | yes | — | When the confirmed secret was confirmed | yes |
| `pending_box`, `pending_nonce`, `pending_key_id`, `pending_created_at` | as above | yes | — | A secret shown but not yet confirmed. Replaced by each new start | yes |
| `pending_from_recovery` | `boolean` | yes | — | The pending secret was started on the strength of a recovery code (§4.13) | yes |
| `changes_held_until` | `timestamptz` | yes | — | Until then the user cannot do the actions of §4.12. **Nothing clears it**: no reset, archive or reactivation | yes |
| `last_used_step` | `bigint` | yes | — | The last 30-second time step a code was accepted for (§4.13) | yes |
| `recent_failures` | `timestamptz[]` | no | `'{}'` | The times of wrong codes, at most 30, none older than 30 days | yes |
| `updated_at` | `timestamptz` | no | `now()` | — | yes |

`CHECK`s: the four `secret_*`/`confirmed_at` columns are all set or all `NULL`, and so are the five `pending_*` ones. **A user is enrolled** when `confirmed_at` is set.

**T2-13 `identity.recovery_codes`**

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `code_id` | `uuid` | no | `gen_random_uuid()` | **Primary key** | never |
| `company_id`, `user_id` | `uuid` | no | — | `(company_id, user_id)` references `identity.users` | never |
| `code_hash` | `bytea` | no | — | SHA-256 of the normalised code; 32 bytes; `UNIQUE (user_id, code_hash)` | never |
| `created_at` | `timestamptz` | no | `now()` | — | never |
| `used_at` | `timestamptz` | yes | — | — | once |
| `revoked_at` | `timestamptz` | yes | — | Replaced, reset or archived | once |

**T2-14 `identity.sign_in_challenges`**: what a correct password gives instead of a session: to an enrolled CEO or project manager (method `app`), and to a site worker (method `email`, §4.15).

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `challenge_id` | `uuid` | no | `gen_random_uuid()` | **Primary key**. The API chooses it for an `email` challenge, because the code is sealed to it | never |
| `company_id`, `user_id` | `uuid` | no | — | `(company_id, user_id)` references `identity.users` | never |
| `token_hash` | `bytea` | no | — | SHA-256; 32 bytes; `UNIQUE` | never |
| `password_set_at` | `timestamptz` | no | — | Copied from the credential: the challenge dies when the password changes | never |
| `method` | `text` | no | — | `CHECK (method IN ('app','email'))` | never |
| `enrolled_at` | `timestamptz` | yes | — | `app` only: copied `confirmed_at`, so the challenge dies when the authenticator is replaced or reset. `CHECK ((method = 'app') = (enrolled_at IS NOT NULL))` | never |
| `password_checked_at` | `timestamptz` | no | — | When the password was compared. A resend copies it, so the chain of codes ends 30 minutes later | never |
| `code_box`, `code_nonce`, `code_key_id` | `bytea`, `bytea`, `text` | yes | — | `email` only: the sealed code (ciphertext and tag). All three set exactly when `method = 'email'` (`CHECK`) | never |
| `created_at` | `timestamptz` | no | `now()` | — | never |
| `expires_at` | `timestamptz` | no | — | `created_at` plus 5 minutes (`app`) or 10 minutes (`email`) | never |
| `recovery_failures` | `integer` | no | `0` | Wrong recovery codes; at 5 the challenge ends | yes |
| `ended_at` | `timestamptz` | yes | — | Used or voided | once |

A user may have several live challenges: **a new sign-in ends no other**, so someone who has the password cannot keep ending the owner's. Index `(user_id, expires_at) WHERE ended_at IS NULL`. **"Ending challenges"** anywhere below means every unended one that could still be used: not yet expired, or an `email` one that can still be asked again (§4.15). Any other is left as it is. **Every write of `ended_at` is `WHERE ended_at IS NULL`, and no row is accepted**: something else ended it first, which is never an error.

### 3.5 T2-4 `identity.user_roles`

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `user_id` | `uuid` | no | — | `(company_id, user_id)` references `identity.users` | never |
| `role` | `text` | no | — | `CHECK (role IN ('ceo','pm','worker'))`. `client` is a portal matter | yes |
| `updated_at` | `timestamptz` | no | `now()` | — | yes |

**Primary key** `(user_id, role)`. A separate unique index `user_roles_one_role_key (user_id)` holds v1 to one role per user. Multi-role later drops that index and moves no data (OQ2-18). A role change updates the row.

### 3.6 T2-5 `identity.sessions` and T2-6 `identity.refresh_tokens`

A **session** is one sign-in on one device. Its refresh tokens form a chain: each rotation adds one (OQ2-08).

`identity.sessions`

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `session_id` | `uuid` | no | `gen_random_uuid()` | **Primary key**; `UNIQUE (company_id, session_id)` | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `user_id` | `uuid` | no | — | `(company_id, user_id)` references `identity.users` | never |
| `tenant_lifecycle_version` | `integer` | no | — | The company's `lifecycleVersion` at sign-in (§4.6) | never |
| `created_at` | `timestamptz` | no | `now()` | — | never |
| `absolute_expires_at` | `timestamptz` | no | — | Sign-in time plus 30 days | never |
| `may_replace_authenticator` | `boolean` | no | `false` | `true` only for a session made with a recovery code, and of use for 15 minutes from `created_at` (§4.13); cleared when a replacement is confirmed | `true` to `false` only |
| `revoked_at` | `timestamptz` | yes | — | — | once |
| `revoke_reason` | `text` | yes | — | `logout`, `revoke_all`, `password_reset`, `role_changed`, `deactivated`, `reactivated`, `two_factor_changed`, `tenant_suspended`, `tenant_terminated`, `token_reuse`, `session_limit`. Set with `revoked_at` | once |

Index: `(company_id, user_id, absolute_expires_at) WHERE revoked_at IS NULL`.

`identity.refresh_tokens`

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `token_id` | `uuid` | no | `gen_random_uuid()` | **Primary key** | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `session_id` | `uuid` | no | — | `(company_id, session_id)` references `identity.sessions` | never |
| `token_hash` | `bytea` | no | — | SHA-256 of the 32 random bytes; `CHECK (octet_length(token_hash) = 32)`; `UNIQUE` | never |
| `issued_at` | `timestamptz` | no | `now()` | — | never |
| `expires_at` | `timestamptz` | no | — | The earlier of issue plus 7 days and the session's `absolute_expires_at` | never |
| `rotated_at` | `timestamptz` | yes | — | Set when this token is exchanged | once |

At most one unrotated token per session: unique index `(session_id) WHERE rotated_at IS NULL`.

### 3.7 T2-7 `identity.password_tokens`

One table for three kinds of single-use token: the first password (`invitation`), a reset (`reset`), and the set-up of two-factor sign-in (`two_factor`). The first two let their holder set a password; the third, with the password, lets them set up an authenticator (§4.13).

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `token_id` | `uuid` | no | `gen_random_uuid()` | **Primary key** | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `user_id` | `uuid` | no | — | `(company_id, user_id)` references `identity.users` | never |
| `purpose` | `text` | no | — | `CHECK (purpose IN ('invitation','reset','two_factor'))` | never |
| `token_hash` | `bytea` | no | — | SHA-256; 32 bytes; `UNIQUE` | never |
| `address_hash` | `bytea` | no | — | SHA-256 of the address the link was sent to. Setting a password is refused unless it matches the user's current address | never |
| `created_at` | `timestamptz` | no | `now()` | — | never |
| `expires_at` | `timestamptz` | no | — | Invitation: 72 hours. Reset and two-factor set-up: 1 hour (the Auth document) (OQ2-24) | never |
| `used_at` | `timestamptz` | yes | — | — | once |
| `superseded_at` | `timestamptz` | yes | — | Set when a newer token is issued for the user | once |

**Used or superseded, never both:** `password_tokens_ended_check`, `CHECK (used_at IS NULL OR superseded_at IS NULL)`. Every statement that sets either one has `WHERE used_at IS NULL AND superseded_at IS NULL`.

**Password links are one per user; set-up tokens are not limited by the database.** Unique index `password_tokens_live_link_key`: `(user_id) WHERE purpose IN ('invitation','reset') AND used_at IS NULL AND superseded_at IS NULL`. Only the worker writes these, one delivery at a time. A `two_factor` token is written by both the API and the worker, and the worker holds no user lock: a uniqueness rule there could be broken by a row the other had not yet committed, failing the delivery or the request. Several live set-up tokens are harmless: each also needs the password, lasts an hour, and works only while no authenticator is confirmed. The link limits bound their number.

| Writes | Supersedes |
|---|---|
| The worker sending an `invitation` or `reset` link | Every password link not yet used or superseded, expired ones included; **never** a set-up token |
| The worker sending a set-up link | Nothing |
| Setting a password (UC2-07) | Live set-up tokens, before it inserts a new one |
| Confirming set-up (UC2-30) | The user's other live set-up tokens |
| Archive, reactivation, address correction, two-factor reset | Every live token (a reset of two-factor: set-up tokens) |

Index `(user_id, expires_at) WHERE used_at IS NULL AND superseded_at IS NULL`, for "the live tokens of a user", which every supersede in the table above takes. **The one exception:** the worker's supersede of password links takes expired ones too, because the unique index counts them.

**A token lives at most 72 hours:** `password_tokens_lifetime_check`, `CHECK (expires_at <= created_at + interval '72 hours')`. `created_at` is the start of the transaction, and a link is written after a send that may take 30 seconds (§5.6). So the insert computes `expires_at = now() + interval`, from the same transaction time, and **not** from `clock_timestamp()` (the one exception to §5.2). A link therefore lives up to 30 seconds less than stated.

### 3.8 T2-8 `identity.custom_roles` and T2-9 `identity.user_custom_roles`

Stored so nothing is lost (D-02). Nothing reads them for authority. Phase 2 has no route and no use case that writes them (OQ2-20).

| Table | Columns |
|---|---|
| `custom_roles` | `custom_role_id` (PK; also `UNIQUE (company_id, custom_role_id)`), `company_id` (FK), `name` (1–100, trimmed), `description` (≤ 500, nullable), `permission_keys text[]` (default empty; each `^[a-z][a-z_]{1,49}$`), `created_at`, `updated_at`, `archived_at` (nullable) |
| `user_custom_roles` | `company_id` (FK), `user_id`, `custom_role_id`, `assigned_at`, `removed_at` (nullable). Both pairs are composite foreign keys with `company_id`. Unique `(user_id, custom_role_id) WHERE removed_at IS NULL` |

The roles redesign can replace both tables without touching `user_roles`.

### 3.9 T2-10 `identity.sign_in_attempts` and T2-11 `identity.company_guards`

`sign_in_attempts` counts sign-in attempts, reset requests, invitations and two-factor set-up links for an address, whether or not it belongs to anyone (§4.5, §5.6). It has no `company_id`, because an unknown address has no company.

| Column | Type | Rules |
|---|---|---|
| `address_hash` | `bytea` | SHA-256 of the normalised address. The address itself is not stored |
| `purpose` | `text` | `CHECK (purpose IN ('sign_in','reset','invitation','two_factor'))`; **primary key** `(address_hash, purpose)`, so no limit uses up another's allowance. `reset` counts requests from signed-out people; `invitation` counts those made by a CEO or by the script; `two_factor` counts set-up links (§5.6) |
| `failure_count` | `integer` | ≥ 0. For `sign_in`, the attempts counted in the window; for the others, the requests |
| `window_started_at` | `timestamptz` | — |
| `blocked_until` | `timestamptz`, nullable | — |

**The hashes can be guessed:** anyone who can read the table can test whether a given address is in it. Only `ledger_app` and the owner can, and `ledger_app` already reads every user's address in clear. What the table adds is addresses that somebody typed and that have no account. A keyed hash would need a new secret, and reusing a signing key would be wrong, so the plain hash is kept (OQ2-35).

`company_guards` holds one row per company that has users: `company_id uuid` (primary key, FK, `ON DELETE RESTRICT`) and `locked_at timestamptz NOT NULL DEFAULT now()`. It exists to be locked (§4.3). `INSERT (company_id)` is enough, because the other column has a default. `UPDATE (locked_at)` is granted only because PostgreSQL requires an `UPDATE` privilege to lock a row; nothing updates it.

### 3.10 The foreign key on `tenant.configurations.updated_by`

A custom migration in this phase adds:

```sql
ALTER TABLE tenant.configurations ADD CONSTRAINT configurations_updated_by_fkey
  FOREIGN KEY (company_id, updated_by) REFERENCES identity.users (company_id, user_id) ON DELETE RESTRICT;
```

The pair means a configuration can only name a user of its own company. Users are never deleted, so the key never blocks a change. As for PA-04 (Phase 1 §3.7): the application issued no token in Phase 1, the test database is rebuilt on every run, and the development database should hold no value. The migration does not use `NOT VALID`. If it fails on stray rows, the engineer stops and reports, and does not clear or delete anything (OQ2-21).

`audit.audit_entries.actor_id` gets no key: it can also name a portal account or be `NULL` for the system.

### 3.11 Grants

Written as in Phase 1 §3.5. Inserts name exactly the granted columns, so they use parameterised `sql` templates.

| Table | `ledger_runtime` (API and worker) | `ledger_app` only (API and script) | `ledger_worker` only |
|---|---|---|---|
| `users` | `SELECT` | `INSERT (user_id, company_id, display_name, created_by)`; `UPDATE (status, activated_at, deactivated_at, updated_at)` | — |
| `sign_in_addresses` | `SELECT` | `INSERT (user_id, company_id, email)`; `UPDATE (email, released_at)` | — |
| `address_history` | nothing | `SELECT`; `INSERT (company_id, user_id, previous_email, new_email, changed_by)` | — |
| `credentials` | **nothing** | `SELECT`; `INSERT (user_id, company_id, password_hash, password_set_at)`; `UPDATE (password_hash, password_set_at, reentry_count, reentry_window_started_at, reentry_blocked_until, email_code_sends, email_code_last_send_at, email_code_failures, email_code_refunds)` | — |
| `authenticators` | nothing | `SELECT`; `INSERT (user_id, company_id, pending_box, pending_nonce, pending_key_id, pending_created_at, pending_from_recovery)`; `UPDATE` (every column but `user_id` and `company_id`) | — |
| `recovery_codes` | nothing | `SELECT`; `INSERT (company_id, user_id, code_hash)`; `UPDATE (used_at, revoked_at)` | — |
| `sign_in_challenges` | nothing | `SELECT`; `INSERT (challenge_id, company_id, user_id, token_hash, method, password_set_at, enrolled_at, password_checked_at, code_box, code_nonce, code_key_id, expires_at)`; `UPDATE (recovery_failures, ended_at)` | — |
| `user_roles` | `SELECT` | `INSERT (company_id, user_id, role)`; `UPDATE (role, updated_at)` | — |
| `sessions` | `SELECT`; `UPDATE (revoked_at, revoke_reason)` | `INSERT (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at, may_replace_authenticator)`; `UPDATE (may_replace_authenticator)` | — |
| `refresh_tokens` | nothing | `SELECT`; `INSERT (company_id, session_id, token_hash, expires_at)`; `UPDATE (rotated_at)` | — |
| `password_tokens` | `SELECT` (every column but `token_hash`); `UPDATE (superseded_at)` | `SELECT`; `UPDATE (used_at)`; `INSERT (company_id, user_id, purpose, token_hash, address_hash, expires_at)` (the two-factor token that set-password returns, §4.13) | `INSERT`, the same columns |
| `custom_roles`, `user_custom_roles` | nothing | nothing | nothing |
| `sign_in_attempts` | nothing | `SELECT`; `INSERT`; `UPDATE` | — |
| `company_guards` | nothing | `SELECT`; `INSERT (company_id)`; `UPDATE (locked_at)` | — |

**Who can read a password hash or an encrypted secret:** `ledger_app`, because the API verifies passwords and codes, and the owner. **The worker cannot**: it has no privilege on `credentials` or on the three two-factor tables (which hold the sealed e-mailed codes too), and it has no two-factor key, so a defect in a subscriber cannot read or change them. The script shares `ledger_app` (Phase 1 OQ1-10) and no script command reads a hash.

**No runtime role reads the custom-role tables** and none writes `display_name`: nothing in this phase does either. A later phase that adds the writer adds its grant.

**What the worker can still do.** It inserts password tokens (§4.7). Whoever controls the worker could therefore issue a link for any user and set that user's password through the API; for a user with no authenticator they could set one up too. It cannot do so by reading anything, and it cannot remove an authenticator. This is stated, not solved (OQ2-07).

### 3.12 Database rules

Triggers as in Phase 1 §3.6, `BEFORE` row triggers unless stated, not `SECURITY DEFINER`, with no `set_config`, and with `EXECUTE` revoked from `PUBLIC`. Each refusal is `check_violation` (23514) with the constraint name given, so a test can tell one refusal from another. Being `BEFORE` triggers, they answer before any `CHECK`. Table constraints are named by Phase 1 §3.1.10. A check over several columns that §3 gives no name (two on `authenticators`, one each on `sign_in_challenges` and `sessions`) is pinned by what it refuses, not by its name.

**Which name is reported when one change breaks several rules.** Each table's trigger checks in this order and stops at the first: (1) a change to a `deactivated` `users` row other than reactivation: `users_deactivated_frozen`, so `deactivated → active` and changing `company_id` or `display_name` on such a row report it; (2) a "never" column: `identity_column_frozen`; (3) a "once" column that already holds a value and is changed or cleared (`activated_at`, `released_at`, `ended_at`, `revoked_at`, `revoke_reason`, `rotated_at`, `used_at`, `superseded_at`): `identity_column_once`; (4) the table's own rule: `users_status_transition` (for example `active → invited`) or `sign_in_addresses_email_frozen`.

| Constraint name | Rule |
|---|---|
| `identity_no_delete` | (A row trigger for `DELETE` and a statement trigger for `TRUNCATE`.) No `DELETE` and no `TRUNCATE` on any `identity` table except `sign_in_attempts`, which holds counters and not records. No runtime role has either privilege there; Phase 9's maintenance job trims it |
| `identity_column_frozen` | A column marked "never" in §3 cannot change |
| `identity_column_once` | A column marked "once" goes from `NULL` to a value and never back |
| `sessions_replacement_right` | `sessions.may_replace_authenticator` changes only from `true` to `false` |
| `users_status_transition` | `users.status` moves only as §4.2 allows |
| `users_deactivated_frozen` | A `deactivated` `users` row changes in one way only: `status` to `invited` with `deactivated_at` cleared (and `updated_at`), and only if `activated_at` is set |
| `sign_in_addresses_email_frozen` | `email` changes only while the user is `invited` |
| `sign_in_addresses_release` | `released_at` is set only while the user is `deactivated` with `activated_at IS NULL`. Phase 9 relaxes it (§4.14) |
| `users_last_active_ceo` | Deferred constraint trigger on `users` and `user_roles`: refuses a commit that removes the last active CEO of a company, **unless** the company has a user with role `ceo`, status `invited`, `created_by` and `activated_at` `NULL` and `created_at = transaction_timestamp()`: a CEO the script makes in this same transaction (UC2-22 with `--replace`). `created_at` is not in `ledger_app`'s `INSERT` grant. The API could meet the condition only by creating such a row itself, which no use case of its own does. It takes the `company_guards` row lock first, which the use cases already hold, so two transactions that forgot it cannot each remove a different CEO. It reads only `identity` tables (§4.3) |

### 3.13 What grows without limit

No row of these tables is deleted in this phase. The figures assume 100 staff.

| Table | A row for each | Rough size |
|---|---|---|
| `refresh_tokens` | Every refresh: one per 15 minutes of use | About 32 a user a working day: some 800,000 a year |
| `sessions` | Every sign-in | One a user a working day: some 25,000 a year. At most 20 per user are live, but ended rows stay |
| `password_tokens` | Every link sent, and every two-factor set-up | A few per user a year |
| `sign_in_challenges` | Every correct password of an enrolled user or a site worker, and every code asked for again | Tens of thousands a year: a worker is held to 10 a day (§4.15). Someone who holds a CEO's or project manager's password can make them as fast as the password queue allows |
| `recovery_codes` | Ten per enrolment | Small |
| `address_history` | Every change of an address | Small |
| `sign_in_attempts` | Every address and purpose, unknown ones included | The exposed one. For each API process, a flood of reset requests is held to about 43,000 rows a day (UC2-06), and a flood of sign-ins only by the password queue, under 500,000 a day |

**Phase 9 gets the retention job:** delete tokens and sessions that ended (revoked, or past `absolute_expires_at`) more than 90 days ago, link tokens and challenges used, superseded or expired for as long, and counter rows whose window and block ended over a day ago. A rotated token is needed to detect reuse only while its session is live, and the audit log keeps the history. It must relax `identity_no_delete` on `sessions`, `refresh_tokens`, `password_tokens` and `sign_in_challenges`, for a maintenance role that alone gets `DELETE`. D-05 bans hard-delete endpoints; this is not one.

---

## 4. DOMAIN MODEL

### 4.1 Aggregates and value objects

| Aggregate | Tables | Invariants it holds |
|---|---|---|
| **User** | `users`, `user_roles`, `sign_in_addresses`, `credentials` | One role; status lifecycle; one address; only an `active` user has a usable password |
| **Authenticator** | `authenticators`, `recovery_codes`, `sign_in_challenges` | At most one confirmed secret; a code step is used once; a recovery code once |
| **Session** | `sessions`, `refresh_tokens` | One live token; rotation; revocation is final |
| **PasswordToken** | `password_tokens` | Single use; one live password link per user; expiry |
| **CustomRole** | `custom_roles`, `user_custom_roles` | Data only |

| Value object | Rule |
|---|---|
| `EmailAddress` | Trim; lower-case; then ≤ 254, printable ASCII, and the shape rule of Phase 1 §4.1 `ContactEmail`. An address outside ASCII is refused (OQ2-03) |
| `DisplayName` | The text rule of Phase 1 §4.1; 1–200 |
| `DoctrineRole` | `ceo`, `pm`, `worker` |
| `Password` | §4.4. It never appears in an error, a log or a returned value |
| `SecretToken` | `<company id>.<32 random bytes, base64url>`. Used for refresh tokens, links, two-factor set-up and sign-in challenges. The company id lets a public route find the company without a cross-company read; a false id finds nothing. Only the hash of the random part is stored |
| `TotpSecret`, `TotpCode`, `RecoveryCode` | §4.13. None appears in an error, a log or an answer other than the one that shows it |
| `UserStatus`, `RevocationReason` | As in §3 |

The domain layer imports nothing outside its own `domain/` folder (Phase 0 §4.8), so these are Identity's own classes, not the tenant module's.

### 4.2 State machines

**User**

| From | To | Who | Condition |
|---|---|---|---|
| — | `invited` | CEO; script (first or recovery CEO) | The address is free |
| `invited` | `active` | The person holding a valid invitation or reset link | A password is set in the same transaction |
| `invited`, `active` | `deactivated` (**archived**) | CEO; script (operator: §5.8) | §4.3; §4.14: everything that lets the person in is ended in the same transaction. The address stays held, unless the account was never activated |
| `deactivated` | `invited` | CEO (reactivation) | The account was activated once and its address is still held (§4.14) |

There are three kinds of `deactivated` user: **archived** (`activated_at` set, address held: can be reactivated); **cancelled invitation** (`activated_at` `NULL`, address free: cannot); and, from Phase 9, **ended** (address released: cannot). An `invited` user may be new or reactivated; `activated_at` tells them apart.

**Session:** `live → revoked`, once. A session also ends by expiry, with no write.

**Refresh token:** `current → rotated`, once.

**Password token:** `live → used` or `live → superseded`, once; or expired, with no write.

### 4.3 The last active CEO

**An active CEO** is a user with status `active` and role `ceo`. An `invited` CEO does not count, because that person cannot sign in. An `active` CEO with no authenticator yet **does** count: their password and mailbox are enough to finish set-up (§4.13).

A change that removes an active CEO (deactivation, or a change of role) is refused if no other active CEO would remain. Reactivation never removes one: it makes an `invited` user. So that two requests cannot both pass:

1. The use case locks the company's `company_guards` row (`FOR NO KEY UPDATE`).
2. It locks the user rows it needs, by the rule of §5.4.
3. **After the locks**, in new statements, it re-reads the acting user (still an active CEO, else refused), then the target, then counts the other active CEOs.
4. It writes.

**The one exception** is the operator's replacement of a CEO (UC2-22 with `--replace`, §5.8): in one transaction it creates an `invited` recovery CEO and archives the named one, even the last active one. The company then has no active CEO until the link is used. No route can do this.

Whatever ends a user's sessions locks the user row first, and sign-in takes the same lock before it creates one, so no session slips in behind a revocation. The order of locks is §5.4's; the deferred trigger of §3.12 is the net under this rule.

### 4.4 Passwords

- At least 12 characters, counted as code points, after Unicode NFC normalisation.
- **At most 72 bytes of UTF-8.** bcrypt ignores everything after 72 bytes, so a longer password is refused, not cut. Twelve characters are at most 48 bytes, so the two limits never conflict (OQ2-15).
- No trimming: the text rule of Phase 1 does not apply to passwords. NUL and unpaired surrogates are refused.
- NFC normalisation and the 72-byte measure apply **at sign-in too**, before the comparison.
- No composition rules.
- bcrypt, cost 12, done by `bcryptjs` in the platform's password threads, behind a queue, because each comparison costs about half a second of one processor (§5.3).
- At sign-in, a password over 72 bytes is refused with the same answer as a wrong one.
- Setting a password never signs anyone in and never changes two-factor sign-in (§4.13).

### 4.5 Signing in

Login takes an e-mail address and a password, and no company (OQ2-01).

1. In one unit with no company: count the attempt for the address atomically (below) and, unless it is blocked, find the company and user by the address (§3.3). Commit it before anything else happens. A blocked address is refused.
2. In a short unit for that company, read the status, the hash and the role, and close it. With no user, run the same read for a company that does not exist, so both paths do the same database work.
3. Keep no unit open from here until the match is known.
4. Compare the password. With no user, or no usable password (an archived or never-activated account included), compare against the platform's decoy hash of the same cost (`compare(password, null)`, §5.3). Small timing differences can remain.
5. If it matches, open a second unit: lock the user row `FOR NO KEY UPDATE`; then, in new statements, confirm that the user is `active`, the hash is unchanged and the tenant is `active`, and **read the current role and enrolment**. Then, by the role read under the lock, one of three things: a site worker gets a **challenge and a code by e-mail** (§4.15); an enrolled CEO or project manager gets a **challenge** for their app (§4.13); one who is not enrolled gets a **set-up link** by e-mail. **No session comes from this step.** A role that changed since step 2 is not a refusal: what follows is for the current role. The verified user's context, which gives the audit entry its actor role, is made before the unit; if the role read under the lock differs from it, the unit writes nothing and is run once more with a context for the current role. A second difference answers `503 SERVICE_BUSY`. UC2-07 does the same.

**One answer** for an unknown address, a wrong password, an invited user and an archived user: `401`, the same code and message. A suspended or terminated tenant is named (`403`) only after the password is correct.

**Throttle** (OQ2-16; the request has its turn in the queue of §5.3 first). The count goes up before the password is compared, so parallel guesses cannot all pass the check first. One statement counts and returns the window it counted in. **If `blocked_until` is in the future, it refuses without counting, however old the window is.** (A block more than twice its own length ahead was written before the server's clock went back, and is ignored; so is any stored window or list entry a whole window ahead of now. This holds for every counter of §4.5, §4.13, §4.15 and §5.6, not for an expiry, the 24-hour hold or `last_used_step`.) Otherwise a window 15 minutes old, or one whose block has ended, starts again at zero; then the count goes up, and the fifth attempt also sets the block for 15 minutes. So a block can outlast its window. **That fifth attempt is still compared**, so a correct fifth password signs in. Every later one is answered `429`, whether or not the address exists. **A correct password that is then refused** (an inactive company, or `503`) **stays counted.** So does one whose client disconnects during the comparison: the context from `deps.auth` has expired with the response, so the second unit throws `ContextExpiredError`, nothing is created and a `500` is logged. **The refusals of an e-mailed code take the count back** (§4.15): the password was right. The API also limits the total number of password comparisons it runs.

**A success takes back only its own count** (OQ2-36). A correct password that leads to a challenge or a set-up link, or is refused for its e-mailed code (§4.15), is a success. A sign-in counts in one unit and succeeds in a later one. The success subtracts **one**, and only if the window is still the one it counted in; if the result is below five, it clears the block. Guesses counted before or after it stay. **The costs:** the user's own earlier typing mistakes stay counted until the window ends, so four mistakes, a success and one more mistake block the address; and someone who knows an address can keep its owner from signing in. An operator script command clears a block. **Phase 9 must close this before the first real company** (BACKEND_IMPLEMENTATION_ROADMAP.md), for example with a separate count for each known device.

**Password checks inside a session have a count of their own**, `reentry`, per **user** (the columns on `credentials`, §3.4): §4.12, its port, set-up (UC2-29, 30), replacement and regeneration (UC2-31, 32). The rules are the throttle's (five in 15 minutes, a 15-minute block, a right password takes back its own count, `429 TOO_MANY_ATTEMPTS`). Sign-in failures never block these checks, and these never block sign-in. So someone with a session and no password gets five guesses here besides five at sign-in, and can keep these checks blocked until the CEO ends all their sessions or sets a new password by a link.

**Clearing.** Setting a password (UC2-07) clears the address's `sign_in` counter, the user's `reentry` count and the user's e-mail code records. `clear-block` clears those and the address's `reset`, `invitation` and `two_factor` counters. A two-factor reset clears `two_factor`; an archive and a reactivation clear `reentry`. Clearing sets the count to zero, removes the block and starts a new window, so that a success still in progress takes nothing from it. **What a reset reveals, an accepted limit:** someone who is guessing against an address and sees its allowance return early learns that the owner reset the password, and so that the address has an account.

**A sign-in block stops new sign-ins only.** Sessions that already exist keep working, password checks in them included. A completed password reset clears a block, but **only once an e-mail provider exists**; until then only the script command or the 15 minutes do.

### 4.6 Sessions

- **Access token:** as Phase 0 §4.3, 15 minutes, plus the session id claim `sid` (OQ2-25).
- **Refresh token:** a `SecretToken`, 7 days, sent only as a cookie: `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api/v1/auth/refresh`. Logout is `POST /api/v1/auth/refresh/logout`, under that path, so it receives the cookie and Phase 0's path rule holds (OQ2-11). Both routes check `Origin`.
- **Lifetime:** each rotation gives 7 days more, never past 30 days from sign-in (OQ2-10).

**Sign-out** needs only the token. It ends the token's session whether the token is current, rotated or expired (UC2-03): a copied cookie that has already been refreshed must not survive the user signing out.

**Refresh** succeeds only if all of these hold, read under locks on the user and session rows (§5.4): the token is current and unexpired; the session is not revoked; the user is `active`; the tenant is `active`; and the company's `lifecycleVersion` equals the session's. It then marks the token rotated, adds the next one and signs a new access token with the current role. It asks for no code: the session was made with one (§4.13).

**A rotated token that comes back** (OQ2-09) is **always refused**. What differs is whether it counts as theft:

- Within 10 seconds of its rotation it is treated as a second tab. Nothing is issued and nothing is revoked. The answer tells the client to retry; the browser already holds the new cookie from the first tab.
- After that the whole session is revoked (`token_reuse`), and audited.

**A live session** is one that is not revoked and is before its `absolute_expires_at`. Idle expiry, the seven days of its current token, is not considered. This is what "live" means everywhere in this document.

**What ends sessions**

| Cause | Which | When |
|---|---|---|
| Logout | That session | In the request |
| Revoke all (the user, or a CEO for a user) | All of the user's, and live challenges | In the request |
| Password reset | All of the user's | In the reset transaction |
| Archive; role change (OQ2-13); reactivation (defensive: none should be live) | All of the user's | In the same transaction |
| Two-factor sign-in reset, or the authenticator replaced | All of the user's, but the one making a replacement | In the same transaction |
| A twenty-first sign-in (`session_limit`, UC2-28, UC2-30) | The one least recently refreshed | In the transaction that makes the session |
| A rotated token used again (`token_reuse`) | That session | At the refresh |
| Tenant suspended or terminated | All of the company's with an older `lifecycleVersion` | By subscriber (`any`); refresh already refuses before it runs |

**Tenant reactivation restores nothing** (OQ2-14). Users sign in again. Events have no order (Phase 1 §7.3): because the subscriber revokes only sessions whose version is lower than the event's, a late `TenantSuspended` cannot end a session created after reactivation. There is no `TenantReactivated` subscriber.

**Access tokens already issued.** Every revocation above, `token_reuse` included, takes effect on the next request, because each request checks the session (§4.9). Nobody, a thief included, keeps the rest of the 15 minutes.

### 4.7 Passwords by link

No password is ever typed for someone else, printed or returned.

**While a user is `invited`, every link is an invitation**, with its 72 hours, whatever asked for it.

1. Creating or reactivating a user, or asking for a reset, records a `PasswordLinkRequested` event (a new type, OQ2-26) that carries the user id and the purpose, and no address or token.
2. A worker subscriber (`active_only`) reads the address, makes a token, sends the link and then, if the user still qualifies, supersedes older password links (§3.7) and stores the token and address hashes (§5.6). The raw token exists only in that process's memory.
3. The person sets a password with the token. This is refused if the user is archived, or if the address has changed since the link was made. A link for two-factor set-up is used as §4.13 says.

The request for a reset always answers the same way, whether or not the address exists, and sends nothing itself, so its timing says as little as possible.

**Delivery** (`deps.email`, PA2-05) says whether a provider is configured, and sends one message of a fixed kind to one address. It never logs the address, the link or the body. A failure is a failed delivery of the event, so the worker retries; each retry issues a new token.

**With no provider configured** (the state at the end of Phase 2): the subscriber creates no token, writes one `INFO` line with the user id and purpose, and counts the event as handled. The user stays as they were. When a provider exists, the CEO or the operator asks for the invitation again, or the person signs in again for a set-up link. Tests bind a capturing implementation. There is no development adapter that writes links to a file or the console (OQ2-07).

### 4.8 The initial CEO

`npm run -s tenant -- provision` requires the first CEO's name and address, read from standard input and never from options (§5.8), so no new company is left without a CEO. In **one transaction** it provisions the tenant (Phase 1 UC-01) and calls Identity's `createInitialCeo(uow, …)`, passing the script's `platformAdmin` record (the direct-call pattern of Phase 0 §4.9, with PA2-08). The name and address go into `identity` only. No event carries them, no audit entry quotes them and no output prints them. The `PasswordLinkRequested` event then sends the invitation (§4.7). The invitation link sets the password and leads straight into two-factor set-up (§4.13).

A second command does the same for a company that has no CEO, which covers every company provisioned in Phase 1. It is refused if the company has a CEO who is not `deactivated`; the guard lock makes two runs safe. The script can also correct the address of an `invited` user. The same transaction supersedes that user's live tokens and asks for a new invitation; an archive supersedes them too.

So there is **no `TenantProvisioned` subscriber** (OQ2-06).

### 4.9 Authority from the database

The token's `role` is a claim, not the authority. Identity can depend on the tenant module; the tenant module cannot depend on Identity. So both checks go through a port the platform defines and Identity implements (OQ2-12).

1. **Every authenticated `/api/v1` request** (PA2-02). After the tenant status check, PS-10 reads the user's status and role and the session named by `sid` **in one statement** that joins `users`, `user_roles` and `sessions`, with no cache. **That session must belong to the token's user** (`sub`) in the token's company; any other is treated as unknown. The company's lifecycle version comes from PA-02's cached status lookup, which now returns it beside the status from the same row, so it costs no extra query. So after a suspension and reactivation, old access tokens stop working within the cache lifetime (5 seconds by default), whether or not the subscriber has run. Once Identity is registered, the API and the worker refuse to start without a binding for the port, as for the status port. So every route, tenant UC-07 included, runs with a role the database has just confirmed, and `requireRole` can trust the context. The platform runs this read under a system context named `platform.userAuthority` and builds the user's context only after it passes. **It fails closed** (order and answers: Phase 0 §4.11.5): a failed read is `500`; a user who is not `active` or a session that is not live is `401 UNAUTHENTICATED`, and so is a session older than the company's `lifecycleVersion`; a changed role is `401 TOKEN_EXPIRED`.
2. **A write that depends on authority** (PA2-03). Inside its own unit, the use case locks the acting user's row and confirms status and role. A demotion that committed first is seen; one that comes later waits. A module outside Identity asks the port, which locks the acting user only, `FOR NO KEY UPDATE`, and throws the platform's `ForbiddenError` (an error of Identity's own would pass the tenant module's error mapping and answer `500`); tenant UC-06 does this, and Phase 4's approval paths will (Phase 0 §4.10). An Identity command confirms the same facts itself, because it may have a second user to lock in the same pass (§5.4). The port is not `humanOnly`, so it lacks that wrapper's poisoning. The platform's wrapper for this port therefore **poisons the unit** on a refusal by `lockAndConfirm`: a caller that catches the `ForbiddenError` cannot commit, and the unit rejects with a `ForbiddenError`. The unit also refuses to commit while a call of `lockAndConfirm` is unsettled, so a call that was not awaited cannot be committed past. That is judged when the work settles (Phase 0 §4.11.5).

**Cost (to be measured).** The check of item 1 is one short unit, four round trips, on every authenticated request (a configuration read goes from 4 to 8 on a status cache hit and from 8 to 12 on a miss); it is not joined to the handler's unit, which would move it after admission. An action of §4.12 has **three units besides its write**: `prepare`, the attempt count, and the code check, which also takes the count back.

The tenant module requires the port and imports nothing from Identity.

### 4.10 Actors, roles and what other modules get

| Actor | May |
|---|---|
| CEO | Create users, read and list users, change roles, archive, reactivate, revoke a user's sessions, reset a project manager's or worker's two-factor sign-in; all of it for the own company only. A CEO may demote or archive themselves if another active CEO remains |
| PM, worker | Sign in; read their own context; revoke their own sessions. A PM also manages their own authenticator and recovery codes |
| Anyone, signed out | Login and its second step, refresh, logout, ask for a reset, set a password with a token, set up two-factor sign-in with a token and the password |
| Script (`tenant-cli` for `provision`, `identity-cli` for the identity commands; §5.8) | Create a first CEO or a recovery CEO, correct an invited user's address, resend an invitation, clear a sign-in block, archive a user, reset a CEO's two-factor sign-in, count secrets by key |
| Subscribers | Create password tokens; revoke sessions on tenant events |

**Public surface** (`index.ts`): the module registration and `getUserContext(uow, userId)`: user id, role, status, for the context's company; and `getDisplayNames(uow, userIds)`: `{ userId, displayName }` for each id that is a user of the context's company, whatever their status, so that past assignments keep a name. Unknown ids, another company's included, are left out; no address is returned. An archived user keeps their name until the archive ends (§4.14). The caller decides who may see the names, and never logs them or puts them in an event or audit entry (INV2-5). Also `listActiveUsers(uow, { roles, afterUserId, limit })`, for choosing a worker or a project manager: `{ userId, role, displayName }` and nothing else, of the `active` users (an `invited` one, a reactivated person included, is not listed) of the context's company who hold one of `roles`, in `userId` order, starting after `afterUserId` (absent for the first page). `roles` is a non-empty list of `ceo`, `pm` and `worker`. `limit` is a whole number of at least 1; above the platform's `MAX_LIMIT` (200) it is taken as `MAX_LIMIT`. A page shorter than the limit applied is the last. An empty `roles` or a limit below 1 is `InvalidValueError`. It takes no lock, and it serves units of a human actor only: a context whose actor is not a `user`, or one with causation, is refused with the platform's `ForbiddenError`. A user who stays active with a listed role while a caller pages appears exactly once; one activated meanwhile may be missed. The index behind `UNIQUE (company_id, user_id)` (§3.2) serves it, with the role read by the primary key of `user_roles`; no index is added. Names are treated as those of `getDisplayNames`. Also `getUserContexts(uow, userIds)`, the batch of `getUserContext`, so that the stock and equipment phase can list what people who have left still hold: `{ userId, role, status }` for each id that is a user of the context's company, whatever their status. Unknown ids, another company's included, are absent; no name and no address; no lock. At most `MAX_LIMIT` (200) ids, more being `InvalidValueError`; an empty list gives an empty result. As for `getUserContext`, there is no actor rule. Further names are added when a later phase needs them. The acting user's id and role are already in `ctx.actor`.

The module also **defines** two ports for the reactivation prompts, `identity.archivedWork` and `identity.archivedEquipment`, and exports their tokens and types; other modules provide them (§4.14). From Phase 5 it adds the port `identity.ceoReentry` over §4.12, provided only when `createIdentityModule({ provideCeoReentry: true })`: **off by default**, and the real registry turns it on in Phase 5.

**`admin.ts`**, imported by the two scripts only and re-exported nowhere: `createInitialCeo`, `correctInvitedAddress`, `resendInvitation`, `listCeos`, `clearSignInBlock`, `createRecoveryCeo`, `deactivateUserByOperator`, `resetTwoFactorByOperator`, `countTwoFactorKeys` (UC2-15 to UC2-18, UC2-22, UC2-23, UC2-35, UC2-36, and UC2-14 for the script), and `checkFirstCeoInput`, which validates the first CEO's name and address before the runtime opens and takes no context. Every other one refuses a context for which `isScriptRuntimeContext` is false. Each one that writes takes the script's `platformAdmin` record (§5.8) and refuses without it. Identity never uses the literal `tenant-cli`.

**Obligation on Phase 6a.** The portal shows a **first name** only (Phase 3 draft, OQ3-29), and this phase stores one `display_name`. Phase 6a's specification records how a first name is obtained. The name is **not** split here, and nothing in this phase guesses one.

### 4.11 Invariants this phase owns

| ID | Invariant |
|---|---|
| INV2-1 | Every user belongs to exactly one company, and no route, lookup or foreign key crosses companies except the lookup by address (§3.3), used by sign-in and the reset request |
| INV2-2 | A user has exactly one doctrine role |
| INV2-3 | An address belongs to at most one account whose address has not been released, archived accounts included |
| INV2-4 | No password, token, hash, two-factor secret, code or recovery code appears in a log, an event, an audit entry, an error, a response other than the one that issues or shows it, or script output |
| INV2-5 | No name or e-mail address appears in a log, an event, an audit entry or script output. The exceptions are the operator's own name and reason in `metadata.platformAdmin` (§5.8) |
| INV2-6 | A company with an active CEO never loses its last one, except by the operator's replacement, which puts an `invited` CEO in its place in the same transaction (§4.3) |
| INV2-7 | A revoked session never issues a token again |
| INV2-8 | A rotated, expired, used or superseded token never issues a token or sets a password. A rotated or expired refresh token can still end its own session |
| INV2-9 | Only the CEO changes a role |
| INV2-10 | No custom role or permission key affects authorisation |
| INV2-11 | Every session starts from a second step: for a CEO or project manager their app (a code, a recovery code, or the code that confirms set-up); for a site worker a code sent to their e-mail. **One factor per role**, decided from the role read under the lock at each step. No password alone gives a session or enrols an authenticator |
| INV2-12 | A code is accepted once per user |
| INV2-13 | After reactivation no password, authenticator, recovery code, link, challenge or session from before it works |
| INV2-14 | An e-mailed code works once, only with the challenge it was made for, and appears nowhere but in that e-mail and, sealed, on the challenge |

### 4.12 The password and a code again (D-20)

A stolen access token or an unlocked screen must not be able to make a CEO account, change anyone's role, remove protection or let a leaver back in. So a CEO gives **their own current password and a current authenticator code** again to:

| Action | Needed when something would change and |
|---|---|
| Create a user (UC2-09) | the new role is `ceo` |
| Change a role (UC2-12) | **always**, whatever the old and new role. Without it, a demotion to worker plus the person's mailbox would open their account |
| Archive (UC2-13) | the target is a `ceo`, `invited` included, themselves included |
| Reactivate (UC2-26) | **always**, whatever the role: it ends the old two-factor set-up and lets the person back in |
| Reset a user's two-factor sign-in (UC2-34) | always: it weakens someone's protection |

The body fields are `currentPassword` and `code`. They are ignored, and not compared, where not needed. **A recovery code is not accepted here** (§4.13). The mechanism, three functions of Identity's own that other uses can share (`prepare`, `compare`, `confirm`; Phase 5 binds a port to them):

1. **`prepare(uow)`**, a short unit: confirm that the acting user is an active CEO and read the target, without locks, and the actor's hash, enrolment and `changes_held_until`. **What needs no password answers here or in step 5 first:** an unknown target (`404`), a change that changes nothing (no write), and a change the target's status refuses.
2. Needed for an action in the table above or through the port, and the actor is held (`changes_held_until` in the future, §4.13): `403 RECOVERY_WAIT`, whatever was sent. UC2-31 and UC2-32 use these steps and are **never** held. Needed and missing: `403 PASSWORD_REQUIRED`, or `403 CODE_REQUIRED` for the code.
3. **`compare`**, with no write unit open. Join the password queue (§5.3). At the turn, count the attempt on **the acting user's `reentry` count** (§4.5); a blocked user is `429 TOO_MANY_ATTEMPTS`. Compare the password. Wrong: `403 PASSWORD_INCORRECT`; the count stays. Right: the count is taken back in step 4's unit.
4. Only after a right password: check the code in **its own unit that commits whatever the result**, so a wrong code is counted and a right one is used up. The same unit takes back the password count, **whatever it answers** (§4.13: lock the `authenticators` row, refuse a held actor, as in step 2 and with the same exemption, before looking at the code, apply the limits, accept the step; then the credential row, §5.4). Wrong: `403 CODE_INCORRECT`. Over a limit: `429 TWO_FACTOR_LOCKED`. The result is a proof naming the user, the hash and the enrolment.
5. **`confirm(uow, proof)`**, in the use case's unit, under the locks of §5.4: if nothing would change now, or the target's status now refuses it, answer as in step 1. Otherwise, if the proof is needed **now** and there is none, `403 PASSWORD_REQUIRED`; if the actor's hash has changed since step 1, `403 PASSWORD_INCORRECT`; if the actor's enrolment has, `403 CODE_REQUIRED`, so the client asks for a code from the authenticator now in place.

A request that fails after step 4 has used up its code: the person waits for the next one. None of these answers is `401`, so a client does not treat it as the end of its session.

**What this does not stop**, with a stolen CEO session and no password, for up to 15 minutes with an access token alone, and with a stolen refresh cookie or an unlocked screen for as long as the session lives (up to 30 days, until it is signed out or revoked): creating a PM or worker account at the thief's own address, which lasts until someone notices it (it is in the user list and the audit log); archiving PMs and workers; ending sessions; reading the users. The thief can also guess the password here, which blocks these checks (not sign-in) for 15 minutes at a time. A thief with the session cannot set up or change the CEO's authenticator (§4.13). An e-mail notice of these changes waits for a provider.

### 4.13 Two-factor sign-in (D-20)

**Who.** A role **uses the app** if it is `ceo` or `pm`, and requires it. A site worker never does: their second step is the e-mailed code (§4.15; the owner, D-22). **The role decides, not what is stored.** A project manager made a worker keeps their authenticator and recovery codes, stored and unused, and both are refused on every route while they are a worker. Made a project manager again, they use the same app; with nothing stored, they set one up by a link. So a promotion back needs no new set-up, which would rest on the mailbox alone. A CEO's reset (UC2-34) still removes it.

**Method.** RFC 6238 time-based codes with `node:crypto`, no package: HMAC-SHA-1, 6 digits, a 30-second step. A code is accepted for the current step and one step either side (a clock up to 30 seconds wrong). The server's clock must be kept by NTP. **Secret:** 20 random bytes, shown once at set-up as 32 base32 characters (RFC 4648, no padding) and as `otpauth://totp/The%20Ledger:<account>?secret=…&issuer=The%20Ledger&algorithm=SHA1&digits=6&period=30`, where the account label is the person's e-mail address followed by the company's name in brackets, colons removed, URL-encoded. The secret is stored only as `seal(secret, aad)` (Phase 0 §4.11.8), where `aad` is the user id in lower-case canonical form as UTF-8, and `secret_box` is the ciphertext followed by the 16-byte tag.

**Signing in** is two steps. A correct password of an enrolled CEO or project manager creates a **challenge** (5 minutes, single use), never a session or a refresh token. The second step takes the challenge with a code or a recovery code. It creates the session only if, under the user's lock, the challenge is live, the user is `active`, the tenant is `active`, the challenge's method is `app`, the role is `ceo` or `pm`, and the hash's `password_set_at` and the authenticator's `confirmed_at` are those the challenge copied. A wrong password answers exactly as before (§4.5): nothing shows whether an account has two-factor sign-in.

**Set-up: a password alone never enrols a device.** One rule covers every case: *a user whose role requires two-factor sign-in and who has no confirmed authenticator gets no session; they are given a `two_factor` token that reaches their mailbox, and set up with that token and their password.* The token arrives one of two ways:

| Way | When |
|---|---|
| **In the answer to setting a password.** Setting a password through an invitation or reset link proves the mailbox. If the user then needs set-up, the answer carries a fresh `two_factor` token (1 hour), and nothing signs in yet | First invitation, first CEO from `provision`, recovery CEO, reactivation: **one link covers password and set-up** |
| **By e-mail, on a correct password at sign-in** (limited as §5.6 says) | A worker made a PM or CEO; after a CEO's or the operator's reset; a set-up that was interrupted or ran out of time |

Set-up is two calls (UC2-29, 30). The first shows a pending secret, replacing any earlier one, so an interrupted set-up starts again safely. The second, with a code from it, enrols the device and **signs the person in**: the code is spent, so another sign-in would make them wait. No user of an earlier build lacks two-factor sign-in, because no earlier build issued sessions.

**A password reset neither skips nor clears it.** It changes the password only. An enrolled user still needs a code.

**Accepted risk, stated.** For a user with **no** authenticator, the mailbox is the root of trust: whoever holds it can reset the password and then set up their own. This includes the time after a reset. So before resetting someone's two-factor sign-in, the CEO or operator confirms by another route (a phone call, in person) that the request is theirs.

**Recovery codes.** Ten, each 80 random bits written as 16 base32 characters in groups of four; compared without spaces, hyphens or case. Stored as SHA-256 of the 16 characters in upper case (the codes are too random to guess, so no bcrypt and no password queue). Shown once, when set up or regenerated. Each works once, at the second step of sign-in and to replace one's own authenticator, **not** for §4.12: a paper code must not authorise a CEO change. Regenerating needs the password and an authenticator code and revokes the old ones. `GET /me/two-factor` says how many are left. With none left nothing changes until the phone is lost; then a reset.

**A lost phone:** a recovery code, then replace the authenticator. Without a code: a CEO resets a project manager or worker; **the operator resets a CEO** (`identity reset-two-factor`, with the usual operator record). Nobody resets their own this way. A reset removes the secret and the pending secret, revokes the recovery codes, ends challenges and sessions, and clears the failure times.

**Replacing one's own authenticator** while signed in (UC2-31) always needs the password, and one of: a current code; a recovery code; or the right of a session that was made with a recovery code (`sessions.may_replace_authenticator`), for **15 minutes** from that sign-in, so one remaining code is enough. The 15 minutes apply to the start; the confirm has the pending secret's hour. The old authenticator works until the confirm.

**A replacement made with a recovery code, or by that right, holds the user's §4.12 actions for 24 hours** from the confirm (`changes_held_until`, the later of the two times if already held; `403 RECOVERY_WAIT`). Otherwise a password and one paper code would reach a CEO change in two steps (OQ2-47). Nothing shortens it, an operator's reset included. It covers reactivation, role changes, two-factor resets and, through the port, Phase 5's payroll export, on purpose. It does not trap a sole CEO: they sign in and work as usual, the hold lapses by itself and the operator's commands are unaffected. Replacing again (UC2-31) and regenerating recovery codes (UC2-32) are not held: they touch only the user's own protection and do not lift the hold.

**A code is accepted once per user.** Acceptance is one conditional update, `SET last_used_step = $step WHERE … AND (last_used_step IS NULL OR last_used_step < $step)`, shared by every check against the **confirmed** secret: sign-in, §4.12 and the start of a replacement. So a code seen over someone's shoulder, or sent twice, is refused. **A refused reuse is not counted as a wrong code.** A guesser gains nothing: the answer is the same `CODE_INCORRECT`, and the only codes it spares are ones already spent, which say nothing about later steps. **Confirming a new secret** (set-up or replacement) does not compare with the old `last_used_step`, which belongs to another secret; it sets it to the step it accepted. A person who just signed in waits up to 30 seconds before a §4.12 action.

**Guess limits.** A code is checked only after the password (or a session made with it) has been verified, so **someone who does not know the password cannot lock anyone out**. Under the `authenticators` row lock, a check is refused, without looking at the code, if there are **5 wrong codes in the last 15 minutes or 30 in the last 30 days**; a wrong code is added to the list; a right one removes nothing. So a sign-in or a password reset does not restart the count. A reset of two-factor sign-in does, and so does an archive, after which nothing works until a reactivation; a reactivation needs a CEO's password and code, and a reset needs them or the operator. **Over the limit** a recovery code still signs in, but §4.12 and confirming a new phone need an authenticator code, so a CEO in that state waits for the old failures to age out or asks the operator to reset. One guess succeeds with probability at most 3 in 1,000,000 (three accepted steps), so **30 guesses in 30 days give at most 1 in 11,000 a month** to someone holding the password. A person whose password is known to someone else should change it; that ends the guessing, not the count. Wrong recovery codes end a challenge at five and are not counted here. That five is per challenge, not per user, so several live challenges give more tries; at 80 bits a code this does not matter.

**Clock.** The module takes the time from `createIdentityModule({ clock })`, default the server's clock, so tests can fix the step.

### 4.14 Archived accounts: deactivate and reactivate (D-19)

People see **archived**; the stored names stay (`deactivated`, `UserDeactivated`, `user_deactivated`).

**Archiving** (UC2-13) stops the person signing in and does nothing else to their work (D-23). It ends, in one transaction, everything that lets them in. The address stays held, unless the account was never activated: cancelling an invitation that was never accepted frees it at once. Nothing is deleted, and nothing in another module is ended or moved. Jobs, assignments, rates and history stay connected, and other people can carry on and finish the jobs. **No module reacts to `UserDeactivated` by unassigning, closing, ending or hiding work**, and what counts as current work is read from the state of the job and the assignment, never only from whether the account is active. Phases 3, 4, 4a and 5 and Track F test their own part, that finished work does not come back as current included.

**Reactivating** (UC2-26) is a CEO's act. The account becomes `invited`, with its old id, name and history. Until the password is set, the person does not count as an active CEO and is not listed for new work. Nothing from before the archive works again (INV2-13). Modules that judge "not deactivated" treat the person as present again, so assignments resume.

**The CEO is shown what to check** (`GET /users/:userId/reactivation`, UC2-27): the role and address now, and, from the modules that hold them, current jobs, pay rate and equipment. The prompts inform and block nothing. Identity **defines** two ports and depends on no module for them:

| Port (`humanOnly`, roles `['ceo']`) | Provider | Method `describe(uow, userId)` answers |
|---|---|---|
| `identity.archivedWork` | Operational, Phase 3 | `profile` (`worker` or `pm`, classification, base rate) or `null`: a person with both profiles is answered as `worker`, and `null` does not mean they were never a PM; `assignments` on jobs not `closed` or `cancelled`, each `{ assignmentId, jobId, jobName, jobStatus, overrideRate }`; `managedJobs` (not `closed` or `cancelled`), each `{ jobId, name, status }`; the statuses are Operational's own words, so that a completed job does not look current; `managedSites` (not `archived`); `openShift` (id, start) or `null` |
| `identity.archivedEquipment` | Inventory, Phase 4a | `assetAssignments` open, each `{ assignmentId, assetId, name }`; `vans` held, each `{ locationId, name }`. **No money** |

Each list holds at most 200 entries and has its own `truncated` flag. **Rates are pay data:** this route is the CEO's only, and they are never logged, put in an event or written to an audit entry; reading them writes none. Both ports are in Identity's `optionalPorts` until their providers exist, and the answer then says `{ "available": false }`, never an empty list that looks like "nothing". Phases 3 and 4a set `createIdentityModule({ requireArchivedWork: true })` and `({ requireArchivedEquipment: true })` in the real registry, the pattern of `requireApprovalEffects`: a missing provider then stops start-up, and apps built for earlier phases' tests still start.

**Creating a user, or correcting an address, with an archived person's address** is refused `ADDRESS_ARCHIVED`, naming the account, when it is archived in the CEO's own company. In every other case the answer is `ADDRESS_IN_USE`.

**Until Phase 9 builds the timer, nothing ends an archive and nothing expires.** A returner after an archive has ended gets a **new** account. Phase 9, for the end by timer and for the erase command:

- **What it removes.** The display name becomes **"Former user"** and the address `former-<user id>@removed.invalid`; both addresses of every `address_history` row get the same label; `password_tokens.address_hash` is overwritten; the `sign_in_attempts` rows of the current and every earlier address are deleted; `released_at` is set where it is `NULL`.
- **Cancelled invitations too.** Their address is already released, but the name and address are still held. The timer removes them after the same period, counted from the cancellation (`deactivated_at`).
- **The erase command** covers archived accounts and cancelled invitations, and archives first a person who is `active` or `invited`. The last-CEO rule still applies: another CEO must be active.
- **What it must relax, and no other rules:** `users_deactivated_frozen` (the name), `sign_in_addresses_email_frozen`, `sign_in_addresses_release`, and `identity_column_frozen` for `password_tokens.address_hash` and the two addresses of `address_history`. Its role needs `UPDATE (display_name)` on `users`, `UPDATE (email, released_at)` on `sign_in_addresses`, `UPDATE (address_hash)` on `password_tokens`, `UPDATE (previous_email, new_email)` on `address_history` and `DELETE` on `sign_in_attempts` (which has no trigger).
- **The timer ends nothing while** the person has a submission in review, approved hours no payroll export contains, or an **open shift** (closed later, it would make a timesheet for a nameless person), learned through ports of the owning modules; equipment or vans still held do not delay it. It must take a lock that a PM's close of that person's shift also takes, and check again under it. The erase command for a legal request does not wait (D-19).
- Audit entries are left as they are (ids and roles only; OQ2-22).

**After a restore**, Track O applies again, before anyone can sign in, everything done since the backup that took access away, and every finished ending and erasure (BACKEND_MULTITENANCY_ARCHITECTURE.md). Phase 2 keeps those acts in the database only; Track O must keep its record of them outside it.

### 4.15 The site worker's e-mailed code (D-22)

**Who and when.** Every user whose role, read under the lock, is `worker`. It is asked at every sign-in, has no set-up and cannot be turned off. CEOs and project managers cannot use it: no route makes an `email` challenge for them, and one that existed would be refused.

**The code.** Six digits from `crypto.randomInt`, leading zeros kept. It lasts **10 minutes** and works once. It is stored only as `seal(code, aad)` (§4.13's box and key), where `aad` is `email-code:<challenge id>:<user id>`, both ids in lower-case canonical form, as UTF-8, so a box copied to another challenge does not open. Someone who reads the database without the key sees that a code is live, for whom and until when, and cannot test a guess. An unknown key id is `500`. It is compared in constant time. It is in no log, event, audit entry, outbox row or response.

**Sending.** The API commits the challenge, then calls `deps.email.send` **inside the sign-in request, with no transaction open** (Phase 0 §4.11.3). The worker process gets neither code nor key. Sends run side by side, hold no database connection and are not retried. A send gives up after 10 seconds. **The send and the unit after it run in `deps.auth.runForSend`** (Phase 0 §4.11.3), so a client that disconnects changes nothing: a refusal is refunded, and a sent resend ends the old code although nobody receives the new token. That person signs in again.

**The e-mail** says the code, that it lasts 10 minutes, and: "Type it only into the sign-in screen. Nobody will ever ask you to send it or read it to them." and "If you did not try to sign in, use Forgot password on the sign-in page." The subject does not contain the code, which would show on a locked phone. There is no link, no company name, no person's name and nothing else about the business.

**Asking again (UC2-37).** The holder of a challenge can ask for a new code until **30 minutes** after the password was compared, an expired code included. It makes a new challenge with a new token and code. **The one it replaces ends only when the new code has been sent**; the person's other live challenges are untouched, so someone else signing in cannot end them.

**When nothing is sent.** Each answers only after a right password (or to the holder of a challenge), so none says anything to someone guessing addresses. No session is made and the sign-in count is taken back.

| Case | Answer | Written |
|---|---|---|
| No e-mail service (`isConfigured()` is false) | `503 EMAIL_NOT_SET_UP` | Nothing |
| The code guess limit is reached | `429 TOO_MANY_ATTEMPTS`, `Retry-After` until the oldest counted failure ages out | Nothing |
| A send limit is reached | `429 EMAIL_CODE_WAIT`, `Retry-After` computed | Nothing |
| The service **definitely refused** the message | `503 EMAIL_UNAVAILABLE`, `Retry-After: 60` | The new challenge is ended. **The hourly and daily count is given back; the one-a-minute spacing stays.** At most 10 are given back in 24 hours; after that the send stays counted |
| It timed out, or failed in any way that may have delivered it | The same | The new challenge is ended. The send **stays counted** |

A code from a failed attempt therefore never works. When asking again fails, the code already held still works.

**Limits, per user**, across all their challenges, on the `credentials` row under its lock:

| Limit | Value |
|---|---|
| Sends, sign-ins and resends together | 1 a minute, 5 in any hour, 10 in any 24 hours |
| Wrong codes | 5 in 15 minutes, 30 in 30 days. Over it, no code is looked at or sent |

A send is recorded in the unit that makes the challenge, as that transaction's `now()`, which is the challenge's `created_at`; a refund removes it in SQL from that column, so no timestamp passes through JavaScript, and adds `now()` to `email_code_refunds`; with 10 there from the past 24 hours, nothing is removed. A wrong code is added to the list and commits; a right one removes nothing. The first time a guess limit is reached: audit `two_factor_locked`, event `TwoFactorChanged` (`locked`) and the `two_factor_limit_reached` line, as for the app.

**The way out** is to wait, or to complete a password reset, which clears all four records. A CEO's two-factor reset (UC2-34), an archive, a reactivation and `clear-block` clear them too. **Someone who knows only the address can neither guess, lock nor cause a code to be sent.**

**What ends a live code:** an archive; a password set by link (the challenge's `password_set_at` no longer matches); a role change; a reactivation, the address change with it; revoke-all, by the user or a CEO; a two-factor reset; its own replacement; its use. A suspended or terminated tenant refuses the code step. (An address is otherwise corrected only for an `invited` user, who has no challenge.)

**The code step** is `login/code` (UC2-28). The app's codes and recovery codes are refused for a worker, and e-mailed codes for a CEO or project manager.

**Accepted risk: keeping a worker out.** Someone who has a worker's password can use up their sends and wrong guesses, and anyone who knows the address can use up the signed-out reset requests (5 a day; each link still goes to the worker's mailbox, and the newest works while it lasts). The worker can then be kept out for hours, and again the next day. **A CEO ends it without the operator: archive the worker, then reactivate them.** Archiving removes the password and the records; reactivation sends an invitation, counted apart from reset requests (§5.6); the link sets a new password, which clears the sign-in block and the records; the other person's password no longer works. Jobs and history stay connected (D-23). It needs the CEO's password and code, so not within a 24-hour hold, and an invitation or resend for that address within the last 5 minutes must have aged.

**The odds.** A guess at a code succeeds 1 time in 1,000,000. At most 30 guesses in 30 days is at most about 1 in 33,000 a month, and about 1 in 2,600 a year (390 guesses) for someone who holds the password all year unnoticed.

**Accepted risk, stated.** A worker's password reset and code go to the same mailbox, so whoever controls it can get in. What the code stops is a password that was guessed, reused or overheard.

## 5. USE CASES

### 5.1 Summary

| ID | Use case | Who | Route or command |
|---|---|---|---|
| UC2-01 | SignIn (password step) | Signed out | `POST /api/v1/auth/login` |
| UC2-02 | RefreshSession | Holder of the cookie | `POST /api/v1/auth/refresh` |
| UC2-03 | SignOut | Holder of the cookie | `POST /api/v1/auth/refresh/logout` |
| UC2-04 | RevokeOwnSessions | Any signed-in user | `POST /api/v1/auth/sessions/revoke-all` |
| UC2-05 | RevokeUserSessions | CEO | `POST /api/v1/auth/users/:userId/sessions/revoke` |
| UC2-06 | RequestPasswordReset | Signed out | `POST /api/v1/auth/password-reset` |
| UC2-07 | SetPasswordByLink | Holder of a link | `POST /api/v1/auth/password-reset/confirm` |
| UC2-08 | GetOwnContext | Any signed-in user | `GET /api/v1/auth/me` |
| UC2-09 | CreateUser | CEO | `POST /api/v1/auth/users` |
| UC2-10, 11 | GetUser, ListUsers | CEO | `GET /api/v1/auth/users/:userId`, `GET /api/v1/auth/users` |
| UC2-12 | ChangeRole | CEO | `POST /api/v1/auth/users/:userId/role` |
| UC2-13 | DeactivateUser (archive) | CEO | `POST /api/v1/auth/users/:userId/deactivate` |
| UC2-14 | ResendInvitation | CEO; script | `POST /api/v1/auth/users/:userId/invitation`; `resend-invitation` |
| UC2-15 | CreateInitialCeo | Script | inside `tenant provision`; `identity create-first-ceo` |
| UC2-16 | CorrectInvitedAddress | Script | `identity correct-address` |
| UC2-17 | ListCeos | Script | `identity list-ceos` |
| UC2-18 | ClearSignInBlock | Script | `identity clear-block` |
| UC2-19 | SendPasswordLink | Subscriber | `PasswordLinkRequested` |
| UC2-20 | RevokeTenantSessions | Subscriber | `TenantSuspended`, `TenantTerminated` |
| UC2-21 | UserAuthority (port) | Platform, modules | `platform.userAuthority` |
| UC2-22 | CreateRecoveryCeo | Script | `identity create-recovery-ceo` (`--replace`) |
| UC2-23 | DeactivateUserByOperator | Script | `identity deactivate-user` |
| UC2-26 | ReactivateUser | CEO | `POST /api/v1/auth/users/:userId/reactivate` |
| UC2-27 | GetReactivationCheck | CEO | `GET /api/v1/auth/users/:userId/reactivation` |
| UC2-28 | SubmitSecondFactor (sign-in step 2) | Holder of a challenge | `POST /api/v1/auth/login/code` |
| UC2-29 | StartTwoFactorSetup | Holder of a set-up token, with the password | `POST /api/v1/auth/two-factor/setup` |
| UC2-30 | ConfirmTwoFactorSetup | The same | `POST /api/v1/auth/two-factor/setup/confirm` |
| UC2-31 | ReplaceAuthenticator (start, confirm) | Signed in | `POST /api/v1/auth/me/two-factor/replace`, `…/replace/confirm` |
| UC2-32 | RegenerateRecoveryCodes | Signed in, enrolled | `POST /api/v1/auth/me/two-factor/recovery-codes` |
| UC2-33 | GetOwnTwoFactor | Signed in | `GET /api/v1/auth/me/two-factor` |
| UC2-34 | ResetUserTwoFactor | CEO | `POST /api/v1/auth/users/:userId/two-factor/reset` |
| UC2-35 | ResetTwoFactorByOperator | Script | `identity reset-two-factor` |
| UC2-36 | CountTwoFactorKeys | Script | `identity two-factor-keys` |
| UC2-37 | ResendSignInCode | Holder of an `email` challenge | `POST /api/v1/auth/login/code/resend` |

### 5.2 Rules shared by the use cases

- **Authority first.** CEO use cases check the context (a `user` actor, role `ceo`, no causation). Then, in their own unit, they take the locks of §5.4 and, before deciding anything about the target, confirm that the acting user is still an active CEO (§4.9). A refusal writes nothing and raises the platform's `ForbiddenError`.
- **Refusals that must keep a write** (token reuse, the attempt count) return a result and commit. The route turns the result into the error afterwards. Throwing inside the unit would roll the write back.
- **Unique address.** A new address is inserted with `ON CONFLICT (email) WHERE released_at IS NULL DO NOTHING`. No row returned means the address is held: the same unit looks, with `tenantWhere`, for an **archived** account of this company that holds it, and raises `ADDRESS_ARCHIVED` naming it, else `ADDRESS_IN_USE`; either rolls the user and role rows back. No unique violation is raised, because PostgreSQL's log prints the offending value in its `DETAIL` by default. UC2-16 is an `UPDATE`, where that clause does not exist: it checks first, so only a race with another writer of the same address can still reach the server log. A broken `CHECK` also prints the row there; input is validated first, so only a defect can. Phase 9 sets `log_error_verbosity = terse`, if the host allows it.
- **Locks** are taken as §5.4 says.
- **Time** is the database's `clock_timestamp()`, read after the lock: every expiry and every failure time. A link's `expires_at` is the exception (§3.7). The injected `clock` decides only a code's time step (§4.13) and the process limit of UC2-06.

### 5.3 Password work

**Hashing and comparing run in the platform's password threads**, `deps.auth.passwords` (Phase 0 §4.11.3, which holds the thread rules). Identity has no thread, queue or `bcryptjs` import of its own.

**Measured** on the development laptop (Node 24.16.0, `bcryptjs` 3.0.3, cost 12): one comparison about 430 ms in a thread. Twenty at once took 8.3 to 8.7 s on one thread, 4.4 to 4.5 s on two, 3.2 to 3.6 s on three; the main thread's longest gap was 6 to 9 ms. On the main thread it had been about 102 ms, so every request of the API waited its turn, and anyone signed out could keep that going. Memory: 46 MiB with no thread, 64, 78 and 92 with one to three. **Replit and Node 22 are not measured**, which is why the queue is sized from a timing at start-up and `PASSWORD_THREADS` can override the count.

| Limit | Value |
|---|---|
| Threads, per API process | 2 (1 on a one-processor host; `PASSWORD_THREADS` 1 to 4) |
| Waiting | At least 20; more where the start-up timing allows 8 of the 10 s (37 on the laptop's figures) |
| Longest wait | 10 seconds, longer only where 20 places need it, with a start-up warning |
| Queue full, the wait too long, or a thread that fails | `503 SERVICE_BUSY`, the platform's fixed message, `Retry-After: 5` |

- A sign-in request takes its turn first (`withTurn`). Its attempt is counted **when the turn comes**, not when it joins, and before any password work. A `503` for a full queue or a wait too long therefore uses up none of a user's attempts; one from a failed thread comes after the count, which stays. **A request whose client has gone while it waited counts nothing.**
- **Inside the turn:** the count, the read and the comparison, or the hash. The count must follow the turn, and the comparison needs what was read, so the two short units are inside; nothing else is. The second unit of sign-in and UC2-07 is outside. The platform releases the turn whatever happens, a lock timeout, a database fault or `ContextExpiredError` included.
- Sign-in, its decoy comparison and the hashing in UC2-07 use the same queue.
- The re-entry of §4.12, the two set-up calls (UC2-29, 30) and the replacement and regeneration calls (UC2-31, 32) use the same queue and count on the user's `reentry` count (§4.5), so none is an unthrottled way to test a password. **Checking a code or a recovery code uses no queue** (HMAC and SHA-256). Asking for a code again does no password work.
- Raw input is capped, and the 72-byte rule applied, in the module before any work (§6.2, §4.4).
- **A stated limit:** without client addresses, one sender can fill the queue and others get `503` until it drains. Phase 9 adds limits by address.

### 5.4 Lock order

**One rule for every path.** A transaction takes its row locks in this order and never goes back to an earlier step:

1. Tenant rows (tenant module only), in that module's order: the configuration row, then the company row (Phase 1 §4.2).
2. The company guard.
3. **Every user row the use case needs, the acting user and the target alike, in one statement, in ascending `user_id` order, `FOR NO KEY UPDATE`.** Nothing is decided from a user row until all of them are held.
4. The `authenticators` row of one user (never two users' in one transaction).
5. Session rows, in ascending `session_id` order.
6. Password token rows, challenge and recovery code rows (several of one table in id order), the address row, attempt counters (`sign_in`, then `reset`, then `invitation`, then `two_factor`) and the credential row. A unit that only counts a `reentry` attempt locks the credential row and nothing else.

**Every user row lock has one strength, `FOR NO KEY UPDATE`.** With share locks, a stream of one user's own requests (refreshes, say) could be granted the row one after another while a deactivation waited, and hold it off past its 5-second limit. Now they queue behind it. The cost is that one user's own locking requests run one at a time; the API's pool bounds the queue. It does not conflict with the `KEY SHARE` that foreign keys take.

The acting user and the target are locked **in one statement**, `SELECT … FROM identity.users WHERE company_id = $1 AND user_id IN (…) ORDER BY user_id FOR NO KEY UPDATE`; one row when they are the same. PostgreSQL applies the locking step above the ordering step (a sort, or an index scan in `user_id` order), so rows are locked in that order, and `user_id` never changes, so the order cannot go stale. A repository test checks the plan with `EXPLAIN`. Roles are read after it, in a new statement. Paths that only read (UC2-08, 10, 11, 17) take no row lock.

| Path | Guard | User rows | Then |
|---|---|---|---|
| UC2-01 SignIn (second unit) | — | the user signing in | a challenge; the `sign_in` row, then the `two_factor` counter; the credential (a worker's sends) |
| UC2-28 SubmitSecondFactor | — | the challenge's user | authenticator (`app`); the session the cap ends; challenge; recovery code; credential (`email`) |
| UC2-37 ResendSignInCode (each of its units) | — | the challenge's user | challenges, in id order; credential |
| UC2-01, UC2-37: the unit after a send | — | the challenge's user | challenges, in id order; credential (the refund) |
| UC2-29 to 32 Set-up, replacement, regeneration (writing unit) | — | the user | authenticator; sessions; token; challenges; recovery codes |
| §4.12 code check (its own unit) | — | — | the actor's authenticator; the recovery code (UC2-31's start); the actor's credential (the count taken back) |
| UC2-34, UC2-35 Reset two-factor | — | actor and target (the script: target) | authenticator; sessions; set-up tokens; challenges; recovery codes; `two_factor` counter; credential |
| UC2-26 Reactivate | yes | actor and target | authenticator; sessions; tokens; challenges; recovery codes; address; history (insert); `invitation` counter; credential |
| UC2-02 Refresh | — | the session's user | session |
| UC2-03 SignOut | — | — | session |
| UC2-04 RevokeOwnSessions | — | self | sessions; challenges |
| UC2-05 RevokeUserSessions | — | actor and target | sessions; challenges |
| UC2-07 SetPasswordByLink | — | the token's user | authenticator (read); sessions; tokens; challenges; attempt row; credential |
| UC2-09 CreateUser | — | actor | inserts; then the `invitation` counter |
| UC2-12 ChangeRole | yes | actor and target | sessions; challenges |
| UC2-13 DeactivateUser | yes | actor and target | authenticator; sessions; tokens; challenges; recovery codes; address; credential |
| UC2-14 ResendInvitation (CEO; the script has no actor) | — | actor and target | `invitation` counter |
| UC2-15 CreateInitialCeo | yes (creating the row) | — (new row) | inserts |
| UC2-16 CorrectInvitedAddress | — | target | tokens; address; history (insert) |
| Sign-in counting unit; UC2-06 RequestPasswordReset | — | — | one attempt row; nothing else |
| UC2-18 ClearSignInBlock | — | target | attempt rows: `sign_in`, `reset`, `invitation`, `two_factor`; credential |
| UC2-22 CreateRecoveryCeo | yes (creating the row) | with `--replace`, the named CEO | with `--replace`, as UC2-13; then inserts |
| UC2-23 DeactivateUserByOperator | yes | target | as UC2-13 |
| UC2-19 SendPasswordLink (worker) | — | — (it cannot lock users) | token rows, after the send |
| Tenant UC-06 (after its configuration row, then its company row `FOR SHARE`, Phase 1) | — | actor | — |
| Tenant subscriber (worker) | — | — | sessions |

- **A worker's new challenge is inserted after the credential row is locked** (the limits are read first), against step 6's order. It is safe: no other transaction can see or wait for the new row before the commit, and every unit that locks this user's challenges holds the user row first.
- **No deadlock.** All paths follow one order. UC-06 locks the configuration row, then the company row, then one user row. No path takes them the other way round: Identity takes no lock of its own on a tenant row, a lifecycle command locks the company row and no other, and nothing that holds a user row waits for a configuration row or for a lock on the company that UC-06's `FOR SHARE` blocks. Foreign keys do take `FOR KEY SHARE` on the row they reference: Identity's keys to `tenant.companies`, and its keys and `updated_by`'s to `identity.users`. That conflicts only with `FOR UPDATE` (and so with a delete or a key change), and no path takes a plain `FOR UPDATE` on either table, deletes from it or changes its key: every lock there is `FOR NO KEY UPDATE` or `FOR SHARE` (a rule for later phases, Phase 0 §4.10). And `getTenantContext` takes no row lock. The subscriber holds no `UPDATE` on `users` and waits for no user lock. UC2-19 takes no user lock either (§5.6). Sign-out locks one session and nothing after it.
- **UC2-15 and UC2-22 create the guard row** if it is missing. A company with a signed-in CEO already has one.
- **Refresh** first finds its token without a lock, to learn the session and user. It then locks the user, locks the session, and **reads the token and session again in new statements**.
- **No late token.** If refresh gets the lock first, its new token is committed and then dies with the session, which the revoker marks next. If the revoker is first, refresh waits, reads the session again and finds it revoked. An access token signed just after a revocation is refused at its first use (§4.9).
- **Two CEOs who revoke each other at the same moment** (UC2-05) both lock the lower `user_id` first, so one waits for the other. Both requests succeed and both users' sessions end: the second request had passed authentication before its session was revoked, and UC2-05 confirms status and role, not the session. With deactivation or a role change the guard serialises them, and the second is refused, because its sender is no longer an active CEO.

### 5.5 Sessions and sign-in

**UC2-01 — SignIn.** *Input:* address, password.
1. Take a turn in the password queue (`withTurn`, §5.3); steps 2 to 4 are its `work`.
2. In one committed unit: count the attempt and, unless blocked, look up the address (§4.5).
3. Read status, hash and role in a short unit (or the same read for a company that does not exist).
4. Compare, with no unit open.
5. On a match, the second unit: lock the user `FOR NO KEY UPDATE`; re-read user, hash, role and enrolment; read `getTenantContext`; refuse an inactive tenant. Then by role:
   - **`worker`** (§4.15): refuse with nothing written but the count taken back if there is no e-mail service, or a guess or send limit is reached. Else insert an `email` challenge, record the send and take back this attempt's count. After commit, send the code; if that fails, end the challenge in a short unit, give back the hourly and daily count for a definite refusal, and answer `503`. Else answer `{ next: "email_code", challenge }`.
   - **`ceo` or `pm`, enrolled:** insert an `app` challenge, take back this attempt's count and answer `{ next: "code", challenge }`.
   - **`ceo` or `pm`, not enrolled:** **take back this attempt's count first** (the `sign_in` row comes before the `two_factor` row, §5.4), then count the `two_factor` link limit (§5.6) and, within it, record `PasswordLinkRequested` (purpose `two_factor`); answer `{ next: "set_up_by_email" }` either way.

   None makes a session, sets a cookie or writes an audit entry.

**Making a session** (UC2-28 and UC2-30). Under the user's lock, so two sign-ins cannot both pass the count: if the user already has **20 live sessions**, revoke the one least recently refreshed: the live session whose unrotated token was issued longest ago (`session_limit`, OQ2-29), with the event `SessionRevoked` (reason `session_limit`, count 1). Insert the session with the company's `lifecycleVersion`, and its token. Audit `session_started`; event `SessionStarted`. After commit, sign the access token and set the cookie.

Actor for the writes: the verified user (PA2-01(c)).

**UC2-28 — SubmitSecondFactor.** *Input:* the challenge, and exactly one of `code` and `recoveryCode`. Find the challenge by its hash in its company; none unended: `INVALID_CHALLENGE`. In one unit, with the context of the user the challenge proves (PA2-01(c)): lock the user (and, for `app`, the authenticator); read the challenge again and, in this order, confirm: it is unended, its method fits the role now (`email` for `worker`, `app` for `ceo` or `pm`), `password_set_at` (and for `app` `confirmed_at`) still match and the user is `active` (else `INVALID_CHALLENGE`); the tenant is `active` (else `403 TENANT_SUSPENDED` or `TENANT_TERMINATED`, as at sign-in: the password was proven); it has not expired (an `email` challenge within its 30 minutes: `403 CODE_EXPIRED`; any other: `INVALID_CHALLENGE`). Then, for `app`, check the code (§4.13: limits, then the conditional step update) or use the recovery code (`UPDATE … SET used_at … WHERE used_at IS NULL AND revoked_at IS NULL`). For `email` (§4.15): over the guess limit, `429 TOO_MANY_ATTEMPTS`; a `recoveryCode` is `CODE_INCORRECT`, not looked at and not counted; else open the sealed code and compare, a wrong one added to `email_code_failures`. **A wrong answer commits** what it counted and ends the request with `CODE_INCORRECT`; the fifth wrong recovery code ends the challenge. A right one ends the challenge and makes the session as above (`may_replace_authenticator` set for a recovery code); a re-encryption under the current key, if the secret used an older one, is written here. Audit `session_started` with `metadata.method` (`code`, `recovery_code` or `email_code`), and `recovery_code_used` for a recovery code; events `SessionStarted` and, for a recovery code, `TwoFactorChanged`.

**UC2-37 — ResendSignInCode.** *Input:* the challenge. Find it by its hash. In one unit with the user's context: lock the user; confirm it is an unended `email` challenge (expired is allowed), `password_checked_at` is under 30 minutes old, `password_set_at` still matches, the user is an `active` `worker` (else `INVALID_CHALLENGE`) and the tenant `active`. Then the refusals of §4.15. Else insert the new challenge, copying `password_checked_at`, and record the send; commit and send. **Sent:** in a second unit end the old challenge; if it has already been ended (used or revoked while the send was out), end the new one and answer `INVALID_CHALLENGE`. Answer `{ next: "email_code", challenge }`. **Failed:** as §4.15; the old one stays.

**UC2-02 — RefreshSession.** *Input:* the cookie. Find the token; lock as §5.4; then, in order:

| Check | If it fails |
|---|---|
| Token exists for that company | Ended |
| Session not revoked | Ended |
| Token not rotated | Within 10 seconds of rotation: **superseded**, nothing written. Later: revoke the session (`token_reuse`), audit `session_token_reused` with a **system** actor (the caller may be a thief), event `SessionRevoked`, commit, then answer ended |
| Token and session not expired | Ended |
| User `active` | Ended |
| Tenant `active` | `TENANT_SUSPENDED` or `TENANT_TERMINATED` |
| Session's `tenant_lifecycle_version` equals the company's | Ended |

On success: mark the token rotated, insert the next, commit, sign. No audit entry and no event: a refresh is not a new session.

**UC2-03 — SignOut.** Find the cookie's token by its hash, **rotated and expired tokens included**. If its session is not revoked and not past `absolute_expires_at`, lock it, read it again, and revoke it (`logout`); audit `session_revoked`; event `SessionRevoked`. The actor is the user when the token is current; a rotated or expired token proves less, so the actor is `system`, with `metadata.userId`. A missing or unknown cookie, or a session already ended, writes nothing. The answer is the same in every case. **Two `ledger_refresh` cookies count as none** (PA2-04), so such a request is answered `204` and revokes nothing.

**UC2-04, UC2-05 — Revoke sessions.** Lock the user; revoke every live session (`revoke_all`) and **end their live challenges**, so a sign-in half done cannot finish. One audit entry `session_revoked` with the count, one event, however many sessions. With no session and no live challenge, nothing is written. A CEO's revoke (UC2-05) that ends only challenges writes `session_revoked` with count 0, and no event. A user's own revoke always has a session. UC2-05 on the CEO's own id is allowed and ends the current session.

### 5.6 Passwords

**UC2-06 — RequestPasswordReset.** *Input:* address. First, **a limit for the whole process**: a token bucket in memory, holding 30 and refilled by one every 2 seconds, so 30 a minute in the long run. Empty: `503 SERVICE_BUSY`, `Retry-After: 5`, before any database work, whatever the address. It comes after the `Origin` and shape checks. The numbers are far above honest use (a company of 100 users all resetting within ten minutes needs 10 a minute) and cap a flood at about 43,000 counter rows a day. One sender can empty it and others wait; each API process has its own. Then count the request against the per-address limit: **one request per address per 5 minutes and five per day** (OQ2-30), in its own row, separate from sign-in attempts (`purpose = 'reset'`: `failure_count` counts the day's requests from `window_started_at`, and `blocked_until` holds the 5 minutes). **Invitations made by a signed-in CEO or by the script have the same limits in a row of their own** (`purpose = 'invitation'`; UC2-09, UC2-14, UC2-26), so a stranger's requests cannot use up a CEO's allowance. An address can therefore be sent up to five links a day by signed-out requests and five more by invitations. Over the limit, do nothing. If the address belongs to a user who is not archived and the tenant is `active`, record `PasswordLinkRequested` (purpose `reset`). Set-up links asked for at sign-in have the same limits in a row of their own (`purpose = 'two_factor'`). No audit entry. The answer is always the same. A small timing difference remains between the two paths.

**UC2-07 — SetPasswordByLink.** *Input:* token, new password.
1. Check shapes and lengths, then the password rules (§4.4).
2. Find the token by its hash. Unknown, used, superseded or expired, or of purpose `two_factor`: `INVALID_LINK`, with no password work. **An `invitation` link whose user is no longer `invited` is refused the same way**, in step 4 under the lock: a resend being delivered while the first link is used would otherwise leave a 72-hour link to an active account.
3. Take a queue place and hash the password, with no unit open.
4. In one unit: lock the user `FOR NO KEY UPDATE`; re-read the token; refuse if it is no longer live, the user is archived, or `address_hash` differs from the current address; refuse an inactive tenant. The token is marked used, at its place in the lock order (after sessions), `WHERE used_at IS NULL AND superseded_at IS NULL`: no row means a newer link superseded it since the read, so the use case **throws** `INVALID_LINK` and the whole unit rolls back, nothing written (INV2-8). The writes: Set an `invited` user `active`, and `activated_at` **only if it is `NULL`** (a reactivated person has one); write the credential as an insert or update (a reactivated person's row exists with a `NULL` hash); revoke all live sessions (`password_reset`); supersede live set-up tokens; clear the sign-in count and block for the address, the user's `reentry` count and e-mail code records (§4.5, §4.15). Audit `password_set` when the status goes from `invited` to `active`, else `password_reset_completed`; if sessions were revoked, the event `SessionRevoked`.

It does not sign the user in, and it changes nothing about an authenticator. A site worker's answer is `204`: their first sign-in then sends a code. **If the user's role requires it and they are not enrolled**, the same unit also makes a `two_factor` token (1 hour, `address_hash` of the current address) and the answer is `200 { next: "two_factor_setup", setupToken }`; otherwise `204`. The token is shown only here and never logged.

**UC2-19 — SendPasswordLink** (`identity.sendPasswordLink`, `active_only`). With no provider configured: one `INFO` line with user id and purpose, and no write. Otherwise, in the subscriber's unit (OQ2-37):

1. Read the user and address. **The kind of link comes from the user's status:** `invited` gives `invitation`, whatever purpose the event carries. `active` gives `two_factor` if the event asked for it and the role still requires it, else `reset`. Stop if the user is archived, if the event asked for an `invitation` and the user is no longer `invited`, or if it asked for `two_factor` and none is needed. The token's `purpose`, its expiry and the message's `kind` all follow the status.
2. Make the token, in memory.
3. Call `deps.email.send`. **Nothing has been written, so no row lock is held.**
4. In new statements, read the user and address again. If the user no longer qualifies, the status has changed or the address differs, write nothing: the link just sent is dead.
5. For a password link, supersede every password link not yet used or superseded, **expired ones included** (the unique index counts them, §3.7); for a set-up link, nothing (§3.7). Insert the new token with its hashes and expiry, and commit.

**The worker cannot read enrolment** (no privilege on the two-factor tables), so it sends a set-up link whenever the event asks for one and the user is `active` with a role that requires it. The event is recorded only when the user was not enrolled, and UC2-29 refuses a user who has enrolled since.

**Why the writes come after the send.** A send may take 30 seconds. Superseding first would hold row locks on the user's tokens for that long, and deactivation or a reset would wait behind them and time out at 5 seconds (`API_LOCK_TIMEOUT_MS`).

**The open unit.** No row lock is held during the send, so no user request waits behind it. A slow send delays later events, tenant revocation included, which the version checks cover (§4.6). `OUTBOX_STALE_LOCK_MS` (default 5 minutes) must stay well above 30 seconds. **The idle-in-transaction timeout is not checked:** the repository sets none, so before first use the PM runs `SHOW idle_in_transaction_session_timeout` as `ledger_worker` on the local mirror and on Replit. It must be `0` or above 60 seconds, as must the one Phase 9 adds (Phase 0 §4.10, PS-18).

**`deps.email`** (Phase 0 §4.11.3) sends over an injectable transport, builds the link itself, gives up after 30 seconds, and reports every failure as one fixed `EmailDeliveryError` that carries nothing from the transport. A failed or timed-out send writes nothing, so an earlier link stays good. **If the commit fails after the send, the link sent is dead**; the retry sends a working one. A link opened before the commit gets `INVALID_LINK`. An archive that lands between steps 4 and 5 leaves a live token for an archived user, which UC2-07 and UC2-29 refuse.

**The link** is `<APP_ORIGIN>/set-password#token=<token>`, or `<APP_ORIGIN>/two-factor#token=<token>` for set-up. The token is in the **fragment**, so it reaches no server log and no referrer. The page reads it, removes it from the address bar and history, and sends it in a `POST` body. The platform builds it, with the origin from configuration, **never** from a request header. The `Origin` check is the platform's too (PA2-04). The page does not exist yet: the frontend stays on mock data (D-13), so it is a Track F obligation.

### 5.7 Users

**UC2-09 — CreateUser.** *Input:* `displayName`, `email`, `role`. With role `ceo`, §4.12 applies. Insert the user (`invited`, `created_by` the CEO), role and address. Audit `user_created`; events `UserCreated`, `PasswordLinkRequested`. An address in use: `ADDRESS_IN_USE`, or `ADDRESS_ARCHIVED` (§5.2), nothing written. **It counts against the address's `invitation` limit** (§5.6), after the address is inserted: over it, `INVITATION_LIMIT` and nothing written, so create, cancel, create cannot flood an inbox. The cost: the same address cannot be used again, nor its link resent, for 5 minutes, and at most five times a day. Reset requests do not touch it. Script creations and `correct-address` are not counted.

**A company may create at most 200 accounts through the API in any 24 hours** (OQ2-53): over it, `429 ACCOUNT_LIMIT` and nothing written. Without it, a stolen CEO session could invite endless addresses, each with an e-mail and rows that are never deleted. Counted from `identity.users` (`created_at` within 24 hours, `created_by` not `NULL`) in the creating unit, before the insert; the index of §3.2 serves it. Two CEOs at the same moment may pass it by one or two.

**UC2-10, UC2-11 — GetUser, ListUsers.** `tenantWhere` on every table. A user of another company is `404`, exactly as an unknown id. The list is ordered by `(created_at, user_id)` with the shared pagination helper (Phase 1 §5.5), archived users and cancelled invitations included. GetUser adds `addressHistory` (§3.3), newest first, at most 50.

**UC2-12 — ChangeRole.** *Input:* user id, role, `currentPassword` and `code`. §4.12 applies to every change of role; a change to the role already held needs neither. Locks as §4.3. The same role: `changed: false`, no write. An archived user: `USER_DEACTIVATED` (the role is stated when they are reactivated). The last active CEO: `LAST_ACTIVE_CEO`. Update the role; revoke all sessions (`role_changed`) and end live challenges. Enrolment is kept whatever the new role (§4.13). Audit `user_role_changed`; events `UserRoleChanged` and, if any were revoked, `SessionRevoked`.

**UC2-13 — DeactivateUser (archive).** With a `ceo` target, §4.12 applies. Locks as §4.3. Already archived: no write. The last active CEO: refused. Then §4.14, in this one transaction: set `deactivated` and `deactivated_at`; revoke all sessions (`deactivated`); set the password hash and `password_set_at` `NULL`; clear the authenticator (secret, pending secret, `confirmed_at`, `last_used_step`, failures); revoke recovery codes; end challenges; supersede live tokens; clear the `reentry` count and the e-mail code records (`changes_held_until` stays); **release the address only if `activated_at` is `NULL`**. Audit `user_deactivated` (`metadata.addressHeld`); events `UserDeactivated` and, if any, `SessionRevoked`.

**UC2-27 — GetReactivationCheck.** CEO only. The target must be archived, activated and with its address held, else `404` for unknown or `409 NOT_ARCHIVED`. In one unit: the role and address, then each optional port if there is one (§4.14). Answers `{ role, email, work, equipment }`. No write, no audit entry.

**UC2-26 — ReactivateUser.** *Input:* `role`, optional `email`, `currentPassword`, `code`. §4.12 applies to every reactivation; an unknown or not reactivatable target answers first, with no password work. Locks as §4.3. An unknown target: `404`. Not archived, or never activated, or the address released: `409 NOT_ARCHIVED`. Then, in one transaction: status `invited`, `deactivated_at` `NULL`; the role (changed or confirmed); if a different address is given, change it (§5.2's check for an address held elsewhere) and add the `address_history` row; **again** clear the hash, authenticator, `reentry` count and e-mail code records, revoke codes, end challenges, supersede tokens and revoke sessions, so reactivation does not depend on what archiving did; count the `invitation` limit for the address (over it: `429`, nothing written). Audit `user_reactivated` (`{ role, status }` before and after, `metadata.addressChanged`); events `UserReactivated` and `PasswordLinkRequested` (`invitation`). Running it on a user who is already `invited` is `409 NOT_ARCHIVED`. The last-CEO guard is taken because a role row changes, though reactivation never removes a CEO.

**UC2-14 — ResendInvitation.** In this order: an unknown user (`NOT_FOUND`); one who is not `invited` (`NOT_INVITED`); then the `invitation` limit for that address (§5.6). Over the limit: `INVITATION_LIMIT`, `429`, with `Retry-After` set to the seconds until the limit allows another (up to 5 minutes, or to the end of the day's window), and nothing is written: no count, event or audit entry. The caller is signed in and already knows the user exists, so there is nothing to hide. Creating the user through the API counted once, so a resend within 5 minutes of it is refused. Otherwise count it, record `PasswordLinkRequested` and audit `user_invitation_requested`. Reset requests are counted apart and do not affect it. A `resend-invitation` by the script counts in the same row.

**UC2-08 — GetOwnContext:** `userId`, `companyId`, `role`, `displayName` of the caller, and `twoFactorEnabled`; `UNAUTHENTICATED` if the caller was archived since the platform's check. **UC2-21** is the port of §4.9: `check(uow, userId, sessionId)` returns status, role, whether the session is live, and the session's `tenant_lifecycle_version`; `lockAndConfirm(uow, roles)` locks the acting user `FOR NO KEY UPDATE` and throws `ForbiddenError` unless `active`, with one of the roles **and with the role the unit's context carries**, poisoning the unit (§4.9). The last part (Phase 3 review, December 27, 2026) refuses a CEO made a PM mid-request on a command that both may use: the caller's rules were built from the old role.

**UC2-20 — RevokeTenantSessions** (`identity.revokeTenantSessions`, `any`). One set-based update: every session of the company that is not revoked, not expired, and has a `tenant_lifecycle_version` **lower** than the event's, locked in `session_id` order. One audit entry `tenant_sessions_revoked` and one `SessionRevoked` with the count; with none, neither. Running it twice changes nothing. **Bound:** at most 20 live sessions per user (UC2-01), in one statement. Its size affects only record-keeping: the version checks already refuse those sessions.

### 5.8 The first CEO and the identity script

**UC2-15 — CreateInitialCeo** `(uow, { name, email, platformAdmin })`. Requires `isScriptRuntimeContext(ctx)` to be true. Refused with `TENANT_SUSPENDED` or `TENANT_TERMINATED` for a company that is not active, and with `CEO_EXISTS` if the company has a CEO who is not archived (under the guard lock). Writes as UC2-09, with role `ceo` and `created_by` `NULL`. Returns the user id. Actor `system`; audit metadata `platformAdmin` (below).

**How personal data reaches the script.** `npm run` prints the whole command line, and the shell keeps it in history. (Checked here with fake values: npm 11 prints `--ceo-name` and `--ceo-email` values in full. It replaces a UUID with `***`, so an operator cannot rely on the echo to check `--company`.) So names and addresses are **never options**, and operators always run `npm run -s`, which does not print the command line. The script reads them from standard input:

- At a terminal it asks "First CEO's name:", "First CEO's e-mail address:" and "Type the e-mail address again:", on stderr, **with the typing hidden**. Two different addresses are a validation error. A mistyped address would send the link to a stranger.
- With standard input not a terminal, it reads one value per line in the same order (tests use this). **Operators must not use `echo … | npm run`**, which puts the values in shell history.
- Each line is at most 1,024 characters. An end of input or an empty line is a validation error.
- Standard input does reach the script through `npm run` and `tsx` when piped (checked here). **Hidden typing at a terminal, and Replit's Shell, are not checked.** Before first use the PM runs, in Replit's Shell against the test database, `npm run -s identity -- create-first-ceo --operator "PM check" --company 00000000-0000-0000-0000-000000000000` and types invented values, and then `npm run -s tenant -- provision --operator "PM check" --name "PM check" --plan no_such_plan --currency GBP`. The prompts come **before** anything is looked up. `create-first-ceo` should ask three questions, then answer `NOT_FOUND` with exit 3; `provision` should ask the same, then refuse the unknown plan with exit 3. Neither writes anything. The PM confirms that the prompts appear, the typing is not shown, and `history` holds no name or address.

**Phase 1's `--name`, `--operator` and `--reason`** are echoed and kept the same way. A company name is business data, except for a sole trader, whose company name may be a person's name. The operator's name is their own, typed by them. A reason is free text that could name someone. None of them is moved in this phase (OQ2-32).

**Order for `tenant provision`** (Phase 1 §5.4): parse the command line; `checkProvisionInput`, so a mistyped option costs no typing; read the two values; `checkFirstCeoInput`; open the runtime; print the `started` line; one unit: Phase 1 UC-01, then UC2-15. Its result line gains `ceoUserId`. **If the address is in use, nothing is created**, no company either. A second `provision` on the instance is refused by UC-01 (`COMPANY_EXISTS`).

**Commands.** `npm run -s identity -- <command> --operator <name>`; context component `identity-cli`, brand as Phase 1.

| Command | Options | Standard input | Result line adds |
|---|---|---|---|
| `create-first-ceo` | `--company` | name, address, address again | `userId` |
| `correct-address` | `--company`, `--user`, `--reason` | address, address again | — |
| `resend-invitation` | `--company`, `--user` | — | — |
| `list-ceos` | `--company` | — | `ceos: [{ userId, status, createdAt, activatedAt }]`, so that accounts can be told apart; no name, no address |
| `clear-block` | `--company`, `--user` | — | — |
| `create-recovery-ceo` | `--company`, `--reason`; optionally `--replace` | name, address, address again | `userId`; with `--replace`, `replacedUserId` |
| `deactivate-user` | `--company`, `--user`, `--reason` | — | `changed` |
| `reset-two-factor` | `--company`, `--user`, `--reason` | — | `changed` |
| `two-factor-keys` | `--company` | — | `keys: [{ keyId, users, userIds }]`; ids only, no name or address |

UC2-16 applies only to an `invited` user: if the address changes, add the `address_history` row (`changed_by` `NULL`); supersede live tokens, change the address, record `PasswordLinkRequested`, audit `user_address_corrected` (no address). UC2-18 refuses an archived user (`USER_DEACTIVATED`): nothing they could do is blocked by the counters. Otherwise it finds the user's address by id and deletes nothing: for the address's four counters, `sign_in`, `reset`, `invitation` and `two_factor`, and the user's `reentry` count, it sets the counts to zero, clears `blocked_until` and starts a new window. It also clears the e-mail code records (§4.15).

**Every audit entry a script writes carries `metadata.platformAdmin`**, as Phase 1 §8.2: `{ operator, hostAccount, scriptRunId, command, reason }`, where `command` names the command (`provision` included) and `reason` is present where the command takes `--reason`. It is kept out of tenant-facing audit views as Phase 1 says. **`--reason`** is required by `correct-address`, `create-recovery-ceo`, `deactivate-user` and `reset-two-factor`. It follows Phase 1's rule for a reason and also refuses `@`. It is permanent and `npm run` echoes it, so the usage text says: give a ticket reference, never a name or an address.

At a terminal, `create-recovery-ceo` asks "New CEO's name:", "New CEO's e-mail address:" and "Type the e-mail address again:"; `correct-address` asks "New e-mail address:" and "Type the e-mail address again:".

**Result lines.** An identity command answers one line, `{"outcome":"ok","companyId":…,"scriptRunId":…}` plus the column above, and its `started` line names the command, the company and the run.

**Recovery** (D-21). Which command depends on what was lost:

| Lost | Way back |
|---|---|
| The password | A reset link (UC2-06). The mailbox is still theirs |
| The authenticator, and no recovery code | `reset-two-factor` for the CEO (UC2-35); the CEO resets anyone else |
| The mailbox, or the CEO has left | `create-recovery-ceo`, then `deactivate-user` on the old account once the new one is `active` |
| A CEO account is hostile or taken over | `create-recovery-ceo --replace <that user>` |

- **UC2-22 — CreateRecoveryCeo.** As UC2-15, without the `CEO_EXISTS` refusal. The new CEO is `invited`, needs an address held by no account (an archived one included), and sets a password and two-factor sign-in by the link. Sessions and old accounts are untouched.
  **With `--replace <userId>`**, the same unit first archives that user as UC2-23 does, **even the last active CEO** (§4.3). The user must be a CEO of the company, `active` or `invited`: else `NOT_FOUND`, `NOT_A_CEO`, or `USER_DEACTIVATED` (run it without `--replace`). Anything that fails leaves both accounts as they were. Both audit entries carry `platformAdmin`, and `user_created` also `metadata.replacedUserId`.
- **UC2-23 — DeactivateUserByOperator** `(userId)`. As UC2-13 without an acting user; any tenant status. **The last-CEO rule holds:** the only active CEO goes through this command only after another is `active`. The old account is archived and **keeps its address**. The new CEO can reactivate it later with a corrected address (D-19). Already archived: nothing written, `changed: false`.
- **UC2-35 — ResetTwoFactorByOperator** `(userId)`. For a `ceo` target only (`NOT_A_CEO`); the effect of UC2-34. Any tenant status. Nothing to clear (no confirmed or pending secret and no failure times): `changed: false`, the link counter cleared all the same.
- **UC2-36 — CountTwoFactorKeys.** The users whose secret or pending secret names each key id, and their number (§5.11). It reads the stored columns, whatever the role, so a worker's kept secret is included.

**How the identity of a requester is checked** (recovery, reset and `correct-address`, each of which can hand an account to someone) is outside the system. Before first use the PM writes the procedure and the owner agrees it: who may ask; a check through a contact already on record, never the one the request came from; a second person's agreement where there is one; the ticket reference in `--reason`.

**The hostile case:** someone controls an active CEO account, password and second factor. Without `--replace` they could archive the `invited` recovery CEO, or act first once it is active, while `deactivate-user` still answered `LAST_ACTIVE_CEO`. The operator runs `list-ceos` and `deactivate-user` on every **other** hostile CEO account, `invited` ones included, then `create-recovery-ceo --replace` on the last one, then `list-ceos` again, because another account may have been made just before. An `invited` one: `deactivate-user`. An `active` one: `deactivate-user` on the unused recovery CEO, which frees its address, then `--replace` on that account. A hostile request that runs first is finished before the replacement; one that runs after is refused, its sender being archived.

**The link.** `create-recovery-ceo` needs an active company and sends nothing itself: the worker does. **Before running it, confirm that e-mail is working**, which the script cannot see. If the link cannot be sent, the commit stands: with `--replace` the old account stays archived and **nobody can sign in as CEO** until a link arrives; project managers and workers carry on. The outbox retries a failed send. Then `resend-invitation` for the new CEO (the invitation limit applies), `correct-address` if the address was wrong, or `create-recovery-ceo --replace` on the new, unused account.

Output, exit codes, the `started` line, and the `USAGE_ERROR`, `STARTUP_FAILED`, `SERVICE_BUSY` and `INTERNAL_ERROR` lines are as Phase 1 §5.4. New refusals:

| Case | `code` | `message` | Exit |
|---|---|---|---|
| Address already used | `ADDRESS_IN_USE` | "That e-mail address cannot be used. Nothing was changed." | 3 |
| Company already has a CEO | `CEO_EXISTS` | "This company already has a CEO. Nothing was changed." | 3 |
| Unknown company | `NOT_FOUND` | "The company was not found." | 3 |
| Unknown user | `NOT_FOUND` | "The user was not found." | 3 |
| Address held by an archived account | `ADDRESS_ARCHIVED` | "That address belongs to an archived account. Reactivate that account, or use another address. Nothing was changed." | 3 |
| `reset-two-factor` on someone who is not a CEO | `NOT_A_CEO` | "The company's CEO resets this user. Nothing was changed." | 3 |
| `--replace` naming someone who is not a CEO | `NOT_A_CEO` | "That user is not a CEO. Nothing was changed." | 3 |
| User not `invited` | `NOT_INVITED` | "This user is not waiting for an invitation." | 3 |
| `resend-invitation` over the limit | `INVITATION_LIMIT` | "Too many links have been requested for this address. Nothing was sent. Try again later." | 3 |
| Tenant not active: `create-first-ceo`, `correct-address`, `resend-invitation`, `create-recovery-ceo`. The others work whatever the status | `TENANT_SUSPENDED` / `TENANT_TERMINATED` | as Phase 0 | 3 |
| Bad name or address | `VALIDATION_ERROR` | the value object's fixed sentence; no `option`, no value | 1 |
| The two addresses differ | `VALIDATION_ERROR` | "The two e-mail addresses do not match." | 1 |
| `deactivate-user` on the last active CEO | `LAST_ACTIVE_CEO` | "A company must keep at least one active CEO. Nothing was changed." | 3 |
| `clear-block`, `reset-two-factor` or `--replace` on an archived user | `USER_DEACTIVATED` | "This account is archived. Nothing was changed." | 3 |
| `--reason` containing `@`, or otherwise invalid | `VALIDATION_ERROR` | as Phase 1 for a reason, with `"option":"--reason"` | 1 |

### 5.9 Configuration

| Variable | Read by | Rule |
|---|---|---|
| `APP_ORIGIN` | API and worker, full mode | **Required.** An exact origin: `https://host[:port]`, or `http://` for `localhost` and `127.0.0.1`. No path, query or trailing slash, and `new URL(v).origin === v`: an upper-case host or `:443` is refused at start-up. A bad or missing value is a `ConfigError` naming the variable |
| `TWO_FACTOR_KEYS` | API, full mode | **Required** (Phase 0 §4.11.8) |
| `PASSWORD_THREADS` | API, full mode | Optional, 1 to 4 (§5.3) |

The queue's size comes from the start-up timing (§5.3). The throttle numbers, lifetimes, session cap, code limits and bcrypt cost are constants, not settings. Scripts read none of these variables.

**Effect of a required variable.** Every existing full-mode environment stops at start-up until it is set: the Replit Secrets, local `.env` files and the test harness. P3a adds both to `.env.example`; H1 and T1 add them to the test environments. **Adding them to the Replit Secrets is a step for the owner or PM before this phase runs there**, and `TWO_FACTOR_KEYS` is backed up apart from the database. Frontend-only mode is unaffected.

### 5.10 Upgrading a Phase 1 database

A company provisioned in Phase 1 has no user. In this order:

1. **Set `APP_ORIGIN` and `TWO_FACTOR_KEYS`** (§5.9), then **run the migrations**. They add the `identity` schema and then the `updated_by` key (§3.10). No row of an existing company changes. Phase 1 issued no token to a user, so `updated_by` should be `NULL` everywhere; if the key fails, stop and report.
2. **`create-first-ceo`** for each company, with the company id that `provision` printed. It creates the CEO as `invited` and records `UserCreated` and `PasswordLinkRequested`. The invitation leads into two-factor set-up (§4.13); no earlier build had users without it. A suspended company must be reactivated first; a terminated one gets no CEO.
3. **Invitations.** With no e-mail provider, the worker consumes the request and sends nothing. Once a provider exists, the operator runs `resend-invitation` for each invited CEO (a reset request by the CEO would work too, once a page calls it). The first request is not replayed.

A development database that already holds two Phase 1 companies keeps both: nothing refuses to start, and only the next `provision` is refused (Phase 1 UC-01). Only development and test databases can hold two.

**What answers before this is done.** No user has a password, so no session can exist. Every authenticated route, the CEO-only routes and tenant UC-06 and UC-07 included, answers `401 UNAUTHENTICATED`, never `403`: that covers a missing token and an old or hand-made one without `sid`. Sign-in answers `401 INVALID_CREDENTIALS`. A reset request answers `202` as always.


### 5.11 Two-factor use cases, and replacing the key

All writing units take the user's lock, then the authenticator (§5.4), and **each of UC2-29 to 32 reads the role again under that lock**: one that no longer uses the app is `INVALID_LINK` at set-up and `403 FORBIDDEN` otherwise, with nothing written, so a demotion in between makes no app-made session. A wrong code commits its count. Every public call here checks `Origin` (§6.3).

**UC2-29 — StartTwoFactorSetup.** *Input:* set-up token, password. Find the token (purpose `two_factor`, live, current address) and a user who has a password: else `INVALID_LINK`, not counted. Queue, count on the user's `reentry` count, compare; wrong: `INVALID_CREDENTIALS`, and the count stays. **A right password takes back its own count at once**, in a short unit of its own: what follows (a key, a wrong code) is not a password guess. Then: the user `active`, the tenant `active`, the role requiring two-factor and no confirmed authenticator, else `INVALID_LINK`. Generate 20 bytes, store them sealed as **pending** (`pending_from_recovery` `false`), answer `{ secret, otpauthUri }`. The token stays live. No audit entry: nothing is enrolled yet.

**UC2-30 — ConfirmTwoFactorSetup.** *Input:* token, password, code. The checks of UC2-29, the password count handled the same way, then in the writing unit: a pending secret no more than 1 hour old exists and the code is right for it (§4.13), else `CODE_INCORRECT` or `TWO_FACTOR_LOCKED`. Move pending to confirmed, set `confirmed_at` and `last_used_step`, create the session (the 20-session cap revokes first), mark the token used and supersede the user's other set-up tokens, make ten recovery codes, end challenges. The mark is `WHERE used_at IS NULL AND superseded_at IS NULL`; no row **throws** `INVALID_LINK` and the whole unit rolls back (a wrong code, by contrast, commits its count: it returns before this). The session is as UC2-28's. Answers the session and `recoveryCodes`; sets the cookie. Audit `two_factor_enabled`, `session_started`; events `TwoFactorChanged`, `SessionStarted`.

**UC2-31 — ReplaceAuthenticator.** A site worker (checked at the route and again under the user lock) or a user with no confirmed authenticator is `403 FORBIDDEN`, before any password work. *Start:* `currentPassword`, **always** (§4.12 step 3; missing: `PASSWORD_REQUIRED`), then `code` or `recoveryCode` (step 4, a recovery code allowed). With neither, the session needs `may_replace_authenticator` and to be under 15 minutes old, read under the user lock, else `CODE_REQUIRED`; no code is checked then, so the password count is taken back in a short unit of its own. Store a new pending secret, with `pending_from_recovery` `true` for a recovery code or the right and `false` for a code; answer it. **Both writing units lock the session making the request, in its place in §5.4, and answer `401 UNAUTHENTICATED` if it has been revoked or has expired**: a request that waited for the user lock while its session was ended must not install an authenticator. *Confirm:* `code` from the new secret; it replaces the confirmed one; new recovery codes; end the other sessions (`two_factor_changed`) and challenges; set `may_replace_authenticator` `false` on the session making it; if `pending_from_recovery`, set `changes_held_until` 24 hours ahead (§4.13). Audit `two_factor_replaced`; events `TwoFactorChanged`, and `SessionRevoked` (`two_factor_changed`) if other sessions ended. With no pending secret, or one more than 1 hour old: `CODE_INCORRECT`, as for a wrong code, and not counted.

**UC2-32 — RegenerateRecoveryCodes.** `currentPassword` and `code` (§4.12, no recovery code; missing: `PASSWORD_REQUIRED`, `CODE_REQUIRED`). A site worker or not enrolled: `403 FORBIDDEN`, as UC2-31. Revoke the unused ones, make ten. Audit `recovery_codes_regenerated`; event `TwoFactorChanged`. **UC2-33** answers `{ enabled, required, recoveryCodesLeft }`; to a site worker `{ false, false, 0 }`, whatever is stored.

**UC2-34 — ResetUserTwoFactor.** CEO, with §4.12. The target is a `pm` or `worker`; a CEO, the actor included, is `403 OPERATOR_ONLY`; archived is `USER_DEACTIVATED`. The address's `two_factor` link counter is cleared in every case. The user's e-mail code records are cleared in every case too (§4.15), so it is how a CEO lets a locked-out worker back in. **For a site worker** their live challenges and sessions are ended every time, app or no app. With nothing to clear or end (no confirmed or pending secret, no app failure times, and for a worker no e-mail code record, live challenge or session), nothing else is written and the answer is still `204` (live set-up tokens are superseded in every case, without an entry when there is nothing else: whoever holds one could otherwise still set up their own app after the reset). Otherwise clear the confirmed and pending secrets and the app's failure times (someone locked out during set-up has only those), keeping `changes_held_until`; revoke codes, supersede set-up tokens, end challenges and sessions. Audit `two_factor_reset`; events `TwoFactorChanged`, and `SessionRevoked` if any. **No link is sent**: the person signs in, and gets one (§4.13).

**Replacing the key** (Phase 0 §4.11.8). Add a new first entry to `TWO_FACTOR_KEYS` and restart the API. Each secret is sealed again under it at that user's next right code. `identity two-factor-keys` shows how many still name each id; remove an old entry only when none does, and not within 30 minutes of the restart, so that e-mailed codes still live can be opened. A user who never signs in again is reset by the CEO or operator. **A key that may have leaked** is replaced the same way **and every user with a stored secret is reset, workers included**: a secret kept from before a demotion works again on promotion, and re-sealing does not change what someone may already hold. **Before restarting with the new key entry**, run `two-factor-keys` and keep its list: it names them all, before any of them is re-sealed. The CEO resets project managers and workers, the operator CEOs.

---

## 6. API

### 6.1 Routes

Identity owns only `/api/v1/auth/` (BACKEND_API_ARCHITECTURE.md), so user management sits under it (OQ2-33). Public routes are listed in the module's `publicRoutes`; the rest are its `/auth` router behind PS-10. There is no `DELETE`. A `:userId` that is not a UUID is `404`.

| Method and path | Public | Roles | Success |
|---|---|---|---|
| `POST /api/v1/auth/login` | yes | — | `200` session and cookie, or `200` next step (§6.2) |
| `POST /api/v1/auth/login/code` | yes | — | `200` session; sets the cookie |
| `POST /api/v1/auth/login/code/resend` | yes | — | `200` next step |
| `POST /api/v1/auth/two-factor/setup` | yes | — | `200` key |
| `POST /api/v1/auth/two-factor/setup/confirm` | yes | — | `200` session and recovery codes; sets the cookie |
| `POST /api/v1/auth/refresh` | yes | — | `200` session; sets the cookie |
| `POST /api/v1/auth/refresh/logout` | yes | — | `204`; clears the cookie |
| `POST /api/v1/auth/password-reset` | yes | — | `202` |
| `POST /api/v1/auth/password-reset/confirm` | yes | — | `204`, or `200` next step |
| `GET /api/v1/auth/me/two-factor` | no | `ceo`, `pm`, `worker` | `200` |
| `POST /api/v1/auth/me/two-factor/replace`, `…/replace/confirm` | no | `ceo`, `pm` | `200` key, then `200` recovery codes |
| `POST /api/v1/auth/me/two-factor/recovery-codes` | no | `ceo`, `pm` | `200` recovery codes |
| `GET /api/v1/auth/me` | no | `ceo`, `pm`, `worker` | `200` |
| `POST /api/v1/auth/sessions/revoke-all` | no | `ceo`, `pm`, `worker` | `204`; clears the cookie |
| `GET /api/v1/auth/users` | no | `ceo` | `200` page |
| `POST /api/v1/auth/users` | no | `ceo` | `201` user |
| `GET /api/v1/auth/users/:userId` | no | `ceo` | `200` user |
| `POST /api/v1/auth/users/:userId/role` | no | `ceo` | `200` user |
| `POST /api/v1/auth/users/:userId/deactivate` | no | `ceo` | `200` user |
| `GET /api/v1/auth/users/:userId/reactivation` | no | `ceo` | `200` check |
| `POST /api/v1/auth/users/:userId/reactivate` | no | `ceo` | `200` user |
| `POST /api/v1/auth/users/:userId/two-factor/reset` | no | `ceo` | `204` |
| `POST /api/v1/auth/users/:userId/sessions/revoke` | no | `ceo` | `204` |
| `POST /api/v1/auth/users/:userId/invitation` | no | `ceo` | `202` |

### 6.2 Schemas and input limits

Bodies are strict Zod objects. An unknown key is `400`, as Phase 1 §6.2. So are no body, an empty body, `{}`, a content type that is not JSON and an array, with these routes' own fixed sentence under `body`: "Send the request details as JSON." An `undefined` body is never read as `{}`. Every length limit is checked first, and nothing expensive runs on input that fails it.

| Field | Schema limit (checked first) | Then |
|---|---|---|
| `email` | string ≤ 254 | `EmailAddress` (§4.1) |
| `password` at sign-in | string 1–256 | NFC; over 72 bytes is treated as wrong |
| `password` being set | string ≤ 256, before normalisation | NFC; at least 12 code points; at most 72 bytes; no NUL or unpaired surrogate |
| `token`, `challenge`, `setupToken` | string ≤ 128 | not `<uuid>.<43 base64url characters>`: `INVALID_LINK` (`INVALID_CHALLENGE` for a challenge), the same answer as an unknown one; hashed only after the shape matches |
| `code` | string ≤ 32, so that a recovery code typed here (19 characters as shown) is refused as a wrong code | spaces removed; exactly 6 digits, else `CODE_INCORRECT` and **not counted** |
| `recoveryCode` | string ≤ 32 | spaces and hyphens removed, upper-cased; 16 base32 characters, else counted as wrong |
| cookie value | the same shape, ≤ 128 | anything else is an absent cookie, and so are two cookies of the name |
| `displayName` | string ≤ 200 | text rule |
| `role` | `ceo`, `pm` or `worker` | — |
| `limit`, `cursor` | Phase 1 §5.5 | cursor schema `{ createdAt, userId }` |

`POST …/sessions/revoke-all`, `…/refresh`, `…/logout`, `…/sessions/revoke` and `…/invitation` take no body; a well-formed one that is sent is ignored (malformed JSON is `400` and an oversized body `413`, before every public route). `…/deactivate` takes an optional `{ "currentPassword", "code" }` (§4.12); no body and `{}` both mean none, and any other key, or a body that is not a JSON object, is `400`. `…/role` requires `role` and takes `currentPassword` and `code`. `…/reactivate` requires `role`, may take `email`, and takes `currentPassword` and `code`. On the §4.12 routes, the start of a replacement and the regeneration of recovery codes, **`currentPassword` and `code` are optional in the schema**, and so is `recoveryCode` on the last two and on `…/two-factor/reset`, which ignores it; the other §4.12 routes refuse that key with `400`; where one is needed and missing the answer is `403 PASSWORD_REQUIRED` or `CODE_REQUIRED`, never `400`. On the other routes (`login/code`, the two set-up calls and the replacement confirm) a missing field is `400`. `currentPassword`, wherever it appears, is a string 1–256, then treated as a password at sign-in. `login/code` takes `challenge` and exactly one of `code` and `recoveryCode`; `login/code/resend` takes `challenge` only.

| Response | Shape |
|---|---|
| Session | `{ "data": { "accessToken", "expiresIn": 900, "user": { "userId", "companyId", "role", "displayName" } } }`. The refresh token is **only** in the cookie |
| User | `{ "data": { "userId", "displayName", "email", "role", "status", "createdAt", "activatedAt", "deactivatedAt", "twoFactorEnabled", "canReactivate" } }` |
| GetUser | User, with `"addressHistory": [{ "previousEmail", "newEmail", "changedBy", "changedAt" }]`; `changedBy` is a user id, or `null`, which a screen shows as "System operator" |
| Next step | `{ "data": { "next": "code", "challenge" } }`, `{ "next": "email_code", "challenge" }`, `{ "next": "set_up_by_email" }` or `{ "next": "two_factor_setup", "setupToken" }` |
| Key | `{ "data": { "secret", "otpauthUri" } }` |
| Recovery codes | `{ "data": { "recoveryCodes": [ten strings] } }`, with the session beside it on set-up |
| Check | `{ "data": { "role", "email", "work": { "available", … }, "equipment": { "available", … } } }` (§4.14) |
| Page | Phase 1 §5.5, with User items |
| Reset accepted | `{ "data": { "message": "If the address has an account, a link will be sent." } }` |

The cookie is `ledger_refresh`, with `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth/refresh`, `Max-Age` to the token's expiry, and no `Domain`. `Secure` is set explicitly (Phase 0 §6.2). Clearing it sends `Max-Age=0` with the same other attributes. Every auth response carries `Cache-Control: no-store`. `twoFactorEnabled`, here and on `/me`, means an authenticator is in use: the role is `ceo` or `pm` and one is confirmed. **A screen shows `deactivated` as "Archived"**, and a cancelled invitation as "Cancelled invitation".

### 6.3 Order of checks

| Route | Order |
|---|---|
| Every public `POST` | body parse (Phase 0) → `Origin` → shape and length |
| `login` | … → queue turn → attempt count and block → credentials → tenant status → by role: e-mail service → guess limit → send limits → challenge → send; or challenge; or link |
| `login/code` | … → challenge → locks → challenge still holds (method against role included) → tenant status → expiry → limits → code or recovery code → session |
| `login/code/resend` | … → challenge → locks → as `login` from tenant status on |
| `two-factor/setup`, `…/confirm` | … → token → queue turn → attempt count → password → locked re-checks → (confirm) code |
| `refresh`, `logout` | … → cookie → UC2-02 or UC2-03 |
| `password-reset` | … → process limit → per-address limit → lookup → `202` |
| `password-reset/confirm` | … → password rules → token → queue place → hash → locked re-checks |
| Authenticated | parse → token → tenant status → user and session (PA2-02) → **role** → body and path validation → use case, which locks and re-checks the actor |
| The actions of §4.12 | … → use case → short read (the hold) → password → code, committed → locked re-checks |

A PM or worker sending an invalid body to a CEO route gets `403`, never `400`.

**`Origin`.** `login`, `login/code`, `login/code/resend`, the two set-up routes, `refresh` and `logout` **require** an `Origin` equal to `APP_ORIGIN`. The two reset routes refuse a different one and accept none. They declare `origin: 'required'` and `'same_if_sent'` (PA2-04), and the platform enforces it. A native app sends the header itself (OQ2-28).

### 6.4 Errors

| Status | Code | Message | When |
|---|---|---|---|
| 400 | `VALIDATION_ERROR` | Phase 0; `details` name allowlisted fields with fixed sentences, as Phase 1 §6.3 | Shape or rule |
| 400 | `INVALID_LINK` | "This link is not valid or has expired." | UC2-07, UC2-29, UC2-30 |
| 401 | `INVALID_CREDENTIALS` | "The e-mail address or password is not correct." | Sign-in, UC2-29, UC2-30 |
| 401 | `UNAUTHENTICATED` | "Your session has ended. Sign in again." | Refresh ended, cookie cleared. PS-10 keeps Phase 0's message |
| 401 | `TOKEN_EXPIRED` | Phase 0 | Expired token, or a role that changed |
| 403 | `FORBIDDEN` | Phase 0 | Role, authority, `Origin` |
| 403 | `PASSWORD_REQUIRED` | "Enter your password to continue." | §4.12 |
| 403 | `PASSWORD_INCORRECT` | "That password is not correct." | §4.12 |
| 403 | `RECOVERY_WAIT` | "You recently replaced your authenticator using a recovery code. This action is not allowed for 24 hours." | §4.12 |
| 401 | `INVALID_CHALLENGE` | "Sign in again." | UC2-28, UC2-37 |
| 403 | `CODE_EXPIRED` | "That code has expired. Ask for a new one." | An e-mailed code past 10 minutes, within 30 of the password |
| 429 | `EMAIL_CODE_WAIT` | "Please wait before asking for another code. A code already sent works for 10 minutes, in the screen where you asked for it. If you did not ask for these, someone else may know your password." `Retry-After` computed | A send limit (§4.15) |
| 503 | `EMAIL_UNAVAILABLE` | "We could not send your sign-in code. Wait a minute and try again. A code that arrives from this attempt will not work." `Retry-After: 60` | A failed send |
| 503 | `EMAIL_NOT_SET_UP` | "Sign-in codes cannot be sent yet, so site workers cannot sign in." | No e-mail service |
| 403 | `CODE_REQUIRED` | "Enter a code from your authenticator app." | §4.12 |
| 403 | `CODE_INCORRECT` | "That code is not right. Wait for a new code and try again." For an e-mailed code: "That code is not right. Check the e-mail, or ask for a new code." | A wrong or already used code or recovery code |
| 429 | `TWO_FACTOR_LOCKED` | "Too many wrong codes. Use a recovery code, or ask for two-factor sign-in to be reset." | §4.13 limits |
| 403 | `OPERATOR_ONLY` | "A CEO's two-factor sign-in is reset by the system operator." | UC2-34 |
| 403 | `TENANT_SUSPENDED`, `TENANT_TERMINATED` | Phase 1 | After proof of the password, a token or a link |
| 404 | `NOT_FOUND` | Phase 0 | Unknown or another company's user |
| 409 | `REFRESH_SUPERSEDED` | "This request was overtaken. Try again." | Second tab; cookie untouched |
| 409 | `ADDRESS_IN_USE` | "That e-mail address cannot be used." | UC2-09, UC2-26 |
| 409 | `ADDRESS_ARCHIVED` | "That address belongs to an archived account. Reactivate that account instead." `details.userId` | UC2-09, UC2-26, in the CEO's company |
| 409 | `NOT_ARCHIVED` | "This account is not archived." | UC2-26, 27 |
| 409 | `LAST_ACTIVE_CEO` | "A company must keep at least one active CEO." | UC2-12, UC2-13 |
| 409 | `USER_DEACTIVATED` | "This account is archived." | UC2-12, UC2-34 |
| 409 | `NOT_INVITED` | "This user is not waiting for an invitation." | UC2-14 |
| 429 | `TOO_MANY_ATTEMPTS` | "Too many attempts. Try again later." `Retry-After: 900` at sign-in; for a blocked `reentry` count, the seconds left. For the e-mail code limit: "Too many wrong codes. Try again later. If that was not you, someone else may know your password: use Forgot password on the sign-in page." `Retry-After` computed, up to 30 days | A blocked address at sign-in; a blocked `reentry` count (§4.5) elsewhere; the e-mail code guess limit (§4.15). First use of 429 (Phase 0 §6.3 expected it in Phase 9) |
| 429 | `INVITATION_LIMIT` | "Too many links have been requested for this address. Try again later." `Retry-After` computed (UC2-14) | UC2-09, UC2-14 and UC2-26 over the limit |
| 429 | `ACCOUNT_LIMIT` | "Too many accounts have been created today. Try again later." `Retry-After`: until the oldest of the 200 is 24 hours old | UC2-09 over the company's limit |
| 503 | `SERVICE_BUSY` | Phase 0 | Password queue or a failed password thread, the reset limit of the process (UC2-06), a lock wait, or a role that changes twice during a sign-in or a set-password (§4.5, OQ2-39) |

Field sentences: "Enter a valid email address.", "Enter a password of at least 12 characters.", "This password is too long.", "This text contains characters that are not allowed.", "Choose a role.", "Enter text.", "This text is too long.", "Enter a value."; for the body as a whole, "The request contains a field that is not allowed." and "Send the request details as JSON."

The request line names the route template. No body, cookie, token, address or name is logged. The module sets `Retry-After` on the answers that carry one.

**`WARN` lines**, so that an attack can be seen. None holds an address or its hash (§3.9):

| Line | When | Fields |
|---|---|---|
| `sign_in_blocked` | The attempt that sets a block | — |
| `reentry_blocked` | The attempt that blocks a `reentry` count | `companyId`, `userId` |
| `refresh_token_reused` | UC2-02 revokes a session for reuse | `companyId`, `userId`, `sessionId` |
| `link_limit_reached` | The per-address link limit refuses (UC2-06, 09, 14, 26, and the set-up link of UC2-01), or the company's account limit (UC2-09) | — |
| `reset_rate_exhausted` | The process bucket is empty | — |
| `password_queue_full` | The queue refuses or a wait ends | — |
| `password_threads_slow`, `password_thread_failed` | The platform's, at start-up and on a failed thread (§5.3) | — |
| `two_factor_limit_reached` | A code limit is first reached (§4.13) | `companyId`, `userId` |
| `sign_in_code_not_sent` | A worker's code was not sent | `companyId`, `userId`, `reason` (`not_set_up`, `refused`, `unknown`, `limit`) |

`link_limit_reached`, `reset_rate_exhausted`, `password_queue_full` and `sign_in_code_not_sent` (per reason) are written at most once a minute each per process, with the number suppressed since. BACKEND_API_ARCHITECTURE.md's "10 requests a minute" for auth routes is **not** met as written, because there is no client address to count by. Sign-in has the throttle and the queue, and the reset request the per-address limit and a limit of 30 a minute per process (OQ2-34).

---

## 7. EVENTS

### 7.1 Produced

All are owned by `identity`, `jobRequired: false`, written in the same transaction as the change. No payload holds a name, address, token, hash, secret or code.

| Event | Source object | Payload (exactly these keys) |
|---|---|---|
| `UserCreated` | `User` / user id | `userId`, `role` |
| `UserRoleChanged` | `User` / user id | `userId`, `previousRole`, `newRole` |
| `UserDeactivated` | `User` / user id | `userId` |
| `UserReactivated` | `User` / user id | `userId`, `role` |
| `TwoFactorChanged` | `User` / user id | `userId`, `change` (`enabled`, `replaced`, `reset`, `recovery_codes_regenerated`, `recovery_code_used`, `locked`) |
| `SessionStarted` | `Session` / session id | `userId`, `sessionId` |
| `SessionRevoked` | `User` / user id, or `Company` / company id for a tenant event | `userId` (`null` for a tenant), `sessionId` (the id of one particular session: sign-out, the cap, a token used twice; `null` whenever sessions end as a group, even a group of one), `reason`, `count` |
| `PasswordLinkRequested` | `User` / user id | `userId`, `purpose` (`invitation`, `reset`, `two_factor`) |

`companyId` and `actorId` are on the envelope. `SessionRevoked` is recorded once per action, not once per session.

### 7.2 Consumed

| Subscriber | Events | Policy | Idempotency |
|---|---|---|---|
| `identity.revokeTenantSessions` | `TenantSuspended`, `TenantTerminated` | `any` | By state: only live sessions with a lower version |
| `identity.sendPasswordLink` | `PasswordLinkRequested` | `active_only` | A repeat sends again and then supersedes the earlier token; at least once |

There is no subscriber for `TenantProvisioned` (OQ2-06) or `TenantReactivated` (§4.6). Neither subscriber depends on event order.

---

## 8. AUDIT ENTRIES

All are owned by `identity`, `jobRequired: false`. Values hold ids, roles, statuses and counts only (INV2-5). `job_id`, `site_id`, `client_id` and `external_reference` are `NULL`.

| Entry type | When | Source object | `previous_value` → `new_value` | Actor |
|---|---|---|---|---|
| `user_created` | UC2-09, UC2-15, UC2-22 | `User` | — → `{ role, status: "invited" }`; with `--replace`, `metadata.replacedUserId` | CEO; script |
| `user_reactivated` | UC2-26 | `User` | `{ role, status: "deactivated" }` → `{ role, status: "invited" }`; `metadata: { addressChanged }` | CEO |
| `two_factor_enabled` | UC2-30 | `User` | — | The verified user |
| `two_factor_replaced` | UC2-31 | `User` | `metadata: { method, revokedSessions }`; `method` is `code`, or `recovery_code` for a recovery code or the session's right | The user |
| `two_factor_reset` | UC2-34, UC2-35 | `User` | `metadata.revokedSessions` | CEO; script |
| `recovery_codes_regenerated` | UC2-32 | `User` | — | The user |
| `recovery_code_used` | UC2-28, UC2-31 | `User` | `metadata.remaining` | The verified user |
| `two_factor_locked` | A code limit is first reached | `User` | `metadata.window` (`short` or `month`; `month` when one code reaches both, with one entry and one event) | The verified user |
| `user_invitation_requested` | UC2-14 | `User` | — | CEO; script |
| `user_address_corrected` | UC2-16 | `User` | — | Script |
| `password_set` | UC2-07, `invited` → `active` | `User` | `{ status }` → `{ status: "active" }` | The verified user |
| `password_reset_completed` | UC2-07, otherwise | `User` | `metadata.revokedSessions` | The verified user |
| `user_role_changed` | UC2-12 | `User` | `{ role }` → `{ role }`; `metadata.revokedSessions` | CEO |
| `user_deactivated` | UC2-13, UC2-23 | `User` | `{ status }` → `{ status: "deactivated" }`; `metadata: { revokedSessions, addressHeld }` | CEO; script |
| `session_started` | UC2-28, UC2-30 | `Session` | `metadata.userId`, `metadata.method` (`code`, `recovery_code`, `setup`, `email_code`); `metadata.endedSessionId` if this sign-in ended one for the cap (not one a sign-out ended first) | The verified user |
| `session_revoked` | UC2-03, 04, 05 | `Session` for one, `User` for all | `metadata: { reason, count }`, and `userId` when `system` | The user; the CEO for UC2-05; `system` for a sign-out with a rotated or expired cookie |
| `session_token_reused` | UC2-02 | `Session` | `metadata.userId` | `system` |
| `tenant_sessions_revoked` | UC2-20 | `Company` | `metadata: { count, lifecycleVersion }` | `system`, with causation |
| `sign_in_block_cleared` | UC2-18 | `User` | — | Script |

**Every entry whose actor is the script carries `metadata.platformAdmin`** (§5.8).

**Every way a session ends** has one entry: the ones above for an action of its own, and `metadata` on the action's entry for reset, role change, archive, two-factor reset or replacement, and the cap. Expiry ends a session with no write and no entry.

**Not audited:** wrong passwords and codes (a reached code limit is), failed sign-ins and refused requests (no state change; Phase 0 §8.1), refreshes, reset requests, the sending of a link or a sign-in code, reads, and attempt counters.

A refused attempt on an unknown address has no company, so it could not be audited anyway.

---

## 9. GATE TESTS

### 9.1 How the gate is run, and how a refusal is proven

Tests live in `server/tests/gate/phase-2-identity/`. `backend-test-engineer` writes them from this section, not from the implementation. Phase 1 §9.1 applies (tooling, two environments, one test database per runner, latches and a seeded PRNG, the marker string, the suite-wide log hook). The gate includes every earlier phase.

In Phase 1 many tests first passed for the wrong reason. So every row that expects a refusal follows these rules, and its last column names what else it needs:

| Rule | Meaning |
|---|---|
| **T** (twin) | The same test first, or afterwards, sends the same request with **one** fact changed, and it succeeds. The changed fact is the reason |
| **M** (exact answer) | Status, `code` and `message` are compared exactly. For the script: the whole result line and the exit code |
| **S** (state) | The rows the path could write are read before and after, with the event, outbox and audit counts. They are unchanged, or changed exactly as stated |
| **C** (constraint) | A database refusal asserts the SQLSTATE **and** the constraint name (§3.12, Phase 1 §3.1.10). Triggers and `CHECK`s are provoked as the **owner**, or a missing grant would answer first |
| **G** (grant) | A grant refusal is `42501`, as the named runtime role, with a control statement that the same role may run |
| **L** (latch) | A check inside a unit is reached by holding the request after the earlier check has passed, then changing the fact. Otherwise the earlier check produces the refusal |

M applies to every refusal row and is not repeated.

**Fixtures.** `seedUser({ companyId, role, status })` inserts, as the owner, the user, role, address, guard row, a credential with a **precomputed cost-12 hash** of a fixture password (the `CHECK` refuses a cheaper one), for an `active` `ceo` or `pm` a **confirmed authenticator** with a fixed secret sealed under the test key, and on request a session and token. `signInAs(user)` does both steps. Companies A and B, and fresh ones as Phase 1 §9.1 (with the second-company setting of Phase 1 §9.17). **"Signs in" means both steps.** No route gives a session from a password, so a row about passwords or sessions uses a CEO or project manager unless it names a worker, and `signInAs` inserts the session. A worker who signs in by the routes more than once in a row has `email_code_last_send_at` aged as the owner, and stays within 5 sends an hour. Past times are **inserted**, not updated (`expires_at`, `rotated_at`, failure times); the throttle's own columns are updated as the owner.

**Passwords, codes and counters.** A request that §4.12 covers, every change of role included, sends the fixture password and the code for the test clock's step. A code is accepted once, so a row with two code actions **advances the clock a step** between them. A row that creates a user and then resends, or creates again for the same address, first ages the `invitation` row as the owner; a reset request has its own row and needs none. The process limit of UC2-06 is shared by every reset request to one test app, so a row that counts on it starts a fresh app or advances the injected clock.

**Test seams.** The test app registers the real `identityModule` and `tenantModule`. It passes an e-mail **transport** that captures `{ kind, to, link }`, or `{ kind: 'sign_in_code', to, code, subject, text }`, and can be told to refuse, fail or wait on a latch, or to say it is not configured. `buildRegistries` takes a `passwordEngine` (Phase 0 §4.11.3) run in-process, so a test can count comparisons and hashes, see the hash it was given, hold one and set the queue through its `threads` and `hashMs`; **"the hasher" in a row means this engine**, and the queue under test is the real one. `createIdentityModule` accepts `clock`, used for TOTP steps (§4.13) and the process limit of UC2-06. The production registry passes neither. Real threads are used by the platform's tests and G2-34.

**Needs:** **P** a real process (spawned); **Cmd** a command the PM runs; blank, in-process.

### 9.2 Build, schema, grants and database rules

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-01 | `npm run check`, `npm run build`, `npm test` pass, earlier gates included | Exit codes | Cmd |
| G2-02 | The five packages and their types are absent from `package.json` and the lock file; `bcryptjs` is present **at exactly `3.0.3`, with no range and no `@types` package**; nothing under `server/` imports the removed ones | Search | |
| G2-03 | Migrations apply to an empty database and to a Phase 1 database that holds two provisioned companies; their rows are unchanged | S | |
| G2-04 | Every table, column, default, key, index and `CHECK` of §3 exists under its name | Catalogue query | |
| G2-05 | Each row of §3.11: every allowed statement runs as its role; every other column or statement is refused. Named cases: either role updating `display_name` or selecting a custom-role table; `ledger_worker` on `credentials`, `authenticators`, `recovery_codes` and `sign_in_challenges` (`SELECT`, `INSERT`, `UPDATE`), on `refresh_tokens`, `sign_in_attempts`, `company_guards`; `password_tokens.token_hash` select by the worker; `used_at` update by the worker | G | |
| G2-06 | No runtime role has `DELETE` or `TRUNCATE` on any `identity` table | G | |
| G2-07 | Each row of the §3.12 table, one test per name, with every "never" and "once" column in turn. Expected names follow the order of §3.12: every change to a `deactivated` `users` row, `deactivated → active` included, is `users_deactivated_frozen`; `active → invited` is `users_status_transition`; `identity_column_once` is shown on `activated_at` and the other once columns; `may_replace_authenticator` from `false` to `true` is `sessions_replacement_right`; `deactivated → invited` with `activated_at` set commits, and without it is refused | C, T | |
| G2-08 | `users_last_active_ceo`: an owner transaction that demotes, and one that deactivates, the only active CEO fails **at commit**; with a second active CEO it commits; an `invited` CEO does not count | C, T | |
| G2-09 | Each `CHECK` and unique index of §3 refuses a bad row: a second role for a user; an upper-case or non-ASCII address; a second unreleased use of an address; a cost-10 hash; a half-filled authenticator (secret without `confirmed_at`, and the reverse); a hash without `password_set_at`; `released_at` on an `active` user and on an archived, activated one; a `deactivated` row without `deactivated_at`; two unrotated tokens in a session; two live password links (two set-up tokens are accepted); (two live challenges are accepted); a token both used and superseded; a token that lives 73 hours (72 is accepted) | C, T | |
| G2-10 | A child row naming a user of another company is refused by the composite key, for each child table and for `tenant.configurations.updated_by` | C (23503), T | |
| G2-11 | No function of the phase is `SECURITY DEFINER`, executable by `PUBLIC`, or calls `set_config` or `SET` | Catalogue and source scan | |
| G2-12 | Custom roles and permission keys inserted by the owner for a worker change no answer of any route (INV2-10) | The same requests before and after give the same results | |
| G2-13 | A module other than `identity` that declares `auth` or `email` stops start-up; a module that declares neither has neither member; in the worker there is no `auth` | T: `identity` starts | |
| G2-14 | A unit with no company cannot be opened inside a unit, nor a unit inside it. **A platform test beside the source** (platform job P), since gate files cannot reach it. It also has the protections of `run()`: use after the work settles is refused; a poisoned unit does not commit; a changed transaction, role or `app.company_id` stops the `COMMIT`; a caught statement failure ends in an error, never a silent rollback, so the attempt is not reported as counted | T: each alone succeeds | |
| G2-145 | An `api` public route at `/auth` or under `/auth/` that declares no `origin` stops start-up in every process; a route that declares it, with no origin given to `buildRegistries`, stops the API. **Platform tests beside the source** (job P, at P4) | `RegistryError`; controls: with the origin the API starts, and the worker and script registries build from the same module without the keys, and the script also without origin and transport | |

### 9.3 Signing in, passwords and the throttle

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-20 | A correct sign-in of a worker, both steps: the body of §6.2; the cookie's name, `HttpOnly`, `Secure`, `SameSite=Strict`, `Path`, no `Domain`, `Max-Age`; `Cache-Control: no-store`; token claims with `sid`; one session, one token, `session_started` with `method` `email_code`, `SessionStarted`. The stored hash is SHA-256 of the token's random part | S | |
| G2-21 | Unknown address, wrong password, `invited` user, archived user (whose hash is `NULL`): the same `401 INVALID_CREDENTIALS`, byte for byte | T; S: no session; the hasher counted **one comparison in each of the four**, and the hash it was given for the unknown address, the invited and the archived user has cost 12 | |
| G2-22 | A suspended and a terminated tenant: the right password gets `403 TENANT_*`; a wrong one gets `401` | T; S | |
| G2-23 | Password over 72 bytes at sign-in: `401`; a 72-byte password set by link signs in; over 256 characters is `400` and the hasher counted nothing | T; hasher count | |
| G2-24 | Password rules when set: 11 code points refused, 12 accepted; 72 bytes accepted, 73 refused; NUL and unpaired surrogate refused; each with its field sentence; NFC and NFD forms of one password both sign in | T | |
| G2-25 | Five wrong attempts, then the correct password: `429 TOO_MANY_ATTEMPTS`, `Retry-After: 900`; the hasher counted five. An unknown address answers the same | T: another address signs in; S: count not raised by the refused attempt | |
| G2-26 | A correct **fifth** attempt succeeds: count 4, no block. One more wrong attempt is compared and blocks | S | |
| G2-27 | The window: with `window_started_at` 15 minutes old the count starts again; so does an ended block. **A block outlasts its window:** with `window_started_at` 16 minutes old and `blocked_until` 13 minutes ahead (a fifth attempt at minute 14, a request at minute 16) the answer is `429` and nothing is counted | T: 30 seconds short of 15 minutes is still the same window | |
| G2-28 | A blocked address cannot sign in while its existing session still refreshes and reads `/me` | T | |
| G2-29 | Parallel wrong guesses: 20 at once give at most five comparisons; the rest `429` or `503` | Hasher count; row | |
| G2-30 | A success takes back only its own count: a correct sign-in is held on an owner lock on its user row (under 5 seconds), after its comparison; two wrong guesses are sent and counted; released, it succeeds and leaves count 2 and no block. A second case changes `window_started_at` while held: nothing is taken back. A third holds the sign-in on the **hasher latch** instead (its attempt is counted and the user row is free) and runs `clear-block`: count zero, and still zero after the sign-in succeeds | L; the row shows 3 before release | |
| G2-31 | With 19 and 20 sessions of one user inserted as the owner: the twenty-first sign-in, the first session refreshed before it, revokes the session least recently refreshed, the second (`session_limit`), with its event and `endedSessionId`, and the first survives; two second steps in parallel at 19 leave exactly 20 | S | |
| G2-32 | While the queue is held full (hasher latch), `GET /health` and a signed-in `GET` answer within 1 second; the next sign-in gets `503 SERVICE_BUSY`, `Retry-After: 5`, **and its attempt is not counted** | T: released, the same sign-in succeeds; row | |
| G2-33 | With an engine of 1 thread and `hashMs` 200: 40 may wait and one more is refused at once; one that waits over 10 seconds gets `503` and is not counted | Row; hasher count | |
| G2-34 | A built, spawned API with the real threads, on the laptop and on Replit: while 20 sign-ins are in the queue, `/health` and an ordinary signed-in `GET` each answer within 250 ms, and all 20 are answered without `503`. The start-up figures (`t`, places), the total time and memory are recorded | Figures in the report | P, Cmd |
| G2-35 | 30 reset requests at once are answered `202`; the 31st `503 SERVICE_BUSY`, `Retry-After: 5`, with no counter row for its address; after 2 seconds of the injected clock one more is accepted | S; T | |
| G2-36 | Each line of §6.4's `WARN` table is written by its cause, without address or hash; `sign_in_blocked` once per block; a second `link_limit_reached` within a minute is suppressed | Log capture | |
| G2-37 | An address sent with capitals and with surrounding spaces raises the one counter of its plain form | Row; T: another address has its own | |

### 9.4 Refresh, sign-out and sessions

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-40 | Refresh issues a new cookie and access token with the current role, marks the old token rotated, writes no audit entry or event | S | |
| G2-41 | Refused as ended (`401 UNAUTHENTICATED`, cookie cleared), one test each: no cookie, malformed cookie, unknown token, unknown company id in the token, revoked session, expired token, session past 30 days (its token's `expires_at` seeded in the future), `invited` user, archived user (a live session inserted for that user, so revocation is not the reason), lower lifecycle version, **A's real token with B's company id in front**, two cookies each holding a valid token | T for each; S: nothing written | |
| G2-42 | A token rotated under 10 seconds ago: `409 REFRESH_SUPERSEDED`, cookie untouched, session live, and the newer token still refreshes | S | |
| G2-43 | A token rotated 11 seconds ago: `401`; the session is revoked `token_reuse`, **and stays so after the response** (committed); `session_token_reused` by `system`; the newer token and the access token are refused | S; T: G2-42 | |
| G2-44 | Twenty parallel refreshes of one token: one `200`, nineteen `409`, one unrotated token | S | |
| G2-45 | Never past 30 days: near the limit the new token expires at `absolute_expires_at` | S | |
| G2-46 | Logout revokes that session only, clears the cookie, audits `session_revoked`. **With a rotated cookie after a refresh**, and with an expired one, it also revokes: the newer token is then refused, and the actor is `system`. Repeated, with no, an unknown or another company's id in front, or with two cookies, the answer is the same and nothing is written | S | |
| G2-47 | Logout works with an expired access token and none at all | T | |
| G2-48 | `revoke-all` and the CEO's revoke end every session of the user, one entry and one event with the count; with none, nothing. Their live challenges end too, when there is no session as well. A CEO's revoke that ends only challenges writes the entry with count 0 and no event | S | |
| G2-49 | `Origin`: login, `login/code`, `login/code/resend`, both set-up routes, refresh and logout refuse a missing and a different one (`403 FORBIDDEN`) with nothing written or counted; the reset routes accept none and refuse a different one | T: the configured origin | |
| G2-50 | Bodies and content types of §6.2 on login, `login/code/resend` and the two reset routes: `400` with the fixed sentence; no hasher call, no row. Refresh and logout with any well-formed body behave as with none. Malformed JSON (`400`) and an oversized body (`413`) are refused before every public route | T; hasher count | |
| G2-51 | Refresh while the company is suspended, and terminated, with the worker not running: `403 TENANT_SUSPENDED` / `TENANT_TERMINATED`, nothing written | T: active; S | |

### 9.5 Authority, roles and tenant isolation

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-60 | **Gate item 1.** A CEO of A reads, lists, changes, archives, reactivates, reads the reactivation check of, resets two-factor for, revokes and re-invites B's user: `404`, identical to an unknown id; the list of A never holds a B user, cursors from B included | T: B's CEO succeeds; S | |
| G2-56 | Each action of §4.12 without `currentPassword`: `403 PASSWORD_REQUIRED`; without `code`: `403 CODE_REQUIRED`; a wrong password: `403 PASSWORD_INCORRECT`, counted on the actor's `reentry` count, not on `sign_in`, and **no code is looked at**; a right password with a wrong code, a used code or a recovery code: `403 CODE_INCORRECT`; both right: it succeeds and takes the password count back. Creating or archiving a PM or worker needs neither and ignores them; so do a change to the role already held, a repeated archive and `USER_DEACTIVATED` | T; S; hasher count | |
| G2-57 | **The two counts are apart.** Five wrong §4.12 passwords: the sixth such check is `429`, and the right password still signs in. Five wrong sign-ins: sign-in is `429`, and the same CEO's session still archives a CEO, replaces an authenticator and regenerates codes; set-up with a token still works. A password set by link clears both | S; T: after `clear-block` | |
| G2-58 | A deactivation of a non-CEO, sent without a password or code, is held on an owner lock on the company's guard row; the owner makes the target a CEO and commits: `403 PASSWORD_REQUIRED`. A change of role between `pm` and `worker` without them is `403 PASSWORD_REQUIRED` at once. The same hold on a CEO change with a correct password and code, the owner replacing the actor's hash: `403 PASSWORD_INCORRECT`; replacing the actor's `confirmed_at`: `403 CODE_REQUIRED` | L; S | |
| G2-61 | **Gate item 3 (INV2-9).** PM and worker on each CEO route of §6.1, with a valid and with an invalid body: `403`, never `400` | T: the CEO; S | |
| G2-62 | A token whose role differs from the database (the role changed **as the owner**, so no session is revoked): `401 TOKEN_EXPIRED` on a module route and on tenant UC-07; after refresh the new role applies | T | |
| G2-63 | A missing, `invited` or archived user (with a live session inserted for that user), an unknown, revoked or expired session, a token without `sid`, **a token for one user with another user's live `sid`**: `401` on `/me` and tenant routes | T for each | |
| G2-64 | A failed authority read: `500`, nothing done (the port switched to throw). Also: a `55P03`, a statement held past 2 seconds, and a version that is not an integer are each `500`, not `503` | T; S | |
| G2-65 | **In-unit check:** a CEO demoted after PS-10 passed gets `403` from each Identity command and from tenant UC-06 | L; S: nothing written | |
| G2-144 | A probe module appends an audit entry, calls `lockAndConfirm` for an actor demoted after PS-10 passed, catches the `ForbiddenError` and returns normally | The unit rejects with `ForbiddenError`; S: no entry, nothing written; control: a confirmed actor's unit commits | |
| G2-146 | The context from `deps.auth` (b) and (c) carries the request's `requestId` and is refused after the response finishes, and after it closes early; the system context of `check` is refused after its unit. **Platform tests beside the source** (job P, at P3a and P5) | Control: each works before; the audit entry holds the `requestId` | |
| G2-147 | With a stub port: a unit that catches the refusal of `lockAndConfirm` and returns normally, and one that does not await a call that has not settled, commit nothing; the unawaited call's later rejection does not end the process. **Platform test beside the source**, at P5 | `ForbiddenError` and `UnitOfWorkIntegrityError`; control: an awaited, confirmed call commits | |
| G2-148 | Tenant UC-06 with a refusing fake, at T4: nothing written; not called for a suspended company; a request that changes nothing is still refused. **Module test**, the tenant module engineer's | Control: a confirming fake writes | |
| G2-149 | `getDisplayNames`: own users of every status; an unknown id and another company's id are left out; no address. **Module test**, the identity module engineer's, at I7 | Control: B's context sees B's user | |
| G2-150 | `listActiveUsers`: another company's users and `invited` (a reactivated one included) and archived users never appear; only the asked roles; paging with a small limit returns every matching user once, in id order; a limit above `MAX_LIMIT` is capped; empty `roles` and a system context are refused. **Module test**, the identity module engineer's, at I7 | T: B's context sees B's users; an active user of a listed role appears; a user context succeeds | |
| G2-151 | `getUserContexts`: own users of every status with role and status; an unknown id and another company's id are absent; no name, no address; 201 ids are refused. **Module test**, the identity module engineer's, at I7 | T: B's context sees B's user; 200 ids succeed | |
| G2-66 | After P6 the port is required: the API and the worker without a `platform.userAuthority` binding do not start, with one `FATAL` line naming it | T: with it, they start | P |
| G2-67 | Suspend, then reactivate, with the subscriber held: old access tokens are refused after the cache lifetime, old refresh tokens at once; a new sign-in works | L; T: a session made after reactivation | |
| G2-68 | Each CEO use case called directly with a PM context, a system context and a context with causation: `ForbiddenError`, nothing written. **Module test beside the source** (I), since gate files cannot import a module's internals | T: the CEO context; S | |

### 9.6 Users

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-70 | Create: `201`, `invited`, one role, `created_by`, `user_created`, `UserCreated` and `PasswordLinkRequested` with exactly the payload keys of §7.1 | S | |
| G2-71 | An address in use: `409 ADDRESS_IN_USE`, nothing written, for one in another company and for an active one in the same, any letter case; one held by an archived user of the same company: `409 ADDRESS_ARCHIVED` with that `userId`; held by an archived user of another company: `ADDRESS_IN_USE`. Two parallel creates give one `201` and one `409`; the statement log shows `ON CONFLICT … DO NOTHING` and no `23505` | T: after **cancelling a never-accepted invitation** the address is free; S | |
| G2-72 | Invalid fields: each field sentence of §6.4, allowlisted names only; unknown keys refused; the marker string is echoed nowhere | T | |
| G2-73 | List: order, pages and cursor as Phase 1 §5.5, archived users and cancelled invitations included; the repository cursor test | Phase 1 G1-64–G1-68 pattern | |
| G2-74 | Change role: the same role writes nothing; a change revokes all sessions, audits old and new role, emits both events | S | |
| G2-75 | Archive an active PM: status `deactivated`, `deactivated_at`; hash `NULL`, authenticator cleared, recovery codes revoked, challenge ended, link superseded, sessions revoked, address **still held** (`released_at NULL`), events; repeated, nothing; change role afterwards `409 USER_DEACTIVATED`; nothing outside `identity` changes. Cancelling an `invited` user never activated sets `released_at` | S | |
| G2-76 | **INV2-6.** The only active CEO cannot be demoted or deactivated, by self or with only an `invited` second CEO: `409 LAST_ACTIVE_CEO`, **from the use case, not the trigger** (the statement log shows no `UPDATE` of `users` or `user_roles`) | T: with a second active CEO it succeeds | |
| G2-77 | Resend: `202`, event and `user_invitation_requested`; not `invited`: `409 NOT_INVITED` even when over the limit | T; S | |
| G2-78 | Resend within 5 minutes, and the sixth in a day: `429 INVITATION_LIMIT` with the computed `Retry-After`; count, events and audit unchanged; a `resend-invitation` by the script counts in the same row | T: a second user; S | |
| G2-79 | `/me` returns the five fields of the caller | T | |

### 9.7 Links

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-80 | Reset request: the same `202` body for an unknown address, an active, `invited` and archived user and a suspended tenant; an event only where UC2-06 allows | S per case | |
| G2-81 | Reset limit: a second request within 5 minutes and a sixth in a day write no event; the `sign_in` and `invitation` rows are unaffected | S; T: after the time | |
| G2-82 | Send: one captured message with the right kind and address; the token stored only as hashes; a second send supersedes the first; a reset request for an `invited` user sends an `invitation` that lasts 72 hours | S | |
| G2-83 | The link is `<APP_ORIGIN>/set-password#token=…` whatever `Host`, `Origin` and `X-Forwarded-*` say on the requests that led to it | Captured at the transport, below the link builder | |
| G2-84 | No provider: one `INFO` line, no token row, delivered | S | |
| G2-85 | A failing or timed-out send writes nothing and keeps an earlier link; the retry sends a new one. The transport's error quotes the address and link in `message`, `name`, `code` and `cause`, and also throws a string, and rejects after the timeout: `last_error` holds only the fixed error, and there is no unhandled rejection | S | |
| G2-86 | **While a send is held**, deactivation, a reset by an earlier link, an address correction and a role change each answer within 1 second | L; T: none returns `503` | |
| G2-87 | The user deactivated, or the address changed, while the send is held: no token is written | L; S | |
| G2-88 | Set password: invitation activates the user (`password_set`); reset replaces the hash, revokes sessions (`password_reset_completed`) and clears the block; neither signs in; for a `ceo` or `pm` without an authenticator the answer carries `setupToken`, for one with it `204` and the authenticator is unchanged | S | |
| G2-89 | `INVALID_LINK`, one test each: malformed, unknown, **a real token with another company's id in front**, used, superseded, expired, a `two_factor` token, archived user, address changed since. No hasher call for the first seven, one for the last two. For the last two a **live token is inserted as the owner after the change**, so supersession is not the reason | T; S; hasher count | |
| G2-90 | Two parallel uses of one link: one `204`, one `INVALID_LINK` | S | |
| G2-91 | A suspended tenant's valid link: `403 TENANT_SUSPENDED`, the token still unused | T after reactivation | |
| G2-92 | A `PasswordLinkRequested` for a suspended company, through the real worker: no message, no token, the event handled (`active_only`) | T: after reactivation a new request sends; S | |
| G2-93 | A user who sets a password while an invitation send is held: no token is written | L; S | |
| G2-94 | Create, cancel, create for one address: the second create is `429 INVITATION_LIMIT` with nothing written | T: after the time; S | |
| G2-199 | An invitation left unused past its expiry (inserted so), then `resend-invitation`: a new link is sent and stored, the old one is superseded, and the delivery does not fail | S | |
| G2-98 | Five reset requests from a signed-out caller for an unregistered address: a CEO then creates a user with it (`201`) and, the `invitation` row aged, resends (`202`). A sixth reset request, sent **after** the user exists, writes no event. Before every reset request, the sixth included, the owner moves only `blocked_until` of the `reset` row into the past and leaves `window_started_at`, so the daily count and not the 5-minute hold refuses the sixth. The other way round, an address whose `invitation` allowance is used up still accepts a reset request | S; T: the same request for an `invited` user with `reset` allowance left writes the event | |

### 9.8 Tenant events

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-95 | Suspend and terminate, through the real worker: every live session of that company is revoked with the right reason, one entry, one event with the count; B's sessions stay | S | |
| G2-96 | Delivered twice, and with no live session: nothing more | S | |
| G2-97 | A late `TenantSuspended` after reactivation leaves a session created since | S; T: an older session ends | |

### 9.9 Script, provisioning and configuration

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-100 | `provision` with name and address on standard input: company, CEO `invited`, guard row, `ceoUserId`; events and audit as §7, §8 with `platformAdmin` | S | |
| G2-101 | `provision` with an address in use, a bad name, a bad address, two different addresses, or ended input: the §5.8 line and exit code, and **no company** | T; S: company count | |
| G2-102 | Running the same `provision` twice creates one company: the second answers `COMPANY_EXISTS`, exit 3, nothing written | S | |
| G2-103 | Each command of §5.8 succeeds and writes as stated, **every audit entry with `metadata.platformAdmin`** and its `operator`, `command` and, where taken, `reason`; `list-ceos` returns ids, statuses and the two times only | S | |
| G2-104 | Every refusal row of §5.8, one test each; and for `correct-address`, `resend-invitation`, `clear-block` and `deactivate-user`, `--company A --user <B's user>`: `NOT_FOUND` | T; S | |
| G2-105 | `create-first-ceo` twice in parallel: one `CEO_EXISTS` | S | |
| G2-106 | `correct-address` supersedes the old link and asks for a new one; the old link then gets `INVALID_LINK` | S | |
| G2-107 | `clear-block` lets the right password in at once, sets all four rows of the address and the user's `reentry` count to zero, and deletes no row; on an archived user, `USER_DEACTIVATED`, and the counters are unchanged | T: before it, `429` | |
| G2-108 | No name or address option exists: `--ceo-name x` and `--ceo-email x` are `USAGE_ERROR` and the values are not echoed | M; output scan | |
| G2-109 | Through `npm run -s` with piped input, the values reach the script and appear in neither stream | Output scan | P |
| G2-110 | At a terminal, in Replit's Shell: three prompts, typing hidden, `NOT_FOUND` exit 3; then `tenant provision` with an unknown plan: the same prompts, refused with exit 3, `history` clean (§5.8) | PM's record | Cmd |
| G2-111 | `APP_ORIGIN` missing, with a path, or plain `http` for another host: the API and the full-mode worker do not start and name the variable; frontend-only mode and the script start | T: a good value | P |
| G2-112 | After the upgrade of G2-03, before `create-first-ceo`: each route of §6.1 and tenant UC-06 and UC-07 answer as §5.10 says | M | |
| G2-113 | Each function of `admin.ts` that takes a context (all but `checkFirstCeoInput`) refuses a CEO's context and a system context without the script brand; each writing function also refuses a script context with no `platformAdmin` | T: a script-runtime context; S | |
| G2-114 | `identity/admin.ts` is imported by the two scripts only and re-exported nowhere (the extended G1-24) | T: the two scripts pass; planted fixtures are reported | |
| G2-115 | `create-recovery-ceo` with an active CEO present: a second, `invited` CEO; the first is untouched | S | |
| G2-116 | `deactivate-user`: the old CEO is archived and **keeps the address**; the new CEO can reactivate them with another address. On the only active CEO, with an `invited` recovery CEO, `LAST_ACTIVE_CEO` (`--replace`: G2-196) | T: once the second is `active`; S | |

### 9.10 Secrets and personal data (gate item 4, INV2-4, INV2-5)

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-120 | Every flow runs with marker passwords, names and addresses. Logs of API, worker and script contain none, no token, no cookie, no `$2` hash, no two-factor secret, code, recovery code or key, **errors included**: a refused constraint, a failed send (with the error of G2-85), a failed authority read | Capture hook; the hook is shown to work by a planted line | |
| G2-121 | The same search over `event_log`, `event_outbox` (payload and `last_error`) and `audit_entries` | SQL search, after the failed send of G2-85; positive control: `identity` tables do hold the addresses and names, and `authenticators` holds no plain secret | |
| G2-122 | No response holds a password, hash or refresh token; the access token appears only where a session is issued; a secret only in set-up and replacement, recovery codes only where made | Response scan | |
| G2-123 | A spawned API and worker: their whole output is clean | Scan | P |

### 9.11 Races, both orders

Order is forced with an owner-held lock or a latch, then repeated as 20 seeded interleavings. The link-token races are G2-192 and G2-193 (§9.12). Every case asserts **no `40P01`**, the stated answers and the final rows.

| ID | Race | Result in either order |
|---|---|---|
| G2-130 | Refresh × revoke-all | No live session or usable token |
| G2-131 | Refresh × deactivation | The same; the user is deactivated |
| G2-198 | `--replace` × the hostile CEO archiving a PM, and creating a CEO | Their act first: it stands, then the replacement happens. The script first: their request is `403`. Never the recovery CEO archived, no `40P01` |
| G2-132 | Refresh × password reset | The same; the new password signs in |
| G2-133 | Refresh × role change | The same; the new role at next sign-in |
| G2-134 | Refresh × tenant subscriber | No token usable after suspension |
| G2-135 | Sign-in × revoke-all, deactivation, reset | No session survives a revocation that committed after it, and a challenge made before it makes none; after deactivation or reset the old password gets `401`. One order is named: the owner holds the user row, **replaces the hash** and commits while a correct sign-in waits on the lock: `401`, no session and no challenge |
| G2-136 | **Two CEOs revoke each other** (UC2-05), both held after PS-10, lower id first in each order | Both `204`; every session of both revoked |
| G2-137 | Two CEOs deactivate, and demote, each other, both held after PS-10 | One `200`, one `403`; one active CEO remains |
| G2-138 | Two parallel self-actions of one CEO (revoke own sessions by UC2-04 and UC2-05), both held after PS-10 | No deadlock; both `204` |
| G2-139 | A second CEO demotes a CEO × that CEO's tenant UC-06, after PS-10 has passed | UC-06 locks first: `200`, then the demotion `200`. Demotion commits first: `403 FORBIDDEN`, configuration unchanged |
| G2-140 | The same with UC2-09 | Create locks first: `201`, then the demotion `200`. Demotion commits first: `403 FORBIDDEN`, no user |
| G2-141 | Refresh × sign-out | The session ends revoked; a token issued by the refresh is refused, whether the sign-out sent the old cookie or the new |
| G2-142 | Sign-in × role change, at each step | The role change commits first: the password step follows the new role, and a challenge made before it is `INVALID_CHALLENGE`. The second step first: its session is revoked |
| G2-143 | A user's own requests cannot hold off their deactivation: the owner holds session A's row; a refresh on A (it holds the user row and waits), then a CEO's deactivation of that user (a PM), then a refresh on their session B are started, and each is seen waiting | On release within 4 s: the first refresh `200`, the deactivation `200`, the second refresh `401`. It never answers while the row is held |

### 9.12 One company per instance, two-factor sign-in, archive and reactivation

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-152 | `provision` on an instance that holds a company, `active`, `suspended` and `terminated` in turn: `COMPANY_EXISTS`, exit 3, nothing written | T: an empty database; S | |
| G2-153 | Two `provision` runs at once on an empty instance (start from a rebuilt database): one succeeds, one `COMPANY_EXISTS`. With the first held before `COMMIT`, the second is **seen waiting** on the advisory lock, then counts the first's company; held past 5 s it exits 5 | L; one company | |
| G2-154 | The second-company setting against a test database: a second company is made | T: without it, `COMPANY_EXISTS` | |
| G2-155 | The setting against a database whose name the server reports as not ending in `_test`: `SECOND_COMPANY_NOT_ALLOWED`, with or without a company. **Module test** with a fake repository (the harness cannot connect to such a database) | T: `_test` name | |
| G2-156 | RFC 6238 Appendix B vectors for SHA-1 (8 digits, secret `12345678901234567890`): T = 59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000 give `94287082`, `07081804`, `14050471`, `89005924`, `69279037`, `65353130`, and the 6-digit code is the last six; RFC 4648 §10 base32 vectors. **Unit tests** beside the source | Exact values | |
| G2-157 | **Gate item 4.** A CEO, a PM and a worker with a right password get a challenge only: no session row, no cookie, no access or refresh token, no audit entry. A wrong password answers as for any account | T: the code makes the session; S | |
| G2-158 | The window: codes for the previous, current and next step are accepted, two steps away refused | T; clock | |
| G2-159 | **A code works once:** the same code again at sign-in, at a §4.12 action after sign-in and at sign-in after a §4.12 action is `CODE_INCORRECT`; two parallel uses give one success; a refused reuse adds no failure time | T: the next step; S | |
| G2-160 | Challenge: used once; expired after 5 minutes; a newer one leaves an older one usable; dead after a password reset, a role change, an archive, a two-factor reset, a replacement; another company's id in front. A suspended tenant's live challenge answers `403 TENANT_SUSPENDED` | `INVALID_CHALLENGE`; T; S | |
| G2-161 | **A password alone enrols nothing.** For each cause (§4.13: a PM promoted, a reset, an interrupted set-up) sign-in answers `set_up_by_email`, one link, no session; no route answers a secret without a set-up token | T: with the token; S | |
| G2-162 | A first invitation: one link sets the password, returns `setupToken`, set-up starts and confirms, session issued, ten recovery codes, `two_factor_enabled`. Start twice: the second secret replaces the first, only its code confirms. A token with a wrong password, another purpose, used or expired, and an already enrolled user: refused | T; S | |
| G2-163 | A password reset of an enrolled user leaves the authenticator; sign-in with the new password still asks for a code | T | |
| G2-164 | Limits: the 6th wrong code within 15 minutes is `TWO_FACTOR_LOCKED` even if right; with 30 failure times in the past 30 days (inserted) the same, though none is recent; a right code, a new challenge and a password reset change neither; older than 30 days they no longer count; a recovery code still works; only a two-factor reset or an archive clears | T; S; clock | |
| G2-165 | Twenty parallel wrong codes add at most five to the list | Row | |
| G2-166 | Wrong passwords at sign-in, set-up and replacement **never** add a code failure | Row; T: a wrong code does | |
| G2-167 | Recovery codes: each works once at sign-in and at replacement, is refused at §4.12, is dead after regeneration and reset; five wrong end the challenge; `recoveryCodesLeft` falls | T; S | |
| G2-168 | Replacing: needs password and a code or recovery code (a wrong or missing password is refused and nothing is stored); the old authenticator works until confirm; after it the old does not, the other sessions end, new recovery codes | T; S | |
| G2-169 | Reset: a CEO resets a PM (password and code required); a CEO target is `OPERATOR_ONLY`; the operator resets a CEO and refuses a PM (`NOT_A_CEO`); afterwards sessions are gone and sign-in asks for set-up | T; S | |
| G2-170 | **One factor per role.** A PM with an authenticator is made a worker: the secret and recovery codes stay stored; sign-in sends a code; the app's code and a recovery code are `CODE_INCORRECT` and unused; replace and regenerate are `403`; `me/two-factor` and `twoFactorEnabled` say not enabled. While a worker, `two-factor-keys` still lists them. Made a PM again: the same app signs in, no set-up link. A CEO's reset while a worker removes it, and promotion then asks for set-up | T; S | |
| G2-171 | Stored secrets: ciphertext differs for equal secrets, the box of one user does not open for another (copied by the owner: `500`, never set-up); an unknown key id is `500`; with a new first key, the next right code re-seals under it and `two-factor-keys` counts move | S; T: the right row | |
| G2-172 | `TWO_FACTOR_KEYS` missing, malformed, short, or with a repeated id: the API does not start and names the variable only; the worker and scripts start without it | T: a good value; output scan | P |
| G2-173 | **Gate item 5.** Reactivate an archived PM: `invited`, the same id, role as stated; then, one test each, the old password, old authenticator code, old recovery code, old access token, old refresh cookie, old set-password link and old challenge are all refused. The new link sets a new password and two-factor sign-in; `activated_at` is unchanged and the audit type is `password_set` | T: the new ones work; S | |
| G2-174 | **Every** reactivation needs password and code, a PM or worker at the same address and role included: `PASSWORD_REQUIRED`, `CODE_REQUIRED`, wrong ones refused, still archived. With both, the role and the address can change. An unknown or active target answers with no password work | T; S; hasher count | |
| G2-175 | Not reactivatable: active, `invited`, cancelled invitation, released address: `409 NOT_ARCHIVED`. A reactivated `invited` user archived again **keeps** the address | T: an archived one | |
| G2-176 | A reactivated `invited` CEO does not count for the last-CEO rule, is not in `listActiveUsers`, and is not an active CEO until the password is set | T; S | |
| G2-177 | Reactivation × archive, sign-in, role change, a second reactivation (both orders, held): one outcome each, no `40P01` | S | |
| G2-178 | The reactivation check: with neither Operational nor Inventory registered, `{ available: false }` for both; with fake providers, their answer; PM and worker `403`; no rate in logs, events or audit; no write | Log and row scan | |
| G2-179 | With `requireArchivedWork` or `requireArchivedEquipment` and no provider, start-up fails; without them it starts. **Platform and module tests** | T: a provider | |
| G2-180 | Archived address at `create-recovery-ceo` and `correct-address`: `ADDRESS_ARCHIVED`, nothing written | T: another address; S | |
| G2-181 | Audit and events of §7 and §8 for every two-factor and reactivation action, exact keys; none holds a secret, code or rate | S; scan | |

| G2-182 | Set-up password count: one start and four wrong codes, then a fifth start: no block, the `reentry` count is as before, `sign_in` untouched | Row; T: a wrong password stays counted | |
| G2-183 | The set-up link limit: a second `set_up_by_email` within 5 minutes and a sixth in a day answer the same and send nothing; the `sign_in`, `reset` rows are unaffected; `clear-block` and a two-factor reset each clear it, a reset of a user with no authenticator included | S; T: after the time | |
| G2-184 | A session made with a recovery code, the last one: replacement starts with the password alone and confirms; a wrong or missing password is refused; with `created_at` set back 16 minutes (owner, trigger off), `CODE_REQUIRED`; after a confirm the session needs a code. A session made with a code never has the right; refresh keeps it | T; S | |
| G2-185 | Replacement: the new secret's code for the step just used by the old one is accepted; a pending replacement over 1 hour old is refused | T; clock | |
| G2-186 | UC2-32 without password, without code: `PASSWORD_REQUIRED`, `CODE_REQUIRED`, codes unchanged | T; S | |
| G2-187 | The set-up link sent is `<APP_ORIGIN>/two-factor#token=…`, whatever the request headers say | Captured at the transport | |
| G2-188 | Reactivation clears again: a hash, authenticator and recovery codes planted as owner on the archived user are gone afterwards | S | |
| G2-189 | Reactivation over the `invitation` limit: `429 INVITATION_LIMIT`, still archived, nothing written | T: after the time; S | |
| G2-190 | **The 24-hour hold.** After a replacement started by the right, and after one started with a recovery code: each action of §4.12 is `403 RECOVERY_WAIT` with the right password and code; no password counted, no code spent. A replacement started with a code sets none. The hold is still there after an operator's reset and new set-up, a password reset, and an archive and reactivation. Replacing again with a code, and regenerating codes, still work | T: with `changes_held_until` set in the past (owner) the action succeeds; S | |
| G2-191 | `reset-two-factor --company A --user <B's user>`: `NOT_FOUND` | T; S | |
| G2-192 | **Races, links** (§9.11 rules). With a `reset` send held, and with a signed-out reset request delivered, a set-up token returned by set-password still works. With a set-up send held, set-password returns its token and both commit: no `23505`, no failed delivery | L; S | |
| G2-193 | **Races, superseded in between.** UC2-07 held between its first read and its lock while a newer password link is committed: `INVALID_LINK`, password, status and sessions unchanged, no `500`, for a worker and for a CEO. The same for UC2-30 with its token superseded by set-password: nothing confirmed | L; S | |
| G2-194 | UC2-29 and UC2-30 with a live `two_factor` token planted for an archived user, for an address the user no longer has, and for a role that no longer needs two-factor: `INVALID_LINK`, nothing stored or confirmed | T: an eligible user; S | |
| G2-195 | Address history: reactivation with a changed address and `correct-address` each add one row (actor, or `NULL` for the script); the same address in another case adds none; GetUser shows it, a PM gets `403`; `UPDATE` and `DELETE` are refused as app; no address is in audit, events or logs | T; S; scan | |
| G2-196 | `create-recovery-ceo --replace` on the only active CEO: in one unit an `invited` recovery CEO and the old one archived; the link makes the new one `active`. An address in use, an unknown, non-CEO or archived target: nothing changes. An `invited` target and one among several CEOs work too. With an `active` second hostile CEO found afterwards: `deactivate-user` on the unused recovery CEO, then `--replace` again with the same address. A failed send leaves the commit, and `resend-invitation` sends a link | T; S | |
| G2-197 | `users_last_active_ceo`: with a script-made `invited` CEO **committed earlier**, a raw unit that archives or demotes the last active CEO is still refused; the same unit that also inserts a CEO with `created_by` `NULL` commits (what the database rule alone allows); with `created_by` set it is refused | C | |

### 9.13 Workers' e-mailed codes (D-22) and archiving (D-23)

| ID | Test | Proof | Needs |
|---|---|---|---|
| G2-200 | A worker's right password: `200 { next: "email_code" }`; one `sign_in_code` message to their address with six digits; the subject lacks the code; the text holds the lifetime and both sentences of §4.15 (sign-in screen only; Forgot password), and no link, company name or person's name. The challenge row holds a box, not the code | S; captured message | |
| G2-201 | The code step: the right code makes the session; the same challenge again is `INVALID_CHALLENGE`; a wrong code is counted and the right one still works | T; S | |
| G2-202 | A code 10 minutes old (inserted so) is `CODE_EXPIRED`; asking again works and ends it; with `password_checked_at` 30 minutes old, asking again is `INVALID_CHALLENGE` and nothing is sent | T; S | |
| G2-203 | Guess limits: the 6th wrong code in 15 minutes, across two challenges, is `429` even if right; 30 failures in 30 days (inserted) the same; while over, sign-in and asking again send nothing; the first time: `two_factor_locked`, the event (`locked`) and the `WARN` line, once; a wrong password is still `401`; a password set by link, a CEO's reset (audited, for a worker who never had an app) and `clear-block` each let the worker in; 20 parallel wrong codes add at most five | T; S | |
| G2-204 | Send limits: a second send within a minute, the 6th in an hour and the 11th in a day (inserted), sign-ins and resends together, are `429 EMAIL_CODE_WAIT` with `Retry-After`; nothing is sent, the sign-in count is taken back and the code already held works. A wrong password over the limit is `401` | T; S; transport count | |
| G2-205 | Asking again: the replaced code is dead once the new one is sent; another live challenge of the same worker still works; an `app` challenge is `INVALID_CHALLENGE` and nothing is sent | T; S | |
| G2-206 | Failed sends: a refusal, a throw and a timeout at 10 seconds each answer `503 EMAIL_UNAVAILABLE`, make no session and call the transport once. After a refusal the hour and day records are as before and the minute spacing holds; after the others the send stays counted, and so does a refusal after 10 given back in 24 hours (inserted). A failed resend leaves the old code working | S; transport count | |
| G2-207 | No e-mail service: a worker's right password is `503 EMAIL_NOT_SET_UP`, with no challenge, session or counted send; a wrong one `401`; a CEO signs in as usual | T; S | |
| G2-208 | With one worker's send held: another worker signs in, and that worker's deactivation answers within 1 second; released, the first challenge is dead | L; S | |
| G2-209 | **What ends a code:** an archive; a password set by link; a role change; a reactivation; revoke-all by the worker's session and by a CEO, an expired code included; a two-factor reset of a worker who never had an app. After each, the code and asking again are `INVALID_CHALLENGE`. A CEO's revoke of a worker with no session audits count 0. A new sign-in ends none | T for each; S | |
| G2-210 | Method and role: a worker made a PM between the steps cannot finish with the code, and signs in by the app or set-up; an `email` challenge planted as owner for a CEO or PM, and an `app` one for a worker, are `INVALID_CHALLENGE`, at the code step and, for the `email` one, at asking again, which sends nothing | T; S | |
| G2-211 | The box of one challenge copied by the owner to another does not open (`500`); no code appears in a log, event, outbox row, audit entry or response, a failed send included | S; scan | |
| G2-212 | First sign-in: a worker's invitation link sets the password (`204`, no set-up token); sign-in sends the code; the code makes the session. The same after a reset link | S | |
| G2-213 | **D-23.** A worker and a PM are archived and reactivated, through the real worker process: no row of any module's table but Identity's is updated or deleted by either act or its events. Later phases add rows for their own records | Row comparison | P |
| G2-214 | The same right e-mailed code twice at once, both held on the user lock: one session; the other `INVALID_CHALLENGE` | L; S | |
| G2-215 | Two sign-ins of one worker at once, and two resends of one challenge at once: one message each time, the other `429 EMAIL_CODE_WAIT` | L; S; transport count | |
| G2-216 | With a resend's send held, the old code signs in; released, the resend answers `INVALID_CHALLENGE`, its challenge is ended and there is one session | L; S | |
| G2-217 | The code step × archive, role change and password set, both orders, held: the change first, `INVALID_CHALLENGE` and no session; the code first, a session that is then revoked. No `40P01` | L; S | |
| G2-218 | With a send held, revoke-all, an archive and a role change commit, one test each. Released as refused: `503`, the challenge stays ended, the count is given back or already cleared. A resend released as sent: `INVALID_CHALLENGE`. Never `500` | L; S | |
| G2-219 | The client disconnects during a send: after a refusal the count is given back and the challenge ended; after a sent resend the old challenge is ended. Nothing logs an error but Phase 0's one line for the refused send's `503` | L; S; log scan | |
| G2-220 | UC2-30 held after its password check while the user is made a worker: `INVALID_LINK`; no session, nothing confirmed | L; S | |
| G2-221 | A suspended and a terminated tenant: a worker's live challenge answers `403 TENANT_SUSPENDED` or `TENANT_TERMINATED` at the code step and at asking again; no session, nothing sent | T: active; S; transport count | |
| G2-222 | **The CEO's remedy.** With a worker's 10 sends, guess limit and 5 reset requests used up and their sign-in blocked: the CEO archives and reactivates; the invitation is sent; the link sets a new password; the worker signs in with a new code. The old password is `401` | S; captured messages | |
| G2-223 | **Platform test beside the source** (P3d), real threads: hash then compare, right and wrong, and `null`; a thread made to throw, exit or hang fails its job with `503` within 10 seconds, is replaced, and the next job works; no failure answers `true` | T: a right password | |
| G2-224 | **Platform tests** (P3d): no thread can start, and the API does not start; `PASSWORD_THREADS` 0, 5 and `two` are a `ConfigError` naming it, 1 and 4 start; a slow timing gives 20 places, a longer wait and the warning; the worker process and a script start no thread; a test process that starts only the pool exits by itself; the built bundle holds `password-worker.cjs` and uses it | T | P |
| G2-225 | A marker password sent through a failing thread appears in no log line or error; a thread's environment is empty; the thread file requires `node:worker_threads` and `bcryptjs` only | Output scan; T | P |
| G2-226 | A lock timeout on the count, a database fault at the read and a client disconnect after the turn is taken, each more times than there are threads: every turn is released and the next sign-ins work. Each try uses a separate address, to stay under the five-attempt block | T; S | |
| G2-227 | A waiting sign-in whose client disconnects leaves the queue: not counted, no password work, no error line, and its place is free | Row; hasher count; log scan | |
| G2-228 | With 199 accounts of a company created through the API in the last 24 hours (inserted so): one more is `201`, the next `429 ACCOUNT_LIMIT` with the computed `Retry-After`; accounts made by the script, by another company or longer ago do not count | T: after the oldest has aged; S: nothing written | |

### 9.14 Coverage

| Requirement | Rows |
|---|---|
| Roadmap gate: tokens never read B's users; refused refresh tokens; only the CEO changes a role | G2-60, G2-10; G2-41, G2-43, G2-63; G2-61, G2-65 |
| Roadmap gate: second factor, one use, password cannot enrol | G2-157, G2-159, G2-161, G2-164 |
| Roadmap gate: reactivated person keeps nothing | G2-173, G2-75 |
| Roadmap gate: second company refused | G2-152 – G2-155 |
| Roadmap gate: secrets never logged | G2-120 – G2-123 |
| D-22, INV2-11, INV2-14 | G2-157, G2-170, G2-200 – G2-212, G2-214 – G2-222 |
| D-23 | G2-75, G2-173, G2-213 |
| Password threads (OQ2-31) | G2-32 – G2-34, G2-223 – G2-227 |
| INV2-1 | G2-10, G2-60, G2-149, G2-150, G2-151 |
| Capabilities and script-only surfaces | G2-13, G2-14, G2-68, G2-113, G2-114, G2-145, G2-146 |
| Subscriber policy | G2-92, G2-93, G2-95 |
| INV2-2 | G2-09 |
| INV2-3 | G2-09, G2-71 |
| INV2-4, INV2-5 | G2-120 – G2-123, G2-108, G2-109 |
| §3.11 grants | G2-05, G2-06 |
| §3.12 rules | G2-07, G2-08 |
| §5.4 races | G2-130 – G2-143 |
| INV2-6 | G2-08, G2-76, G2-116, G2-137, G2-176, G2-196 – G2-198 |
| INV2-11 – INV2-13 | G2-157, G2-161; G2-159; G2-173 |
| INV2-7 | G2-130 – G2-135 |
| INV2-8 | G2-41 – G2-43, G2-89 |
| INV2-9 | G2-61, G2-62, G2-65, G2-144, G2-147, G2-148 |
| INV2-10 | G2-12 |
| §4.12, §4.13, §4.14 | G2-56 – G2-58; G2-156 – G2-172, G2-182 – G2-187, G2-190, G2-194; G2-173 – G2-180, G2-188, G2-189, G2-195 |
| Link tokens | G2-192, G2-193 |
| Events and audit | G2-181, G2-103 |
| Link limits and visibility | G2-35, G2-36, G2-78, G2-81, G2-94, G2-98, G2-199 |

## 10. PROTOTYPE DIFFERENCES

The frontend does not change in this phase (D-13). Track F meets these.

| Prototype | Backend | What Track F does |
|---|---|---|
| Sign-in is a click on a seeded user; no password | E-mail and password; no company is asked | A password form, a reset page and a `set-password` page reading the fragment (§5.6) |
| The signed-in address is kept in `localStorage` | Refresh cookie; the access token in memory | Refresh on load and on `TOKEN_EXPIRED`; one refresh at a time; handle `REFRESH_SUPERSEDED` |
| `User { id, name, email, roleIds[], companyId }`; short string ids | UUIDs; `displayName`; exactly one `role` | Map the fields; no multiple roles |
| Roles are records with names and permission keys, `Admin` among them, edited on the roles page | Three fixed staff roles (`ceo`, `pm`, `worker`); `client` is a portal role (Phase 6a); custom roles stored, never enforced (D-02) | The roles page has no API until the roles redesign |
| Checks compare role **names** | The `role` value | Compare values |
| `deleteUser` removes the record | Archive, not delete; a CEO can reactivate; a new account only after the archive has ended (Phase 9) | Replace delete with "Archive"; show status "Archived"; a reactivation screen with the check of §4.14 |
| `addUser` gives a usable user at once | `invited` until a password is set; needs an e-mail provider | Show the state and "resend invitation" |
| `updateUser` changes name and address freely | No route for either in this phase (§1.2) | Remove or disable those edits |
| Creating a CEO, changing a role or restoring a person is one click | `currentPassword` and `code` (§4.12) | A prompt on `PASSWORD_REQUIRED` / `CODE_REQUIRED` |
| Signing in is one step | CEO and PM: password then a code, or set-up by e-mail (§4.13) | A code screen, a `two-factor` page reading the fragment, set-up with the key (and a QR code if a library is approved), recovery codes shown once, an account page |
| A worker signs in with one click | Password, then a code by e-mail (§4.15) | A code screen with "send a new code" and the wait from `Retry-After`; screens for an expired code (`CODE_EXPIRED`), a wrong one, a failed or unavailable e-mail service, and "Sign in again" |
| The same address may repeat | One address, one company | Show `ADDRESS_IN_USE` |
| Worker display tags | Not authorisation; with worker profiles (Phase 3) | Nothing now |

## 11. COMMIT PLAN

**Before any job starts:** Phase 1 is merged into `backend` and the Phase 0 and Phase 1 specification amendments (§1.5) are written. `bcryptjs` 3.0.3 is installed at P1 under the owner's approval (D-21); nothing else is downloaded.

Every commit passes `npm run check`, `npm run build` and `npm test` on its own branch after its named merges. Implementers change no gate test. Migrations are generated after pulling `backend` and never hand-merged.

Each job searches the merged `backend` for the files its changes affect before its first commit, and reports a file it must change and may not.

**v0.8 to v0.8.2 (D-22) change these commits only:** P2, P3a, P3b, I1 to I8 and I10, with the gate. **v0.8.3 and v0.8.4 add P3d and change H3**; I4a, I4b, I5 and I6 call `deps.auth.passwords.withTurn` instead of owning a queue. P1, T1, H1, P3c, P4, P5, H2, T2, T3, I9, P6, T4 and I11 are as approved.

### 11.1 Jobs

| Job | Agent | Branch | Files it may change |
|---|---|---|---|
| P | `backend-platform-engineer` | `agent/backend-platform-engineer/phase-2-platform` | `server/platform/**` and its tests, `package.json`, lock file, `drizzle.config.ts`, `script/build.ts`, `.env.example` |
| H, G | `backend-test-engineer` | `agent/backend-test-engineer/phase-2-harness`, `…/phase-2-gate` | `server/tests/**` |
| I | `backend-module-engineer` (identity) | `agent/backend-module-engineer/phase-2-identity` | `server/modules/identity/**`, `server/scripts/identity.ts` and its tests, one line in `server/modules/registry.ts`, its migrations; at I9, the one assertion in `server/platform/process/entry-points.db.test.ts` |
| T | `backend-module-engineer` (tenant) | `agent/backend-module-engineer/phase-2-tenant` | `server/modules/tenant/**`, `server/scripts/tenant.ts` and the `tenant-*` tests beside it, its migration |

### 11.2 The order that keeps the earlier gates green

| Step | Commit | Contents and files | Why it stays green |
|---|---|---|---|
| 1 | P1 `platform: replace passport and session packages with bcryptjs` | PA2-07: `package.json` (the five packages and types out, `bcryptjs` in at exactly `3.0.3`, which ships its own type definitions, the `identity` npm script), lock file, the bundle list in `script/build.ts`, `identity` in `drizzle.config.ts`'s `schemaFilter`; record the measurement of §5.3 | Nothing imports the removed packages; the new script and schema have no files yet |
| 1 | P2 `platform: identity port and capability types` | The `platform.userAuthority` token as an **optional platform port**: a provider is allowed though nothing requires it, and unbound is not refused. `sid` optional in the claims schema and the signer; `getStatusAndVersion` optional on the status port; the `capabilities` field and the `auth` and `email` types on `ModuleDeps`, both optional; exports for the testing surface; **`optionalPorts` and `ports.find`** (PA2-10, G2-179). The `auth` type includes `runForSend`; the `email` type includes `sign_in_code` and the `refused` flag, which P3b implements (Phase 0 §4.11.3). The `planPorts` exception for the authority port names that one token; there is no general optional-provider flag | Additive |
| 2 | T1 `tenant: status with lifecycle version; script input; tests ready for identity` | The new method (a new repository method, if it adds one, joins the list in `tenant-repository.db.test.ts`, which pins them all); `io.stdin?` on `run`, not yet read and not yet passed by the wrapper; `createTenantAdmin` accepts `allowSecondCompany`, not yet read. In `server/scripts/tenant-api.db.test.ts`: an authority binding, `sid` in its tokens, `APP_ORIGIN` and `TWO_FACTOR_KEYS` in its `loadApiConfig` input, and "no statement was sent" narrowed to "no statement names the `tenant` schema" (the user check opens a unit). In `tenant-queries.db.test.ts` and `tenant-status.db.test.ts`: an authority binding, and the new method on the stub. **The replacements for the gate's direct UC-06 calls**, copied from the gate's assertions into `server/modules/tenant/configuration-use-case.db.test.ts` (Phase 1 §9.17). The narrowed assertion matches the quoted form Drizzle writes, `"tenant".`, as well as `tenant.`, with a positive control: a CEO's request is detected. In `server/modules/tenant/registration.db.test.ts`, "the registry equals `[tenantModule]`" becomes "contains `tenantModule`", or I9 cannot pass | All additive or weaker; the optional port accepts the bindings |
| 2 | H1 `tests: identity port stub, session claim, origin` | `probe-modules.ts`: an authority stub, added separately from the status stub, each only when no module provides that port. `g0-00-harness.test.ts:203` expects it. `sid` in `token-cases.ts`, `keys.ts`, `companies.ts`, and the claim list at `g0-31-35-tokens.test.ts:96`. `APP_ORIGIN` in every API and worker environment and `TWO_FACTOR_KEYS` in every API one, of `test-env.ts` and `config-cases.ts`, refusal cases included: several expect an exact list of variables, `g036worker` among them, and the worker requires it. **G1-03's second test** (`g1-01-10-schema.test.ts`) no longer pins the whole list of migrations after Phase 0's three: the five Phase 1 migrations come first, in that order, and later ones may follow; its check that no Phase 0 statement is repeated still covers every later file. `getStatusAndVersion` on every status binding: `probe-modules.ts`, `phase1/status-binding.ts`, `phase1/faulty-port.ts` (faults and counts both methods), `g0-00:201`, `g1-00-harness.test.ts:104`, `g1-73:126`. An authority binding in the controls of `g1-60` and `g1-77(f)` | Unused by the platform until step 3. With G1-03 narrowed, I2's and T2's migrations keep it green |
| 3 | P3a `platform: application origin, two-factor keys and authentication capability` | PA2-06 (**required** `APP_ORIGIN`, with P's own tests), PA2-11 (**required** `TWO_FACTOR_KEYS`, the box in `deps.auth`, the hardening and client-env lists, `LEDGER_TEST_SECOND_COMPANY` on the CLI allowlist) (`env.test.ts`, `start.test.ts` and `entry-points.db.test.ts` pin exact lists of variables), PA2-01 (with G2-14), `runForSend` included, with its platform test. The unit with no company shares its protections with `run()`; `deps.auth`'s contexts take the request (G2-146). `MAX_LIMIT` exported from the platform index, for `listActiveUsers` (§4.10). `index.test.ts` pins the platform's exports: each commit that exports adds its own | H1 and T1 set the variables |
| 3 | P3b `platform: e-mail delivery` | PA2-05, with the fixed delivery error, the `sign_in_code` message and `refused`, as P2 defines them (§4.15) | A new optional member |
| 3 | P3c `platform: script module view and hidden prompt` | PA2-08, PA2-09 (with the helper in `platform/config/` that gives the process's standard input, Phase 0 §4.11.6) | Additive |
| 3 | P3d `platform: password threads` (after P3a) | PA2-12: `deps.auth.passwords`, `password-worker.cjs`, its entry in `script/build.ts`, `PASSWORD_THREADS` in the loader and `.env.example`, the `passwordEngine` input, the platform tests (G2-223 to G2-225) | Adds a member nothing calls yet. Only a registry that declares `auth` starts threads |
| 3 | P4 `platform: cookie routes` | PA2-04, the duplicate-cookie rule included: the `origin` field and its enforcement, the `RegistryError`, and the three cookie functions (G2-145) | New paths only |
| 3 | P5 `platform: user authority check` | PA2-02, PA2-03: `sid` required, the PS-10 check, the checked `sid` made available to the route handler, the cache reads `getStatusAndVersion` (now required). An unbound port answers `500`. The wrapper for this port poisons the unit on a refusal by `lockAndConfirm`. PS-10 fails closed, and the unit refuses an unsettled `lockAndConfirm`; its own catch-and-return and unsettled-call tests (G2-147). `check`'s system context expires with its unit (the P5 half of G2-146). **P's own tests change in this commit:** every test that signs or sends a platform token gains an authority binding and `sid` (`stubTenantModule` and `withoutStatusLookup` included), and every status binding gains `getStatusAndVersion`. The test `what the status check sends to the server` in `tenant-status-check.db.test.ts`, which pins the exact statements (`[]` on a cache hit), is rewritten: the user check is a unit on every request. `entry-points.db.test.ts` runs the real registry, so no binding can be added: its tokens gain `sid` and its active-company case now asserts `500 INTERNAL_ERROR` (I9 makes it `401 UNAUTHENTICATED`, P6 restores the passing answer) | H1 and T1 are merged, and P's own tests change with the commit. The real registry has no provider until step 9; the one test that sends a token to it, `entry-points.db.test.ts`, changes here |
| 4 | I1 `identity: domain model` | §4 | New folder |
| 4 | I2 `identity: schema, grants and rules migrations` | §3 except §3.10; every `company_id` has its own key to `tenant.companies` (Phase 1 G1-76). Those keys are written in the custom migration, by name, as PA-04 and §3.10 do, because `identity` cannot import the tenant module's tables; G2-04 checks them. The module is **not** in the registry | New schema. H1 narrowed G1-03, so a later migration is allowed |
| 5 | H2 `tests: seeded users; the coming updated_by key` (after I2) | A `seedUser` fixture step (authenticators sealed under the test key); the Phase 1 token factories use the seeded user ids. `G1-04` leaves `configurations_updated_by_fkey` out of its comparison (G2-10 asserts it). Any raw write of an unknown `updated_by` in a gate file uses a seeded id. The gate's direct UC-06 calls that are expected to write (`g1-47-equivalence`, the control in `g1-40-46`) use a seeded user of that company, because T2's key arrives before H3 removes them | No key needs them yet |
| 6 | T2 `tenant: updated_by key` (after H2) | The custom migration of §3.10; T's own tests seed users. `server/modules/tenant/infrastructure/schema.db.test.ts` lists every constraint and every key of the `tenant` schema, so both lists gain `configurations_updated_by_fkey` | H2 is merged. H1 narrowed G1-03, so the new migration is allowed |
| 7 | I3 `identity: registration object, catalogues and repositories` | The registration object with its audit and event catalogues, which the unit runner checks every entry and event against, and the repositories | Not in the registry |
| 7 | I4a `identity: sign-in and sessions`, I4b `identity: two-factor sign-in`, I5 `identity: users`, I6 `identity: links and subscribers` | §5, each with its database tests. I4a: the password step (a worker's code made and sent), making a session, refresh, sign-out, revocation (live challenges included), the session cap. I4b: the second step for both methods, asking for a code again, set-up, replacement, regeneration, a CEO's reset and the limits. I5 includes archive, reactivation and the two port definitions. Each commit has its own database tests; the gate rows run once I10 is in | Module still unregistered |
| 7 | I7 `identity: admin and public surface` | `admin.ts` (§4.10), `index.ts` (the two optional port tokens, `requireArchivedWork`, `requireArchivedEquipment`), the port implementations (`getDisplayNames`, `listActiveUsers` and `getUserContexts` included, G2-149 to G2-151) | Not in the registry |
| 8 | H3 `tests: the second script, and provision supplies the first CEO` (after T1) | G1-24 rules (`phase1/boundary-rules.ts`, its fixtures), strict, by name: the scripts `tenant.ts` and `identity.ts` for the script runtime, the CLI environment and script imports; `tenant/admin.ts` imported by `tenant.ts` only; `identity/admin.ts` by those two scripts only; test files may import both `admin` files; the literal `tenant-cli` stays allowed in the tenant module and its script only. Phase 1 `provision` runs, spawned ones included, feed standard input with a distinct address each; their event and audit assertions count tenant types only; results may carry `ceoUserId` (`g1-13-18-provisioning.test.ts` compares the whole `provision` result, and the `ALLOWED` keys of `g1-58-output-hygiene.test.ts` gain it; both accept it before T3 sends it). The second-company setting and variable of Phase 1 §9.17. **Removes the gate's direct UC-06 calls** (`g1-40-46`, `g1-42-45-49-50`, `g1-47-equivalence`), naming for each the T1 test that replaces it, and adds G1-50's UC-06 case over HTTP (Phase 1 §9.17). A scanner rule: `password-worker.cjs` is the only JavaScript file under `server/platform/` or `server/modules/`, and it requires `node:worker_threads` and `bcryptjs` only. For that the scanner's walk must include `.js` and `.cjs`: `SOURCE_FILE` in `boundary-scanner.ts` reads only TypeScript | The new names have no importer yet; the input is ignored until T3 |
| 8 | T3 `tenant: provision creates the first CEO` (after I7, H3) | §4.8, and Phase 1 UC-01's one-company rule with its two repository methods (G2-152 to G2-155); T updates its own script tests (`tenant-cli.db.test.ts` compares the whole `provision` result, which gains `ceoUserId`) | H3 is merged |
| 9 | I8 `identity: API`, I9 `identity: registration`, then I10 `identity: script` | §6; routes, subscribers, capabilities and the registry line; `server/scripts/identity.ts`. I9 also changes the active-company assertion in `server/platform/process/entry-points.db.test.ts` from `500 INTERNAL_ERROR` to `401 UNAUTHENTICATED` | The real port is now in the real registry |
| 10 | P6 `platform: the authority port is required` (after I9) | Required in the API and the worker, listed after the status port so a missing status port is still the one named; the optional state is removed. In `entry-points.db.test.ts` the active-company case gets a seeded user and session and asserts `404 NOT_FOUND` again | P5 gave P's own tests their bindings, H1 and T1 the earlier controls theirs; I9 provides the real one |
| 10 | T4 `tenant: in-unit authority` (after I9) | See below. A refusing-fake module test (G2-148) | The requirement is met in the real registry and by the stubs elsewhere |
| — | `tests: Phase 2 gate`, several commits | §9, written in parallel from step 4 by groups | Compile-checked until I10 |
| 11 | I11 `identity: final verification` | All merged; the whole suite | — |

**T4: how UC-06 reaches the port.** A public function cannot: it closes over the repository only, and ports are handed to a module's factories. So `updateTenantConfiguration` **leaves the module's public surface** (only the router uses it). The `/tenant` router factory builds it with `deps.ports.get(userAuthorityPort)`, and the use case takes the port as a required argument, so no path changes the configuration without the check. `tenantModule` declares the port in `requiresPorts`. T moves the cases that called the public function (`server/scripts/tenant-plan-configuration.db.test.ts`, `tenant-api.db.test.ts`) into `server/modules/tenant/`, and updates `public-surface.test.ts` and `registration.db.test.ts`, which pins the registration's keys. The T1 tests only gain the port argument, a fake that confirms. The gate drives UC-06 over HTTP; the direct calls it cannot make that way are module tests, written at T1 before H3 removes the gate copies, because a gate file may import only a module's `index.ts` and the tenant `admin.ts`.

**The H1 stub** cannot see the token, so the factories use one fixed `sid` for each role. `check` answers that role, `active`, a live session and the lifecycle version `Number.MAX_SAFE_INTEGER` (`Infinity` would answer `500`); an unknown `sid` is not live; `lockAndConfirm` accepts the role in the context; the stub keeps no state.

### 11.3 Merge order and parallel work

**Merge order into `backend`:** P1, P2 → T1, H1 → P3a, P3b, P3c, P3d, P4, P5 → I1, I2 → H2 → T2 → I3, I4a, I4b, I5–I7 → H3 → T3 → I8–I10 → P6, T4 → gate → I11. Each step is merged before the next one that names it starts. Nothing is pushed or merged without the PM.

**Can run at the same time**, because no file is shared: P1/P2 with I1; T1 with H1; P3a–P4 with I1–I2 (P3d after P3a; I4a after P3d); I3–I7 with the gate tests and H3; T2 with I3, I4a, I4b, I5 and I6.

**Must not overlap:**
- `package.json`, the lock file, `drizzle.config.ts`, `script/build.ts`: P only.
- The migrations journal: I2, then T2. No two migration commits are generated in parallel.
- `server/tests/**`: the gate tests, H2 and H3 are separate branches that may run at the same time, and no two of them edit the same file.
- `server/platform/**`: P only, but for I9's one assertion in `entry-points.db.test.ts`, which is after P5 and before P6.
- `server/modules/registry.ts`: I9 only.

### 11.4 Documents to change

Done.

---

## 12. OPEN QUESTIONS

### For the owner

**Answered.** These shape the specification and are not asked again.

| Question | Answer |
|---|---|
| One company per address, and per installation (OQ2-01) | Each company has its own installation and database; an address is unique within it (D-18) |
| Someone who has left (OQ2-02) | The account is archived and holds its address; a CEO can reactivate it (D-19) |
| The e-mail service (OQ2-07) | Resend (D-57); switched on by the owner's key and sender |
| Erasing a former member of staff (OQ2-27) | Archive period set by the company, then an anonymous label; a real erase command for legal requests. May be built in Phase 9 (D-19) |
| `bcryptjs` (OQ2-43) | Yes, exactly 3.0.3 (D-21) |
| Rescuing a company that lost its CEO (OQ2-40) | Yes, by the operator (D-21) |
| Operator commands that free addresses (OQ2-41) | Removed (D-21; D-18 makes them unnecessary) |
| Asking the CEO again for CEO changes (OQ2-42) | Yes, password (D-21) and two-factor code (D-20) |
| Two-factor sign-in (OQ2-19) | In this phase, for CEOs and project managers (D-20) |
| A second step for site workers (D-22) | A one-time code by e-mail, not the app; CEOs and project managers cannot use it |

**New.** Approving this specification approves each recommendation.

| Question | Recommendation | If you reject our recommendation |
|---|---|---|
| **Is it acceptable that two-factor sign-in protects an account only once it has been set up?** (OQ2-51) Before that, whoever can read a person's e-mail can set their password and set up the second step themselves. The same is true just after a reset | Yes, with two habits: new starters set it up straight away, and the CEO or operator checks by phone or in person before resetting anyone's | Somebody would have to hand each person a one-time code by another route, at every first set-up and reset |
| **Will you agree a short written procedure for how the person running the system checks who is asking, before rescuing a company, resetting a CEO's two-factor sign-in or correcting an invited person's e-mail address?** (OQ2-52) | Yes. Claude, as project manager of the build, drafts it before first use and you agree it | These commands rest on the operator's judgement alone |

**What you should know.** No answer is needed.

- **Until the e-mail service is switched on (OQ2-07, D-57), nobody can set a password or sign in.**
- **Site workers cannot sign in without the e-mail service**, and at each sign-in they wait for an e-mail. If it stops one morning, those already signed in carry on and the others wait.
- **A worker's password reset and sign-in code go to the same mailbox, so whoever controls that mailbox can get in.** The code protects against a password that was guessed, reused or overheard.
- A project manager made a site worker signs in with e-mailed codes. Their authenticator is kept, unused, and works again if they are promoted back.
- **A CEO needs their password and a code from their app to change anyone's role.**
- **Someone who knows a site worker's password can stop them signing in**, by using up their codes and tries. If a worker says they keep being told to wait, someone else may know their password. A CEO can end this without the system operator: archive the worker, then reactivate them. They get a new link and set a new password, and keep their jobs and history.
- **Until Phase 9, someone flooding the sign-in page can make sign-in, and CEO actions that ask for a password, answer "busy" for as long as they keep it up.** People already signed in carry on working.
- Until a later stage of the build (Phase 9, and before any real company uses the system), someone who knows a person's e-mail address can stop them signing in, by entering wrong passwords. People already signed in are not affected.
- When a CEO restores a person at a new e-mail address, whoever reads that mailbox can act as that person. The system keeps a record of the change, which a CEO can see.
- If a CEO account has been taken over and it was the only CEO, then after the operator replaces it nobody at the company can sign in as CEO until the new link has been used.
- A CEO who replaces their authenticator using a recovery code cannot do these things for 24 hours: add or remove a CEO, change anyone's role, bring back someone who left, reset someone's two-factor sign-in, and, once built, make pay files.

### All questions

"Owner" marks a question listed above. The others are technical, for the PM. Questions the owner has answered are in the first table and not repeated.

| ID | Question | Recommendation and reason | Rejected | For |
|---|---|---|---|---|
| OQ2-03 | How are addresses compared? | Trimmed, lower-cased, printable ASCII only. JavaScript and PostgreSQL then agree on lower case, and look-alike addresses cannot be created | Unicode addresses with `lower()`, which depends on the database locale; case-sensitive addresses | PM |
| OQ2-04 | How is a user found before there is a company? | A small table holding only address, company and user (§3.3), and the company id inside every secret token. One query crosses companies, and Row Level Security later exempts one small table | The address on `users` (the cross-company read and the RLS exemption would cover the whole table); a `SECURITY DEFINER` function (banned, Phase 0 §4.10) | PM |
| OQ2-05 | How does a public route get a context and sign a token? | PA2-01: a narrow capability for the `identity` module only; scripts need none | Giving every module `createSystemContext` or the signing key | PM |
| OQ2-06 | How is the initial CEO created? | By the provisioning script in the provisioning transaction (§4.8). Atomic, and no personal data in an event. **This departs from the roadmap and the event document**, which name a `TenantProvisioned` subscriber | A subscriber reading details the script saved in a holding table (two homes for personal data, and a company can exist with no CEO); personal data in the event (forbidden) | PM, as a roadmap departure |
| OQ2-07 | Who creates and sends password links, and what happens with no provider? | A worker subscriber (§4.7). With no provider, nothing is created or sent, and **nobody can sign in outside the tests**. The service, Resend (D-57), must be switched on before the frontend switches to the backend. **Risk accepted:** the worker can insert tokens (§3.11) | Creating and sending in the API request (timing shows which addresses exist; no retry); printing a link from the script (forbidden); a file or console adapter (a live secret on disk) | PM; the provider's timing is answered (D-21) |
| OQ2-08 | How are refresh tokens kept? | `sessions` and `refresh_tokens`; revocation is a column, never a delete (D-05), and old rows let reuse be detected. The Auth document's "deleted on logout" is not followed | One table with deletes | PM |
| OQ2-09 | A rotated-out token is used again. Two tabs? | Always refused; within 10 seconds it is not treated as theft. The gate item "rotated-out tokens are refused" holds. A client that lost the response to a refresh signs in again | A grace period that accepts the old token (breaks the gate); revoking at once (signs users out when two tabs refresh together) | PM |
| OQ2-10 | How long can a session live? | 7 days without use, 30 days in all | No absolute limit (a stolen, regularly used session never ends) | PM |
| OQ2-11 | Phase 0 limits the cookie to the refresh route. How does logout get it? | Logout is under the refresh path (§4.6), so it works even when the access token has expired | Widening the path to `/api/v1/auth` (changes Phase 0's rule); logout by access token alone (fails once it expires) | PM |
| OQ2-12 | How is authority re-loaded without a dependency cycle? | A platform port that Identity implements: an uncached check on every request, and a locked re-check inside writes (§4.9) | Tenant importing Identity (a cycle); a cached check (a stale role on writes); copying roles into the tenant module by events | PM |
| OQ2-13 | Does a role change end sessions? | Yes. The person signs in again | Keeping them and changing the role at the next refresh | PM |
| OQ2-14 | What does "restore access" on `TenantReactivated` mean? | Signing in works again. Nothing is restored and there is no subscriber | Un-revoking sessions | PM |
| OQ2-15 | The 72-byte limit | Refuse over 72 bytes; NFC; no trimming | Hashing with SHA-256 before bcrypt (a custom scheme, outside D-14) | PM |
| OQ2-16 | How are guesses limited? | §4.5: five failures, 15 minutes, in PostgreSQL: per address at sign-in, per user for checks inside a session. Phase 9 closes the block an outsider can cause | In-process only (lost on restart); by client address (not available); permanent lock-out | PM |
| OQ2-17 | How is the hash kept from the worker? | A separate `credentials` table. Phase 0 §3.5 puts identity tables that both processes need in `ledger_runtime`; this one only the API needs | Column grants on `users` (one mistake in a later `GRANT SELECT` exposes it) | PM |
| OQ2-18 | One role per user, yet multi-role "without a schema migration" | A unique index that a later migration drops. No data moves | No database rule (two roles could appear by a defect) | PM |
| OQ2-20 | What does "custom roles stored" mean while the frontend is on mock data? | Tables only; no route or use case. Track F adds the writer | Routes now, with no caller and a redesign coming | PM |
| OQ2-21 | The `updated_by` foreign key | Add it, on `(company_id, updated_by)` (§3.10) | No key (a wrong id would go unnoticed) | PM |
| OQ2-22 | Do audit entries name people? | Ids and roles only. The audit log is permanent, and erasing a name later would be impossible | Names and addresses in entries | PM |
| OQ2-23 | How is the last CEO protected? | A per-company lock row, then a count of `active` CEOs (§4.3), with a trigger as a net | Locking the CEO rows themselves (rows that stop matching while a second request waits make the count unreliable); a use-case check alone | PM |
| OQ2-24 | How long does a link last? | Reset 1 hour (the Auth document); invitation 72 hours | One hour for invitations (a new starter would often miss it) | PM |
| OQ2-25 | Does a revoked session's access token keep working for up to 15 minutes? | No. The token carries `sid` and every request checks it, at the cost of one more column in the user read (that read itself is a unit of its own: §4.9). It changes Phase 0's claim set | Accepting the window (after a detected theft or a password reset, the thief keeps access) | PM |
| OQ2-26 | Sending a link needs an event the documents do not list | Add `PasswordLinkRequested`: user id and purpose only | Reusing `UserCreated` (a reset creates no user) | PM |
| OQ2-28 | Is `Origin` required on the cookie routes? | Yes on login, refresh and logout. A native app sends it itself | Accepting a missing header (weakens the cross-site check) | PM |
| OQ2-29 | How many live sessions may one user have? | 20; the one least recently refreshed ends at the next sign-in. It bounds revocation work | No cap | PM |
| OQ2-30 | How often may a reset be asked for? | Once in 5 minutes and five times a day per address. Requests from signed-out people and invitations by a CEO or the script are counted apart, with the same limits, so a stranger cannot stop an invitation. **Costs:** anyone who knows an address can use up its five reset requests, which also stops the reset that would clear a sign-in block (`clear-block` remains); an address can be sent up to ten password links in a day, and five set-up links | No limit (an inbox can be flooded) | PM |
| OQ2-31 | The password queue and where the work runs | In the platform's `worker_threads`, 2 by default, queue sized from a start-up timing: at least 20 places, about 10 seconds for the last (§5.3). Decided by the PM on P1's measurement | One at a time on the main thread (holds every request about 100 ms at a time; 8 waiting could not meet 3 seconds); a native package (none is approved) | PM |
| OQ2-32 | Do Phase 1's `--name`, `--operator` and `--reason` move to standard input too? | No. They are business data, the operator's own name, or free text the operator chooses. Note the sole-trader case | Moving all three now | PM |
| OQ2-33 | Where do the user routes live? | `/api/v1/auth/users`, inside Identity's one documented namespace | A new `/api/v1/users` namespace | PM |
| OQ2-34 | The documented 10 requests a minute on auth routes | Not met as written (§6.4). Sign-in has the throttle and queue; the reset request has the per-address limit and a process bucket of 30 a minute. No per-client limit until Phase 9 | 10 a minute for the whole process (honest users would lock each other out); no limit on reset requests (a flood of rows and work) | PM |
| OQ2-35 | Plain or keyed hash for attempt counters? | Plain (§3.9) | A new secret; reusing a signing key | PM |
| OQ2-36 | What does a successful check do to the count? | Takes back its own attempt only; what clears a count is in §4.5 | Setting it to zero (a success by the owner hands a guesser a fresh allowance) | PM |
| OQ2-37 | When is a link's token written? | After the send, in the same unit (§5.6). No platform change and no row lock during the send | Write and commit first, then send outside any unit (needs a new kind of subscriber in the platform; take this if a timeout check fails); supersede before sending (user requests time out behind it) | PM |
| OQ2-38 | What does a CEO's resend over the limit answer? | `429 INVITATION_LIMIT` (UC2-14) | Reusing `TOO_MANY_ATTEMPTS` (its `Retry-After` and meaning are the sign-in block's) | PM |
| OQ2-39 | The role changes while a sign-in or set-password is between its read and its lock | Run the unit once more with a context for the new role, so the audit entry records it; a second change answers `503` (§4.5) | Recording the old role; refusing the sign-in | PM |
| OQ2-44 | How is the one-company rule made safe against two runs, and how do tests get round it? | An advisory lock then a count (Phase 1 UC-01); an environment variable honoured only against a `_test` database | A row lock (the table may be empty); `LOCK TABLE` (no privilege); a unique index on a constant (would stop two-company tests, and needs a migration that fails on a development database holding two) | PM |
| OQ2-45 | Code limits | 5 in 15 minutes and 30 in 30 days, per user, cleared only by a two-factor reset or an archive (§4.13) | A count that restarts on success or password reset (gives a guesser fresh allowances); five per 15 minutes alone (about 14,400 guesses, some 4% a month) | PM |
| OQ2-46 | Replacing the two-factor key | Add first, re-seal on use, count by id; reset everyone if it may have leaked (§5.11) | A script that re-seals everything (puts the key into the script environment) | PM |
| OQ2-47 | May a recovery code satisfy §4.12? | No | Yes (a paper code could then make a CEO account) | PM |
| OQ2-48 | What status does a reactivated account have? | `invited` until the new password is set | `active` with no password (counts as an active CEO who cannot sign in, and is offered for new work) | PM |
| OQ2-49 | How does Identity ask later modules what a person held? | Two optional ports, made required by a factory option (§4.14) | Importing them (a cycle); copying their data by events | PM |
| OQ2-50 | A PM made a worker: which second step? | By role: the e-mailed code. The authenticator stays stored and unused (the PM's ruling under D-22) | Keep asking for the app (the owner's rule is by role); remove it on demotion (opens a way round the reset's password and code) | PM |
| OQ2-51 | Mailbox trust before set-up | Accept (see above) | A second channel for set-up | **Owner** |
| OQ2-52 | The operator's identity check | A written procedure | None | **Owner** |
| OQ2-53 | How many accounts may one company create in a day? | 200 in any 24 hours, through the API | No limit (a stolen CEO session could flood inboxes and tables); a smaller number (a large company moving in would wait days) | PM |
| OQ2-54 | May a request that is already running finish after its session ends? | Yes. The unit confirms the role and the account again, not the session; the request ends within seconds, and an archive or a change of role does stop it. One exception: replacing the authenticator goes on with its own session, so it stops if that has ended | Carrying the session in every execution context, checked in every unit (a platform contract for a window of seconds) | PM |
