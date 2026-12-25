/**
 * Records every statement sent on ANY `pg` client, with what the database answered. The script builds its own pool,
 * so `recordStatements(pool)` cannot see it; this patches `pg.Client.prototype.query`, which every client uses.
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

export function spyOnStatements(): StatementSpy {
  const proto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
  const original = proto.query;
  const statements: SpiedStatement[] = [];
  const connections = new WeakMap<object, number>();
  let next = 0;
  proto.query = function (this: object, ...args: unknown[]) {
    if (!connections.has(this)) connections.set(this, (next += 1));
    const first = args[0];
    const entry: SpiedStatement = {
      connection: connections.get(this)!,
      text: typeof first === 'string' ? first : String((first as { text?: unknown } | undefined)?.text ?? ''),
    };
    statements.push(entry);
    const settle = (error: unknown): void => {
      entry.ok = !error;
      if (error) entry.code = (error as { code?: string }).code;
    };
    const last = args.length - 1;
    const callback = args[last];
    if (typeof callback === 'function') {
      args[last] = (error: unknown, ...rest: unknown[]) => {
        settle(error);
        (callback as (...a: unknown[]) => void)(error, ...rest);
      };
      return original.apply(this, args);
    }
    const result = original.apply(this, args);
    if (result instanceof Promise) {
      // Observes only: the caller still gets the original promise and its rejection.
      result.then(() => settle(undefined), settle);
    }
    return result;
  };
  return {
    statements,
    restore() {
      proto.query = original;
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
