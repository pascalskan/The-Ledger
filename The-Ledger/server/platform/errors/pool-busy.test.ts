import { createServer, type AddressInfo, type Socket } from "node:net";
import { describe, expect, it } from "vitest";
import { createRuntimePool } from "../db/client";
import { createLogger } from "../logging/logger";
import { ServiceBusyError } from "./platform-errors";

// A database that cannot be reached is a fault, not a busy service: it stays 500 and is logged.

const settings = (port: number) => ({
  host: "127.0.0.1",
  port,
  user: "nobody",
  password: "unused",
  database: "nothing_test",
  ssl: false as const,
  application_name: "pool-busy-test",
});
const logger = createLogger({ service: "api", level: "fatal" });

async function failures(port: number, requests: number) {
  const pool = createRuntimePool({ settings: settings(port), logger, expectedRole: "ledger_app", max: 1 });
  try {
    return await Promise.all(
      Array.from({ length: requests }, () =>
        pool.withClient(async () => "ran").then(
          () => "connected",
          (error: unknown) => (error instanceof ServiceBusyError ? "busy" : (error as Error).message),
        ),
      ),
    );
  } finally {
    await pool.end();
  }
}

describe("a database that cannot be reached", () => {
  it("is not a busy service when the connection is refused", async () => {
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    await new Promise((done) => server.close(done));
    for (const answer of await failures(port, 2)) expect(answer).toMatch(/ECONNREFUSED/);
  });

  // The second request waits for the pool's one place, which only a connection being made fills.
  it("is not a busy service when a connection attempt times out, nor for one waiting behind it", async () => {
    const sockets: Socket[] = [];
    const server = createServer((socket) => void sockets.push(socket));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const answers = await failures((server.address() as AddressInfo).port, 2);
    for (const socket of sockets) socket.destroy();
    await new Promise((done) => server.close(done));
    expect(answers).not.toContain("busy");
    expect(answers).not.toContain("connected");
  });
});
