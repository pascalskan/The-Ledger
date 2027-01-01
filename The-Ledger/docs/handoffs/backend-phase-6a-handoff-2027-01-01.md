# BACKEND PHASE 6a — CLIENT PORTAL

## Handoff Document

Date: January 1, 2027
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-6a-client-portal.md` (approved by the owner on December 31, 2026 with the answers D-59 and D-60)
Record of every job, review and ruling: `docs/backend/merge-log/PHASE-6a.md`
Author: main session as Project Manager; built by module, platform and test engineer subagents

---

# 1. SUMMARY

A client of the company using The Ledger can have one sign-in, see their own sites and jobs, send requests, and read what staff chose to share. **There are no screens yet, and nobody can sign in until the e-mail service is set up** (D-60: postponed by the owner).

- **One account per client, password only** (D-59). The CEO makes it, narrows it to some sites, resets or closes it. Setting a client to `inactive` closes the portal at once.
- **What a client sees** is one list, plan §4.4, and every answer is checked against it before it leaves: company contact, own sites, jobs that are scheduled, active, closing or closed, milestones, deliverables, the manager's name. Money, access notes, workers' real names, issues and anything unapproved are never in it.
- **Crew** are shown by a first name and job title that staff typed for the client. No entry, no name.
- **Requests**: seven kinds and an "emergency", up to 20 a day for each client. The manager of the job or site deals with them, else the CEO. **Nobody is notified** until notifications exist (Phase 7), an emergency included: the answer gives the company's phone number.
- **Sharing**: the CEO, or the manager at that moment, shares an approved report (a copy of its text), a photo of one (a copy without hidden data) or an uploaded PDF or picture. Revoking is final. Links live 60 seconds.
- **Left out, as agreed**: message threads, anything that sends e-mail, money pages.

# 2. PARTS

| Part | What | Jobs |
|---|---|---|
| 6a.1 | Portal tokens and the check on every request; accounts, links, sign-in, sessions | P1, T0, O1, I1, M1a, M1b |
| 6a.2 | Sites, jobs, crew, dashboard; what staff write for clients; requests | M2, M3, O1b |
| 6a.3 | Approved reports and photos; the photo cleaner | R1, P4, M4a |
| 6a.3u | Uploads | M4b |
| Gate | Every row of plan §9 (G6a-01 to 31, and 34). Rows 12, 32 and 33 belong to the e-mail jobs of Appendix A, not built | T0, G1 |

Each job was read line by line by the Project Manager and attacked by an independent reviewer, then by the gate's own attack rows.

# 3. FILES CREATED

- `server/modules/portal/**`. `domain/access-policy.ts` alone says who may do what; `api/portal-schemas.ts` is §4.4 as strict schemas; `api/portal-send.ts` is the only way a client is answered.
- `server/platform/auth/portal-authority-check.ts` and `server/platform/files/pictures.ts` (the photo cleaner).
- `server/tests/gate/phase-6a-client-portal/**`, `server/tests/support/phase6a/**`.
- `migrations/0071_…` to `0090_…`. The next free number is 0091.

# 4. FILES MODIFIED

- `server/platform/`: tokens, the password queue's share for clients, file links of a chosen length, refusal codes in the log.
- `operational`, `review_centre`, `identity`, `tenant`: read functions for the portal. Operational also counts when a client is switched off. No approval or money rule changed.
- Nothing under `client/` or `tests/`. No package was installed.

# 5. TESTS

| Project | Before (D-55, D-57) | Now |
|---|---|---|
| Unit | 2,997 | 3,169 |
| Database | 2,782 | 3,042 |
| Gate | 5,720 | 6,071 |

One gate row sweeps every portal route with every kind of caller. Rules were broken on purpose in every part to show that a test notices.

# 6. VERIFICATION RESULTS

| Run | Commit | Result |
|---|---|---|
| Laptop, whole | 1cdb5b60 | check ok; unit 3,169; database 3,042; gate 6,071 passed, 2 expected failures, 13 skipped, 5 to do; none failed |
| **Replit, all parts** (The-Ledger-main, test database only; Node 22.24) | 1cdb5b60 | check, build and scan ok; unit 3,169; database 3,042; gate 6,071 passed, 2 expected failures, 13 skipped, 5 to do; none failed. In one go, 50 minutes. This run also covers D-55 and D-57 |

Playwright was not run again: no page, page test or development server file changed since its last run (979 passed, December 29, 2026).

# 7. DOCTRINE COMPLIANCE

- **Approval:** only approved reports and their photos can be shared; the use case asks under a lock and the database refuses the rest. A client's request creates no job, cost or record: a person does.
- **Audit:** every command, and every detail a client opens or downloads, is recorded with ids and codes, never with text, names or addresses.
- **Job Attribution:** a share takes its client, site and job from its source, never from the request.
- **Financial Integrity:** the portal reads and writes nothing financial.
- **RBAC:** clients read, and send requests. A portal token opens no staff route and a staff token no portal route.

# 8. OUTSTANDING WORK

## 8.1 What the Project Manager decided on top of the owner's answers

1. A request cannot be linked to a cancelled job or to the job it names itself: the link is permanent and says "this job came from that request".
2. A CEO's password reset always ends the access, also when no new link can be sent yet (the answer says so).
3. A link being sent while the account is edited is replaced by a fresh one; one overtaken by a reset or a closed account never works.
4. Naming a hidden or foreign job or site in a list's filter answers "not found", as an unknown one does.
5. Only the person who asked for an upload completes it. Per person 300 files and 2 GiB a day, 600 and 4 GiB a week.
6. Sharing the same photo or upload twice makes two shares; each is revoked by itself.
7. Emergencies count toward the 20 requests a day.

## 8.2 Known limits

- Photos and uploads work only in development until a file store is chosen (Phase 9).
- The photo cleaner was tried only on made-up pictures. **Try some real phone photos before sharing goes live.** It does not find data hidden on purpose inside the picture's own coded data; colours may look slightly duller. What is visible in a photo is for the person sharing to check.
- A PDF is shared as it is, its author's name included.
- Five sign-in checks for clients run at once. Somebody flooding the sign-in page can keep clients waiting, not staff.
- A share tried again after a lost connection can appear twice.
- The limit of 60 requests a minute before the database is asked is for each session: a client who signs in many times on purpose and sends from every session at once can still make staff wait for a moment (not measured).
- Renewing a sign-in (`/auth/refresh`) has no limit of its own, for clients as for staff. A signed-in client who loops it makes the table of refresh tokens grow.

## 8.3 Obligations carried to later phases

- **Before e-mail is switched on:** Appendix A of the plan (a daily budget and a retry for waiting links); the Resend account, domain and the two secrets (D-57). Replit's `idle_in_transaction_session_timeout` is one hour, far above what sending needs.
- **Phase 7:** tell people about requests, most of all emergencies.
- **Phase 9:** a limit per address on the sign-in routes of both surfaces, `/auth/refresh` included, and a cap on the checks one portal account has open at once (`createPortalAuth`); keep `TENANT_STATUS_CACHE_MS` above 0; the file store; clearing left files must count `portal.document_shares` and `portal.uploads` (each copy's id is logged before it is made); erasing an original leaves its shared copy; Node 22.2 or later on the host (the photo cleaner uses `zlib.crc32`; the Replit project has 22.24).
- **Track F:** the screens say that nobody is notified of a request, show the company's phone for an emergency, warn that a PDF keeps its author's name, and that a text is read by the client.

## 8.4 A fault found on the way, in staff sign-in too

Very rarely (an estimate: one in some hundred thousands) a valid sign-in pass was refused for its whole 15 minutes: its two times came from two readings of the clock, and a second could tick between them. Corrected for staff and clients (c35f0c0e), with a test that forces it. It fits both odd refusals seen in tests: one here, and one on Replit at the end of Phase 6, **which was then put down to a clock stepping back. That was an inference, and probably wrong.** The 5 seconds allowed since (D-55) do no harm and stay. Each refusal now says in the log which check made it.

# 9. RECOMMENDED NEXT STEPS

By the roadmap: Phase 7 (notifications and automation), with its plan first for the owner's approval. 6b waits for invoices (D-58). Track F may start at any time.
