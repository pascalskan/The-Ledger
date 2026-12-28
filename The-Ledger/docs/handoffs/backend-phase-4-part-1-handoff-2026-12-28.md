# BACKEND PHASE 4 — REVIEW CENTRE, PARTS 4.0 AND 4.1

## Handoff Document

Date: December 28, 2026
Branch: `backend` (GitHub)
Specification: `docs/backend/phases/PHASE-4-review-centre.md` v0.13.2, **a draft that waits for the owner's ten answers (§12)**
Record of every commit, review round and ruling: `docs/backend/BACKEND_MERGE_LOG.md`, entry "phase-4, parts 4.0 and 4.1"

---

# 1. SUMMARY

On the owner's word of December 28, 2026 the parts of Phase 4 that no answer changes were built. Work stopped before job M2a.

- **A finished shift makes a timesheet.** However a shift ends (the worker, a manager closing it, a record sent late, hours typed in), a timesheet waiting for approval is written with it, in the same transaction, with the pay rate fixed at that moment. If anything fails, the shift stays open.
- **The database guards it.** Hours, rate and decision cannot be changed afterwards. Paid time can only be lowered, once, as part of an approval. No timesheet exists without its price.
- **File storage** for receipts and photos: signed links that expire, a local folder in development. The live system refuses files until the file store of Phase 9.
- **Modules may call each other from within a call** (needed for accepting late hours).
- **The rules of who may decide what,** without the two the owner has not answered: there the code refuses to answer.

There is **no screen or route yet**: nobody can open, approve or reject anything. Nothing is a cost or pay.

# 2. FILES

- Created: `server/modules/review_centre/**`, `server/platform/files/**`, `migrations/0031` to `0034`, `server/tests/gate/phase-4-review-centre/**`, `server/tests/support/phase4/**`, `server/vite.test.ts`.
- Modified: `server/modules/operational/**` (requires the two ports, placeholders gone), `server/modules/registry.ts`, `server/platform/registry/**`, `server/platform/index.ts`, `server/vite.ts` and `vite.config.ts` (the development server no longer serves `.data`), Phase 3's gate files.
- Nothing under `client/` or `tests/`. No package installed.

# 3. TESTS AND VERIFICATION

| Run on 6347e45 | Result |
|---|---|
| **Replit, whole** (test database only) | check, build and bundle scan pass; unit 1,966; database 1,933; gate 4,180 passed, 0 failed |
| Laptop, whole | unit 1,966; database 1,933; gate 4,179 passed, **1 failed**: G0-15, a timing row of Phase 0 whose code did not change. It passed on Replit, in the test engineer's whole run and in 8 repeats. The cause is not known; see the merge log |

Each job had three independent review rounds; the gate rows had one more, on which wrong code could pass them. Every rule broken on purpose gave a failing test, except one that has nothing to leak.

# 4. DOCTRINE COMPLIANCE

- **Approval:** a timesheet is `pending_review`; nothing here approves. Accepting late hours still answers `503` and writes nothing.
- **Audit:** two history entries for each new timesheet, in the same transaction. Notes, reasons and device ids are not in them.
- **Job Attribution:** every submission belongs to a job.
- **RBAC:** no new view of anything; no rate in an answer, error or log.

# 5. OUTSTANDING

- The owner's ten questions (§12 of the plan), and one from Phase 3 (its handoff §8.1).
- After the answers: the PM adjusts the plan, the owner approves it with the changes to frozen rules it lists, then M2a.
- Shifts are still not for real use: a timesheet can be made but not yet approved, and nobody can sign in before the e-mail service.
- Hours ended before this version have no timesheet and never get one; only test databases hold such rows.
- Known limits: on Windows, an upload over a file whose download has stalled fails; a client still sending when a file is refused may see a dropped connection.

# 6. NEXT STEPS

1. The owner answers the questions. 2. Plan v1.0. 3. Part 4.2: reports, expenses, problems and files.
