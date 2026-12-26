# server/ — change the backend

One job: change backend code inside one module or the platform, and prove it. This code exists on branch `backend` and branches from it.

Phases are built by the agent team, not ad hoc. To start or continue one, use `../.claude/skills/ledger-backend-lead/SKILL.md`;
the team's rules are in `../docs/backend/BACKEND_AGENT_ROSTER.md`. Never work beside a running backend session on the same branch.

## Find the file

| Need | Where |
|---|---|
| Shared platform: database, transactions, audit, events, tokens, errors | `platform/`, used only through `platform/index.ts` |
| A business module | `modules/<module>/` with domain, application, infrastructure and api folders; others use only its `index.ts` |
| The list of modules | `modules/registry.ts` |
| Administrator commands | `scripts/` |
| API and worker start-up | `index.ts`, `worker.ts` |
| Tests written by the implementer | `*.test.ts` and `*.db.test.ts` beside the code |
| Gate tests that decide a phase | `tests/gate/` (test engineer only; never edited to make code pass) |
| Database changes | `../migrations/`, generated; never edited after commit |

## Read

- The module's specification in `../docs/backend/phases/`. It is the authority for behaviour.
- Layer rules: `../docs/backend/BACKEND_LAYERING_ARCHITECTURE.md`.
- Another architecture document only when the specification cites it. `../docs/backend/BACKEND_ARCHITECTURE_SUMMARY.md` lists them all.

Do not load: the merge log archive, or other phases' specifications.

## Check

`npm run check`, `npm run build`, `npm run test:unit`. With the test database up: `npm run test:db`, then `npm run test:gate`
(one after the other; they share a database). If the database does not answer, stop and say so. Never stop or restart Docker.
