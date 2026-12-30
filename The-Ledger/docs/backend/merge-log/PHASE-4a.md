# BACKEND MERGE LOG — PHASE 4a (Inventory & Asset), CLOSED

Archive of the closed Phase 4a jobs, moved word for word out of `../BACKEND_MERGE_LOG.md`, which holds the job index and every open entry.
Open it only for a job, ruling or commit you were pointed to. Only the PM edits it. The entry "plans 4a and 5 against the built Phase 4" stays in the open log.

---

### Phase 4a as a whole: last runs — December 30, 2026

| Run on 0268df47 | Result |
|---|---|
| Laptop, whole | check; unit 2,479; db 2,407; gate 5,086 passed, 0 failed, 2 expected fail, 13 skipped, 4 todo |
| Replit, whole (The-Ledger-main, `ledger_test`) | unit 2,479, database 2,407, gate 5,086 passed, 2 expected fail, 13 skipped, 4 to do, none failed (December 30, 2026). A first run the same day gave no result: the Replit machine restarted partway |

Playwright was not run again: nothing under `client/` or `tests/` and no development server file changed since c98771b3.

### Phase 4a parts 1 and 2, and the Phase 4 amendment: what the reviews found

Three rounds each (the Project Manager's reading and two independent reviewers); findings that changed code:

- **Stock (M1):** six findings, fixed in dcf3deeb. Full run at 167f429c: unit 2,416, database 2,314, gate 4,755, none failed.
- **Amendment (A1):** nothing that had to be fixed; small points in 21ba846c. The tester's eight deliberate breaks were all caught. Full run at 3106efd9: unit 2,426, database 2,335, gate 4,825, none failed.
- **Equipment (M2a, M2b):** 8eca9e10 (the holder read again under the asset's lock, the job on a status change, the policy asked when a finished job's equipment is taken over, races and triggers tested) and fed4470f. **The asset type list had been invented: five of its seven codes were not those of ASSET_DOMAIN.** Two reviewers and the Project Manager missed it; the tester found it. Since then engineers copy code lists from `docs/domain/`, reviewers compare them, and the gate pins them.
- **Equipment when a job closes (M2c) and gate G2:** nothing in the code had to be fixed. One push went out after a full run whose result had not been read: one gate row, out of date, was red (G4a-11 pinned an empty port list). Fixed in dbf89a0c; pushes now go only through a script that reads all four results. Full run at 8eb1422f: unit 2,439, database 2,374, gate 5,020, none failed.
- **Reports use real stock (M3):** nothing in the code had to be fixed; stricter tests and one list of usable equipment in 548d2524.
- **Approved usage leaves the count (M4):** nothing in the code had to be fixed. History now names who used an item and the job (plan 6.3), hidden from a manager of another job; in ebd6c87c.
- **The shared test database was blocked from 05:32 to 06:30 on December 30** by a session left open by a test run that had hit its time limit. The lock script now ends leftover sessions when a run takes the lock; runs of that hour were repeated.
- **Gate G3 and G4:** ten and nine deliberate breaks, all noticed. The break of G4a-58's limit of 201 was run later, on Phase 5's branch, and is noticed too.
- **The whole phase, two reviewers (rules and security; use and upkeep):** nothing that had to be fixed. Their points are dd2ea9a3: an item answers its total stock, movements and requests name the item and the place, histories run newest first, refusals say what to do, and a transfer writes `out` first.
- **The closing points, one reviewer:** nothing wrong in the code. The test of two crossing transfers never crossed, because both came from one user; 539c951e forces it with a held lock (red with the old order). A page position of one request list is refused by the other.
- **A run that tested nothing:** one full run was started on the wrong folder; nothing was pushed on it, and the script now refuses a wrong folder.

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
