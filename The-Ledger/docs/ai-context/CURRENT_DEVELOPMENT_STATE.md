# THE LEDGER — CURRENT DEVELOPMENT STATE

Last updated: December 31, 2026

The one home for "where are we today?". Keep it under 60 lines: replace what is out of date, and move
finished detail to the phase's handoff. Earlier states are in `history/DEVELOPMENT_HISTORY.md`.

## Backend — branch `backend`, not on `main` yet

| Phase | State | Read |
|---|---|---|
| 0 Infrastructure | Built, gated on the laptop and on Replit | `docs/handoffs/backend-phase-0-handoff-2026-12-12.md` |
| 1 Tenant (companies) | Built, gated on the laptop and on Replit | `docs/handoffs/backend-phase-1-handoff-2026-12-25.md` |
| 2 Identity (sign-in) | Built, gated on the laptop and on Replit. Nobody can sign in until an e-mail service is chosen | `docs/handoffs/backend-phase-2-handoff-2026-12-27.md` |
| 3 Operational (clients, sites, jobs, shifts) | Built, gated on the laptop and on Replit. Phase 4 changed some of its rules (D-32 to D-42) | `docs/handoffs/backend-phase-3-handoff-2026-12-28.md` |
| 4 Review Centre | Built, gated on the laptop and on Replit. Approving works since Phase 5 | `docs/handoffs/backend-phase-4-handoff-2026-12-29.md` |
| 4a Inventory & Asset | Built, gated on the laptop and on Replit (D-43 to D-46) | `docs/handoffs/backend-phase-4a-handoff-2026-12-30.md` |
| 5 Financial Normalization | Built, gated on the laptop and on Replit (D-47 to D-51) | `docs/handoffs/backend-phase-5-handoff-2026-12-30.md` |
| 6 Accounting | Parts 6.1 to 6.3 built, gated on the laptop and on Replit (D-52, D-53). Only a simulated accounting system, on test databases. Comparison, exceptions and controls (6.4) wait for the first real one | `docs/handoffs/backend-phase-6-handoff-2026-12-31.md` |
| 6a to 9, Track F | Not started. Track F may start since the Phase 5 gate | `docs/backend/BACKEND_IMPLEMENTATION_ROADMAP.md` |

- Tests now (end of Phase 6): unit 2925, database 2782, gate 5718 (laptop and Replit, December 31, 2026). Playwright: 979 in frontend-only mode (laptop, December 29, 2026).
- Job-by-job record: `docs/backend/BACKEND_MERGE_LOG.md`; closed phases in `docs/backend/merge-log/`.

## Frontend — on `main`

- Finished high-fidelity prototype on mock data: UX-1 to UX-7 and role workstreams A to E are merged, with the July and October 2026 audit fixes (PRs #43 to #45). It stays mock-driven until Track F, after the Phase 5 gate.
- Known leftovers: `docs/handoffs/frontend-audit-remaining-fixes-handoff.md`.
- Public demo: branch `deploy/replit-public`, mock data only, never merged into `main`.

## Waiting for the owner

1. Agree the text of `docs/backend/OPERATOR_IDENTITY_CHECK.md`, and choose the e-mail service (nobody can sign in without one).
2. When to do the zod 4 upgrade. Best before sign-in is exposed.
3. How to close the audit-trigger gap (Phase 0 OQ-20). Needed before the first production data.
4. The roles and permissions redesign. Until it is done, do not enforce the prototype's permission keys (decision D-02).
5. The commercial documents domain (D-07), before any invoice-document, quote, variation, credit note or payment work.
6. Optional: the decisions of the Project Manager that the owner has not been asked about one by one (§8.1 of the Phase 4, 4a, 5 and 6 handoffs; six of Phase 4 are accepted).
7. Which accounting system the first company uses. It decides when the rest of Phase 6 and the real connection are built (D-52). Track F (the screens on this backend) may start too, and needs the e-mail service.
8. Two lines of the canonical context that are older than D-52 and D-53 (§8.4 of the Phase 6 handoff).
9. Whether a pass issued a few seconds "in the future" is accepted, so that a small step of the server's clock never signs anybody out (same §8.4). Before sign-in is exposed.
