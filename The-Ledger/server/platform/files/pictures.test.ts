import { randomBytes } from "node:crypto";
import { constants, crc32, deflateRawSync, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { MAX_JPEG_SEGMENTS, UnreadablePictureError, withoutMetadata } from "./pictures";

// PA6a-10 (Phase 6a spec §4.5): every picture here is built by hand, with something planted
// wherever it could be carried. `SECRET` marks each planted value.

const bytes = (...parts: (Buffer | string | number[])[]) =>
  Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))));
const u16 = (n: number) => [n >> 8, n & 255];

// --- JPEG ---

const seg = (marker: number, ...data: (Buffer | string | number[])[]) => {
  const body = bytes(...data);
  return bytes([0xff, marker], u16(body.length + 2), body);
};
const SOI = bytes([0xff, 0xd8]);
const EOI = bytes([0xff, 0xd9]);
const jfif = (extra = "") => seg(0xe0, "JFIF\0", [1, 1, 1], u16(300), u16(300), [0, 0], extra);
const dqt = seg(0xdb, [0], Array<number>(64).fill(7));
const frame = (marker = 0xc0, ids = [1, 2, 3], height = 8, width = 8) =>
  seg(marker, [8], u16(height), u16(width), [ids.length], ids.flatMap((id) => [id, 0x11, 0]));
const dht = seg(0xc4, [0x00, 1, ...Array<number>(15).fill(0), 0]);
const sos = (ids = [1, 2, 3]) => seg(0xda, [ids.length], ids.flatMap((id) => [id, 0]), [0, 63, 0]);
/** Entropy data with stuffed zeros, a restart marker and fill bytes before it and before the next marker. */
const scan = bytes([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff, 0xd1, 0x78, 0xff, 0x00, 0xff, 0xff]);

function exif(orientation: number, little: boolean): Buffer {
  const n16 = (n: number) => (little ? [n & 255, n >> 8] : u16(n));
  const n32 = (n: number) => (little ? [n & 255, (n >> 8) & 255, 0, 0] : [0, 0, ...u16(n)]);
  return seg(
    0xe1,
    "Exif\0\0",
    little ? "II" : "MM",
    n16(42),
    n32(8),
    n16(2),
    [...n16(0x8825), ...n16(4), ...n32(1), ...n32(38)],
    [...n16(0x0112), ...n16(3), ...n32(1), ...n16(orientation), 0, 0],
    n32(0),
    "SECRET-gps 51.5N 0.1W; SECRET-thumbnail",
    [0xff, 0xd8, 0xff, 0xd9],
  );
}

const baseline = bytes(SOI, jfif(), dqt, frame(), dht, sos(), scan, EOI);
const planted = bytes(
  SOI,
  jfif("SECRET-jfif-thumbnail"),
  exif(6, true),
  seg(0xe1, "http://ns.adobe.com/xap/1.0/\0<x>SECRET-xmp</x>"),
  seg(0xe2, "ICC_PROFILE\0\x01\x01", "SECRET-profile-text"),
  seg(0xed, "Photoshop 3.0\0SECRET-iptc"),
  seg(0xfe, "SECRET-comment"),
  dqt,
  frame(0xc2),
  dht,
  sos([1]),
  scan,
  seg(0xfe, "SECRET-between-scans"),
  seg(0xdd, [0, 4]),
  [0xff, 0xff],
  dht,
  sos([2, 3]),
  scan,
  EOI,
  "SECRET-motion-video",
  [0xff, 0xd8, 0xff, 0xd9],
);

/** Each scan's entropy-coded data, byte for byte. */
function scans(picture: Buffer): Buffer[] {
  const found: Buffer[] = [];
  let at = 2;
  while (at < picture.length) {
    while (picture[at + 1] === 0xff) at += 1;
    const marker = picture[at + 1]!;
    if (marker === 0xd9) break;
    const size = picture.readUInt16BE(at + 2);
    at += 2 + size;
    if (marker !== 0xda) continue;
    let end = at;
    while (!(picture[end] === 0xff && ![0x00, 0xff].includes(picture[end + 1]!) && (picture[end + 1]! & 0xf8) !== 0xd0)) end += 1;
    found.push(picture.subarray(at, end));
    at = end;
  }
  return found;
}

const jpeg = (input: Buffer) => withoutMetadata(input, "image/jpeg");
const png = (input: Buffer) => withoutMetadata(input, "image/png");
const refused = async (work: Promise<unknown>) => expect(work).rejects.toBeInstanceOf(UnreadablePictureError);
const newExif = (orientation: number) =>
  seg(0xe1, "Exif\0\0MM", [0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
const newJfif = (units = 1, density = 300) => seg(0xe0, "JFIF\0", [1, 2, units], u16(density), u16(density), [0, 0]);

describe("JPEG", () => {
  it("keeps only what draws the picture, with every scan bit for bit", async () => {
    const out = await jpeg(planted);
    expect(out.toString("latin1")).not.toContain("SECRET");
    expect(out).toEqual(
      bytes(SOI, newJfif(), newExif(6), dqt, frame(0xc2), dht, sos([1]), scan, seg(0xdd, [0, 4]), dht, sos([2, 3]), scan, EOI),
    );
    expect(scans(planted)).toHaveLength(2);
    expect(scans(out)).toEqual(scans(planted));
  });

  it.each([true, false])("keeps an orientation that turns the picture, alone (little-endian: %s)", async (little) => {
    const source = (orientation: number) => bytes(SOI, exif(orientation, little), dqt, frame(), dht, sos(), scan, EOI);
    for (const orientation of [2, 8]) {
      expect((await jpeg(source(orientation))).includes(newExif(orientation))).toBe(true);
    }
    for (const orientation of [0, 1, 9]) expect((await jpeg(source(orientation))).includes("Exif")).toBe(false);
  });

  it("drops an EXIF block that cannot be read, and keeps the picture", async () => {
    for (const block of ["Exif\0\0", "Exif\0\0II*\0\xff\xff\xff\xff", "Exif\0\0MM\0*\0\0\0\x08\xff\xff"]) {
      const out = await jpeg(bytes(SOI, seg(0xe1, block), dqt, frame(), dht, sos(), scan, EOI));
      expect(out.includes("Exif")).toBe(false);
    }
  });

  it("writes a new JFIF header where there is no Adobe segment, but not over RGB components", async () => {
    const without = (ids: number[]) => bytes(SOI, dqt, frame(0xc0, ids), dht, sos(ids), scan, EOI);
    expect((await jpeg(without([1, 2, 3]))).includes(newJfif(0, 1))).toBe(true);
    expect(await jpeg(without([82, 71, 66]))).toEqual(without([82, 71, 66]));
  });

  it("rebuilds an Adobe segment to its colour transform, and then writes no JFIF header", async () => {
    const adobe = (transform: number, extra = "") => seg(0xee, "Adobe", u16(100), "SE", "CR", [transform], extra);
    const source = bytes(SOI, adobe(1, "SECRET-adobe"), adobe(0, "SECRET-second"), dqt, frame(), dht, sos(), scan, EOI);
    const out = await jpeg(source);
    expect(out).toEqual(bytes(SOI, seg(0xee, "Adobe", u16(100), [0, 0, 0, 0], [1]), dqt, frame(), dht, sos(), scan, EOI));
    await refused(jpeg(bytes(SOI, jfif(), adobe(0), dqt, frame(), dht, sos(), scan, EOI)));
    await refused(jpeg(bytes(SOI, adobe(3), dqt, frame(), dht, sos(), scan, EOI)));
  });

  it("drops what follows the last scan, tables and late colour headers among it", async () => {
    const adobe = seg(0xee, "Adobe", u16(100), [0, 0, 0, 0], [0]);
    const tail = [dqt, dht, seg(0xdd, [0, 4]), adobe, jfif(), seg(0xfe, "SECRET")];
    expect(await jpeg(bytes(SOI, jfif(), dqt, frame(), dht, sos(), scan, ...tail, EOI))).toEqual(
      bytes(SOI, newJfif(), dqt, frame(), dht, sos(), scan, EOI),
    );
  });

  it("is refused above the limit of segments, which a long profile and many scans are far within", async () => {
    const profile = Array<Buffer>(255).fill(seg(0xe2, "ICC_PROFILE\0"));
    const passes = Array<Buffer>(64).fill(bytes(dht, sos(), scan));
    await jpeg(bytes(SOI, ...profile, dqt, frame(0xc2), ...passes, EOI));
    const comments = (count: number) => Array<Buffer>(count).fill(seg(0xfe));
    // With the frame and the scan header: the limit exactly, then one more.
    await jpeg(bytes(SOI, ...comments(MAX_JPEG_SEGMENTS - 2), frame(), sos(), scan, EOI));
    await refused(jpeg(bytes(SOI, ...comments(MAX_JPEG_SEGMENTS - 1), frame(), sos(), scan, EOI)));
  });

  it("is refused when it is cut off anywhere", async () => {
    for (let length = 0; length < baseline.length; length += 1) await refused(jpeg(baseline.subarray(0, length)));
    const progressive = bytes(SOI, frame(0xc2), dht, sos([1]), scan, dht, sos([2]), scan, EOI);
    for (let length = 0; length < progressive.length; length += 1) await refused(jpeg(progressive.subarray(0, length)));
  });

  it.each([
    ["no frame", bytes(SOI, dqt, EOI)],
    ["no scan", bytes(SOI, frame(), EOI)],
    ["a scan before the frame", bytes(SOI, sos(), scan, frame(), EOI)],
    ["two frames", bytes(SOI, frame(), frame(), sos(), scan, EOI)],
    ["a scan of a component the frame lacks", bytes(SOI, frame(), sos([9]), scan, EOI)],
    ["arithmetic coding", bytes(SOI, frame(0xc9), sos(), scan, EOI)],
    ["a line count", bytes(SOI, frame(), sos(), scan, seg(0xdc, [0, 8]), EOI)],
    ["no height", bytes(SOI, frame(0xc0, [1], 0, 8), sos([1]), scan, EOI)],
    ["an absurd size", bytes(SOI, frame(0xc0, [1], 65535, 65535), sos([1]), scan, EOI)],
    ["a frame with a rider", bytes(SOI, seg(0xc0, [8], u16(8), u16(8), [1, 1, 0x11, 0], [9, 0x11, 0]), sos([1]), scan, EOI)],
    ["quantisation tables with a rider", bytes(SOI, seg(0xdb, [0], Array<number>(64).fill(7), "SECRET"), frame(), sos(), scan, EOI)],
    ["Huffman tables with a rider", bytes(SOI, seg(0xc4, [0], Array<number>(16).fill(0), "SECRET"), frame(), sos(), scan, EOI)],
    ["a restart interval with a rider", bytes(SOI, seg(0xdd, [0, 4], "SECRET"), frame(), sos(), scan, EOI)],
    ["a scan header with a rider", bytes(SOI, frame(), seg(0xda, [1, 1, 0, 0, 63, 0], "SECRET"), scan, EOI)],
    ["stray bytes between segments", bytes(SOI, "SECRET", frame(), sos(), scan, EOI)],
    ["a second start of image", bytes(SOI, SOI, frame(), sos(), scan, EOI)],
    ["a length past the end", bytes(SOI, [0xff, 0xe2, 0xff, 0xff])],
    ["a length under two", bytes(SOI, [0xff, 0xe2, 0, 1, 0, 0])],
  ])("is refused with %s", async (_name, picture) => {
    await refused(jpeg(picture));
  });

  it("does not take long over hostile files of the largest size", async () => {
    const size = 10 * 1024 * 1024;
    const started = performance.now();
    await refused(jpeg(bytes(SOI, Buffer.alloc(size - 2, 0xff))));
    await refused(jpeg(bytes(SOI, frame(), sos(), Buffer.alloc(size, 0xff))));
    const tiny = Buffer.alloc(size, Buffer.from([0xff, 0xfe, 0, 2]));
    await refused(jpeg(bytes(SOI, tiny, frame(), sos(), scan, EOI)));
    expect(performance.now() - started).toBeLessThan(8000);
  });
});

// --- PNG ---

const SIGNATURE = bytes([0x89], "PNG\r\n", [0x1a, 0x0a]);
function chunk(type: string, data: Buffer | string | number[] = []): Buffer {
  const body = bytes(type, data);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(body.length - 4, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
function ihdr(width: number, height: number, depth: number, colour: number, interlace = 0) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data.set([depth, colour, 0, 0, interlace], 8);
  return chunk("IHDR", data);
}
const IEND = chunk("IEND");
/** 4 × 3, true colour: three rows of a filter byte and twelve bytes. */
const zdata = deflateSync(Buffer.from([...Array(3)].flatMap(() => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])));
const plain = bytes(SIGNATURE, ihdr(4, 3, 8, 2), chunk("IDAT", zdata), IEND);
const idat = (picture: Buffer) => {
  const found: Buffer[] = [];
  for (let at = 8; at < picture.length; at += 12 + picture.readUInt32BE(at)) {
    if (picture.toString("latin1", at + 4, at + 8) === "IDAT") found.push(picture.subarray(at + 8, at + 8 + picture.readUInt32BE(at)));
  }
  return Buffer.concat(found);
};

describe("PNG", () => {
  const kept = [
    chunk("gAMA", [0, 0, 0xb1, 0x8f]),
    chunk("cHRM", Array<number>(32).fill(1)),
    chunk("sRGB", [0]),
    chunk("sBIT", [8, 8, 8]),
    chunk("bKGD", [0, 1, 0, 2, 0, 3]),
    chunk("tRNS", [0, 1, 0, 2, 0, 3]),
    chunk("pHYs", [0, 0, 11, 19, 0, 0, 11, 19, 1]),
  ];

  it("keeps the listed chunks and the picture's data, and nothing else", async () => {
    const source = bytes(
      SIGNATURE,
      ihdr(4, 3, 8, 2),
      chunk("tEXt", "Comment\0SECRET-comment"),
      chunk("zTXt", "XML:com.adobe.xmp\0\0SECRET-xmp"),
      chunk("iCCP", "SECRET-profile\0\0"),
      chunk("eXIf", "MM\0*SECRET-gps"),
      chunk("tIME", "SECRET!"),
      chunk("prVt", "SECRET-private"),
      chunk("PLTE", "SECRET-SE"),
      ...kept,
      chunk("gAMA", "SECR"),
      chunk("IDAT", zdata.subarray(0, 5)),
      chunk("IDAT", bytes(zdata.subarray(5), "SECRET-after-stream")),
      chunk("IDAT", "SECRET-own-chunk"),
      chunk("tEXt", "SECRET-late"),
      IEND,
      "SECRET-after-the-end",
    );
    const out = await png(source);
    expect(out.toString("latin1")).not.toContain("SECRET");
    expect(out).toEqual(
      bytes(SIGNATURE, ihdr(4, 3, 8, 2), ...kept, chunk("IDAT", zdata.subarray(0, 5)), chunk("IDAT", zdata.subarray(5)), IEND),
    );
    expect(idat(out)).toEqual(zdata);
  });

  it.each(["gAMA", "cHRM", "sRGB", "sBIT", "bKGD", "tRNS", "pHYs"])("drops a %s chunk with a rider", async (type) => {
    const original = kept.find((c) => c.toString("latin1", 4, 8) === type)!;
    const fat = chunk(type, bytes(original.subarray(8, original.length - 4), "SECRET"));
    const out = await png(bytes(SIGNATURE, ihdr(4, 3, 8, 2), fat, chunk("IDAT", zdata), IEND));
    expect(out).toEqual(plain);
  });

  it("keeps the palette of a palette picture, and its transparency to the palette's length", async () => {
    const data = chunk("IDAT", deflateSync(Buffer.from([0, 0b01000000])));
    const head = ihdr(4, 1, 2, 3);
    const palette = chunk("PLTE", [1, 2, 3, 4, 5, 6]);
    const source = bytes(SIGNATURE, head, palette, chunk("tRNS", [0, 128]), chunk("bKGD", [1]), data, IEND);
    expect(await png(source)).toEqual(source);
    const over = bytes(SIGNATURE, head, palette, chunk("tRNS", "SECRET"), chunk("bKGD", [9]), data, IEND);
    expect(await png(over)).toEqual(bytes(SIGNATURE, head, palette, data, IEND));
    await refused(png(bytes(SIGNATURE, head, data, IEND)));
  });

  it("measures an interlaced picture by its seven passes", async () => {
    // 8 × 8 grey, 8-bit: passes of 1×1, 1×1, 2×1, 2×2, 4×2, 4×4 and 8×4 pixels.
    const passes: [number, number][] = [[1, 1], [1, 1], [2, 1], [2, 2], [4, 2], [4, 4], [8, 4]];
    const raw = Buffer.alloc(passes.reduce((sum, [w, h]) => sum + h * (1 + w), 0));
    const source = bytes(SIGNATURE, ihdr(8, 8, 8, 0, 1), chunk("IDAT", deflateSync(raw)), IEND);
    expect(await png(source)).toEqual(source);
    await refused(png(bytes(SIGNATURE, ihdr(8, 8, 8, 0, 0), chunk("IDAT", deflateSync(raw)), IEND)));
  });

  it("finds the stream's end in data far larger than one inflate buffer", async () => {
    const [width, height] = [700, 500];
    const raw = randomBytes(height * (1 + width));
    for (let row = 0; row < height; row += 1) raw[row * (1 + width)] = 0;
    const big = deflateSync(raw);
    const source = bytes(SIGNATURE, ihdr(width, height, 8, 0), chunk("IDAT", bytes(big, randomBytes(300_000), "SECRET")), IEND);
    const out = await png(source);
    expect(idat(out).equals(big)).toBe(true);
    expect(out.length).toBeLessThan(big.length + 100);
  });

  it("is refused when it is cut off anywhere", async () => {
    for (let length = 0; length < plain.length; length += 1) await refused(png(plain.subarray(0, length)));
  });

  it("stops unpacking at the size the header claims", async () => {
    // A stream with no end: the same flushed block, about nine gigabytes of zeros in under 10 MiB.
    const block = deflateRawSync(Buffer.alloc(1024 * 1024), { finishFlush: constants.Z_SYNC_FLUSH });
    const endless = Buffer.alloc(block.length * Math.floor((9 * 1024 * 1024) / block.length), block);
    const source = bytes(SIGNATURE, ihdr(4, 3, 8, 2), chunk("IDAT", bytes([0x78, 0x9c], endless)), IEND);
    const started = performance.now();
    await refused(png(source));
    expect(performance.now() - started).toBeLessThan(2000);
  }, 60_000);

  it("does not take long over a file of the largest size made of tiny chunks", async () => {
    const size = 10 * 1024 * 1024;
    const tiny = (type: string) => Buffer.alloc(size - (size % 12), chunk(type));
    const started = performance.now();
    expect(await png(bytes(SIGNATURE, ihdr(4, 3, 8, 2), tiny("IDAT"), chunk("IDAT", zdata), IEND))).toEqual(plain);
    expect(await png(bytes(SIGNATURE, ihdr(4, 3, 8, 2), tiny("teST"), chunk("IDAT", zdata), IEND))).toEqual(plain);
    expect(performance.now() - started).toBeLessThan(8000);
  }, 30_000);

  const badCrc = (whole: Buffer) => {
    const copy = Buffer.from(whole);
    copy[copy.length - 1]! ^= 1;
    return copy;
  };

  it.each([
    ["no header first", bytes(SIGNATURE, chunk("tEXt", "a"), ihdr(4, 3, 8, 2), chunk("IDAT", zdata), IEND)],
    ["two headers", bytes(SIGNATURE, ihdr(4, 3, 8, 2), ihdr(4, 3, 8, 2), chunk("IDAT", zdata), IEND)],
    ["a header with a rider", bytes(SIGNATURE, chunk("IHDR", Array<number>(14).fill(1)), chunk("IDAT", zdata), IEND)],
    ["a depth the colour type lacks", bytes(SIGNATURE, ihdr(4, 3, 4, 2), chunk("IDAT", zdata), IEND)],
    ["no width", bytes(SIGNATURE, ihdr(0, 3, 8, 2), chunk("IDAT", zdata), IEND)],
    ["an absurd size", bytes(SIGNATURE, ihdr(100_000, 100_000, 8, 2), chunk("IDAT", zdata), IEND)],
    ["more to unpack than allowed", bytes(SIGNATURE, ihdr(15_000, 15_000, 16, 6), chunk("IDAT", zdata), IEND)],
    ["no data", bytes(SIGNATURE, ihdr(4, 3, 8, 2), IEND)],
    ["data that is not zlib", bytes(SIGNATURE, ihdr(4, 3, 8, 2), chunk("IDAT", "SECRET"), IEND)],
    ["too little data", bytes(SIGNATURE, ihdr(4, 4, 8, 2), chunk("IDAT", zdata), IEND)],
    ["too much data", bytes(SIGNATURE, ihdr(4, 2, 8, 2), chunk("IDAT", zdata), IEND)],
    ["a bomb", bytes(SIGNATURE, ihdr(4, 3, 8, 2), chunk("IDAT", deflateSync(Buffer.alloc(64 * 1024 * 1024))), IEND)],
    ["data in two places", bytes(SIGNATURE, ihdr(4, 3, 8, 2), chunk("IDAT", zdata.subarray(0, 5)), chunk("tEXt", "a"), chunk("IDAT", zdata.subarray(5)), IEND)],
    ["an unknown critical chunk", bytes(SIGNATURE, ihdr(4, 3, 8, 2), chunk("CgBI", "a"), chunk("IDAT", zdata), IEND)],
    ["a damaged critical chunk", bytes(SIGNATURE, ihdr(4, 3, 8, 2), badCrc(chunk("IDAT", zdata)), IEND)],
    ["an end with a rider", bytes(SIGNATURE, ihdr(4, 3, 8, 2), chunk("IDAT", zdata), chunk("IEND", "SECRET"))],
    ["a type that is no name", bytes(SIGNATURE, ihdr(4, 3, 8, 2), chunk("a\0b1", "a"), chunk("IDAT", zdata), IEND)],
  ])("is refused with %s", async (_name, picture) => {
    await refused(png(picture));
  });

  it("drops a damaged ancillary chunk", async () => {
    const out = await png(bytes(SIGNATURE, ihdr(4, 3, 8, 2), badCrc(kept[0]!), chunk("IDAT", zdata), IEND));
    expect(out).toEqual(plain);
  });
});

describe("damaged files", () => {
  it("are copied or refused with the one named error, whatever byte is changed", async () => {
    // A fixed sequence, so that a failure repeats.
    let state = 7;
    const next = (below: number) => (state = (state * 48271) % 2147483647) % below;
    for (const [work, source] of [[jpeg, planted], [png, bytes(SIGNATURE, ihdr(4, 3, 8, 2), chunk("gAMA", [0, 0, 1, 1]), chunk("IDAT", zdata), IEND)]] as const) {
      for (let round = 0; round < 3000; round += 1) {
        const damaged = Buffer.from(source);
        for (let change = 0; change <= next(3); change += 1) damaged[next(damaged.length)] = next(256);
        const out = await work(damaged.subarray(0, round % 5 === 0 ? next(damaged.length) : damaged.length)).catch(
          (error: unknown) => {
            expect(error).toBeInstanceOf(UnreadablePictureError);
            return null;
          },
        );
        // What comes out is a picture that goes through again unchanged.
        if (out !== null) expect((await work(out)).equals(out)).toBe(true);
      }
    }
  }, 30_000);
});

describe("the type", () => {
  it("that comes out is the type that went in", async () => {
    await refused(withoutMetadata(baseline, "image/png"));
    await refused(withoutMetadata(plain, "image/jpeg"));
    await refused(withoutMetadata(bytes("%PDF-1.7 SECRET"), "application/pdf"));
    await refused(withoutMetadata(bytes([0, 0, 0, 24], "ftypheic"), "image/heic"));
    await refused(withoutMetadata(bytes([0, 0, 0, 24], "ftypheic"), "image/jpeg"));
  });
});
