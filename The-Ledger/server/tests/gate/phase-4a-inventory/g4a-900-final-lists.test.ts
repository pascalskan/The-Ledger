/**
 * The final lists of Phase 4a (spec 4.6, 6.1, 6.2, 7, 8, 11.3 G4): the module's audit types, events and ports, and every
 * route with its roles. Audit types, events and ports are "at least", so that Phase 5's additions pass. Routes are exact
 * both ways: a route a later phase adds goes on the list in the same step, with its roles. The columns are held exactly
 * by G4a-01.
 *
 * Red under: an audit type, event or port gone or renamed; a route of Inventory missing, not on the list, or open to a
 * role the list does not give it.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInventoryModule } from '../../../modules/inventory/index.ts';
import { createHarness, type Harness } from '../../support/harness.ts';
import { recordingEmail } from '../../support/phase2/email.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { passwordEngine } from '../../support/phase2/password-engine.ts';
import { call } from '../../support/phase3/api.ts';
import { reviewModules } from '../../support/phase4/app.ts';
import { inventoryGate, scene, type Scene } from '../../support/phase4a/app.ts';
import { apiEnv } from '../../support/test-env.ts';

let h: Harness;
let g: Gate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await inventoryGate(h);
});
afterAll(async () => {
  await h?.close();
});

const words = (list: string) => list.trim().split(/\s+/);

const AUDIT_TYPES = words(`
  stock_item_created stock_item_updated stock_item_cost_changed stock_item_discontinued stock_location_created
  stock_location_updated stock_replenishment_recorded stock_transfer_recorded stock_writeoff_approved stock_writeoff_requested
  stock_writeoff_declined stock_writeoff_withdrawn stock_low_alert_triggered asset_created asset_updated asset_cost_changed
  asset_assigned_to_job asset_assigned_to_worker asset_assigned_to_site asset_assignment_ended asset_maintenance_started
  asset_maintenance_completed asset_retired asset_status_changed asset_requested asset_request_approved
  asset_request_declined asset_request_withdrawn
`);
const EVENTS = words(`
  StockLevelUpdated StockReplenishmentRecorded StockWriteOffApproved StockLowAlertTriggered AssetCreated AssetAssigned
  AssetAssignmentEnded AssetMaintenanceStarted AssetMaintenanceCompleted AssetRetired
`);

type Role = 'ceo' | 'pm' | 'worker';
type Method = 'get' | 'post' | 'patch';
const ALL: readonly Role[] = ['ceo', 'pm', 'worker'];
const MANAGEMENT: readonly Role[] = ['ceo', 'pm'];
const CEO: readonly Role[] = ['ceo'];
const PM: readonly Role[] = ['pm'];
const each = (mount: '/stock' | '/assets', roles: readonly Role[], method: Method, paths: string) =>
  words(paths).map((path) => ({ mount, method, path, roles }));
const ROUTES = [
  ...each('/stock', MANAGEMENT, 'get', `/items /items/:itemId /items/:itemId/costs /items/:itemId/levels /locations /locations/:locationId
    /locations/:locationId/levels /write-off-requests /write-off-requests/:requestId /movements /attention/negative
    /attention/below-threshold /attention/archived-site-stores /attention/holder-inactive-vans /attention/inactive-locations`),
  ...each('/stock', MANAGEMENT, 'post', `/items /items/:itemId/cost /items/:itemId/discontinue /locations
    /locations/:locationId/deactivate /locations/:locationId/reactivate /replenishments /transfers`),
  ...each('/stock', MANAGEMENT, 'patch', '/items/:itemId /locations/:locationId'),
  ...each('/stock', CEO, 'post', `/locations/:locationId/make-default /write-offs /write-off-requests/:requestId/approve
    /write-off-requests/:requestId/decline`),
  ...each('/stock', CEO, 'get', '/price-changes'),
  ...each('/stock', PM, 'post', '/write-off-requests /write-off-requests/:requestId/withdraw'),
  ...each('/stock', ALL, 'get', '/catalogue'),
  ...each('/assets', MANAGEMENT, 'get', `/ /:assetId /:assetId/assignments /:assetId/maintenance /:assetId/usage /:assetId/rates
    /:assetId/purchase-costs /requests /requests/:requestId /attention/job-over /attention/holder-inactive /attention/site-archived`),
  ...each('/assets', MANAGEMENT, 'post', `/:assetId/assignments /:assetId/assignments/:assignmentId/end /:assetId/maintenance
    /:assetId/maintenance/:maintenanceId/complete`),
  ...each('/assets', CEO, 'post', `/ /:assetId/rate /:assetId/purchase-cost /:assetId/retire /requests/:requestId/approve
    /requests/:requestId/decline`),
  ...each('/assets', CEO, 'patch', '/:assetId'),
  ...each('/assets', CEO, 'get', '/rate-changes'),
  ...each('/assets', PM, 'post', '/requests /requests/:requestId/withdraw'),
  ...each('/assets', ALL, 'get', '/catalogue'),
];
const nameOf = (r: { mount: string; method: string; path: string }) => `${r.method.toUpperCase()} ${r.mount}${r.path}`;

describe('G4a-900 the final lists of Phase 4a', () => {
  it('G4a-900: the module registers at least the audit types of section 8 and the events of section 7', () => {
    const module = createInventoryModule();
    const types = new Set((module.auditEntryTypes ?? []).map((t: any) => t.type));
    const events = new Set((module.producesEvents ?? []).map((e: any) => e.type));
    expect(AUDIT_TYPES.filter((t) => !types.has(t))).toEqual([]);
    expect(EVENTS.filter((e) => !events.has(e))).toEqual([]);
  });

  it('G4a-900: the module provides and requires at least the ports of 4.6', () => {
    const module = createInventoryModule();
    expect((module.providesPorts ?? []).map((b) => b.token.name)).toEqual(
      expect.arrayContaining(['identity.archivedEquipment', 'review_centre.unfinishedAssets', 'review_centre.usageCatalogue']),
    );
    expect((module.requiresPorts ?? []).map((t) => t.name)).toContain('platform.userAuthority');
  });

  it('G4a-900: the app mounts exactly the routes of 6.1 and 6.2 for Inventory', async () => {
    const built = await h.buildApp({
      env: apiEnv(),
      modules: (await reviewModules({ requireArchivedEquipment: true, requireUnfinishedAssets: true, extraModules: [createInventoryModule()] }))(),
      emailTransport: recordingEmail().transport,
      passwordEngine: passwordEngine(),
    });
    type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };
    const found: string[] = [];
    const walk = (mount: string, stack: Layer[]) => {
      for (const layer of stack) {
        if (layer.route) for (const method of Object.keys(layer.route.methods)) found.push(nameOf({ mount, method, path: layer.route.path }));
        else if (layer.handle?.stack) walk(mount, layer.handle.stack);
      }
    };
    const mounted = built.registries!.apiRouters.filter((m) => m.module === 'inventory');
    expect(mounted.map((m) => m.namespace).sort()).toEqual(['/assets', '/stock']);
    for (const m of mounted) walk(m.namespace, (m.router as unknown as { stack: Layer[] }).stack);
    expect(found.sort()).toEqual(ROUTES.map(nameOf).sort());
  });

  it('G4a-900: each route refuses every role the list does not give it with 403, and lets the others past the role', async () => {
    const s: Scene = await scene(h);
    const tokens: Record<Role, string> = { ceo: s.c1, pm: s.p1, worker: s.w1 };
    const wrong: unknown[] = [];
    for (const route of ROUTES) {
      const rest = route.path === '/' ? '' : route.path.replace(/:\w+/g, () => randomUUID());
      for (const role of ALL) {
        const res = await call(g, route.method, `${route.mount}${rest}`, tokens[role], route.method === 'get' ? undefined : {});
        const refused = res.status === 403 && res.body.error?.code === 'FORBIDDEN';
        if (refused === route.roles.includes(role)) wrong.push([nameOf(route), role, res.status]);
      }
    }
    expect(wrong).toEqual([]);
  });
});
