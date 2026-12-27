# THE LEDGER — BACKEND MERGE LOG

Maintained by: the Project Manager (main session)
Branch: `backend` (GitHub) — the "main" of the theoretical GitHub
Process: `docs/backend/BACKEND_AGENT_ROSTER.md` (v1.1), The Job Lifecycle

---

## PURPOSE

This is the record of the theoretical GitHub. Every job assigned to a subagent, every commit the PM checked, every review round, every merge into `backend` and every notification sent is written here. Every agent reads it at the start of a job, so later agents know what earlier agents built.

Only the PM edits this file.

**Closed phases are archived.** This file keeps the job index for every phase and the full entries of phases that are not closed yet. The entries of a closed phase live in `merge-log/PHASE-<n>.md` (0 and 1 so far); agents open those only for an entry the PM points them to.

---

## JOB INDEX

| Job | Phase | Agent | Branch | Status | Merge SHA |
|---|---|---|---|---|---|
| phase-2-platform (P) | 2 Identity | backend-platform-engineer (new instance) | agent/backend-platform-engineer/phase-2-platform | Merged — reviews complete | 8daabae |
| phase-2-spec-v0.8 | 2 Identity | backend-architect | agent/backend-architect/phase-2-amendments | Merged — v0.8.5, under the owner's approval of Dec 26, 2026 | 60570ba |
| phase-2-tenant (T) | 2 Identity | backend-module-engineer | agent/backend-module-engineer/phase-2-tenant | Merged — reviews complete | 2b9bf11 |
| phase-2-harness (H) | 2 Identity | backend-test-engineer | agent/backend-test-engineer/phase-2-harness | Open | — |
| phase-2-identity (I) | 2 Identity | backend-module-engineer (second instance) | agent/backend-module-engineer/phase-2-identity | Merged — reviews complete | 4eec353 |
| phase-4-spec-v0.9 | 4 Review Centre | backend-architect | agent/backend-architect/phase-4-spec | Merged as a draft | d3590a9 |
| phase-3, 4a and 5 specs, D-23 | 3, 4a, 5 | backend-architect | agent/backend-architect/phase-{3,4a,5}-spec | Merged as drafts | 5e6fee6, 9f2213a, 19bb8d0 |
| phase-1-spec | 1 Tenant | backend-architect (new instance) | agent/backend-architect/phase-1-spec | Merged — approved by owner Oct 25, 2026 | f3a4ef1 |
| phase-0-platform | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0 | Merged | 03af379 |
| phase-0-amend-2 | 0 Infrastructure | backend-architect | agent/backend-architect/phase-0-amend-2 | Merged | ea59770 |
| phase-1-migrate-test | 1 Tenant | backend-platform-engineer | agent/backend-platform-engineer/phase-1-migrate-test | Merged | 1972d42 |
| phase-1-company-fk | 1 Tenant | backend-platform-engineer | agent/backend-platform-engineer/phase-1-company-fk | Merged | 681981e |
| phase-1-fixtures | 1 Tenant | backend-test-engineer | agent/backend-test-engineer/phase-1-fixtures | Merged | 26405fa |
| phase-1-amend-1 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-1 | Merged | 312267f |
| phase-1-amend-2 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-2 | Merged | a3e7241 |
| phase-1-amend-3 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-3 | Merged | 9990512 |
| phase-1-amend-4 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-4 | Merged | bda5e85 (spec v0.7.4, 76387ed, read by the PM) |
| phase-1-gate | 1 Tenant | backend-test-engineer | agent/backend-test-engineer/phase-1-gate | Merged | 1f3fc2f |
| phase-1-tenant | 1 Tenant | backend-module-engineer | agent/backend-module-engineer/phase-1-tenant | Merged | a4f7016 |
| phase-1-entry-points | 1 Tenant | backend-platform-engineer | agent/backend-platform-engineer/phase-1-entry-points | Merged | a4f7016 (in job B) |
| phase-0-role-check | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-role-check | Merged | 1e59503 |
| phase-2-spec | 2 Identity | backend-architect | agent/backend-architect/phase-2-spec | Merged | f0e402c |
| phase-2-amendments | 2 Identity | backend-architect | agent/backend-architect/phase-2-amendments | Merged — approved by owner Dec 26, 2026 | 740ea9d |
| phase-2-spec-v0.7 | 2 Identity | backend-architect | agent/backend-architect/phase-2-amendments | Merged — approved by owner Dec 26, 2026 | 740ea9d |
| phase-3-spec | 3 Operational | backend-architect (new instance) | agent/backend-architect/phase-3-spec | Merged | 8fee9a3 |
| phase-4-spec | 4 Review Centre | backend-architect (new instance) | agent/backend-architect/phase-4-spec | Merged | 247676f |
| phase-4a-spec | 4a Inventory & Asset | backend-architect (new instance) | agent/backend-architect/phase-4a-spec | Merged | 9c34f1d |
| phase-5-spec | 5 Financial Normalization | backend-architect (new instance) | agent/backend-architect/phase-5-spec | Merged as a draft; waits for the owner's answers | 7759216 |
| phase-1-policy | 1 Tenant | backend-test-engineer | agent/backend-test-engineer/phase-1-policy | Merged | f1371ee (in job A) |
| phase-1-stub | 1 Tenant | backend-test-engineer | agent/backend-test-engineer/phase-1-stub | Merged | f1371ee (in job A) |
| phase-1-platform | 1 Tenant | backend-platform-engineer | agent/backend-platform-engineer/phase-1-platform | Merged | f1371ee |
| phase-1-amend-1 | 1 Tenant | backend-architect | agent/backend-architect/phase-1-amend-1 | Merged — approved by owner Dec 12, 2026 | 42f5c51 |
| phase-0-deps-1 | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-deps-1 | Merged | 13e0f07 |
| phase-0-gate-fix-1 | 0 Infrastructure | backend-test-engineer | agent/backend-test-engineer/phase-0-gate-fix-1 | Merged | 12cd298 |
| phase-0-fix-3 | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-fix-3 | Merged | cdce25e |
| phase-0-amend-1 | 0 Infrastructure | backend-architect | agent/backend-architect/phase-0-amend-1 | Merged — approved by owner Nov 28, 2026 | 14e12ba |
| phase-0-fix-2 | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-fix-2 | Merged | e8ca0fc |
| phase-0-fix-1 | 0 Infrastructure | backend-platform-engineer | agent/backend-platform-engineer/phase-0-fix-1 | Merged | fc9fa54 |
| phase-0-gate-tests | 0 Infrastructure | backend-test-engineer | agent/backend-test-engineer/phase-0 | Merged | e3e1312 |
| phase-0-replit | 0 Infrastructure | backend-architect | agent/backend-architect/phase-0-replit | Merged | 99746d9 |
| phase-0-spec | 0 Infrastructure | backend-architect | agent/backend-architect/phase-0-spec | Merged — approved by owner Oct 21, 2026 | 5768030 |

Status values: **Open** (assigned, commits in progress) → **In review** (review rounds running) → **Merged** → or **Abandoned** (with reason).

---

## ENTRY TEMPLATE

Copy this block for each job, newest at the top of the Entries section.

```
### <job> — <agent> — <status>

Phase: <n> <module>
Branch: agent/<agent>/<job>   (from backend @ <sha>)
Specification: docs/backend/phases/<file>

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness | | | |
| 2 | Security and doctrine | | | |
| 3 | Efficiency and quality | | | |

Verification on merge: npm run check / build / unit / gate — <results>
Merge: <merge sha> into backend on <date>
Public surface changed: <exports, events, routes, tables>
Notified: <agents and what they were told>
Follow-ups: <anything deferred, with owner>
```

---

## ENTRIES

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

### phases 3, 4, 4a and 5, D-22 and D-23 — backend-architect — Merged as drafts, December 26, 2026

Drafts: Phase 3 v0.9.3 (e292ae6), Phase 4 v0.9.5 (7d8d282), Phase 4a v0.7.3 (e5729b0), Phase 5 v0.7.7 (2d3f448). Documents only. Their owner questions stay open in each §12.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | Correctness | 2 major: hours typed in by a manager got round every limit; a gate row contradicted the new overlap rule. 9 minor | Corrected |
| 2 | Security and doctrine | 1 major: a manager could alone confirm paying twice for hours they had typed. 6 minor | Corrected |
| 3 | Efficiency, wording, agreement | 5 major: warnings not buildable in order and simplified (worked out when read); an overrunning job left the worker's Today list; an untrue owner sentence; an empty notice shown to a PM. The fifth (corrections with moved times) was wrong: a correction has no field for times, checked by the PM in Phase 5 §3.4. 7 minor | Corrected; the PM read the text |

PM numbers and rulings: BACKEND_OPEN_DECISIONS.md, D-22 and D-23. These rounds cover the D-22 and D-23 changes, and round 3 of the D-18 to D-21 changes covered agreement only: one of the two rounds then owed on those was done on December 27, 2026 (below); **one is still owed before each phase is approved.**
Known limit for the owner when Phase 4 and 5 are approved: hours claimed above a shift's own length are shown to the approver, not compared with other shifts.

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

### phase-5-spec — backend-architect — Merged as a draft

Phase: 5 Financial Normalization Module — specification, written while Phases 2 to 4a wait for the owner
Branch: agent/backend-architect/phase-5-spec   (from backend, after the Phase 4a merge)
Briefed December 25, 2026: sections 1 to 4 first, then review.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 90f026f, e191a72, e08c6d4, 7ed4e23, 98fd207, 66b44f9 | Phase 5 spec sections 1 to 4 and the open questions | Accepted, continue | PM read all of it against CORRECTION, TIMESHEET, EXPENSE and JOB. PM decisions: OQ5-11 to 18 as recommended. For the owner: OQ5-01 to 10. Changed: no margin is shown for a job with no invoiced line; the client names the correction count it saw; "not yet exported" instead of "unpaid"; a list of corrections made after an export |
| 2 | 0e4c476 … 8b9fd1e | v0.3: sections 5 to 12 | Accepted for review | PM read sections 5 to 12. OQ5-19 and OQ5-20 decided as recommended |
| 3 | 5984f0e … b6923a6 | v0.4: round 1 corrections | Accepted | PM read the diff |
| 4 | … 58ba2ff | v0.5: round 2 corrections | Accepted | PM read the diff. PM decision: the password check at an export is a function Identity exports, built in part 5.5; no new platform port, and the Phase 2 specification does not change |
| 5 | a2dc0c1 … 8a3d5d0 | v0.6: round 3 corrections | Accepted | PM read the diff |
| 6 | e2b67f0 | v0.6.1: the password check as a port that Identity owns | Accepted | The architect showed that plain functions would need hidden module state; the PM changed the decision. Still no platform file and no change to Phase 2 |

Review rounds
| Round | Focus | Reviewer | Findings | Outcome |
|---|---|---|---|---|
| 1 | Correctness | Independent Sonnet agent | 1 blocker, 4 major, 17 minor: a per-use equipment record could not be cancelled; a client recharge returned to the full amount; an export could take an entry voided while it waited; more than 200 jobs in a file failed; no test took a real correction to a stock level | All accepted, corrected in v0.4 |
| 2 | Security and doctrine | Independent Sonnet agent | 5 major, 8 minor: one approval could make two pay entries; status could disagree with the corrections; own money refused only in code; no password at an export; two protections with no test | All accepted, corrected in v0.5. New owner question OQ5-21 |
| 3 | Efficiency and wording | Independent Sonnet agent | 8 major, 22 minor, wording: formats and cursors not stated, an index that could not exist, two confusing names, rows of the owner's table not true to the text | Accepted but one (platform file ownership), corrected in v0.6 |

**Merged 7759216 on December 25, 2026 as a draft. No SQL, test or build was run: documents only.** Open for the owner: OQ5-01 to 10 and OQ5-21 (§12, last table, in plain words). No Phase 5 code before Phases 2 to 4a are built and this document is approved. In the same step the PM changed one phrase in Phase 4 §4.5 (`asset_elsewhere`: "assigned elsewhere now").

### phase-4a-spec — backend-architect — Merged as a draft

Phase: 4a Inventory & Asset Module — specification, written while Phases 2 to 4 wait for the owner
Branch: agent/backend-architect/phase-4a-spec   (from backend, after the Phase 4 merge)
Briefed December 25, 2026: sections 1 to 4 first, then review.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 30abf19, dd3f5b2, 5c3e56c, f4bedd7 | Phase 4a spec sections 1 to 4 and the open questions | Accepted, continue | PM read all of it. PM decisions: OQ4a-05 to 19 as recommended. For the owner: OQ4a-01 to 04. Added: who set a price, and a list of recent price changes for the CEO; what a quantity overflow does. New functions asked of Phases 2 and 3, four changes asked of Phase 4 (OQ4a-17, 18) |
| 2 | 9f23ab7, 8a16957, 148a0e0, a011047 | Phase 4a spec v0.2: sections 5 to 12 | Job finished, review rounds start | PM read all of it. PM decisions: OQ4a-20 (`applied` in the approval's answer), 21 (two price lists), 22 (Phase 3 drops `listJobIdsBySite`), 23 and 24 as recommended |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer, on a011047) | No blocker, 9 major, 12 minor: usage lost when a company is suspended, a deadlock between opposite transfers, races that answer `500`, gate rows that could not pass. PM decisions: the usage subscribers declare `any` (Phase 1's rule amended in 6a29cba, Phase 2's copy in 4920ca2); a transfer locks the item; a discontinued item may be replenished | 962aa3b, 11c903d (v0.3) | Accepted |
| 2 | Security and doctrine (independent Sonnet reviewer, on 11c903d) | No blocker, 8 should fix, 5 minor. No path found across companies or to a level change without a movement. Found: movements audited without the level before and after; a made-up outbox event; another PM's equipment taken through maintenance; a loss hidden on paper; cursors showing a shared counter (Phases 3 and 4 checked: none there). PM decisions: Phase 5 adds foreign keys to its records; the CEO lists movements made by people | da7b987, 47314d9 (v0.4) | Accepted |
| 3 | Efficiency, wording and the effects of round 2 (independent Sonnet reviewer, on 47314d9) | 5 major, about 18 minor: the opening-count advice gave wrong stock, the owner's table misstated two alternatives, missing shapes, closed places listed as short. PM decisions: drop `seq`, the list cap and `completion_restricted` | 382eefa, 11dad66 (v0.5) | Accepted — job complete, merged as a draft in 9c34f1d. **Waiting for the owner's four answers (OQ4a-01 to 04); no Phase 4a code before Phases 2 to 4 are built** |

After the reviews: 4b7e3a2 (v0.6), merged in 38d8fa4: the movement kind `correction` and its subscriber (§4.16), built in Phase 5 part 5.4, not in 4a. Read by the PM; it is reviewed again with Phase 5's three rounds.
From Phase 5's rounds 1 and 2: cc23778 (v0.6.1) and 514d6c4 (v0.6.2), read by the PM and merged (8fdc9ac, 46cd608).

### phase-4-spec — backend-architect — Merged as a draft

Phase: 4 Review Centre Module — specification, written while Phases 2 and 3 wait for the owner
Branch: agent/backend-architect/phase-4-spec   (from backend, after the Phase 3 merge)
Briefed December 25, 2026: sections 1 to 4 first, then review. The input includes the obligations that Phase 3 leaves to Phase 4 (Phase 3 §1.5).

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | 6b95d3d, 6a0ea9b, 54daed8, d09d101 | Phase 4 spec sections 1 to 4 and the open questions | Accepted, continue | PM read all of it. PM decisions: OQ4-02 to 05, 08 to 10, 12 to 16 and 18 to 26 as recommended. For the owner: OQ4-01, 06, 07, 11, 17. Changed: a cost or an issue is accepted from anyone who was ever assigned to the job, and flagged, because a phone with a wrong clock would otherwise lose it |
| 2 | 1b309c5, e3363db, 6d3b832, 11d7459 | Phase 4 spec v0.2: sections 5 to 12 | Job finished, review rounds start | PM decisions: OQ4-27 (`getLastRemoval`), 28 (no audit entry for a file that arrives later; the approval lists the files present) and 29 (`deps.fileStorage`) as recommended |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer, on 11d7459) | No blocker, 4 major, 15 minor. All four majors are ways to lose a worker's hours or costs without a word. Approval order, PostgreSQL behaviour, locks, money and port wiring found sound. PM decisions: cancelling warns like closing; approve carries `seenFileIds`, so nobody approves a file they were not shown | ca44e4c, 23d2740 (v0.3) | Accepted. OQ4-30: `close` also carries the acknowledged losses into `job_closed` |
| 2 | Security and doctrine (independent Sonnet reviewer, on 23d2740) | No blocker, 8 should fix, 7 minor. No path found to a financial record without an authorised person, to money for a worker, or across companies. Found: a CEO-only cost sent afresh under the limit went unseen; an empty answer from the effects port was accepted; decided content could grow by insert; rejecting was not covered by the rule on approving. PM decisions: rule 5 covers opening, approving and rejecting; one `reviewToken` proves what the reviewer was shown; only a CEO cancels a job with losses | 149472d, 154ce1a (v0.4) | Accepted. An item must be opened before it is approved |
| 3 | Efficiency, wording and the effects of round 2 (independent Sonnet reviewer, on 154ce1a) | 5 major, about 20 minor: three gate rows against the rules, a review token that two engineers could build differently, analytics over the whole history, flags read per row, photos lost without a warning. PM decision: approving one of several same-day costs does not make the others stale | d0c22fe, 23208f4 (v0.5) | Accepted — job complete, merged as a draft in 247676f. **Waiting for the owner's six answers (OQ4-01, 06, 07, 09, 11, 17) and OQ3-35; no Phase 4 code before Phases 2 and 3 are built** |

After the reviews: b23fda0 (v0.6, for Phase 4a), merged in 0a9af08. A report line is refused only for an unknown id (follows the owner's OQ4a-02); five flags for the reviewer, in the review token; names, status and a suggested location in the detail; `stockLocations` on approval; `ApprovalRefused` separates a refusal by the effects port from a fault. Read and accepted by the PM. Then a2e9ba6 (v0.7), merged in 779c88c: the answer to a report approval carries `applied`, the locations and prices really used, checked line by line and stored nowhere in this module.

### phase-3-spec — backend-architect — Merged as a draft

Phase: 3 Operational Module — specification, written while Phase 2 waits for the owner (the owner asked on December 25, 2026 to move straight on)
Branch: agent/backend-architect/phase-3-spec   (from backend @ 2e6a508)
Briefed December 25, 2026: sections 1 to 4 first, then review. What a project manager may see or do goes to the owner as a question (roles redesign pending). Everything that depends on an unapproved Phase 2 answer is marked.

Commits checked
| # | SHA | Message | PM verdict | Notes |
|---|---|---|---|---|
| 1 | ba59264, 2c4958c, cc24d23, cbb25af | Phase 3 spec sections 1 to 4, and two fixes | Accepted, continue | PM read all of it. PM decisions: the PM questions OQ3-07 to OQ3-31 and OQ3-33 as recommended (OQ3-29 is answered in Phase 2); OQ3-32 (which rate prices a late shift) goes to the owner. D-06's technical wording recorded in BACKEND_OPEN_DECISIONS. Added: a PM may approve hours or a price they set themselves (an obligation of Phase 4); how a repeated create is recognised |
| 2 | 09e703d … cf9dc56 | Phase 3 spec v0.2: sections 5 to 12 | Job finished, review rounds start | PM decisions: the repeat rule (§4.11), `createOperationalModule` with `exposeClosurePort`, the `/workers/me` routes, the 62-day limit, `ShiftEnded` without `ShiftStarted` for a completed record, and C3-13 (the reason for cancelling an active job stays in the audit entry, as JOB_DOMAIN requires) as proposed. Eight questions for the owner |

Review rounds
| Round | Focus | Findings sent | Agent answer | Result |
|---|---|---|---|---|
| 1 | Correctness (independent Sonnet reviewer, on cf9dc56) | 1 blocker (two different answers for a worker's late shift), 8 major, 9 minor. Locks, closure and events found sound. PM decisions: one rule for the assignment a shift belongs to, without a time allowance; clashes are worker-and-job pairs; the creating PM may name another PM | 384a6fa, b951a24 (v0.3) | Accepted, with the agent's six readings |
| 2 | Security and doctrine (independent Sonnet reviewer, on b951a24) | 1 blocker (a PM could take over any client by adding a site to it), 6 should fix, 7 minor. Tenant isolation, the path to `closed` and worker invisibility of money found sound. PM decisions: a PM adds sites only for clients in their change scope; a PM sees no base rates; nobody acts on their own pay, a CEO included; exact insert columns | 92ce7ed, 206bf73, a967c49 (v0.4) | Accepted. Follow-up: UC3-14 joins the own-pay refusal |
| 3 | Efficiency, wording and the effects of round 2 (independent Sonnet reviewer, on a967c49) | 9 major, 14 minor: lists by role that Identity did not export, missing indexes, no sort keys, refusal codes, an owner's table without the alternatives | 35d76f8, 0a9d0ae (v0.5) | Accepted — job complete, merged as a draft in 8fee9a3. **Waiting for the owner's eight answers and approval; no Phase 3 code before Phase 2 is built and both are approved** |

After the reviews: 0c31cea and d16a7af (v0.6), merged in 115be0f. Phase 4 needs `listManagedJobIds`, `wasEverAssigned`, `getJobContexts`, a composite key on `shifts`, and a pending check when a `draft` or `scheduled` job is cancelled (JOB_DOMAIN requires it). `wasAssigned` is removed. Read and accepted by the PM. Then ed292fa (`getLastRemoval`) and 425fb12 (cancelling a job warns about rejected or withdrawn work that it would lose: `lossesForJob`, `409 UNRESOLVED_LOSSES`), merged in 022bf97. Then 3a6edcb (closing records the acknowledged losses), 04ae8b8 and 6660b10 (only a CEO cancels a job with losses, a new owner question OQ3-35; `overrideRemovedBy` also names whoever dropped an override by re-assigning the worker), merged in 3c8046c. Then 3c601b0 (an open shift is answered with its end and rate empty; `shiftEnded` is called after the shift row is written). Then 06e02c8 (v0.7: `lockSiteForUse`, `getSiteContexts`, `listOpenShifts`, `listJobIdsBySite` for Phase 4a), merged in d10264b.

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
