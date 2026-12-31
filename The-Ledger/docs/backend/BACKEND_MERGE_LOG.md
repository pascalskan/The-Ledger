# THE LEDGER — BACKEND MERGE LOG

Maintained by: the Project Manager (main session)
Branch: `backend` (GitHub) — the "main" of the theoretical GitHub
Process: `docs/backend/BACKEND_AGENT_ROSTER.md` (v1.1), The Job Lifecycle

---

## PURPOSE

This is the record of the theoretical GitHub. Every job assigned to a subagent, every commit the PM checked, every review round, every merge into `backend` and every notification sent is written here. Every agent reads it at the start of a job, so later agents know what earlier agents built.

Only the PM edits this file.

**Closed phases are archived.** This file keeps the job index for every phase and the full entries of phases that are not closed yet. The entries of a closed phase live in `merge-log/PHASE-<n>.md` (0 to 6 so far); agents open those only for an entry the PM points them to.

---

## JOB INDEX

| Job | Phase | Agent | Branch | Status | Merge SHA |
|---|---|---|---|---|---|
| email-and-clock (D-55, D-57) | 0 Infrastructure, 2 Identity | backend-platform-engineer | agent/backend-platform-engineer/email-and-clock | Merged — reviews complete | a02da507 |
| phase-6a-spec | 6a Client Portal | backend-architect | agent/backend-architect/phase-6a-spec | Merged as a draft; seven questions for the owner in its §12 | 7b629925 |
| phase-6 gate jobs G2 and G3 | 6 Accounting Integration | backend-test-engineer | agent/backend-test-engineer/phase-6-gate-prep | Merged | c5e911a9 |
| phase-6-accounting-send and -commands (M4a, M4b) | 6 Accounting Integration | backend-module-engineer (two instances) | agent/backend-module-engineer/phase-6-accounting-send; agent/backend-module-engineer/phase-6-accounting-commands | Merged, reviews complete | 9cc64566 |
| phase-6-accounting-sweep (M3b) | 6 Accounting Integration | backend-module-engineer | agent/backend-module-engineer/phase-6-accounting-sweep | Merged, reviews complete | 2258e418 |
| phase-6-accounting-settings (M3a) | 6 Accounting Integration | backend-module-engineer (second instance) | agent/backend-module-engineer/phase-6-accounting-settings | Merged, reviews complete | 8971c97b |
| phase-6 gate job G1 | 6 Accounting Integration | backend-test-engineer | agent/backend-test-engineer/phase-6-gate-prep | Merged | 416361af |
| phase-6-accounting-1 (M1, M2) | 6 Accounting Integration | backend-module-engineer | agent/backend-module-engineer/phase-6-accounting-1 | Merged, reviews complete | ee3598d5 |
| phase-6 periodic tasks (P1) | 6 Accounting Integration | backend-platform-engineer | agent/backend-platform-engineer/phase-6-tasks | Merged, reviews complete | a351d4e2 |
| phase-6 test preparation (T0) | 6 Accounting Integration | backend-test-engineer | agent/backend-test-engineer/phase-6-gate-prep | Merged | 37766add |
| phase-6-spec (plan, draft 0.4) | 6 Accounting Integration | backend-architect | agent/backend-architect/phase-6-spec | Merged; approved by the owner December 31, 2026 (v1.0) | cc954e19 |
| phase-5 closing points (0065, list of exports, list of requests) | 5 Financial Normalization | backend-module-engineer (two instances) | agent/backend-module-engineer-2/phase-5-financial-5; agent/backend-module-engineer/phase-5-financial-6 | Merged, reviews complete | f5f119c7 and 5f414eb1, in 1700beb8 |
| phase-5 gate job G5, in two halves | 5 Financial Normalization | backend-test-engineer (two instances) | agent/backend-test-engineer/phase-5-gate-5; agent/backend-test-engineer-2/phase-5-gate-4 | Merged | 8a09450d |
| phase-5-financial-5 (M5) | 5 Financial Normalization | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-5-financial-5 | Merged, reviews complete | 5ffc36d5 |
| phase-5 gate job G4, in two halves | 5 Financial Normalization | backend-test-engineer (two instances) | agent/backend-test-engineer/phase-5-gate-4; agent/backend-test-engineer-2/phase-5-gate-4 | Merged | 759852de, 433c9030 |
| phase-5-financial-4, phase-5-stock-corrections (M4a, M4c; M4b) | 5 Financial Normalization | backend-module-engineer; backend-module-engineer (second instance) | agent/backend-module-engineer/phase-5-financial-4; agent/backend-module-engineer-2/phase-5-stock-corrections | Merged, reviews complete | c6e5f8cb |
| phase-5-financial-3 (M3) | 5 Financial Normalization | backend-module-engineer | agent/backend-module-engineer/phase-5-financial-3 | Merged, reviews complete | 43320a97 |
| phase-5-financial-2 (M2) | 5 Financial Normalization | backend-module-engineer | agent/backend-module-engineer/phase-5-financial-2 | Merged, reviews complete | 43320a97 |
| phase-5 gate jobs T0, G1; G2; G3 | 5 Financial Normalization | backend-test-engineer (two instances) | agent/backend-test-engineer/phase-5-gate-prep; agent/backend-test-engineer-2/phase-5-gate-2; agent/backend-test-engineer/phase-5-gate-3 | Merged | f375140d, 25e03058, 8ccce6f4 |
| phase-4a closing points | 4a Inventory & Asset | backend-module-engineer | agent/backend-module-engineer/phase-4a-closing | Merged, reviews complete | 0268df47 |
| phase-4a gate jobs G3, G4 | 4a Inventory & Asset | backend-test-engineer (two instances) | agent/backend-test-engineer/phase-4a-gate-3, agent/backend-test-engineer-2/phase-4a-gate-4 | Merged | a56b7326, a472dc0c, 329b4ccb |
| phase-5-financial-1 (P, M1) | 5 Financial Normalization | backend-module-engineer | agent/backend-module-engineer/phase-5-financial-1 | Merged with M2, reviews complete | 43320a97 |
| phase-4a-inventory-4 (M4) | 4a Inventory & Asset | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4a-inventory-4 | Merged, reviews complete | ebd6c87c |
| phase-4a-inventory-3 (M3) | 4a Inventory & Asset | backend-module-engineer | agent/backend-module-engineer/phase-4a-inventory-3 | Merged, reviews complete | 548d2524 |
| phase-4a gate job G2, and M2c | 4a Inventory & Asset | backend-test-engineer (second instance); backend-module-engineer (second instance) | agent/backend-test-engineer-2/phase-4a-gate-2; agent/backend-module-engineer-2/phase-4a-inventory-2 | Merged, reviews complete | 7fe66d2a, a6ce7dfe |
| phase-4a-gate-prep (T0a, T0) | 4a Inventory & Asset | backend-test-engineer | agent/backend-test-engineer/phase-4a-gate-prep | Merged (T0 with M3) | 32f1fb21, 08bb0a7f |
| phase-4a-gate-41 (T0b, G1) | 4a Inventory & Asset | backend-test-engineer (second instance) | agent/backend-test-engineer-2/phase-4a-gate-41 | Merged | 167f429c, 2ab080ec |
| phase-4a-inventory-2 (M2a, M2b) | 4a Inventory & Asset | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4a-inventory-2 | Merged, reviews complete | 56007d18 |
| phase-4-amend (A1) with its gate (A1-G) | 4 Review Centre | backend-module-engineer, backend-test-engineer | agent/backend-module-engineer/phase-4-amend, agent/backend-test-engineer/phase-4-amend-gate | Merged, reviews complete | 3106efd9 |
| phase-4a-inventory-1 (P1, M1a, M1b, M1c) | 4a Inventory & Asset | backend-module-engineer | agent/backend-module-engineer/phase-4a-inventory-1 | Merged, reviews complete | 7583d99d |
| plans after D-43 to D-51 (4a v1.0, 5 v1.0, 4 v0.15.0, 3 v1.1.6) | 4a and 5 | three backend-architects | agent/backend-architect/phase-{4a,5,4}-amend-d43 | Merged, approved by the owner December 30, 2026; reviews complete | 016bcedc, c6fb208c, 48102b11 |
| plans compared with the built Phase 4 (4a v0.11, 5 v0.10) | 4a and 5 | Project Manager | — | Documents only; both stay drafts | b304300c |
| after the reviews of the whole (R1, R2, gate-r) | 4 Review Centre | two backend-module-engineers, backend-test-engineer | agent/backend-module-engineer/phase-4-r1, agent/backend-module-engineer-2/phase-4-r2, agent/backend-test-engineer/phase-4-gate-r | Merged — reviews complete | c98771b3 |
| phase-4-m4b (M4b) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-m4b | Merged — reviews complete | 3ae12652 |
| phase-4-m4a (M4a) | 4 Review Centre | backend-module-engineer (third instance) | agent/backend-module-engineer-3/phase-4-m4a | Merged — reviews complete | 3ae12652 |
| phase-4-m3e (M3e) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-m3e | Merged — reviews complete | 3ae12652 |
| phase-4-m3d (M3d) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-m3d | Merged — reviews complete | 3ae12652 |
| phase-4-m3b2 (M3b2) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-m3b2 | Merged — reviews complete | 3ae12652 |
| phase-4-m3c (M3c) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-m3c | Merged — reviews complete | 476552eb |
| phase-4-m3b (M3b) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-m3b | Merged — reviews complete | 476552eb |
| platform-pool-busy (Phase 0 row 34) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/platform-pool-busy | Merged — reviews complete | 476552eb |
| phase-3-a5 (Phase 3's A5) | 4 Review Centre | backend-module-engineer (third instance) | agent/backend-module-engineer-3/phase-3-a5 | Merged — reviews complete | 476552eb |
| phase-4-m3a (M3a) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-m3a | Merged — reviews complete | 476552eb |
| phase-4-m2b2 (M2b2) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-m2b | Merged — reviews complete | 476552eb |
| phase-4-m2c (M2c) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-m2c | Merged — reviews complete | 476552eb |
| phase-4-m2b (M2b) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-m2b | Merged — reviews complete | 476552eb |
| phase-4-review-42a2 (M2a2) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-review-42a2 | Merged — reviews complete | 476552eb |
| phase-4-m2d (M2d, with Phase 3's A7) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-m2d | Merged — reviews complete | 476552eb |
| phase-3-a6 (Phase 3's A6 and A2) | 4 Review Centre | backend-module-engineer (third instance) | agent/backend-module-engineer-3/phase-3-a6 | Merged — reviews complete | 476552eb |
| phase-3-a4 (Phase 3's A4) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-3-a4 | Merged — reviews complete | 476552eb |
| gate rows G2a, 4.2, 4.3 (M3a, M3b, M3c), A2, A4 to A7 | 4 Review Centre | backend-test-engineer (two instances) | agent/backend-test-engineer/phase-4-gate-…, agent/backend-test-engineer-2/phase-3-gate-a5 | Merged — reviewed with the jobs they test | 476552eb |
| phase-4-review-42 (M2a) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-review-42 | Merged — reviews complete | bf6382e |
| phase-3-a3-a8 (Phase 3's A3 and A8) | 4 Review Centre | backend-module-engineer (third instance) | agent/backend-module-engineer-3/phase-3-a3-a8 | Merged — reviews complete | 7ca98ca |
| phase-4-answered-rules (M1d) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-answered-rules | Merged — reviews complete | f701f75 |
| phase-4-ceo-reentry (Phase 3's A1) | 4 Review Centre | backend-module-engineer (second instance) | agent/backend-module-engineer-2/phase-4-ceo-reentry | Merged — reviews complete | 90e5937 |
| plans after D-32 to D-42 (Phase 3 v1.1.3, 4 v0.14.3, 4a v0.10.3, 5 v0.9.3) | 4 Review Centre | four backend-architects | agent/backend-architect/…-d32 | Merged — reviews complete; 4a and 5 stay drafts | dc13594 |
| phase-4-platform (P1) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-platform | Merged — reviews complete | 37e7d5c |
| phase-4-ports (P2) | 4 Review Centre | backend-platform-engineer | agent/backend-platform-engineer/phase-4-ports | Merged — reviews complete | 37e7d5c, 05c325a |
| phase-4-gate-t0 (T0) | 4 Review Centre | backend-test-engineer | agent/backend-test-engineer/phase-4-gate-prep | Merged | 0ee1059 |
| phase-4-review-41 (M1a, M1b, M1c) | 4 Review Centre | backend-module-engineer | agent/backend-module-engineer/phase-4-review-41 | Merged — reviews complete | 6347e45 |
| phase-4-gate-41 (G0, G1) | 4 Review Centre | backend-test-engineer | agent/backend-test-engineer/phase-4-gate-41 | Merged — reviewed | 6347e45 |
| phase-4-spec-v0.13 | 4 Review Centre | backend-architect | agent/backend-architect/phase-4-spec | Merged as a draft; ten questions for the owner in its §12 | a105470, 1d6ac54, 3d8fe20 |
| phase-2-platform (P) | 2 Identity | backend-platform-engineer (new instance) | agent/backend-platform-engineer/phase-2-platform | Merged — reviews complete | 8daabae |
| phase-2-spec-v0.8 | 2 Identity | backend-architect | agent/backend-architect/phase-2-amendments | Merged — v0.8.5, under the owner's approval of Dec 26, 2026 | 60570ba |
| phase-2-tenant (T) | 2 Identity | backend-module-engineer | agent/backend-module-engineer/phase-2-tenant | Merged — reviews complete | d900647 |
| phase-2-harness (H) | 2 Identity | backend-test-engineer | agent/backend-test-engineer/phase-2-harness | Merged — reviews complete | aaa66b7 |
| phase-2-identity (I) | 2 Identity | backend-module-engineer (second instance) | agent/backend-module-engineer/phase-2-identity | Merged — reviews complete | 61b5029 |
| phase-3-platform (P1) | 3 Operational | backend-platform-engineer | agent/backend-platform-engineer/phase-3-platform | Done inside M1 (a7a4f98) | |
| phase-3-operational-31 (M1) | 3 Operational | backend-module-engineer | agent/backend-module-engineer/phase-3-operational-31 | Merged — reviews complete | 9d5292d |
| phase-3-gate-31 (G1) | 3 Operational | backend-test-engineer | agent/backend-test-engineer/phase-3-gate-31-fixes | Merged — reviewed | e2f61a2 |
| phase-3-operational-32 (M2) | 3 Operational | backend-module-engineer (second instance) | agent/backend-module-engineer/phase-3-operational-32 | Merged — reviews complete | 051453b |
| phase-3-gate-31, continued (G2) | 3 Operational | backend-test-engineer | agent/backend-test-engineer/phase-3-gate-31 | Merged — reviewed | eeb1a4a |
| phase-3-operational-33 (M3) | 3 Operational | backend-module-engineer | agent/backend-module-engineer/phase-3-operational-33 | Merged — reviews complete | 3512c7e |
| phase-3-gate-33 (G3) | 3 Operational | backend-test-engineer (second instance) | agent/backend-test-engineer-2/phase-3-gate-33 | Merged — reviewed | aa48c49 |
| phase-3-operational-34 (M4) | 3 Operational | backend-module-engineer (second instance) | agent/backend-module-engineer/phase-3-operational-34 | Merged — reviews complete | cc7b69e |
| phase-3-gate-34 (G4) | 3 Operational | backend-test-engineer (second instance) | agent/backend-test-engineer-2/phase-3-gate-34 | Merged — reviewed | 0c9ef21 |
| phase-3-gate-closing | 3 Operational | backend-test-engineer | agent/backend-test-engineer/phase-3-gate-closing | Merged — reviewed | 3cb5392, 866a03c |
| phase-3-spec-v1.0 | 3, 4, 4a, 5 | backend-architect (four instances) | agent/backend-architect/phase-{3,4,4a,5}-spec | Phase 3 v1.0 merged (approved); Phases 4, 4a and 5 merged as drafts | 50de012, d9764a2 and two after 2c75c22 |
| phase-3-spec-v0.9.7 | 3 Operational | backend-architect | agent/backend-architect/phase-3-spec | Merged; approved by the owner December 27, 2026 with changes (D-25 to D-31) | 619bcaa |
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

Verification on merge: laptop, at a02da507: check, build, unit 2997, database 2782, gate 5720 (2 expected failures, 13 skipped, 5 todo), all green. **Not run on Replit**; it goes with the next phase's run. **No real e-mail has been sent, and no real key tried.**
- One slip: while breaking the guard that keeps tests off the real service, the engineer very likely sent one request to Resend, with an invented key and an address that cannot exist. The test now replaces `fetch`.
- Before first use (Phase 2 §4.7): `idle_in_transaction_session_timeout` is 0 on the laptop (checked). Replit is still to be checked.
- Public surface: `RESEND_API_KEY`, `EMAIL_FROM`; a database whose name ends in `_test` never sends.

### phases 3, 4, 4a and 5, D-22 and D-23 — backend-architect — Merged as drafts, December 26, 2026

Drafts: Phase 3 v0.9.3 (e292ae6), Phase 4 v0.9.5 (7d8d282), Phase 4a v0.7.3 (e5729b0), Phase 5 v0.7.7 (2d3f448). Documents only. Their owner questions stay open in each §12.

| Round | Focus (independent Sonnet reviewers) | Findings | Result |
|---|---|---|---|
| 1 | Correctness | 2 major: hours typed in by a manager got round every limit; a gate row contradicted the new overlap rule. 9 minor | Corrected |
| 2 | Security and doctrine | 1 major: a manager could alone confirm paying twice for hours they had typed. 6 minor | Corrected |
| 3 | Efficiency, wording, agreement | 5 major: warnings not buildable in order and simplified (worked out when read); an overrunning job left the worker's Today list; an untrue owner sentence; an empty notice shown to a PM. The fifth (corrections with moved times) was wrong: a correction has no field for times, checked by the PM in Phase 5 §3.4. 7 minor | Corrected; the PM read the text |

PM numbers and rulings: BACKEND_OPEN_DECISIONS.md, D-22 and D-23. These rounds cover the D-22 and D-23 changes, and round 3 of the D-18 to D-21 changes covered agreement only: one of the two rounds then owed on those was done on December 27, 2026 (below); **one is still owed before each phase is approved.**
Known limit for the owner when Phase 4 and 5 are approved: hours claimed above a shift's own length are shown to the approver, not compared with other shifts.

### plans 4a and 5 against the built Phase 4 — Project Manager — December 29, 2026

The review round owed since D-18 to D-21. Three independent Sonnet reviewers, read only; no test, build or SQL was run. The PM checked the main findings in the code, made the corrections, and two of the reviewers read them again.

| Review | Found | Answered in |
|---|---|---|
| Phase 5 against the code | 1 blocker: the only-CEO check would refuse most corrections of a re-entry. 3 major: module tests and a module list that break, unlisted; audit object names differ from those built. 4 minor | Phase 5 §1.5, §4.3, §8, §11.2 |
| Phase 5, money and authority | No blocker. 3 major: hours above the shift compared with nothing; a cancelled cost put back beside its replacement; the pay file's columns changed against D-09 without asking. 8 minor | §4.7, §4.9, §12 (OQ5-24, OQ5-25), G5-80, G5-81 |
| Phase 4a against the code and Phase 5 | 1 blocker: Phase 3 gate tests that break, unlisted. 4 major: module tests, 4a tests that Phase 5 breaks, an owner question that hid a departure from D-25, goods written off while a report waits. 6 minor | 4a §4.4, §4.6, §4.10, §11, §12 |
| The corrections, read again (two) | No blocker. Gaps in the new texts and in five gate rows, corrected. One point was wrong (a manager who is the only CEO: the built check already answers yes), shown by the other reviewer in the code. **The last corrections were read by the PM only** | both |

PM rulings: 4a stays before 5 (5 could go first without stock and equipment, at the price of more work, and no company uses the system yet). Hours above the shift are marked, not blocked. Goods written off while a report waits stay a stated limit.
