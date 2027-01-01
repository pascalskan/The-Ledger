# THE LEDGER — CURRENT DEVELOPMENT STATE

Last updated: January 1, 2027

The one home for "where are we today?". Keep it under 60 lines: replace what is out of date, and move
finished detail to the phase's handoff. Earlier states are in `history/DEVELOPMENT_HISTORY.md`.

## Backend — branch `backend`, not on `main` yet

| Phase | State | Read |
|---|---|---|
| 0 Infrastructure | Built, gated on the laptop and on Replit | `docs/handoffs/backend-phase-0-handoff-2026-12-12.md` |
| 1 Tenant (companies) | Built, gated on the laptop and on Replit | `docs/handoffs/backend-phase-1-handoff-2026-12-25.md` |
| 2 Identity (sign-in) | Built, gated on the laptop and on Replit. Nobody can sign in until the owner has set up the e-mail service (D-57) | `docs/handoffs/backend-phase-2-handoff-2026-12-27.md` |
| 3 Operational (clients, sites, jobs, shifts) | Built, gated on the laptop and on Replit. Phase 4 changed some of its rules (D-32 to D-42) | `docs/handoffs/backend-phase-3-handoff-2026-12-28.md` |
| 4 Review Centre | Built, gated on the laptop and on Replit. Approving works since Phase 5 | `docs/handoffs/backend-phase-4-handoff-2026-12-29.md` |
| 4a Inventory & Asset | Built, gated on the laptop and on Replit (D-43 to D-46) | `docs/handoffs/backend-phase-4a-handoff-2026-12-30.md` |
| 5 Financial Normalization | Built, gated on the laptop and on Replit (D-47 to D-51) | `docs/handoffs/backend-phase-5-handoff-2026-12-30.md` |
| 6 Accounting | Parts 6.1 to 6.3 built, gated on the laptop and on Replit (D-52, D-53). Only a simulated accounting system, on test databases. Comparison, exceptions and controls (6.4) wait for the first real one | `docs/handoffs/backend-phase-6-handoff-2026-12-31.md` |
| 6a Client Portal | Built, gated on the laptop and on Replit (D-59). No message threads, no screens; clients cannot sign in until e-mail is set up (D-60). Photos and uploads wait for a file store (Phase 9) | `docs/handoffs/backend-phase-6a-handoff-2027-01-01.md` |
| 6b to 9, Track F | 6b waits for invoices (D-58). Next by the roadmap: Phase 7 (notifications and automation), its plan first. The rest not started. Track F may start since the Phase 5 gate | `docs/backend/BACKEND_IMPLEMENTATION_ROADMAP.md` |

- Tests now, on the laptop and on Replit (January 1, 2027): unit 3,169, database 3,042, gate 6,071. Playwright: 979 in frontend-only mode (laptop, December 29, 2026).
- Job-by-job record: `docs/backend/BACKEND_MERGE_LOG.md`; closed phases in `docs/backend/merge-log/`.

## Frontend — on `main`

- Finished high-fidelity prototype on mock data: UX-1 to UX-7 and role workstreams A to E are merged, with the July and October 2026 audit fixes (PRs #43 to #45). It stays mock-driven until Track F, after the Phase 5 gate.
- Known leftovers: `docs/handoffs/frontend-audit-remaining-fixes-handoff.md`.
- Public demo: branch `deploy/replit-public`, mock data only, never merged into `main`.

## Waiting for the owner

1. Agree the text of `docs/backend/OPERATOR_IDENTITY_CHECK.md`. **Later, when e-mail is wanted (D-60):** first Appendix A of the Phase 6a plan is built; then the owner opens the Resend account, confirms a web domain in it, and puts the key and the sender's address in Replit's Secrets as `RESEND_API_KEY` and `EMAIL_FROM` (D-57; the sending is built and switched off): nobody can sign in before that.
2. When to do the zod 4 upgrade. Best before sign-in is exposed.
3. How to close the audit-trigger gap (Phase 0 OQ-20). Needed before the first production data.
4. The roles and permissions redesign. Until it is done, do not enforce the prototype's permission keys (decision D-02).
5. The commercial documents domain (D-07), before Phase 6b (margins), the portal's money pages and any invoice-document, quote, variation, credit note or payment work.
6. Optional: the decisions of the Project Manager that the owner has not been asked about one by one (§8.1 of the Phase 4, 4a, 5, 6 and 6a handoffs; six of Phase 4 are accepted).
7. Say so if the first company uses another accounting system than Xero (D-54). The rest of Phase 6 and the real connection wait for it (D-52).
