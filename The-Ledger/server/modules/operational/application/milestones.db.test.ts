import { describe, expect, it } from "vitest";
import { createJobItemUseCases } from "./milestone-service";
import { jobWorld } from "../jobs-fixture.test";
import { operationalHarness, refusal, uuid, type Person } from "../use-case-harness.test";

// UC3-34 to 39 and Q3-14 (§5.6, §4.11), for both lists, against the real database.

const h = operationalHarness();
const w = jobWorld(h);
type Company = Awaited<ReturnType<typeof w.company>>;

const LISTS = [
  {
    kind: "milestone",
    idField: "milestoneId",
    table: "job_milestones",
    entry: "job_milestone_changed",
    first: "upcoming",
    next: "completed",
    dates: { targetDate: "2031-02-01", completedDate: null },
    change: { completedDate: "2031-02-03" },
  },
  {
    kind: "deliverable",
    idField: "deliverableId",
    table: "job_deliverables",
    entry: "job_deliverable_changed",
    first: "pending",
    next: "approved",
    dates: { issuedDate: null },
    change: { issuedDate: "2031-02-03" },
  },
] as const;

describe.each(LISTS)("$kind", (list) => {
  const items = () => createJobItemUseCases(h.deps(), list.kind);
  const body = (more: Record<string, unknown> = {}): Record<string, unknown> => ({
    [list.idField]: uuid(),
    title: "MARKER-TITLE",
    description: "MARKER-DESCRIPTION",
    status: list.first,
    ...list.dates,
    ...more,
  });
  const create = (who: Person, jobId: string, sent: unknown) => items().create(h.as(who), jobId, sent);
  const update = (who: Person, jobId: string, itemId: string, sent: unknown) =>
    items().update(h.as(who), jobId, itemId, sent);
  const remove = (who: Person, jobId: string, itemId: string) => items().remove(h.as(who), jobId, itemId);
  const all = (who: Person, jobId: string, query: Record<string, unknown> = {}) =>
    items().list(h.as(who), jobId, query);

  const state = async (c: Company) => ({
    rows: await h.owner(`SELECT * FROM operational.${list.table} WHERE company_id = $1 ORDER BY 1, 2`, [c.companyId]),
    audit: h.audit(c.companyId).length,
    events: h.events(c.companyId).length,
  });
  async function unchanged(c: Company, expected: string, work: () => Promise<unknown>) {
    const before = await state(c);
    expect(await refusal(work())).toBe(expected);
    expect(await state(c)).toEqual(before);
  }
  /** A job of the PM's with one item on it. */
  async function scene() {
    const c = await w.company();
    const jobId = await w.job(c);
    const sent = body();
    const itemId = sent[list.idField] as string;
    await create(c.pm, jobId, sent);
    return { c, jobId, itemId, sent };
  }

  it("is added, edited and removed with one entry each and no event, none holding its text", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const sent = body();
    const itemId = sent[list.idField] as string;
    const before = await state(c);
    const made = await create(c.pm, jobId, sent);
    expect(made).toEqual({ created: true, item: { ...sent, jobId, removedAt: null } });

    const edited = await update(c.ceo, jobId, itemId, { title: "Other", status: list.next, ...list.change });
    expect(edited).toEqual({ ...made.item, title: "Other", status: list.next, ...list.change });
    const removed = await remove(c.pm, jobId, itemId);
    expect(removed).toEqual({ ...edited, removedAt: expect.any(Date) });

    const entries = h.audit(c.companyId).slice(before.audit);
    const [dateField, dateValue] = Object.entries(list.change)[0]!;
    const held = (list.dates as Record<string, unknown>)[dateField];
    expect(entries.map((e) => [e.entryType, e.actorId, e.jobId, e.previousValue, e.newValue])).toEqual([
      [list.entry, c.pm.userId, jobId, undefined, { [list.idField]: itemId, status: list.first, ...list.dates }],
      [
        list.entry,
        c.ceo.userId,
        jobId,
        { status: list.first, [dateField]: held },
        { [list.idField]: itemId, status: list.next, [dateField]: dateValue, changedFields: ["title", "status", dateField] },
      ],
      [list.entry, c.pm.userId, jobId, undefined, { [list.idField]: itemId, removed: true }],
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/MARKER|Other/);
    expect(h.events(c.companyId)).toHaveLength(before.events);
  });

  it("answers a repeat with the current row, and tells an id used elsewhere", async () => {
    const { c, jobId, itemId, sent } = await scene();
    await update(c.ceo, jobId, itemId, { status: list.next });
    await remove(c.ceo, jobId, itemId);
    const before = await state(c);
    const again = await create(c.pm, jobId, sent);
    expect([again.created, again.item.status, again.item.removedAt]).toEqual([false, list.next, expect.any(Date)]);
    expect(await state(c)).toEqual(before);
    await unchanged(c, "ID_IN_USE", () => create(c.ceo, jobId, sent));
    const other = await w.job(c);
    await unchanged(c, "ID_IN_USE", () => create(c.pm, other, sent));
    await unchanged(c, "ID_IN_USE", () => create(c.pm, uuid(), sent));
  });

  it("is written by the CEO or the job's PM and read by every PM; no worker reaches it", async () => {
    const { c, jobId, itemId } = await scene();
    await unchanged(c, "FORBIDDEN", () => create(c.otherPm, jobId, body()));
    await unchanged(c, "FORBIDDEN", () => update(c.otherPm, jobId, itemId, { status: list.next }));
    await unchanged(c, "FORBIDDEN", () => remove(c.otherPm, jobId, itemId));
    expect((await all(c.otherPm, jobId)).data).toHaveLength(1);
    await w.assign(c.pm, jobId, c.worker.userId);
    for (const work of [
      () => all(c.worker, jobId),
      () => create(c.worker, jobId, body()),
      () => update(c.worker, jobId, itemId, {}),
      () => remove(c.worker, jobId, itemId),
    ]) {
      await unchanged(c, "FORBIDDEN", work);
    }
  });

  it("is unknown under another job, for an unknown job and in another company", async () => {
    const { c, jobId, itemId } = await scene();
    const other = await w.job(c);
    const stranger = await w.company();
    for (const work of [
      () => update(c.pm, other, itemId, { status: list.next }),
      () => remove(c.pm, other, itemId),
      () => remove(c.pm, jobId, uuid()),
      () => create(c.pm, uuid(), body()),
      () => all(c.pm, uuid()),
      () => all(stranger.ceo, jobId),
      () => remove(stranger.ceo, jobId, itemId),
    ]) {
      await unchanged(c, "NOT_FOUND", work);
    }
  });

  it.each(["closed", "cancelled"] as const)("changes nothing on a %s job, and still answers what it holds", async (end) => {
    const { c, jobId, itemId, sent } = await scene();
    const gone = body();
    await create(c.pm, jobId, gone);
    await remove(c.pm, jobId, gone[list.idField] as string);
    if (end === "closed") await w.force(jobId, "scheduled", "active", "pending_closure", "closed");
    else {
      await h.owner(
        `UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = assigned_pm_id
          WHERE job_id = $1`,
        [jobId],
      );
    }
    await unchanged(c, "JOB_NOT_OPEN", () => create(c.ceo, jobId, body()));
    await unchanged(c, "JOB_NOT_OPEN", () => update(c.pm, jobId, itemId, { status: list.next }));
    await unchanged(c, "JOB_NOT_OPEN", () => remove(c.pm, jobId, itemId));
    const before = await state(c);
    expect((await update(c.pm, jobId, itemId, { status: list.first })).status).toBe(list.first);
    expect((await create(c.pm, jobId, sent)).created).toBe(false);
    expect((await remove(c.pm, jobId, gone[list.idField] as string)).removedAt).toEqual(expect.any(Date));
    expect(await state(c)).toEqual(before);
    expect((await all(c.pm, jobId)).data).toHaveLength(2);
  });

  it("is written on a job waiting for closure, and not edited once removed", async () => {
    const { c, jobId, itemId } = await scene();
    await w.force(jobId, "scheduled", "active", "pending_closure");
    expect((await update(c.pm, jobId, itemId, { description: null })).description).toBeNull();
    const before = await state(c);
    await update(c.pm, jobId, itemId, { description: null, title: "MARKER-TITLE" });
    await update(c.pm, jobId, itemId, {});
    expect(await state(c)).toEqual(before);
    await remove(c.pm, jobId, itemId);
    await unchanged(c, "INVALID_TRANSITION", () => update(c.pm, jobId, itemId, { status: list.next }));
  });

  it("refuses a bad value and writes nothing, the audit's failure included", async () => {
    const { c, jobId, itemId } = await scene();
    for (const sent of [{ title: "" }, { status: "done" }, { [list.idField]: "x" }, { extra: 1 }, { jobId }]) {
      const before = await state(c);
      expect(await refusal(create(c.pm, jobId, body(sent))), JSON.stringify(sent)).not.toBe("accepted");
      expect(await state(c)).toEqual(before);
    }
    for (const work of [() => create(c.pm, jobId, body()), () => update(c.pm, jobId, itemId, { status: list.next }), () => remove(c.pm, jobId, itemId)]) {
      h.state.failing = "audit";
      await unchanged(c, "Error", work);
      h.state.failing = undefined;
    }
  });

  it("is listed in id order, page by page, removed ones included", async () => {
    const { c, jobId, itemId } = await scene();
    const second = body();
    await create(c.pm, jobId, second);
    await remove(c.pm, jobId, itemId);
    const ids = [itemId, second[list.idField] as string].sort();
    const one = await all(c.pm, jobId, { limit: "1" });
    const two = await all(c.pm, jobId, { limit: "1", cursor: one.pagination.nextCursor! });
    expect([...one.data, ...two.data].map((item) => item[list.idField])).toEqual(ids);
    expect(two.pagination.nextCursor).toBeNull();
    expect(await refusal(all(c.pm, jobId, { cursor: "bad" }))).not.toBe("accepted");
  });

  it("makes one row of two creates at once, and one entry of two removals", async () => {
    const { c, jobId, itemId } = await scene();
    const sent = body();
    const before = (await state(c)).audit;
    const made = await Promise.all([create(c.pm, jobId, sent), create(c.pm, jobId, sent)]);
    expect(made.map((result) => result.created).sort()).toEqual([false, true]);
    await Promise.all([remove(c.pm, jobId, itemId), remove(c.ceo, jobId, itemId)]);
    expect((await state(c)).audit).toBe(before + 2);
  });
});
