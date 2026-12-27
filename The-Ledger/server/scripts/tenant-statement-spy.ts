// For test files only: records every statement sent to the database, on any connection of any
// pool of this process. It patches `submit` on node-postgres's Query class, which every text
// statement goes through when it is sent. Patching `Client.prototype.query` would miss the
// runtime pools, whose clients each have their own `query`. It sits beside the script tests, and
// the tenant module's tests use it too: a script test may not import a module's internals.

export interface SentStatement {
  readonly text: string;
  /** The bound values; empty for a statement with none. */
  readonly values: unknown[];
  /** Statements of one transaction share it. */
  readonly connection: object;
}

/** A statement about to be sent. */
export interface SendingStatement extends SentStatement {
  send(): void;
  /** Lets the server run it, and gives the caller `error` in place of the answer. */
  loseReply(error: Error): void;
}

interface Query {
  text?: unknown;
  values?: unknown[];
  callback: (error: unknown, ...rest: unknown[]) => unknown;
  submit(connection: object): unknown;
}

interface Pool {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  withClient<T>(work: (client: any) => Promise<T>): Promise<T>;
}

/** node-postgres hangs its Query class on its Client class, so no driver import is needed. */
async function queryClass(pool: Pool): Promise<Query> {
  return pool.withClient(async (client: object) => (client.constructor as unknown as { Query: { prototype: Query } }).Query.prototype);
}

/**
 * Runs `work` and returns what was sent while it ran; a rejection of `work` is passed on.
 * `intercept`, when it returns true, has taken over the sending of that statement.
 */
export async function statementsDuring(
  pool: Pool,
  work: () => Promise<unknown>,
  intercept?: (statement: SendingStatement) => boolean,
): Promise<SentStatement[]> {
  const prototype = await queryClass(pool);
  const original = prototype.submit;
  const statements: SentStatement[] = [];
  prototype.submit = function (this: Query, connection: object) {
    const statement: SentStatement = { text: String(this.text ?? ""), values: this.values ?? [], connection };
    statements.push(statement);
    const send = () => void original.call(this, connection);
    const loseReply = (error: Error) => {
      const callback = this.callback;
      this.callback = () => callback(error);
      send();
    };
    if (intercept?.({ ...statement, send, loseReply })) return null;
    return original.call(this, connection);
  };
  try {
    await work();
    return statements;
  } finally {
    prototype.submit = original;
  }
}
