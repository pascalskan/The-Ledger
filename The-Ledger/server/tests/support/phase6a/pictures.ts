/**
 * Pictures built by hand, with something planted wherever it could be carried (PHASE-6a-client-portal.md §9, G6a-17).
 * Nothing decodes them: the rows compare the segments and chunks that draw the picture.
 */
import { crc32, deflateSync } from 'node:zlib';

/** In every planted place, so one search finds any of them. */
export const PLANTED = 'PLANTED-6a';

export const bytes = (...parts: (Buffer | string | number[])[]): Buffer =>
  Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));
const u16 = (n: number) => [n >> 8, n & 255];
const seg = (marker: number, ...data: (Buffer | string | number[])[]) => {
  const body = bytes(...data);
  return bytes([0xff, marker], u16(body.length + 2), body);
};

/** The tables, frame and scan that every JPEG here draws with. */
export const DRAWN = bytes(
  seg(0xdb, [0], Array<number>(64).fill(7)),
  seg(0xc0, [8], u16(8), u16(8), [1], [1, 0x11, 0]),
  seg(0xc4, [0x00, 1, ...Array<number>(15).fill(0), 0]),
  seg(0xda, [1], [1, 0], [0, 63, 0]),
  [0x12, 0x34],
  [0xff, 0xd9],
);

/** A little-endian EXIF segment: an orientation, a camera make and a GPS pointer, each carrying what was planted. */
export const exif = (orientation: number): Buffer => {
  const le16 = (n: number) => [n & 255, n >> 8];
  const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
  const make = `${PLANTED}-make\0`;
  const gps = `${PLANTED}-gps\0`;
  const ifdAt = 8;
  const entries = 3;
  const makeAt = ifdAt + 2 + entries * 12 + 4;
  const gpsAt = makeAt + make.length;
  return seg(
    0xe1,
    'Exif\0\0', 'II', le16(42), le32(ifdAt), le16(entries),
    le16(0x010f), le16(2), le32(make.length), le32(makeAt),
    le16(0x0112), le16(3), le32(1), le32(orientation),
    le16(0x8825), le16(4), le32(1), le32(gpsAt),
    le32(0), make, gps,
  );
};

const thumbnail = `${PLANTED}-thumbnail`;
const xmp = () => seg(0xe1, `http://ns.adobe.com/xap/1.0/\0<x>${PLANTED}-xmp</x>`);
const comment = () => seg(0xfe, `${PLANTED}-comment`);
const profile = () => seg(0xe2, 'ICC_PROFILE\0', [1, 1], `${PLANTED}-colour-profile`);
const trailer = `${PLANTED}-motion-video`;

/** A JFIF picture with a thumbnail and extra bytes inside its header, turned by `orientation` (1: not turned). */
export const jpeg = (orientation = 1): Buffer =>
  bytes(
    [0xff, 0xd8],
    seg(0xe0, 'JFIF\0', [1, 1, 1], u16(300), u16(300), [0, 0], thumbnail),
    exif(orientation), xmp(), comment(), profile(), DRAWN, trailer,
  );

/** The twelve bytes of an Adobe segment, and then what should not be there. */
export const ADOBE = bytes('Adobe', u16(100), u16(0), u16(0), [1]);
export const adobeJpeg = (): Buffer =>
  bytes([0xff, 0xd8], seg(0xee, ADOBE, `${PLANTED}-adobe-extra`), comment(), DRAWN, trailer);

export const chunk = (type: string, data: Buffer | string | number[] = []): Buffer => {
  const body = bytes(type, data);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(body.length - 4, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), out.length - 4);
  return out;
};
export const IDAT = chunk('IDAT', deflateSync(Buffer.from([0, 0])));
export const png = (): Buffer =>
  bytes(
    [0x89], 'PNG\r\n', [0x1a, 0x0a],
    chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]),
    chunk('tEXt', `Comment\0${PLANTED}-text`),
    chunk('iCCP', `${PLANTED}-profile\0\0`),
    IDAT,
    chunk('IEND'),
    trailer,
  );

export const BROKEN = bytes([0xff, 0xd8, 0xff, 0xe0, 0x00], 'not a picture at all');
