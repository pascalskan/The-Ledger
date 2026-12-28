# THE LEDGER — CURRENT DEVELOPMENT STATE

Last updated: December 28, 2026

The one home for "where are we today?". Keep it under 60 lines: replace what is out of date, and move
finished detail to the phase's handoff. Earlier states are in `history/DEVELOPMENT_HISTORY.md`.

## Backend — branch `backend`, not on `main` yet

| Phase | State | Read |
|---|---|---|
| 0 Infrastructure | Built, gated on the laptop and on Replit | `docs/handoffs/backend-phase-0-handoff-2026-12-12.md` |
| 1 Tenant (companies) | Built, gated on the laptop and on Replit | `docs/handoffs/backend-phase-1-handoff-2026-12-25.md` |
| 2 Identity (sign-in) | Built, gated on the laptop and on Replit. Nobody can sign in until an e-mail service is chosen | `docs/handoffs/backend-phase-2-handoff-2026-12-27.md` |
| 3 Operational (clients, sites, jobs, shifts) | Built, gated on the laptop and on Replit. Shifts are not for real use before Phase 4 is finished | `docs/handoffs/backend-phase-3-handoff-2026-12-28.md` |
| 4 Review Centre | **Stopped for the owner's ten answers.** Built and gated: file storage, calls between modules, a pending timesheet from every finished shift. Nothing can be opened or approved yet | `docs/handoffs/backend-phase-4-part-1-handoff-2026-12-28.md`; questions: `docs/backend/phases/PHASE-4-review-centre.md` §12 |
| 4a, 5 | Draft specifications. One review round on their changes for D-18 to D-21 is still owed before each is approved. Owner questions open in each §12. Nothing built | `docs/backend/phases/` |
| 6 to 9, Track F | Not started | `docs/backend/BACKEND_IMPLEMENTATION_ROADMAP.md` |

- Tests now: unit 1966, database 1933, gate 4180 (Replit, December 28, 2026; one timing row, G0-15, failed once on the laptop, see the merge log). Playwright, from Phase 2 (nothing in the frontend changed since): 979 in frontend-only mode (over several runs, see the handoff).
- Job-by-job record: `docs/backend/BACKEND_MERGE_LOG.md`; closed phases in `docs/backend/merge-log/`.

## Frontend — on `main`

- Finished high-fidelity prototype on mock data: UX-1 to UX-7 and role workstreams A to E are merged, with the July and October 2026 audit fixes (PRs #43 to #45). It stays mock-driven until Track F, after the Phase 5 gate.
- Known leftovers: `docs/handoffs/frontend-audit-remaining-fixes-handoff.md`.
- Public demo: branch `deploy/replit-public`, mock data only, never merged into `main`.

## Waiting for the owner

1. The ten questions of the Phase 4 plan (§12), and one of Phase 3: may a manager with only finished jobs at a site go on opening jobs there (Phase 3 handoff §8.1)?
2. Agree the text of `docs/backend/OPERATOR_IDENTITY_CHECK.md`, and choose the e-mail service (nobody can sign in without one).
3. When to do the zod 4 upgrade. Best before sign-in is exposed.
4. How to close the audit-trigger gap (Phase 0 OQ-20). Needed before the first production data.
5. The roles and permissions redesign. Until it is done, do not enforce the prototype's permission keys (decision D-02).
6. The commercial documents domain (D-07), before any invoice-document, quote, variation, credit note or payment work.
