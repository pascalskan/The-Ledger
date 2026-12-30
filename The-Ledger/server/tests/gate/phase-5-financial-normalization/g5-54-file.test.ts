/**
 * Phase 5 gate, part 5.5: the payroll file (spec 9.6: G5-54, 55, 57; 4.9, 6.3). The file is judged by a parse of it, and
 * every expected cell is written out here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import { company5, type Tokens } from '../../support/phase5/app.ts';
import {
  csvFile, datedHours, download, exportPayroll, payrollGate, ukDay, type PayGate,
} from '../../support/phase5/payroll.ts';
import { classify } from '../../support/phase5/payroll-state.ts';
import type { World } from '../../support/phase5/world.ts';

let h: Harness;
let g: PayGate;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
  g = await payrollGate(h);
});
afterAll(async () => {
  await g?.worker.stop();
  g?.close();
  await h?.close();
});

const hours = (w: World, t: Tokens, days: number, more: Partial<Parameters<typeof datedHours>[4]> = {}) =>
  datedHours(h, g, w, t.c1, { startedAt: `${ukDay(days)}T09:00:00Z`, rate: '18.00', gross: '18.00', ...more });
const w2 = (w: World) => ({ workerId: w.worker2.userId, assignmentId: w.assignments.w2j1 });
const withoutStamp = (records: Array<Record<string, string>>) => records.map(({ 'Generated At': _at, ...rest }) => rest);
const rename = (userId: string, name: string) => h.ownerQuery('UPDATE identity.users SET display_name = $2 WHERE user_id = $1', [userId, name]);
const retitle = (jobId: string, title: string) => h.ownerQuery('UPDATE operational.jobs SET title = $2 WHERE job_id = $1', [jobId, title]);

describe('G5-54 both classes', () => {
  it('G5-54: the columns, their order and formats; hours of one second and of 31 days; a class with no row is the header', async () => {
    const { w, t } = await company5(h);
    await classify(h, w.companyId, w.worker2.userId, 'employee', w.ceo.userId);
    await classify(h, w.companyId, w.worker1.userId, 'employee', w.ceo.userId);
    await retitle(w.j1, 'Gate file job');
    // 31 days at 18.00 an hour is 744 hours; one second is half a penny, rounded up.
    await hours(w, t, -40, { seconds: 2_678_400, gross: '13392.00', billable: 2_674_800, reason: 'Gate billable reason' });
    await hours(w, t, -4, { ...w2(w), seconds: 1, gross: '0.01' });
    const made = await exportPayroll(g, t.c1, ukDay(), { periodStart: ukDay(-20) });

    const first = await csvFile(g, t.c1, made.exportId, 'employee');
    const expected = [
      [w.worker1, '744.00', '743.00', '13392.00', ukDay(-40)],
      [w.worker2, '0.00', '0.00', '0.01', ukDay(-4)],
    ].map(([user, total, billable, cost, earliest]: any[]) => ({
      'Export ID': made.exportId, 'Period Start': ukDay(-20), 'Period End': ukDay(), Classification: 'employee', 'Worker ID': user.userId,
      'Worker Name': user.displayName, 'Total Hours': total, 'Billable Hours': billable, 'Labour Cost (GBP)': cost, 'Timesheet Count': '1',
      Jobs: 'Gate file job', 'Earliest Work Date': earliest,
    })).sort((a, b) => a['Worker ID'].localeCompare(b['Worker ID']));
    expect(withoutStamp(first.records)).toEqual(expected);
    for (const record of first.records) expect(Number.isNaN(Date.parse(record['Generated At']))).toBe(false);

    const empty = await csvFile(g, t.c1, made.exportId, 'contractor');
    expect(empty.records).toEqual([]);
    const second = await csvFile(g, t.c2, made.exportId, 'employee');
    expect(withoutStamp(second.records)).toEqual(expected);
  });
});

describe('G5-55 a name or a title that a spreadsheet would run', () => {
  /**
   * The database refuses control characters and leading spaces in a name and a title, so the file's own guard is
   * reached only with those two checks away. They are put back, over benign values, afterwards.
   */
  const CHECKS = [['identity.users', 'users_display_name_check'], ['operational.jobs', 'jobs_title_check']] as const;
  const kept: string[] = [];
  const named: Array<{ userId: string; jobs: string[] }> = [];
  beforeAll(async () => {
    for (const [table, name] of CHECKS) {
      const { rows } = await h.ownerQuery<{ def: string }>(
        'SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = $1::regclass AND conname = $2', [table, name]);
      kept.push(rows[0]!.def);
      await h.ownerQuery(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
    }
  });
  afterAll(async () => {
    for (const { userId, jobs } of named) {
      await rename(userId, 'Gate restored name');
      for (const jobId of jobs) await retitle(jobId, 'Gate restored title');
    }
    for (const [i, [table, name]] of CHECKS.entries()) await h.ownerQuery(`ALTER TABLE ${table} ADD CONSTRAINT ${name} ${kept[i]}`);
  });

  const STARTS = ['=HYPERLINK(', '+', '-', '@', '\t', '\r', '\n', '\uFF1D', '\uFF0B', '\uFF0D', '\uFF20'];
  const EVERY = STARTS.flatMap((start) => [`${start}x`, `  ${start}x`]);

  async function exported() {
    const { w, t } = await company5(h);
    await classify(h, w.companyId, w.worker1.userId, 'employee', w.ceo.userId);
    await hours(w, t, -4);
    await hours(w, t, -3, { jobId: w.j2, assignmentId: w.assignments.w1j2 });
    named.push({ userId: w.worker1.userId, jobs: [w.j1, w.j2] });
    const made = await exportPayroll(g, t.c1, ukDay());
    const cell = async () => {
      const file = await csvFile(g, t.c1, made.exportId, 'employee');
      expect(file.records).toHaveLength(1);
      return { record: file.records[0]!, text: file.res.text };
    };
    return { w, t, cell };
  }
  const titles = (cell: string) => cell.split('; ').sort();

  it('G5-55: each starting character, also after spaces, is prefixed in the name and in each title of the joined cell', async () => {
    const { w, cell } = await exported();
    await retitle(w.j1, 'Gate benign');
    for (const bad of EVERY) {
      await rename(w.worker1.userId, bad);
      await retitle(w.j2, bad);
      const { record } = await cell();
      expect([bad, record['Worker Name']]).toEqual([bad, `'${bad}`]);
      // The second title of the cell is prefixed too, wherever the order puts it.
      expect([bad, titles(record.Jobs)]).toEqual([bad, [`'${bad}`, 'Gate benign'].sort()]);
    }
    // Both begin so: each has its own.
    await retitle(w.j1, '=one');
    await retitle(w.j2, '+two');
    expect(titles((await cell()).record.Jobs)).toEqual(["'+two", "'=one"]);
    // Nothing else is touched.
    await rename(w.worker1.userId, 'Ada =1+1');
    await retitle(w.j1, 'a-b');
    await retitle(w.j2, 'c @ d');
    const { record } = await cell();
    expect([record['Worker Name'], titles(record.Jobs)]).toEqual(['Ada =1+1', ['a-b', 'c @ d']]);
  });

  it('G5-55: a semicolon, quotes, commas and line breaks: one record when parsed, quotes doubled', async () => {
    const { w, cell } = await exported();
    const name = 'Ada "the first", O;Brien\r\nsecond line';
    await rename(w.worker1.userId, name);
    await retitle(w.j1, 'Roof; gutter, "north"');
    await retitle(w.j2, 'Shed\nrear');
    const { record, text } = await cell();
    expect(record['Worker Name']).toBe(name);
    expect(titles(record.Jobs)).toEqual(['Roof, gutter, "north"', 'Shed\nrear']);
    expect(text).toContain('Ada ""the first""');
  });
});

describe('G5-57 the headers, and who is named', () => {
  it('G5-57: the type and file name; renamed and archived people are named as they are now, the figures the same', async () => {
    const { w, t } = await company5(h);
    await classify(h, w.companyId, w.worker1.userId, 'employee', w.ceo.userId);
    await hours(w, t, -4);
    const made = await exportPayroll(g, t.c1, ukDay(-2));
    for (const classification of ['employee', 'contractor'] as const) {
      const res = await download(g, t.c1, made.exportId, classification);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(res.headers['content-disposition']).toBe(`attachment; filename="payroll-${ukDay(-2)}-${classification}.csv"`);
      expect(res.headers['cache-control']).toContain('no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    }
    const read = async () => (await csvFile(g, t.c1, made.exportId, 'employee')).records;
    const before = withoutStamp(await read());
    await rename(w.worker1.userId, 'Gate Renamed Person');
    await retitle(w.j1, 'Gate renamed job');
    const renamed = [{ ...before[0]!, 'Worker Name': 'Gate Renamed Person', Jobs: 'Gate renamed job' }];
    expect(withoutStamp(await read())).toEqual(renamed);
    await h.ownerQuery(`UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1`, [w.worker1.userId]);
    expect(withoutStamp(await read())).toEqual(renamed);
  });
});
