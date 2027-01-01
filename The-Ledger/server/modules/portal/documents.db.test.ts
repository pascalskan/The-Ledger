import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildRegistries,
  createApiApp,
  createLogger,
  createTestFileStorage,
  createTestPools,
  importAuthKeys,
  loadApiConfig,
  noProviderEmailTransport,
  readTestDatabaseInputs,
  seedCompanies,
  signPlatformToken,
  signPortalToken,
  type AuthKeys,
  type FileStorage,
  type TestPools,
} from "../../platform/testing/index";
import { incomingFileKey, storedFileKey } from "../../platform";
import { statementsDuring } from "../../scripts/tenant-statement-spy";
import { createIdentityModule } from "../identity";
import { operationalModule } from "../operational";
import { createReviewCentreModule, type UsageCatalogue } from "../review_centre";
import { tenantModule } from "../tenant";
import { createPortalModule } from "./index";

// UC6a-08 and UC6a-12 for documents (Phase 6a spec §3.3, §4.4, §4.5) through the real routes,
// database, port and file store. Pictures are built by hand, with something planted wherever it
// could be carried. Reports are seeded and decided as the owner.

const usageCatalogue: UsageCatalogue = {
  resolveStock: async () => [],
  resolveAssets: async () => [],
  describeUsage: async () => ({ stock: [], assets: [] }),
  suggestStockLocations: async () => [],
  judgeNamedLocations: async () => null,
};

// --- pictures ---

const bytes = (...parts: (Buffer | string | number[])[]) =>
  Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))));
const u16 = (n: number) => [n >> 8, n & 255];
const seg = (marker: number, ...data: (Buffer | string | number[])[]) => {
  const body = bytes(...data);
  return bytes([0xff, marker], u16(body.length + 2), body);
};
const PHOTO = bytes(
  [0xff, 0xd8],
  seg(0xe0, "JFIF\0", [1, 1, 1], u16(300), u16(300), [0, 0], "SECRET-thumbnail"),
  seg(0xe1, "http://ns.adobe.com/xap/1.0/\0<x>SECRET-xmp GPS 51.5N</x>"),
  seg(0xfe, "SECRET-comment"),
  seg(0xdb, [0], Array<number>(64).fill(7)),
  seg(0xc0, [8], u16(8), u16(8), [1], [1, 0x11, 0]),
  seg(0xc4, [0x00, 1, ...Array<number>(15).fill(0), 0]),
  seg(0xda, [1], [1, 0], [0, 63, 0]),
  [0x12, 0x34],
  [0xff, 0xd9],
  "SECRET-motion-video",
);
const chunk = (type: string, data: Buffer | string | number[] = []) => {
  const body = bytes(type, data);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(body.length - 4, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), out.length - 4);
  return out;
};
const PNG = bytes(
  [0x89], "PNG\r\n", [0x1a, 0x0a],
  chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]),
  chunk("tEXt", "Comment\0SECRET-png"),
  chunk("IDAT", deflateSync(Buffer.from([0, 0]))),
  chunk("IEND"),
);
const BROKEN = bytes([0xff, 0xd8, 0xff, 0xe0, 0x00], "not a picture at all");

// --- the application ---

let pools: TestPools;
let auth: AuthKeys;
let app: ReturnType<typeof createApiApp>;
let root: string;
let disk: FileStorage;
/** What a test lets happen between a picture's copy and the unit that names it. */
let afterCopy: () => Promise<unknown> = async () => {};
/** The store refuses to delete. */
let deleteFails = false;
const logged: string[] = [];
const copies: string[] = [];
/** Every key the store was asked to write a copy to. */
const copied: string[] = [];
/** What a test lets happen between the taking of an uploaded file and the check of what was taken. */
let afterTaken: () => Promise<unknown> = async () => {};
/** The store says a stripped picture came out over the limit. */
let stripsLarge = false;
const removed: string[] = [];
const sent: unknown[][] = [];
let stopRecording: (() => void) | undefined;
let recording: Promise<unknown>;

beforeAll(async () => {
  pools = createTestPools();
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = loadApiConfig(
    {
      NODE_ENV: "test",
      LEDGER_APP_DATABASE_URL: readTestDatabaseInputs().appTestUrl,
      JWT_PRIVATE_KEY: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      JWT_PUBLIC_KEY: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
      PORTAL_JWT_SECRET: randomBytes(48).toString("base64"),
      APP_ORIGIN: "http://localhost:5000",
      TWO_FACTOR_KEYS: `k1:${randomBytes(32).toString("base64")}`,
    },
    { appDir: os.tmpdir() },
  );
  if (config.mode !== "full") throw new Error("the API tests need full mode");
  auth = await importAuthKeys(config);
  const logger = createLogger({ service: "api", level: "info", destination: { write: (line) => void logged.push(line) } });
  root = mkdtempSync(path.join(os.tmpdir(), "ledger-shares-"));
  const store = createTestFileStorage({ root });
  disk = store;
  app = createApiApp({
    config,
    logger,
    db: pools.app,
    auth,
    registries: buildRegistries({
      fileStorage: {
        ...store,
        copyWithoutMetadata: async (from, to, type) => {
          copies.push(to);
          copied.push(to);
          const made = await store.copyWithoutMetadata(from, to, type);
          await afterCopy();
          return made;
        },
        inspect: async (key) => {
          const found = await store.inspect(key);
          return stripsLarge && found !== null && key === copies.at(-1) ? { ...found, byteSize: 10 * 1024 * 1024 + 1 } : found;
        },
        copy: async (from, to) => {
          copied.push(to);
          const made = await store.copy(from, to);
          await afterTaken();
          return made;
        },
        delete: async (key) => {
          removed.push(key);
          if (deleteFails) throw new Error("the store is away");
          await store.delete(key);
        },
      },
      modules: [
        createIdentityModule({ provideCeoReentry: true }),
        tenantModule,
        operationalModule,
        createReviewCentreModule({ usageCatalogue, requireApprovalEffects: false }),
        createPortalModule(),
      ],
      process: "api",
      pool: pools.app,
      logger,
      nodeEnv: "test",
      defaultLockTimeoutMs: 3000,
      tokenKeys: auth.platform,
      portalTokenKey: auth.portal,
      twoFactorKeys: config.twoFactorKeys,
      appOrigin: "http://localhost:5000",
      emailTransport: noProviderEmailTransport,
    }),
  });
  recording = statementsDuring(
    pools.app,
    () => new Promise<void>((resolve) => (stopRecording = resolve)),
    (statement) => {
      sent.push(statement.values);
      return false;
    },
  );
});
afterAll(async () => {
  stopRecording?.();
  await recording;
  await pools.end();
  rmSync(root, { recursive: true, force: true });
});

async function owner<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return pools.owner.withClient(async (client) => (await client.query(text, values)).rows as T[]);
}

type Role = "ceo" | "pm" | "worker";
type Person = { readonly companyId: string; readonly userId: string; readonly role: Role };
type Portal = { readonly companyId: string; readonly accountId: string; readonly clientId: string; readonly sessionId: string };

async function call(who: Person, method: "get" | "post", route: string, body?: object) {
  const sid = randomUUID();
  await owner(
    `INSERT INTO identity.sessions (session_id, company_id, user_id, tenant_lifecycle_version, absolute_expires_at)
     SELECT $1, $2, $3, lifecycle_version, now() + interval '1 hour' FROM tenant.companies WHERE company_id = $2`,
    [sid, who.companyId, who.userId],
  );
  const token = await signPlatformToken(
    { sub: who.userId, company_id: who.companyId, role: who.role, email: "x@example.invalid", sid },
    auth.platform,
  );
  const request = supertest(app)[method](`/api/v1${route}`).set("Authorization", `Bearer ${token}`);
  return body === undefined ? request : request.send(body);
}

async function portalCall(who: Portal, method: "get" | "post", route: string) {
  const token = await signPortalToken(
    { sub: who.accountId, company_id: who.companyId, client_id: who.clientId, role: "client", sid: who.sessionId },
    auth.portal,
  );
  return supertest(app)[method](`/portal/v1${route}`).set("Authorization", `Bearer ${token}`);
}

async function ok(who: Person, route: string, body: object, status = 201) {
  const res = await call(who, "post", route, body);
  expect([route, res.status, res.body.error]).toEqual([route, status, undefined]);
  return res.body.data;
}

async function user(companyId: string, role: Role, name: string): Promise<Person> {
  const userId = randomUUID();
  await owner(
    `INSERT INTO identity.users (company_id, user_id, display_name, status, activated_at)
     VALUES ($1, $2, $3, 'active', now())`,
    [companyId, userId, name],
  );
  await owner("INSERT INTO identity.user_roles (company_id, user_id, role) VALUES ($1, $2, $3)", [companyId, userId, role]);
  return { companyId, userId, role };
}

async function portalOf(companyId: string, clientId: string, createdBy: string, status = "active"): Promise<Portal> {
  const [accountId, sessionId] = [randomUUID(), randomUUID()];
  await owner(
    `INSERT INTO portal.accounts (account_id, company_id, client_id, email, contact_name, status, created_by)
     VALUES ($1, $2, $3, $4, 'Cleo Client', $5, $6)`,
    [accountId, companyId, clientId, `${accountId}@example.com`, status, createdBy],
  );
  await owner(
    `INSERT INTO portal.sessions (session_id, company_id, account_id, absolute_expires_at, lifecycle_version, client_switch_offs)
     SELECT $1, $2, $3, now() + interval '1 day', 1, switch_offs FROM operational.clients WHERE client_id = $4`,
    [sessionId, companyId, accountId, clientId],
  );
  return { companyId, accountId, clientId, sessionId };
}

/** A company: two managers, a worker, two clients with a portal account each. */
async function world() {
  const companyId = randomUUID();
  await seedCompanies(pools.owner, companyId);
  const ceo = await user(companyId, "ceo", "Cara");
  const [pm, otherPm, worker] = [
    await user(companyId, "pm", "Pat"),
    await user(companyId, "pm", "Omar"),
    await user(companyId, "worker", "Wes"),
  ];
  await ok(ceo, "/workers", { userId: worker.userId, classification: "employee", rate: "7391.17" });
  const client = async (name: string) => {
    const clientId = randomUUID();
    await ok(ceo, "/clients", { clientId, name });
    return clientId;
  };
  const site = async (clientId: string, name: string, manager: Person) => {
    const siteId = randomUUID();
    await ok(ceo, "/sites", {
      siteId, clientId, name, siteType: "office", assignedPmId: manager.userId,
      address: { street: "1 High Street", city: "Leeds", postcode: "LS1 1AA", country: "GB" },
    });
    return siteId;
  };
  let day = 0;
  const job = async (clientId: string, siteId: string, manager: Person, title = "Rewire") => {
    const jobId = randomUUID();
    day += 1;
    await ok(ceo, "/jobs", {
      jobId, siteId, clientId, title, assignedPmId: manager.userId,
      scheduledDate: new Date(Date.UTC(2031, 0, 1) + day * 86_400_000).toISOString().slice(0, 10),
    });
    await ok(manager, `/jobs/${jobId}/assignments`, { workerId: worker.userId });
    await owner("UPDATE operational.jobs SET status = 'scheduled', updated_at = now() WHERE job_id = $1", [jobId]);
    return jobId;
  };
  const [acme, other] = [await client("Acme"), await client("Other")];
  const [depot, yard, theirs] = [
    await site(acme, "Depot", pm),
    await site(acme, "Yard", pm),
    await site(other, "Theirs", pm),
  ];
  const live = await job(acme, depot, pm);
  return {
    companyId, ceo, pm, otherPm, worker, acme, other, depot, yard, theirs, live, job,
    client: await portalOf(companyId, acme, ceo.userId),
    otherClient: await portalOf(companyId, other, ceo.userId),
  };
}
type World = Awaited<ReturnType<typeof world>>;

/** A real object in the store, put there the way an upload is. */
async function stored(companyId: string, content: Buffer, type: "image/jpeg" | "image/png") {
  const incoming = incomingFileKey(companyId, randomUUID());
  const signed = await disk.signUpload(incoming, type, content.length);
  expect((await supertest(app).put(signed.url).set({ "Content-Type": type }).send(content)).status).toBe(204);
  const key = storedFileKey(companyId, randomUUID());
  expect(await disk.copy(incoming, key)).toBe(true);
  return key;
}

const download = async (url: string) => {
  const res = await supertest(app).get(url).buffer(true).parse((response, done) => {
    const parts: Buffer[] = [];
    response.on("data", (part: Buffer) => parts.push(part));
    response.on("end", () => done(null, Buffer.concat(parts)));
  });
  return res;
};

let hoursAgo = 1;
type Status = "pending_review" | "approved" | "rejected" | "withdrawn";
interface Seed {
  readonly status?: Status;
  readonly jobId?: string;
  readonly summary?: string;
}

/** A report of a shift with two observations and a photo of each kind given. */
async function report(w: World, { status = "approved", jobId = w.live, summary = "Rewired the hall" }: Seed = {}) {
  hoursAgo += 2;
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const shiftId = randomUUID();
  await ok(w.worker, "/workers/me/shifts", {
    shiftId, jobId, startedAt: ago(hoursAgo), endedAt: ago(hoursAgo - 1), breakMinutes: 0, offlineQueued: false,
  });
  const id = randomUUID();
  const photos = {
    jpeg: { fileId: randomUUID(), type: "image/jpeg" as const, key: await stored(w.companyId, PHOTO, "image/jpeg"), size: PHOTO.length },
    png: { fileId: randomUUID(), type: "image/png" as const, key: await stored(w.companyId, PNG, "image/png"), size: PNG.length },
    broken: { fileId: randomUUID(), type: "image/jpeg" as const, key: await stored(w.companyId, BROKEN, "image/jpeg"), size: BROKEN.length },
  };
  await pools.owner.inTransaction(async (client) => {
    await client.query(
      `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, shift_id, requires_ceo)
       VALUES ($1, $2, 'report', $3, $4, $5, false)`,
      [w.companyId, id, jobId, w.worker.userId, shiftId],
    );
    await client.query("INSERT INTO review.report_submissions (company_id, submission_id, work_summary) VALUES ($1, $2, $3)", [
      w.companyId, id, summary,
    ]);
    await client.query(
      `INSERT INTO review.report_qa_observations (company_id, submission_id, observation_no, observation_type, description)
       VALUES ($1, $2, 1, 'defect', 'Cracked cover'), ($1, $2, 2, 'safety', 'Loose rail')`,
      [w.companyId, id],
    );
    let position = 0;
    for (const photo of Object.values(photos)) {
      position += 1;
      await client.query(
        `INSERT INTO review.files (company_id, file_id, submission_id, purpose, position, content_type, byte_size, uploaded_by)
         VALUES ($1, $2, $3, 'report_photo', $4, $5, $6, $7)`,
        [w.companyId, photo.fileId, id, position, photo.type, photo.size, w.worker.userId],
      );
      await client.query("UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1", [
        photo.fileId, photo.key,
      ]);
    }
    if (status === "withdrawn") {
      await client.query("UPDATE review.submissions SET status = 'withdrawn', withdrawn_at = now() WHERE submission_id = $1", [id]);
    } else if (status !== "pending_review") {
      await client.query("UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1", [id, w.pm.userId]);
      await client.query(
        "UPDATE review.submissions SET status = $2, decided_at = now(), decided_by = $3 WHERE submission_id = $1",
        [id, status, w.pm.userId],
      );
      if (status === "rejected") {
        await client.query("INSERT INTO review.rejections (company_id, submission_id, reason) VALUES ($1, $2, 'Not what was done')", [
          w.companyId, id,
        ]);
      }
    }
  });
  return { id, ...photos };
}

const summaryShare = (submissionId: string, change: Record<string, unknown> = {}) => ({
  kind: "report_summary", submissionId, correctionNo: 0, observationLines: [2], title: "Hall visit",
  category: "work_report", ...change,
});
const photoShare = (fileId: string, change: Record<string, unknown> = {}) => ({
  kind: "report_photo", fileId, title: "The hall", category: "site_photo", ...change,
});
const share = (who: Person, body: object) => call(who, "post", "/client-portal/shares", body);
const shared = (who: Person, body: object) => ok(who, "/client-portal/shares", body);
const revoke = (who: Person, shareId: string) => call(who, "post", `/client-portal/shares/${shareId}/revoke`);
const correct = (w: World, id: string, after: number, value: string) =>
  ok(w.pm, `/review-centre/submissions/${id}/corrections`, {
    correctionId: randomUUID(), afterCorrectionNo: after, reason: "Put right after a visit",
    changes: [{ field: "workSummary", value }],
  });
const code = (res: { status: number; body: { error?: { code?: string } } }) => [res.status, res.body.error?.code];
const sharesOf = async (companyId: string) =>
  Number((await owner<{ n: string }>("SELECT count(*) AS n FROM portal.document_shares WHERE company_id = $1", [companyId]))[0]!.n);

// An audit entry sends its type second, its source type fifth and source sixth; an event its type
// second, its source type sixth, its source seventh and its payload ninth.
const audits = (shareId: string) => sent.filter((v) => v[4] === "DocumentShare" && v[5] === shareId);
const events = (shareId: string) =>
  sent.filter((v) => v[5] === "DocumentShare" && v[6] === shareId).map((v) => [v[1], JSON.parse(String(v[8]))]);

/** Holds `statement`'s locks in a transaction while `work` runs and `during` is done in it. */
async function whileHolding<T>(
  statement: [string, unknown[]],
  work: () => Promise<T>,
  during: [string, unknown[]][] = [],
): Promise<T> {
  let pending!: Promise<T>;
  await pools.owner.inTransaction(async (client) => {
    await client.query(statement[0], statement[1]);
    pending = work();
    await new Promise((resolve) => setTimeout(resolve, 500));
    for (const [text, values] of during) await client.query(text, values);
  });
  return pending;
}

const lockJob = (jobId: string): [string, unknown[]] => [
  "SELECT 1 FROM operational.jobs WHERE job_id = $1 FOR UPDATE",
  [jobId],
];

describe("sharing a report's summary", () => {
  it("copies the text and the chosen observations, and records it without them", async () => {
    const w = await world();
    const r = await report(w);
    const made = await shared(w.pm, summaryShare(r.id));
    expect(made).toStrictEqual({
      shareId: expect.any(String), kind: "report_summary", category: "work_report", title: "Hall visit",
      status: "active", client: { clientId: w.acme, name: "Acme" }, site: { siteId: w.depot, name: "Depot" },
      job: { jobId: w.live, title: "Rewire" }, submissionId: r.id, uploadId: null, contentType: null, sizeBytes: null,
      sharedAt: expect.any(String), sharedBy: { userId: w.pm.userId, name: "Pat" }, revoked: null, correctedSince: false,
    });
    const detail = await portalCall(w.client, "get", `/documents/${made.shareId}`);
    expect(detail.body.data).toStrictEqual({
      shareId: made.shareId, title: "Hall visit", category: "work_report", site: { siteId: w.depot, name: "Depot" },
      job: { jobId: w.live, title: "Rewire" }, sharedAt: made.sharedAt, contentType: null, sizeBytes: null,
      workSummary: "Rewired the hall", observations: [{ type: "safety", description: "Loose rail" }],
    });
    const list = await portalCall(w.client, "get", "/documents");
    const { workSummary: _summary, observations: _observations, ...row } = detail.body.data;
    expect(list.body.data).toStrictEqual([row]);
    // A summary has no file.
    expect(code(await portalCall(w.client, "post", `/documents/${made.shareId}/download`))).toEqual([404, "NOT_FOUND"]);

    const entries = audits(made.shareId);
    expect(entries.map((v) => v[1]).sort()).toEqual(["client_viewed_document", "document_shared_with_client"]);
    expect(events(made.shareId)).toEqual([
      ["DocumentSharedWithClient", { shareId: made.shareId, clientId: w.acme, kind: "report_summary", jobId: w.live }],
    ]);
    const written = JSON.stringify([entries, events(made.shareId)]);
    expect(written).toContain(r.id);
    for (const text of ["Hall visit", "Rewired", "Loose rail"]) expect(written).not.toContain(text);
  });

  it("is refused for a report not approved, a job not the actor's or not visible, and a source sent", async () => {
    const w = await world();
    for (const status of ["pending_review", "rejected", "withdrawn"] as const) {
      const r = await report(w, { status });
      expect(code(await share(w.ceo, summaryShare(r.id)))).toEqual([422, "NOT_SHAREABLE"]);
      expect(code(await share(w.ceo, photoShare(r.jpeg.fileId)))).toEqual([422, "NOT_SHAREABLE"]);
    }
    const r = await report(w);
    for (const who of [w.otherPm, w.worker]) {
      expect((await share(who, summaryShare(r.id))).status).toBe(403);
      expect((await share(who, photoShare(r.jpeg.fileId))).status).toBe(403);
    }
    for (const extra of [{ clientId: w.acme }, { siteId: w.depot }, { jobId: w.live }, { observationLines: [1, 1] }]) {
      expect((await share(w.ceo, summaryShare(r.id, extra))).status).toBe(400);
    }
    expect((await share(w.ceo, summaryShare(r.id, { observationLines: [3] }))).status).toBe(400);
    expect((await share(w.ceo, summaryShare(r.id, { title: " " }))).status).toBe(400);
    expect(code(await share(w.ceo, summaryShare(randomUUID())))).toEqual([422, "NOT_SHAREABLE"]);
    expect(code(await share(w.ceo, summaryShare(r.id, { correctionNo: 1 })))).toEqual([409, "CONTENT_CHANGED"]);
    await owner(
      "UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x' WHERE job_id = $1",
      [w.live, w.ceo.userId],
    );
    expect(code(await share(w.pm, summaryShare(r.id)))).toEqual([422, "NOT_SHAREABLE"]);
    expect(code(await share(w.ceo, photoShare(r.jpeg.fileId)))).toEqual([422, "NOT_SHAREABLE"]);
    expect(await sharesOf(w.companyId)).toBe(0);
    expect(copies.filter((key) => key.startsWith(w.companyId))).toEqual([]);
  });

  it("is refused where a correction has overtaken the preview, and keeps its copy through later ones", async () => {
    const w = await world();
    const r = await report(w);
    await correct(w, r.id, 0, "Rewired the hall and stair");
    expect(code(await share(w.pm, summaryShare(r.id)))).toEqual([409, "CONTENT_CHANGED"]);
    const made = await shared(w.pm, summaryShare(r.id, { correctionNo: 1, observationLines: [] }));
    const before = (await portalCall(w.client, "get", `/documents/${made.shareId}`)).body.data;
    expect([before.workSummary, before.observations]).toEqual(["Rewired the hall and stair", []]);
    await correct(w, r.id, 1, "Something else entirely");
    expect((await portalCall(w.client, "get", `/documents/${made.shareId}`)).body.data).toStrictEqual(before);
    const staff = await call(w.ceo, "get", "/client-portal/shares");
    expect(staff.body.data.map((s: { correctedSince: boolean }) => s.correctedSince)).toEqual([true]);
    expect(JSON.stringify((await portalCall(w.client, "get", "/documents")).body)).not.toContain("corrected");
  });

  it("sees a correction and a new manager committed while it waits for the job's lock", async () => {
    const w = await world();
    const r = await report(w);
    const overtaken = await whileHolding(lockJob(w.live), () => share(w.pm, summaryShare(r.id)), [
      [
        `INSERT INTO review.item_corrections (correction_id, company_id, submission_id, correction_no, corrected_by, reason, changes)
         VALUES ($1, $2, $3, 1, $4, 'Put right after a visit', '[{"field":"workSummary","value":"New"}]')`,
        [randomUUID(), w.companyId, r.id, w.ceo.userId],
      ],
    ]);
    expect(code(overtaken)).toEqual([409, "CONTENT_CHANGED"]);
    const moved = await whileHolding(lockJob(w.live), () => share(w.pm, summaryShare(r.id, { correctionNo: 1 })), [
      ["UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.otherPm.userId]],
    ]);
    expect(moved.status).toBe(403);
    expect(await sharesOf(w.companyId)).toBe(0);
  });
});

describe("sharing a photo", () => {
  it("copies it to a new object without its metadata and leaves the original", async () => {
    const w = await world();
    const r = await report(w);
    for (const [photo, type] of [[r.jpeg, "image/jpeg"], [r.png, "image/png"]] as const) {
      const made = await shared(w.pm, photoShare(photo.fileId));
      expect([made.contentType, made.submissionId, made.correctedSince]).toEqual([type, r.id, false]);
      const link = await portalCall(w.client, "post", `/documents/${made.shareId}/download`);
      expect(link.status).toBe(200);
      const life = new Date(link.body.data.expiresAt).getTime() - Date.now();
      expect(life).toBeGreaterThan(30_000);
      expect(life).toBeLessThanOrEqual(61_000);
      const file = await download(link.body.data.url);
      expect(file.status).toBe(200);
      expect((file.body as Buffer).length).toBe(made.sizeBytes);
      expect((file.body as Buffer).includes("SECRET")).toBe(false);
      const [row] = await owner<{ storage_key: string }>("SELECT storage_key FROM portal.document_shares WHERE share_id = $1", [made.shareId]);
      expect(row!.storage_key).not.toBe(photo.key);
      expect(row!.storage_key).not.toContain(made.shareId);
      const original = await download((await disk.signDownload(photo.key, type)).url);
      expect((original.body as Buffer).includes("SECRET")).toBe(true);
      expect(audits(made.shareId).filter((v) => v[1] === "client_viewed_document").map((v) => JSON.stringify(v))[0]).toContain("downloaded");
      const answers = JSON.stringify([
        made, link.body.data.expiresAt, (await portalCall(w.client, "get", `/documents/${made.shareId}`)).body,
      ]);
      for (const hidden of [row!.storage_key, photo.key]) expect(answers).not.toContain(hidden);
    }
  });

  it("refuses a broken file and leaves nothing behind", async () => {
    const w = await world();
    const r = await report(w);
    expect(code(await share(w.pm, photoShare(r.broken.fileId)))).toEqual([422, "NOT_SHAREABLE"]);
    expect(await sharesOf(w.companyId)).toBe(0);
    const made = copies.filter((key) => key.startsWith(w.companyId));
    expect(made).toHaveLength(1);
    expect(await disk.inspect(made[0]!)).toBeNull();
  });

  it("checks again after the copy, holding no lock while the picture is processed", async () => {
    const w = await world();
    const r = await report(w);
    const changes = [
      ["UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.otherPm.userId], 403],
      [
        "UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x' WHERE job_id = $1",
        [w.live, w.ceo.userId], 422,
      ],
    ] as const;
    for (const [text, values, status] of changes) {
      // The change commits on another connection: a lock held over the copy would stop it.
      afterCopy = () => owner(text, [...values]);
      const res = await share(w.pm, photoShare(r.jpeg.fileId));
      afterCopy = async () => {};
      expect(res.status).toBe(status);
      const key = copies.at(-1)!;
      expect(removed).toContain(key);
      expect(await disk.inspect(key)).toBeNull();
      // The first change is undone; a cancelled job is left as it is.
      if (status === 403) {
        await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.pm.userId]);
      }
    }
    expect(await sharesOf(w.companyId)).toBe(0);
  });

  it("deletes the copy where the unit that would name it fails", async () => {
    const w = await world();
    const r = await report(w);
    let release!: () => void;
    let held!: Promise<unknown>;
    // The job is taken and kept while the second unit asks for it, until its lock times out.
    afterCopy = () =>
      new Promise<void>((taken) => {
        held = pools.owner.inTransaction(async (client) => {
          await client.query(...lockJob(w.live));
          taken();
          await new Promise<void>((done) => (release = done));
        });
      });
    const res = await share(w.pm, photoShare(r.jpeg.fileId));
    afterCopy = async () => {};
    release();
    await held;
    expect(res.status).toBe(503);
    expect(await disk.inspect(copies.at(-1)!)).toBeNull();
    expect(await sharesOf(w.companyId)).toBe(0);
  });

  it("shares no receipt and no issue photo, though their files have arrived", async () => {
    const w = await world();
    const [expense, issue, receipt, issuePhoto] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const keys = [await stored(w.companyId, PHOTO, "image/jpeg"), await stored(w.companyId, PHOTO, "image/jpeg")];
    await pools.owner.inTransaction(async (client) => {
      await client.query(
        `INSERT INTO review.submissions (company_id, submission_id, submission_type, job_id, submitter_id, requires_ceo)
         VALUES ($1, $2, 'expense', $3, $4, false)`,
        [w.companyId, expense, w.live, w.worker.userId],
      );
      await client.query(
        `INSERT INTO review.expense_submissions (company_id, submission_id, amount, category, date_incurred, description)
         VALUES ($1, $2, '12.50', 'travel', '2026-03-02', 'Bus')`,
        [w.companyId, expense],
      );
      await client.query(
        `INSERT INTO review.issue_logs (company_id, issue_id, job_id, site_id, reported_by, issue_type, severity, title, description)
         VALUES ($1, $2, $3, $4, $5, 'access', 'operational', 'Rail', 'Loose rail')`,
        [w.companyId, issue, w.live, w.depot, w.worker.userId],
      );
      await client.query(
        `INSERT INTO review.files (company_id, file_id, submission_id, purpose, position, content_type, byte_size, uploaded_by)
         VALUES ($1, $2, $3, 'receipt', 1, 'image/jpeg', $4, $5)`,
        [w.companyId, receipt, expense, PHOTO.length, w.worker.userId],
      );
      await client.query(
        `INSERT INTO review.files (company_id, file_id, issue_id, purpose, position, content_type, byte_size, uploaded_by)
         VALUES ($1, $2, $3, 'issue_photo', 1, 'image/jpeg', $4, $5)`,
        [w.companyId, issuePhoto, issue, PHOTO.length, w.worker.userId],
      );
      for (const [index, fileId] of [receipt, issuePhoto].entries()) {
        await client.query("UPDATE review.files SET storage_key = $2, uploaded_at = now() WHERE file_id = $1", [fileId, keys[index]]);
      }
      await client.query("UPDATE review.submissions SET opened_at = now(), opened_by = $2 WHERE submission_id = $1", [expense, w.pm.userId]);
      await client.query(
        "UPDATE review.submissions SET status = 'approved', decided_at = now(), decided_by = $2 WHERE submission_id = $1",
        [expense, w.pm.userId],
      );
    });
    for (const fileId of [receipt, issuePhoto]) {
      expect(code(await share(w.ceo, photoShare(fileId)))).toEqual([422, "NOT_SHAREABLE"]);
    }
    expect(await sharesOf(w.companyId)).toBe(0);
    expect(copies.filter((key) => key.startsWith(w.companyId))).toEqual([]);
  });

  it("answers as before where the copy cannot be deleted, and logs what would find it", async () => {
    const w = await world();
    const r = await report(w);
    afterCopy = () =>
      owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.otherPm.userId]);
    deleteFails = true;
    const res = await share(w.pm, photoShare(r.jpeg.fileId));
    deleteFails = false;
    afterCopy = async () => {};
    expect(res.status).toBe(403);
    const objectId = copies.at(-1)!.split("/")[2]!;
    const warnings = logged.filter((line) => line.includes("shared_copy_not_deleted"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(objectId);
  });

  it("gives two people sharing one photo at once a share and a file each", async () => {
    const w = await world();
    const r = await report(w);
    const [a, b] = await Promise.all([share(w.pm, photoShare(r.jpeg.fileId)), share(w.ceo, photoShare(r.jpeg.fileId))]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect((await revoke(w.ceo, a.body.data.shareId)).status).toBe(200);
    const link = await portalCall(w.client, "post", `/documents/${b.body.data.shareId}/download`);
    expect((await download(link.body.data.url)).status).toBe(200);
  });
});

describe("what a client may see", () => {
  it("answers revoked, another's, out of scope and unknown shares as one", async () => {
    const w = await world();
    const stranger = await world();
    const r = await report(w);
    const yardJob = await w.job(w.acme, w.yard, w.pm, "Gates");
    const yard = await shared(w.ceo, photoShare((await report(w, { jobId: yardJob })).jpeg.fileId));
    const gone = await shared(w.ceo, photoShare(r.jpeg.fileId));
    const kept = await shared(w.ceo, photoShare(r.jpeg.fileId, { category: "other" }));
    const theirJob = await w.job(w.other, w.theirs, w.pm);
    const theirs = await shared(w.ceo, photoShare((await report(w, { jobId: theirJob })).jpeg.fileId));
    const foreign = await shared(stranger.ceo, photoShare((await report(stranger)).jpeg.fileId));
    expect((await revoke(w.pm, gone.shareId)).status).toBe(200);
    // With every site of its own in scope, still nothing of another client.
    const whole = (await portalCall(w.client, "get", "/documents")).body.data.map((d: { shareId: string }) => d.shareId);
    expect(whole).toEqual([kept.shareId, yard.shareId]);
    for (const id of [theirs.shareId, foreign.shareId]) {
      expect((await portalCall(w.client, "get", `/documents/${id}`)).status).toBe(404);
      expect((await portalCall(w.client, "post", `/documents/${id}/download`)).status).toBe(404);
    }
    await owner("UPDATE portal.accounts SET all_sites = false WHERE account_id = $1", [w.client.accountId]);
    await owner("INSERT INTO portal.account_sites (company_id, account_id, site_id, added_by) VALUES ($1, $2, $3, $4)", [
      w.companyId, w.client.accountId, w.depot, w.ceo.userId,
    ]);

    const list = await portalCall(w.client, "get", "/documents");
    expect(list.body.data.map((d: { shareId: string }) => d.shareId)).toEqual([kept.shareId]);
    expect((await portalCall(w.client, "get", "/documents?category=work_report")).body.data).toEqual([]);
    // A site out of scope and a job not visible answer as ids that do not exist.
    const unknown = await portalCall(w.client, "get", `/documents?siteId=${randomUUID()}`);
    expect(unknown.status).toBe(404);
    for (const query of [`siteId=${w.yard}`, `siteId=${w.theirs}`, `jobId=${yardJob}`, `jobId=${theirJob}`, `jobId=${randomUUID()}`]) {
      const res = await portalCall(w.client, "get", `/documents?${query}`);
      expect([query, res.status, res.body.error.code, res.body.error.message]).toEqual([
        query, 404, "NOT_FOUND", unknown.body.error.message,
      ]);
    }
    for (const query of [`?siteId=${w.depot}`, `?jobId=${w.live}`, "?category=other"]) {
      expect((await portalCall(w.client, "get", `/documents${query}`)).body.data).toHaveLength(1);
    }
    for (const bad of ["?clientId=x", "?status=revoked", "?cursor=nonsense"]) {
      expect((await portalCall(w.client, "get", `/documents${bad}`)).status).toBe(400);
    }
    for (const [method, tail] of [["get", ""], ["post", "/download"]] as const) {
      const answers = [];
      for (const id of [gone.shareId, yard.shareId, theirs.shareId, foreign.shareId, randomUUID(), "nonsense"]) {
        const res = await portalCall(w.client, method, `/documents/${id}${tail}`);
        answers.push(JSON.stringify([res.status, res.body.error.code, res.body.error.message, Object.keys(res.body.error)]));
      }
      expect(new Set(answers).size).toBe(1);
      expect(answers[0]).toContain("404");
    }
  });

  it("keeps a share of a job no longer visible with no job, and does not find it by that job", async () => {
    const w = await world();
    const made = await shared(w.ceo, summaryShare((await report(w)).id));
    await owner(
      "UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x' WHERE job_id = $1",
      [w.live, w.ceo.userId],
    );
    expect((await portalCall(w.client, "get", "/documents")).body.data[0].job).toBeNull();
    expect((await portalCall(w.client, "get", `/documents/${made.shareId}`)).body.data.job).toBeNull();
    expect((await portalCall(w.client, "get", `/documents?jobId=${w.live}`)).status).toBe(404);
    // An archived site in scope still lists what belongs to it.
    await owner("UPDATE operational.sites SET status = 'archived', archived_at = now(), archived_by = $2 WHERE site_id = $1", [
      w.depot, w.ceo.userId,
    ]);
    expect((await portalCall(w.client, "get", `/documents?siteId=${w.depot}`)).body.data).toHaveLength(1);
  });

  it("has the latest five in scope on the dashboard, none of them revoked", async () => {
    const w = await world();
    const r = await report(w);
    const yardJob = await w.job(w.acme, w.yard, w.pm, "Gates");
    const elsewhere = (await report(w, { jobId: yardJob })).id;
    const ids: string[] = [];
    for (let n = 0; n < 7; n += 1) ids.push((await shared(w.ceo, summaryShare(r.id))).shareId);
    const outside = (await shared(w.ceo, summaryShare(elsewhere))).shareId;
    const latest = async () =>
      (await portalCall(w.client, "get", "/dashboard")).body.data.latestDocuments.map((d: { shareId: string }) => d.shareId);
    expect(await latest()).toEqual([outside, ...ids.slice(-4).reverse()]);
    // An account of all the client's sites: a site that is not theirs is still not found.
    expect((await portalCall(w.client, "get", `/documents?siteId=${w.theirs}`)).status).toBe(404);
    await revoke(w.ceo, ids[6]!);
    await owner("UPDATE portal.accounts SET all_sites = false WHERE account_id = $1", [w.client.accountId]);
    await owner("INSERT INTO portal.account_sites (company_id, account_id, site_id, added_by) VALUES ($1, $2, $3, $4)", [
      w.companyId, w.client.accountId, w.depot, w.ceo.userId,
    ]);
    expect(await latest()).toEqual(ids.slice(1, 6).reverse());
  });

  it("pages newest first", async () => {
    const w = await world();
    const r = await report(w);
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) ids.push((await shared(w.ceo, summaryShare(r.id))).shareId);
    const first = (await portalCall(w.client, "get", "/documents?limit=2")).body;
    const rest = (await portalCall(w.client, "get", `/documents?limit=2&cursor=${first.pagination.nextCursor}`)).body;
    expect([...first.data, ...rest.data].map((d: { shareId: string }) => d.shareId)).toEqual(ids.reverse());
    expect(rest.pagination.hasMore).toBe(false);
  });
});

describe("revoking, and the staff reads", () => {
  it("is final, keeps the row and file, and is a PM's only for their own job", async () => {
    const w = await world();
    const made = await shared(w.pm, photoShare((await report(w)).jpeg.fileId));
    const [row] = await owner<{ storage_key: string }>("SELECT storage_key FROM portal.document_shares WHERE share_id = $1", [made.shareId]);
    expect(code(await revoke(w.otherPm, made.shareId))).toEqual([404, "NOT_FOUND"]);
    expect((await revoke(w.worker, made.shareId)).status).toBe(403);
    expect((await call(w.otherPm, "get", "/client-portal/shares")).body.data).toEqual([]);
    const first = await revoke(w.pm, made.shareId);
    expect(first.body.data).toMatchObject({
      status: "revoked", revoked: { by: { userId: w.pm.userId, name: "Pat" } },
    });
    const again = await revoke(w.ceo, made.shareId);
    expect([again.status, again.body.data.revoked]).toEqual([200, first.body.data.revoked]);
    expect(audits(made.shareId).map((v) => v[1]).filter((t) => t === "document_access_revoked")).toHaveLength(1);
    expect(events(made.shareId).map(([type]) => type)).toEqual(["DocumentSharedWithClient", "DocumentAccessRevoked"]);
    expect(await disk.inspect(row!.storage_key)).not.toBeNull();
    expect((await call(w.pm, "get", "/client-portal/shares")).body.data).toHaveLength(1);
    expect((await portalCall(w.client, "get", "/documents")).body.data).toEqual([]);
  });

  it("writes one revocation when two revoke at once, and revokes after the job is cancelled", async () => {
    const w = await world();
    const r = await report(w);
    const made = await shared(w.pm, summaryShare(r.id));
    const both = await whileHolding(["SELECT 1 FROM portal.document_shares WHERE share_id = $1 FOR UPDATE", [made.shareId]], () =>
      Promise.all([revoke(w.pm, made.shareId), revoke(w.ceo, made.shareId)]),
    );
    expect(both.map((res) => res.status)).toEqual([200, 200]);
    expect(both[0].body.data.revoked).toEqual(both[1].body.data.revoked);
    expect(audits(made.shareId).filter((v) => v[1] === "document_access_revoked")).toHaveLength(1);
    expect(events(made.shareId).filter(([type]) => type === "DocumentAccessRevoked")).toHaveLength(1);

    const later = await shared(w.pm, summaryShare(r.id));
    await owner(
      "UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x' WHERE job_id = $1",
      [w.live, w.ceo.userId],
    );
    expect((await revoke(w.pm, later.shareId)).status).toBe(200);
  });

  it("previews a job's approved reports and says only whether the client can sign in", async () => {
    const w = await world();
    const r = await report(w);
    await report(w, { status: "rejected" });
    const res = await call(w.pm, "get", `/client-portal/shareable?jobId=${w.live}`);
    expect(res.body.data).toStrictEqual({
      hasPortalAccess: true,
      uploads: [],
      reports: [
        {
          submissionId: r.id, submittedAt: expect.any(String), capturedAt: null, correctionNo: 0,
          workSummary: "Rewired the hall",
          observations: [
            { lineNo: 1, type: "defect", description: "Cracked cover" },
            { lineNo: 2, type: "safety", description: "Loose rail" },
          ],
          photos: [r.jpeg, r.png, r.broken].map((p) => ({ fileId: p.fileId, contentType: p.type, byteSize: p.size })),
        },
      ],
    });
    expect((await call(w.otherPm, "get", `/client-portal/shareable?jobId=${w.live}`)).status).toBe(403);
    expect((await call(w.ceo, "get", `/client-portal/shareable?jobId=${randomUUID()}`)).status).toBe(404);
    expect((await call(w.ceo, "get", "/client-portal/shareable")).status).toBe(400);
    await owner("UPDATE portal.accounts SET status = 'invited' WHERE account_id = $1", [w.client.accountId]);
    expect((await call(w.ceo, "get", `/client-portal/shareable?jobId=${w.live}`)).body.data.hasPortalAccess).toBe(false);
  });
});

describe("the database", () => {
  it("lets nothing about a share change but its revocation, and nothing be removed", async () => {
    const w = await world();
    const made = await shared(w.ceo, summaryShare((await report(w)).id));
    const as = (who: "app" | "owner", text: string, values: unknown[] = []) =>
      pools[who]
        .withClient(async (client) => void (await client.query(text, values)))
        .then(
          () => "accepted",
          (error: { code?: string; cause?: { code?: string } }) => error.cause?.code ?? error.code,
        );
    const set = (who: "app" | "owner", change: string) =>
      as(who, `UPDATE portal.document_shares SET ${change} WHERE share_id = $1`, [made.shareId]);
    expect(await set("app", "title = 'Other'")).toBe("23514");
    expect(await set("app", "work_summary = 'Other'")).toBe("23514");
    expect(await set("app", "category = 'other'")).toBe("42501");
    expect(await set("owner", "category = 'other'")).toBe("23514");
    expect(await set("owner", `client_id = '${w.other}'`)).toBe("23514");
    expect(await as("app", "UPDATE portal.share_observations SET description = 'x' WHERE share_id = $1", [made.shareId])).toBe("23514");
    expect(
      await as(
        "app",
        "INSERT INTO portal.share_observations (company_id, share_id, line_no, type, description) VALUES ($1, $2, 9, 'defect', 'Added')",
        [w.companyId, made.shareId],
      ),
    ).toBe("23514");
    for (const table of ["document_shares", "share_observations"]) {
      expect(await as("app", `DELETE FROM portal.${table}`)).toBe("42501");
      expect(await as("owner", `DELETE FROM portal.${table} WHERE company_id = $1`, [w.companyId])).not.toBe("accepted");
    }
    expect((await revoke(w.ceo, made.shareId)).status).toBe(200);
    expect(await set("app", "status = 'active', revoked_by = NULL, revoked_at = NULL")).toBe("23514");
    expect(await set("app", "title = '[erased]', work_summary = '[erased]'")).toBe("accepted");
    // A row of another client's site: the keys refuse it.
    expect(
      await as(
        "owner",
        `INSERT INTO portal.document_shares (company_id, client_id, site_id, job_id, kind, category, title, report_submission_id, correction_no, work_summary, shared_by)
         SELECT company_id, $2, site_id, job_id, kind, category, 'T', report_submission_id, 0, 'S', shared_by
           FROM portal.document_shares WHERE share_id = $1`,
        [made.shareId, w.other],
      ),
    ).toBe("23503");
  });
});

describe("the nets under a share", () => {
  it("has the database refuse the original's key, and a report not approved or of another job", async () => {
    const w = await world();
    const r = await report(w);
    const waiting = await report(w, { status: "pending_review" });
    const elsewhere = await w.job(w.acme, w.depot, w.pm, "Gates");
    const insert = (submissionId: string, jobId: string, key: string) =>
      owner(
        `INSERT INTO portal.document_shares (company_id, client_id, site_id, job_id, kind, category, title,
           report_submission_id, source_file_id, storage_key, content_type, size_bytes, shared_by)
         VALUES ($1, $2, $3, $4, 'report_photo', 'site_photo', 'x', $5, $6, $7, 'image/jpeg', 10, $8)`,
        [w.companyId, w.acme, w.depot, jobId, submissionId, r.jpeg.fileId, key, w.ceo.userId],
      );
    const fresh = () => storedFileKey(w.companyId, randomUUID());
    const refused = (constraint: string) => ({ constraint });
    await expect(insert(r.id, w.live, r.jpeg.key)).rejects.toMatchObject(refused("document_shares_copy_only"));
    await expect(insert(r.id, w.live, incomingFileKey(w.companyId, randomUUID()))).rejects.toMatchObject(
      refused("document_shares_copy_only"),
    );
    await expect(insert(waiting.id, w.live, fresh())).rejects.toMatchObject(refused("document_shares_approved_report"));
    await expect(insert(r.id, elsewhere, fresh())).rejects.toMatchObject(refused("document_shares_approved_report"));
    await insert(r.id, w.live, fresh());
  });

  it("logs a copy before it starts, by its object id alone", async () => {
    const w = await world();
    const r = await report(w);
    let atCopy: string[] = [];
    afterCopy = async () => {
      atCopy = logged.filter((line) => line.includes("shared_copy_started") && line.includes(w.companyId));
    };
    await shared(w.pm, photoShare(r.jpeg.fileId));
    afterCopy = async () => {};
    expect(atCopy).toHaveLength(1);
    expect(atCopy[0]).toContain(copies.at(-1)!.split("/")[2]);
    expect(atCopy[0]).not.toContain("/files/");
  });

  it("keeps the copy where the commit that names it fails, and says so", async () => {
    const w = await world();
    const r = await report(w);
    // Raised at COMMIT: after every statement of the unit, the insert included.
    await owner(`CREATE FUNCTION public.test_fail_commit() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'the commit fails'; END $$`);
    try {
      await owner(`CREATE CONSTRAINT TRIGGER test_fail_commit AFTER INSERT ON portal.document_shares
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.title = 'Lost commit') EXECUTE FUNCTION public.test_fail_commit()`);
      const res = await share(w.pm, photoShare(r.jpeg.fileId, { title: "Lost commit" }));
      expect(res.status).toBe(500);
    } finally {
      await owner("DROP TRIGGER IF EXISTS test_fail_commit ON portal.document_shares");
      await owner("DROP FUNCTION public.test_fail_commit()");
    }
    const key = copies.at(-1)!;
    expect(await disk.inspect(key)).not.toBeNull();
    expect(removed).not.toContain(key);
    const warnings = logged.filter((line) => line.includes("shared_copy_commit_unknown") && line.includes(w.companyId));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(key.split("/")[2]);
  });
});

describe("a job's manager and the shares", () => {
  const listed = async (who: Person, query = "") =>
    (await call(who, "get", `/client-portal/shares${query}`)).body;

  it("moves them to the new manager, and another's job or cursor shows a manager nothing more", async () => {
    const w = await world();
    const r = await report(w);
    const theirs = await w.job(w.acme, w.yard, w.otherPm, "Gates");
    const first = await shared(w.ceo, summaryShare((await report(w, { jobId: theirs })).id));
    const second = await shared(w.pm, summaryShare(r.id));
    const third = await shared(w.pm, summaryShare(r.id));
    expect((await listed(w.pm, `?jobId=${theirs}`)).data).toEqual([]);
    const page = await listed(w.ceo, "?limit=2");
    const after = `?cursor=${encodeURIComponent(page.pagination.nextCursor)}`;
    expect((await listed(w.ceo, after)).data.map((s: { shareId: string }) => s.shareId)).toEqual([first.shareId]);
    expect((await listed(w.pm, after)).data).toEqual([]);
    expect((await listed(w.pm, `${after}&jobId=${theirs}`)).data).toEqual([]);

    await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.otherPm.userId]);
    expect((await listed(w.pm)).data).toEqual([]);
    expect(code(await revoke(w.pm, second.shareId))).toEqual([404, "NOT_FOUND"]);
    expect((await listed(w.otherPm)).data.map((s: { shareId: string }) => s.shareId)).toEqual([
      third.shareId, second.shareId, first.shareId,
    ]);
    expect((await revoke(w.otherPm, second.shareId)).status).toBe(200);
  });

  it("has a revoke wait for the job's lock, and see the manager committed under it", async () => {
    const w = await world();
    const r = await report(w);
    const made = await shared(w.pm, summaryShare(r.id));
    const res = await whileHolding(lockJob(w.live), () => revoke(w.pm, made.shareId), [
      ["UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.otherPm.userId]],
    ]);
    expect(code(res)).toEqual([404, "NOT_FOUND"]);
    expect((await portalCall(w.client, "get", `/documents/${made.shareId}`)).status).toBe(200);
  });
});

describe("what can be shared", () => {
  const shareable = (who: Person, query: string) => call(who, "get", `/client-portal/shareable?${query}`);

  it("pages the job's reports, at most 50 a page", async () => {
    const w = await world();
    const [older, newer] = [await report(w), await report(w)];
    const one = (await shareable(w.pm, `jobId=${w.live}&limit=1`)).body;
    const two = (await shareable(w.pm, `jobId=${w.live}&limit=1&cursor=${encodeURIComponent(one.pagination.nextCursor)}`)).body;
    const ids = [...one.data.reports, ...two.data.reports].map((found: { submissionId: string }) => found.submissionId);
    expect(ids.sort()).toEqual([older.id, newer.id].sort());
    expect([one.pagination.hasMore, two.pagination.hasMore]).toEqual([true, false]);
    expect((await shareable(w.pm, `jobId=${w.live}&limit=200`)).body.pagination.limit).toBe(50);
  });

  it("has nothing for a cancelled or draft job, and says an inactive client cannot sign in", async () => {
    const w = await world();
    const r = await report(w);
    expect((await shareable(w.pm, `jobId=${w.live}`)).body.data.hasPortalAccess).toBe(true);
    const drafted = randomUUID();
    await ok(w.ceo, "/jobs", {
      jobId: drafted, siteId: w.depot, clientId: w.acme, title: "Later", assignedPmId: w.pm.userId, scheduledDate: "2032-01-01",
    });
    await owner("UPDATE operational.clients SET status = 'inactive' WHERE client_id = $1", [w.acme]);
    expect((await shareable(w.pm, `jobId=${w.live}`)).body.data.hasPortalAccess).toBe(false);
    const draft = await shareable(w.pm, `jobId=${drafted}`);
    expect([draft.status, draft.body.data.reports]).toEqual([200, []]);
    await owner(
      "UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x' WHERE job_id = $1",
      [w.live, w.ceo.userId],
    );
    const cancelled = await shareable(w.pm, `jobId=${w.live}`);
    expect([cancelled.status, cancelled.body.data.reports]).toEqual([200, []]);
  });
});

// --- uploads (M4b) ---

const PDF = bytes("%PDF-1.7\n1 0 obj <</Author (SECRET-author)>> endobj\n%%EOF\n");
type Kind = "application/pdf" | "image/jpeg" | "image/png";

const asked = (who: Person, siteId: string, content: Buffer, contentType: Kind, change: Record<string, unknown> = {}) =>
  call(who, "post", "/client-portal/uploads", { siteId, contentType, sizeBytes: content.length, ...change });
const put = (url: string, content: Buffer, type: Kind) => supertest(app).put(url).set({ "Content-Type": type }).send(content);
const complete = (who: Person, uploadId: string) => call(who, "post", `/client-portal/uploads/${uploadId}/complete`);

/** Asked for and put, not completed. */
async function sending(who: Person, siteId: string, content: Buffer, type: Kind, change: Record<string, unknown> = {}) {
  const res = await asked(who, siteId, content, type, change);
  expect([res.status, res.body.error]).toEqual([201, undefined]);
  expect((await put(res.body.data.url, content, type)).status).toBe(204);
  return res.body.data as { uploadId: string; url: string };
}
async function uploaded(who: Person, siteId: string, content: Buffer, type: Kind, change: Record<string, unknown> = {}) {
  const { uploadId } = await sending(who, siteId, content, type, change);
  const res = await complete(who, uploadId);
  expect([res.status, res.body.error]).toEqual([200, undefined]);
  return res.body.data as { uploadId: string; sizeBytes: number; keptAsItIs: boolean };
}
const fileShare = (uploadId: string, change: Record<string, unknown> = {}) => ({
  kind: "file", uploadId, title: "Certificate", category: "certificate", ...change,
});
const rowOf = async (uploadId: string) =>
  (await owner<{ storage_key: string | null; job_id: string | null; size_bytes: number }>(
    "SELECT storage_key, job_id, size_bytes FROM portal.uploads WHERE upload_id = $1", [uploadId],
  ))[0]!;
const uploadsOf = async (companyId: string) =>
  Number((await owner<{ n: string }>("SELECT count(*) AS n FROM portal.uploads WHERE company_id = $1", [companyId]))[0]!.n);
/** The keys of this company that the store was asked to copy to, and what is left of them. */
const left = async (companyId: string) => {
  const keys = copied.filter((key) => key.startsWith(companyId));
  const there = [];
  for (const key of keys) if ((await disk.inspect(key)) !== null) there.push(key);
  return there;
};

describe("uploading a file for a client", () => {
  it("keeps a PDF as it is, shares it as a download, and says it is as it was", async () => {
    const w = await world();
    const made = await uploaded(w.pm, w.depot, PDF, "application/pdf", { jobId: w.live });
    expect(made).toStrictEqual({
      uploadId: made.uploadId, siteId: w.depot, jobId: w.live, contentType: "application/pdf",
      sizeBytes: PDF.length, keptAsItIs: true,
    });
    const share1 = await shared(w.pm, fileShare(made.uploadId));
    expect([share1.kind, share1.uploadId, share1.client.clientId, share1.job.jobId, share1.contentType]).toEqual([
      "file", made.uploadId, w.acme, w.live, "application/pdf",
    ]);
    const detail = (await portalCall(w.client, "get", `/documents/${share1.shareId}`)).body.data;
    expect([detail.workSummary, detail.observations, detail.sizeBytes]).toEqual([null, [], PDF.length]);
    const link = await portalCall(w.client, "post", `/documents/${share1.shareId}/download`);
    const file = await download(link.body.data.url);
    expect([file.status, file.headers["content-type"], file.headers["content-disposition"]?.split(";")[0]]).toEqual([
      200, "application/pdf", "attachment",
    ]);
    expect(file.headers["x-content-type-options"]).toBe("nosniff");
    expect((file.body as Buffer).equals(PDF)).toBe(true);
    // Sharing again, after a revoke or beside it, names the same kept file.
    expect((await revoke(w.pm, share1.shareId)).status).toBe(200);
    const share2 = await shared(w.ceo, fileShare(made.uploadId, { title: "Again" }));
    expect((await portalCall(w.client, "get", "/documents")).body.data.map((d: { shareId: string }) => d.shareId)).toEqual([
      share2.shareId,
    ]);
    expect(audits(share2.shareId).some((v) => JSON.stringify(v).includes(made.uploadId))).toBe(true);
  });

  it("strips a picture and keeps nothing of one that cannot be read", async () => {
    const w = await world();
    for (const [content, type] of [[PHOTO, "image/jpeg"], [PNG, "image/png"]] as const) {
      const made = await uploaded(w.ceo, w.depot, content, type);
      const row = await rowOf(made.uploadId);
      const url = (await disk.signDownload(row.storage_key!, type)).url;
      const kept = (await download(url)).body as Buffer;
      expect([kept.includes("SECRET"), kept.length, made.keptAsItIs]).toEqual([false, made.sizeBytes, false]);
      expect(row.size_bytes).toBe(kept.length);
    }
    const before = (await left(w.companyId)).length;
    const { uploadId, url } = await sending(w.ceo, w.depot, BROKEN, "image/jpeg");
    expect(code(await complete(w.ceo, uploadId))).toEqual([422, "NOT_SHAREABLE"]);
    expect((await rowOf(uploadId)).storage_key).toBeNull();
    expect((await left(w.companyId)).length).toBe(before);
    // The incoming object is gone: there is nothing to complete from.
    expect(code(await complete(w.ceo, uploadId))).toEqual([409, "STEP_NOT_ALLOWED"]);
    expect(url).toContain(uploadId);
  });

  it("refuses a type or size not taken, content that is not what was declared, and a file not sent", async () => {
    const w = await world();
    for (const change of [{ contentType: "text/html" }, { sizeBytes: 10 * 1024 * 1024 + 1 }, { sizeBytes: 0 }, { clientId: w.acme }]) {
      expect((await asked(w.ceo, w.depot, PDF, "application/pdf", change)).status).toBe(400);
    }
    expect(await uploadsOf(w.companyId)).toBe(0);
    const html = bytes("<html><script>alert(1)</script></html>");
    const liar = await sending(w.ceo, w.depot, html, "application/pdf");
    expect(code(await complete(w.ceo, liar.uploadId))).toEqual([422, "NOT_SHAREABLE"]);
    // The signed link takes the declared size only; the type is checked in the content.
    const res = await asked(w.ceo, w.depot, PDF, "application/pdf");
    expect((await put(res.body.data.url, bytes(PDF, "more"), "application/pdf")).status).not.toBe(204);
    expect(code(await complete(w.ceo, res.body.data.uploadId))).toEqual([409, "STEP_NOT_ALLOWED"]);
    for (const id of [liar.uploadId, res.body.data.uploadId]) {
      expect(code(await share(w.ceo, fileShare(id)))).toEqual([422, "NOT_SHAREABLE"]);
    }
    expect(await left(w.companyId)).toEqual([]);
    expect(await sharesOf(w.companyId)).toBe(0);
  });

  it("is completed once: at once, after success, and keeps what was checked", async () => {
    const w = await world();
    const { uploadId, url } = await sending(w.pm, w.depot, PDF, "application/pdf");
    const both = await Promise.all([complete(w.pm, uploadId), complete(w.pm, uploadId)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const row = await rowOf(uploadId);
    expect(await left(w.companyId)).toEqual([row.storage_key]);
    // The link still works: another file put under it changes nothing.
    expect((await put(url, bytes("%PDF-", "x".repeat(PDF.length - 5)), "application/pdf")).status).toBe(204);
    expect(code(await complete(w.pm, uploadId))).toEqual([409, "STEP_NOT_ALLOWED"]);
    expect(await rowOf(uploadId)).toEqual(row);
    expect(await disk.inspect(incomingFileKey(w.companyId, uploadId))).toBeNull();
    expect(((await download((await disk.signDownload(row.storage_key!, "application/pdf")).url)).body as Buffer).equals(PDF)).toBe(true);
  });

  it("checks the copy it keeps, not an incoming file replaced after it was taken", async () => {
    const w = await world();
    const { uploadId, url } = await sending(w.pm, w.depot, PDF, "application/pdf");
    const other = bytes("<html>", " ".repeat(PDF.length - 6));
    afterTaken = () => put(url, other, "application/pdf");
    const res = await complete(w.pm, uploadId);
    afterTaken = async () => {};
    expect(res.status).toBe(200);
    const row = await rowOf(uploadId);
    expect(((await download((await disk.signDownload(row.storage_key!, "application/pdf")).url)).body as Buffer).equals(PDF)).toBe(true);
    // And a replacement before the completion is what is checked.
    const second = await sending(w.pm, w.depot, PDF, "application/pdf");
    expect((await put(second.url, other, "application/pdf")).status).toBe(204);
    expect(code(await complete(w.pm, second.uploadId))).toEqual([422, "NOT_SHAREABLE"]);
  });

  it("is for the CEO or the manager of the job or site, asked at each step", async () => {
    const w = await world();
    const stranger = await world();
    const gates = await w.job(w.acme, w.yard, w.otherPm, "Gates");
    for (const who of [w.otherPm, w.worker]) {
      expect((await asked(who, w.depot, PDF, "application/pdf")).status).toBe(403);
      expect((await asked(who, w.depot, PDF, "application/pdf", { jobId: w.live })).status).toBe(403);
    }
    // The site's manager is not thereby the job's, nor the job's the site's.
    expect((await asked(w.pm, w.yard, PDF, "application/pdf", { jobId: gates })).status).toBe(403);
    expect((await asked(w.otherPm, w.yard, PDF, "application/pdf")).status).toBe(403);
    expect((await asked(w.otherPm, w.yard, PDF, "application/pdf", { jobId: gates })).status).toBe(201);
    // Another company's site, and a job that is not on the site named.
    expect((await asked(w.ceo, stranger.depot, PDF, "application/pdf")).status).toBe(404);
    expect((await asked(w.ceo, w.depot, PDF, "application/pdf", { jobId: gates })).status).toBe(404);
    expect((await asked(w.ceo, w.theirs, PDF, "application/pdf", { jobId: w.live })).status).toBe(404);

    const site = await sending(w.pm, w.depot, PDF, "application/pdf");
    const job = await sending(w.pm, w.depot, PDF, "application/pdf", { jobId: w.live });
    // Another's upload, and another company's, is not found.
    for (const who of [w.ceo, stranger.ceo]) expect(code(await complete(who, job.uploadId))).toEqual([404, "NOT_FOUND"]);
    await owner("UPDATE operational.sites SET assigned_pm_id = $2 WHERE site_id = $1", [w.depot, w.otherPm.userId]);
    await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.otherPm.userId]);
    for (const id of [site.uploadId, job.uploadId]) {
      expect((await complete(w.pm, id)).status).toBe(403);
      expect(await disk.inspect(incomingFileKey(w.companyId, id))).toBeNull();
    }
    await owner("UPDATE operational.sites SET assigned_pm_id = $2 WHERE site_id = $1", [w.depot, w.pm.userId]);
    await owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.pm.userId]);
    for (const { uploadId, url } of [site, job]) {
      expect((await put(url, PDF, "application/pdf")).status).toBe(204);
      expect((await complete(w.pm, uploadId)).status).toBe(200);
    }
    // Once completed: shared by whoever manages it then, and by nobody of another company.
    expect(code(await share(stranger.ceo, fileShare(job.uploadId)))).toEqual([422, "NOT_SHAREABLE"]);
    await owner("UPDATE operational.sites SET assigned_pm_id = $2 WHERE site_id = $1", [w.depot, w.otherPm.userId]);
    expect((await share(w.pm, fileShare(site.uploadId))).status).toBe(403);
    const made = await shared(w.otherPm, fileShare(site.uploadId));
    expect([made.job, made.client.clientId]).toEqual([null, w.acme]);
    // A site's own document is listed and revoked by the site's manager alone, among the PMs.
    const listedBy = async (who: Person) =>
      (await call(who, "get", "/client-portal/shares")).body.data.map((s: { shareId: string }) => s.shareId);
    expect(await listedBy(w.otherPm)).toEqual([made.shareId]);
    expect(await listedBy(w.pm)).toEqual([]);
    expect(code(await revoke(w.pm, made.shareId))).toEqual([404, "NOT_FOUND"]);
    expect((await revoke(w.otherPm, made.shareId)).status).toBe(200);
  });

  it("asks the manager again under the lock, after the copy and at the share", async () => {
    const w = await world();
    const { uploadId, url } = await sending(w.pm, w.depot, PDF, "application/pdf", { jobId: w.live });
    const move = (to: Person) =>
      owner("UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, to.userId]);
    afterTaken = () => move(w.otherPm);
    const res = await complete(w.pm, uploadId);
    afterTaken = async () => {};
    expect(res.status).toBe(403);
    expect((await rowOf(uploadId)).storage_key).toBeNull();
    expect(await left(w.companyId)).toEqual([]);
    expect(await disk.inspect(incomingFileKey(w.companyId, uploadId))).toBeNull();
    await move(w.pm);
    expect((await put(url, PDF, "application/pdf")).status).toBe(204);
    expect((await complete(w.pm, uploadId)).status).toBe(200);
    const late = await whileHolding(lockJob(w.live), () => share(w.pm, fileShare(uploadId)), [
      ["UPDATE operational.jobs SET assigned_pm_id = $2, updated_at = now() WHERE job_id = $1", [w.live, w.otherPm.userId]],
    ]);
    expect(late.status).toBe(403);
    const siteDoc = await uploaded(w.ceo, w.yard, PDF, "application/pdf");
    const lockSite: [string, unknown[]] = ["SELECT 1 FROM operational.sites WHERE site_id = $1 FOR UPDATE", [w.yard]];
    const moved = await whileHolding(lockSite, () => share(w.pm, fileShare(siteDoc.uploadId)), [
      ["UPDATE operational.sites SET assigned_pm_id = $2 WHERE site_id = $1", [w.yard, w.otherPm.userId]],
    ]);
    expect(moved.status).toBe(403);
    expect(await sharesOf(w.companyId)).toBe(0);
  });

  it("shows staff the completed ones, and a client none that is not shared", async () => {
    const w = await world();
    const siteDoc = await uploaded(w.pm, w.depot, PDF, "application/pdf");
    const jobDoc = await uploaded(w.pm, w.depot, PNG, "image/png", { jobId: w.live });
    await sending(w.pm, w.depot, PDF, "application/pdf");
    await sending(w.pm, w.depot, PDF, "application/pdf", { jobId: w.live });
    const ids = (body: { data: { uploads: { uploadId: string }[] } }) => body.data.uploads.map((u) => u.uploadId);
    const ofSite = (await call(w.pm, "get", `/client-portal/shareable?siteId=${w.depot}`)).body;
    expect([ids(ofSite), ofSite.data.reports, ofSite.data.hasPortalAccess]).toEqual([[siteDoc.uploadId], [], true]);
    expect(ofSite.data.uploads[0]).toMatchObject({ keptAsItIs: true, uploadedBy: w.pm.userId, jobId: null });
    const second = await uploaded(w.pm, w.depot, PDF, "application/pdf", { jobId: w.live });
    // A job's documents are not cut to the reports' page.
    expect(ids((await call(w.pm, "get", `/client-portal/shareable?jobId=${w.live}&limit=1`)).body)).toEqual([
      second.uploadId, jobDoc.uploadId,
    ]);
    expect((await call(w.otherPm, "get", `/client-portal/shareable?siteId=${w.depot}`)).status).toBe(403);
    for (const query of ["", `?jobId=${w.live}&siteId=${w.depot}`]) {
      expect((await call(w.ceo, "get", `/client-portal/shareable${query}`)).status).toBe(400);
    }
    expect((await call(w.ceo, "get", `/client-portal/shareable?siteId=${randomUUID()}`)).status).toBe(404);
    expect((await portalCall(w.client, "get", "/documents")).body.data).toEqual([]);
    expect((await portalCall(w.client, "get", `/documents/${siteDoc.uploadId}`)).status).toBe(404);
  });

  it("limits what one person asks to upload, and counts no one else's", async () => {
    const w = await world();
    await owner(
      `INSERT INTO portal.uploads (company_id, upload_id, site_id, content_type, size_bytes, declared_size_bytes, uploaded_by)
       SELECT $1, gen_random_uuid(), $2, 'application/pdf', 10, 10, $3 FROM generate_series(1, 300)`,
      [w.companyId, w.depot, w.pm.userId],
    );
    const res = await asked(w.pm, w.depot, PDF, "application/pdf");
    expect(code(res)).toEqual([429, "RATE_LIMITED"]);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(86_000);
    expect((await asked(w.ceo, w.depot, PDF, "application/pdf")).status).toBe(201);
    expect(await uploadsOf(w.companyId)).toBe(301);
  });

  it("keeps the checked copy where the commit that names it fails, and the file sent", async () => {
    const w = await world();
    const { uploadId } = await sending(w.pm, w.depot, PHOTO, "image/jpeg");
    const before = copied.length;
    await owner(`CREATE FUNCTION public.test_fail_upload() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'the commit fails'; END $$`);
    try {
      await owner(`CREATE CONSTRAINT TRIGGER test_fail_upload AFTER UPDATE ON portal.uploads
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.upload_id = '${uploadId}') EXECUTE FUNCTION public.test_fail_upload()`);
      expect((await complete(w.pm, uploadId)).status).toBe(500);
    } finally {
      await owner("DROP TRIGGER IF EXISTS test_fail_upload ON portal.uploads");
      await owner("DROP FUNCTION public.test_fail_upload()");
    }
    const [taken, kept] = copied.slice(before) as [string, string];
    expect(await disk.inspect(taken)).toBeNull();
    expect(await disk.inspect(kept)).not.toBeNull();
    expect(await disk.inspect(incomingFileKey(w.companyId, uploadId))).not.toBeNull();
    const said = (message: string) => logged.filter((line) => line.includes(message) && line.includes(w.companyId));
    expect(said("upload_copy_commit_unknown")).toEqual([expect.stringContaining(kept.split("/")[2]!)]);
    // Both copies were logged by their object id before they were made, with no key.
    const started = said("upload_copy_started");
    expect(started).toHaveLength(2);
    for (const [index, key] of [taken, kept].entries()) {
      expect(started[index]).toContain(key.split("/")[2]);
      expect(started[index]).not.toContain("/files/");
    }
    expect((await complete(w.pm, uploadId)).status).toBe(200);
  });

  it("has the database name an upload's file once and share no other", async () => {
    const w = await world();
    const made = await uploaded(w.ceo, w.depot, PDF, "application/pdf");
    const open = await sending(w.ceo, w.depot, PDF, "application/pdf");
    const fresh = () => storedFileKey(w.companyId, randomUUID());
    const set = (uploadId: string, assignment: string, value: unknown) =>
      owner(`UPDATE portal.uploads SET ${assignment} WHERE upload_id = $1 AND $2::text IS NOT NULL`, [uploadId, value]);
    for (const [id, assignment, value] of [
      [made.uploadId, "storage_key = $2", fresh()],
      [made.uploadId, "size_bytes = 1 + length($2) * 0", "x"],
      [open.uploadId, "size_bytes = 1 + length($2) * 0", "x"],
      [open.uploadId, "site_id = $2::uuid", w.yard],
    ] as const) {
      await expect(set(id, assignment, value)).rejects.toMatchObject({ code: "23514" });
    }
    const gates = await w.job(w.acme, w.yard, w.pm, "Gates");
    await expect(
      owner(
        `INSERT INTO portal.uploads (company_id, upload_id, site_id, job_id, content_type, size_bytes, declared_size_bytes, uploaded_by)
         VALUES ($1, gen_random_uuid(), $2, $3, 'application/pdf', 10, 10, $4)`,
        [w.companyId, w.depot, gates, w.ceo.userId],
      ),
    ).rejects.toMatchObject({ constraint: "uploads_job_site" });
    const insert = (uploadId: string, key: string, siteId = w.depot) =>
      owner(
        `INSERT INTO portal.document_shares (company_id, client_id, site_id, kind, category, title, upload_id,
           storage_key, content_type, size_bytes, shared_by)
         VALUES ($1, $2, $3, 'file', 'certificate', 'x', $4, $5, 'application/pdf', $6, $7)`,
        [w.companyId, w.acme, siteId, uploadId, key, PDF.length, w.ceo.userId],
      );
    const refused = { constraint: "document_shares_completed_upload" };
    const key = (await rowOf(made.uploadId)).storage_key!;
    await expect(insert(open.uploadId, fresh())).rejects.toMatchObject(refused);
    await expect(insert(made.uploadId, fresh())).rejects.toMatchObject(refused);
    await expect(insert(made.uploadId, key, w.yard)).rejects.toMatchObject(refused);
    await insert(made.uploadId, key);
  });

  it("drops what was sent where the job can take no document, and keeps it through a passing fault", async () => {
    const w = await world();
    const sent1 = await sending(w.pm, w.depot, PDF, "application/pdf", { jobId: w.live });
    const incoming = incomingFileKey(w.companyId, sent1.uploadId);
    // The job held until the lock times out: nothing is final.
    const busy = await pools.owner.inTransaction(async (client) => {
      await client.query(...lockJob(w.live));
      return complete(w.pm, sent1.uploadId);
    });
    expect(busy.status).toBe(503);
    expect(await disk.inspect(incoming)).not.toBeNull();
    await owner(
      "UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x' WHERE job_id = $1",
      [w.live, w.ceo.userId],
    );
    // Another person's try is of an upload not found, and drops nothing.
    expect((await complete(w.ceo, sent1.uploadId)).status).toBe(404);
    expect(await disk.inspect(incoming)).not.toBeNull();
    expect(code(await complete(w.pm, sent1.uploadId))).toEqual([422, "NOT_SHAREABLE"]);
    expect(await disk.inspect(incoming)).toBeNull();
  });

  it("refuses a picture that comes out over the limit, and keeps nothing of it", async () => {
    const w = await world();
    const { uploadId } = await sending(w.pm, w.depot, PHOTO, "image/jpeg");
    stripsLarge = true;
    const res = await complete(w.pm, uploadId);
    stripsLarge = false;
    expect(code(res)).toEqual([422, "NOT_SHAREABLE"]);
    expect((await rowOf(uploadId)).storage_key).toBeNull();
    expect(await left(w.companyId)).toEqual([]);
    expect(await disk.inspect(incomingFileKey(w.companyId, uploadId))).toBeNull();
  });

  const older = (w: World, count: number, age: string) =>
    owner(
      `INSERT INTO portal.uploads (company_id, upload_id, site_id, content_type, size_bytes, declared_size_bytes, uploaded_by, created_at)
       SELECT $1, gen_random_uuid(), $2, 'application/pdf', 10, 10, $3, now() - $4::interval FROM generate_series(1, $5)`,
      [w.companyId, w.depot, w.pm.userId, age, count],
    );

  it("counts a week, and one person's asks one at a time", async () => {
    const w = await world();
    await older(w, 600, "2 days");
    const res = await asked(w.pm, w.depot, PDF, "application/pdf");
    expect(code(res)).toEqual([429, "RATE_LIMITED"]);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(4 * 86_400);

    // The bytes counted are those asked for, not those kept after stripping.
    const large = await world();
    await pools.owner.inTransaction(async (client) => {
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query(
        `INSERT INTO portal.uploads (company_id, upload_id, site_id, content_type, size_bytes, declared_size_bytes, uploaded_by)
         SELECT $1, gen_random_uuid(), $2, 'image/jpeg', 1, 10485760, $3 FROM generate_series(1, 205)`,
        [large.companyId, large.depot, large.pm.userId],
      );
    });
    expect(code(await asked(large.pm, large.depot, PDF, "application/pdf"))).toEqual([429, "RATE_LIMITED"]);

    const two = await world();
    await older(two, 299, "1 hour");
    const both = await Promise.all([
      asked(two.pm, two.depot, PDF, "application/pdf"),
      asked(two.pm, two.depot, PDF, "application/pdf"),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 429]);
  });

  it("shows a client a site's own document, and pages the site's uploads for staff", async () => {
    const w = await world();
    const first = await uploaded(w.pm, w.depot, PDF, "application/pdf");
    const second = await uploaded(w.pm, w.depot, PDF, "application/pdf");
    const page = async (query: string) => (await call(w.pm, "get", `/client-portal/shareable?siteId=${w.depot}&limit=1${query}`)).body;
    const one = await page("");
    const two = await page(`&cursor=${encodeURIComponent(one.pagination.nextCursor)}`);
    expect([...one.data.uploads, ...two.data.uploads].map((u: { uploadId: string }) => u.uploadId)).toEqual([
      second.uploadId, first.uploadId,
    ]);
    expect([one.pagination.hasMore, two.pagination.hasMore]).toEqual([true, false]);

    const made = await shared(w.pm, fileShare(first.uploadId));
    const listed = (await portalCall(w.client, "get", "/documents")).body.data;
    expect(listed.map((d: { shareId: string; job: unknown }) => [d.shareId, d.job])).toEqual([[made.shareId, null]]);
    const detail = await portalCall(w.client, "get", `/documents/${made.shareId}`);
    expect([detail.status, detail.body.data.job, detail.body.data.site.siteId]).toEqual([200, null, w.depot]);
    const link = await portalCall(w.client, "post", `/documents/${made.shareId}/download`);
    expect(((await download(link.body.data.url)).body as Buffer).equals(PDF)).toBe(true);
  });

  it("shows no upload of a cancelled job", async () => {
    const w = await world();
    const made = await uploaded(w.pm, w.depot, PDF, "application/pdf", { jobId: w.live });
    const shown = async () =>
      (await call(w.pm, "get", `/client-portal/shareable?jobId=${w.live}`)).body.data.uploads.map((u: { uploadId: string }) => u.uploadId);
    expect(await shown()).toEqual([made.uploadId]);
    await owner(
      "UPDATE operational.jobs SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancellation_reason = 'x' WHERE job_id = $1",
      [w.live, w.ceo.userId],
    );
    expect(await shown()).toEqual([]);
  });

  it("has the database keep each kept file to one owner", async () => {
    const w = await world();
    const r = await report(w);
    const done = await uploaded(w.ceo, w.depot, PDF, "application/pdf");
    const open = await sending(w.ceo, w.depot, PDF, "application/pdf");
    const kept = (await rowOf(done.uploadId)).storage_key!;
    const photo = await shared(w.ceo, photoShare(r.jpeg.fileId));
    const [copy] = await owner<{ storage_key: string }>("SELECT storage_key FROM portal.document_shares WHERE share_id = $1", [photo.shareId]);
    await expect(
      owner(
        `INSERT INTO portal.document_shares (company_id, client_id, site_id, job_id, kind, category, title,
           report_submission_id, source_file_id, storage_key, content_type, size_bytes, shared_by)
         VALUES ($1, $2, $3, $4, 'report_photo', 'site_photo', 'x', $5, $6, $7, 'image/jpeg', 10, $8)`,
        [w.companyId, w.acme, w.depot, w.live, r.id, r.jpeg.fileId, kept, w.ceo.userId],
      ),
    ).rejects.toMatchObject({ constraint: "document_shares_copy_only" });
    for (const key of [copy!.storage_key, r.png.key]) {
      await expect(
        owner("UPDATE portal.uploads SET storage_key = $2 WHERE upload_id = $1", [open.uploadId, key]),
      ).rejects.toMatchObject({ constraint: "uploads_own_copy" });
    }
  });
});
