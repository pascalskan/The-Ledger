import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, open as openFile, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { Agent, createServer, request as httpRequest, type ClientRequest, type IncomingMessage, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import express, { type Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubTenantModule, withoutStatusLookup } from "../testing/stub-tenant-module";
import {
  buildRegistries,
  createApiApp,
  createLogger,
  createTestFileStorage,
  importAuthKeys,
  loadApiConfig,
  type DbPool,
  type ModuleDeps,
  type PlatformFileStorage,
} from "../testing";
import {
  incomingFileKey,
  MAX_FILE_BYTES,
  PORTAL_URL_LIFETIME_SECONDS,
  storedFileKey,
  UnreadablePictureError,
} from "../index";
import * as pictures from "./pictures";
import { createUrlSigner } from "./signed-url";

// Phase 4 spec §6.5: the signed local URLs, the /files-local route, the disk adapter and the wiring.

// Codes the next renames fail with, for the retry's tests. Empty: the real call.
const renameFaults = vi.hoisted(() => [] as string[]);
vi.mock("node:fs/promises", async (importActual) => {
  const actual = await importActual<typeof import("node:fs/promises")>();
  const rename: typeof actual.rename = async (from, to) => {
    const code = renameFaults.shift();
    if (code !== undefined) throw Object.assign(new Error(`${code}: ${String(to)}`), { code });
    return actual.rename(from, to);
  };
  // A copy takes its name with a link: it fails as a rename does.
  const link: typeof actual.link = async (from, to) => {
    const code = renameFaults.shift();
    if (code !== undefined) throw Object.assign(new Error(`${code}: ${String(to)}`), { code });
    return actual.link(from, to);
  };
  return { ...actual, default: { ...actual, rename, link }, rename, link };
});

const TEN_MIB = 10 * 1024 * 1024;
const company = randomUUID();
const incoming = () => `${company}/incoming/${randomUUID()}`;
const final = () => `${company}/files/${randomUUID()}`;

let base: string;
let root: string;
let now: number;
let lines: string[];
let servers: Server[];
let agents: Agent[];

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "ledger-files-"));
  root = path.join(base, "data", "files");
  now = 1_800_000_000_000;
  lines = [];
  servers = [];
  renameFaults.length = 0;
  agents = [];
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const agent of agents) agent.destroy();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await rm(base, { recursive: true, force: true, maxRetries: 5 });
});

const testStorage = () => createTestFileStorage({ root, clock: () => now });
const logger = () =>
  createLogger({ service: "api", level: "debug", destination: { write: (line: string) => void lines.push(line) } });
const db: DbPool = { role: "ledger_app", withClient: async () => ({}) as never, end: async () => undefined };

const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
function fullConfig() {
  const config = loadApiConfig(
    {
      NODE_ENV: "development",
      LEDGER_APP_DATABASE_URL: "postgresql://ledger_app:pw@127.0.0.1:55432/ledger_test",
      JWT_PRIVATE_KEY: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      APP_ORIGIN: "http://localhost:5000",
      TWO_FACTOR_KEYS: `test:${randomBytes(32).toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("expected full mode");
  return config;
}

async function appWith(fileStorage: PlatformFileStorage): Promise<Express> {
  const config = fullConfig();
  const log = logger();
  const registries = withoutStatusLookup(
    buildRegistries({ modules: [stubTenantModule()], process: "api", pool: db, logger: log, nodeEnv: "test", fileStorage }),
  );
  return createApiApp({ config, logger: log, db, auth: await importAuthKeys(config), registries });
}

/** Every file under the folder, the folder's own path left off. Links are not followed. */
function filesUnder(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? filesUnder(path.join(folder, entry.name)).map((name) => `${entry.name}/${name}`)
      : [entry.name],
  );
}

async function setup() {
  const storage = testStorage();
  const app = await appWith(storage);
  const put = async (key: string, body: Buffer, type = "image/jpeg" as const) => {
    const { url } = await storage.signUpload(key, type, body.length);
    return request(app).put(url).set("Content-Type", "application/octet-stream").send(body);
  };
  const listen = async () => {
    const server = createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    return (server.address() as { port: number }).port;
  };
  return { storage, app, put, listen };
}

const bytes = (response: request.Response) => response.body as Buffer;
const download = (app: Express, url: string) =>
  request(app)
    .get(url)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => done(null, Buffer.concat(chunks)));
    });

/**
 * A raw request the test writes and ends as it likes. It asks to keep the connection, so that a
 * `Connection: close` in the answer is the server's own.
 */
function open(port: number, url: string, headers: Record<string, string | number> = {}) {
  let sent!: ClientRequest;
  const answer = new Promise<IncomingMessage & { text: string }>((resolve, reject) => {
    const agent = new Agent({ keepAlive: true });
    agents.push(agent);
    sent = httpRequest({ port, host: "127.0.0.1", method: "PUT", path: url, headers, agent }, (res) => {
      let text = "";
      res.on("data", (chunk: Buffer) => (text += chunk.toString()));
      res.on("end", () => resolve(Object.assign(res, { text })));
    });
    sent.on("error", reject);
  });
  return { sent, answer };
}

const waitFor = async (condition: () => boolean) => {
  for (let tries = 0; !condition(); tries += 1) {
    if (tries > 200) throw new Error("the condition never held");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const forbidden = (response: request.Response) => {
  expect(response.status).toBe(403);
  expect(response.body?.error?.code).toBe("FORBIDDEN");
};

describe("signed URLs and the route", () => {
  it("uploads and downloads, with the signed type and the download headers", async () => {
    const { storage, app } = await setup();
    const key = incoming();
    const body = Buffer.from("%PDF-1.7 a receipt");
    const upload = await storage.signUpload(key, "application/pdf", body.length);
    expect(upload).toMatchObject({ method: "PUT", expiresAt: new Date(now + 15 * 60_000) });
    expect(upload.url.startsWith(`/files-local/${key}?e=`)).toBe(true);
    expect((await request(app).put(upload.url).set("Content-Type", "application/pdf").send(body)).status).toBe(204);
    expect(await readFile(path.join(root, key))).toEqual(body);

    const signed = await storage.signDownload(key, "application/pdf");
    expect(signed).toMatchObject({ method: "GET", expiresAt: new Date(now + 15 * 60_000) });
    const response = await download(app, signed.url);
    expect(response.status).toBe(200);
    expect(bytes(response)).toEqual(body);
    expect(response.headers["content-type"]).toBe("application/pdf");
    expect(response.headers["content-length"]).toBe(String(body.length));
    expect(response.headers["content-disposition"]).toBe(`attachment; filename="${key.split("/")[2]}.pdf"`);
    expect(response.headers).toMatchObject({
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
    });
    expect(response.headers.etag).toBeUndefined();
    expect(response.headers["x-request-id"]).toBeDefined();
    expect((await download(app, signed.url)).status).toBe(200); // not single use
  });

  it("refuses every change to a URL alike, and another instance's", async () => {
    const { storage, app, put } = await setup();
    const key = incoming();
    await put(key, Buffer.from("abcd"));
    const get = (await storage.signDownload(key, "image/jpeg")).url;
    const up = (await storage.signUpload(key, "image/jpeg", 4)).url;
    const changed = (url: string) => [
      url.replace(key, incoming()),
      url.replace(/e=\d+/, (e) => `${e}0`),
      url.replace("image%2Fjpeg", "image%2Fpng"),
      url.replace("image%2Fjpeg", "text%2Fhtml"),
      url.replace("image%2Fjpeg", "image/jpeg"),
      url.replace(/sig=(.)/, (_, c) => `sig=${c === "0" ? "1" : "0"}`),
      url.replace(/sig=[0-9a-f]+/, (sig) => sig.slice(0, -1)),
      url.replace(/sig=[0-9a-f]+/, "sig=" + "g".repeat(64)),
      url.replace(/&sig=[0-9a-f]+/, ""),
      `${url}&e=1`,
      `${url}&sig=${/sig=([0-9a-f]+)/.exec(url)![1]}`,
      `${url}&x=1`,
      `${url}&`,
      url.split("?")[0]!,
    ];
    for (const url of changed(get)) forbidden(await request(app).get(url));
    forbidden(await request(app).get(`${get}&s=4`));
    for (const url of [...changed(up), up.replace("s=4", "s=5"), up.replace("&s=4", "")]) {
      forbidden(await request(app).put(url).send(Buffer.from("zzzz")));
    }
    // The method is under the signature: HEAD reaches the same route with a GET's URL.
    expect((await request(app).head(get)).status).toBe(403);
    forbidden(await request(app).post(get));
    forbidden(await request(app).delete(get));
    forbidden(await request(app).put(get).send(Buffer.from("zzzz")));
    forbidden(await request(app).get(up));

    const other = testStorage();
    forbidden(await request(app).get((await other.signDownload(key, "image/jpeg")).url));
    expect(await readFile(path.join(root, key))).toEqual(Buffer.from("abcd"));
    expect((await download(app, get)).status).toBe(200);
  });

  it("has the method under the signature, apart from the parameters each method takes", () => {
    const signer = createUrlSigner(() => now);
    const key = incoming();
    const below = (url: string) => url.slice("/files-local".length);
    // A GET signature over the same parameters a PUT carries: only the method differs.
    const get = below(signer.sign("GET", key, "image/png", 4).url);
    expect(signer.verify("GET", get.replace("&s=4", ""))).toBeNull();
    expect(signer.verify("PUT", get)).toBeNull();
    expect(signer.verify("PUT", below(signer.sign("PUT", key, "image/png", 4).url))).toEqual({
      key,
      contentType: "image/png",
      byteSize: 4,
    });
  });

  it("refuses an expired URL, checked when the request starts", async () => {
    const { storage, app, put } = await setup();
    const key = incoming();
    await put(key, Buffer.from("abcd"));
    const get = (await storage.signDownload(key, "image/jpeg")).url;
    const up = (await storage.signUpload(key, "image/jpeg", 4)).url;
    now += 15 * 60_000 - 1;
    expect((await download(app, get)).status).toBe(200);
    now += 1;
    forbidden(await request(app).get(get));
    forbidden(await request(app).put(up).send(Buffer.from("zzzz")));
    expect(await readFile(path.join(root, key))).toEqual(Buffer.from("abcd"));
  });

  it("refuses a bad key in every operation and on the route, and writes nothing", async () => {
    const { storage, app } = await setup();
    const id = randomUUID();
    const bad = [
      "",
      `${company}/incoming/..`,
      `${company}/incoming/../../x`,
      `../incoming/${id}`,
      `/${company}/incoming/${id}`,
      `C:/${company}/incoming/${id}`,
      `C:${company}/incoming/${id}`,
      `${company}\\incoming\\${id}`,
      `${company}/incoming/..\\..\\${id}`,
      `${company}/incoming/${id}.`,
      `${company}/incoming/${id} `,
      `${company}/incoming/${id}\n`,
      `${company}/incoming/${id}:stream`,
      `${company}/incoming/${id}/x`,
      `${company}/incoming/CON`,
      `${company}/incoming/nul`,
      `${company}/other/${id}`,
      `${company}/incoming/${id.toUpperCase()}`,
      `${company.toUpperCase()}/incoming/${id}`,
      `${company}/incoming/${id}.part`,
    ];
    for (const key of bad) {
      await expect(storage.signUpload(key, "image/jpeg", 4), key).rejects.toThrow("File storage:");
      await expect(storage.signDownload(key, "image/jpeg"), key).rejects.toThrow("File storage:");
      await expect(storage.copy(key, final()), key).rejects.toThrow("the key is not in the accepted form");
      await expect(storage.copy(incoming(), key), key).rejects.toThrow("the key is not in the accepted form");
      await expect(storage.inspect(key), key).rejects.toThrow("the key is not in the accepted form");
      await expect(storage.delete(key), key).rejects.toThrow("the key is not in the accepted form");
    }
    // Signed correctly, so only the key's form refuses them.
    const signer = createUrlSigner(() => now);
    const encoded = [
      `${company}/incoming/%2e%2e`,
      `${company}%5cincoming%5c${id}`,
      `${company}%2Fincoming%2F${id}`,
      `${company}/incoming/%E0%A4%A`,
      `${company}/incoming/${id}::$DATA`,
    ];
    for (const key of [...bad, ...encoded]) {
      const url = signer.sign("GET", key, "image/jpeg").url.slice("/files-local".length);
      expect(signer.verify("GET", url), key).toBeNull();
    }
    const good = signer.sign("GET", final(), "image/jpeg").url.slice("/files-local".length);
    expect(signer.verify("GET", good)).not.toBeNull();
    const query = good.split("?")[1]!;
    for (const key of encoded) forbidden(await request(app).get(`/files-local/${key}?${query}`));
    expect(existsSync(path.join(base, "data"))).toBe(false);
  });

  it("signs uploads for incoming keys, the three types and 1 byte to 10 MiB only", async () => {
    const storage = testStorage();
    await expect(storage.signUpload(final(), "image/jpeg", 4)).rejects.toThrow("incoming key only");
    for (const type of ["text/html", "image/svg+xml", "toString", "", "image/jpeg\n"]) {
      await expect(storage.signUpload(incoming(), type as never, 4)).rejects.toThrow("content type");
      await expect(storage.signDownload(final(), type as never)).rejects.toThrow("content type");
    }
    for (const size of [0, -1, 1.5, Number.NaN, TEN_MIB + 1, "4" as never]) {
      await expect(storage.signUpload(incoming(), "image/png", size)).rejects.toThrow("size");
    }
    await expect(storage.signUpload(incoming(), "image/png", TEN_MIB)).resolves.toBeDefined();
  });
});

describe("uploads", () => {
  it("stores exactly 10 MiB, and a JSON content type as bytes", async () => {
    const { storage, app, put } = await setup();
    const key = incoming();
    const body = randomBytes(TEN_MIB);
    expect((await put(key, body)).status).toBe(204);
    expect((await readFile(path.join(root, key))).equals(body)).toBe(true);

    const json = incoming();
    const text = "{not json";
    const { url } = await storage.signUpload(json, "image/png", text.length);
    expect((await request(app).put(url).set("Content-Type", "application/json").send(text)).status).toBe(204);
    expect(await readFile(path.join(root, json), "utf8")).toBe(text);
  });

  it("refuses a Content-Length that differs from the signed size before reading", async () => {
    const { storage, app, listen } = await setup();
    const { url } = await storage.signUpload(incoming(), "image/jpeg", 4);
    const port = await listen();
    for (const [declared, status] of [[5, 413], [3, 400]] as const) {
      const { sent, answer } = open(port, url, { "Content-Length": declared });
      sent.write("ab"); // never ended: the answer does not wait for the body
      const response = await answer;
      expect([response.statusCode, response.headers.connection]).toEqual([status, "close"]);
      sent.destroy();
    }
    expect((await request(app).put(url)).status).toBe(400);
    expect(existsSync(path.join(base, "data"))).toBe(false);
  });

  it("keeps the connection of an upload it accepts", async () => {
    const { storage, listen } = await setup();
    const { url } = await storage.signUpload(incoming(), "image/jpeg", 4);
    const { sent, answer } = open(await listen(), url, { "Content-Length": 4 });
    sent.end("abcd");
    const response = await answer;
    expect([response.statusCode, response.headers.connection]).toEqual([204, "keep-alive"]);
  });

  it("answers a refused upload at once, though its body never ends", async () => {
    const { listen } = await setup();
    const { sent, answer } = open(await listen(), `/files-local/${incoming()}?e=1&t=image%2Fjpeg&s=4&sig=${"0".repeat(64)}`);
    sent.write("abcd");
    const response = await answer;
    expect([response.statusCode, response.headers.connection]).toEqual([403, "close"]);
    sent.destroy();
  });

  it("takes an upload that began before its URL expired and ended after", async () => {
    const { storage, listen } = await setup();
    const key = incoming();
    const { url } = await storage.signUpload(key, "image/jpeg", 8);
    const { sent, answer } = open(await listen(), url, { "Content-Length": 8 });
    sent.write("abcd");
    await waitFor(() => filesUnder(root).length === 1);
    now += 60 * 60_000;
    sent.end("efgh");
    expect((await answer).statusCode).toBe(204);
    expect(await readFile(path.join(root, key), "utf8")).toBe("abcdefgh");
  });

  it("retries a rename Windows refuses for a moment, and gives up with no part left", async () => {
    const { put } = await setup();
    const key = incoming();
    renameFaults.push("EPERM", "EACCES", "EBUSY");
    expect((await put(key, Buffer.from("abcd"))).status).toBe(204);
    expect(renameFaults).toEqual([]);

    renameFaults.push(...Array<string>(100).fill("EPERM"));
    const failed = await put(incoming(), Buffer.from("abcd"));
    expect(failed.status).toBe(500);
    expect(filesUnder(root)).toEqual([key]);

    renameFaults.length = 0;
    renameFaults.push("ENOSPC");
    expect((await put(incoming(), Buffer.from("abcd"))).status).toBe(500);
    expect(renameFaults).toEqual([]);
  });

  it("refuses a Content-Encoding other than identity", async () => {
    const { storage, app } = await setup();
    const { url } = await storage.signUpload(incoming(), "image/jpeg", 4);
    const response = await request(app).put(url).set("Content-Encoding", "gzip").send(Buffer.from("abcd"));
    expect([response.status, response.body.error.code]).toEqual([415, "UNSUPPORTED_MEDIA_TYPE"]);
    expect(filesUnder(root)).toEqual([]);
    expect((await request(app).put(url).set("Content-Encoding", "identity").send(Buffer.from("abcd"))).status).toBe(204);
  });

  it.each([4, TEN_MIB])(
    "answers 413 as soon as a chunked body passes %i bytes, without waiting for its end",
    async (size) => {
      const { storage, listen } = await setup();
      const key = incoming();
      const { url } = await storage.signUpload(key, "image/jpeg", size);
      const { sent, answer } = open(await listen(), url);
      sent.write(Buffer.alloc(size + 1)); // never ended
      const response = await answer;
      expect([response.statusCode, response.headers.connection]).toEqual([413, "close"]);
      expect(JSON.parse(response.text).error.code).toBe("PAYLOAD_TOO_LARGE");
      expect(filesUnder(root)).toEqual([]);
      sent.destroy();
    },
  );

  it("refuses a chunked body that ends short, and keeps what was there", async () => {
    const { storage, listen, put } = await setup();
    const key = incoming();
    await put(key, Buffer.from("kept"));
    const { url } = await storage.signUpload(key, "image/jpeg", 8);
    const { sent, answer } = open(await listen(), url);
    sent.end(Buffer.from("abc"));
    sent.on("error", () => undefined);
    expect((await answer).statusCode).toBe(400);
    expect(filesUnder(root)).toEqual([key]);
    expect(await readFile(path.join(root, key), "utf8")).toBe("kept");
  });

  it("writes beside the target and removes the part when the connection breaks", async () => {
    const { storage, listen } = await setup();
    const key = incoming();
    const { url } = await storage.signUpload(key, "image/jpeg", 1000);
    const { sent, answer } = open(await listen(), url, { "Content-Length": 1000 });
    answer.catch(() => undefined);
    sent.write(Buffer.alloc(400));
    await waitFor(() => filesUnder(root).length === 1);
    expect(filesUnder(root)[0]).toMatch(new RegExp(`^${key}\\.[0-9a-f]{16}\\.part$`));
    sent.destroy();
    await waitFor(() => filesUnder(root).length === 0);
    expect(lines.filter((line) => line.includes('"level":"ERROR"'))).toEqual([]);
  });

  it("retries the last step of a copy too, and gives up with no part left", async () => {
    const { storage, put } = await setup();
    const from = incoming();
    const to = final();
    await put(from, Buffer.from("abcd"));
    renameFaults.push("EPERM", "EACCES", "EBUSY");
    expect(await storage.copy(from, to)).toBe(true);
    expect(renameFaults).toEqual([]);

    renameFaults.push(...Array<string>(100).fill("EPERM"));
    await expect(storage.copy(from, final())).rejects.toThrow("File storage: the operation failed (EPERM)");
    expect(filesUnder(root).sort()).toEqual([from, to].sort());
  });

  it("ends several uploads to one key, all at once, with one whole file", async () => {
    const { storage, listen } = await setup();
    const port = await listen();
    for (let round = 0; round < 5; round += 1) {
      const key = incoming();
      const bodies = [..."abcdefgh"].map((letter) => Buffer.alloc(200_000, letter));
      const { url } = await storage.signUpload(key, "image/jpeg", 200_000);
      const uploads = bodies.map(() => open(port, url, { "Content-Length": 200_000 }));
      uploads.forEach(({ sent }, i) => sent.write(bodies[i]!.subarray(0, 100_000)));
      uploads.forEach(({ sent }, i) => sent.end(bodies[i]!.subarray(100_000)));
      expect((await Promise.all(uploads.map(async (u) => (await u.answer).statusCode)))).toEqual(bodies.map(() => 204));
      const stored = await readFile(path.join(root, key));
      expect(bodies.some((body) => body.equals(stored))).toBe(true);
    }
    expect(filesUnder(root).filter((name) => name.endsWith(".part"))).toEqual([]);
  });
});

describe("copy, inspect, delete and download", () => {
  it("copies, reads the start and the size, and deletes, also of nothing", async () => {
    const { storage, app, put } = await setup();
    const from = incoming();
    const to = final();
    expect(await storage.copy(from, to)).toBe(false);
    expect(await storage.inspect(from)).toBeNull();
    await expect(storage.delete(from)).resolves.toBeUndefined();
    const missing = await request(app).get((await storage.signDownload(to, "image/png")).url);
    expect([missing.status, missing.body.error.code]).toEqual([404, "NOT_FOUND"]);
    expect(existsSync(path.join(base, "data"))).toBe(false);

    const body = Buffer.from("0123456789abcdefghij");
    await put(from, body);
    expect(await storage.copy(from, to)).toBe(true);
    expect(await storage.inspect(to)).toEqual({ byteSize: 20, head: Buffer.from("0123456789abcdef") });
    await put(from, Buffer.from("xy"));
    expect(await readFile(path.join(root, to))).toEqual(body); // a later upload replaces the incoming object only
    expect(await storage.inspect(from)).toEqual({ byteSize: 2, head: Buffer.from("xy") });

    await storage.delete(to);
    expect(await storage.inspect(to)).toBeNull();
    await expect(storage.delete(to)).resolves.toBeUndefined();
    expect(filesUnder(root)).toEqual([from]);
  });

  /** A JPEG of one component, with a comment and bytes after its end. */
  const photo = Buffer.from(
    "ffd8" + "fffe0008534543524554" + "ffc0000b080008000801011100" + "ffda0008010100003f00" + "12ff0034" + "ffd9" + "534543524554",
    "hex",
  );

  it("(PA6a-10) copies a picture without its metadata, once, and leaves the source as it was", async () => {
    const { storage, put } = await setup();
    const [from, to] = [incoming(), final()];
    expect(await storage.copyWithoutMetadata(from, to, "image/jpeg")).toBe(false);
    expect(existsSync(path.join(base, "data"))).toBe(false);

    await put(from, photo);
    expect(await storage.copyWithoutMetadata(from, to, "image/jpeg")).toBe(true);
    const copy = await readFile(path.join(root, to));
    expect(copy.includes("SECRET")).toBe(false);
    expect(copy.length).toBeGreaterThan(30);
    expect(await readFile(path.join(root, from))).toEqual(photo);
    // Written once: neither the copy nor any other object is written over.
    await expect(storage.copyWithoutMetadata(from, to, "image/jpeg")).rejects.toThrow("there is an object");
    for (const target of [from, incoming()]) {
      await expect(storage.copyWithoutMetadata(from, target, "image/jpeg")).rejects.toThrow("accepted form");
    }
    expect(await readFile(path.join(root, to))).toEqual(copy);
    expect(filesUnder(root).sort()).toEqual([from, to].sort());
  });

  it("(PA6a-10) copies between keys of one company only", async () => {
    const { storage, put } = await setup();
    const from = incoming();
    await put(from, photo);
    const theirs = `${randomUUID()}/files/${randomUUID()}`;
    await expect(storage.copy(from, theirs)).rejects.toThrow("two companies");
    await expect(storage.copyWithoutMetadata(from, theirs, "image/jpeg")).rejects.toThrow("two companies");
    await expect(storage.copy(theirs, final())).rejects.toThrow("two companies");
    expect(filesUnder(root)).toEqual([from]);
  });

  it("(PA6a-10) lets one of several copies made at once take a key, and replaces nothing", async () => {
    const { storage, put } = await setup();
    const [from, to] = [incoming(), final()];
    await put(from, photo);
    const outcomes = await Promise.allSettled([
      storage.copy(from, to),
      storage.copyWithoutMetadata(from, to, "image/jpeg"),
      storage.copy(from, to),
      storage.copy(from, to),
    ]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") expect(String(outcome.reason)).toContain("there is an object");
    }
    const first = await readFile(path.join(root, to));
    await put(from, Buffer.from("other"));
    await expect(storage.copy(from, to)).rejects.toThrow("there is an object");
    expect(await readFile(path.join(root, to))).toEqual(first);
    expect(filesUnder(root).sort()).toEqual([from, to].sort());
  });

  it("(PA6a-10) leaves nothing where a picture is refused or the write fails", async () => {
    const { storage, put } = await setup();
    const from = incoming();
    await put(from, photo);
    for (const type of ["image/png", "application/pdf"] as const) {
      await expect(storage.copyWithoutMetadata(from, final(), type)).rejects.toBeInstanceOf(UnreadablePictureError);
    }
    renameFaults.push("EIO");
    await expect(storage.copyWithoutMetadata(from, final(), "image/jpeg")).rejects.toThrow("the operation failed (EIO)");
    // Larger than an upload may be: put there by hand, and refused without being read.
    const large = final();
    await mkdir(path.dirname(path.join(root, large)), { recursive: true });
    await writeFile(path.join(root, large), Buffer.concat([photo, Buffer.alloc(TEN_MIB)]));
    await expect(storage.copyWithoutMetadata(large, final(), "image/jpeg")).rejects.toBeInstanceOf(UnreadablePictureError);
    expect(filesUnder(root).sort()).toEqual([from, large].sort());
    // A refusal or a failure does not hold up the next picture.
    expect(await storage.copyWithoutMetadata(from, final(), "image/jpeg")).toBe(true);
  });

  it("(PA6a-10) removes metadata from one picture at a time", async () => {
    const { storage, put } = await setup();
    const from = incoming();
    await put(from, photo);
    const steps: string[] = [];
    const real = pictures.withoutMetadata;
    vi.spyOn(pictures, "withoutMetadata").mockImplementation(async (input, type) => {
      steps.push("in");
      await new Promise((resolve) => setTimeout(resolve, 20));
      steps.push("out");
      return real(input, type);
    });
    await Promise.all([1, 2, 3].map(() => storage.copyWithoutMetadata(from, final(), "image/jpeg")));
    expect(steps).toEqual(["in", "out", "in", "out", "in", "out"]);
  });

  it("(PA6a-10) signs a download for less than the usual life, never for more", async () => {
    const { storage, app, put } = await setup();
    const from = incoming();
    await put(from, photo);
    const signed = await storage.signDownload(from, "image/jpeg", PORTAL_URL_LIFETIME_SECONDS);
    expect(signed.expiresAt.getTime()).toBe(now + 60_000);
    expect((await storage.signDownload(from, "image/jpeg")).expiresAt.getTime()).toBe(now + 15 * 60_000);
    now += 59_999;
    expect((await request(app).get(signed.url)).status).toBe(200);
    now += 1;
    expect((await request(app).get(signed.url)).status).toBe(403);
    for (const life of [0, -1, 1.5, 901, Number.NaN]) {
      await expect(storage.signDownload(from, "image/jpeg", life)).rejects.toThrow("the link's life");
    }
  });

  /** The route behind a step of the test's own, on a server, with the errors it passes on. */
  async function routeAfter(storage: PlatformFileStorage, before: express.RequestHandler) {
    const errors: unknown[] = [];
    const app = express();
    app.use("/files-local", before, storage.route, ((error, _req, res, _next) => {
      errors.push(error);
      res.end();
    }) as express.ErrorRequestHandler);
    const server = createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    return { errors, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
  }

  /** Every handle the adapter reads from, to see that each is closed again. */
  async function watchHandles(failRead?: string) {
    const probe = await openFile(path.join(base, "probe"), "w");
    const prototype = Object.getPrototypeOf(probe) as { createReadStream: (...args: unknown[]) => unknown; read: () => unknown };
    await probe.close();
    const handles: { fd: number }[] = [];
    const original = prototype.createReadStream;
    vi.spyOn(prototype, "createReadStream").mockImplementation(function (this: { fd: number }, ...args: unknown[]) {
      handles.push(this);
      return original.apply(this, args);
    });
    if (failRead !== undefined) {
      vi.spyOn(prototype, "read").mockImplementation(async () => {
        throw Object.assign(new Error(`${failRead}: ${root}`), { code: failRead });
      });
    }
    return handles;
  }

  it("closes the handle of a download whose client left before it began", async () => {
    const { storage, put } = await setup();
    const key = incoming();
    await put(key, Buffer.from("abcd"));
    const { errors, origin } = await routeAfter(storage, (_req, res, next) => {
      res.destroy();
      next();
    });
    const handles = await watchHandles();
    await expect(fetch(origin + (await storage.signDownload(key, "image/jpeg")).url)).rejects.toThrow();
    await waitFor(() => errors.length === 1 && handles.length === 1 && handles[0]!.fd === -1);
    expect(errors[0]).toMatchObject({ name: "ClientGoneError" });
  });

  it("passes on a disk read error as its own, and closes the handle", async () => {
    const { storage, put } = await setup();
    const key = incoming();
    await put(key, Buffer.from("abcd"));
    const { errors, origin } = await routeAfter(storage, (_req, _res, next) => next());
    const handles = await watchHandles("EIO");
    await fetch(origin + (await storage.signDownload(key, "image/jpeg")).url)
      .then((response) => response.arrayBuffer())
      .catch(() => undefined);
    await waitFor(() => errors.length === 1 && handles[0]!.fd === -1);
    expect(errors[0]).toMatchObject({ name: "FileStorageError", message: "File storage: the object could not be read (EIO)" });
    expect((errors[0] as Error).cause).toBeUndefined();
  });

  it("sends no CORS header, to a preflight either", async () => {
    const { storage, app, put } = await setup();
    const key = incoming();
    await put(key, Buffer.from("abcd"));
    const get = (await storage.signDownload(key, "image/jpeg")).url;
    const responses = [
      await download(app, get).set("Origin", "https://elsewhere.example"),
      await request(app).options(get).set("Origin", "https://elsewhere.example").set("Access-Control-Request-Method", "PUT"),
    ];
    expect(responses.map((r) => r.status)).toEqual([200, 403]);
    for (const response of responses) {
      expect(Object.keys(response.headers).filter((name) => name.startsWith("access-control-"))).toEqual([]);
    }
  });

  it("builds a key of each kind, and refuses a part that is no lower-case UUID", () => {
    const id = randomUUID();
    expect(incomingFileKey(company, id)).toBe(`${company}/incoming/${id}`);
    expect(storedFileKey(company, id)).toBe(`${company}/files/${id}`);
    for (const part of ["..", "x", id.toUpperCase(), `${id}/x`]) {
      expect(() => incomingFileKey(company, part)).toThrow("File storage:");
      expect(() => storedFileKey(part, id)).toThrow("File storage:");
    }
    expect(MAX_FILE_BYTES).toBe(TEN_MIB);
  });

  it("refuses a folder or a target that is a junction to elsewhere", async () => {
    const { storage, app } = await setup();
    const outside = path.join(base, "outside");
    const id = randomUUID();
    await mkdir(path.join(outside, "incoming"), { recursive: true });
    await writeFile(path.join(outside, id), "secret");
    await writeFile(path.join(outside, "incoming", id), "secret");
    const before = filesUnder(outside).sort();

    const linkedCompany = randomUUID();
    const linkedArea = randomUUID();
    const linkedTarget = randomUUID();
    await mkdir(path.join(root, linkedArea), { recursive: true });
    await mkdir(path.join(root, linkedTarget, "incoming"), { recursive: true });
    await symlink(outside, path.join(root, linkedCompany), "junction");
    await symlink(outside, path.join(root, linkedArea, "incoming"), "junction");
    await symlink(outside, path.join(root, linkedTarget, "incoming", id), "junction");
    const good = incoming();
    await mkdir(path.join(root, company, "incoming"), { recursive: true });
    await writeFile(path.join(root, good), "mine");

    // A source of the same company, where the company itself is a real folder.
    const beside = async (of: string) => {
      const source = `${of}/files/${randomUUID()}`;
      await mkdir(path.join(root, of, "files"), { recursive: true });
      await writeFile(path.join(root, source), "mine");
      return source;
    };
    const sources = new Map<string, string>([[linkedArea, await beside(linkedArea)], [linkedTarget, await beside(linkedTarget)]]);

    for (const key of [`${linkedCompany}/incoming/${id}`, `${linkedArea}/incoming/${id}`, `${linkedTarget}/incoming/${id}`]) {
      await expect(storage.inspect(key)).rejects.toThrow("File storage:");
      await expect(storage.delete(key)).rejects.toThrow("File storage:");
      await expect(storage.copy(key, final())).rejects.toThrow("File storage:");
      const from = sources.get(key.slice(0, key.indexOf("/")));
      if (from !== undefined) await expect(storage.copy(from, key)).rejects.toThrow(/plain folder|regular file/);
      const down = await request(app).get((await storage.signDownload(key, "image/png")).url);
      expect(down.status).toBe(500);
      const up = await request(app).put((await storage.signUpload(key, "image/png", 4)).url).send(Buffer.from("zzzz"));
      expect(up.status).toBe(500);
    }
    // Under the linked company there is a `files` folder to be made: it must not be, outside.
    await expect(storage.copy(`${linkedCompany}/incoming/${id}`, `${linkedCompany}/files/${randomUUID()}`)).rejects.toThrow(
      "File storage:",
    );
    expect(filesUnder(outside).sort()).toEqual(before);
    expect(existsSync(path.join(outside, "files"))).toBe(false);
    expect(await readFile(path.join(outside, "incoming", id), "utf8")).toBe("secret");
  });

  it("puts no path in an error or a log line, and no signature or query in any", async () => {
    const { storage, app, put } = await setup();
    const key = incoming();
    await put(key, Buffer.from("abcd"));
    const get = (await storage.signDownload(key, "image/jpeg")).url;
    await download(app, get);
    await request(app).get(`${get}&x=1`);
    await request(app).get(`/FILES-LOCAL/${get.slice("/files-local/".length)}`);

    // A file where a company folder should be: the file system fails, and its message names paths.
    const broken = randomUUID();
    await writeFile(path.join(root, broken), "x");
    const failing = `${broken}/incoming/${randomUUID()}`;
    const error = await storage.inspect(failing).then(() => null, (e: Error) => e);
    expect(error?.message).toMatch(/^File storage: /);
    expect(error?.cause).toBeUndefined();
    expect(String(error?.stack)).not.toContain(base);
    expect(String(error?.message)).not.toContain(broken);
    const response = await request(app).put((await storage.signUpload(failing, "image/jpeg", 4)).url).send("abcd");
    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain(broken);

    const logged = lines.join("");
    expect(logged).toContain("Request failed");
    for (const secret of [/sig=([0-9a-f]{64})/.exec(get)![1]!, "?e=", "sig=", key, broken, path.basename(base)]) {
      expect(logged, secret).not.toContain(secret);
    }
    expect(lines.filter((line) => line.includes('"message":"request"'))).toEqual([]);
  });
});

describe("wiring", () => {
  const moduleWith = (seen: ModuleDeps[]) => ({
    name: "probe",
    apiRouters: {
      "/probe": (deps: ModuleDeps) => {
        seen.push(deps);
        return (() => undefined) as never;
      },
    },
  });
  const build = (options: Partial<Parameters<typeof buildRegistries>[0]> = {}) =>
    buildRegistries({ modules: [stubTenantModule()], process: "api", pool: db, logger: logger(), nodeEnv: "test", ...options });

  const operations = (storage: Pick<PlatformFileStorage, "signUpload" | "signDownload" | "copy" | "copyWithoutMetadata" | "inspect" | "delete">) => [
    storage.signUpload(incoming(), "image/png", 4),
    storage.signDownload(final(), "image/png"),
    storage.copy(incoming(), final()),
    storage.copyWithoutMetadata(incoming(), final(), "image/jpeg"),
    storage.inspect(final()),
    storage.delete(final()),
  ];

  it("gives modules the registries' own instance", () => {
    const seen: ModuleDeps[] = [];
    const given = testStorage();
    const registries = build({ modules: [stubTenantModule(), moduleWith(seen)], fileStorage: given });
    expect(registries.fileStorage).toBe(given);
    expect(seen[0]!.fileStorage).toBe(registries.fileStorage);
    const made = build({ modules: [stubTenantModule(), moduleWith(seen)] });
    expect(seen[1]!.fileStorage).toBe(made.fileStorage);
  });

  it("keeps files under .data/files of the working folder, made on the first write only", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(base);
    const registries = build();
    const app = createApiApp({
      config: fullConfig(),
      logger: logger(),
      db,
      auth: await importAuthKeys(fullConfig()),
      registries: withoutStatusLookup(registries),
    });
    const key = incoming();
    const { url } = await registries.fileStorage.signUpload(key, "image/png", 4);
    expect(await registries.fileStorage.inspect(key)).toBeNull();
    await registries.fileStorage.delete(key);
    expect(existsSync(path.join(base, ".data"))).toBe(false);
    expect((await request(app).put(url).send(Buffer.from("abcd"))).status).toBe(204);
    expect(filesUnder(path.join(base, ".data", "files"))).toEqual([key]);
  });

  it("in production refuses every operation and request with 503 and makes no folder", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(base);
    const registries = build({ nodeEnv: "production" });
    for (const operation of operations(registries.fileStorage)) {
      await expect(operation).rejects.toMatchObject({ status: 503, code: "FILES_UNAVAILABLE" });
    }
    const config = fullConfig();
    const app = createApiApp({
      config,
      logger: logger(),
      db,
      auth: await importAuthKeys(config),
      registries: withoutStatusLookup(registries),
    });
    for (const response of [
      await request(app).get("/files-local/anything?sig=1"),
      await request(app).put(`/files-local/${incoming()}`).send("abcd"),
      await request(app).get("/files-local"),
    ]) {
      expect([response.status, response.body.error.code]).toEqual([503, "FILES_UNAVAILABLE"]);
    }
    expect(readdirSync(base)).toEqual([]);
  });

  it.each(["worker", "script"] as const)("gives a %s the refusing adapter, whatever is passed", async (kind) => {
    const seen: ModuleDeps[] = [];
    const registries = build({ process: kind, fileStorage: testStorage() });
    for (const operation of operations(registries.fileStorage)) {
      await expect(operation).rejects.toMatchObject({ code: "FILES_UNAVAILABLE" });
    }
    if (kind === "worker") {
      const worker = build({ process: kind, modules: [stubTenantModule(), { name: "probe", subscribers: (deps) => (seen.push(deps), []) }] });
      expect(seen[0]!.fileStorage).toBe(worker.fileStorage);
      for (const operation of operations(seen[0]!.fileStorage as PlatformFileStorage)) {
        await expect(operation).rejects.toMatchObject({ code: "FILES_UNAVAILABLE" });
      }
    }
    expect(existsSync(path.join(base, "data"))).toBe(false);
  });

  it("createApiApp passes its fileStorage on only when it builds the registries, and refuses both", async () => {
    const config = fullConfig();
    const auth = await importAuthKeys(config);
    const fileStorage = testStorage();
    expect(() => createApiApp({ config, logger: logger(), db, auth, registries: build(), fileStorage })).toThrow(
      "buildRegistries",
    );
    const seen: ModuleDeps[] = [];
    createApiApp({ config, logger: logger(), db, auth, modules: [stubTenantModule(), moduleWith(seen)], fileStorage });
    expect(seen[0]!.fileStorage).toBe(fileStorage);
  });

  it("a path under /files-local that is no URL never reaches what is mounted after the app", async () => {
    const { app } = await setup();
    app.use((_req, res) => void res.status(200).send("index.html"));
    for (const url of ["/files-local", "/files-local/", "/files-local/x", "/Files-Local/x"]) {
      forbidden(await request(app).get(url));
    }
    expect((await request(app).get("/elsewhere")).text).toBe("index.html");
  });

  it("in frontend-only mode answers as /api does", async () => {
    const config = loadApiConfig({ NODE_ENV: "development" }, { appDir: os.tmpdir() });
    const app = createApiApp({ config, logger: logger() });
    const response = await request(app).get("/files-local/x");
    expect([response.status, response.body.error.code]).toEqual([503, "BACKEND_NOT_CONFIGURED"]);
  });
});
