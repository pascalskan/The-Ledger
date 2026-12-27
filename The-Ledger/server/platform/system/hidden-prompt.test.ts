import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { MAX_PROMPT_LINE, readHidden } from "./hidden-prompt";

// PA2-09. A fake terminal stands in for the real one: hidden typing at a real terminal, and on
// Replit's Shell, is checked by hand (Phase 2 §5.8).

function streams(terminal = false) {
  const modes: boolean[] = [];
  const input = new PassThrough() as PassThrough & { isTTY?: boolean; setRawMode?: (raw: boolean) => void };
  if (terminal) {
    input.isTTY = true;
    input.setRawMode = (raw) => void modes.push(raw);
  }
  let written = "";
  return { input, modes, output: { write: (text: string) => void (written += text) }, written: () => written };
}

const three = ["Name:", "Address:", "Again:"];

describe("not a terminal", () => {
  it("asks nothing and reads one line per value, from one chunk or many", async () => {
    for (const chunks of [["Ann\na@x.test\r\na@x.test\n"], ["An", "n\na@x.te", "st\r", "\na@x.test"]]) {
      const { input, output, written } = streams();
      const result = readHidden(three, { input, output });
      for (const chunk of chunks) input.write(chunk);
      input.end();
      await expect(result).resolves.toEqual(["Ann", "a@x.test", "a@x.test"]);
      expect(written()).toBe("");
      expect(input.listenerCount("data")).toBe(0);
      expect(input.isPaused() || input.readableEnded).toBe(true);
    }
  });

  it("keeps a character split across chunks, and finishes without waiting for the end", async () => {
    const { input, output } = streams();
    const bytes = Buffer.from("Zoë\n");
    const result = readHidden(["Name:"], { input, output });
    input.write(bytes.subarray(0, 3));
    input.write(bytes.subarray(3));
    await expect(result).resolves.toEqual(["Zoë"]);
  });

  it.each([
    ["an end of input", "zzz\n"],
    ["an empty line", "zzz\n\nthree\n"],
    ["a line over the limit", `${"a".repeat(MAX_PROMPT_LINE + 1)}\n`],
    ["an unended line over the limit", "a".repeat(MAX_PROMPT_LINE + 10)],
  ])("refuses %s with a validation error that carries no value", async (_name, text) => {
    const { input, output } = streams();
    const result = readHidden(three, { input, output });
    input.write(text);
    if (text === "zzz\n") input.end();
    const error = await result.then(
      () => undefined,
      (e: Error) => e,
    );
    expect(error).toMatchObject({ name: "ValidationError" });
    expect(error!.message).not.toContain("zzz");
    expect(input.listenerCount("data")).toBe(0);
  });

  it.each(["before", "while"])("takes an input destroyed %s it reads as an end of input", async (when) => {
    const { input, output } = streams();
    if (when === "before") input.destroy();
    const result = readHidden(["Name:"], { input, output });
    if (when === "while") input.destroy();
    await expect(result).rejects.toMatchObject({ name: "ValidationError" });
  });

  it("takes a line of exactly the limit", async () => {
    const { input, output } = streams();
    const result = readHidden(["Name:"], { input, output });
    input.end(`${"a".repeat(MAX_PROMPT_LINE)}\r\n`);
    await expect(result).resolves.toEqual(["a".repeat(MAX_PROMPT_LINE)]);
  });
});

describe("a terminal", () => {
  it("asks on the output, hides the typing with raw mode, and restores it", async () => {
    const { input, output, written, modes } = streams(true);
    const result = readHidden(three, { input, output });
    input.write("Anx\x7fn\x1b[A\r");
    input.write("a@x.test\r\na@x.test\r");
    await expect(result).resolves.toEqual(["Ann", "a@x.test", "a@x.test"]);
    expect(written()).toBe("Name: \nAddress: \nAgain: \n");
    expect(modes).toEqual([true, false]);
    expect(input.isPaused() || input.readableEnded).toBe(true);
  });

  it("clears the line on Ctrl-U, and drops only a recognised escape sequence", async () => {
    const { input, output } = streams(true);
    const result = readHidden(["Name:", "Again:", "Third:"], { input, output });
    input.write("wrong\x15Ann\x1b\rB\x1bob\r\x1bOAC\x1b[1;5Dd\r");
    await expect(result).resolves.toEqual(["Ann", "Bob", "Cd"]);
  });

  it("lets Enter end an unfinished escape sequence", async () => {
    const { input, output } = streams(true);
    const result = readHidden(["Name:"], { input, output });
    input.write("Ann\x1b[\r");
    await expect(result).resolves.toEqual(["Ann"]);
  });

  it("refuses an over-long line and restores the terminal", async () => {
    const { input, output, modes } = streams(true);
    const result = readHidden(["Name:"], { input, output });
    input.write("a".repeat(MAX_PROMPT_LINE + 1));
    await expect(result).rejects.toThrow("at most");
    expect(modes).toEqual([true, false]);
  });

  it("restores the terminal when the input fails", async () => {
    const { input, output, modes } = streams(true);
    const result = readHidden(["Name:"], { input, output });
    input.emit("error", new Error("EIO"));
    await expect(result).rejects.toMatchObject({ name: "ValidationError" });
    expect(modes).toEqual([true, false]);
    expect(input.listenerCount("data")).toBe(0);
  });

  it.each([
    ["Ctrl-C", "secret\x03"],
    ["Ctrl-D on an empty line", "\x04"],
    ["an empty line", "\r"],
  ])("restores the terminal on %s, and echoes nothing", async (_name, typed) => {
    const { input, output, written, modes } = streams(true);
    const result = readHidden(three, { input, output });
    input.write(typed);
    await expect(result).rejects.toMatchObject({ name: "ValidationError" });
    expect(modes).toEqual([true, false]);
    expect(written()).toMatch(/^Name: \n?$/);
  });

  it("refuses a terminal whose typing cannot be hidden", async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true });
    await expect(readHidden(["Name:"], { input, output: { write: () => undefined } })).rejects.toThrow("cannot hide");
  });
});

describe("standard input is released", { timeout: 60_000 }, () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "ledger-prompt-"));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it("a process that has read its lines ends by itself, though its input stays open", async () => {
    const script = path.join(folder, "reads.mjs");
    const module = pathToFileURL(path.resolve("server/platform/system/hidden-prompt.ts")).href;
    writeFileSync(
      script,
      `import { readHidden } from ${JSON.stringify(module)};
const values = await readHidden(["a", "b"], { input: process.stdin, output: process.stderr });
process.stdout.write(JSON.stringify(values));
`,
    );
    const child = spawn(process.execPath, ["--import", "tsx", script], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stdin.write("one\ntwo\n"); // never ended
    const code = await new Promise<number | null>((resolve) => {
      const limit = setTimeout(() => child.kill(), 45_000);
      child.on("exit", (exit) => {
        clearTimeout(limit);
        resolve(exit);
      });
    });
    expect([code, out]).toEqual([0, '["one","two"]']);
  });
});
