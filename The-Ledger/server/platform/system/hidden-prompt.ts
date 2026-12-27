import { StringDecoder } from "node:string_decoder";
import { ValidationError } from "../errors/app-error";

// PA2-09, Phase 0 §4.11.6: reads the values an operator must not put on a command line. At a
// terminal it asks on stderr and hides the typing; otherwise it asks nothing and reads one line per
// value, in order. No value is echoed or logged, and no error carries one.

export const MAX_PROMPT_LINE = 1024;

export interface HiddenPromptStreams {
  /** The process's standard input: the script wrapper passes `processStdin()`. */
  readonly input: NodeJS.ReadableStream;
  /** Where the questions go: stderr. */
  readonly output: { write(text: string): unknown };
}

type Terminal = NodeJS.ReadableStream & {
  readonly isTTY?: boolean;
  readonly readableEnded?: boolean;
  readonly destroyed?: boolean;
  setRawMode?(raw: boolean): unknown;
};

const noValue = () => new ValidationError("A value was expected and none was given.");
const tooLong = () => new ValidationError(`A value may have at most ${MAX_PROMPT_LINE} characters.`);

/**
 * Reads one line for each question. Call it ONCE per run, with every question: what arrives after
 * the last line is discarded. The terminal is restored and standard input released when it settles,
 * on success or failure. Rejects with ValidationError on an end of input, an empty or over-long line,
 * or Ctrl-C.
 */
export async function readHidden(questions: readonly string[], streams: HiddenPromptStreams): Promise<string[]> {
  const input = streams.input as Terminal;
  const raw = input.isTTY === true;
  // Without raw mode a terminal would echo what is typed.
  if (raw && typeof input.setRawMode !== "function") throw new Error("The terminal cannot hide typing");

  const decoder = new StringDecoder("utf8");
  let pending = ""; // received and not yet used
  let ended = input.readableEnded === true || input.destroyed === true;
  let failure: Error | undefined;
  let wake: (() => void) | undefined;

  const onData = (chunk: Buffer | string) => {
    pending += typeof chunk === "string" ? chunk : decoder.write(chunk);
    wake?.();
  };
  // also on "close": a destroyed input never says "end"
  const onEnd = () => {
    ended = true;
    pending += decoder.end();
    wake?.();
  };
  const onError = () => {
    failure = noValue();
    wake?.();
  };
  const more = () =>
    new Promise<void>((resolve) => {
      wake = () => {
        wake = undefined;
        resolve();
      };
      input.resume();
    });

  /** The next character of `pending`, waiting for one; undefined at the end of input. */
  async function next(): Promise<string | undefined> {
    while (pending === "") {
      if (failure !== undefined) throw failure;
      if (ended) return undefined;
      await more();
    }
    const char = String.fromCodePoint(pending.codePointAt(0)!);
    pending = pending.slice(char.length);
    return char;
  }

  let skipLineFeed = false;
  async function terminalLine(): Promise<string> {
    let line = "";
    let escape: "none" | "start" | "body" = "none";
    for (;;) {
      const char = await next();
      if (char === undefined) throw noValue();
      const afterReturn = skipLineFeed;
      skipLineFeed = false;
      if (char === "\n" && afterReturn) continue;
      // arrow and function keys arrive as escape sequences: none of them is part of a value
      if (escape === "start") {
        // only a recognised sequence is dropped: after a lone Esc the character stands
        escape = char === "[" || char === "O" ? "body" : "none";
        if (escape === "body") continue;
      }
      // a control character ends an unfinished sequence, so Enter and Ctrl-C still act
      if (escape === "body" && char < " ") escape = "none";
      if (escape === "body") {
        if (/[\x40-\x7e]/.test(char)) escape = "none";
        continue;
      }
      if (char === "\r" || char === "\n") {
        skipLineFeed = char === "\r";
        return line;
      }
      if (char === "\x03") throw new ValidationError("Input was cancelled."); // raw mode stops Ctrl-C signalling
      if (char === "\x04") {
        if (line === "") throw noValue();
      } else if (char === "\x15") {
        line = ""; // Ctrl-U clears the line
      } else if (char === "\x7f" || char === "\b") {
        line = Array.from(line).slice(0, -1).join("");
      } else if (char === "\x1b") {
        escape = "start";
      } else if (char >= " ") {
        line += char;
        if (line.length > MAX_PROMPT_LINE) throw tooLong();
      }
    }
  }

  async function plainLine(): Promise<string> {
    for (;;) {
      if (failure !== undefined) throw failure;
      const at = pending.indexOf("\n");
      if (at >= 0 || ended) {
        if (at < 0 && pending === "") throw noValue();
        const line = (at < 0 ? pending : pending.slice(0, at)).replace(/\r$/, "");
        pending = at < 0 ? "" : pending.slice(at + 1);
        if (line.length > MAX_PROMPT_LINE) throw tooLong();
        return line;
      }
      // one more than the limit may still be the carriage return of a full line
      if (pending.length > MAX_PROMPT_LINE + 1) throw tooLong();
      await more();
    }
  }

  input.on("data", onData);
  input.on("end", onEnd);
  input.on("close", onEnd);
  input.on("error", onError);
  try {
    if (raw) input.setRawMode!(true);
    const values: string[] = [];
    for (const question of questions) {
      if (raw) streams.output.write(`${question} `);
      const line = await (raw ? terminalLine() : plainLine());
      if (raw) streams.output.write("\n");
      if (line === "") throw noValue();
      values.push(line);
    }
    return values;
  } finally {
    input.removeListener("data", onData);
    input.removeListener("end", onEnd);
    input.removeListener("close", onEnd);
    input.removeListener("error", onError);
    if (raw) input.setRawMode!(false);
    input.pause();
  }
}
