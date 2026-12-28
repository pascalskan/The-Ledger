import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest, type ClientRequest, type IncomingMessage, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import type { Express } from "express";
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
import { createUrlSigner } from "./signed-url";

// Phase 4 spec §6.5: the signed local URLs, the /files-local route, the disk adapter and the wiring.

const TEN_MIB = 10 * 1024 * 1024;
const company = randomUUID();
const incoming = () => `${company}/incoming/${randomUUID()}`;
const final = () => `${company}/files/${randomUUID()}`;

let base: string;
let root: string;
let now: number;
let lines: string[];
let servers: Server[];

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "ledger-files-"));
  root = path.join(base, "data", "files");
  now = 1_800_000_000_000;
  lines = [];
  servers = [];
});

afterEach(async () => {
  vi.restoreAllMocks();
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

/** A raw request the test writes and ends as it likes. */
function open(port: number, url: string, headers: Record<string, string | number> = {}) {
  let sent!: ClientRequest;
  const answer = new Promise<IncomingMessage & { text: string }>((resolve, reject) => {
    sent = httpRequest({ port, host: "127.0.0.1", method: "PUT", path: url, headers, agent: false }, (res) => {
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
  if (response.body?.error !== undefined) expect(response.body.error.code).toBe("FORBIDDEN");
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
    const query = (await storage.signDownload(final(), "image/jpeg")).url.split("?")[1]!;
    for (const key of [
      `${company}/incoming/%2e%2e`,
      `${company}%5cincoming%5c${id}`,
      `${company}%2Fincoming%2F${id}`,
      `${company}/incoming/%E0%A4%A`,
      `${company}/incoming/${id}::$DATA`,
      `${company}/incoming/${id}.`,
    ]) {
      forbidden(await request(app).get(`/files-local/${key}?${query}`));
    }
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
    const { storage, app } = await setup();
    const { url } = await storage.signUpload(incoming(), "image/jpeg", 4);
    const over = await request(app).put(url).send(Buffer.from("abcde"));
    expect([over.status, over.body.error.code, over.headers.connection]).toEqual([413, "PAYLOAD_TOO_LARGE", "close"]);
    const under = await request(app).put(url).send(Buffer.from("abc"));
    expect([under.status, under.headers.connection]).toEqual([400, "close"]);
    expect((await request(app).put(url)).status).toBe(400);
    expect(existsSync(path.join(base, "data"))).toBe(false);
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

  it("ends two uploads to one key with one whole file", async () => {
    const { storage, listen } = await setup();
    const port = await listen();
    for (let round = 0; round < 5; round += 1) {
      const key = incoming();
      const bodies = [Buffer.alloc(200_000, "a"), Buffer.alloc(200_000, "b")];
      const { url } = await storage.signUpload(key, "image/jpeg", 200_000);
      const uploads = bodies.map(() => open(port, url, { "Content-Length": 200_000 }));
      uploads.forEach(({ sent }, i) => sent.write(bodies[i]!.subarray(0, 100_000)));
      uploads.forEach(({ sent }, i) => sent.end(bodies[i]!.subarray(100_000)));
      expect((await Promise.all(uploads.map(async (u) => (await u.answer).statusCode)))).toEqual([204, 204]);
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

    for (const key of [`${linkedCompany}/incoming/${id}`, `${linkedArea}/incoming/${id}`, `${linkedTarget}/incoming/${id}`]) {
      await expect(storage.inspect(key)).rejects.toThrow("File storage:");
      await expect(storage.delete(key)).rejects.toThrow("File storage:");
      await expect(storage.copy(key, final())).rejects.toThrow("File storage:");
      await expect(storage.copy(good, key)).rejects.toThrow("File storage:");
      const down = await request(app).get((await storage.signDownload(key, "image/png")).url);
      expect(down.status).toBe(500);
      const up = await request(app).put((await storage.signUpload(key, "image/png", 4)).url).send(Buffer.from("zzzz"));
      expect(up.status).toBe(500);
    }
    // Under the linked company there is a `files` folder to be made: it must not be, outside.
    await expect(storage.copy(good, `${linkedCompany}/files/${randomUUID()}`)).rejects.toThrow("File storage:");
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

  const operations = (storage: Pick<PlatformFileStorage, "signUpload" | "signDownload" | "copy" | "inspect" | "delete">) => [
    storage.signUpload(incoming(), "image/png", 4),
    storage.signDownload(final(), "image/png"),
    storage.copy(incoming(), final()),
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
