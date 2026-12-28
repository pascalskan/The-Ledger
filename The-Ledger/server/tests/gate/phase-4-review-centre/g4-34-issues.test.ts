/**
 * G4-34, and the issue-command parts of G4-33, 122, 127 and 132. Spec: docs/backend/phases/PHASE-4-review-centre.md
 * 4.2, 5.3, 6, 7, 8 and 9.4. Job M2c. One company; issues are seeded by the owner and walked to their state through the
 * changes the table's own trigger allows.
 *
 * Not reachable, so in no row (G4-33): system, subscriber, script and causation contexts. No command is exported, and
 * HTTP makes only a live user's context. The stamps' names in `IssueView` are open: they are read from the table.
 *
 * Red under: a state admitted or a stamp set again (34); scope or role not tested (34, 122); the job not read under its
 * lock (34, 132); the 7-day rule missing or writing (34); no `lockAndConfirm` (33); no serious-problem check, or an
 * acknowledgement it does not see (132).
 */
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start } from '../../support/phase2/http.ts';
import { holdThenCommit, LOCK_GUARD_AND_USER } from '../../support/phase2/seed.ts';
import { call } from '../../support/phase3/api.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { moveJob } from '../../support/phase3/part-2.ts';
import { seedScene, type Scene } from '../../support/phase4/app.ts';
import {
  bulkIssues, get, intakeGate, issue, jobIn, newHand, post, refusal, removeWithGrace, sent, still, tokenFor, type Body, type IntakeGate,
} from '../../support/phase4/intake.ts';
import { seedUser } from '../../support/users.ts';

let h: Harness;
let app: IntakeGate;
let s: Scene;
const tokens = { ceo: '', pm1: '', pm2: '', w1: '', bCeo: '', bPm: '' };

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  s = await seedScene(h);
  const other = await seedScene(h);
  app = await intakeGate(h);
  for (const [key, user] of [['ceo', s.ceo], ['pm1', s.pm1], ['pm2', s.pm2], ['w1', s.worker1], ['bCeo', other.ceo], ['bPm', other.pm1]] as const) {
    tokens[key] = await tokenFor(h, user);
  }
});
afterAll(async () => {
  app?.close();
  await h?.close();
});

/** `resolved` and `closed` come two ways: with and without `in_progress`, and closed from `open`. */
type State = 'open' | 'acknowledged' | 'in_progress' | 'resolved' | 'resolvedDirect' | 'closed' | 'closedUnopened';
const WALK: Record<State, readonly string[]> = {
  open: [],
  acknowledged: ['acknowledged'],
  in_progress: ['acknowledged', 'in_progress'],
  resolved: ['acknowledged', 'in_progress', 'resolved'],
  resolvedDirect: ['acknowledged', 'resolved'],
  closed: ['acknowledged', 'in_progress', 'resolved', 'closed'],
  closedUnopened: ['closed'],
};
const REASON = 'Gate close as a duplicate';

async function seeded(state: State, jobId: string = s.j1, daysAgo = 0, severity = 'operational'): Promise<string> {
  const [issueId] = await bulkIssues(h, s, { jobId, by: s.worker1.userId, n: 1, age: 10 * 86400 }, { severity });
  for (const step of WALK[state]) {
    const reason = state === 'closedUnopened' ? `, close_reason = '${REASON}'` : '';
    await h.ownerQuery(
      `UPDATE review.issue_logs SET status = '${step}', ${step}_at = now() - make_interval(hours => $3 * 24), ${step}_by = $2${reason} WHERE issue_id = $1`,
      [issueId, s.ceo.userId, daysAgo],
    );
  }
  return issueId!;
}
const row = async (issueId: string) =>
  (await h.ownerQuery<Record<string, any>>('SELECT * FROM review.issue_logs WHERE issue_id = $1', [issueId])).rows[0]!;

type Command = 'acknowledge' | 'start' | 'resolve' | 'close';
const run = (token: string, issueId: string, command: Command, body: Body = {}) => post(app.gate, token, `/issues/${issueId}/${command}`, body);
const view = (token: string, issueId: string) => get(app.gate, token, `/issues/${issueId}`);

const EVENTS = { acknowledged: 'IssueAcknowledged', in_progress: 'IssueInProgress', resolved: 'IssueResolved', closed: 'IssueClosed' } as const;
const TO = { acknowledge: 'acknowledged', start: 'in_progress', resolve: 'resolved', close: 'closed' } as const;

/** What a command does to each state: it changes it, answers it (the stamp is set), or is refused. */
type Outcome = 'does' | 'same' | 'INVALID_TRANSITION';
const TABLE: Record<Exclude<Command, 'close'>, Record<State, Outcome>> = {
  acknowledge: { open: 'does', acknowledged: 'same', in_progress: 'same', resolved: 'same', resolvedDirect: 'same', closed: 'same', closedUnopened: 'INVALID_TRANSITION' },
  start: {
    open: 'INVALID_TRANSITION', acknowledged: 'does', in_progress: 'same', resolved: 'same', resolvedDirect: 'INVALID_TRANSITION', closed: 'same',
    closedUnopened: 'INVALID_TRANSITION',
  },
  resolve: { open: 'INVALID_TRANSITION', acknowledged: 'does', in_progress: 'does', resolved: 'same', resolvedDirect: 'same', closed: 'same', closedUnopened: 'INVALID_TRANSITION' },
};

async function does(token: string, actor: string, state: State, command: Command, body: Body = {}): Promise<void> {
  const issueId = await seeded(state);
  const to = TO[command];
  const data = sent(await run(token, issueId, command, body), 200, `${state} ${command}`);
  expect([data.issueId, data.status]).toEqual([issueId, to]);
  // `IssueView`'s stamps: the table's columns in camel case.
  const stamp = to === 'in_progress' ? 'inProgress' : to;
  expect(Object.keys(data)).toEqual(expect.arrayContaining([`${stamp}At`, `${stamp}By`]));
  const stored = await row(issueId);
  expect([stored.status, stored[`${to}_by`]]).toEqual([to, actor]);
  const ceoClose = command === 'close' && (state === 'open' || state === 'acknowledged');
  const entries = await auditEntries(h, s.companyId, { sourceObjectId: issueId });
  expect(entries.map((e) => e.entry_type).sort()).toEqual(ceoClose ? ['issue_ceo_closed', 'issue_closed'] : [`issue_${to}`]);
  const events = await recordedEvents(h, s.companyId, { sourceObjectId: issueId });
  expect(events.map((e) => [e.event_type, e.payload])).toEqual([
    [EVENTS[to], { issueId, jobId: s.j1, siteId: s.siteId, reporterId: s.worker1.userId, severity: 'operational' }],
  ]);
}

describe('G4-34 each state and command', () => {
  it.each(Object.keys(TABLE) as Array<keyof typeof TABLE>)('G4-34: %s, as the CEO and the job\'s PM, on every state', async (command) => {
    for (const [state, outcome] of Object.entries(TABLE[command]) as Array<[State, Outcome]>) {
      if (outcome === 'does') {
        await does(tokens.ceo, s.ceo.userId, state, command);
        await does(tokens.pm1, s.pm1.userId, state, command);
        continue;
      }
      const issueId = await seeded(state);
      await still(h, s.companyId, async () => {
        for (const token of [tokens.ceo, tokens.pm1]) {
          const res = await run(token, issueId, command);
          if (outcome === 'same') expect([state, sent(res, 200, state).issueId]).toEqual([state, issueId]);
          else refusal(res, outcome, state);
        }
      });
    }
  });

  it('G4-34: a resolution note is stored; close from resolved takes no reason and is the CEO\'s or the PM\'s', async () => {
    for (const [token, actor] of [[tokens.ceo, s.ceo.userId], [tokens.pm1, s.pm1.userId]] as const) {
      await does(token, actor, 'resolved', 'close');
      await does(token, actor, 'resolvedDirect', 'close');
    }
    const issueId = await seeded('acknowledged');
    sent(await run(tokens.pm1, issueId, 'resolve', { resolutionNote: 'Gate fixed it' }), 200);
    const busy = await seeded('in_progress');
    await still(h, s.companyId, async () => {
      refusal(await run(tokens.ceo, issueId, 'close', { reason: REASON }), 'VALIDATION_ERROR');
      refusal(await run(tokens.ceo, busy, 'resolve', { resolutionNote: 'x'.repeat(2001) }), 'VALIDATION_ERROR');
    });
    sent(await run(tokens.ceo, issueId, 'close'), 200);
    expect((await row(issueId)).resolution_note).toBe('Gate fixed it');
  });

  it('G4-34: close from open or acknowledged is the CEO\'s with a reason; from in_progress it is refused; a closed one is answered', async () => {
    for (const state of ['open', 'acknowledged'] as const) {
      const issueId = await seeded(state);
      await still(h, s.companyId, async () => {
        for (const body of [{}, { reason: REASON }]) refusal(await run(tokens.pm1, issueId, 'close', body), 'FORBIDDEN', state);
        refusal(await run(tokens.ceo, issueId, 'close'), 'REASON_REQUIRED', state);
      });
      await does(tokens.ceo, s.ceo.userId, state, 'close', { reason: REASON });
    }
    const busy = await seeded('in_progress');
    const done = [await seeded('closed'), await seeded('closedUnopened')];
    await still(h, s.companyId, async () => {
      refusal(await run(tokens.ceo, busy, 'close', { reason: REASON }), 'INVALID_TRANSITION');
      refusal(await run(tokens.pm1, busy, 'close'), 'INVALID_TRANSITION');
      for (const issueId of done) {
        for (const token of [tokens.ceo, tokens.pm1]) expect(sent(await run(token, issueId, 'close'), 200).status).toBe('closed');
      }
    });
  });

  it('G4-34: the other job\'s PM is 404 and does not list it; a worker is 403', async () => {
    const issueId = await seeded('open');
    await still(h, s.companyId, async () => {
      for (const command of ['acknowledge', 'start', 'resolve', 'close'] as const) {
        refusal(await run(tokens.pm2, issueId, command), 'NOT_FOUND', command);
        refusal(await run(tokens.w1, issueId, command), 'FORBIDDEN', command);
      }
      refusal(await view(tokens.pm2, issueId), 'NOT_FOUND');
      refusal(await view(tokens.w1, issueId), 'FORBIDDEN');
    });
    const listed = async (token: string) => JSON.stringify(sent(await get(app.gate, token, `/issues?jobId=${s.j1}&status=open&severity=operational`), 200));
    expect(await listed(tokens.pm1)).toContain(issueId);
    expect(await listed(tokens.ceo)).toContain(issueId);
    expect(JSON.stringify(sent(await get(app.gate, tokens.pm2, '/issues'), 200))).not.toContain(issueId);
  });

  it('G4-34: resolved 6 days ago closes; 8 days ago reads closed, close answers it and writes nothing', async () => {
    const young = await seeded('resolvedDirect', s.j1, 6);
    expect(sent(await view(tokens.pm1, young), 200).status).toBe('resolved');
    expect(sent(await run(tokens.pm1, young, 'close'), 200).status).toBe('closed');
    expect((await row(young)).status).toBe('closed');
    const old = await seeded('resolved', s.j1, 8);
    await still(h, s.companyId, async () => {
      expect(sent(await view(tokens.pm1, old), 200).status).toBe('closed');
      for (const token of [tokens.ceo, tokens.pm1]) expect(sent(await run(token, old, 'close'), 200).status).toBe('closed');
    });
  });

  it.each(['closed', 'cancelled'] as const)('G4-34: on a %s job no issue changes; a set stamp is still answered', async (status) => {
    const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const open = await seeded('open', jobId);
    const acknowledged = await seeded('acknowledged', jobId);
    const resolved = await seeded('resolvedDirect', jobId);
    for (const next of status === 'closed' ? (['pending_closure', 'closed'] as const) : (['cancelled'] as const)) {
      await moveJob(h, s.companyId, jobId, next, s.ceo.userId);
    }
    await still(h, s.companyId, async () => {
      refusal(await run(tokens.ceo, open, 'acknowledge'), 'JOB_NOT_OPEN');
      refusal(await run(tokens.ceo, open, 'close', { reason: REASON }), 'JOB_NOT_OPEN');
      refusal(await run(tokens.pm1, acknowledged, 'start'), 'JOB_NOT_OPEN');
      refusal(await run(tokens.pm1, acknowledged, 'resolve'), 'JOB_NOT_OPEN');
      refusal(await run(tokens.pm1, resolved, 'close'), 'JOB_NOT_OPEN');
      expect(sent(await run(tokens.pm1, acknowledged, 'acknowledge'), 200).status).toBe('acknowledged');
    });
  });
});

describe('G4-122, 127 the management view', () => {
  it('G4-122: company B\'s CEO and PM get 404 on every issue route of company A', async () => {
    const issueId = await seeded('open');
    await still(h, s.companyId, async () => {
      for (const token of [tokens.bCeo, tokens.bPm]) {
        for (const command of ['acknowledge', 'start', 'resolve', 'close'] as const) {
          refusal(await run(token, issueId, command, command === 'close' ? { reason: REASON } : {}), 'NOT_FOUND', command);
        }
        refusal(await view(token, issueId), 'NOT_FOUND');
        expect(JSON.stringify(sent(await get(app.gate, token, `/issues?jobId=${s.j1}`), 200))).not.toContain(issueId);
      }
    });
  });

  it('G4-127: a removed reporter\'s problem carries `assignment_ended`, one sent while assigned does not', async () => {
    const hand = await newHand(h, s);
    const send = async () => {
      const body = issue(s.j1);
      sent(await post(app.gate, hand.token, '/me/issues', body));
      return body.issueId as string;
    };
    const before = await send();
    await removeWithGrace(h, s, hand.onJ1, 0, 3);
    const after = await send();
    const flags = async (issueId: string) => sent(await view(tokens.pm1, issueId), 200).flags.map((f: { code: string }) => f.code);
    expect(await flags(after)).toContain('assignment_ended');
    expect(await flags(before)).not.toContain('assignment_ended');
  });
});

describe('G4-33 the account under the lock', () => {
  it.each(['ceo', 'pm'] as const)('G4-33: a %s deactivated or given another role while the command waits is 403; nothing is written', async (role) => {
    for (const change of [
      `UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`,
      `UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1`,
    ]) {
      const user = await seedUser(h, { companyId: s.companyId, role });
      const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
      if (role === 'pm') await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, user.userId]);
      const issueId = await seeded('open', jobId);
      const token = await tokenFor(h, user);
      await still(h, s.companyId, async () => {
        const held = await holdThenCommit(h, LOCK_GUARD_AND_USER, [user.userId]);
        let answer: Promise<Response>;
        try {
          answer = start(run(token, issueId, 'acknowledge'));
          await waitForLockWaiters(h, 1);
          await held.commit([change, [user.userId]]);
        } finally {
          await held.release();
        }
        expect((await answer).status).toBe(403);
      });
    }
  });
});

describe('G4-132 a serious problem and a cancellation', () => {
  const cancel = (jobId: string) => call(app.gate, 'post', `/jobs/${jobId}/cancel`, tokens.ceo, { reason: 'Gate cancel reason' });
  const LOCK_JOB = 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE';

  it.each(['safety', 'critical'])('G4-132: a %s problem holds the cancellation until it is acknowledged', async (severity) => {
    const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const issueId = await seeded('open', jobId, 0, severity);
    await still(h, s.companyId, async () => {
      expect(refusal(await cancel(jobId), 'ISSUE_UNACKNOWLEDGED')).toMatchObject({ issueIds: [issueId] });
    });
    sent(await run(tokens.pm1, issueId, 'acknowledge'), 200);
    expect((await cancel(jobId)).status).toBe(200);
  });

  it('G4-132: a cancellation committed while the acknowledgement waits for the job: JOB_NOT_OPEN, the problem stays open', async () => {
    const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const issueId = await seeded('open', jobId);
    await still(h, s.companyId, async () => {
      const held = await holdThenCommit(h, LOCK_JOB, [jobId]);
      let answer: Promise<Response>;
      try {
        answer = start(run(tokens.ceo, issueId, 'acknowledge'));
        await waitForLockWaiters(h, 1);
        await held.commit([
          `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'Gate cancelled' WHERE job_id = $1`,
          [jobId, s.ceo.userId],
        ]);
      } finally {
        await held.release();
      }
      refusal(await answer, 'JOB_NOT_OPEN');
    });
  });

  it('G4-132: an acknowledgement committed while the cancellation waits for the job is seen', async () => {
    const { jobId } = await jobIn(h, s, 'active', [s.worker1.userId]);
    const issueId = await seeded('open', jobId, 0, 'critical');
    const held = await holdThenCommit(h, LOCK_JOB, [jobId]);
    let answer: Promise<Response>;
    try {
      answer = start(cancel(jobId));
      await waitForLockWaiters(h, 1);
      await held.commit([
        `UPDATE review.issue_logs SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2 WHERE issue_id = $1`,
        [issueId, s.ceo.userId],
      ]);
    } finally {
      await held.release();
    }
    expect((await answer).status).toBe(200);
  });
});
