# BACKEND PHASE 2 — IDENTITY MODULE

## Handoff Document

Date: December 27, 2026
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-2-identity.md` v0.8.10 (v0.7.3 approved by the owner on December 26, 2026, with addition A, D-22; v0.8.x reviewed three times, then PM rulings from building it)
Record of every commit, review round and ruling: `docs/backend/BACKEND_MERGE_LOG.md`
Author: main session as Project Manager; built by the platform, test and module engineer subagents

---

# 1. SUMMARY

Phase 2 adds people: accounts, sign-in, two-step sign-in, sessions and the CEO's management of accounts.

What it provides:

- **Sign-in in two steps for everyone.** CEOs and project managers use an authenticator app and must set it up before they get in. Site workers get a one-time code by e-mail at every sign-in (D-20, D-22).
- **Sessions.** A 15-minute access token and a refresh cookie that changes at each use. A copied cookie that is used twice ends the session.
- **Accounts, managed by the CEO:** invite, list, change role, archive, bring back, reset two-step sign-in, end all sessions. Creating or archiving a CEO, every role change and every reactivation ask for the CEO's password and app code again.
- **Archive and bring back (D-19, D-23).** Archiving stops the person signing in and touches nothing else. On return the CEO is shown the person's jobs with their status, pay rate and equipment, once Phases 3 and 4a exist.
- **The operator's script** (`npm run -s identity -- …`), for what no CEO can do: the first CEO, a company that lost its CEO, a CEO's lost phone. `provision` now creates the first CEO with the company.
- **E-mail delivery with no provider behind it.** Until the owner chooses one, nobody can sign in outside the tests.
- **Password work in its own threads,** with a queue, so that many sign-ins at once do not slow the rest of the API.

Size since the end of Phase 1: 172 files added and 124 changed under `server/`, `migrations/` and root configuration; `server/modules/identity/` 87 files.

# 2. JOBS AND COMMITS

| Job | What | Merged |
|---|---|---|
| `phase-2-platform` (P) | Platform additions PA2-01 … PA2-12 | 8daabae |
| `phase-2-identity` (I) | The identity module, its API and script | 61b5029 |
| `phase-2-tenant` (T) | The first CEO at set-up, one company per installation, `updated_by` | d900647 |
| `phase-2-harness` (H) | Fixtures and gate tests G2-01 … G2-228 | aaa66b7 |

Every job had at least three independent review rounds. Afterwards five reviewers read the merged whole: security, agreement with the plan, and the later drafts against what was built.

# 3. FILES CREATED

- `server/modules/identity/**` — domain, application, infrastructure and API layers; `index.ts` (public surface), `admin.ts` (the script's functions).
- `server/scripts/identity.ts`, with its tests.
- `server/platform/auth/**` (password threads, the encrypting box), `server/platform/email/**`, the hidden prompt.
- `server/tests/gate/phase-2-identity/**`, `server/tests/support/phase2/**`.
- `migrations/0008_identity_tables.sql` … `0012_tenant_updated_by_fk.sql`.

# 4. FILES MODIFIED

- `package.json` — `bcryptjs` 3.0.3 added, exact version (the only package installed); the `identity` script; five unused sign-in packages and four `@types` packages removed (D-14).
- `.env.example` — `APP_ORIGIN`, `TWO_FACTOR_KEYS`, `PASSWORD_THREADS`.
- `server/modules/registry.ts`, the tenant module and its script, and 124 files in all.
- No application code changed under `client/` or `tests/` (D-13).

# 5. TESTS

| Project | End of Phase 1 | Now |
|---|---|---|
| Unit | 1106 | 1473 |
| Database | 735 | 1353 |
| Gate | 1133 | 1996, with 2 expected failures, 1 run on request (G2-34) and 2 that are commands the PM runs |

# 6. VERIFICATION RESULTS

| Check | Result |
|---|---|
| `npm run check`, `npm run build` | Exit 0; the built API and worker hold no test code (G1-71) |
| Full suite on the laptop | Unit and gate on aaa66b7, database on 60272be (only gate tests changed after it); all passed. The gate took 13 minutes |
| 20 sign-ins at once on the built API (G2-34, on e347309) | Laptop 4.2 s, Replit 3.6 s, all answered; the slowest other request 55 and 51 ms (limit 250). One sign-in 0.55 and 0.39 s. Memory at most 133 MiB |
| Hidden typing in Replit's Shell (G2-110, on e347309) | Name and address not shown, not in `history`; `create-first-ceo` refused with exit 3. `provision` was refused with exit 3 because the test database already held companies, before the plan was looked at |
| `idle_in_transaction_session_timeout` as `ledger_worker` | 0 on the laptop, 1 hour on Replit; both allowed (§5.6) |
| Frontend unchanged (Playwright, frontend-only mode) | All 979 passed at least once on aaa66b7; there was no run without a failure. Full run, with about 500 MB of memory free: 971 passed, 8 timed out. Second run of those eight files, begun with 3.9 GB free: 127 of 133 passed, 6 timed out, three of them new. Those six were then run three times each, one at a time, on this code and on the end of Phase 1: all passed on both, at the same speed. No screen code changed in Phase 2 |
| Replit gate | All passed on b29fcc5 (The-Ledger-main, Node 22, PostgreSQL 16, `ledger_test`): check, build, bundle scan, unit 1473, database 1353, gate 1996. The development database `heliumdb` is still empty. Role passwords cleared, temporary checkout removed |

# 7. DOCTRINE COMPLIANCE

- **Approval Doctrine / Automation Rules:** nothing here creates or approves a financial record. No system actor can sign in or pass a check that needs a person.
- **Audit Doctrine:** every change of role, status, two-step sign-in or session writes who, what, when, the previous and new value and the source in the same transaction. No audit entry, event or log holds a name, address, password, code or link.
- **RBAC:** managing accounts is the CEO's. What a project manager can see was not changed (roles redesign pending; custom roles are stored and not enforced, D-02).
- **Tenant isolation:** no route takes a company ID. The security review found no path to another company's or another user's data.

# 8. OUTSTANDING WORK

## 8.1 Owner decisions

1. **Agree the text of `docs/backend/OPERATOR_IDENTITY_CHECK.md`** (D-24). It is not in force until then.
2. **Choose the e-mail service.** Without one nobody can set a password, set up two-step sign-in, or (site workers) sign in.
3. Later, with their phases: OQ4-33 (redoing an archived person's rejected report or expense), OQ5-22 (a pay file belongs to no single job), and the questions in each draft's §12.
4. Carried: OQ-20 (audit triggers) before the first production data; the zod 4 upgrade, best before sign-in is exposed.

## 8.2 Before the backend first runs on Replit

- The owner adds two Secrets: `APP_ORIGIN` (the site's address) and `TWO_FACTOR_KEYS`. **Keep a copy of `TWO_FACTOR_KEYS` apart from the database backups:** without it every authenticator has to be set up again.
- Migration 0012 fails, and changes nothing, if a company's settings name an `updated_by` that is not a user. Look at such rows; do not delete them.
- Measure G2-34 again on the machine of the published app (`GATE_LOAD_CHECK=1 npx vitest run --project gate g2-34`); the workspace has four processors.

## 8.3 Known limits, accepted

- Until Phase 9's network limits, an outsider can block sign-in for an address they know (15 minutes at a time), or make sign-in answer "busy" by flooding it. Someone who knows a worker's password can keep them out until the CEO resets two-step sign-in, or archives them and brings them back.
- A worker's password reset and sign-in code go to the same mailbox.
- A request that is already running may finish after its session ends (OQ2-54). An archive or a role change does stop it, and replacing an authenticator stops if its own session has ended.
- At most 200 new accounts per company in 24 hours (OQ2-53).
- With one or two password threads, many people signing in within the same seconds may be told to try again.
- No legal erase and no end of an archive until Phase 9.

## 8.4 Obligations carried to later phases

- Phase 3 provides `identity.archivedWork`, Phase 4a `identity.archivedEquipment`; the real registry then requires them. Phase 5 adds the port `identity.ceoReentry`.
- Phases 3, 4, 4a and 5 and Track F each test that finished work does not come back as current work after a return (D-23).
- One review round is owed on the D-18 to D-21 changes of each later draft before that phase is approved.
- Phase 9: end of archive and erase, limits by network address, Row Level Security, two grants wider than the code uses, graceful shutdown.
- Track F: `tests/doctrine/audit-log.spec.ts` waits a fixed 1.2 s after sign-in and then looks once for the Admin menu, so it fails on a slow machine. It should wait for the menu.
- Track F: the sign-in screens. A QR code needs a library (the owner's approval) or our own drawing code; the key can be typed by hand.

## 8.5 Seen once, not explained

- One rerun of four gate files (g2-25, 120, 157, 168) reported 87 of 97 tests and none failed; the rest of its output was not kept. The same files passed 13 later runs.
- The row "a good value starts" of G2-111 failed once on the loaded laptop; why was not captured. It has since been rewritten to wait for the process's own message.
- Neither came back in the full gate on the laptop or on Replit.

## 8.6 Rulings made for later phases, for the owner to know

- **Overlapping hours (D-23, Phase 4 §4.7).** Two timesheets of one worker whose times overlap are approved only by someone who confirms the overlap. A project manager who typed either of them cannot confirm. A CEO can, **even for hours the CEO typed**, because a company may have one CEO; the audit entry then says so.
- **Submission limits (addition A, Phase 4 §4.15, draft).** For each account: 100 items in 24 hours and 200 in 7 days; on one job 80 and 150; 300 and 600 files; 2 and 4 GiB. A correction counts as an item. Reviewers see a warning above 50 items a day from one person on one job. An ordinary week sent at once fits (63 items); a very busy one (93, all on one job) leaves 13 waiting for the next day. Hours from clocking out are never refused.

# 9. RECOMMENDED NEXT STEPS

1. The owner agrees the identity-check text and chooses the e-mail service.
2. The last review round of the Phase 3 draft, then its owner questions and approval.
