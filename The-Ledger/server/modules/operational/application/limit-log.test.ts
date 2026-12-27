import { describe, expect, it } from "vitest";
import type { Logger } from "../../../platform";
import { createLimitLog, LIMIT_LOG_ACCOUNTS } from "./limit-log";

function log() {
  const lines: [unknown, string][] = [];
  let now = 0;
  const logger = { warn: (fields: unknown, line: string) => lines.push([fields, line]) } as unknown as Logger;
  return {
    lines,
    write: createLimitLog(logger, "limit_reached", () => now),
    wait: (ms: number) => (now += ms),
  };
}

describe("the line of a limit", () => {
  it("is written once a minute for an account, with the account and the windows", () => {
    const { lines, write, wait } = log();
    write("a", ["24h"]);
    write("a", ["24h"]);
    write("b", ["24h", "7d"]);
    wait(59_999);
    write("a", ["7d"]);
    expect(lines).toEqual([
      [{ userId: "a", windows: ["24h"] }, "limit_reached"],
      [{ userId: "b", windows: ["24h", "7d"] }, "limit_reached"],
    ]);
    wait(1);
    write("a", ["7d"]);
    expect(lines).toHaveLength(3);
  });

  it("forgets the account logged longest ago once it holds as many as it may", () => {
    const { lines, write } = log();
    for (let n = 0; n <= LIMIT_LOG_ACCOUNTS; n += 1) write(`u${n}`, ["24h"]);
    const written = lines.length;
    write("u1", ["24h"]);
    expect(lines).toHaveLength(written);
    write("u0", ["24h"]);
    expect(lines).toHaveLength(written + 1);
  });
});
