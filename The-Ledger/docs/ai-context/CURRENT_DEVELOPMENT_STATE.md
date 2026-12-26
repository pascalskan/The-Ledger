# THE LEDGER — CURRENT DEVELOPMENT STATE

Last updated: December 26, 2026

The one home for "where are we today?". Keep it under 60 lines: replace what is out of date, and move
finished detail to the phase's handoff. Earlier states are in `history/DEVELOPMENT_HISTORY.md`.

## Backend — branch `backend`, not on `main` yet

| Phase | State | Read |
|---|---|---|
| 0 Infrastructure | Built, gated on the laptop and on Replit | `docs/handoffs/backend-phase-0-handoff-2026-12-12.md` |
| 1 Tenant (companies) | Built, gated on the laptop and on Replit | `docs/handoffs/backend-phase-1-handoff-2026-12-25.md` |
| 2 Identity (sign-in) | The owner answered the eight questions on December 26, 2026 (decisions D-18 to D-21). Specification v0.7.3 matches and is reviewed three times. **Waits for the owner's approval. No code before that.** Until then v0.7.3 is only on branch `agent/backend-architect/phase-2-amendments` (289c0c3 and later); the file on `backend` is the old v0.6, and what the Phase 3 to 5 drafts cite of Phase 2 is on that branch | `docs/backend/phases/PHASE-2-identity.md` on that branch |
| 3, 4, 4a, 5 | Draft specifications, reviewed three times each; their changes for D-18 to D-21 had one round, two more are owed before approval. Owner questions open in each §12. Nothing built | `docs/backend/phases/` |
| 6 to 9, Track F | Not started | `docs/backend/BACKEND_IMPLEMENTATION_ROADMAP.md` |

- Tests at the end of Phase 1: unit 1106, database 735 (one Linux-only), gate 1133; Playwright 979/979 in frontend-only mode.
- The Phase 2 amendments to the Phase 0 and 1 specifications are reviewed on `agent/backend-architect/phase-2-amendments`, unmerged until Phase 2 is approved.
- Job-by-job record: `docs/backend/BACKEND_MERGE_LOG.md`.

## Frontend — on `main`

- Finished high-fidelity prototype on mock data: UX-1 to UX-7 and role workstreams A to E are merged, with the July and October 2026 audit fixes (PRs #43 to #45). It stays mock-driven until Track F, after the Phase 5 gate.
- Known leftovers: `docs/handoffs/frontend-audit-remaining-fixes-handoff.md`.
- Public demo: branch `deploy/replit-public`, mock data only, never merged into `main`.

## Waiting for the owner

1. Approve the Phase 2 specification v0.7.3 (two new questions, OQ2-51 and OQ2-52).
2. When to do the zod 4 upgrade. Best before sign-in is exposed.
3. How to close the audit-trigger gap (Phase 0 OQ-20). Needed before the first production data.
4. The roles and permissions redesign. Until it is done, do not enforce the prototype's permission keys (decision D-02).
5. The commercial documents domain (D-07), before any invoice-document, quote, variation, credit note or payment work.
