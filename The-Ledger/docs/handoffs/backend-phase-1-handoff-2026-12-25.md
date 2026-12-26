# BACKEND PHASE 1 — TENANT MODULE

## Handoff Document

Date: December 25, 2026
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-1-tenant.md` v0.7.4 (v0.7 approved by the owner, December 12, 2026; v0.7.1 to v0.7.4 are PM rulings under the owner's delegation of December 25, 2026)
Record of every commit, review round and ruling: `docs/backend/BACKEND_MERGE_LOG.md`
Author: main session as Project Manager; built by the platform, test and module engineer subagents

---

# 1. SUMMARY

Phase 1 adds the first business module: companies (tenants), their plan and their settings. It is merged into `backend` and has passed its gate on the laptop and on Replit.

What it provides:

- **Companies** — created, suspended, reactivated, terminated and moved to another plan by a platform administrator only, through a command (`npm run -s tenant -- …`). There is no web route for these actions, and no user of any role can perform them.
- **Company settings** — a CEO reads and changes their own company's legal name, address and contact details at `/api/v1/tenant/configuration`. Project managers and workers are refused.
- **Tenant status check** — every signed-in request is refused if the company is suspended or terminated (`403`, with its own code). The status is cached for at most 5 seconds, and every write checks it again under a lock.
- **Events and audit** — six event types and six audit entry types. Each change writes one of each in its own transaction. Events hold no free text or contact details.
- **Company foreign keys** — every audit entry, outbox event and event log row names a company that exists.
- **Platform additions (PA-01 … PA-07)** — pagination, the status check, the script runtime with branded contexts, lock timeouts set by the platform only, and delivery rules for suspended companies.
- **A stronger database role check** (`phase-0-role-check`) — a runtime role that owns any application schema, table, function or type, or the database, is refused.

Size since the end of Phase 0: 218 files under `server/`, `migrations/` and root configuration (about 25,000 lines added); `server/modules/tenant/` 40 files, `server/scripts/` 7, `server/tests/` 82 new.

# 2. JOBS AND COMMITS

Every job ran on its own branch, every commit was checked by the PM, and every job passed three review rounds before merging. An independent reviewer also read the whole tenant module. Full detail in `BACKEND_MERGE_LOG.md`.

| Job | What | Merged |
|---|---|---|
| `phase-1-platform` (A), with `phase-1-policy` and `phase-1-stub` | Platform additions PA-01 … PA-07 | f1371ee |
| `phase-1-tenant` (B), with `phase-1-entry-points` | The tenant module, its API and the script | a4f7016 |
| `phase-1-fixtures` (D1) | Gate fixtures for real companies | 26405fa |
| `phase-1-company-fk` (C) | Company foreign keys on the platform tables | 681981e |
| `phase-1-gate` (D2) | Gate tests G1-01 … G1-79 | 1f3fc2f |
| `phase-0-role-check` | The stronger role check; Phase 0 spec v0.7.3 | 1e59503, 7c6f7ae |
| `phase-1-amend-1` … `phase-1-amend-4` | Specification v0.7.1 to v0.7.4 | 312267f, a3e7241, 9990512, bda5e85 |

# 3. FILES CREATED

- `server/modules/tenant/**` — domain, application, infrastructure and API layers; `index.ts` (public surface) and `admin.ts` (the script's functions).
- `server/scripts/tenant.ts` — the administrator command, with its tests.
- `server/platform/**` — 27 new files, mostly the script runtime, the tenant status check and pagination.
- `server/tests/gate/phase-1-tenant/**`, `server/tests/support/phase1/**` — the Phase 1 gate and its helpers.
- `migrations/0003_tenant_tables.sql` … `0007_platform_company_fk.sql`.

# 4. FILES MODIFIED

- `server/modules/registry.ts` — the tenant module is registered.
- `package.json` — the `tenant` script only. `drizzle.config.ts` — the `tenant` schema. `.env.example` — three optional settings.
- 38 platform files, for the additions above.
- No file under `client/`, `tests/` or `.replit` changed (D-13).

# 5. TESTS

| Project | End of Phase 0 | Now |
|---|---|---|
| Unit | 677 | 1106 |
| Database | 216 | 735 (one is Linux-only) |
| Gate | 434 | 1133, plus 2 that are meant to fail (they prove the log check works) and 2 placeholders for commands the PM runs |

# 6. VERIFICATION RESULTS

| Check | Result |
|---|---|
| `npm run check`, `npm run build` | Clean |
| Bundle scan (G1-71) | Clean, 1472 strings searched |
| Full suite on the laptop (PostgreSQL 16) | Unit 1106, db 735 (the Linux-only one is skipped there), gate 1133; none failed. Run on 86a7666; `backend` differs from it only in documents |
| The command by hand, on a development database | provision, show, suspend, reactivate, change-plan and terminate all exit 0; five audit entries for the five changes |
| Frontend unchanged (Playwright, frontend-only mode) | 979/979, none flaky, 23 minutes, on 86a7666; `/health` answers `frontend_only` |
| Replit gate | **Passed**, December 25, on 624cdd8, in a temporary checkout against Replit's `ledger_test`: check and build clean, unit 1106/1106, db 735/735 including the worker's SIGTERM test, gate 1133, bundle scan clean. No test roles, processes or temporary files left; role passwords cleared |

# 7. DOCTRINE COMPLIANCE

- **Approval Doctrine / Automation Rules:** nothing in this phase creates or approves a financial record. Events cannot start a lifecycle change.
- **Audit Doctrine:** each change writes who, what, when, the previous and new value and the source, in the same transaction; a failed audit write cancels the change. Script actions record the operator's name, host account and run ID. A refused command changes nothing and is logged, not audited.
- **Job Attribution Doctrine:** company events are not financial and need no job; the types are declared so.
- **Tenant isolation:** no route takes a company ID; it always comes from the token. The independent review found no cross-company read or write.
- **RBAC:** settings are CEO-only. Nothing about what a project manager can see was decided here (roles redesign pending).

# 8. OUTSTANDING WORK

## 8.1 Owner decisions

1. **Approve the Phase 2 (Identity) specification v0.6**, with the eight questions at the top of its §12.
2. Carried from Phase 0: **OQ-20** (the owner's own database session can switch off the audit triggers) before the first production data, and the **zod 4 upgrade**.

## 8.2 For operators

- Use `npm run -s tenant -- …`. Without `-s`, npm prints the whole command line, including the company name and reason. (To be added to the specification with the next amendment.)
- Running `provision` twice creates two companies. After exit 4, check with `show` what was stored.
- Exit 5 means busy: nothing was written, run it again.

## 8.3 Before migrating an existing database

- **Count the rows** in `audit.audit_entries`, `intelligence.event_outbox` and `intelligence.event_log`. On a database without the tenant tables, any existing row blocks the upgrade. Stop and report; never delete audit rows.
- On December 25, 2026 Replit's `heliumdb` had none of the backend's tables, and no runtime role owned anything there. Its `idle_in_transaction_session_timeout` is 1 hour, above the 60 seconds Phase 2 needs.
- **Run the ownership query** of Phase 0 specification §4.10. A runtime role that owns anything stops a production process at start-up.

## 8.4 Obligations carried to later phases

- Phase 2: the first CEO is created with the company; UC-06 checks the acting CEO in the database; `updated_by` gets its foreign key. The Phase 0 and Phase 1 amendments this needs are listed in the Phase 2 specification, §1.5.
- Phase 9: graceful shutdown of the API, a bundled form of the script, production roles and secrets, the worker's deployment.

# 9. RECOMMENDED NEXT STEPS

1. The owner approves the Phase 2 specification.
2. The architect writes the Phase 0 and Phase 1 amendments for Phase 2.
3. The Phase 2 jobs open in the order of its §11.
