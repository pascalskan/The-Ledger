# PHASE 2 — IDENTITY MODULE

Version: 0.1 — sections 1 to 4 and the open questions. Sections 5 to 11 are not yet written.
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
| S2-09 | Events `UserCreated`, `UserRoleChanged`, `UserDeactivated`, `SessionStarted`, `SessionRevoked`; audit entries for role changes, deactivations and session revocations | §7, §8 (next part) |
| S2-10 | User management by the CEO: create a user, read one, list, change role, deactivate | §5, §6 (next part). The gate items "expects 404" and "only the CEO can change a role" need these |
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
| PA2-02 | A platform port `platform.userAuthority`, implemented by Identity. PS-10 reads the user's status and role, and whether the session is live, on every authenticated `/api/v1` request. The platform token gains a session id claim, `sid` (a change to Phase 0 §4.3) | §4.9, OQ2-25 |
| PA2-03 | The same port's second method, for use inside a module's own unit: lock the acting user's row and confirm status and role | §4.9 |
| PA2-04 | Public routes under `/api/v1/auth` that read one cookie and set it, with an `Origin` check against a configured origin | §4.6 |
| PA2-05 | A platform e-mail delivery port with a "no provider" implementation | §4.7 |
| PA2-06 | Configuration variables for the above, named in §5 and §6 (next part) | Phase 0 rule 13 |
| PA2-07 | Remove the five packages and their types; add `bcryptjs` | D-14 |
| PA2-08 | The script runtime can give a script a view of its unit bound to a listed module. Today only a module's factories receive `adopt`, and a script runtime calls none, so Identity's writes in the tenant script's unit would be refused as another module's | §4.8 |

Changes to the tenant module, built by the module engineer: the foreign key on `updated_by` (§3.10); UC-06 calls PA2-03; `provision` **requires** the first CEO's name and address (§4.8). The Phase 1 specification needs an amendment for these three.

**Effect on the earlier tests.**
- Phase 0 and Phase 1 gate tests sign platform tokens for users and sessions that do not exist, and without a `sid`. PA2-02 breaks them. The test engineer first adds a stub binding of `platform.userAuthority` for the harness that has no identity module, as job D0 did for the tenant status port (Phase 1 §5.6 item 7), and a `seedUser` fixture that also creates a session.
- The foreign key on `updated_by` needs the same seeded users.
- Phase 1's `provision` tests must pass the two new options.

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
| `revoke_reason` | `text` | yes | — | `logout`, `revoke_all`, `password_reset`, `role_changed`, `deactivated`, `tenant_suspended`, `tenant_terminated`, `token_reuse`. Set with `revoked_at` | once |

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

`sign_in_attempts` counts failures for an address, whether or not it belongs to anyone (§4.5). It has no `company_id`, because an unknown address has no company.

| Column | Type | Rules |
|---|---|---|
| `address_hash` | `bytea` | **Primary key**: SHA-256 of the normalised address. The address itself is not stored |
| `failure_count` | `integer` | ≥ 0 |
| `window_started_at` | `timestamptz` | — |
| `blocked_until` | `timestamptz`, nullable | — |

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

Every change of role or status takes the guard first, then user rows in `user_id` order, then sessions.

**The user row lock.** Deactivation, a role change, a password reset and revoke-all lock the user row `FOR NO KEY UPDATE` before they revoke. Sign-in locks it `FOR SHARE` before it creates a session (§4.5). So a session cannot slip in behind a revocation. Tenant UC-06 locks the company row, then the acting user's row for reading (§4.9), and never the guard. Identity takes no explicit lock on a tenant row. Its inserts take the foreign key's `KEY SHARE` lock on the company, which does not conflict with Phase 1's `FOR SHARE` or `FOR NO KEY UPDATE`. So the two cannot deadlock. The deferred trigger of §3.12 is the net under the rule.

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
5. If it matches, open a second unit: lock the user row `FOR SHARE`; then, in new statements, confirm that the user is `active`, the hash is unchanged, the role is current and the tenant is `active`; then create the session and its first token.

**One answer** for an unknown address, a wrong password, an invited user and a deactivated user: `401`, the same code and message. A suspended or terminated tenant is named (`403`) only after the password is correct.

**Throttle** (OQ2-16). The count goes up before the password is compared, so parallel guesses cannot all pass the check first. Five attempts for one address within 15 minutes, without a success, block that address for 15 minutes, whether or not it exists. The answer is `429`. A successful sign-in or a completed reset clears it. The API also limits the total number of password comparisons it runs. **The cost, stated:** someone who knows a CEO's address can keep it blocked. Without client addresses there is no better rule; an operator script command clears a block, and Phase 9 adds limits by address.

### 4.6 Sessions

- **Access token:** as Phase 0 §4.3, 15 minutes, plus the session id claim `sid` (OQ2-25).
- **Refresh token:** a `SecretToken`, 7 days, sent only as a cookie: `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api/v1/auth/refresh`. Logout is `POST /api/v1/auth/refresh/logout`, under that path, so it receives the cookie and Phase 0's path rule holds (OQ2-11). Both routes check `Origin`.
- **Lifetime:** each rotation gives 7 days more, never past 30 days from sign-in (OQ2-10).

**Refresh** succeeds only if all of these hold, read under a lock on the session row: the token is current and unexpired; the session is not revoked; the user is `active`; the tenant is `active`; and the company's `lifecycleVersion` equals the session's. It then marks the token rotated, adds the next one and signs a new access token with the current role.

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

`npm run tenant -- provision` requires `--ceo-name` and `--ceo-email`, so no new company is left without a CEO. In **one transaction** it provisions the tenant (Phase 1 UC-01) and calls Identity's `createInitialCeo(uow, …)` (the direct-call pattern of Phase 0 §4.9, with PA2-08). The name and address go into `identity` only. No event carries them, no audit entry quotes them and no output prints them. The `UserCreated` event then sends the invitation (§4.7).

A second command does the same for a company that has no CEO, which covers every company provisioned in Phase 1. It is refused if the company has a CEO who is not `deactivated`; the guard lock makes two runs safe. The script can also correct the address of an `invited` user. The same transaction supersedes that user's live tokens and asks for a new invitation; deactivation supersedes them too.

So there is **no `TenantProvisioned` subscriber** (OQ2-06).

### 4.9 Authority from the database

The token's `role` is a claim, not the authority. Identity can depend on the tenant module; the tenant module cannot depend on Identity. So both checks go through a port the platform defines and Identity implements (OQ2-12).

1. **Every authenticated `/api/v1` request** (PA2-02). After the tenant status check, PS-10 reads the user's status and role and the session named by `sid`, with no cache. A missing or deactivated user, or a revoked, expired or unknown session, gets `401 UNAUTHENTICATED`. A role that differs from the token's gets `401 TOKEN_EXPIRED`, so the client refreshes. A failed read is `500`: fail closed. So every route, tenant UC-07 included, runs with a role the database has just confirmed, and `requireRole` can trust the context.
2. **A write that depends on authority** (PA2-03). Inside its own unit, the use case asks the port to lock the acting user's row (`FOR SHARE`) and confirm status and role. A demotion that committed first is seen; one that comes later waits. Tenant UC-06 does this, and so does every Identity command. Phase 4's approval paths will (Phase 0 §4.10).

The tenant module requires the port and imports nothing from Identity.

### 4.10 Actors, roles and what other modules get

| Actor | May |
|---|---|
| CEO | Create users, read and list users, change roles, deactivate, revoke a user's sessions; all of it for the own company only. A CEO may demote or deactivate themselves if another active CEO remains |
| PM, worker | Sign in; read their own context; revoke their own sessions |
| Anyone, signed out | Login, refresh, logout, ask for a reset, set a password with a token |
| Script (`tenant-cli`, Phase 1 §4.4) | Create a first CEO, correct an invited user's address, resend an invitation, clear a sign-in block |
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

Not yet written (next part).

## 6. API

Not yet written (next part).

## 7. EVENTS

Not yet written (next part).

## 8. AUDIT ENTRIES

Not yet written (next part). Entries will name users by id and role, never by name or address (INV2-5, OQ2-22).

## 9. GATE TESTS

Not yet written (next part).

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
