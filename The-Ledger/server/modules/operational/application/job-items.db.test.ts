import { describe, expect, it } from "vitest";
import { createJobItemUseCases } from "./job-item-service";
import * as jobService from "./job-service";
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
    column: "milestone_id",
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
    column: "deliverable_id",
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
    for (const [sent, refused] of [
      [{ title: "" }, "InvalidValueError title required"],
      [{ status: "done" }, "InvalidValueError status format"],
      [{ [list.idField]: "x" }, `InvalidValueError ${list.idField} format`],
      [{ extra: 1 }, "VALIDATION_ERROR"],
      [{ jobId }, "VALIDATION_ERROR"],
    ] as const) {
      await unchanged(c, refused, () => create(c.pm, jobId, body(sent)));
    }
    for (const work of [() => create(c.pm, jobId, body()), () => update(c.pm, jobId, itemId, { status: list.next }), () => remove(c.pm, jobId, itemId)]) {
      h.state.failing = "audit";
      try {
        await unchanged(c, "Error", work);
      } finally {
        h.state.failing = undefined;
      }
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
    expect(await refusal(all(c.pm, jobId, { cursor: "bad" }))).toBe("VALIDATION_ERROR");
  });

  it("makes one entry of two removals that meet", async () => {
    const { c, jobId, itemId } = await scene();
    const before = entriesOf(c);
    const outcome = await h.behind(
      [`SELECT 1 FROM operational.${list.table} WHERE ${list.column} = $1 FOR NO KEY UPDATE`, [itemId]],
      [() => remove(c.pm, jobId, itemId), () => remove(c.ceo, jobId, itemId)],
    );
    expect(outcome).toEqual(["accepted", "accepted"]);
    expect(entriesOf(c)).toBe(before + 1);
  });

  /** The item writes a manager makes, by name. */
  const WRITES = {
    create: (who: Person, jobId: string) => create(who, jobId, body()),
    update: (who: Person, jobId: string, itemId: string) => update(who, jobId, itemId, { status: list.next }),
    remove: (who: Person, jobId: string, itemId: string) => remove(who, jobId, itemId),
  } as const;
  const writeNames = ["create", "update", "remove"] as const;
  const rowsOf = async (c: Company) => (await state(c)).rows;
  const entriesOf = (c: Company) => h.audit(c.companyId).filter((e) => e.entryType === list.entry).length;

  const OTHERS = {
    cancellation: {
      run: (c: Company, jobId: string) => jobService.cancelJob(h.deps(), h.as(c.ceo), jobId, { reason: "Pulled" }),
      then: "JOB_NOT_OPEN",
    },
    "change of PM": {
      run: (c: Company, jobId: string) =>
        jobService.changeJobPm(h.deps(), h.as(c.ceo), jobId, { assignedPmId: c.otherPm.userId }),
      then: "FORBIDDEN",
    },
  } as const;
  const races = writeNames.flatMap((write) =>
    (["cancellation", "change of PM"] as const).flatMap((other) =>
      [true, false].map((writeFirst) => [write, other, writeFirst] as const),
    ),
  );

  it.each(races)("%s against a %s (write first: %s)", async (write, other, writeFirst) => {
    const { c, jobId, itemId } = await scene();
    const before = { rows: await rowsOf(c), entries: entriesOf(c) };
    const a = () => WRITES[write](c.pm, jobId, itemId);
    const b = () => OTHERS[other].run(c, jobId);
    const outcome = await h.behind(
      ["SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR NO KEY UPDATE", [jobId]],
      writeFirst ? [a, b] : [b, a],
    );
    expect(outcome).toEqual(["accepted", writeFirst ? "accepted" : OTHERS[other].then]);
    expect(entriesOf(c)).toBe(before.entries + (writeFirst ? 1 : 0));
    if (!writeFirst) expect(await rowsOf(c)).toEqual(before.rows);
  });

  it.each([true, false])("an update against a removal (update first: %s)", async (updateFirst) => {
    const { c, jobId, itemId } = await scene();
    const a = () => WRITES.update(c.pm, jobId, itemId);
    const b = () => WRITES.remove(c.ceo, jobId, itemId);
    const outcome = await h.behind(
      [`SELECT 1 FROM operational.${list.table} WHERE ${list.column} = $1 FOR NO KEY UPDATE`, [itemId]],
      updateFirst ? [a, b] : [b, a],
    );
    expect(outcome).toEqual(["accepted", updateFirst ? "accepted" : "INVALID_TRANSITION"]);
    expect((await all(c.pm, jobId)).data[0]!.status).toBe(updateFirst ? list.next : list.first);
  });

  it("gives one id of two creators one row, and tells the other it is in use", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const sent = body();
    // Both have looked and found nothing before either can write: the second learns it from the insert.
    const outcome = await h.behind(
      [`LOCK TABLE operational.${list.table} IN SHARE MODE`],
      [() => create(c.pm, jobId, sent), () => create(c.ceo, jobId, sent)],
    );
    expect(outcome.sort()).toEqual(["ID_IN_USE", "accepted"]);
    expect(await rowsOf(c)).toHaveLength(1);
    expect(entriesOf(c)).toBe(1);
  });

  const CHANGES = {
    demoted: "UPDATE identity.user_roles SET role = 'worker' WHERE user_id = $1",
    deactivated: "UPDATE identity.users SET status = 'deactivated', deactivated_at = now() WHERE user_id = $1",
  } as const;

  it.each(writeNames.flatMap((write) => (["demoted", "deactivated"] as const).map((how) => [write, how] as const)))(
    "makes no %s for a PM %s while it waits",
    async (write, how) => {
      const { c, jobId, itemId } = await scene();
      const before = await state(c);
      const outcome = await h.behind(
        ["SELECT 1 FROM identity.users WHERE user_id = $1 FOR UPDATE", [c.pm.userId]],
        [() => WRITES[write](c.pm, jobId, itemId)],
        [[CHANGES[how], [c.pm.userId]]],
      );
      expect(outcome).toEqual(["FORBIDDEN"]);
      expect(await state(c)).toEqual(before);
    },
  );

  it("lists for each job its own items alone", async () => {
    const { c, jobId, itemId } = await scene();
    const other = await w.job(c);
    const sent = body();
    await create(c.pm, other, sent);
    const ids = async (of: string) => (await all(c.pm, of)).data.map((item) => item[list.idField]);
    expect(await ids(jobId)).toEqual([itemId]);
    expect(await ids(other)).toEqual([sent[list.idField]]);
  });

  it("takes another company's id as new under its own job, and reaches nothing of theirs by it", async () => {
    const { c, itemId, sent } = await scene();
    const theirs = await w.company();
    const jobId = await w.job(theirs);
    const before = await state(c);
    await unchanged(theirs, "NOT_FOUND", () => update(theirs.pm, jobId, itemId, { status: list.next }));
    await unchanged(theirs, "NOT_FOUND", () => remove(theirs.pm, jobId, itemId));
    expect((await create(theirs.pm, jobId, sent)).created).toBe(true);
    expect(await state(c)).toEqual(before);
  });

  it("writes a changed description and names it, without its text", async () => {
    const { c, jobId, itemId } = await scene();
    const edited = await update(c.pm, jobId, itemId, { description: "MARKER-SECOND" });
    expect(edited.description).toBe("MARKER-SECOND");
    expect((await all(c.pm, jobId)).data[0]!.description).toBe("MARKER-SECOND");
    const entry = h.audit(c.companyId).at(-1)!;
    expect(entry.newValue).toEqual({ [list.idField]: itemId, status: list.first, changedFields: ["description"] });
    expect(JSON.stringify(entry)).not.toContain("MARKER");
  });

  it.each(Object.keys(list.dates))("sets, changes and clears %s", async (date) => {
    const c = await w.company();
    const jobId = await w.job(c);
    const sent = body({ [date]: "2031-03-01" });
    const itemId = sent[list.idField] as string;
    const made = await create(c.pm, jobId, sent);
    expect((made.item as Record<string, unknown>)[date]).toBe("2031-03-01");
    expect(h.audit(c.companyId).at(-1)!.newValue).toMatchObject({ [date]: "2031-03-01" });
    for (const [from, to] of [
      ["2031-03-01", "2031-03-02"],
      ["2031-03-02", null],
    ]) {
      const edited = await update(c.pm, jobId, itemId, { [date]: to });
      expect((edited as Record<string, unknown>)[date]).toBe(to);
      expect(((await all(c.pm, jobId)).data[0] as Record<string, unknown>)[date]).toBe(to);
      const entry = h.audit(c.companyId).at(-1)!;
      expect([entry.previousValue, entry.newValue]).toEqual([
        { status: list.first, [date]: from },
        { [list.idField]: itemId, status: list.first, [date]: to, changedFields: [date] },
      ]);
    }
  });

  it("tells another PM nothing but that they may not, whatever they ask of the job", async () => {
    const { c, jobId, itemId } = await scene();
    await unchanged(c, "FORBIDDEN", () => update(c.otherPm, jobId, uuid(), { status: list.next }));
    await unchanged(c, "FORBIDDEN", () => remove(c.otherPm, jobId, uuid()));
    await unchanged(c, "FORBIDDEN", () => update(c.otherPm, jobId, itemId, {}));
    await remove(c.pm, jobId, itemId);
    await unchanged(c, "FORBIDDEN", () => remove(c.otherPm, jobId, itemId));
  });

  it("moves a status back, and takes its id in the other list", async () => {
    const { c, jobId, itemId } = await scene();
    await update(c.pm, jobId, itemId, { status: list.next });
    expect((await update(c.pm, jobId, itemId, { status: list.first })).status).toBe(list.first);
    const other = LISTS.find((one) => one.kind !== list.kind)!;
    const sent = { [other.idField]: itemId, title: "Same id", status: other.first };
    expect((await createJobItemUseCases(h.deps(), other.kind).create(h.as(c.pm), jobId, sent)).created).toBe(true);
  });

  it("answers the PM who made it as a repeat after the job has another PM", async () => {
    const { c, jobId, sent } = await scene();
    await jobService.changeJobPm(h.deps(), h.as(c.ceo), jobId, { assignedPmId: c.otherPm.userId });
    const before = await state(c);
    expect((await create(c.pm, jobId, sent)).created).toBe(false);
    expect(await state(c)).toEqual(before);
  });

  it("changes nothing and writes no entry for what an item already holds, a removed one too", async () => {
    const c = await w.company();
    const jobId = await w.job(c);
    const [date, empty] = [Object.keys(list.dates)[0]!, Object.keys(list.change)[0]!];
    const sent = body({ [date]: "2031-03-01" });
    const itemId = sent[list.idField] as string;
    await create(c.pm, jobId, sent);
    if (empty !== date) await update(c.pm, jobId, itemId, { [empty]: null });
    const same = { [date]: "2031-03-01", ...(empty === date ? {} : { [empty]: null }) };
    let before = await state(c);
    await update(c.pm, jobId, itemId, same);
    expect(await state(c)).toEqual(before);

    await update(c.pm, jobId, itemId, { [date]: null });
    before = await state(c);
    await update(c.pm, jobId, itemId, { [date]: null });
    expect(await state(c)).toEqual(before);

    await remove(c.pm, jobId, itemId);
    before = await state(c);
    const answer = await update(c.pm, jobId, itemId, { title: "MARKER-TITLE", status: list.first, [date]: null });
    expect(answer.removedAt).toEqual(expect.any(Date));
    expect(await state(c)).toEqual(before);
  });

  it("notes when a row was last changed, and who removed it", async () => {
    const { c, jobId, itemId } = await scene();
    const read = async () =>
      (
        await h.owner<{ updated_at: Date; removed_at: Date | null; removed_by: string | null }>(
          `SELECT updated_at, removed_at, removed_by FROM operational.${list.table}
            WHERE company_id = $1 AND ${list.column} = $2`,
          [c.companyId, itemId],
        )
      )[0]!;
    const made = await read();
    await update(c.pm, jobId, itemId, { status: list.next });
    const changed = await read();
    expect(changed.updated_at.getTime()).toBeGreaterThan(made.updated_at.getTime());
    expect(changed.removed_by).toBeNull();
    await remove(c.ceo, jobId, itemId);
    const removed = await read();
    expect(removed.updated_at.getTime()).toBeGreaterThan(changed.updated_at.getTime());
    expect([removed.removed_by, removed.removed_at]).toEqual([c.ceo.userId, expect.any(Date)]);
  });
});
