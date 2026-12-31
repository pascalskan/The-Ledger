import { crc32, createInflate } from "node:zlib";
import { FileStorageError } from "./errors";

// PA6a-10, Phase 6a spec §4.5: a picture is copied with only what is needed to draw it. What is kept
// is a list and everything else goes. Every kept segment or chunk is rebuilt, or its length checked
// against its content, so that nothing rides along inside one, and the end of the picture ends the
// file. The picture's own data is never decoded to be written again: it is bit for bit the same.
// Known limit: bytes hidden inside a JPEG's entropy-coded data are not found without decoding it.

/** The picture cannot be parsed, is cut off, claims absurd sizes, or is not of the type named. */
export class UnreadablePictureError extends FileStorageError {
  constructor() {
    super("the picture cannot be read");
    this.name = "UnreadablePictureError";
  }
}

export const MAX_PICTURE_PIXELS = 250_000_000;
/** A progressive picture with the longest colour profile has a few hundred; a flood of tiny ones costs seconds. */
export const MAX_JPEG_SEGMENTS = 10_000;
/** What a PNG's data may unpack to: a small file can claim, and hold, far more. */
export const MAX_PNG_UNPACKED_BYTES = 256 * 1024 * 1024;

function fail(): never {
  throw new UnreadablePictureError();
}

/** `bytes` is read only to its end: every caller has checked the length. */
const startsWith = (bytes: Buffer, text: string) =>
  bytes.length >= text.length && bytes.toString("latin1", 0, text.length) === text;

// --- JPEG ---

const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);

function segment(marker: number, data: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}

/** The EXIF orientation, where it is one that changes how the picture is drawn. */
function orientationOf(tiff: Buffer): number | null {
  if (tiff.length < 8) return null;
  const little = startsWith(tiff, "II");
  if (!little && !startsWith(tiff, "MM")) return null;
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const directory = u32(4);
  if (u16(2) !== 42 || directory + 2 > tiff.length) return null;
  const count = u16(directory);
  for (let entry = 0; entry < count; entry += 1) {
    const at = directory + 2 + 12 * entry;
    if (at + 12 > tiff.length) return null;
    if (u16(at) !== 0x0112) continue;
    const value = u16(at + 8);
    return u16(at + 2) === 3 && u32(at + 4) === 1 && value >= 2 && value <= 8 ? value : null;
  }
  return null;
}

/** An EXIF segment holding the orientation and nothing else. */
function orientationSegment(orientation: number): Buffer {
  const data = Buffer.from("Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\0\0\0\0\0\0\0", "latin1");
  data.writeUInt16BE(orientation, 24);
  return segment(0xe1, data);
}

/** The components of a frame header, by id. */
function frameComponents(marker: number, data: Buffer): readonly number[] {
  const count = data[5] ?? 0;
  if (count < 1 || count > 4 || data.length !== 6 + 3 * count) fail();
  const precision = data[0]!;
  if (precision !== 8 && !(marker !== 0xc0 && precision === 12)) fail();
  const height = data.readUInt16BE(1);
  const width = data.readUInt16BE(3);
  if (height === 0 || width === 0 || height * width > MAX_PICTURE_PIXELS) fail();
  const ids: number[] = [];
  for (let at = 6; at < data.length; at += 3) {
    const [id, sampling, table] = [data[at]!, data[at + 1]!, data[at + 2]!];
    const [across, down] = [sampling >> 4, sampling & 15];
    if (ids.includes(id) || across < 1 || across > 4 || down < 1 || down > 4 || table > 3) fail();
    ids.push(id);
  }
  return ids;
}

/** Quantisation tables, one after another, to exactly the segment's end. */
function checkQuantisationTables(data: Buffer): void {
  let at = 0;
  do {
    const [precision, id] = [(data[at] ?? 0xff) >> 4, (data[at] ?? 0xff) & 15];
    if (precision > 1 || id > 3) fail();
    at += 1 + 64 * (precision + 1);
  } while (at < data.length);
  if (at !== data.length) fail();
}

/** Huffman tables, one after another, to exactly the segment's end. */
function checkHuffmanTables(data: Buffer): void {
  let at = 0;
  do {
    if (at + 17 > data.length || data[at]! >> 4 > 1 || (data[at]! & 15) > 3) fail();
    let symbols = 0;
    for (let length = 1; length <= 16; length += 1) symbols += data[at + length]!;
    if (symbols > 256) fail();
    at += 17 + symbols;
  } while (at < data.length);
  if (at !== data.length) fail();
}

/** Where the entropy-coded data that starts at `from` ends: at the first marker that is not part of it. */
function endOfScan(input: Buffer, from: number): number {
  let at = from;
  for (;;) {
    at = input.indexOf(0xff, at);
    if (at < 0 || at + 1 >= input.length) fail();
    const next = input[at + 1]!;
    // A stuffed zero or a restart marker; a fill byte; or the marker that ends the scan.
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) at += 2;
    else if (next === 0xff) at += 1;
    else return at;
  }
}

function jpeg(input: Buffer): Buffer {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) fail();
  // The kept segments and scans, in their order. None is longer than what it was made from.
  const kept = Buffer.allocUnsafe(input.length);
  let length = 0;
  const keep = (bytes: Buffer) => void (length += bytes.copy(kept, length));

  let components: readonly number[] | null = null;
  let scans = 0;
  let segments = 0;
  // Where the last scan ends in `kept`: what follows it draws nothing.
  let drawn = 0;
  let jfif: Buffer | null = null;
  let transform: number | null = null;
  let orientation: number | null = null;
  let exif = false;
  let at = 2;

  for (;;) {
    if (input[at] !== 0xff) fail();
    while (input[at] === 0xff) at += 1;
    const marker = input[at];
    at += 1;
    if (marker === 0xd9) break;
    // Reserved markers, restarts outside a scan and a second start of image are no part of a picture.
    if (marker === undefined || marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8)) fail();
    segments += 1;
    if (segments > MAX_JPEG_SEGMENTS) fail();
    if (at + 2 > input.length) fail();
    const size = input.readUInt16BE(at);
    if (size < 2 || at + size > input.length) fail();
    const data = input.subarray(at + 2, at + size);
    const whole = () => segment(marker, data);
    at += size;

    if (marker >= 0xc0 && marker <= 0xc2) {
      if (components !== null) fail();
      components = frameComponents(marker, data);
      keep(whole());
    } else if (marker === 0xc4) {
      checkHuffmanTables(data);
      keep(whole());
    } else if (marker === 0xdb) {
      checkQuantisationTables(data);
      keep(whole());
    } else if (marker === 0xdd) {
      if (data.length !== 2) fail();
      keep(whole());
    } else if (marker === 0xda) {
      const count = data[0] ?? 0;
      if (components === null || count < 1 || count > components.length || data.length !== 4 + 2 * count) fail();
      for (let index = 0; index < count; index += 1) if (!components.includes(data[1 + 2 * index]!)) fail();
      keep(whole());
      const end = endOfScan(input, at);
      keep(input.subarray(at, end));
      at = end;
      scans += 1;
      drawn = length;
    } else if (marker === 0xee) {
      // The colour headers are read before the first scan only, here as by a decoder.
      if (scans === 0 && data.length >= 12 && startsWith(data, "Adobe") && transform === null) {
        transform = data[11]!;
        if (transform > 2) fail();
        // Rebuilt: of all it held, only the colour transform is kept.
        const rebuilt = Buffer.from("Adobe\0\x64\0\0\0\0\0", "latin1");
        rebuilt[11] = transform;
        keep(segment(0xee, rebuilt));
      }
    } else if (marker === 0xe0) {
      if (scans === 0 && jfif === null && data.length >= 14 && startsWith(data, "JFIF\0")) jfif = data;
    } else if (marker === 0xe1) {
      if (!exif && startsWith(data, "Exif\0\0")) {
        exif = true;
        orientation = orientationOf(data.subarray(6));
      }
    } else if (!((marker >= 0xe2 && marker <= 0xef) || (marker >= 0xf0 && marker <= 0xfe))) {
      // Other kinds of frame, arithmetic coding, line counts and hierarchies: not read.
      fail();
    }
  }
  if (components === null || scans === 0) fail();

  const head: Buffer[] = [SOI];
  if (transform === null) {
    // Without a JFIF header, components named R, G and B are read as RGB: a new one would change the colours.
    if (jfif !== null || components.join() !== "82,71,66") {
      // The density alone is taken over; no thumbnail.
      const header = Buffer.from("JFIF\0\x01\x02\0\0\x01\0\x01\0\0", "latin1");
      if (jfif !== null && jfif[7]! <= 2) jfif.copy(header, 7, 7, 12);
      head.push(segment(0xe0, header));
    }
  } else if (jfif !== null && components.length === 3 && transform !== 1) {
    // The two headers disagree, and dropping the JFIF one would change the colours.
    fail();
  }
  if (orientation !== null) head.push(orientationSegment(orientation));
  return Buffer.concat([...head, kept.subarray(0, drawn), EOI]);
}

// --- PNG ---

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHUNK_TYPE = /^[A-Za-z]{4}$/;
/** By colour type: channels, and the depths it may have. */
const COLOUR_TYPES: Readonly<Record<number, readonly [number, readonly number[]]>> = {
  0: [1, [1, 2, 4, 8, 16]],
  2: [3, [8, 16]],
  3: [1, [1, 2, 4, 8]],
  4: [2, [8, 16]],
  6: [4, [8, 16]],
};

interface Header {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly colour: number;
  readonly interlaced: boolean;
}

function chunk(type: string, data: Buffer): Buffer {
  const whole = Buffer.allocUnsafe(data.length + 12);
  whole.writeUInt32BE(data.length, 0);
  whole.write(type, 4, "latin1");
  data.copy(whole, 8);
  whole.writeUInt32BE(crc32(whole.subarray(4, 8 + data.length)), 8 + data.length);
  return whole;
}

function header(data: Buffer): Header {
  const width = data.readUInt32BE(0);
  const height = data.readUInt32BE(4);
  const depth = data[8]!;
  const colour = data[9]!;
  if (width === 0 || height === 0 || width * height > MAX_PICTURE_PIXELS) fail();
  if (!COLOUR_TYPES[colour]?.[1].includes(depth) || data[10] !== 0 || data[11] !== 0 || data[12]! > 1) fail();
  return { width, height, depth, colour, interlaced: data[12] === 1 };
}

/** The bytes the data must unpack to: each row is one filter byte and its pixels, in one pass or Adam7's seven. */
function unpackedSize({ width, height, depth, colour, interlaced }: Header): number {
  const bits = COLOUR_TYPES[colour]![0] * depth;
  const passes: readonly (readonly [number, number, number, number])[] = interlaced
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];
  let size = 0;
  for (const [left, top, across, down] of passes) {
    const columns = Math.ceil((width - left) / across);
    const rows = Math.ceil((height - top) / down);
    if (columns > 0 && rows > 0) size += rows * (1 + Math.ceil((columns * bits) / 8));
  }
  return size;
}

/** How many bytes of `data` the zlib stream takes, which must unpack to exactly `expected` bytes. */
function streamLength(data: Buffer, expected: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const inflate = createInflate();
    let unpacked = 0;
    const refuse = () => {
      inflate.destroy();
      reject(new UnreadablePictureError());
    };
    inflate.on("data", (part: Buffer) => {
      unpacked += part.length;
      if (unpacked > expected) refuse();
    });
    inflate.on("error", refuse);
    inflate.on("end", () => (unpacked === expected ? resolve(inflate.bytesWritten) : refuse()));
    inflate.end(data);
  });
}

/** Whether a listed ancillary chunk has the length and values its kind allows: one that does not is dropped. */
function allowed(type: string, data: Buffer, { colour }: Header, entries: number): boolean {
  const byColour = (lengths: Readonly<Record<number, number>>) => data.length === lengths[colour];
  switch (type) {
    case "gAMA":
      return data.length === 4;
    case "cHRM":
      return data.length === 32;
    case "sRGB":
      return data.length === 1 && data[0]! <= 3;
    case "pHYs":
      return data.length === 9 && data[8]! <= 1;
    case "sBIT":
      return byColour({ 0: 1, 2: 3, 3: 3, 4: 2, 6: 4 });
    case "bKGD":
      return byColour({ 0: 2, 2: 6, 3: 1, 4: 2, 6: 6 }) && (colour !== 3 || data[0]! < entries);
    case "tRNS":
      return colour === 3 ? data.length >= 1 && data.length <= entries : byColour({ 0: 2, 2: 6 });
    default:
      return false;
  }
}

async function png(input: Buffer): Promise<Buffer> {
  if (!input.subarray(0, 8).equals(PNG_SIGNATURE)) fail();
  const before: Buffer[] = [PNG_SIGNATURE];
  const data: Buffer[] = [];
  const seen = new Set<string>();
  let head: Header | null = null;
  let entries = 0;
  let previous = "";
  let at = 8;

  for (;;) {
    if (at + 12 > input.length) fail();
    const size = input.readUInt32BE(at);
    if (size > input.length - at - 12) fail();
    const type = input.toString("latin1", at + 4, at + 8);
    if (!CHUNK_TYPE.test(type)) fail();
    const body = input.subarray(at + 8, at + 8 + size);
    const sound = crc32(input.subarray(at + 4, at + 8 + size)) === input.readUInt32BE(at + 8 + size);
    // An upper-case first letter: a chunk the picture cannot be drawn without.
    const critical = type.charCodeAt(0) < 0x61;
    at += 12 + size;
    if (critical && !sound) fail();

    if (head === null) {
      if (type !== "IHDR" || size !== 13) fail();
      head = header(body);
      before.push(chunk(type, body));
    } else if (type === "PLTE") {
      const { colour, depth } = head;
      if (entries !== 0 || data.length > 0 || colour === 0 || colour === 4) fail();
      if (size === 0 || size > 768 || size % 3 !== 0 || (colour === 3 && size / 3 > 1 << depth)) fail();
      entries = size / 3;
      // In a true-colour picture a palette is only a suggestion: nothing is drawn from it.
      if (colour === 3) before.push(chunk(type, body));
    } else if (type === "IDAT") {
      if (data.length > 0 && previous !== "IDAT") fail();
      if (head.colour === 3 && entries === 0) fail();
      data.push(body);
    } else if (type === "IEND") {
      if (size !== 0 || data.length === 0) fail();
      break;
    } else if (critical) {
      fail();
    } else if (sound && data.length === 0 && !seen.has(type) && allowed(type, body, head, entries)) {
      seen.add(type);
      before.push(chunk(type, body));
    }
    previous = type;
  }

  const expected = unpackedSize(head);
  if (expected > MAX_PNG_UNPACKED_BYTES) fail();
  let remaining = await streamLength(Buffer.concat(data), expected);
  // The chunks as they were, ending where the stream ends.
  const after: Buffer[] = [];
  for (const part of data) {
    if (remaining === 0) break;
    const taken = part.subarray(0, remaining);
    remaining -= taken.length;
    if (taken.length > 0) after.push(chunk("IDAT", taken));
  }
  return Buffer.concat([...before, ...after, chunk("IEND", Buffer.alloc(0))]);
}

/** The picture without its metadata, in the type named. Anything else, HEIC and PDF among it, is refused. */
export async function withoutMetadata(input: Buffer, contentType: string): Promise<Buffer> {
  if (contentType === "image/jpeg") return jpeg(input);
  if (contentType === "image/png") return png(input);
  return fail();
}
