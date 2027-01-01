# docs/ — which document to open

Open one file, not a folder. "Record" means it says what was true then, not now.

| Folder or file | What it is | Status |
|---|---|---|
| `ai-context/CURRENT_DEVELOPMENT_STATE.md` | Where the project stands today | Live, the only status file |
| `ai-context/LEDGER_CANONICAL_CONTEXT.md` | Doctrine, roles, lexicon | Authoritative. Its roadmap and status sections are older than the state file |
| `ai-context/LEDGER_FRONTEND_ARCHITECTURE.md`, `ai-context/LEDGER_PLATFORM_BLUEPRINT.md`, `ai-context/LEDGER_PRODUCT_VISION.md` | Short background | Reference. The first names a workerStore file that no longer exists |
| `ai-context/history/` | Old status notes | Record |
| `domain/` | 14 business areas; start at `domain/DOMAIN_MODEL_SUMMARY.md` | Frozen |
| `backend/BACKEND_ARCHITECTURE_SUMMARY.md` | Index of the backend architecture documents | Approved |
| `backend/BACKEND_IMPLEMENTATION_ROADMAP.md` | Phases, order and gates | Live |
| `backend/BACKEND_OPEN_DECISIONS.md` | Decisions D-01 to D-24 | All approved |
| `backend/OPERATOR_IDENTITY_CHECK.md` | How an operator checks who is asking, before helping someone back in | Draft, waits for the owner |
| `backend/BACKEND_AGENT_ROSTER.md` | The backend team's roles, process and shared rules | Live |
| `backend/BACKEND_MERGE_LOG.md` | Job index and open jobs; closed phases in `backend/merge-log/` | Live, edited only by the PM |
| `backend/phases/` | One specification per phase | See the state file |
| `specifications/` | Finance Hub and Intelligence Hub | Use the `-v1.1` files. The versions without `v1.1` are superseded |
| `ux/WORKSTREAM_E_IA_AUDIT.md` | Naming and page structure | Frozen; §6 is the lexicon |
| `ux/` (the rest), `reports/` | Redesign plans and audits, June and July 2026 | Record. `ux/UX_REDESIGN_PROGRAMME.md` is out of date |
| `audits/FRONTEND_AUDIT_LOG.md` | October 2026 frontend audit | Record. Read the "Fix log" sections; the tables above them still say OPEN |
| `architecture/archive/` | Superseded | Do not use |

## Handoffs (`handoffs/`)

Records of finished work. Take the newest for the area; do not read the folder.

| Area | Newest | Earlier |
|---|---|---|
| Backend | `backend-phase-6a-handoff-2027-01-01.md` | `backend-phase-6-handoff-2026-12-31.md`, `backend-phase-5-handoff-2026-12-30.md`, `backend-phase-4a-handoff-2026-12-30.md`, `backend-phase-4-handoff-2026-12-29.md`, `backend-phase-4-part-1-handoff-2026-12-28.md`, `backend-phase-3-handoff-2026-12-28.md`, `backend-phase-2-handoff-2026-12-27.md`, `backend-phase-1-handoff-2026-12-25.md`, `backend-phase-0-handoff-2026-12-12.md` |
| Frontend audit fixes | `frontend-audit-remaining-fixes-handoff.md` | `frontend-audit-a11y-fixes-handoff.md` |
| Platform naming and structure | `workstream-e-platform-ia-handoff.md` | — |
| Client portal | `client-portal-workstream-handoff.md` | — |
| Worker app | `wk-7-validation-audit-2026-06-21.md` | `wk-*` |
| Project manager | `pm-7-validation-audit-2026-06-21.md` | `pm-*` |
| Review Centre | `ux7-8-polish-merge-readiness-handoff.md` | `ux7-*` |
| Automation Hub | `ux6-10-polish-merge-readiness-handoff.md` | `ux6-*` |
| Intelligence Hub | `ux5-intelligence-hub-handoff.md` | — |
| Finance Hub | `ux4-finance-hub-handoff.md` | — |
| First redesign steps | `ux-quick-wins-handoff.md` | `ux-phases-1-2-3-handoff.md` |
| Prototype phases 4.5 to 6.8 | `phase-6-8-report-exports-handoff.md` | `phase-4-*`, `phase-5-*`, `phase-6-*` |
| Test repairs, May 2026 | `playwright-stabilization-2026-05-30.md` | `playwright-failure-recovery-2026-05-30.md` |

When you add a handoff, update its row here.
