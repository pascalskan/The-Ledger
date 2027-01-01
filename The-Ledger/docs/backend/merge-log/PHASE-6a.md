# BACKEND MERGE LOG — PHASE 6a (Client Portal), CLOSED

Archive of the closed Phase 6a jobs; `../BACKEND_MERGE_LOG.md` holds the job index and every open entry. Open it only for
a job, ruling or commit you were pointed to. Only the PM edits it. Not built, by the owner's answers: message threads and
money pages (D-59), the two e-mail jobs of the plan's Appendix A (D-60).

---

### Phase 6a as a whole: last runs

| Run | Commit | Result |
|---|---|---|
| Laptop, whole | 1cdb5b60 | check ok; unit 3,169; database 3,042; gate 6,071 passed, 2 expected failures, 13 skipped, 5 to do; none failed |
| **Replit, all parts** (The-Ledger-main, test database only; Node 22.24) | 1cdb5b60 | check, build and scan ok; unit 3,169; database 3,042; gate 6,071 passed, 2 expected failures, 13 skipped, 5 to do; none failed. In one go, 50 minutes. This run also covers D-55 and D-57 |

Playwright was not run again: nothing under `client/` or `tests/` and no development server file changed.

### Jobs

| Job | What | Merged |
|---|---|---|
| P1, T0 | Portal tokens with a session, the check and limit on every portal request, the password queue's share, the refresh cookie; the gate's support | 7361d1fb |
| O1, O1b | Reads for the portal; migration 0071; whose a job and a site are | e32454d2, b6e7ad98 |
| I1, M1a | Identity's shared rules; accounts, links, staff routes; migrations 0072 to 0075 | b6e7ad98 |
| R1 | Approved reports and photos for sharing | 1a993a6f |
| P4 | The photo cleaner, the 60-second link | 105f8fbc |
| M1b, M2, M3 | Sign-in; sites, jobs, crew, dashboard; requests; migrations 0076 to 0079 | 5b8963e8, 692a1f23, 4f700677 |
| M4a, M4b | Sharing; uploads; migrations 0080 to 0090 | 58e7773c, d59e814b, bbaa0980 |
| P3 | Nothing to do: the check is already required wherever portal routes are served | — |
| Last corrections | Refusal codes and the clock; public routes refuse unknown fields; a session counted before its check | 71236357, 33a65724, baa1a71d, 92f244f5 |
| G1 | The gate's rows | 67de1aab |

### What the reviews and runs found

The PM read every job line by line; an independent Sonnet reviewer attacked each one; then the gate. No reviewer found a way for a client to reach another's data.

- **P1.** A client over its limit still cost a database unit; a public portal route outside `/auth` was allowed. Both closed (7fce9ef0).
- **P4.** The copy could overwrite a file, take a key of another company, or keep data in tables after the last scan. Closed (f264686b). 52 made-up pictures came out with the same pixels. Left: a flood of tiny PNG chunks takes about a second.
- **M1a, M1b.** A CEO's reset within five minutes of an invitation answered 429 and **left the old password working**: now the access always ends. A link being sent during a reset was stored as live. The app could insert links, which only the worker does.
- **M2.** The first correction of the link race dropped good links when only a name was edited, and left a gap between the worker's last read and its commit. Now a retry, and one lock on an account's links (§5.4). The crew list asked about 300 statements; now one.
- **M3, R1.** No fault; about ten tests that a wrong version would have passed. Rule added: no link to a cancelled job or the request's own.
- **M4a, M4b.** No fault in the use cases. The database accepted by direct SQL a share of an unapproved report, of an original's key or of another share's file: triggers now refuse all three (0084, 0088, 0090). `share_observations` had no company key (found by gate row G1-76).
- **G1.** The accounts list took unknown query fields (ea691f7a).
- **The joined module** (a fresh reviewer, without the earlier findings). No leak, no way round an approval, no lock cycle. Two corrections: many requests at once, or an ended session, each still cost a check on the pool staff share, so a session is now counted before it is checked; staff saw "CEO" for a request of an invited manager. Left for Phase 9: no limit on `/auth/refresh`, as for staff.
- **The last corrections** (80ffbb64 to 1cdb5b60), read by another independent reviewer after the full runs. No fault in three of the four; no test weakened. The session limit bounds one session, not an account with many: left for Phase 9, no code changed.
- **The odd 401.** The first whole run (7361d1fb) had two red database tests. One looked for the digits of a rate in text holding random ids: corrected. The other was one valid CEO request answered 401. **The PM first put it down to two runs answering each other, and was wrong:** supertest binds 127.0.0.1. About 69,000 repeats gave none. The reviewer of the refusal codes then found that a token's `iat` and `exp` came from two clock readings; a second ticking between them gives 901 seconds, which the check refuses for the token's whole life. Corrected with a test that forces it (c35f0c0e). Likely, not proven, as the cause of this 401 and of the one on Replit at the end of Phase 6, which had been put down to a clock stepping back (D-55).

---

### phase-6a-spec — backend-architect — Merged as a draft, December 31, 2026

Version 0.3.1. Documents only; not approved; no code. Owner questions: its §12.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| A | Rights, leaks, sign-in | None blocking, 9 should fix: a dismissed contact could get back in; a share could publish text nobody had previewed; a photo's thumbnail | Corrected in 0.2 |
| B | Races, limits, SQL | 3 blocking: an outage would have used up the day's e-mails; the codes' reserve was not guaranteed; lists could not be paged in SQL | Corrected in 0.2 |
| Recheck of 0.2 | A and B | 3 blocking, all in the rules for late links; a session could survive a client's switch-off | Late links redesigned: one waiting row and a periodic task, the outbox unchanged; a switch-off counter |
| C | Use, dead ends, fit | None blocking, 8 should fix: a manager who has left still got the requests; no word that nobody is told; an address stuck on the wrong client | Corrected in 0.3; six budget classes cut to four |
| Recheck of 0.3 | Waiting links, budget, switch-off | None blocking, 7 small | Corrected by the PM in 0.3.1, **read by the PM only** |

Jobs P2 and I0 (the e-mail budget and waiting links) protect the staff sign-in that exists today. They come first and hold nothing of the portal.

### email-and-clock (D-55, D-57) — backend-platform-engineer — Merged, December 31, 2026

Commits c586abff, 84f2d3a7, 18f0bd64. No new package, table or migration.

| Round | Focus | Findings | Result |
|---|---|---|---|
| 1 | The PM, every line | None in the code. The engineer found that a link is given up after about 15 seconds | D-57 says so; Phase 6a §4.6 answers it |
| 2 | Security (independent Sonnet reviewer) | None blocking. `x<victim@co>` passes Identity's address rule | One plain address only, before anything is sent |
| 3 | Correctness and tests (independent Sonnet reviewer) | None blocking. Two tests depended on timing, one on the network; the words' lifetimes were unguarded | Corrected |

Verification on merge: laptop, at a02da507: check, build, unit 2997, database 2782, gate 5720 (2 expected failures, 13 skipped, 5 todo), all green. On Replit with Phase 6a's run (above). **No real e-mail has been sent, and no real key tried.**
- One slip: while breaking the guard that keeps tests off the real service, the engineer very likely sent one request to Resend, with an invented key and an address that cannot exist. The test now replaces `fetch`.
- Before first use (Phase 2 §4.7): `idle_in_transaction_session_timeout` is 0 on the laptop (checked). Replit: one hour (checked January 1, 2027).
- Public surface: `RESEND_API_KEY`, `EMAIL_FROM`; a database whose name ends in `_test` never sends.
