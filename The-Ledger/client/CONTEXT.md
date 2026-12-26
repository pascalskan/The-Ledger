# client/ — change the frontend

One job: change a screen of the prototype and prove it still works. It runs on mock data; nothing here calls the backend until Track F.

## Find the file

| Need | Where |
|---|---|
| Which page a route shows, and who may open it | `src/App.tsx` |
| A page | `src/pages/` (worker app in `src/pages/worker/`, client portal in `src/pages/portal/`) |
| Navigation and page headers | `src/components/layout.tsx`, `src/components/page-shell.tsx` |
| Mock data, mock sign-in and the main store | `src/lib/mockData.ts` (about 3,000 lines: search it, don't read it whole) |
| Business logic for an area | `src/lib/<area>Engine.ts` |
| What a client may see | `src/lib/portalProjections.ts` |
| Permissions | `src/lib/permissions/` |
| Tests | `../tests/` (Playwright); rule tests in `../tests/doctrine/` |

## Read

- The canonical context section for the area you are changing.
- User-visible wording: "PLATFORM LEXICON" in the canonical context. British English; file names, routes and test IDs keep their spelling.
- A redesign or new hub: its specification, listed in `../docs/CONTEXT.md`.

Do not load: other areas' specifications, or old handoffs, unless you need why something was done.

## Do

1. Find the page in `src/App.tsx`, then its components and engine.
2. Change it with the existing components in `src/components/ui/` and `src/components/page-shell.tsx`.
3. Keep existing `data-testid` values; tests depend on them.
4. Portal pages use projections only. Workers never see money.

## Check

From the app folder: `npm run check`, `npm run build`, then the Playwright specs for the area
(`npx playwright test tests/doctrine/<area>.spec.ts`, with the app running on port 5000). Then the owner looks at the screen.
