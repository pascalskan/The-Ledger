/**
 * The final lists of Phase 4, which only part 4.4 asserts: the columns of `review`, the module's audit types, events and
 * ports, and every route with its roles. Spec: docs/backend/phases/PHASE-4-review-centre.md 3, 4.7, 4.9, 6.1, 6.2, 7, 8 and
 * 11.3. Columns, types, events and ports are "at least", so that a later phase's additions pass. Routes are exact both
 * ways: a route a later phase adds goes on the list in the same step, with its roles.
 *
 * Red under: a column, audit type, event or port gone or renamed (05, 61, 70); a route of the Review Centre missing, not on
 * the list, or open to a role the list does not give it (70).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { createReviewCentreModule } from '../../../modules/review_centre/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { loadOperational, providesArchivedWork, requiresCeoReentry } from '../../support/phase3/part-1.ts';
import { noCatalogue } from '../../support/phase4/catalogue.ts';
import { world, type World } from '../../support/phase4/closure.ts';
import { get, post } from '../../support/phase4/intake.ts';
import { reviewBench, type Bench } from '../../support/phase4/review.ts';
import { SCHEMA } from '../../support/phase4/schema.ts';
import { apiEnv } from '../../support/test-env.ts';

let h: Harness;
let app: Bench;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  app = await reviewBench(h);
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

const words = (list: string) => list.trim().split(/\s+/);

const AUDIT_TYPES = words(`
  submission_limit_reached timesheet_pending_review report_submitted report_pending_review expense_submitted expense_pending_review
  submission_pending_review issue_expense_linked issue_submitted timesheet_resubmitted submission_correction_created
  submission_resubmitted report_resubmitted expense_resubmitted submission_withdrawn timesheet_approved report_approved
  expense_approved submission_approved timesheet_billable_hours_adjusted timesheet_overlap_confirmed expense_receipt_override
  expense_billable_approved timesheet_rejected report_rejected expense_rejected submission_rejected submission_corrected_on_top
  issue_acknowledged issue_in_progress issue_resolved issue_closed issue_ceo_closed expense_direct_cost_added
`);
const EVENTS = words(`
  TimesheetSubmitted ReportSubmitted ExpenseSubmitted TimesheetResubmitted ReportResubmitted ExpenseResubmitted
  TimesheetApproved ReportApproved ExpenseApproved TimesheetRejected ReportRejected ExpenseRejected TimesheetWithdrawn
  ReportWithdrawn ExpenseWithdrawn IssueSubmitted IssueAcknowledged IssueInProgress IssueResolved IssueClosed SubmissionCorrected
`);

type Role = 'ceo' | 'pm' | 'worker';
const ALL: readonly Role[] = ['ceo', 'pm', 'worker'];
const MANAGEMENT: readonly Role[] = ['ceo', 'pm'];
const CEO: readonly Role[] = ['ceo'];
const each = (roles: readonly Role[], method: 'get' | 'post', paths: readonly string[]) => paths.map((path) => ({ method, path, roles }));
const KINDS = ['timesheets', 'reports', 'expenses'];
const ROUTES = [
  ...each(ALL, 'post', words('/me/timesheets /me/reports /me/expenses /me/issues /me/submissions/:submissionId/withdraw /me/files/:fileId/upload /me/files/:fileId/confirm')),
  ...each(ALL, 'get', words('/me/files/:fileId /me/submissions /me/submissions/:submissionId /me/issues /me/issues/:issueId')),
  ...each(MANAGEMENT, 'get', ['/queue', '/submissions', ...KINDS.map((k) => `/${k}/:submissionId`), '/issues', '/issues/:issueId', '/files/:fileId', '/advisory/priorities', '/advisory/analytics']),
  ...each(MANAGEMENT, 'post', [
    ...KINDS.flatMap((k) => ['open', 'approve', 'reject'].map((step) => `/${k}/:submissionId/${step}`)),
    ...['acknowledge', 'start', 'resolve', 'close'].map((step) => `/issues/:issueId/${step}`),
    '/submissions/:submissionId/corrections',
    '/direct-costs',
  ]),
  ...each(CEO, 'get', ['/jobs/:jobId/closure']),
  ...each(CEO, 'post', ['/jobs/:jobId/closure']),
];
const nameOf = (r: { method: string; path: string }) => `${r.method.toUpperCase()} ${r.path}`;

describe('G4-05, 61, 70 the final lists', () => {
  it('G4-05: every column of section 3 is in `review`', async () => {
    const found = await h.ownerQuery<{ name: string }>(
      `SELECT table_name || '.' || column_name AS name FROM information_schema.columns WHERE table_schema = 'review'`,
    );
    const there = new Set(found.rows.map((r) => r.name));
    const wanted = Object.entries(SCHEMA).flatMap(([table, t]) => Object.keys((t as unknown as { columns: Record<string, unknown> }).columns).map((c) => `${table}.${c}`));
    expect(wanted.length).toBeGreaterThan(50);
    expect(wanted.filter((name) => !there.has(name))).toEqual([]);
  });

  it('G4-61: the module registers at least the audit types of section 8 and the events of section 7', () => {
    const module = createReviewCentreModule();
    const types = new Set((module.auditEntryTypes ?? []).map((t: any) => t.type));
    const events = new Set((module.producesEvents ?? []).map((e: any) => e.type));
    expect(AUDIT_TYPES.filter((t) => !types.has(t))).toEqual([]);
    expect(EVENTS.filter((e) => !events.has(e))).toEqual([]);
  });

  it('G4-70: the module provides and requires at least the ports of 4.7 to 4.9', () => {
    const module = createReviewCentreModule();
    const provided = (module.providesPorts ?? []).map((b) => b.token.name);
    const required = (module.requiresPorts ?? []).map((t) => t.name);
    const used = [...required, ...(module.optionalPorts ?? []).map((t) => t.name)];
    expect(provided).toEqual(expect.arrayContaining(['operational.shiftEnded', 'operational.pendingSubmissions']));
    expect(required).toEqual(expect.arrayContaining(['platform.userAuthority', 'operational.jobClosure']));
    // Required from Phase 5, optional until then (4.7).
    expect(used).toContain('review_centre.approvalEffects');
  });

  it('G4-70: the app mounts exactly the routes of section 6 for the Review Centre', async () => {
    const index = await loadOperational();
    const operational = index.operationalModule;
    const built = await h.buildApp({
      env: apiEnv(),
      modules: [
        createIdentityModule({ requireArchivedWork: providesArchivedWork(operational), provideCeoReentry: requiresCeoReentry(operational) }),
        tenantModule,
        operational,
        createReviewCentreModule({ usageCatalogue: noCatalogue, requireApprovalEffects: false }),
      ],
      emailTransport: recordingEmail().transport,
      passwordEngine: passwordEngine(),
    });
    type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };
    const found: string[] = [];
    const walk = (stack: Layer[]) => {
      for (const layer of stack) {
        if (layer.route) for (const method of Object.keys(layer.route.methods)) found.push(nameOf({ method, path: layer.route.path }));
        else if (layer.handle?.stack) walk(layer.handle.stack);
      }
    };
    const mounted = built.registries!.apiRouters.filter((m) => m.module === 'review_centre');
    expect(mounted.map((m) => m.namespace)).toEqual(['/review-centre']);
    for (const m of mounted) walk((m.router as unknown as { stack: Layer[] }).stack);
    expect(found.sort()).toEqual(ROUTES.map(nameOf).sort());
  });

  it('G4-70: each route refuses every role the list does not give it with 403, and lets the others past the role', async () => {
    const w: World = await world(h);
    const tokens: Record<Role, string> = { ceo: w.c, pm: w.p1, worker: w.w1 };
    const wrong: unknown[] = [];
    for (const route of ROUTES) {
      const path = route.path.replace(/:\w+/g, () => randomUUID());
      for (const role of ALL) {
        const res = route.method === 'get' ? await get(app.gate, tokens[role], path) : await post(app.gate, tokens[role], path, {});
        const refused = res.status === 403 && res.body.error?.code === 'FORBIDDEN';
        // A route that is not mounted answers 404 with no code of a use case: the row above says which.
        if (refused === route.roles.includes(role)) wrong.push([nameOf(route), role, res.status]);
      }
    }
    expect(wrong).toEqual([]);
  });
});
