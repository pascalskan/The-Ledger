/**
 * Edge inputs for the free-text fields, and the answer spec 4.1 gives for each (G1-47). The oracle is written from
 * the specification, so that "the API, the value objects and the columns accept the same things" has a fourth side to
 * be compared with. Generation is deterministic: a fixed seed, which every failure message carries.
 */
import { createPrng } from './race.ts';

export const EDGE_SEED = 1_947_047;

export const TEXT_FIELDS = ['legalName', 'address', 'contactEmail', 'contactPhone', 'website'] as const;
export type TextField = (typeof TEXT_FIELDS)[number];

export const MAX: Readonly<Record<TextField, number>> = { legalName: 200, address: 500, contactEmail: 254, contactPhone: 40, website: 300 };

/** Spec 3.1.9, plus NUL, which PostgreSQL text cannot hold. */
const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const PATTERN: Partial<Record<TextField, RegExp>> = {
  contactEmail: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, // spec 4.1 names the prototype's `isEmail`
  contactPhone: /^[0-9+()./ -]+$/,
  website: /^https?:\/\/\S+$/,
};

export interface Verdict {
  /** 'open': the spec's sentences and the pattern it names disagree, so only agreement between the layers is asked. */
  readonly accepted: boolean | 'open';
  /** What must be stored if accepted. */
  readonly stored: string;
}

export function verdict(field: TextField, input: string): Verdict {
  const value = input.trim();
  const basic = value !== '' && [...value].length <= MAX[field] && !FORBIDDEN.test(value);
  const accepted = basic && (PATTERN[field]?.test(value) ?? true);
  // "the last label at least two characters" (code points): the pattern, which counts otherwise, also takes `a@b.co.`,
  // whose last label is empty, and `a@b.𝒜`, whose last label is one character.
  if (field === 'contactEmail' && accepted && [...value.split('.').at(-1)!].length < 2) return { accepted: 'open', stored: value };
  return { accepted, stored: value };
}

const PADS = [' ', '   ', '\t', '\n', '\r\n', '\u00a0', '\u2003', '\ufeff', '\u2028', '\u2029', '\u0085', '\u0001', '\u001f', '\u007f', '\u009f', '\u200b'];
const INSIDE = [' ', '\t', '\n', '\u0000', '\u0001', '\u001f', '\u007f', '\u0085', '\u009f', '\u2028', '\u2029', '\u00a0', '\u200b', '\ufeff', '𝒜', "'", '\\', '%'];
const ASTRAL = '𝒜';

/** A value of exactly `length` characters in the field's own shape (shorter shapes are padded from the inside). */
function shaped(field: TextField, length: number, filler = 'a'): string {
  if (field === 'contactEmail') return length < 6 ? filler.repeat(length) : `${filler.repeat(length - 5)}@b.co`;
  if (field === 'contactPhone') return '1'.repeat(length);
  if (field === 'website') return length < 8 ? 'h'.repeat(length) : `http://${filler.repeat(length - 7)}`;
  return filler.repeat(length);
}

const BASE: Readonly<Record<TextField, string>> = {
  legalName: 'Acme Trading',
  address: '1 High Street, Leeds',
  contactEmail: 'office@acme.example',
  contactPhone: '+44 (0)113 496-0000',
  website: 'https://acme.example/a',
};

const BOUNDARIES: Readonly<Record<TextField, readonly string[]>> = {
  legalName: ['A', "Robert'); DROP TABLE x;--", 'Ω', '  Acme '],
  address: ['A', 'Flat 2 / 1 High St.', 'x  y'],
  contactEmail: [
    'a@b.co', 'a@b.c', 'a@.co', '@b.co', 'a@b', 'a@bco', 'a@@b.co', 'a@b@c.co', 'a b@c.co', 'a@b c.co', 'a@b..co', 'a@b.co.', '.a@b.co', 'a+t@b.co.uk',
    'é@ü.de', 'a@b.\u00a0co', 'a@b.𝒜', 'a@b.𝒜𝒜',
  ],
  contactPhone: ['1', '+', '()', '- -', '0113 496 0000', '07x', '1\u00a02', '１２３', '1;2', '1_2', '1#', '+1.(2)/3-4'],
  website: [
    'http://a', 'https://a', 'http://', 'https://', 'HTTP://a', 'Http://a', 'ftp://a', 'javascript:alert(1)', 'http:/a', '//a', 'a.com', 'http://a b',
    'http://a\u00a0b', 'http://<x>', 'http:// a', 'http://ü.de',
  ],
};

const RANDOM_ALPHABET = ['a', 'b', 'Z', '1', '0', ' ', '.', '@', '+', '(', ')', '-', '/', ':', 'é', '𝒜', '\t', '\n', '\u0085', '\u00a0', '\u2028', '\u007f', '_'];

/** Every deterministic boundary, then `random` seeded strings. */
export function edgeInputs(field: TextField, random = 40): string[] {
  const base = BASE[field];
  const max = MAX[field];
  const middle = Math.ceil(base.length / 2);
  const out = [
    base,
    '',
    ' ',
    ...PADS.flatMap((pad) => [pad + base, base + pad, pad + base + pad]),
    ...PADS.slice(0, 4).map((pad) => pad.repeat(3)),
    ...INSIDE.map((c) => base.slice(0, middle) + c + base.slice(middle)),
    ...[0, 1, max - 1, max, max + 1].map((n) => shaped(field, n)),
    ...[max - 1, max, max + 1].map((n) => shaped(field, n, ASTRAL)),
    ` ${shaped(field, max)} `, // over the limit before the trim, at it after
    ...BOUNDARIES[field],
  ];
  const prng = createPrng(EDGE_SEED + TEXT_FIELDS.indexOf(field));
  const stems = ['', base, field === 'website' ? 'http://' : '', field === 'contactEmail' ? 'a@b.co' : ''];
  for (let i = 0; i < random; i += 1) {
    const stem = prng.pick(stems);
    const extra = Array.from({ length: prng.int(1, 6) }, () => prng.pick(RANDOM_ALPHABET)).join('');
    const at = prng.int(0, stem.length);
    out.push(stem.slice(0, at) + extra + stem.slice(at));
  }
  return [...new Set(out)];
}

/** For failure messages: the input escaped, and shortened. */
export function describeInput(field: TextField, input: string): string {
  const text = JSON.stringify(input);
  return `${field} seed=${EDGE_SEED} input=${text.length > 80 ? `${text.slice(0, 60)}… (${[...input].length} characters)` : text}`;
}
