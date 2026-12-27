# BACKEND MERGE LOG — PHASE 2 (Identity), CLOSED

Archive of the closed Phase 2 jobs, moved word for word out of `../BACKEND_MERGE_LOG.md`, which holds the job index and every open entry.
Open it only for a job, ruling or commit you were pointed to. Only the PM edits it.

---

### Final reviews of the merged whole — December 27, 2026

Five independent Sonnet reviewers, read-only, side by side, on e347309.

| Review | Findings | Result |
|---|---|---|
| The merged identity code as one system: security | No blocker or major. 1 minor: an invitation link made while the first one was being used stayed valid for 72 hours on an active account | Sent to the module engineer |
| The merged code against the approved plan | No difference in behaviour. 5 passages out of date | Phase 2 v0.8.10; Phase 1's draft markers removed (44fce45) |
| Phase 3 draft against the built module | 2 major: the reactivation port had other names and no job status; no rule or test for a role changed without an archive | v0.9.4 (f042250); the status is added to Phase 2 |
| Phase 4 draft | 1 major: nobody else can redo an archived person's rejected report or expense | v0.9.6 (dae759b); **OQ4-33 for the owner**, recommended yes |
| Phase 4a and 5 drafts | Phase 5: 2 major (the password check as a port would answer 500; D-23 and the drafts disagreed on who confirms an overlap). Phase 4a: minor only | D-23 clarified (e71c1a5); 4a v0.7.5 (3ec39c9); Phase 5 v0.7.8 (eab6d47), with **OQ5-22 for the owner** (a pay file belongs to no single job), recommended yes |

PM ruling: a project manager who typed either of two overlapping hours cannot confirm them; a CEO may, and the audit entry says so.
Not done: narrowing two grants that are wider than the code uses (`UPDATE` on every column of `sign_in_attempts`; the worker's `SELECT` of `users.display_name`). For Phase 9's review of privileges.

### phase-2-harness (H) — backend-test-engineer (two instances) — Reviews complete, December 27, 2026

Branches: agent/backend-test-engineer/phase-2-harness; agent/backend-test-engineer-2/phase-2-gate-review. Specification: PHASE-2-identity.md §9.
Commits checked: H1, H2, H3 and the gate groups to a8aa886; 3650611, 1d519d0, abdb452, 33a194b, 80295ac (first engineer); 517b313, 6152ea2, 190be65, 13dbeac, d62488e (second engineer); e347309 G2-34 (the PM).

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | H1, H2 with T1, T2: correctness | 3 major about tests | Corrected |
| 2 | Sign-in, codes, throttle, sessions and secrets: can each row fail? | About 15 rows could pass with their rule removed; G2-172 had no gate test | Closed by the first engineer |
| 3 | Accounts, links, scripts, races, quality, run time | About 15 rows; races that never overlapped; G2-66 and G2-68 missing; needless waits of about 45 s | Closed by the second engineer |

The engineers removed the rule in the product for most of the rows they changed and saw each go red; their reports name them. Not tried for: G2-03, 29, 46, 49, 56, 61, 65, 103, 130 to 133, 142, 161, 162, 164, 166, 173, 177, 203 (at the 30 lock), 209, 214 and the hash searches of G2-120.
Product faults this job found, all fixed: the module ignored its `clock`; no daily account limit; no `password_queue_full` line; UC-06 did not confirm the user in its own unit; a two-factor reset left a set-up link alive.
Rulings: OQ2-54 and its one exception; a request that waits over 10 s in the password queue on a loaded machine is refused, as §5.3 says (G2-33 now allows it).
Merges: 60272be, aaa66b7. Afterwards the PM corrected the G1-71 bundle scan (5ecc165): it took a product sentence written over two source lines for test code.

### phase-2-tenant (T) — backend-module-engineer — Reviews complete, December 27, 2026

Branch: agent/backend-module-engineer/phase-2-tenant. Specification: PHASE-2-identity.md §11.2; Phase 1 §5.3, §5.4, §9.17.
Commits checked (all read by the PM): c7b68b4 T1; 31e5047 T2; 943a3c1, 61507bd T3; 3d06919 T4; 7041e88, a65cdf8 review fixes.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | T1, T2 with H1, H2: correctness | 3 major about tests | Answered in the gate |
| 2 | T3 with I10: security | No fault in the code; empty-statement assertions that a blind spy would pass | 7041e88 |
| 3 | T4, the migration, then the whole job | No major. A running request may finish after its session ends: accepted (OQ2-54). Weakened assertions | a65cdf8 |

Found while merging: since each pooled client has its own `query`, 37 tests failed and others passed without proving anything. Every "nothing was sent" assertion now has a control.
Merges: 779e66c, e5c090c, b119959, 2b9bf11, and the merge of a65cdf8.
Public surface: `provision` creates the first CEO; one company per installation; `updateTenantConfiguration` is no longer exported.

### phase-2-platform (P) — backend-platform-engineer — Reviews complete, December 27, 2026

Branch: agent/backend-platform-engineer/phase-2-platform. Specification: PHASE-2-identity.md §11.2; Phase 0 §4.11.
Commits checked (all read by the PM): c5c4bfc P1; a4c82ae, 0347c1f P2; fcbf456, 9b499db, 70e8c1f, c656d51, 4374ec7 P3a to P3c; 8b45ae1 P3d; 11f8262 P4; 2d23a47, 6268f3a review fixes; b85616f P5; 99a874b, e7a426c review fixes; a61c5b1 P6; 83c3c6e, 2727bb2, e27706a; b177681, 638dd77 review fixes.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | P1, P2: correctness | Tests and a comment | 0347c1f |
| 2 | P3a to P4: security | Gaps in the authentication capability and the scripts | 2d23a47 |
| 3 | P5 and the password turn | The user check could wait for ever on a dead socket; a turn could end while its thread still worked | 99a874b, e7a426c |
| 4 | P6 and the database client | No way past the user check. 1 major, older than Phase 2: an outbox claim whose answer was lost stayed locked until a restart. 5 minor | b177681, 638dd77; two accepted (the cookie's clock; a refresh whose COMMIT answer is lost ends the session) |

Merges: fc56663, a5fd290, bed9ad3, c3cccae, fce3bb7, 8daabae.
Public surface: deps.auth, deps.email, cookie routes, the required userAuthority port, optionalPorts, script module view and hidden prompt; variables APP_ORIGIN, TWO_FACTOR_KEYS, PASSWORD_THREADS, LEDGER_TEST_SECOND_COMPANY.
PM ruling: a pooled client refuses a submittable and a callback inside a config object; nothing uses them.

### phase-2-identity (I) — backend-module-engineer (second instance) — Reviews complete, December 27, 2026

Branch: agent/backend-module-engineer/phase-2-identity. Specification: PHASE-2-identity.md.
Commits checked (all read by the PM): 1fea486 I1; c442916, 694463b I2; 76fc856 I3; ea23201 I4a; ec71589, 411136b, 9bd729a I4b; a5ce8ab I5; 22b3f0d I6; 54bd08b, 5965298 I7; 9d4edf1 I8; aed7080, ed6853d I9; 4e44110, fb2dd03 review fixes; 6cb1942 I10; cb532b3, ad0b1aa, 877e8d1, d4123cd review fixes.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | I1, I2: domain and migrations | No major | 694463b |
| 2 | I3, I4: sign-in, two-factor | A revoked session could still finish a replacement; a double read | 9bd729a |
| 3 | I5 to I7: accounts, links, operator | No hole; 4 major, all rules with no test; 4 minor. PM: 200 new accounts a company a day (OQ2-53) | 4e44110, fb2dd03 |
| 4 | I8, I9: routes | 2 major: no clock option; the new limit not built yet. 6 minor | ed6853d, 4e44110 |
| 5 | I10 and T3: scripts | 2 major about tests, 6 minor; one untrue sentence of the script | cb532b3 |
| 6 | The whole module: efficiency, quality, every credential after every change | 1 major: a two-factor reset left a set-up token alive for up to an hour. 7 minor; seven domain functions nothing called | ad0b1aa, 877e8d1 |

Merges: 4e77f4d, 5a70b90, 0b15e2e, b8e1269, 67ecbbb, c28c9f6, 4eec353.
Public surface: the routes of §6.1, the events of §7.1, getUserContext(s), getDisplayNames, listActiveUsers, the ports identity.archivedWork and identity.archivedEquipment, admin.ts for the scripts, `npm run -s identity`.
Follow-up: helpers shared by the two scripts move to server/platform/system when a third script needs them.

### phase-2-spec-v0.8 — backend-architect — Merged, December 26, 2026

Branch: agent/backend-architect/phase-2-amendments (head 4324f08, v0.8.5). The owner's addition A (D-22), B (D-23) and the PM's ruling on password threads (OQ2-31). Documents only.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | Correctness | 4 major, 9 minor | Corrected in v0.8.1 |
| 2 | Security and doctrine | 1 major: a stolen CEO session and a PM's mailbox turned the PM's app into an e-mailed code. 6 minor | v0.8.2: every role change needs the CEO's password and code |
| 3 | Efficiency, buildability, wording; first look at the password threads | 2 major: a password turn could leak; a shutdown hook that does not exist. 6 minor | v0.8.4: `withTurn` |
| Recheck | The thread design again | 3 minor | v0.8.5 |

### phase-2-spec-v0.7 — backend-architect — Merged, approved by the owner December 26, 2026

Phase: 2 Identity, with the Phase 0 and Phase 1 amendments. The owner answered the eight questions on December 26, 2026 (D-18 to D-21); documents only
Branch: agent/backend-architect/phase-2-amendments   (head 289c0c3; unmerged until the owner approves Phase 2)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 455944e, c56de72, 09c985b, bd0afb0, ea6488e | Phase 2 v0.7: one company per instance, archive and reactivate, two-factor sign-in; UC2-24 and UC2-25 removed | Accepted, review rounds start | PM decisions OQ2-44 to OQ2-50 as recommended. The end of an archive also waits for an open shift (added to D-19) |
| 2 | 92ad8c0, d5291f3, dff2c62 | v0.7.1, round 1 | Accepted | Set-up tokens carry no uniqueness rule (the worker holds no user lock) |
| 3 | a1f4e9f, e392bef | v0.7.2, round 2 | Accepted | The trigger allows a replacement only with a CEO made in the same transaction |
| 4 | 4a4879a, 2ed2df4, 289c0c3 | v0.7.3, round 3 | Accepted | |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer, on ea6488e) | 2 major (mistyped set-up codes blocked sign-in; link tokens overwrote each other), 11 minor, and 6 points from the other architects | dff2c62 | Accepted |
| 2 | Security and doctrine (independent Sonnet reviewer, on dff2c62) | 5 major (an unlocked CEO screen could strip a manager's second factor by archive and reactivate; an outsider could block a signed-in CEO's actions; a recovery code reached a CEO change in two steps; no record of a changed address; the rescue could lose to a hostile CEO), 4 minor. PM decisions: password and code for every reactivation; a count per user for checks inside a session; a 24-hour hold; an address history; `create-recovery-ceo --replace` | e392bef | Accepted |
| 3 | Efficiency, wording and agreement with Phases 3, 4, 4a and 5 (independent Sonnet reviewer, on e392bef) | 4 major (a test file missed; the length of a recovery code; a test through a port that does not exist yet; the owner's text), 11 minor, 10 cuts | 289c0c3 | Accepted — reviews complete. **Waiting for the owner's approval; no code** |

Later drafts brought into line and merged as drafts: Phase 3 v0.8.1 (e7a8f29), Phase 4 v0.8.1 (59e5612), Phase 4a v0.7.1 (b0419bb), Phase 5 v0.7.2 (a979f1f). Each of these changes was read by the PM and covered by round 3 above. **Two more rounds are owed before each of those phases is approved.** To confirm with the owner: C4-31, a reactivated person may correct work rejected before they left (a reading of the frozen REJECTION_DOMAIN).

PM to do on approval: merge the branch; the document changes of Phase 2 §11.4; the operator's identity-check procedure (OQ2-52); on Replit, the new secret `TWO_FACTOR_KEYS` beside `APP_ORIGIN`.

### phase-2-amendments — backend-architect — Reviews complete, waiting for the owner

Phase: 2 Identity — the Phase 0 and Phase 1 amendments that Phase 2 §1.5 needs. **Drafts: unmerged until the owner approves Phase 2.**
Branch: agent/backend-architect/phase-2-amendments   (from backend @ 2e6a508)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | c885c03 | docs(backend): Phase 0 spec - amendment for Phase 2 (draft) | Changes requested (round 1) | New §4.11. Checked against the merged registry code |
| 2 | b0f3b3c | docs(backend): Phase 1 spec - amendment for Phase 2 (draft) | Changes requested (round 1) | New §9.17 for the gate changes |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (PM) | The agent reported seven gaps between the merged code and Phase 2 §11. PM decisions: the module tests that replace four gate cases land in T1, **before** H3 removes the gate copies; the `planPorts` exception names one token only; `PublicRoute` declares an `origin` rule that the platform enforces, and an `/auth` route without one is refused at start-up; the system context is `platform.userAuthority`; a `lockAndConfirm` refusal poisons the unit; the reason why no lock cycle arises is corrected (foreign keys take `FOR KEY SHARE`). The build-order corrections go into a Phase 2 v0.6.1 draft; no owner question changes | 6593956 and a260821 (v0.6.1 draft). The agent also found that T2's key would break three gate calls before H3 removes them | Accepted |
| 2 | Security and doctrine (independent Sonnet reviewer, on a260821) | No blocker, 4 should fix, 6 minor: I9 breaks a test that pins the module registry; `deps.auth` contexts have no end and no request id; the unit with no company lacks four of `run()`'s protections; the refusal is not tested where it is built. All ten accepted. PM adds `getDisplayNames` for Phase 3 | 88a545f; the agent put PS-10's refusals in a fixed order, so that a missing user stays `401` | Accepted |
| 3 | Efficiency, wording and the effects of round 2 (independent Sonnet reviewer, on 88a545f), and G1-03 (found by the Phase 3 architect) | 1 major (P5 breaks the platform's own tests, repaired only at P6), 16 minor; G1-03 pins the whole migration list. Cost: one more unit, four round trips, on every signed-in request; accepted | 9847e56. A search for every other pinned list found eight more test files; each now has a commit | Accepted. PM decisions: standard input through a helper in `platform/config/`; at P5 the active-company case of `entry-points.db.test.ts` is **not dropped**: it asserts that the request is refused (`500`, then `401` from I9) until P6 restores the `200`. Written in b967140, with `listActiveUsers(uow, { roles, afterUserId, limit })` for Phase 3's lists of workers and managers (gate row G2-150); the PM read it and accepts it. Then 15451a8: `getUserContexts` for Phase 4a (G2-151), read and accepted |

### phase-2-spec — backend-architect — Merged

Phase: 2 Identity Module — specification, written while Phase 1 is finished (the owner asked on December 25, 2026 to keep moving)
Branch: agent/backend-architect/phase-2-spec   (from backend)

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 35aa11f | docs(backend): Phase 2 spec sections 1-4 (scope, sources, data model, domain model) | Accepted, continue (with nine notes for commit 2) | PM read all of it. PM decisions: every OQ2 question marked PM as recommended, including OQ2-06 (the provisioning script creates the first CEO in the provisioning transaction, instead of a `TenantProvisioned` subscriber). For the owner with the finished specification: OQ2-01 (one address signs in to one company), OQ2-02 (no reactivation; a leaver's address is freed) and the e-mail provider. Notes: personal data on the command line; erasure; where the link's token sits; a bounded queue for password work; lock order at refresh |
| 2 | 987bf2d | docs(backend): Phase 2 spec v0.2 - use cases, API, events, audit; PM review points 1-9 | Accepted, continue (with five notes for commit 3) | PM decisions: OQ2-28 to OQ2-35 as recommended. For the owner: the retention and erasure policy (OQ2-27). Notes: a deadlock between two CEOs revoking each other's sessions; 429 instead of a silent 202 for a repeated invitation; the e-mail sent inside an open transaction; overlapping attempts; upgrading Phase 1 companies. `bcryptjs` is still to be measured (PA2-07) |
| 3 | 8060133, bed2cfd | docs(backend): Phase 2 spec v0.3 - gate tests, prototype differences, commit plan | Accepted — job complete, review rounds start | The five notes are answered; PM decisions: OQ2-36 to OQ2-38 as recommended. `idle_in_transaction_session_timeout` is 0 on the local mirror (checked by the PM); Replit still to check |

PM to do before Phase 2 is built: the owner's approval, `bcryptjs` included (it is a download); the Phase 0 and Phase 1 specification amendments (§1.5); on Replit, the hidden-typing check (§5.8), the timeout above and the new variable `APP_ORIGIN`.

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer) | 5 blockers, 6 major, a group of minors: port wiring between steps 2 and 9, a tenant test without `sid`, gate G1-24, `drizzle.config.ts`, e-mail as a port; most in the commit plan. Data model, grants and lock order found sound. PM decisions: an optional state for `userAuthority` until P6; e-mail as a `ModuleDeps` member; `lockAndConfirm` throws `ForbiddenError` | All answered in dd728a4 and b551d6f (v0.4); one disagreement, on the grant for `company_guards`, accepted | Accepted. PM decisions: OQ2-39 as recommended; G2-68 is a module test, because a gate file cannot import a module's internals |
| 2 | Security and doctrine (independent Sonnet reviewer) | No blocker, 5 major, 7 minor: sign-out with a rotated cookie, no operator recorded for script actions, an address in a transport error, no way to recover a CEO, addresses held by a terminated company. No cross-company read or write found. PM decisions: 14 points sent; three new owner questions (CEO recovery, address release, password re-entry for CEO changes) | All 14 points answered in 152ceab (v0.5) | Accepted. One follow-up from the PM: a stranger's reset requests must not use up a CEO's invitations, so the link counter is split (070dd97, v0.5.1, accepted) |
| 3 | Efficiency and wording, and the effects of round 2 (independent Sonnet reviewer, on 152ceab) | No blocker, 4 major (the owner table can be misread and is incomplete in places; the throttle can be read two ways), 19 minor. PM decision added: every lock on a user row is `FOR NO KEY UPDATE`, so a user's own requests can't hold off their deactivation | All 23 answered in ddd2363 (v0.6) | Accepted — job complete, merged as f0e402c. The PM checked in PostgreSQL that locks follow the sort order. **Waiting for the owner's approval; no Phase 2 code before it** |
