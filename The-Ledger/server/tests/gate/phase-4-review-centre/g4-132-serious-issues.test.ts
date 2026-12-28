/**
 * G4-132, the half that job M2d (Phase 3's A7) builds: cancelling and approving a cancellation read the real issue store.
 * Spec: docs/backend/phases/PHASE-4-review-centre.md 3.8, 4.8 and 9.4. Closing and issue intake join with M4 and M2b.
 * Issues are seeded as the owner: no command makes one yet. Needs M2a's `review.issue_logs`.
 *
 * Red under: the provider answering nothing, taking another severity or status, another job's or company's issues.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import { call, unchanged } from '../../support/phase3/api.ts';
import { data, refused } from '../../support/phase3/api-2.ts';
import { seedCancellationRequest } from '../../support/phase3/part-2.ts';
import { reviewGate, seedScene, signIn, type Scene } from '../../support/phase4/app.ts';

let h: Harness;
let g: Gate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await reviewGate(h);
});
afterAll(async () => {
  await h?.close();
});

const scene = async () => {
  const s = await seedScene(h);
  const [ceo] = await signIn(g, [s.ceo]);
  return { s, ceo: ceo! };
};

async function issue(s: Scene, severity: string, status: 'open' | 'acknowledged' | 'closed' = 'open', jobId: string = s.j1): Promise<string> {
  const id = randomUUID();
  await h.ownerQuery(
    `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description)
     VALUES ($1, $2, $3, $4, $5, 'safety_hazard', $6, 'Gate issue', 'Gate issue description')`,
    [s.companyId, id, jobId, s.siteId, s.worker1.userId, severity],
  );
  if (status !== 'open') await settle(s, id, status);
  return id;
}
const settle = (s: Scene, id: string, status: 'acknowledged' | 'closed') =>
  h.ownerQuery(
    status === 'acknowledged'
      ? `UPDATE review.issue_logs SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2 WHERE issue_id = $1`
      : `UPDATE review.issue_logs SET status = 'closed', closed_at = now(), closed_by = $2, close_reason = 'Gate reason for closing' WHERE issue_id = $1`,
    [id, s.ceo.userId],
  );

const cancel = (s: Scene, token: string) => call(g, 'post', `/jobs/${s.j1}/cancel`, token, { reason: 'Gate reason' });

describe('G4-132 a serious problem blocks cancelling', () => {
  it('G4-132: open safety and critical issues of this job are named, and no other; once acknowledged the job is cancelled', async () => {
    const { s, ceo } = await scene();
    const serious = [await issue(s, 'safety'), await issue(s, 'critical')];
    await issue(s, 'operational');
    await issue(s, 'informational');
    await issue(s, 'critical', 'acknowledged');
    await issue(s, 'safety', 'closed');
    await issue(s, 'critical', 'open', s.j2);
    await unchanged(h, [s.companyId], async () => {
      const details = refused(await cancel(s, ceo), 'ISSUE_UNACKNOWLEDGED');
      expect([...(details.issueIds as string[])].sort()).toEqual([...serious].sort());
    });
    for (const id of serious) await settle(s, id, 'acknowledged');
    expect(data(await cancel(s, ceo)).status).toBe('cancelled');
  });

  it('G4-132: an open operational issue alone does not block', async () => {
    const { s, ceo } = await scene();
    await issue(s, 'operational');
    expect(data(await cancel(s, ceo)).status).toBe('cancelled');
  });

  it('G4-132: approving a cancellation request is refused by the same read, and the request stays pending', async () => {
    const { s, ceo } = await scene();
    const id = await issue(s, 'safety');
    const requestId = await seedCancellationRequest(h, s.companyId, { jobId: s.j1, requestedBy: s.pm1.userId });
    const approve = () => call(g, 'post', `/cancellation-requests/${requestId}/approve`, ceo, {});
    await unchanged(h, [s.companyId], async () => {
      expect(refused(await approve(), 'ISSUE_UNACKNOWLEDGED').issueIds).toEqual([id]);
    });
    await settle(s, id, 'closed');
    data(await approve());
  });
});
