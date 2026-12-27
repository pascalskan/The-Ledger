// For test files only, shared by the tenant module's tests and the tenant script tests. It sits in
// server/scripts for the reason tenant-statement-spy.ts does. A file that is not a test writes no
// SQL here, so each helper that reads or writes the database is handed the statement's caller.

import { randomUUID } from "node:crypto";

/** A promise the test resolves itself. */
export function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * A user of each company a test file makes, so that `updated_by` may name them (Phase 2 spec
 * §3.10). `insert` stores one and returns its id.
 */
export function seededUsers(insert: (companyId: string) => Promise<string>) {
  const users = new Map<string, string>();
  return {
    seedUser: async (companyId: string): Promise<void> => void users.set(companyId, await insert(companyId)),
    /** The company's seeded user; an unknown one for a company that has none, which can write nothing. */
    userOf: (companyId: string): string => users.get(companyId) ?? randomUUID(),
  };
}

/**
 * Returns a wait that resolves once `count` backends of the test database are waiting for a lock.
 * `waiting` returns a row for each of them.
 */
export function lockWaitersSeenBy(waiting: () => Promise<unknown[]>) {
  return async (count: number): Promise<void> => {
    for (let attempt = 0; attempt < 500; attempt++) {
      if ((await waiting()).length >= count) return;
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error(`fewer than ${count} backends are waiting for a lock`);
  };
}

/**
 * Returns a function that runs `first` and, while its unit is still uncommitted, starts `second`,
 * which must be waiting for a lock before `first` commits.
 */
export function whileUncommittedSeenBy(lockWaiters: (count: number) => Promise<void>) {
  return async (
    first: (finish: () => Promise<void>) => Promise<unknown>,
    second: () => Promise<unknown>,
  ): Promise<PromiseSettledResult<unknown>> => {
    const ready = signal();
    const release = signal();
    const holding = first(async () => {
      ready.resolve();
      await release.promise;
    });
    await Promise.race([ready.promise, holding]);
    // Started from here, not from inside the first unit, which would count as nesting.
    const other = Promise.allSettled([second()]).then(([settled]) => settled);
    try {
      await lockWaiters(1);
    } finally {
      release.resolve();
    }
    await holding;
    return other;
  };
}

/**
 * The statements `record` sees while `work` runs: `sent` leaves out those that open and close a
 * unit, `all` does not, so that an empty `sent` comes with proof that the unit was seen at all.
 */
export async function textsSeenBy(
  record: (work: () => Promise<unknown>) => Promise<{ readonly text: string }[]>,
  work: () => Promise<unknown>,
): Promise<{ all: string[]; sent: string[]; error: unknown }> {
  let error: unknown;
  const statements = await record(() =>
    work().catch((caught: unknown) => {
      error = caught;
    }),
  );
  const all = statements.map(({ text }) => text);
  return { all, sent: all.filter((text) => !/^(BEGIN|COMMIT|ROLLBACK)/i.test(text)), error };
}
