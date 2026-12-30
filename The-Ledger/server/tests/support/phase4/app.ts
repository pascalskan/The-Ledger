/**
 * The real chain (spec 9.1, "Seams"): the real tenant, identity, Operational and Review Centre modules, with NO fake
 * port. `operationalApp` and `gate33` of Phase 3 merge fakes that would beat the Review Centre's own, so neither is used.
 */
import { createIdentityModule } from '../../../modules/identity/index.ts';
import { tenantModule } from '../../../modules/tenant/index.ts';
import type { ModuleRegistration } from '../../../platform/testing/index.ts';
import type { Harness } from '../harness.ts';
import { gateClock } from '../phase2/clock.ts';
import { client as identityClient, type Gate } from '../phase2/http.ts';
import { identityApp, type IdentityApp } from '../phase2/identity-app.ts';
import { tokenOf } from '../phase3/api.ts';
import {
  loadOperational, requiresCeoReentry, seedClient, seedOperationalUsers, seedSite, seedWorkerProfile, seedWorkerRate, type OperationalUsers,
} from '../phase3/part-1.ts';
import { moveJob, seedAssignment, seedJob } from '../phase3/part-2.ts';
import { msIso } from '../phase3/shifts.ts';
import type { SeededUser } from '../users.ts';
import { noCatalogue } from './catalogue.ts';
import { loadReview } from './seams.ts';

export interface ReviewAppOptions {
  /** Test-owned modules beside the four. */
  readonly extraModules?: readonly ModuleRegistration[];
  /** Default true. False leaves the Review Centre out: start-up must then refuse (G4-17). */
  readonly review?: boolean;
  /** Phase 4a part 4a.2: Identity then refuses to start without an equipment provider. */
  readonly requireArchivedEquipment?: boolean;
  /** Phase 4a part 4.6, M2c: the Review Centre then refuses to start without the equipment port's provider. */
  readonly requireUnfinishedAssets?: boolean;
}

export async function reviewModules(options: ReviewAppOptions = {}): Promise<(clock?: () => Date) => ModuleRegistration[]> {
  const operational = await loadOperational();
  const review = options.review === false ? undefined : (await loadReview()).createReviewCentreModule({
    usageCatalogue: noCatalogue,
    requireUnfinishedAssets: options.requireUnfinishedAssets === true,
    // Phase 5 makes the effects port required by default (its 11.2): these apps have no provider.
    requireApprovalEffects: false,
  });
  return (clock) => [
    createIdentityModule({
      requireArchivedWork: true,
      requireArchivedEquipment: options.requireArchivedEquipment === true,
      provideCeoReentry: requiresCeoReentry(operational.operationalModule),
      ...(clock === undefined ? {} : { clock }),
    }),
    tenantModule,
    operational.operationalModule,
    ...(review === undefined ? [] : [review]),
    ...(options.extraModules ?? []),
  ];
}

export async function reviewApp(h: Harness, options: ReviewAppOptions = {}): Promise<IdentityApp> {
  const modules = await reviewModules(options);
  const clock = gateClock();
  return identityApp(h, { clock, modules: () => modules(clock.now) });
}

export const reviewGate = async (h: Harness, options: ReviewAppOptions = {}): Promise<Gate> => identityClient(await reviewApp(h, options));

export interface Scene extends OperationalUsers {
  readonly clientId: string;
  readonly siteId: string;
  /** PM1's active job, both workers assigned long ago. */
  readonly j1: string;
  /** PM2's active job, worker1 assigned long ago. */
  readonly j2: string;
  readonly assignments: { readonly w1j1: string; readonly w2j1: string; readonly w1j2: string };
  /** One base instant of the database clock, ten days back: every seeded time of the scene is measured from it. */
  readonly base: string;
}

/** `seconds` after the scene's base, to the millisecond. */
export const at = (scene: { base: string }, seconds: number): string => new Date(new Date(scene.base).getTime() + seconds * 1000).toISOString();

export interface SceneOptions {
  /** Worker1's base rate; worker2's. */
  readonly rate1?: string;
  readonly rate2?: string;
}

/** A company with its site, two active jobs, both workers profiled with a rate. No shift. */
export async function seedScene(h: Harness, options: SceneOptions = {}): Promise<Scene> {
  const users = await seedOperationalUsers(h);
  const { companyId, ceo, pm1, pm2, worker1, worker2 } = users;
  const clientId = await seedClient(h, companyId, ceo.userId);
  const siteId = await seedSite(h, companyId, clientId, ceo.userId, { assignedPmId: pm1.userId });
  const base = await msIso(h, -10 * 86400);
  const assignedAt = at({ base }, -30 * 86400);
  const jobFor = (assignedPmId: string) => seedJob(h, companyId, { clientId, siteId, createdBy: ceo.userId, assignedPmId, status: 'draft' });
  const j1 = await jobFor(pm1.userId);
  const j2 = await jobFor(pm2.userId);
  const rates = [[worker1.userId, options.rate1 ?? '18.00'], [worker2.userId, options.rate2 ?? '20.00']] as const;
  for (const [workerId, rate] of rates) {
    await seedWorkerProfile(h, companyId, workerId, ceo.userId);
    await seedWorkerRate(h, companyId, workerId, ceo.userId, { rate, setAt: new Date(assignedAt) });
  }
  // An assignment names a worker profile, so the profiles come first.
  const assign = (jobId: string, workerId: string) => seedAssignment(h, companyId, jobId, workerId, ceo.userId, { assignedAt });
  const assignments = { w1j1: await assign(j1, worker1.userId), w2j1: await assign(j1, worker2.userId), w1j2: await assign(j2, worker1.userId) };
  for (const jobId of [j1, j2]) {
    for (const status of ['scheduled', 'active'] as const) {
      await moveJob(h, companyId, jobId, status, ceo.userId);
    }
  }
  return { ...users, clientId, siteId, j1, j2, assignments, base };
}

export const signIn = async (gate: Gate, users: readonly SeededUser[]): Promise<string[]> => {
  const tokens: string[] = [];
  for (const user of users) tokens.push(await tokenOf(gate, user));
  return tokens;
};
