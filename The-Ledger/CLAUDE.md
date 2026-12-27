# CLAUDE.md — THE LEDGER

The map and the rules. Version 2.0, December 2026.

The Ledger is an Operational Intelligence Platform. It is **not** accounting software: it sits between
operations and accounting, and accounting systems are downstream.

Operational Data → Review Centre → Approval → Financial Normalization → Business Intelligence → Accounting Synchronization

**Nothing becomes financially real until a person approves it.**

---

# WHERE TO GO

Read `docs/ai-context/CURRENT_DEVELOPMENT_STATE.md` first (one page). Then open the row that fits, and only what it names.

| If the task is | Read first | Then |
|---|---|---|
| Change a screen, or a frontend test | `client/CONTEXT.md` | the files it names |
| Change backend code, or a backend test | `server/CONTEXT.md` | the phase specification for that module |
| Run or continue the backend programme | `.claude/skills/ledger-backend-lead/SKILL.md` | `docs/backend/BACKEND_AGENT_ROSTER.md` |
| Work as a backend agent | your file in `.claude/agents/` | the roster's "Read first" list, in full |
| Answer how the business works | `docs/domain/DOMAIN_MODEL_SUMMARY.md` | the one domain document it concerns |
| Check or apply a doctrine | `docs/ai-context/LEDGER_CANONICAL_CONTEXT.md` | the section for that doctrine |
| Find any other document, or its status | `docs/CONTEXT.md` | the one file it points to |
| Plan, review or audit something | `.claude/skills/LEDGER_SKILLS_OVERVIEW.md` | the one skill it names |

Read the canonical context **in full** before writing a specification, and before any change that touches money,
approvals, audit, roles or automation.

**Do not load unless a file sends you there:** `docs/ai-context/history/`, `docs/backend/merge-log/`,
`docs/architecture/archive/`, `docs/handoffs/` as a whole, `.local/` (Replit's own state), and the old
`tests/` and `playwright.config.ts` at the repository root, one level above this folder.

---

# CANONICAL SOURCE OF TRUTH

`docs/ai-context/LEDGER_CANONICAL_CONTEXT.md` is authoritative and takes precedence over every other file.
Never invent, override or bypass doctrine. Domain documents marked FROZEN change only with the owner's approval.

# CORE DOCTRINES

* **Approval** — no operational event may directly create revenue, cost, payroll, invoice entries, inventory deductions or any financial mutation until it is approved.
* **Audit** — every financially relevant action records who, what, when, previous value, new value, source object, destination object and external reference. No silent financial mutations.
* **Job Attribution** — every financial event belongs to a job. Jobs are mini-ledgers.
* **Financial Integrity** — The Ledger is the operational source of truth. Accounting systems only consume it.
* Every other doctrine in the canonical context (notifications, activity feed, event bus, workflow automation, dashboards, executive command centre, analytics, reporting, export and distribution) is equally protected.

# REVIEW CENTRE PROTECTION

Worker Submission → Review Centre → Approval → Financial Normalization. No implementation, automation or AI
recommendation may go around this path.

# AUTOMATION RULES

Automation may notify, escalate, evaluate, schedule and coordinate. It may **never** approve reports, expenses or
timesheets, create approved invoices or financial records, override governance controls or bypass approval workflows.
Human approval remains mandatory.

# RBAC RULES

* CEO: full platform access. Project Manager: sees all jobs, sites, clients and workers, changes only their own, never sets pay rates (D-25, D-26). Worker: operational access only. Client: read-only portal access.
* Workers never receive financial visibility.
* Clients never receive operational management permissions.

# CURRENT PLATFORM STATE

* Frontend: React, TypeScript, Vite, Tailwind, shadcn/ui, Zustand, Wouter, TanStack Query, React Hook Form, Zod. Mock data only until Track F switches each page group.
* Backend: authorised (October 2026, D-16), built phase by phase on branch `backend` under `docs/backend/BACKEND_IMPLEMENTATION_ROADMAP.md`. Backend work happens only on branches, never on `main`. `deploy/replit-public` stays mock-only.
* What is built and what is next: `docs/ai-context/CURRENT_DEVELOPMENT_STATE.md`.

---

# HOW TO WORK

**Before implementing**, check `git status`, the branch and `git log --oneline -20`, then give:

* **Current State Summary** — roadmap position, repository status, last completed phase, doctrines that apply.
* **Proposed Changes** — what, why, and the effect on existing systems.
* **Implementation Plan** — files and components affected, testing approach, risks.

**Implementation philosophy.** Prefer the existing patterns, architecture, state management and components. Avoid new
architectural patterns, needless abstractions, framework replacements and large rewrites.

**Testing requirements.** The build passes, existing tests pass, new behaviour is tested, and no doctrine regresses
(Playwright, doctrine, RBAC and audit tests where they apply).

**Git workflow.** Never commit directly to `main`. Feature branch, implement, test, commit, push, PR, then stop until told to continue.

**Handoff requirements.** After a phase or a substantial change, write a handoff in `docs/handoffs/`: summary, files
modified, files created, tests added, verification results, doctrine compliance, outstanding work, recommended next
steps. Then update `CURRENT_DEVELOPMENT_STATE.md` and add the handoff to `docs/CONTEXT.md`.

**One home per fact.** Status lives only in `CURRENT_DEVELOPMENT_STATE.md`. Link to a fact; do not copy it. When a file
misled you, fix that file.

# CONTEXT SAFETY RULE

If the context window grows large, tool limits approach or the session becomes unstable: commit, push, write a handoff
and stop. Never leave work stranded.

# DECISION MAKING PRINCIPLE

When uncertain, follow the canonical context, preserve approval, auditability and financial integrity, and choose the
least disruptive implementation. Correctness and traceability come before speed or convenience.
