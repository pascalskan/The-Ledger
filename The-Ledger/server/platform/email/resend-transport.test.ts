import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "../logging/logger";
import { EmailDeliveryError } from "../registry/capabilities";
import { configuredEmailTransport } from "./configured-transport";
import { CODE_SEND_LIMIT_MS, createEmailCapability, LINK_SEND_LIMIT_MS } from "./email-capability";
import {
  createResendTransport,
  RESEND_CODE_TIMEOUT_MS,
  RESEND_ENDPOINT,
  RESEND_LINK_TIMEOUT_MS,
} from "./resend-transport";
import { EmailRefused, noProviderEmailTransport, type OutgoingEmail } from "./transport";

// D-57 against a local server on 127.0.0.1. No real e-mail is sent and no real key exists.

const apiKey = "re_MARKERkey123";
const from = "The Ledger <no-reply@mail.example.invalid>";
const to = "person@example.invalid";
const link = "https://app.example.invalid/set-password#token=MARKERtoken";
const words = "MARKERwords of the service";
const secrets = [apiKey, to, link, "MARKERtoken", "654321", words, "MARKER"];
const codeMessage: OutgoingEmail = { kind: "sign_in_code", to, code: "654321", subject: "Your sign-in code", text: "654321" };
const linkMessage: OutgoingEmail = { kind: "reset", to, link };

interface Seen {
  method?: string;
  url?: string;
  headers: IncomingMessage["headers"];
  body: string;
}

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function serve(handle: (res: ServerResponse) => void) {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
      handle(res);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, seen, endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/emails` };
}

const answer =
  (status: number, body = "", headers: Record<string, string> = {}) =>
  (res: ServerResponse) => {
    res.writeHead(status, headers);
    res.end(body);
  };

function capture() {
  const lines: string[] = [];
  const logger = createLogger({ service: "api", level: "debug", destination: { write: (c: string) => void lines.push(c) } });
  return { lines, logger, records: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>) };
}

function transportTo(endpoint: string, timeouts?: { codeMs: number; linkMs: number }) {
  const log = capture();
  return { log, transport: createResendTransport({ apiKey, from, logger: log.logger, endpoint, timeouts }) };
}

/** The failure of a send: whether refused, the one log line, and nothing secret in either. */
async function failureOf(endpoint: string, message = linkMessage, timeouts?: { codeMs: number; linkMs: number }) {
  const { log, transport } = transportTo(endpoint, timeouts);
  const error = await transport.send(message).then(
    () => {
      throw new Error("expected a failure");
    },
    (e: unknown) => e as Error,
  );
  expect(log.lines).toHaveLength(1);
  const written = `${log.lines.join("")}${error.message}${error.stack}${JSON.stringify(error)}${String(error.cause)}`;
  for (const secret of secrets) expect(written, secret).not.toContain(secret);
  const { code, status, level } = log.records()[0]!;
  expect(level).toBe("WARN");
  return { refused: error instanceof EmailRefused, code, status };
}

describe("the request", () => {
  it("is one POST with the key, the sender, one recipient, a subject and a text", async () => {
    const { endpoint, seen } = await serve(answer(200, '{"id":"1"}'));
    const { log, transport } = transportTo(endpoint);
    await transport.send(codeMessage);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: "POST", url: "/emails" });
    expect(seen[0]!.headers).toMatchObject({ authorization: `Bearer ${apiKey}`, "content-type": "application/json" });
    expect(seen[0]!.headers["idempotency-key"]).toBeUndefined();
    expect(JSON.parse(seen[0]!.body)).toStrictEqual({ from, to: [to], subject: "Your sign-in code", text: "654321" });
    expect(log.lines).toEqual([]);
  });

  it.each([
    ["invitation", "Set your password for The Ledger", "72 hours"],
    ["reset", "Reset your password for The Ledger", "1 hour"],
    ["two_factor", "Set up two-step sign-in for The Ledger", "1 hour"],
  ] as const)("a %s link is plain text with the link on its own line", async (kind, subject, lasts) => {
    const { endpoint, seen } = await serve(answer(200));
    await transportTo(endpoint).transport.send({ kind, to, link });
    const body = JSON.parse(seen[0]!.body) as { subject: string; text: string };
    expect(Object.keys(body).sort()).toEqual(["from", "subject", "text", "to"]);
    expect(body.subject).toBe(subject);
    expect(body.text.split("\n")).toContain(link);
    expect(body.text).toContain(`The link lasts ${lasts} and works once. Nobody will ever ask you to send it to them.`);
    expect(body.text).toMatch(/If you did not/);
  });

  it("goes to Resend, with time limits inside the capability's", () => {
    expect(RESEND_ENDPOINT).toBe("https://api.resend.com/emails");
    expect(RESEND_CODE_TIMEOUT_MS).toBeLessThan(CODE_SEND_LIMIT_MS);
    expect(RESEND_LINK_TIMEOUT_MS).toBeLessThan(LINK_SEND_LIMIT_MS);
  });
});

describe("refused or unknown", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [400, true, "rejected"],
    [401, true, "key_rejected"],
    [403, true, "not_allowed"],
    [404, true, "rejected"],
    [405, true, "rejected"],
    [422, true, "rejected"],
    [429, true, "limit"],
    [409, false, "service_error"],
    [418, false, "service_error"],
    [500, false, "service_error"],
    [503, false, "service_error"],
  ])("status %i: refused %s", async (status, refused, code) => {
    const { endpoint } = await serve(answer(status, JSON.stringify({ name: words, message: `${words} ${to} ${apiKey}` })));
    expect(await failureOf(endpoint)).toEqual({ refused, code, status });
  });

  it.each([
    ["daily_quota_exceeded", 429, "daily_limit"],
    ["monthly_quota_exceeded", 429, "monthly_limit"],
    ["rate_limit_exceeded", 429, "rate_limit"],
    ["restricted_api_key", 403, "key_rejected"],
    ["invalid_api_key", 403, "key_rejected"],
    ["constructor", 429, "limit"],
  ])("the service's name %s is logged as our own word", async (name, status, code) => {
    const { endpoint } = await serve(answer(status, JSON.stringify({ name, message: words })));
    expect(await failureOf(endpoint)).toEqual({ refused: true, code, status });
  });

  it.each([
    ["huge", "x".repeat(2_000_000)],
    ["broken", "{not json " + words],
    ["null", "null"],
    ["empty", ""],
  ])("a %s error body leaves the status to decide", async (_what, body) => {
    const { endpoint } = await serve(answer(429, body));
    expect(await failureOf(endpoint)).toEqual({ refused: true, code: "limit", status: 429 });
  });

  it("an error body that never ends does not outlast the time limit", async () => {
    const { endpoint } = await serve((res) => {
      res.writeHead(401);
      res.write("{");
    });
    expect(await failureOf(endpoint, linkMessage, { codeMs: 2000, linkMs: 2000 })).toEqual({
      refused: true,
      code: "key_rejected",
      status: 401,
    });
  });

  it.each([
    ["a code", codeMessage, { codeMs: 2000, linkMs: 60_000 }],
    ["a link", linkMessage, { codeMs: 60_000, linkMs: 2000 }],
  ])("a server that hangs on %s: the request is aborted, unknown", async (_what, message, timeouts) => {
    let closed = false;
    const { endpoint } = await serve((res) => void res.on("close", () => (closed = true)));
    expect(await failureOf(endpoint, message, timeouts)).toEqual({ refused: false, code: "timeout", status: undefined });
    await vi.waitFor(() => expect(closed).toBe(true));
  });

  it("a dropped connection is unknown", async () => {
    const { endpoint } = await serve((res) => void res.socket?.destroy());
    expect(await failureOf(endpoint)).toEqual({ refused: false, code: "connection", status: undefined });
  });

  it("a redirect is not followed, and is unknown", async () => {
    const other = await serve(answer(200));
    const { endpoint } = await serve(answer(307, "", { location: other.endpoint }));
    expect(await failureOf(endpoint)).toEqual({ refused: false, code: "connection", status: undefined });
    expect(other.seen).toEqual([]);
  });

  it("connection refused: nothing was sent, so refused", async () => {
    const { server, endpoint } = await serve(answer(200));
    await new Promise((resolve) => server.close(resolve));
    expect(await failureOf(endpoint)).toEqual({ refused: true, code: "unreachable", status: undefined });
  });

  const notFound = { code: "ENOTFOUND", syscall: "getaddrinfo" };
  const refusedAt = { code: "ECONNREFUSED", syscall: "connect" };
  it.each([
    ["name not found", notFound, true],
    ["a passing failure to look the name up", { code: "EAI_AGAIN", syscall: "getaddrinfo" }, true],
    ["every address refused", new AggregateError([refusedAt, refusedAt]), true],
    ["one address refused, one unreachable", new AggregateError([refusedAt, { code: "ENETUNREACH", syscall: "connect" }]), false],
    ["one address refused, one reset", new AggregateError([refusedAt, { code: "ECONNRESET", syscall: "read" }]), false],
    ["no attempt named", new AggregateError([]), false],
  ])("%s (mocked, no network): refused %s", async (_what, cause, refused) => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause }));
    const code = refused ? "unreachable" : "connection";
    expect(await failureOf("http://127.0.0.1:9/emails")).toEqual({ refused, code, status: undefined });
  });

  it("a 2xx is a success whatever its body, and the body is let go", async () => {
    let closed = 0;
    const { endpoint } = await serve((res) => {
      res.on("close", () => closed++);
      res.writeHead(202);
      res.write("not json, and never finished");
    });
    const { log, transport } = transportTo(endpoint);
    await transport.send(linkMessage);
    await vi.waitFor(() => expect(closed).toBe(1));
    expect(log.lines).toEqual([]);
  });
});

describe("through the e-mail capability", () => {
  const send = (endpoint: string) => {
    const email = createEmailCapability({
      appOrigin: "https://app.example.invalid",
      kinds: ["invitation"],
      transport: transportTo(endpoint).transport,
    });
    expect(email.isConfigured()).toBe(true);
    return email.send({ kind: "invitation", to, token: "MARKERtoken" });
  };

  it("sends the built link", async () => {
    const { endpoint, seen } = await serve(answer(200));
    await send(endpoint);
    expect((JSON.parse(seen[0]!.body) as { text: string }).text).toContain(link);
  });

  it.each([
    [429, true],
    [500, false],
  ])("a %i leaves it as EmailDeliveryError, refused %s", async (status, refused) => {
    const { endpoint } = await serve(answer(status));
    const error = await send(endpoint).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailDeliveryError);
    expect(error).toMatchObject({ refused });
  });
});

describe("a test run never reaches the real service", () => {
  afterEach(() => vi.restoreAllMocks());

  it("the transport for the real address refuses under Vitest, without a request", async () => {
    // Mocked, so that this test sends nothing even if the guard it tests is broken.
    const fetched = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));
    const log = capture();
    const transport = createResendTransport({ apiKey, from, logger: log.logger });
    await expect(transport.send(linkMessage)).rejects.toBeInstanceOf(EmailRefused);
    expect(fetched).not.toHaveBeenCalled();
    expect(log.records()[0]).toMatchObject({ code: "test_run" });
  });

  it("a test database gets no transport at all, in any process", () => {
    const email = { apiKey, from };
    const database = { database: "ledger_test" } as Parameters<typeof configuredEmailTransport>[0]["database"];
    expect(configuredEmailTransport({ email, database }, capture().logger)).toBe(noProviderEmailTransport);
    const real = { ...database, database: "heliumdb" };
    expect(configuredEmailTransport({ email, database: real }, capture().logger)).not.toBe(noProviderEmailTransport);
    expect(configuredEmailTransport({ database: real }, capture().logger)).toBe(noProviderEmailTransport);
  });
});
