import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, mkdir, open, realpath, rename, unlink, type FileHandle } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Request, RequestHandler, Response } from "express";
import { AppError, ForbiddenError, NotFoundError } from "../errors/app-error";
import { ClientGoneError } from "../errors/platform-errors";
import { FileStorageError } from "./errors";
import { EXTENSIONS, isContentType, isFileKey, isIncomingKey, MAX_FILE_BYTES, URL_LIFETIME_SECONDS } from "./keys";
import { UnreadablePictureError, withoutMetadata } from "./pictures";
import { createUrlSigner, type VerifiedUrl } from "./signed-url";
import type { PlatformFileStorage } from "./types";

// The development adapter (Phase 4 spec §6.5): objects are files under `root`. Nothing is created
// on disk until the first write. Uploads and copies are written beside the target as a `.part` file,
// so a target is always one whole file. An upload is renamed over its target; a copy is linked to its
// name, which fails where the name is taken: a copy never replaces an object. A `.part` matches no key.
// Known limit: Windows refuses to rename over a file that is open, so an upload to a key whose
// download stalls for longer than the retries fails. Nothing downloads an `incoming/` object today.

export interface LocalDiskOptions {
  readonly root: string;
  /** Milliseconds since the epoch. */
  readonly clock: () => number;
}

const HEAD_BYTES = 16;
/** Windows refuses a rename or delete for a moment while another process has the file open. */
const TRANSIENT = new Set(["EPERM", "EACCES", "EBUSY"]);
const ATTEMPTS = 20;
const RETRY_MS = 25;
/** The codes of a download whose client left. Anything else is a fault of ours. */
const CLIENT_LEFT = new Set(["ERR_STREAM_PREMATURE_CLOSE", "ERR_STREAM_UNABLE_TO_PIPE", "ECONNRESET", "EPIPE"]);

const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;
const isAbsent = (error: unknown) => codeOf(error) === "ENOENT";
/** A system code such as EIO: it names no path, unlike the message it came with. */
const safeCode = (error: unknown) => {
  const code = codeOf(error);
  return typeof code === "string" ? code : "unknown";
};

/** Errors of our own pass; anything else (its message names a path) is replaced. */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof FileStorageError || error instanceof AppError || error instanceof ClientGoneError) throw error;
    throw new FileStorageError(`the operation failed (${safeCode(error)})`);
  }
}

async function statIfPresent(target: string) {
  try {
    return await lstat(target);
  } catch (error) {
    if (isAbsent(error)) return null;
    throw error;
  }
}

/** A real folder, where its name says it is: not a link or junction to somewhere else. */
async function assertPlainFolder(folder: string): Promise<void> {
  if (!(await lstat(folder)).isDirectory() || (await realpath(folder)) !== folder) {
    throw new FileStorageError("a folder under the root is not a plain folder");
  }
}

async function retried(work: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= ATTEMPTS || !TRANSIENT.has(String(codeOf(error)))) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

async function writeAll(handle: FileHandle, chunk: Buffer): Promise<void> {
  for (let offset = 0; offset < chunk.length; ) {
    offset += (await handle.write(chunk, offset, chunk.length - offset)).bytesWritten;
  }
}

/** Of two checked keys: the first segment is the company. */
function assertSameCompany(from: string, to: string): void {
  if (from.slice(0, from.indexOf("/")) !== to.slice(0, to.indexOf("/"))) {
    throw new FileStorageError("the keys are of two companies");
  }
}

/** Gives a finished part its name, in one step that fails where the name is taken. */
async function publish(part: string, target: string): Promise<void> {
  try {
    await retried(() => link(part, target));
  } catch (error) {
    if (codeOf(error) === "EEXIST") throw new FileStorageError("there is an object under the key already");
    throw error;
  }
}

const partOf = (target: string) => `${target}.${randomBytes(8).toString("hex")}.part`;

const hasBody = (req: IncomingMessage) =>
  req.headers["transfer-encoding"] !== undefined || Number(req.headers["content-length"] ?? 0) > 0;

// A picture is held in memory while its metadata is removed: one at a time in the process.
let pictureQueue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const turn = pictureQueue.then(work);
  pictureQueue = turn.catch(() => undefined);
  return turn;
}

const tooLarge = () => new AppError("PAYLOAD_TOO_LARGE", 413, "Request body is too large.");
const tooShort = () => new AppError("BAD_REQUEST", 400, "The request could not be processed.");

export function createLocalDiskStorage({ root, clock }: LocalDiskOptions): PlatformFileStorage {
  const base = path.resolve(root);
  const signer = createUrlSigner(clock);

  /**
   * The path of a key, its folders checked. Null when a folder is absent and `create` is false.
   * Folders are made one level at a time, each checked before the next is made inside it.
   */
  async function locate(key: string, create: boolean): Promise<string | null> {
    if (!isFileKey(key)) throw new FileStorageError("the key is not in the accepted form");
    const [company, area, name] = key.split("/") as [string, string, string];
    if (create) await mkdir(base, { recursive: true });
    let folder: string;
    try {
      folder = await realpath(base);
    } catch (error) {
      if (isAbsent(error)) return null;
      throw error;
    }
    for (const segment of [company, area]) {
      folder = path.join(folder, segment);
      if (create) {
        await mkdir(folder).catch((error: unknown) => {
          if (codeOf(error) !== "EEXIST") throw error;
        });
      } else if ((await statIfPresent(folder)) === null) {
        return null;
      }
      await assertPlainFolder(folder);
    }
    const target = path.join(folder, name);
    const existing = await statIfPresent(target);
    if (existing !== null && !existing.isFile()) throw new FileStorageError("the object is not a regular file");
    return target;
  }

  /** Null when there is no such object. The caller closes the handle. */
  async function openObject(key: string): Promise<{ handle: FileHandle; byteSize: number } | null> {
    const target = await locate(key, false);
    if (target === null) return null;
    let handle: FileHandle;
    try {
      handle = await open(target, "r");
    } catch (error) {
      if (isAbsent(error)) return null;
      throw error;
    }
    try {
      return { handle, byteSize: (await handle.stat()).size };
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  }

  /** Streams the body to a `.part` file and renames it over the target only at the exact size. */
  async function receive(req: Request, key: string, byteSize: number): Promise<void> {
    const encoding = req.headers["content-encoding"];
    if (encoding !== undefined && encoding.trim().toLowerCase() !== "identity") {
      throw new AppError("UNSUPPORTED_MEDIA_TYPE", 415, "The request body's encoding is not supported.");
    }
    const limit = Math.min(byteSize, MAX_FILE_BYTES);
    const declared = req.headers["content-length"];
    if (declared !== undefined && Number(declared) !== byteSize) throw Number(declared) > byteSize ? tooLarge() : tooShort();

    const target = (await locate(key, true))!;
    const part = partOf(target);
    let handle: FileHandle | undefined = await open(part, "wx");
    let renamed = false;
    try {
      let received = 0;
      try {
        // Leaving the loop must not destroy the request: its socket still has to carry the answer.
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          received += (chunk as Buffer).length;
          if (received > limit) throw tooLarge();
          await writeAll(handle, chunk as Buffer);
        }
      } catch (error) {
        if (req.aborted || req.socket.destroyed) throw new ClientGoneError();
        throw error;
      }
      if (!req.complete) throw new ClientGoneError();
      if (received !== byteSize) throw tooShort();
      await handle.close();
      handle = undefined;
      await retried(() => rename(part, target));
      renamed = true;
    } finally {
      await handle?.close().catch(() => undefined);
      // A part that cannot be removed now is left: it matches no key.
      if (!renamed) await retried(() => unlink(part)).catch(() => undefined);
    }
  }

  async function send(res: Response, { key, contentType }: VerifiedUrl): Promise<void> {
    const object = await openObject(key);
    if (object === null) throw new NotFoundError();
    const name = key.slice(key.lastIndexOf("/") + 1);
    res.status(200);
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", object.byteSize);
    res.setHeader("Content-Disposition", `attachment; filename="${name}.${EXTENSIONS[contentType]}"`);
    const stream = object.handle.createReadStream();
    try {
      await pipeline(stream, res);
    } catch (error) {
      if (CLIENT_LEFT.has(String(codeOf(error)))) throw new ClientGoneError();
      throw new FileStorageError(`the object could not be read (${safeCode(error)})`);
    } finally {
      // Closes the handle, also where the pipeline never began.
      stream.destroy();
    }
  }

  /** Null when there is no such object. One past the limit of an upload is not read. */
  async function readPicture(key: string): Promise<Buffer | null> {
    const object = await openObject(key);
    if (object === null) return null;
    try {
      if (object.byteSize > MAX_FILE_BYTES) throw new UnreadablePictureError();
      const bytes = Buffer.alloc(object.byteSize);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await object.handle.read(bytes, length, bytes.length - length, length);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      return bytes.subarray(0, length);
    } finally {
      await object.handle.close();
    }
  }

  /** Writes a new object, whole or not at all. An object that is there is never written over. */
  async function createObject(key: string, bytes: Buffer): Promise<void> {
    const target = (await locate(key, true))!;
    const part = partOf(target);
    const handle = await open(part, "wx");
    try {
      await writeAll(handle, bytes);
      await handle.close();
      await publish(part, target);
    } finally {
      // Closing a closed handle does nothing.
      await handle.close().catch(() => undefined);
      await retried(() => unlink(part)).catch(() => undefined);
    }
  }

  const route: RequestHandler = (req, res, next) => {
    guarded(async () => {
      // `req.url` is the raw text below the mount point: nothing has decoded it.
      const verified = signer.verify(req.method, req.url);
      if (verified === null) throw new ForbiddenError();
      if (req.method === "PUT") {
        await receive(req, verified.key, verified.byteSize!);
        res.status(204).end();
      } else {
        await send(res, verified);
      }
    }).catch((error: unknown) => {
      // A refusal can leave a body unread: the connection ends with the answer.
      if (hasBody(req) && !res.headersSent) res.setHeader("Connection", "close");
      next(error);
    });
  };

  return Object.freeze<PlatformFileStorage>({
    route,

    signUpload: async (key, contentType, byteSize) => {
      if (!isIncomingKey(key)) throw new FileStorageError("an upload is signed for an incoming key only");
      if (!isContentType(contentType)) throw new FileStorageError("the content type is not accepted");
      if (!Number.isInteger(byteSize) || byteSize < 1 || byteSize > MAX_FILE_BYTES) {
        throw new FileStorageError("the size is not accepted");
      }
      return signer.sign("PUT", key, contentType, byteSize);
    },

    signDownload: async (key, contentType, lifetimeSeconds = URL_LIFETIME_SECONDS) => {
      if (!isFileKey(key)) throw new FileStorageError("the key is not in the accepted form");
      if (!isContentType(contentType)) throw new FileStorageError("the content type is not accepted");
      if (!Number.isInteger(lifetimeSeconds) || lifetimeSeconds < 1 || lifetimeSeconds > URL_LIFETIME_SECONDS) {
        throw new FileStorageError("the link's life is not accepted");
      }
      return signer.sign("GET", key, contentType, undefined, lifetimeSeconds);
    },

    copy: (from, to) =>
      guarded(async () => {
        if (!isFileKey(to)) throw new FileStorageError("the key is not in the accepted form");
        if (isFileKey(from)) assertSameCompany(from, to);
        const source = await locate(from, false);
        if (source === null || (await statIfPresent(source)) === null) return false;
        const target = (await locate(to, true))!;
        const part = partOf(target);
        try {
          try {
            await copyFile(source, part, constants.COPYFILE_EXCL);
          } catch (error) {
            if (isAbsent(error)) return false;
            throw error;
          }
          await publish(part, target);
          return true;
        } finally {
          await retried(() => unlink(part)).catch(() => undefined);
        }
      }),

    copyWithoutMetadata: (from, to, contentType) =>
      guarded(async () => {
        // An incoming object can still be written by its upload URL: a checked copy never goes there.
        if (!isFileKey(to) || isIncomingKey(to)) throw new FileStorageError("the key is not in the accepted form");
        if (isFileKey(from)) assertSameCompany(from, to);
        return oneAtATime(async () => {
          const source = await readPicture(from);
          if (source === null) return false;
          await createObject(to, await withoutMetadata(source, contentType));
          return true;
        });
      }),

    inspect: (key) =>
      guarded(async () => {
        const object = await openObject(key);
        if (object === null) return null;
        try {
          const head = Buffer.alloc(HEAD_BYTES);
          let length = 0;
          while (length < HEAD_BYTES) {
            const { bytesRead } = await object.handle.read(head, length, HEAD_BYTES - length, length);
            if (bytesRead === 0) break;
            length += bytesRead;
          }
          return { byteSize: object.byteSize, head: head.subarray(0, length) };
        } finally {
          await object.handle.close();
        }
      }),

    delete: (key) =>
      guarded(async () => {
        const target = await locate(key, false);
        if (target === null) return;
        await retried(() => unlink(target)).catch((error: unknown) => {
          if (!isAbsent(error)) throw error;
        });
      }),
  });
}
