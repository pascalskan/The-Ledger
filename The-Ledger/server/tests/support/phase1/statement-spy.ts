/**
 * Records every statement sent on ANY `pg` client, with what the database answered. The script builds its own pool,
 * so `recordStatements(pool)` cannot see it. It patches `pg.Query.prototype.submit`, which every text statement goes
 * through when it is sent. Patching `Client.prototype.query` is not enough: the runtime pools give each client its own
 * `query`, holding the function as it was when the client was first used, so a pooled client would be missed.
 * Used by the fault-injection tests (spec 9.1: the failing statement ran inside the transaction after the first
 * write). Always call `restore()` in `finally`.
 */
import pg from 'pg';

export interface SpiedStatement {
  /** Which connection sent it: statements of one transaction share it. */
  readonly connection: number;
  readonly text: string;
  /** Undefined until the statement settles. */
  ok?: boolean;
  /** SQLSTATE of a failed statement. */
  code?: string;
}

export interface StatementSpy {
  readonly statements: SpiedStatement[];
  restore(): void;
}

interface SentQuery {
  text?: unknown;
  callback?: (error: unknown, ...rest: unknown[]) => unknown;
}

export function spyOnStatements(): StatementSpy {
  const proto = (pg as unknown as { Query: { prototype: { submit: (connection: object) => unknown } } }).Query.prototype;
  const original = proto.submit;
  const statements: SpiedStatement[] = [];
  const connections = new WeakMap<object, number>();
  let next = 0;
  proto.submit = function (this: SentQuery, connection: object) {
    if (!connections.has(connection)) connections.set(connection, (next += 1));
    const entry: SpiedStatement = { connection: connections.get(connection)!, text: String(this.text ?? '') };
    statements.push(entry);
    // Set before the statement is queued, in the promise form too; observed only.
    const callback = this.callback;
    if (callback !== undefined) {
      this.callback = (error: unknown, ...rest: unknown[]) => {
        entry.ok = !error;
        if (error) entry.code = (error as { code?: string }).code;
        return callback(error, ...rest);
      };
    }
    return original.call(this, connection);
  };
  return {
    statements,
    restore() {
      proto.submit = original;
    },
  };
}

/**
 * The shape a fault-injection test must see (spec 9.1): on one connection, a transaction in which `firstWrite`
 * succeeded, then `failing` was refused with `code`, then a ROLLBACK and no COMMIT. Returns what is missing.
 */
export function rollbackProblems(statements: readonly SpiedStatement[], firstWrite: RegExp, failing: RegExp, code = '42501'): string[] {
  const failedAt = statements.findIndex((s) => failing.test(s.text) && s.ok === false);
  if (failedAt < 0) return ['the failing statement was never refused'];
  const failed = statements[failedAt]!;
  const same = statements.filter((s) => s.connection === failed.connection);
  const at = same.indexOf(failed);
  let begin = -1;
  for (let i = at; i >= 0 && begin < 0; i -= 1) if (/^\s*begin\b/i.test(same[i]!.text)) begin = i;
  const problems: string[] = [];
  if (failed.code !== code) problems.push(`refused with ${failed.code}, not ${code}`);
  if (begin < 0) return [...problems, 'no BEGIN before the failing statement'];
  const before = same.slice(begin + 1, at);
  if (before.some((s) => /^\s*(commit|rollback)\b/i.test(s.text))) problems.push('the transaction had already ended');
  if (!before.some((s) => firstWrite.test(s.text) && s.ok === true)) problems.push('the first write did not succeed inside the transaction');
  const end = same.slice(at + 1).find((s) => /^\s*(commit|rollback)\b/i.test(s.text));
  if (!end || !/^\s*rollback\b/i.test(end.text)) problems.push('the transaction did not end in ROLLBACK');
  return problems;
}
