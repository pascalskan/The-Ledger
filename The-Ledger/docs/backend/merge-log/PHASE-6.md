# BACKEND MERGE LOG — PHASE 6 (Accounting Integration, parts 6.1 to 6.3), CLOSED

Archive of the closed Phase 6 jobs, moved out of `../BACKEND_MERGE_LOG.md`, which holds the job index and every open entry.
Open it only for a job, ruling or commit you were pointed to. Only the PM edits it. Part 6.4 (comparison, exceptions, financial controls) is not built (D-52).

---

### Phase 6 as a whole: last runs — December 31, 2026

| Run | Result |
|---|---|
| Laptop, whole, abe0c17a; the database tests again at 575dbc48, which changes one database test | check ok; unit 2,925; database 2,782; gate 5,718 passed, 2 expected failures, 13 skipped, 5 to do; none failed |
| Replit, all parts (The-Ledger-main, `ledger_test`), 575dbc48 | check, build and scan ok; unit 2,925; database 2,782; gate 5,718 passed, 2 expected failures, 13 skipped, 5 to do. Run in parts, one gate folder at a time, because the machine kept restarting. The database tests ran twice: one failure (a 401, see below), then none |

Playwright was not run again: nothing under `client/` or `tests/` and no development server file changed.

### Phase 6: what the reviews and runs found

The PM read every job. Independent Sonnet reviewers read each one, and a last one the joined module without the earlier findings.

- **Periodic tasks (P1), three rounds.** A unit of work a task had not waited for crashed the worker when it failed; a task's context ended before its open unit; one test proved nothing. All corrected (c2a62e6a).
- **Rules and storage (M1, M2).** A removed entry's id stayed on the new one; a row could stay in `not_needed`; the triggers accepted a false history and an old accepted send as evidence; two statements together got round one of them (found by the engineer); a send that was called and not answered did not block a change of provider (found by the tester).
- **Settings (M3a).** Moving 100,000 rows took 37 seconds, now 15.6. Another start date for a provider already on was ignored in silence, now refused.
- **The sweep (M3b).** Nothing is lost, only found later. Small: a lock missing on the very first run, a watermark that did not move after a resumed empty page.
- **The commands (M4b).** One real gap: "nothing is there", said after a late `accepted` had arrived, would have sent the cost a second time. An answer now names the version of the record it saw. A request keeps its record ids.
- **The sending (M4a).** No way to send twice. Corrected: the claim's plan (150 to 210 ms at 100,000 rows, now 2), a provider's error text in the log, a refusal code that could be a sentence, the run's clock, a call started after a stop.
- **The joined module.** `unchanged` could leave a wrong cost as `synced` after two unknown sends; a stopped cost corrected later could go out under an old "send all". Both rules changed (plan 1.0.6).
- **`unchanged` again, twice, before the last run.** The advisor: it was still offered over a value typed by hand, because that keeps the send's id (2368f832). The reviewer who then read the correction: with two sends in question it settled the other one unasked (0b462c26). Each was closed with a test that failed first. The same reviewer read 0b462c26 and found no further case.
- **Gate.** G1 122, then G2 and G3. The first run of G3 had 5 red rows, the last two points above and `simulated` missing from some audit entries; green after a4c5fde9. The tester's own mistakes, corrected: a crash row in which the worker lived on and recorded its answer; a replay row that passed for the wrong reason.
- **The whole runs.** The first (c5e911a9) hit its time limit: the accounting timers visited thousands of companies left by earlier test files, now set aside (8bb8f0a3). 8bb8f0a3 was clean on both machines, before the two corrections above. The run at 0b462c26 had one red row, a race inside the test G6-21: two sweeps started together, and one rightly ended when the other had saved the state. The second now starts once the first is paused (abe0c17a, 15 repeats green).
- **Replit, after abe0c17a.** Three runs were lost: twice the machine restarted, once it was four times too slow and was stopped. Two red rows of older phases:
  - G1-14 (Phase 1) started its write before it took the right away; on a fast host the write came first. The test starts it afterwards now (575dbc48). Forcing the old order gives the same error.
  - `corrections.db.test.ts` got one `401 UNAUTHENTICATED` for a person signed in a moment before. The call just before it had passed the company, user and role checks, and a database fault answers 500, so only the token's `iat` is left: no tolerance is given for one "in the future" (R2-14). The machine's clock most likely stepped back between signing and checking. **Inferred, not seen.** A clock watcher, started some 25 minutes later, saw no step in 46 minutes, and the whole database run was green the second time. No sign-in code changed in Phase 6. The rule is the owner's to change (handoff 8.4); the test was left as it is.
- **The rule documents changed for D-52 and D-53,** read by one independent reviewer: no owner rule weakened; about a dozen older sentences corrected (1930281b). Two lines of the canonical context wait for the owner (handoff 8.4).
- **The PM's own slips:** a folder of tests run without the database lock, no harm seen; a leftover test table `public.gate_release` dropped from `ledger_test`.

---

### phase 6 plan, first draft — backend-architect — Merged as a draft, December 30, 2026

Version 0.4 (e1a37685). Documents only; not approved; no code. Owner questions: its §12.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | Doctrine, rights, secrets | 1 blocking: the sending worker could have joined amounts to worker ids, so read each person's pay. 8 should fix | The worker reads two views of expenses and no table; time is not sent |
| 2 | Races, crashes, SQL | 3 blocking: a resend forgot that an earlier send was unknown; a proven send could not be recorded; one ineligible row stopped all sending. 9 should fix | Automatic settling of unknown sends cut: a person answers |
| 3 | Use, dead ends, fit | 2 blocking: a deleted entry and a changed provider had no way out. 6 should fix | One command, "what the other books hold now"; comparison split off as a part that can come later |
| Recheck of 0.2 | All three | 2 blocking: a row stuck in `syncing` (found twice); a correction that never arrived had no true answer. The rest smaller | State rules written as tables; a fourth answer |
| Recheck of 0.3 | Races only | None blocking, 4 should fix | Corrected by the PM in 0.4, **read by the PM only** |

Measured by the PM on the test database, rolled back: the views work with no right on the tables behind them; figures in §3.4. No test suite was run (no code changed).
