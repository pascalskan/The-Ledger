import { UnitOfWorkIntegrityError } from "../errors/platform-errors";

// Review round 2 (M2) and round 3 (major 2). The statement text a module sends inside a unit of
// work is checked before it reaches the connection: one statement per call, and not one that
// changes the transaction or the session.
//
// The text is read with ONE left-to-right pass that tokenises it the way PostgreSQL does: the
// earliest token wins, so a quote inside a comment, a comment marker inside a string and a
// quote inside a quoted identifier are each seen for what they are (the earlier version made
// separate replacement passes, and `select '--'; commit; select 1` slipped through). The pass is
// a hand-written scanner rather than a regular expression because PostgreSQL block comments
// NEST, which a regular expression cannot follow. It is linear: every character is read once.
// E'...' strings take backslash escapes. Text that ends inside a string, quoted identifier,
// dollar-quote or block comment is refused (PostgreSQL rejects it anyway), so a misreading of a
// token can never hide a second statement.

const IDENTIFIER_CHARACTER = /[\w$\u0080-￿]/;
/** Characters that can start a token; everything else is copied in runs. */
const TOKEN_START = /[-/'"$]/;
const ORDINARY_RUN = /[^-/'"$]+/y;
const DOLLAR_TAG =/\$(?:[A-Za-z_\u0080-￿][\w\u0080-￿]*)?\$/y;

/**
 * Real SQL never ends inside a string, a quoted identifier, a dollar-quote or a block comment
 * (PostgreSQL rejects it), so text that does is refused outright. That makes any misreading of a
 * token fail closed: a quote the scanner took for the start of a string cannot hide what follows.
 */
function unterminated(kind: string): UnitOfWorkIntegrityError {
  return new UnitOfWorkIntegrityError(`an unterminated ${kind} is not allowed inside a unit of work`);
}

/**
 * Refuses the Unicode-escaped forms, U&"..." and U&'...': their text spells names the checks below
 * cannot read (`U&"set\005fconfig"` is set_config). Called at each opening quote; white space
 * between the parts is allowed for.
 */
function refuseUnicodeEscape(text: string, quote: number): void {
  let i = quote - 1;
  while (i >= 0 && /\s/.test(text[i]!)) i--;
  if (text[i] !== "&") return;
  i--;
  while (i >= 0 && /\s/.test(text[i]!)) i--;
  const u = text[i];
  if ((u === "u" || u === "U") && (i === 0 || !IDENTIFIER_CHARACTER.test(text[i - 1]!))) {
    throw new UnitOfWorkIntegrityError("Unicode-escaped identifiers and strings are not allowed inside a unit of work");
  }
}

/**
 * The statement with comments removed, each string or dollar-quoted body replaced by `''`, and
 * each quoted identifier replaced by its name when that is a plain word (so `"set_config"(...)`
 * is still seen as a call) or by `_`. Throws UnitOfWorkIntegrityError for an unterminated token.
 */
function strip(text: string): string {
  const out: string[] = [];
  const length = text.length;
  let i = 0;
  while (i < length) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === "-" && next === "-") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? length : end;
      out.push(" ");
    } else if (c === "/" && next === "*") {
      let depth = 1;
      i += 2;
      while (i < length && depth > 0) {
        if (text[i] === "/" && text[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (text[i] === "*" && text[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      if (depth > 0) throw unterminated("block comment");
      out.push(" ");
    } else if (c === "'") {
      refuseUnicodeEscape(text, i);
      // An E'...' (or e'...') string takes backslash escapes: ' is a quote INSIDE the string. E must
      // stand alone, not end an identifier (`xE'a'` is the identifier xE and then a string).
      const escapes = (text[i - 1] === "E" || text[i - 1] === "e") && (i < 2 || !IDENTIFIER_CHARACTER.test(text[i - 2]!));
      i++;
      let closed = false;
      if (escapes) {
        while (i < length) {
          const d = text[i];
          if (d === "\\") {
            i += 2; // a backslash escapes the next character
          } else if (d === "'") {
            if (text[i + 1] === "'") {
              i += 2; // a doubled quote is inside the string
            } else {
              i++;
              closed = true;
              break;
            }
          } else {
            i++;
          }
        }
      } else {
        while (i < length) {
          const end = text.indexOf("'", i);
          if (end === -1) break;
          if (text[end + 1] === "'") {
            i = end + 2; // a doubled quote is inside the string
            continue;
          }
          i = end + 1;
          closed = true;
          break;
        }
      }
      if (!closed) throw unterminated("string");
      out.push("''");
    } else if (c === '"') {
      refuseUnicodeEscape(text, i);
      i++;
      let name = "";
      let closed = false;
      while (i < length) {
        const end = text.indexOf('"', i);
        if (end === -1) break;
        if (text[end + 1] === '"') {
          name += text.slice(i, end + 1);
          i = end + 2;
          continue;
        }
        name += text.slice(i, end);
        i = end + 1;
        closed = true;
        break;
      }
      if (!closed) throw unterminated("quoted identifier");
      out.push(/^\w+$/.test(name) ? name : "_");
    } else if (c === "$" && (i === 0 || !IDENTIFIER_CHARACTER.test(text[i - 1]!))) {
      // A dollar-quote cannot start inside an identifier (`x$a$` is one identifier).
      DOLLAR_TAG.lastIndex = i;
      const tag = DOLLAR_TAG.exec(text)?.[0];
      if (tag === undefined) {
        out.push(c);
        i++;
      } else {
        const end = text.indexOf(tag, i + tag.length);
        if (end === -1) throw unterminated("dollar-quoted string");
        i = end + tag.length;
        out.push("''");
      }
    } else if (TOKEN_START.test(c)) {
      out.push(c); // a lone -, /, or $ that starts no token
      i++;
    } else {
      ORDINARY_RUN.lastIndex = i;
      const run = ORDINARY_RUN.exec(text)![0];
      out.push(run);
      i += run.length;
    }
  }
  return out.join("");
}

const TRANSACTION_CONTROL =
  /^(begin|start|commit|end|rollback|abort|savepoint|release|prepare|execute|deallocate|set|reset|discard|do|call|load)$/i;

/**
 * Refuses, before it is sent, any statement text that
 *  - holds more than one statement (a `;` followed by anything but whitespace or a comment):
 *    modules send one statement per call, and the platform's own SQL goes through the raw client;
 *  - begins with a transaction-control or session-changing command (COMMIT, ROLLBACK, BEGIN, SET,
 *    SET ROLE, RESET, DISCARD, SAVEPOINT, PREPARE, DO, CALL ...);
 *  - calls set_config, which would change who the unit runs as, or whose company it is.
 * It is a first line of defence: the pre-COMMIT integrity check is the one that cannot be bypassed.
 */
export function assertNoTransactionControl(text: string): void {
  const stripped = strip(text);
  if (/;\s*\S/.test(stripped)) {
    throw new UnitOfWorkIntegrityError("more than one statement in a single call is not allowed inside a unit of work");
  }
  if (/\bset_config\s*\(/i.test(stripped)) {
    throw new UnitOfWorkIntegrityError("set_config is not allowed inside a unit of work");
  }
  const first = /^[\s(]*([A-Za-z_]+)/.exec(stripped)?.[1];
  if (first !== undefined && TRANSACTION_CONTROL.test(first)) {
    throw new UnitOfWorkIntegrityError(`${first.toUpperCase()} is not allowed inside a unit of work`);
  }
}
