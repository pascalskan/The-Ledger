/**
 * Milestones and deliverables: every command of both lists, repeats and reused ids, finished jobs, exact entries, no
 * text outside its row. Spec: docs/backend/phases/PHASE-3-operational.md 3.9, 4.8, 4.11, 5.6, 6.3, 6.4, 6.5, 7, 8,
 * G3-30, 61, 63, 65, 67, 68, 94, 109.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { withAuditInsertRevoked } from '../../support/unit-helpers.ts';
import { waitForLockWaiters } from '../../support/phase1/race.ts';
import { start as send } from '../../support/phase2/http.ts';
import { holdThenCommit } from '../../support/phase2/seed.ts';
import { call, everyRow, unchanged } from '../../support/phase3/api.ts';
import { addUser, data, refused } from '../../support/phase3/api-2.ts';
import { auditEntries, recordedEvents } from '../../support/phase3/part-1.ts';
import { bench34, BOTH, itemBody, itemRow, items, LISTS, seedItem, viewKeys, type ItemList } from '../../support/phase3/items.ts';
import { jobFor, mark } from '../../support/phase3/shifts.ts';

const rows = bench34();

async function scene(status: 'draft' | 'scheduled' | 'active' | 'pending_closure' | 'closed' | 'cancelled' = 'active') {
  const at = await rows.fresh();
  const { jobId } = await jobFor(at.h, at.w, { status });
  return { ...at, jobId };
}

const DAY1 = '2026-03-29';
const DAY2 = '2026-10-25';
/** Every date of the list set to `value`. */
const dated = (list: ItemList, value: string | null) => Object.fromEntries(list.dates.map((d) => [d, value]));

describe('G3-94 each command, for both lists', () => {
  it.each(BOTH)('G3-94: a %s is added with and without its optional fields, read back, on every open job status', async (_name, list) => {
    // One world for the four: four would not fit the time a row has on a cold start.
    const { h, g, w } = await rows.fresh();
    for (const status of ['draft', 'scheduled', 'active', 'pending_closure'] as const) {
      const { jobId } = await jobFor(h, w, { status });
      const bare = itemBody(list);
      const full = itemBody(list, { title: 'Gate full', description: 'Gate two\nlines', status: list.statuses.at(-1), ...dated(list, DAY1) });
      for (const [body, description, dates] of [[bare, null, null], [full, 'Gate two\nlines', DAY1]] as const) {
        const view = data(await items.create(g, w.tokens.pm1, list, jobId, body), 201);
        expect(Object.keys(view).sort()).toEqual(viewKeys(list));
        expect(view).toEqual({ [list.idField]: body[list.idField], jobId, title: body.title, description, status: body.status, ...dated(list, dates), removedAt: null });
        const row = (await itemRow(h, list, w.companyId, body[list.idField] as string))!;
        expect([row.job_id, row.title, row.description, row.status, row.created_by, row.removed_at, ...list.dateColumns.map((d) => row[d])]).toEqual([
          jobId, body.title, description, body.status, w.pm1.userId, null, ...list.dateColumns.map(() => dates),
        ]);
      }
    }
  });

  it.each(BOTH)('G3-94: each field of a %s is changed alone and each date set, changed and cleared; the rest is kept', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const body = itemBody(list, { description: 'Gate first words' });
    const id = body[list.idField] as string;
    data(await items.create(g, w.tokens.pm1, list, jobId, body), 201);
    const want: Record<string, unknown> = { [list.idField]: id, jobId, title: body.title, description: 'Gate first words', status: body.status, ...dated(list, null), removedAt: null };
    let stamp = (await itemRow(h, list, w.companyId, id))!.updated_at;
    const change = async (sent: Record<string, unknown>) => {
      Object.assign(want, sent);
      expect(data(await items.update(g, w.tokens.pm1, list, jobId, id, sent))).toEqual(want);
      const row = (await itemRow(h, list, w.companyId, id))!;
      expect([row.title, row.description, row.status, ...list.dateColumns.map((d) => row[d])]).toEqual([
        want.title, want.description, want.status, ...list.dates.map((d) => want[d]),
      ]);
      expect(row.updated_at).not.toBe(stamp);
      stamp = row.updated_at;
    };
    await change({ title: 'Gate second title' });
    await change({ description: 'Gate second words' });
    await change({ description: null });
    await change({ description: 'Gate third words' });
    for (const field of list.dates) {
      await change({ [field]: DAY1 });
      await change({ [field]: DAY2 });
      await change({ [field]: null });
      await change({ [field]: DAY1 });
    }
    await change({ title: 'Gate all', description: null, status: list.statuses[1], ...dated(list, DAY2) });
  });

  it.each(BOTH)('G3-94: a %s status moves in every direction', async (_name, list) => {
    const { g, w, jobId } = await scene();
    const body = itemBody(list);
    data(await items.create(g, w.tokens.pm1, list, jobId, body), 201);
    let at = list.statuses[0]!;
    for (const from of list.statuses) {
      for (const to of list.statuses) {
        for (const status of [from, to]) {
          if (status === at) continue;
          expect(data(await items.update(g, w.tokens.ceo, list, jobId, body[list.idField] as string, { status })).status).toBe(status);
          at = status;
        }
      }
    }
  });

  it.each(BOTH)('G3-94: a removed %s is listed with `removedAt`, is not edited, and removing it again changes nothing', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const body = itemBody(list);
    const id = body[list.idField] as string;
    data(await items.create(g, w.tokens.pm1, list, jobId, body), 201);
    const before = (await itemRow(h, list, w.companyId, id))!.updated_at;
    const removed = data(await items.remove(g, w.tokens.pm1, list, jobId, id));
    expect((await itemRow(h, list, w.companyId, id))!.updated_at).not.toBe(before);
    expect(Object.keys(removed).sort()).toEqual(viewKeys(list));
    const row = (await itemRow(h, list, w.companyId, id))!;
    expect(row.removed_by).toBe(w.pm1.userId);
    expect(removed.removedAt).toBe(new Date(row.removed_at).toISOString());
    expect(data(await items.list(g, w.tokens.pm2, list, jobId))).toEqual([removed]);
    await unchanged(h, [w.companyId], async () => {
      expect(data(await items.remove(g, w.tokens.ceo, list, jobId, id))).toEqual(removed);
      for (const sent of [{ title: 'Gate other' }, { status: list.statuses[1] }, { [list.dates[0]!]: DAY1 }, { description: 'Gate other' }]) {
        for (const token of [w.tokens.pm1, w.tokens.ceo]) refused(await items.update(g, token, list, jobId, id, sent), 'INVALID_TRANSITION');
      }
      // What it already holds is a repeat, removed or not (5).
      expect(data(await items.update(g, w.tokens.pm1, list, jobId, id, { title: body.title }))).toEqual(removed);
    });
  });

  it.each(BOTH)('G3-94: an edit of a %s that changes nothing answers the row and writes nothing', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const body = itemBody(list, { description: 'Gate words', ...dated(list, DAY1) });
    const id = body[list.idField] as string;
    const view = data(await items.create(g, w.tokens.pm1, list, jobId, body), 201);
    await unchanged(h, [w.companyId], async () => {
      for (const sent of [{}, { title: body.title }, { title: `  ${body.title}  ` }, { description: 'Gate words', status: body.status, ...dated(list, DAY1) }]) {
        expect([sent, data(await items.update(g, w.tokens.pm1, list, jobId, id, sent))]).toEqual([sent, view]);
      }
    });
  });

  it.each(BOTH)('G3-94: a bad body or query for a %s is 400 and writes nothing', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const id = await seedItem(h, list, w.companyId, jobId, w.pm1.userId);
    const otherStatus = list.name === 'milestone' ? 'pending' : 'upcoming';
    const otherDate = list.name === 'milestone' ? 'issuedDate' : 'targetDate';
    const bad: Array<Record<string, unknown>> = [
      { title: '' }, { title: '   ' }, { title: null }, { title: 'a'.repeat(201) }, { title: 'two\nlines' }, { title: 7 }, { description: '' },
      { description: 'a'.repeat(4001) }, { status: null }, { status: otherStatus }, { status: 'Approved' }, { [list.dates[0]!]: '2026-02-30' },
      { [list.dates[0]!]: '2026-03-29T00:00:00Z' }, { [list.dates[0]!]: '' }, { [otherDate]: DAY1 }, { removedAt: null }, { jobId }, { createdBy: w.ceo.userId },
    ];
    await unchanged(h, [w.companyId], async () => {
      for (const more of bad) {
        refused(await items.create(g, w.tokens.pm1, list, jobId, itemBody(list, more)), 'VALIDATION_ERROR', `create ${JSON.stringify(more)}`);
        refused(await items.update(g, w.tokens.pm1, list, jobId, id, more), 'VALIDATION_ERROR', `update ${JSON.stringify(more)}`);
      }
      for (const missing of [list.idField, 'title', 'status']) {
        const body = itemBody(list);
        delete body[missing];
        refused(await items.create(g, w.tokens.pm1, list, jobId, body), 'VALIDATION_ERROR', `without ${missing}`);
      }
      refused(await items.create(g, w.tokens.pm1, list, jobId, itemBody(list, { [list.idField]: 'gate' })), 'VALIDATION_ERROR');
      refused(await items.update(g, w.tokens.pm1, list, jobId, id, { [list.idField]: id }), 'VALIDATION_ERROR');
      refused(await call(g, 'post', `/jobs/${jobId}/${list.path}?x=1`, w.tokens.pm1, itemBody(list)), 'VALIDATION_ERROR');
      refused(await call(g, 'patch', `/jobs/${jobId}/${list.path}/${id}?x=1`, w.tokens.pm1, { title: 'x' }), 'VALIDATION_ERROR');
      refused(await call(g, 'post', `/jobs/${jobId}/${list.path}/${id}/remove?x=1`, w.tokens.pm1), 'VALIDATION_ERROR');
      refused(await call(g, 'post', `/jobs/${jobId}/${list.path}/${id}/remove`, w.tokens.pm1, { reason: 'gate' }), 'VALIDATION_ERROR');
      for (const path of [`/jobs/gate/${list.path}`, `/jobs/${jobId}/${list.path}/gate/remove`]) {
        refused(await call(g, 'post', path, w.tokens.pm1, path.endsWith('remove') ? undefined : itemBody(list)), 'VALIDATION_ERROR', path);
      }
      for (const query of ['?include=removed', '?limit=0', '?limit=201', '?cursor=gate', '?status=x']) {
        refused(await items.list(g, w.tokens.pm1, list, jobId, query), 'VALIDATION_ERROR', query);
      }
    });
    data(await items.create(g, w.tokens.pm1, list, jobId, itemBody(list, { title: 'a'.repeat(200), description: 'a'.repeat(4000) })), 201);
  });
});

describe('G3-61, 63 creating twice', () => {
  it.each(BOTH)('G3-61: a %s sent again answers 200 with the current row, whatever was sent and whatever the creator may now do', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const body = itemBody(list);
    const id = body[list.idField] as string;
    data(await items.create(g, w.tokens.pm1, list, jobId, body), 201);
    data(await items.update(g, w.tokens.ceo, list, jobId, id, { title: 'Gate edited', status: list.statuses[1] }));
    const again = async () => {
      let view: any;
      await unchanged(h, [w.companyId], async () => {
        view = data(await items.create(g, w.tokens.pm1, list, jobId, { ...body, description: 'Gate other words' }));
      });
      return [view.title, view.status, view.description, view.removedAt === null];
    };
    expect(await again()).toEqual(['Gate edited', list.statuses[1], null, true]);
    await h.ownerQuery('UPDATE operational.jobs SET assigned_pm_id = $2 WHERE job_id = $1', [jobId, w.pm2.userId]);
    expect(await again()).toEqual(['Gate edited', list.statuses[1], null, true]);
    data(await items.remove(g, w.tokens.ceo, list, jobId, id));
    expect(await again()).toEqual(['Gate edited', list.statuses[1], null, false]);
    await h.ownerQuery(`UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'gate' WHERE job_id = $1`, [jobId, w.ceo.userId]);
    expect(await again()).toEqual(['Gate edited', list.statuses[1], null, false]);
  });

  it.each(BOTH)('G3-63: a %s id used by another creator or on another job is ID_IN_USE; on the other list and in another company it is new', async (_name, list) => {
    const s = await scene();
    const { h, g, w, jobId } = s;
    const other = await jobFor(h, w);
    const body = itemBody(list);
    const id = body[list.idField] as string;
    data(await items.create(g, w.tokens.pm1, list, jobId, body), 201);
    await unchanged(h, [w.companyId], async () => {
      refused(await items.create(g, w.tokens.ceo, list, jobId, body), 'ID_IN_USE', 'another creator');
      refused(await items.create(g, w.tokens.pm1, list, other.jobId, body), 'ID_IN_USE', 'another job');
      // The id is told before the job: an unknown one, and one the actor may not change.
      refused(await items.create(g, w.tokens.pm1, list, randomUUID(), body), 'ID_IN_USE', 'unknown job');
      refused(await items.create(g, w.tokens.pm2, list, jobId, body), 'ID_IN_USE', 'another PM');
    });
    const second = LISTS.find((l) => l !== list)!;
    data(await items.create(g, w.tokens.pm1, second, jobId, itemBody(second, { [second.idField]: id })), 201);
    const b = await scene();
    data(await items.create(b.g, b.w.tokens.pm1, list, b.jobId, itemBody(list, { [list.idField]: id, title: 'Gate company B' })), 201);
    expect((await itemRow(h, list, w.companyId, id))!.title).toBe(body.title);
    expect((await itemRow(h, list, b.w.companyId, id))!.title).toBe('Gate company B');
  });

  it.each(BOTH)('G3-61: the same %s twice at once: one 201, one 200, one row, one entry', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const body = itemBody(list);
    const trail = await mark(h, w.companyId);
    const hold = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE', [jobId]);
    let answers;
    try {
      const one = send(items.create(g, w.tokens.pm1, list, jobId, body));
      const two = send(items.create(g, w.tokens.pm1, list, jobId, body));
      answers = Promise.all([one, two]);
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    expect((await answers).map((r) => r.status).sort()).toEqual([200, 201]);
    expect((await trail.audit()).map((e) => e.entry_type)).toEqual([list.type]);
  });

  it.each(BOTH)('G3-63: two people send one %s id to two jobs at once: one is stored, the other ID_IN_USE', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const other = await jobFor(h, w);
    const body = itemBody(list);
    const hold = await holdThenCommit(h, 'SELECT 1 FROM operational.jobs WHERE job_id = ANY($1::uuid[]) FOR NO KEY UPDATE', [[jobId, other.jobId]]);
    let answers;
    try {
      const one = send(items.create(g, w.tokens.pm1, list, jobId, body));
      const two = send(items.create(g, w.tokens.ceo, list, other.jobId, body));
      answers = Promise.all([one, two]);
      await waitForLockWaiters(h, 2);
    } finally {
      await hold.release();
    }
    expect((await answers).map((r) => [r.status, r.body.error?.code]).sort()).toEqual([[201, undefined], [409, 'ID_IN_USE']]);
  });
});

describe('G3-63 an id taken by a command not yet committed', () => {
  // The read before the insert cannot see it: the insert itself must answer.
  it.each(BOTH)('G3-63: a %s whose id another is still writing is ID_IN_USE once that commits, and writes nothing', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const body = itemBody(list);
    const id = body[list.idField] as string;
    const trail = await mark(h, w.companyId);
    const hold = await holdThenCommit(
      h,
      `INSERT INTO operational.${list.table} (company_id, ${list.column}, job_id, title, status, created_by) VALUES ($1, $2, $3, 'Gate first writer', $4, $5)`,
      [w.companyId, id, jobId, list.statuses[0], w.ceo.userId],
    );
    let answer;
    try {
      answer = send(items.create(g, w.tokens.pm1, list, jobId, body));
      await waitForLockWaiters(h, 1);
      await hold.commit();
    } finally {
      await hold.release();
    }
    refused(await answer, 'ID_IN_USE');
    const row = (await itemRow(h, list, w.companyId, id))!;
    expect([row.title, row.created_by]).toEqual(['Gate first writer', w.ceo.userId]);
    expect(await trail.audit()).toEqual([]);
  });
});

describe('G3-30 a finished job takes no change', () => {
  it.each(['closed', 'cancelled'] as const)('G3-30: on a %s job add, edit and remove are JOB_NOT_OPEN; the repeats answer 200; reads work', async (status) => {
    const { h, g, w, jobId } = await scene(status);
    for (const list of LISTS) {
      const id = await seedItem(h, list, w.companyId, jobId, w.pm1.userId, { title: 'Gate kept' });
      const gone = await seedItem(h, list, w.companyId, jobId, w.pm1.userId, { removedBy: w.pm1.userId });
      await unchanged(h, [w.companyId], async () => {
        refused(await items.create(g, w.tokens.pm1, list, jobId, itemBody(list)), 'JOB_NOT_OPEN', 'create');
        for (const sent of [{ title: 'Gate new' }, { status: list.statuses[1] }, { [list.dates[0]!]: DAY1 }, { description: 'gate' }]) {
          refused(await items.update(g, w.tokens.pm1, list, jobId, id, sent), 'JOB_NOT_OPEN', 'edit');
          refused(await items.update(g, w.tokens.ceo, list, jobId, gone, sent), 'JOB_NOT_OPEN', 'edit of a removed one');
        }
        refused(await items.remove(g, w.tokens.pm1, list, jobId, id), 'JOB_NOT_OPEN', 'remove');
        refused(await items.create(g, w.tokens.ceo, list, jobId, itemBody(list)), 'JOB_NOT_OPEN', 'create by the CEO');
        refused(await items.update(g, w.tokens.ceo, list, jobId, id, { title: 'Gate by CEO' }), 'JOB_NOT_OPEN', 'edit by the CEO');
        refused(await items.remove(g, w.tokens.ceo, list, jobId, id), 'JOB_NOT_OPEN', 'remove by the CEO');
        // The right and the child are told before the job's state.
        refused(await items.create(g, w.tokens.pm2, list, jobId, itemBody(list)), 'FORBIDDEN', 'create by P2');
        refused(await items.update(g, w.tokens.pm2, list, jobId, id, { title: 'x' }), 'FORBIDDEN', 'edit by P2');
        refused(await items.remove(g, w.tokens.pm2, list, jobId, id), 'FORBIDDEN', 'remove by P2');
        refused(await items.update(g, w.tokens.ceo, list, jobId, randomUUID(), { title: 'x' }), 'NOT_FOUND', 'edit of no item');
        refused(await items.remove(g, w.tokens.ceo, list, jobId, randomUUID()), 'NOT_FOUND', 'removal of no item');
        data(await items.create(g, w.tokens.pm1, list, jobId, itemBody(list, { [list.idField]: id })));
        data(await items.update(g, w.tokens.pm1, list, jobId, id, { title: 'Gate kept' }));
        data(await items.remove(g, w.tokens.pm1, list, jobId, gone));
        expect(data(await items.list(g, w.tokens.pm2, list, jobId)).map((r: any) => r[list.idField])).toEqual([id, gone].sort());
      });
    }
  });
});

describe('G3-109 the lists', () => {
  it.each(BOTH)('G3-109: the %ss of one job alone, removed ones included, in id order, each once across pages; `hasMore` false on the last', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const other = await jobFor(h, w);
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) ids.push(await seedItem(h, list, w.companyId, jobId, w.ceo.userId, i % 2 ? { removedBy: w.ceo.userId } : {}));
    await seedItem(h, list, w.companyId, other.jobId, w.ceo.userId);
    expect(data(await items.list(g, w.tokens.pm2, list, jobId)).map((r: any) => r[list.idField])).toEqual([...ids].sort());
    expect((await everyRow(g, `/jobs/${jobId}/${list.path}`, w.tokens.ceo, 2)).map((r) => r[list.idField])).toEqual([...ids].sort());
    const walked: string[] = [];
    let query = '?limit=1';
    for (let page = 0; page < 6; page += 1) {
      const res = await items.list(g, w.tokens.pm1, list, jobId, query);
      expect(res.body.data).toHaveLength(1);
      walked.push(res.body.data[0][list.idField]);
      const cursor = res.body.pagination.nextCursor;
      if (cursor === null) break;
      expect(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))).toEqual({ [list.idField]: walked.at(-1) });
      query = `?limit=1&cursor=${encodeURIComponent(cursor)}`;
    }
    expect(walked).toEqual([...ids].sort());
    const full = await items.list(g, w.tokens.pm1, list, jobId, '?limit=5');
    expect([full.body.data.length, full.body.pagination.hasMore, full.body.pagination.nextCursor]).toEqual([5, false, null]);
    for (const row of full.body.data) expect(Object.keys(row).sort()).toEqual(viewKeys(list));
    const empty = await jobFor(h, w);
    expect(data(await items.list(g, w.tokens.pm1, list, empty.jobId))).toEqual([]);
    refused(await items.list(g, w.tokens.pm1, list, randomUUID()), 'NOT_FOUND');
  });
});

describe('G3-66, 67, 68 what a command records', () => {
  it.each(BOTH)('G3-66: the entries of a %s: added, changed, removed, each whole; no event', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const refs = (await h.ownerQuery<{ site_id: string; client_id: string }>('SELECT site_id, client_id FROM operational.jobs WHERE job_id = $1', [jobId])).rows[0]!;
    const body = itemBody(list, { title: 'Gate marker title', description: 'Gate marker words', [list.dates[0]!]: DAY1 });
    const id = body[list.idField] as string;
    const entry = (actor: { userId: string }, role: string, previous: unknown, next: unknown) => ({
      entry_type: list.type, actor_id: actor.userId, actor_role: role, source_object_type: 'Job', source_object_id: jobId, destination_object_type: null,
      destination_object_id: null, job_id: jobId, site_id: refs.site_id, client_id: refs.client_id, previous_value: previous, new_value: next,
    });
    const written = async (command: () => PromiseLike<unknown>) => {
      const trail = await mark(h, w.companyId);
      await command();
      expect(await trail.events()).toEqual([]);
      return (await trail.audit()).map(({ metadata, ...e }) => {
        expect(Object.keys(metadata)).toEqual(['requestId']);
        return e;
      });
    };
    const dates = (first: unknown) => Object.fromEntries(list.dates.map((d, i) => [d, i === 0 ? first : null]));
    expect(await written(async () => data(await items.create(g, w.tokens.pm1, list, jobId, body), 201))).toEqual([
      entry(w.pm1, 'pm', null, { [list.idField]: id, status: body.status, ...dates(DAY1) }),
    ]);
    // Text alone: its name, never its value.
    expect(await written(async () => data(await items.update(g, w.tokens.pm1, list, jobId, id, { title: 'Gate marker second', description: null })))).toEqual([
      entry(w.pm1, 'pm', { status: body.status }, { [list.idField]: id, status: body.status, changedFields: ['title', 'description'] }),
    ]);
    const status = list.statuses[1];
    expect(await written(async () => data(await items.update(g, w.tokens.ceo, list, jobId, id, { status, [list.dates[0]!]: DAY2, title: 'Gate marker second' })))).toEqual([
      entry(w.ceo, 'ceo', { status: body.status, [list.dates[0]!]: DAY1 }, { [list.idField]: id, status, [list.dates[0]!]: DAY2, changedFields: ['status', list.dates[0]] }),
    ]);
    expect(await written(async () => data(await items.remove(g, w.tokens.pm1, list, jobId, id)))).toEqual([
      entry(w.pm1, 'pm', null, { [list.idField]: id, removed: true }),
    ]);
  });

  it.each(BOTH)('G3-66: a %s with every date at once, its description alone, and each date alone set, changed and cleared', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const body = itemBody(list, dated(list, DAY1));
    const id = body[list.idField] as string;
    const written = async (command: () => PromiseLike<unknown>) => {
      const trail = await mark(h, w.companyId);
      await command();
      return (await trail.audit()).map((e) => [e.entry_type, e.previous_value, e.new_value]);
    };
    const edit = (sent: Record<string, unknown>) => async () => data(await items.update(g, w.tokens.pm1, list, jobId, id, sent));
    expect(await written(async () => data(await items.create(g, w.tokens.pm1, list, jobId, body), 201))).toEqual([
      [list.type, null, { [list.idField]: id, status: body.status, ...dated(list, DAY1) }],
    ]);
    const status = body.status;
    expect(await written(edit({ description: 'Gate alone' }))).toEqual([
      [list.type, { status }, { [list.idField]: id, status, changedFields: ['description'] }],
    ]);
    for (const field of list.dates) {
      for (const [from, to] of [[DAY1, null], [null, DAY2], [DAY2, DAY1]] as const) {
        expect(await written(edit({ [field]: to }))).toEqual([
          [list.type, { status, [field]: from }, { [list.idField]: id, status, [field]: to, changedFields: [field] }],
        ]);
      }
    }
  });

  it.each(BOTH)('G3-67: each command of a %s changes nothing when the audit write fails', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const id = await seedItem(h, list, w.companyId, jobId, w.pm1.userId);
    const commands = [
      () => items.create(g, w.tokens.pm1, list, jobId, itemBody(list)),
      () => items.update(g, w.tokens.pm1, list, jobId, id, { title: 'Gate other' }),
      () => items.remove(g, w.tokens.pm1, list, jobId, id),
    ];
    await unchanged(h, [w.companyId], async () => {
      for (const command of commands) expect((await withAuditInsertRevoked(h, async () => command())).status).toBe(500);
    });
  });

  it.each(BOTH)('G3-68: no title or description of a %s is in history, events, the outbox, logs or errors', async (_name, list) => {
    const { h, g, w, jobId } = await scene();
    const marker = /MARKERITEM/;
    const body = itemBody(list, { title: 'MARKERITEM title', description: 'MARKERITEM words' });
    const id = body[list.idField] as string;
    const { token } = await addUser(h, g, w.companyId, 'ceo');
    h.logs.clear();
    const errors: unknown[] = [];
    errors.push((await withAuditInsertRevoked(h, async () => items.create(g, w.tokens.pm1, list, jobId, body))).body);
    data(await items.create(g, w.tokens.pm1, list, jobId, body), 201);
    errors.push((await withAuditInsertRevoked(h, async () => items.update(g, w.tokens.pm1, list, jobId, id, { title: 'MARKERITEM second' }))).body);
    data(await items.update(g, w.tokens.pm1, list, jobId, id, { title: 'MARKERITEM third', description: 'MARKERITEM more' }));
    errors.push((await items.create(g, token, list, jobId, body)).body);
    errors.push((await items.update(g, w.tokens.pm2, list, jobId, id, { title: 'MARKERITEM foreign' })).body);
    errors.push((await items.create(g, w.tokens.pm1, list, jobId, itemBody(list, { title: 'MARKERITEM '.repeat(40) }))).body);
    data(await items.remove(g, w.tokens.pm1, list, jobId, id));
    errors.push((await items.update(g, w.tokens.pm1, list, jobId, id, { title: 'MARKERITEM late' })).body);
    const outbox = (await h.ownerQuery('SELECT t::text AS row FROM intelligence.event_outbox t WHERE company_id = $1', [w.companyId])).rows;
    const places = [...errors, ...outbox, ...(await recordedEvents(h, w.companyId)), ...(await auditEntries(h, w.companyId)), ...h.logs.lines()];
    expect(places.filter((p) => marker.test(JSON.stringify(p)))).toEqual([]);
  });
});

describe('G3-94 "approved" is a label', () => {
  /** Every row of every table of the application's schemas, but the audit log's. */
  async function everything(h: Awaited<ReturnType<typeof scene>>['h']): Promise<Record<string, string[]>> {
    const tables = await h.ownerQuery<{ name: string }>(
      `SELECT schemaname || '.' || tablename AS name FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema', 'audit') ORDER BY 1`,
    );
    const all: Record<string, string[]> = {};
    for (const { name } of tables.rows) all[name] = (await h.ownerQuery<{ row: string }>(`SELECT t::text AS row FROM ${name} t ORDER BY 1`)).rows.map((r) => r.row);
    return all;
  }

  it('G3-94: setting a deliverable to `approved`, and back, changes its own row and nothing else in any table', async () => {
    const { h, g, w, jobId } = await scene('pending_closure');
    const list = LISTS[1]!;
    const id = await seedItem(h, list, w.companyId, jobId, w.pm1.userId, { status: 'submitted' });
    for (const status of ['approved', 'pending', 'approved']) {
      const before = await everything(h);
      const audited = (await auditEntries(h, w.companyId)).length;
      data(await items.update(g, w.tokens.pm1, list, jobId, id, { status }));
      const after = await everything(h);
      const changed = Object.keys(after).filter((name) => JSON.stringify(after[name]) !== JSON.stringify(before[name]));
      expect(changed).toEqual(['operational.job_deliverables']);
      expect(after['operational.job_deliverables']!.filter((row) => !before['operational.job_deliverables']!.includes(row))).toHaveLength(1);
      expect((await auditEntries(h, w.companyId)).length).toBe(audited + 1);
    }
  });
});
