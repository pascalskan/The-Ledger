# PHASE 2 — IDENTITY MODULE

Version: 0.2 — sections 1 to 8 and the open questions. Sections 9 to 11 are not yet written. PM review of 0.1 (35aa11f): accepted, with nine points applied here; the PM accepts every recommendation marked PM up to OQ2-26.
Status: DRAFT, for PM review. Nothing here is approved.
Author: `backend-architect`
Branch: `agent/backend-architect/phase-2-spec` (from `backend` @ 07afda8)

Every choice the sources do not settle is a recommendation in §12, numbered `OQ2-nn`. The text describes the recommended choice.

Read these first, because they are departures or gaps that change what the owner gets:

1. **Until an e-mail provider is chosen, nobody can set a first password.** So nobody can sign in outside the tests. The frontend stays on mock data (D-13), so no user is waiting for it in this phase (OQ2-07).
2. **One e-mail address signs in to one company** (OQ2-01).
3. **The initial CEO is created by the provisioning script, not by a `TenantProvisioned` subscriber** as the roadmap says (OQ2-06).

---

## 1. SCOPE

### 1.1 Included

| ID | Roadmap item or decision | Delivered as |
|---|---|---|
| S2-01 | `identity` schema: users, user roles (D-02), refresh tokens, password reset tokens | §3 |
| S2-02 | Custom roles stored but not enforced (D-02) | Two tables with no writer and no route in this phase (§3.8, OQ2-20) |
| S2-03 | The initial CEO of a company | Created by the provisioning script in the provisioning transaction; a second script command does the same for companies provisioned in Phase 1 (§4.8) |
| S2-04 | `TenantSuspended` and `TenantTerminated` revoke all sessions | Two subscribers, and a check at refresh that does not depend on them (§4.6) |
| S2-05 | Login with a tenant-active check; 15-minute access token; rotating refresh token in an HTTP-only cookie, 7 days | §4.5, §4.6 |
| S2-06 | Refresh, logout, revoke all sessions, password reset | §4.6, §4.7 |
| S2-07 | Passwords: at least 12 characters, bcrypt cost 12 | §4.4 |
| S2-08 | `requireRole`, and `UserContext` for all modules | §4.9, §4.10 |
| S2-09 | Events `UserCreated`, `UserRoleChanged`, `UserDeactivated`, `SessionStarted`, `SessionRevoked`; audit entries for role changes, deactivations and session revocations | §7, §8 |
| S2-10 | User management by the CEO: create a user, read one, list, change role, deactivate | §5, §6. The gate items "expects 404" and "only the CEO can change a role" need these |
| S2-11 | An e-mail delivery port, with no provider behind it | §4.7 |
| S2-12 | Removal of `passport`, `passport-local`, `express-session`, `memorystore`, `connect-pg-simple` and their `@types` packages | §1.5 (PA2-07) |

### 1.2 Excluded

| Not in Phase 2 | Where it belongs | Why |
|---|---|---|
| Portal accounts, portal login and portal tokens | Phase 6a | BACKEND_AUTH_ARCHITECTURE.md, Client Portal Authentication |
| Multi-factor authentication | Future | Two reserved columns only (§3.4) |
| Editing or enforcing custom roles and permission keys; any change to what a PM sees | Roles redesign | D-02 |
| Reactivating a deactivated user | Not in v1 (OQ2-02) | A new user is created instead |
| A signed-in user changing their own password or e-mail address | Later | Not on the roadmap. Password reset covers a password change. The script can correct the address of a user who has never signed in |
| An e-mail provider | A later phase; the owner's choice | No new outside service |
| Rate limits by client address | Phase 9 | Phase 0 §4.10: `trust proxy` stays `false` |
| Any frontend change | Track F | D-13 |
| Display tags and profile labels (Owner, Supervisor, Driver) | With worker profiles, Phase 3 | D-02: not authorisation |

### 1.3 Roadmap gate (to be proven in §9)

1. A token for Company A can never read Company B's users (expects `404`).
2. Expired, revoked and rotated-out refresh tokens are refused.
3. Only the CEO can change a role.
4. Passwords and tokens never appear in logs.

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
| Lifecycle subscribers declare `tenantStatusPolicy: 'any'`; every other subscriber declares `active_only` | Phase 1 §4.6, §5.8 | §4.6, §4.7; §7 |
| Subscribers revoke or restore sessions | Phase 1 §4.6 | §4.6 (nothing is restored, OQ2-14) |
| Subscribers must not depend on event order; `lifecycleVersion` orders lifecycle events | Phase 1 §7.3 | §4.6 |
| The subscriber for the initial CEO keys on `companyId` | Phase 1 §7.3 | §4.8: there is no subscriber; the database allows one first CEO (OQ2-06) |
| Decide how the initial CEO is identified, with no personal data in an event | Phase 1 §4.6, OQ1-06 | §4.8 |
| `tenant.configurations.updated_by` gets its foreign key, or a stated reason | Phase 1 §3.4, §4.6 | §3.10 |
| `ledger_worker` writes nothing to tenant tables; subscribers read through `getTenantContext` | Phase 1 §3.5 | §3.11 |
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
| PA2-01 | A capability for authentication, given only to the `identity` module and to scripts: (a) open a unit with no company, for the sign-in lookup (§3.3) and the attempt counter (§3.9); (b) create a context for a company id, as a system actor, for a public route; (c) create a context for a user whose password or token has just been verified; (d) sign a platform access token | OQ1-12, OQ2-05 |
| PA2-02 | A platform port `platform.userAuthority`, implemented by Identity. PS-10 reads the user's status and role, whether the session is live and its lifecycle version, on every authenticated `/api/v1` request. The platform token gains a session id claim, `sid` (a change to Phase 0 §4.3) | §4.9, OQ2-25 |
| PA2-03 | The same port's second method, for use inside a module's own unit: lock the acting user's row and confirm status and role | §4.9 |
| PA2-04 | Public routes under `/api/v1/auth` that read one cookie and set it, with an `Origin` check against a configured origin | §4.6 |
| PA2-05 | A platform e-mail delivery port with a "no provider" implementation | §4.7 |
| PA2-06 | Configuration variables for the above, named in §5.9: `APP_ORIGIN` is read by the loaders and used only inside the platform, by the `Origin` check (PA2-04) and the link builder (PA2-05) | Phase 0 rule 13 |
| PA2-07 | Remove the five packages and their types; add `bcryptjs` | D-14 |
| PA2-08 | The script runtime can give a script a view of its unit bound to a listed module. Today only a module's factories receive `adopt`, and a script runtime calls none, so Identity's writes in the tenant script's unit would be refused as another module's | §4.8 |

Changes to the tenant module, built by the module engineer: the foreign key on `updated_by` (§3.10); UC-06 calls PA2-03; `provision` **requires** the first CEO's name and address (§4.8). The Phase 1 specification needs an amendment for these three.

A fourth change to Phase 1: its status port returns the company's `lifecycleVersion` with the status (§4.9). The Phase 1 specification amendment covers all four.

**Before PA2-07 is finished**, measure `bcryptjs` (§5.3).

**Effect on the earlier tests.**
- Phase 0 and Phase 1 gate tests sign platform tokens for users and sessions that do not exist, and without a `sid`. PA2-02 breaks them. The test engineer first adds a stub binding of `platform.userAuthority` for the harness that has no identity module, as job D0 did for the tenant status port (Phase 1 §5.6 item 7), and a `seedUser` fixture that also creates a session.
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

### 2.2 Architecture

| Source | Used for |
|---|---|
| BACKEND_AUTH_ARCHITECTURE.md, all of it | Authentication flow, token claims and storage, roles, session security, password reset |
| BACKEND_DOMAIN_ARCHITECTURE.md, Identity & Access Context | What the module owns and its events |
| BACKEND_DATA_ARCHITECTURE.md, aggregates and sources of truth | Schema and ownership |
| BACKEND_SERVICE_ARCHITECTURE.md, Module 2 | Public functions. `authenticateUser(email, password, companyId)` differs from the Auth document, which has no company at login (OQ2-01) |
| BACKEND_EVENT_ARCHITECTURE.md, Identity events and Subscriber Registry | Events consumed and produced |
| BACKEND_API_ARCHITECTURE.md, namespaces, rate limits, security standards | `/api/v1/auth/`, 10 requests a minute on auth routes, CSRF |
| BACKEND_MULTITENANCY_ARCHITECTURE.md, provisioning and lifecycle | The initial CEO; revocation on suspension |
| BACKEND_OBSERVABILITY_ARCHITECTURE.md | What is never logged |
| Phase 0 specification §3.5, §4, §5 | Database roles, contexts, ports, Unit of Work, events, pipeline |
| Phase 1 specification §3, §4.5, §4.6, §5.6, §5.8, §7 | Tenant status, `getTenantContext`, subscriber policy, `updated_by` |

### 2.3 Code read

| Code | What it shows |
|---|---|
| `server/platform/` on `backend` | `PublicRoute` handlers receive no context; `ModuleDeps` carries no key and no pool; token claims are `sub`, `company_id`, `role`, `email` |
| `server/modules/tenant/` on `agent/backend-module-engineer/phase-1-tenant` | `getTenantContext(uow)`; UC-06 checks the role from the context |
| `client/src/types/auth.ts`, `client/src/lib/mockData.ts`, `client/src/pages/auth.tsx` | A user has a name, an e-mail address, several role ids and one company; roles carry permission keys; the login screen asks for no company and no password |

---

## 3. DATA MODEL

### 3.1 Conventions

Phase 0 §3.1 and Phase 1 §3.1 apply: schema `identity`, explicit constraint names, the forbidden-character class, `timestamptz`, no hard deletes, database rules as triggers. In addition:

- Every table with tenant data has `company_id uuid NOT NULL REFERENCES tenant.companies(company_id) ON DELETE RESTRICT`. The exception is `identity.sign_in_attempts` (§3.9), which holds no tenant data.
- A child of a user references `(company_id, user_id)` on `identity.users`, so a row can never point at a user of another company.
- Every key is a `uuid` from `gen_random_uuid()` unless stated.
- A token or password is never stored as itself. Only a hash is stored.
- Nothing here prevents erasing a former user's name and address later (§12, OQ2-27).
- `*_by` columns are filled only from a `user` actor (Phase 0 §4.10).

### 3.2 T2-1 `identity.users`

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `user_id` | `uuid` | no | `gen_random_uuid()` | **Primary key**; also `UNIQUE (company_id, user_id)` | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `display_name` | `text` | no | — | 1–200 characters, trimmed, no forbidden characters | yes |
| `status` | `text` | no | `'invited'` | `CHECK (status IN ('invited','active','deactivated'))` | §4.2 |
| `created_by` | `uuid` | yes | — | `NULL` when the script created the user. `(company_id, created_by)` references this table | never |
| `created_at` | `timestamptz` | no | `now()` | — | never |
| `activated_at` | `timestamptz` | yes | — | Set once, when the first password is set | once |
| `deactivated_at` | `timestamptz` | yes | — | `CHECK ((status = 'deactivated') = (deactivated_at IS NOT NULL))` | once |
| `updated_at` | `timestamptz` | no | `now()` | — | yes |

Index: `(company_id, created_at, user_id)` for the user list.

The e-mail address is **not** a column here (§3.3).

### 3.3 T2-2 `identity.sign_in_addresses`

The only home of a user's e-mail address, and the only table read without a company. It holds what is needed to find the user and nothing else (OQ2-04).

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `user_id` | `uuid` | no | — | **Primary key**; `(company_id, user_id)` references `identity.users` | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `email` | `text` | no | — | ≤ 254; printable ASCII; lower case: `CHECK (email ~ '^[!-~]+$' AND email = lower(email COLLATE "C"))`, plus the e-mail shape check of Phase 1 §3.4 | only while the user is `invited` |
| `released_at` | `timestamptz` | yes | — | Set when the user is deactivated; never cleared | once |

Unique index `sign_in_addresses_email_key` on `(email) WHERE released_at IS NULL`: one address signs in to one company at a time, and deactivation frees it.

**The cross-company read** is one query: `SELECT company_id, user_id … WHERE email = $1 AND released_at IS NULL`. It and the counter in `sign_in_attempts` (§3.9) are the only statements in the module without `tenantWhere`. Phase 9's Row Level Security leaves these two tables out by design; every other table gets a company policy.

### 3.4 T2-3 `identity.credentials`

Kept apart from `users` so that the worker has no privilege at all on password hashes (OQ2-17).

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `user_id` | `uuid` | no | — | **Primary key**; `(company_id, user_id)` references `identity.users` | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `password_hash` | `text` | no | — | bcrypt, cost 12: `CHECK (password_hash ~ '^\$2[aby]\$12\$[./A-Za-z0-9]{53}$')` | on reset |
| `password_set_at` | `timestamptz` | no | — | — | on reset |
| `mfa_enabled` | `boolean` | no | `false` | Reserved: `CHECK (mfa_enabled = false)` until MFA is built | no |
| `mfa_secret` | `text` | yes | — | Reserved: `CHECK (mfa_secret IS NULL)` | no |

A user who is `invited` has no row.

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
| `revoked_at` | `timestamptz` | yes | — | — | once |
| `revoke_reason` | `text` | yes | — | `logout`, `revoke_all`, `password_reset`, `role_changed`, `deactivated`, `tenant_suspended`, `tenant_terminated`, `token_reuse`, `session_limit`. Set with `revoked_at` | once |

Index: `(company_id, user_id) WHERE revoked_at IS NULL`.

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

One table for the first password and for a reset. Both are a single-use link that lets its holder set a password.

| Column | Type | Null | Default | Rules | Changes |
|---|---|---|---|---|---|
| `token_id` | `uuid` | no | `gen_random_uuid()` | **Primary key** | never |
| `company_id` | `uuid` | no | — | FK to `tenant.companies` | never |
| `user_id` | `uuid` | no | — | `(company_id, user_id)` references `identity.users` | never |
| `purpose` | `text` | no | — | `CHECK (purpose IN ('invitation','reset'))` | never |
| `token_hash` | `bytea` | no | — | SHA-256; 32 bytes; `UNIQUE` | never |
| `address_hash` | `bytea` | no | — | SHA-256 of the address the link was sent to. Setting a password is refused unless it matches the user's current address | never |
| `created_at` | `timestamptz` | no | `now()` | — | never |
| `expires_at` | `timestamptz` | no | — | Invitation: 72 hours. Reset: 1 hour (the Auth document) (OQ2-24) | never |
| `used_at` | `timestamptz` | yes | — | — | once |
| `superseded_at` | `timestamptz` | yes | — | Set when a newer token is issued for the user | once |

At most one live token per user: unique index `(user_id) WHERE used_at IS NULL AND superseded_at IS NULL`.

### 3.8 T2-8 `identity.custom_roles` and T2-9 `identity.user_custom_roles`

Stored so nothing is lost (D-02). Nothing reads them for authority. Phase 2 has no route and no use case that writes them (OQ2-20).

| Table | Columns |
|---|---|
| `custom_roles` | `custom_role_id` (PK; also `UNIQUE (company_id, custom_role_id)`), `company_id` (FK), `name` (1–100, trimmed), `description` (≤ 500, nullable), `permission_keys text[]` (default empty; each `^[a-z][a-z_]{1,49}$`), `created_at`, `updated_at`, `archived_at` (nullable) |
| `user_custom_roles` | `company_id` (FK), `user_id`, `custom_role_id`, `assigned_at`, `removed_at` (nullable). Both pairs are composite foreign keys with `company_id`. Unique `(user_id, custom_role_id) WHERE removed_at IS NULL` |

The roles redesign can replace both tables without touching `user_roles`.

### 3.9 T2-10 `identity.sign_in_attempts` and T2-11 `identity.company_guards`

`sign_in_attempts` counts sign-in attempts and reset requests for an address, whether or not it belongs to anyone (§4.5, §5.6). It has no `company_id`, because an unknown address has no company.

| Column | Type | Rules |
|---|---|---|
| `address_hash` | `bytea` | SHA-256 of the normalised address. The address itself is not stored |
| `purpose` | `text` | `sign_in` or `reset`; **primary key** `(address_hash, purpose)`, so the two limits never use up each other's attempts |
| `failure_count` | `integer` | ≥ 0 |
| `window_started_at` | `timestamptz` | — |
| `blocked_until` | `timestamptz`, nullable | — |

**The hashes can be guessed:** anyone who can read the table can test whether a given address is in it. Only `ledger_app` and the owner can, and `ledger_app` already reads every user's address in clear. What the table adds is addresses that somebody typed and that have no account. A keyed hash would need a new secret, and reusing a signing key would be wrong, so the plain hash is kept (OQ2-35).

`company_guards` holds one row per company that has users: `company_id uuid` (primary key, FK) and `locked_at timestamptz`. It exists to be locked (§4.3).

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

| Table | `ledger_runtime` (API and worker) | `ledger_app` only (API and script) |
|---|---|---|
| `users` | `SELECT` | `INSERT (user_id, company_id, display_name, created_by)`; `UPDATE (display_name, status, activated_at, deactivated_at, updated_at)` |
| `sign_in_addresses` | `SELECT` | `INSERT (user_id, company_id, email)`; `UPDATE (email, released_at)` |
| `credentials` | **nothing** | `SELECT`; `INSERT (user_id, company_id, password_hash, password_set_at)`; `UPDATE (password_hash, password_set_at)` |
| `user_roles` | `SELECT` | `INSERT (company_id, user_id, role)`; `UPDATE (role, updated_at)` |
| `sessions` | `SELECT`; `UPDATE (revoked_at, revoke_reason)` | `INSERT (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)` |
| `refresh_tokens` | nothing | `SELECT`; `INSERT (company_id, session_id, token_hash, expires_at)`; `UPDATE (rotated_at)` |
| `password_tokens` | `SELECT` (every column but `token_hash`); `INSERT (company_id, user_id, purpose, token_hash, address_hash, expires_at)`; `UPDATE (superseded_at)` | `SELECT`; `UPDATE (used_at)` |
| `custom_roles`, `user_custom_roles` | nothing | `SELECT` |
| `sign_in_attempts` | nothing | `SELECT`; `INSERT`; `UPDATE` |
| `company_guards` | nothing | `SELECT`; `INSERT (company_id)`; `UPDATE (locked_at)` |

**Who can read a password hash:** `ledger_app`, because the API verifies passwords, and the owner. **The worker cannot**: it has no privilege on `credentials`, so a defect in a subscriber cannot read or change a hash. The script shares `ledger_app` (Phase 1 OQ1-10) and no script command reads a hash.

**What the worker can still do.** It inserts password tokens (§4.7). Whoever controls the worker could therefore issue a link for any user and set that user's password through the API. It cannot do so by reading anything. This is stated, not solved (OQ2-07).

### 3.12 Database rules

Triggers as in Phase 1 §3.6, not `SECURITY DEFINER`, with no `set_config`, and with `EXECUTE` revoked from `PUBLIC`:

- No `DELETE` and no `TRUNCATE` on any `identity` table except `sign_in_attempts`, which holds counters and not records. No runtime role has either privilege there; Phase 9's maintenance job trims it.
- A column marked "never" in §3 cannot change.
- A column marked "once" goes from `NULL` to a value and never back.
- `users`: only the transitions of §4.2; a `deactivated` row cannot change.
- `sign_in_addresses`: `email` changes only while the user is `invited`.
- A deferred constraint trigger refuses a commit that removes a company's last active CEO (§4.3).

---

## 4. DOMAIN MODEL

### 4.1 Aggregates and value objects

| Aggregate | Tables | Invariants it holds |
|---|---|---|
| **User** | `users`, `user_roles`, `sign_in_addresses`, `credentials` | One role; status lifecycle; one address; a password exists exactly when the user has been activated |
| **Session** | `sessions`, `refresh_tokens` | One live token; rotation; revocation is final |
| **PasswordToken** | `password_tokens` | Single use; one live per user; expiry |
| **CustomRole** | `custom_roles`, `user_custom_roles` | Data only |

| Value object | Rule |
|---|---|
| `EmailAddress` | Trim; lower-case; then ≤ 254, printable ASCII, and the shape rule of Phase 1 §4.1 `ContactEmail`. An address outside ASCII is refused (OQ2-03) |
| `DisplayName` | The text rule of Phase 1 §4.1; 1–200 |
| `DoctrineRole` | `ceo`, `pm`, `worker` |
| `Password` | §4.4. It never appears in an error, a log or a returned value |
| `SecretToken` | `<company id>.<32 random bytes, base64url>`. The company id lets a public route find the company without a cross-company read; a false id finds nothing. Only the hash of the random part is stored |
| `UserStatus`, `RevocationReason` | As in §3 |

The domain layer imports nothing outside its own `domain/` folder (Phase 0 §4.8), so these are Identity's own classes, not the tenant module's.

### 4.2 State machines

**User**

| From | To | Who | Condition |
|---|---|---|---|
| — | `invited` | CEO; script (first CEO) | The address is free |
| `invited` | `active` | The person holding a valid invitation or reset link | A password is set in the same transaction |
| `invited`, `active` | `deactivated` | CEO | §4.3; all sessions revoked and the address released in the same transaction |

`deactivated` is final.

**Session:** `live → revoked`, once. A session also ends by expiry, with no write.

**Refresh token:** `current → rotated`, once.

**Password token:** `live → used` or `live → superseded`, once; or expired, with no write.

### 4.3 The last active CEO

**An active CEO** is a user with status `active` and role `ceo`. An `invited` CEO does not count, because that person cannot sign in.

A change that removes an active CEO (deactivation, or a change of role) is refused if no other active CEO would remain. So that two requests cannot both pass:

1. The use case locks the company's `company_guards` row (`FOR NO KEY UPDATE`).
2. **After the lock**, in new statements, it re-reads the acting user (still an active CEO, else refused), then the target, then counts the other active CEOs.
3. It writes.

Every change of role, and every deactivation, takes the guard first, then user rows in `user_id` order, then sessions.

**The user row lock.** Deactivation, a role change, a password reset and revoke-all lock the user row `FOR NO KEY UPDATE` before they revoke. Sign-in takes the same lock before it creates a session (§4.5). So a session cannot slip in behind a revocation. Tenant UC-06 locks the company row, then the acting user's row for reading (§4.9), and never the guard. Identity takes no explicit lock on a tenant row. Its inserts take the foreign key's `KEY SHARE` lock on the company, which does not conflict with Phase 1's `FOR SHARE` or `FOR NO KEY UPDATE`. So the two cannot deadlock. The deferred trigger of §3.12 is the net under the rule.

### 4.4 Passwords

- At least 12 characters, counted as code points, after Unicode NFC normalisation.
- **At most 72 bytes of UTF-8.** bcrypt ignores everything after 72 bytes, so a longer password is refused, not cut. Twelve characters are at most 48 bytes, so the two limits never conflict (OQ2-15).
- No trimming: the text rule of Phase 1 does not apply to passwords. NUL and unpaired surrogates are refused.
- No composition rules.
- bcrypt, cost 12, through the asynchronous functions of `bcryptjs`, with a limit on how many comparisons run at once, because each one costs processor time on the API.
- At sign-in, a password over 72 bytes is refused with the same answer as a wrong one.

### 4.5 Signing in

Login takes an e-mail address and a password, and no company (OQ2-01).

1. Count the attempt for the address, atomically, in its own committed unit, and refuse if the address is blocked (below).
2. Find the company and user by the address (§3.3).
3. In a short unit for that company, read the status, the hash and the role. Close it. With no user, run the same read for a company that does not exist, so both paths do the same database work.
4. Compare the password with no transaction open. With no user, or no credential, compare against a fixed dummy hash of the same cost. Small timing differences can remain.
5. If it matches, open a second unit: lock the user row `FOR NO KEY UPDATE`; then, in new statements, confirm that the user is `active`, the hash is unchanged, the role is current and the tenant is `active`; then create the session and its first token.

**One answer** for an unknown address, a wrong password, an invited user and a deactivated user: `401`, the same code and message. A suspended or terminated tenant is named (`403`) only after the password is correct.

**Throttle** (OQ2-16; the request has its turn in the queue of §5.3 first). The count goes up before the password is compared, so parallel guesses cannot all pass the check first. Five attempts for one address within 15 minutes, without a success, block that address for 15 minutes, whether or not it exists. The answer is `429`. A successful sign-in or a completed reset clears it. The API also limits the total number of password comparisons it runs. **The cost, stated:** someone who knows a CEO's address can keep it blocked. Without client addresses there is no better rule; an operator script command clears a block, and Phase 9 adds limits by address.

**A block stops new sign-ins only.** Sessions that already exist keep refreshing and working. A completed password reset clears a block, but **only once an e-mail provider exists**; until then only the script command or the 15 minutes do.

### 4.6 Sessions

- **Access token:** as Phase 0 §4.3, 15 minutes, plus the session id claim `sid` (OQ2-25).
- **Refresh token:** a `SecretToken`, 7 days, sent only as a cookie: `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api/v1/auth/refresh`. Logout is `POST /api/v1/auth/refresh/logout`, under that path, so it receives the cookie and Phase 0's path rule holds (OQ2-11). Both routes check `Origin`.
- **Lifetime:** each rotation gives 7 days more, never past 30 days from sign-in (OQ2-10).

**Refresh** succeeds only if all of these hold, read under locks on the user and session rows (§5.4): the token is current and unexpired; the session is not revoked; the user is `active`; the tenant is `active`; and the company's `lifecycleVersion` equals the session's. It then marks the token rotated, adds the next one and signs a new access token with the current role.

**A rotated token that comes back** (OQ2-09) is **always refused**. What differs is whether it counts as theft:

- Within 10 seconds of its rotation it is treated as a second tab. Nothing is issued and nothing is revoked. The answer tells the client to retry; the browser already holds the new cookie from the first tab.
- After that the whole session is revoked (`token_reuse`), and audited.

**What ends sessions**

| Cause | Which | When |
|---|---|---|
| Logout | That session | In the request |
| Revoke all (the user, or a CEO for a user) | All of the user's | In the request |
| Password reset | All of the user's | In the reset transaction |
| Deactivation; role change (OQ2-13) | All of the user's | In the same transaction |
| Tenant suspended or terminated | All of the company's with an older `lifecycleVersion` | By subscriber (`any`); refresh already refuses before it runs |

**Tenant reactivation restores nothing** (OQ2-14). Users sign in again. Events have no order (Phase 1 §7.3): because the subscriber revokes only sessions whose version is lower than the event's, a late `TenantSuspended` cannot end a session created after reactivation. There is no `TenantReactivated` subscriber.

**Access tokens already issued.** Every revocation above, `token_reuse` included, takes effect on the next request, because each request checks the session (§4.9). Nobody, a thief included, keeps the rest of the 15 minutes.

### 4.7 Passwords by link

No password is ever typed for someone else, printed or returned.

1. Creating a user, or asking for a reset, records a `PasswordLinkRequested` event (a new type, OQ2-26) that carries the user id and the purpose, and no address or token.
2. A worker subscriber (`active_only`) reads the address, creates the token, supersedes older ones, stores the token and address hashes and hands the link to the e-mail port. The raw token exists only in that process's memory.
3. The person sets a password with the token. This is refused if the user is deactivated, or if the address has changed since the link was made.

The request for a reset always answers the same way, whether or not the address exists, and sends nothing itself, so its timing says as little as possible.

**The port** (`platform.emailDelivery`, PA2-05): it says whether a provider is configured, and sends one message of a fixed kind to one address. It never logs the address, the link or the body. A failure is a failed delivery of the event, so the worker retries; each retry issues a new token.

**With no provider configured** (the state at the end of Phase 2): the subscriber creates no token, writes one `INFO` line with the user id and purpose, and counts the event as handled. The user stays `invited`. When a provider exists, the CEO or the operator asks for the invitation again. Tests bind a capturing implementation. There is no development adapter that writes links to a file or the console (OQ2-07).

### 4.8 The initial CEO

`npm run tenant -- provision` requires the first CEO's name and address, read from standard input and never from options (§5.8), so no new company is left without a CEO. In **one transaction** it provisions the tenant (Phase 1 UC-01) and calls Identity's `createInitialCeo(uow, …)` (the direct-call pattern of Phase 0 §4.9, with PA2-08). The name and address go into `identity` only. No event carries them, no audit entry quotes them and no output prints them. The `UserCreated` event then sends the invitation (§4.7).

A second command does the same for a company that has no CEO, which covers every company provisioned in Phase 1. It is refused if the company has a CEO who is not `deactivated`; the guard lock makes two runs safe. The script can also correct the address of an `invited` user. The same transaction supersedes that user's live tokens and asks for a new invitation; deactivation supersedes them too.

So there is **no `TenantProvisioned` subscriber** (OQ2-06).

### 4.9 Authority from the database

The token's `role` is a claim, not the authority. Identity can depend on the tenant module; the tenant module cannot depend on Identity. So both checks go through a port the platform defines and Identity implements (OQ2-12).

1. **Every authenticated `/api/v1` request** (PA2-02). After the tenant status check, PS-10 reads the user's status and role and the session named by `sid`, with no cache. It refuses, as for a revoked session, if the session's `tenant_lifecycle_version` is **lower** than the company's. That version comes from PA-02's cached status lookup, which now returns it beside the status from the same row, so there is no extra query. So after a suspension and reactivation, old access tokens stop working within the cache lifetime (5 seconds by default), whether or not the subscriber has run. A higher version is never refused, because the cache may be behind. A missing or deactivated user, or a revoked, expired or unknown session, gets `401 UNAUTHENTICATED`. A role that differs from the token's gets `401 TOKEN_EXPIRED`, so the client refreshes. A failed read is `500`: fail closed. So every route, tenant UC-07 included, runs with a role the database has just confirmed, and `requireRole` can trust the context.
2. **A write that depends on authority** (PA2-03). Inside its own unit, the use case asks the port to lock the acting user's row (`FOR SHARE`) and confirm status and role. A demotion that committed first is seen; one that comes later waits. Tenant UC-06 does this, and so does every Identity command. Phase 4's approval paths will (Phase 0 §4.10).

The tenant module requires the port and imports nothing from Identity.

### 4.10 Actors, roles and what other modules get

| Actor | May |
|---|---|
| CEO | Create users, read and list users, change roles, deactivate, revoke a user's sessions; all of it for the own company only. A CEO may demote or deactivate themselves if another active CEO remains |
| PM, worker | Sign in; read their own context; revoke their own sessions |
| Anyone, signed out | Login, refresh, logout, ask for a reset, set a password with a token |
| Script (`tenant-cli` for `provision`, `identity-cli` for the identity commands; §5.8) | Create a first CEO, correct an invited user's address, resend an invitation, clear a sign-in block |
| Subscribers | Create password tokens; revoke sessions on tenant events |

**Public surface.** `createInitialCeo` (scripts only), and `getUserContext(uow, userId)`: user id, role, status, for the context's company. Names are added when a later phase needs them. The acting user's id and role are already in `ctx.actor`.

### 4.11 Invariants this phase owns

| ID | Invariant |
|---|---|
| INV2-1 | Every user belongs to exactly one company, and no route, lookup or foreign key crosses companies except the sign-in lookup (§3.3) |
| INV2-2 | A user has exactly one doctrine role |
| INV2-3 | An address belongs to at most one user who is not deactivated |
| INV2-4 | No password, token or hash appears in a log, an event, an audit entry, an error, a response other than the two that issue tokens, or script output |
| INV2-5 | No name or e-mail address appears in a log, an event, an audit entry or script output |
| INV2-6 | A company with an active CEO never loses its last one |
| INV2-7 | A revoked session never issues a token again |
| INV2-8 | A rotated, expired, used or superseded token is always refused |
| INV2-9 | Only the CEO changes a role |
| INV2-10 | No custom role or permission key affects authorisation |

---

## 5. USE CASES

### 5.1 Summary

| ID | Use case | Who | Route or command |
|---|---|---|---|
| UC2-01 | SignIn | Signed out | `POST /api/v1/auth/login` |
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
| UC2-13 | DeactivateUser | CEO | `POST /api/v1/auth/users/:userId/deactivate` |
| UC2-14 | ResendInvitation | CEO; script | `POST /api/v1/auth/users/:userId/invitation`; `resend-invitation` |
| UC2-15 | CreateInitialCeo | Script | inside `tenant provision`; `identity create-first-ceo` |
| UC2-16 | CorrectInvitedAddress | Script | `identity correct-address` |
| UC2-17 | ListCeos | Script | `identity list-ceos` |
| UC2-18 | ClearSignInBlock | Script | `identity clear-block` |
| UC2-19 | SendPasswordLink | Subscriber | `PasswordLinkRequested` |
| UC2-20 | RevokeTenantSessions | Subscriber | `TenantSuspended`, `TenantTerminated` |
| UC2-21 | UserAuthority (port) | Platform, modules | `platform.userAuthority` |

### 5.2 Rules shared by the use cases

- **Authority first.** CEO use cases check the context (a `user` actor, role `ceo`, no causation), then lock and confirm the acting user in their own unit (§4.9), before anything else. A refusal writes nothing and raises `NotAuthorisedError`.
- **Refusals that must keep a write** (token reuse, the attempt count) return a result and commit. The route turns the result into the error afterwards. Throwing inside the unit would roll the write back.
- **Unique address.** The use case checks first, and also maps a violation of `sign_in_addresses_email_key` to the same error, because two requests can pass the check together.
- **Locks** are taken in this order: the company guard, user rows by `user_id`, session rows by `session_id` (§5.4).
- **Time** is the database's `clock_timestamp()`, read after the lock.

### 5.3 Password work

`bcryptjs` runs on the API's one JavaScript thread. Its asynchronous functions give the thread back between slices of the work.

| Limit | Value |
|---|---|
| Comparisons and hashes running at once, per API process | **1**. More would not finish sooner and would delay every other request |
| Waiting | **8** at most |
| Longest wait | **3 seconds** |
| Queue full, or the wait too long | `503 SERVICE_BUSY`, the platform's fixed message, `Retry-After: 5` |

- A sign-in request joins the queue first. Its attempt is counted **when its turn comes**, not when it joins, and before any password work. A `503`, for a full queue or a wait too long, therefore uses up none of a user's attempts.
- Sign-in, its dummy comparison and the hashing in UC2-07 use the same queue. The dummy hash is made once at start-up.
- Raw input is capped before any work (§6.2).
- **The basis for the numbers.** One cost-12 comparison took a median of 181 ms (171 to 188, nine runs) on this laptop, an Intel i7-12650H. That was the **native** bcrypt in Git for Windows' Perl, so it is probably a lower bound. **`bcryptjs` has not been measured**: it is not installed, and installing it was not approved. It will be slower than native bcrypt; by how much is not known. If one took 250 ms, a full queue would be about 2 seconds, and a slower host could reach the 3-second limit.
- **PA2-07 measures first:** the time of one `bcryptjs` cost-12 comparison, and the longest time it holds the thread between yields, on the laptop and on Replit. The limits are final only then (OQ2-31).
- **A stated limit:** without client addresses, one sender can fill the queue and others get `503` until it drains. Phase 9 adds limits by address.

### 5.4 Lock order for sessions

| Path | Locks, in order |
|---|---|
| Sign-in (second unit) | user `FOR NO KEY UPDATE`; the oldest session, if the cap ends it; then inserts the session |
| Refresh | user `FOR SHARE`; session `FOR NO KEY UPDATE` |
| Sign-out | session |
| Revoke all, deactivation, role change, password reset | (guard, for role and status changes); user `FOR NO KEY UPDATE`; sessions in `session_id` order |
| Tenant subscriber (worker) | sessions in `session_id` order. It cannot lock user rows: it holds no `UPDATE` on `users` |

- **Refresh** first finds its token without a lock, to learn the session and user. It then locks the user, locks the session, and **reads the token and session again in new statements**.
- **No deadlock.** Every path that locks a user does so before any session, and every path that locks several sessions does so in `session_id` order. The subscriber never waits for a user lock, so it cannot close a cycle. The foreign-key locks of an insert do not conflict with these.
- **No late token.** If refresh gets the lock first, its new token is committed and then dies with the session, which the revoker marks next. If the revoker is first, refresh waits, reads the session again and finds it revoked. An access token signed just after a revocation is refused at its first use (§4.9).

### 5.5 Sessions and sign-in

**UC2-01 — SignIn.** *Input:* address, password.
1. Join the password queue and wait for the turn (§5.3).
2. Count the attempt, in its own committed unit; refuse if blocked (§4.5).
3. Look up the address; read status, hash and role in a short unit (or the same read for a company that does not exist).
4. Compare, with no unit open.
5. On a match, the second unit: lock the user `FOR NO KEY UPDATE`, so two sign-ins cannot both pass the session count; re-read user, hash and role; read `getTenantContext`; refuse an inactive tenant. Clear the attempt count. If the user already has **20 live sessions**, revoke the oldest (`session_limit`, OQ2-29), with the event `SessionRevoked` (reason `session_limit`, count 1). Insert the session with the company's `lifecycleVersion`, and its token. Audit `session_started`; event `SessionStarted`.
6. After commit, sign the access token and set the cookie.

Actor for the writes: the verified user (PA2-01(c)).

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

**UC2-03 — SignOut.** Revoke the cookie's session (`logout`) if it is live; audit `session_revoked`; event. A missing, unknown or old cookie writes nothing. The answer is the same either way.

**UC2-04, UC2-05 — Revoke sessions.** Lock the user; revoke every live session (`revoke_all`). One audit entry `session_revoked` with the count, one event, however many sessions. With none, nothing is written. UC2-05 on the CEO's own id is allowed and ends the current session.

### 5.6 Passwords

**UC2-06 — RequestPasswordReset.** *Input:* address. Count it against the reset limit: **one request per address per 5 minutes and five per day** (OQ2-30), in its own row, separate from sign-in attempts (`purpose = 'reset'`: `failure_count` counts the day's requests from `window_started_at`, and `blocked_until` holds the 5 minutes). Over the limit, do nothing. If the address belongs to a user who is not deactivated and the tenant is `active`, record `PasswordLinkRequested` (purpose `reset`). No audit entry. The answer is always the same. A small timing difference remains between the two paths.

**UC2-07 — SetPasswordByLink.** *Input:* token, new password.
1. Check shapes and lengths, then the password rules (§4.4).
2. Find the token by its hash. Unknown, used, superseded or expired: `INVALID_LINK`, with no password work.
3. Take a queue place and hash the password, with no unit open.
4. In one unit: lock the user `FOR NO KEY UPDATE`; re-read the token; refuse if it is no longer live, the user is deactivated, or `address_hash` differs from the current address; refuse an inactive tenant. Write the credential; mark the token used; set an `invited` user `active`; revoke all live sessions (`password_reset`); clear the sign-in block for the address. Audit `password_set` (the first password) or `password_reset_completed`; if sessions were revoked, the event `SessionRevoked`.

It does not sign the user in.

**UC2-19 — SendPasswordLink** (`identity.sendPasswordLink`, `active_only`). With no provider configured: one `INFO` line with user id and purpose, and no write. Otherwise, in the subscriber's unit: read the user and address (nothing if deactivated, or if the purpose is `invitation` and the user is no longer `invited`); supersede live tokens; create a token with its hashes and expiry (by purpose; a `reset` for an `invited` user is allowed); call the port; commit.

**The port** `platform.emailDelivery`: `isConfigured(): boolean`; `send({ kind: 'invitation' | 'reset', to, token }): Promise<void>`. The **platform** builds the link from its configuration, so no module needs the origin and `ModuleDeps` gains nothing (Phase 0 §4.8). It gives up after **30 seconds**, far below the worker's stale-lock limit of 5 minutes, and logs neither address nor link. The send happens inside the open unit. **If the commit then fails, the link sent is dead**; the retry sends a working one.

**The link** is `<APP_ORIGIN>/set-password#token=<token>`. The token is in the **fragment**, so it reaches no server log and no referrer. The page reads it, removes it from the address bar and history, and sends it in a `POST` body. The platform builds it, with the origin from configuration, **never** from a request header. The `Origin` check is the platform's too (PA2-04). The page does not exist yet: the frontend stays on mock data (D-13), so it is a Track F obligation.

### 5.7 Users

**UC2-09 — CreateUser.** *Input:* `displayName`, `email`, `role`. Insert the user (`invited`, `created_by` the CEO), role, address, and the company guard row if missing. Audit `user_created`; events `UserCreated`, `PasswordLinkRequested`. An address in use: `ADDRESS_IN_USE`, nothing written.

**UC2-10, UC2-11 — GetUser, ListUsers.** `tenantWhere` on every table. A user of another company is `404`, exactly as an unknown id. The list is ordered by `(created_at, user_id)` with the shared pagination helper (Phase 1 §5.5), deactivated users included.

**UC2-12 — ChangeRole.** *Input:* user id, role. Locks as §4.3. The same role: `changed: false`, no write. A deactivated user: `USER_DEACTIVATED`. The last active CEO: `LAST_ACTIVE_CEO`. Update the role; revoke all sessions (`role_changed`). Audit `user_role_changed`; events `UserRoleChanged` and, if any were revoked, `SessionRevoked`.

**UC2-13 — DeactivateUser.** Locks as §4.3. Already deactivated: no write. The last active CEO: refused. Set `deactivated`; release the address; supersede live tokens; revoke all sessions (`deactivated`). Audit `user_deactivated`; events `UserDeactivated` and, if any, `SessionRevoked`.

**UC2-14 — ResendInvitation.** Only for an `invited` user (`NOT_INVITED` otherwise). Records `PasswordLinkRequested`. It counts against the reset limit of UC2-06 for that address, so a request over the limit is accepted and does nothing: no event and no audit entry. Audit `user_invitation_requested`.

**UC2-08 — GetOwnContext:** `userId`, `companyId`, `role`, `displayName` of the caller. **UC2-21** is the port of §4.9: `check(uow, userId, sessionId)` returns status, role, whether the session is live, and the session's `tenant_lifecycle_version`; `lockAndConfirm(uow, roles)` locks the acting user `FOR SHARE` and throws unless `active` with one of the roles.

**UC2-20 — RevokeTenantSessions** (`identity.revokeTenantSessions`, `any`). One set-based update: every session of the company that is not revoked, not expired, and has a `tenant_lifecycle_version` **lower** than the event's, locked in `session_id` order. One audit entry `tenant_sessions_revoked` and one `SessionRevoked` with the count; with none, neither. Running it twice changes nothing. **Bound:** at most 20 live sessions per user (UC2-01), in one statement. Its size affects only record-keeping: the version checks already refuse those sessions.

### 5.8 The first CEO and the identity script

**UC2-15 — CreateInitialCeo** `(uow, { name, email })`. Requires a script-runtime context. Refused with `CEO_EXISTS` if the company has a CEO who is not deactivated (under the guard lock). Writes as UC2-09, with role `ceo` and `created_by` `NULL`. Returns the user id. Actor `system`; audit metadata `platformAdmin` as Phase 1 §8.2.

**How personal data reaches the script.** `npm run` prints the whole command line, and the shell keeps it in history. (Checked here with fake values: npm 11 prints `--ceo-name` and `--ceo-email` values in full. It replaces a UUID with `***`, so an operator cannot rely on the echo to check `--company`.) So names and addresses are **never options**. The script reads them from standard input:

- At a terminal it asks "First CEO's name:", "First CEO's e-mail address:" and "Type the e-mail address again:", on stderr, **with the typing hidden**. Two different addresses are a validation error. A mistyped address would send the link to a stranger.
- With standard input not a terminal, it reads one value per line in the same order (tests use this). **Operators must not use `echo … | npm run`**, which puts the values in shell history.
- Each line is at most 1,024 characters. An end of input or an empty line is a validation error.
- Standard input does reach the script through `npm run` and `tsx` when piped (checked here). **Hidden typing at a terminal, and Replit's Shell, are not checked.** Before first use the PM runs, in Replit's Shell against the test database, `npm run identity -- create-first-ceo --operator "PM check" --company 00000000-0000-0000-0000-000000000000` and types invented values. The prompts come **before** the company is looked up, so it should ask three questions, then answer `NOT_FOUND` with exit 3 and write nothing. The PM confirms that the prompts appear, the typing is not shown, and `history` holds no name or address.

**Phase 1's `--name`, `--operator` and `--reason`** are echoed and kept the same way. A company name is business data, except for a sole trader, whose company name may be a person's name. The operator's name is their own, typed by them. A reason is free text that could name someone. None of them is moved in this phase (OQ2-32).

**Order for `tenant provision`:** parse options; read and validate the two values and `--name` (all before the `started` line); open the runtime; one unit: Phase 1 UC-01, then UC2-15. Its result line gains `ceoUserId`. **If the address is in use, nothing is created**, no company either. Running the same `provision` twice therefore creates one company: the second run is refused.

**Commands.** `npm run identity -- <command> --operator <name>`; context component `identity-cli`, brand as Phase 1.

| Command | Options | Standard input | Result line adds |
|---|---|---|---|
| `create-first-ceo` | `--company` | name, address, address again | `userId` |
| `correct-address` | `--company`, `--user` | address, address again | — |
| `resend-invitation` | `--company`, `--user` | — | — |
| `list-ceos` | `--company` | — | `ceos: [{ userId, status }]`; no name, no address |
| `clear-block` | `--company`, `--user` | — | — |

UC2-16 applies only to an `invited` user: change the address, supersede live tokens, record `PasswordLinkRequested`, audit `user_address_corrected` (no address). UC2-18 finds the user's address by id and deletes nothing: it sets the counts to zero and clears `blocked_until`, for both purposes, `sign_in` and `reset`.

Output, exit codes, the `started` line, and the `USAGE_ERROR`, `STARTUP_FAILED`, `SERVICE_BUSY` and `INTERNAL_ERROR` lines are as Phase 1 §5.4. New refusals:

| Case | `code` | `message` | Exit |
|---|---|---|---|
| Address already used | `ADDRESS_IN_USE` | "That e-mail address cannot be used. Nothing was changed." | 3 |
| Company already has a CEO | `CEO_EXISTS` | "This company already has a CEO. Nothing was changed." | 3 |
| Unknown company | `NOT_FOUND` | "The company was not found." | 3 |
| Unknown user | `NOT_FOUND` | "The user was not found." | 3 |
| User not `invited` | `NOT_INVITED` | "This user has already set a password." | 3 |
| Tenant not active | `TENANT_SUSPENDED` / `TENANT_TERMINATED` | as Phase 0 | 3 |
| Bad name or address | `VALIDATION_ERROR` | the value object's fixed sentence; no `option`, no value | 1 |
| The two addresses differ | `VALIDATION_ERROR` | "The two e-mail addresses do not match." | 1 |

### 5.9 Configuration

| Variable | Read by | Rule |
|---|---|---|
| `APP_ORIGIN` | API and worker, full mode | **Required.** An exact origin: `https://host[:port]`, or `http://` for `localhost` and `127.0.0.1`. No path, query or trailing slash. A bad or missing value is a `ConfigError` naming the variable |

The queue limits, throttle numbers, lifetimes, session cap and bcrypt cost are constants, not settings. The script reads no new variable.

**Effect of a required variable.** Every existing full-mode environment stops at start-up until it is set: the Replit Secrets, local `.env` files and the test harness. PA2-06 adds it to `.env.example` and the harness. **Adding it to the Replit Secrets is a step for the owner or PM before this phase runs there.** Frontend-only mode is unaffected.

---

## 6. API

### 6.1 Routes

Identity owns only `/api/v1/auth/` (BACKEND_API_ARCHITECTURE.md), so user management sits under it (OQ2-33). Public routes are listed in the module's `publicRoutes`; the rest are its `/auth` router behind PS-10. There is no `DELETE`. A `:userId` that is not a UUID is `404`.

| Method and path | Public | Roles | Success |
|---|---|---|---|
| `POST /api/v1/auth/login` | yes | — | `200` session; sets the cookie |
| `POST /api/v1/auth/refresh` | yes | — | `200` session; sets the cookie |
| `POST /api/v1/auth/refresh/logout` | yes | — | `204`; clears the cookie |
| `POST /api/v1/auth/password-reset` | yes | — | `202` |
| `POST /api/v1/auth/password-reset/confirm` | yes | — | `204` |
| `GET /api/v1/auth/me` | no | `ceo`, `pm`, `worker` | `200` |
| `POST /api/v1/auth/sessions/revoke-all` | no | `ceo`, `pm`, `worker` | `204`; clears the cookie |
| `GET /api/v1/auth/users` | no | `ceo` | `200` page |
| `POST /api/v1/auth/users` | no | `ceo` | `201` user |
| `GET /api/v1/auth/users/:userId` | no | `ceo` | `200` user |
| `POST /api/v1/auth/users/:userId/role` | no | `ceo` | `200` user |
| `POST /api/v1/auth/users/:userId/deactivate` | no | `ceo` | `200` user |
| `POST /api/v1/auth/users/:userId/sessions/revoke` | no | `ceo` | `204` |
| `POST /api/v1/auth/users/:userId/invitation` | no | `ceo` | `202` |

### 6.2 Schemas and input limits

Bodies are strict Zod objects. An unknown key is `400`, as Phase 1 §6.2. So are no body, an empty body, `{}`, a content type that is not JSON and an array, with these routes' own fixed sentence under `body`: "Send the request details as JSON." An `undefined` body is never read as `{}`. Every length limit is checked first, and nothing expensive runs on input that fails it.

| Field | Schema limit (checked first) | Then |
|---|---|---|
| `email` | string ≤ 254 | `EmailAddress` (§4.1) |
| `password` at sign-in | string 1–256 | over 72 bytes is treated as wrong |
| `password` being set | string ≤ 256, before normalisation | NFC; at least 12 code points; at most 72 bytes; no NUL or unpaired surrogate |
| `token` | string ≤ 128 | not `<uuid>.<43 base64url characters>`: `INVALID_LINK`, the same answer as an unknown link; hashed only after the shape matches |
| cookie value | the same shape, ≤ 128 | anything else is an absent cookie |
| `displayName` | string ≤ 200 | text rule |
| `role` | `ceo`, `pm` or `worker` | — |
| `limit`, `cursor` | Phase 1 §5.5 | cursor schema `{ createdAt, userId }` |

`POST …/sessions/revoke-all`, `…/refresh`, `…/logout`, `…/deactivate`, `…/sessions/revoke` and `…/invitation` take no body; one that is sent is ignored.

| Response | Shape |
|---|---|
| Session | `{ "data": { "accessToken", "expiresIn": 900, "user": { "userId", "companyId", "role", "displayName" } } }`. The refresh token is **only** in the cookie |
| User | `{ "data": { "userId", "displayName", "email", "role", "status", "createdAt", "activatedAt", "deactivatedAt" } }` |
| Page | Phase 1 §5.5, with User items |
| Reset accepted | `{ "data": { "message": "If the address has an account, a link will be sent." } }` |

The cookie is `ledger_refresh`, with `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth/refresh`, `Max-Age` to the token's expiry, and no `Domain`. `Secure` is set explicitly (Phase 0 §6.2). Every auth response carries `Cache-Control: no-store`.

### 6.3 Order of checks

| Route | Order |
|---|---|
| Every public `POST` | body parse (Phase 0) → `Origin` → shape and length |
| `login` | … → queue turn → attempt count and block → credentials → tenant status → session |
| `refresh`, `logout` | … → cookie → UC2-02 or UC2-03 |
| `password-reset` | … → reset limit → lookup → `202` |
| `password-reset/confirm` | … → password rules → token → queue place → hash → locked re-checks |
| Authenticated | parse → token → tenant status → user and session (PA2-02) → **role** → body and path validation → use case, which locks and re-checks the actor |

A PM or worker sending an invalid body to a CEO route gets `403`, never `400`.

**`Origin`.** `login`, `refresh` and `logout` **require** an `Origin` equal to `APP_ORIGIN`. The two reset routes refuse a different one and accept none. A native app sends the header itself (OQ2-28).

### 6.4 Errors

| Status | Code | Message | When |
|---|---|---|---|
| 400 | `VALIDATION_ERROR` | Phase 0; `details` name allowlisted fields with fixed sentences, as Phase 1 §6.3 | Shape or rule |
| 400 | `INVALID_LINK` | "This link is not valid or has expired." | UC2-07 |
| 401 | `INVALID_CREDENTIALS` | "The e-mail address or password is not correct." | Sign-in |
| 401 | `UNAUTHENTICATED` | "Your session has ended. Sign in again." | Refresh ended, cookie cleared. PS-10 keeps Phase 0's message |
| 401 | `TOKEN_EXPIRED` | Phase 0 | Expired token, or a role that changed |
| 403 | `FORBIDDEN` | Phase 0 | Role, authority, `Origin` |
| 403 | `TENANT_SUSPENDED`, `TENANT_TERMINATED` | Phase 1 | After proof of the password, a token or a link |
| 404 | `NOT_FOUND` | Phase 0 | Unknown or another company's user |
| 409 | `REFRESH_SUPERSEDED` | "This request was overtaken. Try again." | Second tab; cookie untouched |
| 409 | `ADDRESS_IN_USE` | "That e-mail address cannot be used." | UC2-09 |
| 409 | `LAST_ACTIVE_CEO` | "A company must keep at least one active CEO." | UC2-12, UC2-13 |
| 409 | `USER_DEACTIVATED` | "This user has been deactivated." | UC2-12 |
| 409 | `NOT_INVITED` | "This user has already set a password." | UC2-14 |
| 429 | `TOO_MANY_ATTEMPTS` | "Too many attempts. Try again later." `Retry-After: 900` | Blocked address. First use of 429 (Phase 0 §6.3 expected it in Phase 9) |
| 503 | `SERVICE_BUSY` | Phase 0 | Password queue, or a lock wait |

Field sentences: "Enter a valid email address.", "Enter a password of at least 12 characters.", "This password is too long.", "This text contains characters that are not allowed.", "Choose a role."

The request line names the route template. No body, cookie, token, address or name is logged. BACKEND_API_ARCHITECTURE.md's "10 requests a minute" for auth routes is met here by the throttle, the reset limit and the queue instead, which need no user id or client address (OQ2-34).

---

## 7. EVENTS

### 7.1 Produced

All are owned by `identity`, `jobRequired: false`, written in the same transaction as the change. No payload holds a name, address, token or hash.

| Event | Source object | Payload (exactly these keys) |
|---|---|---|
| `UserCreated` | `User` / user id | `userId`, `role` |
| `UserRoleChanged` | `User` / user id | `userId`, `previousRole`, `newRole` |
| `UserDeactivated` | `User` / user id | `userId` |
| `SessionStarted` | `Session` / session id | `userId`, `sessionId` |
| `SessionRevoked` | `User` / user id, or `Company` / company id for a tenant event | `userId` (`null` for a tenant), `sessionId` (`null` unless one), `reason`, `count` |
| `PasswordLinkRequested` | `User` / user id | `userId`, `purpose` |

`companyId` and `actorId` are on the envelope. `SessionRevoked` is recorded once per action, not once per session.

### 7.2 Consumed

| Subscriber | Events | Policy | Idempotency |
|---|---|---|---|
| `identity.revokeTenantSessions` | `TenantSuspended`, `TenantTerminated` | `any` | By state: only live sessions with a lower version |
| `identity.sendPasswordLink` | `PasswordLinkRequested` | `active_only` | A repeat supersedes the earlier token and sends again; at least once |

There is no subscriber for `TenantProvisioned` (OQ2-06) or `TenantReactivated` (§4.6). Neither subscriber depends on event order.

---

## 8. AUDIT ENTRIES

All are owned by `identity`, `jobRequired: false`. Values hold ids, roles, statuses and counts only (INV2-5). `job_id`, `site_id`, `client_id` and `external_reference` are `NULL`.

| Entry type | When | Source object | `previous_value` → `new_value` | Actor |
|---|---|---|---|---|
| `user_created` | UC2-09, UC2-15 | `User` | — → `{ role, status: "invited" }` | CEO; script |
| `user_invitation_requested` | UC2-14 | `User` | — | CEO; script |
| `user_address_corrected` | UC2-16 | `User` | — | Script |
| `password_set` | UC2-07, first password | `User` | `{ status }` → `{ status: "active" }` | The verified user |
| `password_reset_completed` | UC2-07, otherwise | `User` | `metadata.revokedSessions` | The verified user |
| `user_role_changed` | UC2-12 | `User` | `{ role }` → `{ role }`; `metadata.revokedSessions` | CEO |
| `user_deactivated` | UC2-13 | `User` | `{ status }` → `{ status: "deactivated" }`; `metadata.revokedSessions` | CEO |
| `session_started` | UC2-01 | `Session` | `metadata.userId`; `metadata.endedSessionId` if the cap ended one | The verified user |
| `session_revoked` | UC2-03, 04, 05 | `Session` for one, `User` for all | `metadata: { reason, count }` | The user; the CEO for UC2-05 |
| `session_token_reused` | UC2-02 | `Session` | `metadata.userId` | `system` |
| `tenant_sessions_revoked` | UC2-20 | `Company` | `metadata: { count, lifecycleVersion }` | `system`, with causation |
| `sign_in_block_cleared` | UC2-18 with a user | `User` | — | Script |

**Every way a session ends** has one entry: the ones above for an action of its own, and `metadata` on the action's entry for reset, role change, deactivation and the cap. Expiry ends a session with no write and no entry.

**Not audited:** failed sign-ins and refused requests (no state change; Phase 0 §8.1), refreshes, reset requests, the sending of a link, reads, and attempt counters.

A refused attempt on an unknown address has no company, so it could not be audited anyway.

---

## 9. GATE TESTS

Not yet written (next part). It will include, from the PM review:

- While the password queue is full of real comparisons, `GET /health` and a signed-in `GET` answer within 1 second; the next sign-in gets `503 SERVICE_BUSY`; and its attempt is not counted.
- No name or address appears in the script's output or arguments.
- The link carries the token in the fragment and the configured origin, whatever the request headers say.
- Refresh racing revoke-all, deactivation, reset and the tenant subscriber, in both orders: no deadlock, no live token afterwards.
- A suspension and reactivation with the subscriber held back: old access tokens are refused after the cache lifetime.
- A blocked address cannot sign in while its existing session still refreshes.

## 10. PROTOTYPE DIFFERENCES

Not yet written (next part).

## 11. COMMIT PLAN

Not yet written (next part).

---

## 12. OPEN QUESTIONS

"Owner" marks a question that changes what the business can do. The others are technical, for the PM.

| ID | Question | Recommendation and reason | Rejected | For |
|---|---|---|---|---|
| OQ2-01 | Is an e-mail address unique across the platform or per company? | **Across the platform**, among users who are not deactivated. Login stays e-mail and password, as the Auth document and the prototype have it. **Costs:** one person in two companies (or in a real and a demo company) needs two addresses; and a CEO who tries to create a user with an address used elsewhere learns that it is in use, not where | Per company: login would need a company name or code, or would have to try the password against several accounts. The Service document's `companyId` argument is dropped | **Owner** |
| OQ2-02 | What happens to a deactivated user's address, and can the user return? | The address is freed; there is no reactivation in v1. A return is a new user. History stays with the old id | Keeping the address reserved (a leaver could never join another company); reactivation (must reclaim an address that may be taken) | **Owner** |
| OQ2-03 | How are addresses compared? | Trimmed, lower-cased, printable ASCII only. JavaScript and PostgreSQL then agree on lower case, and look-alike addresses cannot be created | Unicode addresses with `lower()`, which depends on the database locale; case-sensitive addresses | PM |
| OQ2-04 | How is a user found before there is a company? | A small table holding only address, company and user (§3.3), and the company id inside every secret token. One query crosses companies, and Row Level Security later exempts one small table | The address on `users` (the cross-company read and the RLS exemption would cover the whole table); a `SECURITY DEFINER` function (banned, Phase 0 §4.10) | PM |
| OQ2-05 | How does a public route get a context and sign a token? | PA2-01: a narrow capability for the `identity` module and scripts only | Giving every module `createSystemContext` or the signing key | PM |
| OQ2-06 | How is the initial CEO created? | By the provisioning script in the provisioning transaction (§4.8). Atomic, and no personal data in an event. **This departs from the roadmap and the event document**, which name a `TenantProvisioned` subscriber | A subscriber reading details the script saved in a holding table (two homes for personal data, and a company can exist with no CEO); personal data in the event (forbidden) | PM, as a roadmap departure |
| OQ2-07 | Who creates and sends password links, and what happens with no provider? | A worker subscriber (§4.7). With no provider, nothing is created or sent, and **nobody can sign in outside the tests**. A provider must be chosen before the frontend switches to the backend. **Risk accepted:** the worker can insert tokens (§3.11) | Creating and sending in the API request (timing shows which addresses exist; no retry); printing a link from the script (forbidden); a file or console adapter (a live secret on disk) | PM; **the choice of provider and its timing is the owner's** |
| OQ2-08 | How are refresh tokens kept? | `sessions` and `refresh_tokens`; revocation is a column, never a delete (D-05), and old rows let reuse be detected. The Auth document's "deleted on logout" is not followed | One table with deletes | PM |
| OQ2-09 | A rotated-out token is used again. Two tabs? | Always refused; within 10 seconds it is not treated as theft. The gate item "rotated-out tokens are refused" holds. A client that lost the response to a refresh signs in again | A grace period that accepts the old token (breaks the gate); revoking at once (signs users out when two tabs refresh together) | PM |
| OQ2-10 | How long can a session live? | 7 days without use, 30 days in all | No absolute limit (a stolen, regularly used session never ends) | PM |
| OQ2-11 | Phase 0 limits the cookie to the refresh route. How does logout get it? | Logout is under the refresh path (§4.6), so it works even when the access token has expired | Widening the path to `/api/v1/auth` (changes Phase 0's rule); logout by access token alone (fails once it expires) | PM |
| OQ2-12 | How is authority re-loaded without a dependency cycle? | A platform port that Identity implements: an uncached check on every request, and a locked re-check inside writes (§4.9) | Tenant importing Identity (a cycle); a cached check (a stale role on writes); copying roles into the tenant module by events | PM |
| OQ2-13 | Does a role change end sessions? | Yes. The person signs in again | Keeping them and changing the role at the next refresh | PM |
| OQ2-14 | What does "restore access" on `TenantReactivated` mean? | Signing in works again. Nothing is restored and there is no subscriber | Un-revoking sessions | PM |
| OQ2-15 | The 72-byte limit | Refuse over 72 bytes; NFC; no trimming | Hashing with SHA-256 before bcrypt (a custom scheme, outside D-14) | PM |
| OQ2-16 | How are guesses limited? | §4.5: five failures, 15 minutes, per address, in PostgreSQL. The table grows with unknown addresses; Phase 9 trims it | In-process only (lost on restart); by client address (not available); permanent lock-out | PM |
| OQ2-17 | How is the hash kept from the worker? | A separate `credentials` table. Phase 0 §3.5 puts identity tables that both processes need in `ledger_runtime`; this one only the API needs | Column grants on `users` (one mistake in a later `GRANT SELECT` exposes it) | PM |
| OQ2-18 | One role per user, yet multi-role "without a schema migration" | A unique index that a later migration drops. No data moves | No database rule (two roles could appear by a defect) | PM |
| OQ2-19 | The reserved MFA fields | Include both, locked by `CHECK` until built | Adding them later (the Auth document reserves them) | PM |
| OQ2-20 | What does "custom roles stored" mean while the frontend is on mock data? | Tables only; no route or use case. Track F adds the writer | Routes now, with no caller and a redesign coming | PM |
| OQ2-21 | The `updated_by` foreign key | Add it, on `(company_id, updated_by)` (§3.10) | No key (a wrong id would go unnoticed) | PM |
| OQ2-22 | Do audit entries name people? | Ids and roles only. The audit log is permanent, and erasing a name later would be impossible | Names and addresses in entries | PM |
| OQ2-23 | How is the last CEO protected? | A per-company lock row, then a count of `active` CEOs (§4.3), with a trigger as a net | Locking the CEO rows themselves (rows that stop matching while a second request waits make the count unreliable); a use-case check alone | PM |
| OQ2-24 | How long does a link last? | Reset 1 hour (the Auth document); invitation 72 hours | One hour for invitations (a new starter would often miss it) | PM |
| OQ2-25 | Does a revoked session's access token keep working for up to 15 minutes? | No. The token carries `sid` and every request checks it, at the cost of one more column in a read the request already makes. It changes Phase 0's claim set | Accepting the window (after a detected theft or a password reset, the thief keeps access) | PM |
| OQ2-26 | Sending a link needs an event the documents do not list | Add `PasswordLinkRequested`: user id and purpose only | Reusing `UserCreated` (a reset creates no user) | PM |
| OQ2-27 | A former user asks for their personal data to be erased (a UK company can be asked). Names and addresses are kept and deactivated rows are frozen | A Phase 9 operator command, for a `deactivated` user only, that sets `display_name` to "Erased user" and the address to `erased-<user id>@erased.invalid` (which passes the `CHECK`), leaving ids, roles and history. It also overwrites `password_tokens.address_hash` and **deletes** the `sign_in_attempts` rows for the old address, whose key is the address hash. **Rules it must relax, and no others:** (1) a `deactivated` `users` row cannot change; (2) `sign_in_addresses.email` changes only while `invited`; (3) `password_tokens.address_hash` never changes. The grants on `users` and `sign_in_addresses` already allow the two updates; (3) needs a column grant, and the Phase 9 role needs `DELETE` on `sign_in_attempts`, which §3.12 already leaves without a trigger. Company contact details in Phase 1's audit entries cannot be erased, and may include a person's | Deleting rows (D-05); doing nothing | PM; **the retention and erasure policy is the owner's** |
| OQ2-28 | Is `Origin` required on the cookie routes? | Yes on login, refresh and logout. A native app sends it itself | Accepting a missing header (weakens the cross-site check) | PM |
| OQ2-29 | How many live sessions may one user have? | 20; the oldest ends at the next sign-in. It bounds revocation work | No cap | PM |
| OQ2-30 | How often may a reset be asked for? | Once in 5 minutes and five times a day per address. **Cost:** anyone who knows an address can use up its five, which also stops the reset that would clear a sign-in block; `clear-block` remains | No limit (an inbox can be flooded) | PM |
| OQ2-31 | The password queue | One at a time, 8 waiting, 3 seconds (§5.3), final after `bcryptjs` is measured | Several at once (same speed, slower for everyone); a worker thread (a second bundled entry point; reconsider if the measurement is bad) | PM |
| OQ2-32 | Do Phase 1's `--name`, `--operator` and `--reason` move to standard input too? | No. They are business data, the operator's own name, or free text the operator chooses. Note the sole-trader case | Moving all three now | PM |
| OQ2-33 | Where do the user routes live? | `/api/v1/auth/users`, inside Identity's one documented namespace | A new `/api/v1/users` namespace | PM |
| OQ2-34 | The documented 10 requests a minute on auth routes | Met by the throttle, reset limit and queue; no per-user or per-address limiter in this phase | An in-process limiter keyed on nothing reliable | PM |
| OQ2-35 | Plain or keyed hash for attempt counters? | Plain (§3.9) | A new secret; reusing a signing key | PM |
