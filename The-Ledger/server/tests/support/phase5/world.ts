/** A company of spec 9.1 (Phase 5): CEOs C1 and C2, PMs P1 (job J1) and P2 (J2), workers W1 and W2, stock and assets. */
import type { Harness } from '../harness.ts';
import { seedScene, type Scene } from '../phase4/app.ts';
import { seedItem, seedLocation } from '../phase4a/seeds.ts';
import { seedUser, type SeededUser } from '../users.ts';
import { seedUsedAsset } from './seeds.ts';

export interface World extends Scene {
  readonly ceo2: SeededUser;
  readonly items: readonly [string, string];
  readonly depot: string;
  readonly assets: readonly [string, string];
}

export async function seedWorld(h: Harness): Promise<World> {
  const s = await seedScene(h);
  const ceo2 = await seedUser(h, { companyId: s.companyId, role: 'ceo' });
  const depot = await seedLocation(h, s, 'depot', { isDefault: true });
  const items = [await seedItem(h, s, { name: 'Gate item one' }), await seedItem(h, s, { name: 'Gate item two' })] as const;
  const assets = [await seedUsedAsset(h, s.companyId, s.ceo.userId), await seedUsedAsset(h, s.companyId, s.ceo.userId)] as const;
  return { ...s, ceo2, depot, items, assets };
}
