/**
 * G3-156, the API half: lengths in code points and forbidden characters in every text field of part 3.1, and the
 * e-mail and phone rules. Spec: docs/backend/phases/PHASE-3-operational.md 3.1 item 5, 3.2 to 3.4, 9.12. The database
 * half is g3-156-lengths-db.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../support/harness.ts';
import type { Gate } from '../../support/phase2/http.ts';
import {
  ADDRESS, call, expectRefused, expectStatus, newClient, newContact, newSite, once, operationalGate, unchanged, world, type Method, type World,
} from '../../support/phase3/api.ts';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  await h.fixtures();
});
afterAll(async () => {
  await h?.close();
});

const app = once<Gate>(() => operationalGate(h));
/** One company for all: each accepted write sets its own field only. */
const shared = once(async () => {
  const gate = await app();
  return { gate, w: await world(h, gate) };
});

/** Two UTF-16 units, one code point. */
const wide = (n: number): string => '𝒜'.repeat(n);
const DOMAIN = '@gate.example.invalid';

interface Field {
  readonly name: string;
  readonly max: number;
  readonly multiline?: true;
  readonly of?: (n: number) => string;
  /** The writes that carry this field: the create, where the field is in it, and the edit. */
  readonly writes: ReadonlyArray<(w: World, value: string) => [Method, string, unknown]>;
}

const client = (w: World) => `/clients/${w.clientId}`;
const site = (w: World) => `/sites/${w.siteId}`;
const contacts = (w: World) => `${site(w)}/contacts`;
const contact = (w: World) => `${contacts(w)}/${w.contactId}`;

const clientField = (key: string): Field['writes'] => [
  (_w, value) => ['post', '/clients', newClient({ [key]: value })],
  (w, value) => ['patch', client(w), { [key]: value }],
];
const contactField = (key: string): Field['writes'] => [
  (w, value) => ['post', contacts(w), newContact({ [key]: value })],
  (w, value) => ['patch', contact(w), { [key]: value }],
];
const siteField = (change: (value: string) => Record<string, unknown>): Field['writes'] => [
  (w, value) => ['post', '/sites', newSite(w.clientId, change(value))],
  (w, value) => ['patch', site(w), change(value)],
];

const FIELDS: readonly Field[] = [
  { name: 'client name', max: 200, writes: clientField('name') },
  { name: 'client email', max: 254, of: (n) => 'a'.repeat(n - DOMAIN.length) + DOMAIN, writes: clientField('email') },
  { name: 'client phone', max: 40, of: (n) => '1'.repeat(n), writes: clientField('phone') },
  { name: 'client billingAddress', max: 500, writes: clientField('billingAddress') },
  { name: 'site name', max: 200, writes: siteField((name) => ({ name })) },
  { name: 'site street', max: 200, writes: siteField((street) => ({ address: { ...ADDRESS, street } })) },
  { name: 'site city', max: 100, writes: siteField((city) => ({ address: { ...ADDRESS, city } })) },
  { name: 'site postcode', max: 20, writes: siteField((postcode) => ({ address: { ...ADDRESS, postcode } })) },
  { name: 'site accessNotes', max: 4000, multiline: true, writes: siteField((accessNotes) => ({ accessNotes })) },
  { name: 'contact name', max: 200, writes: contactField('name') },
  { name: 'contact role', max: 100, writes: contactField('role') },
  { name: 'contact phone', max: 40, of: (n) => '1'.repeat(n), writes: contactField('phone') },
  { name: 'contact email', max: 254, of: (n) => 'a'.repeat(n - DOMAIN.length) + DOMAIN, writes: contactField('email') },
  {
    name: 'worker profileLabel',
    max: 50,
    writes: [
      (w, profileLabel) => ['post', '/workers', { userId: w.worker2.userId, classification: 'employee', rate: '10.00', profileLabel }],
      (w, profileLabel) => ['patch', `/workers/${w.worker1.userId}`, { profileLabel }],
    ],
  },
  { name: 'PM profileLabel', max: 50, writes: [(w, profileLabel) => ['post', `/workers/managers/${w.pm1.userId}`, { profileLabel }]] },
];

async function accept(field: Field, value: string): Promise<void> {
  const { gate, w } = await shared();
  for (const write of field.writes) {
    const [method, path, body] = write(w, value);
    const res = await call(gate, method, path, w.tokens.ceo, body);
    expect([field.name, path, res.body.error, [200, 201].includes(res.status)]).toEqual([field.name, path, undefined, true]);
  }
}

async function refuse(field: Field, values: ReadonlyArray<[string, string]>): Promise<void> {
  const { gate, w } = await shared();
  await unchanged(h, [w.companyId], async () => {
    for (const [what, value] of values) {
      for (const write of field.writes) {
        const [method, path, body] = write(w, value);
        expectRefused(await call(gate, method, path, w.tokens.ceo, body), 'VALIDATION_ERROR', `${field.name} ${what} ${method}`);
      }
    }
  });
}

describe.each(FIELDS.map((f) => [f.name, f] as const))('G3-156: %s', (_name, field) => {
  const of = field.of ?? wide;
  const spliced = (inside: string): string => {
    const points = [...of(Math.min(field.max, 30))];
    return points.slice(0, 2).join('') + inside + points.slice(2 + [...inside].length).join('');
  };

  it(`G3-156: ${field.max} code points are accepted`, async () => {
    expect([...of(field.max)]).toHaveLength(field.max);
    await accept(field, of(field.max));
  });

  it(`G3-156: ${field.max + 1} code points, and a tab, carriage return or U+0001, are 400`, async () => {
    await refuse(field, [
      ['over', of(field.max + 1)], ['tab', spliced('\t')], ['CR', spliced('\r')], ['U+0001', spliced('\u0001')], ['U+2028', spliced('\u2028')],
    ]);
  });

  it(`G3-156: a line feed is ${field.multiline ? 'accepted' : '400'}`, async () => {
    if (field.multiline) await accept(field, spliced('\n'));
    else await refuse(field, [['line feed', spliced('\n')]]);
  });
});

describe('G3-156: e-mail and phone', () => {
  const named = (name: string): Field => FIELDS.find((f) => f.name === name)!;

  it.each(['client email', 'contact email'])('G3-156: a %s of the wrong format, or of spaces alone, is 400', async (name) => {
    await refuse(named(name), ['   ', 'no-at-sign', 'a@b', 'a b@gate.example.invalid', 'a@@gate.example.invalid'].map((v) => [v, v]));
  });

  it.each(['client phone', 'contact phone'])('G3-156: a %s of the wrong format, or of spaces alone, is 400', async (name) => {
    await refuse(named(name), ['   ', 'ring me', '0117x000'].map((v) => [v, v]));
  });

  it('G3-156: an e-mail with capitals is stored and read back as typed', async () => {
    const { gate, w } = await shared();
    const email = 'Office.Desk@Gate.Example.INVALID';
    const body = newClient({ email });
    expectStatus(await call(gate, 'post', '/clients', w.tokens.ceo, body), 201);
    const read = await call(gate, 'get', `/clients/${body.clientId}`, w.tokens.ceo);
    expect(read.body.data.email).toBe(email);
    const stored = await h.ownerQuery<{ email: string }>('SELECT email FROM operational.clients WHERE client_id = $1', [body.clientId]);
    expect(stored.rows[0]?.email).toBe(email);
  });
});

describe('G3-156: previous addresses at the limit', () => {
  it('G3-156: a billing address and a site address of the full length are kept whole', async () => {
    const gate = await app();
    const w = await world(h, gate);
    const address = { ...ADDRESS, street: wide(200), city: wide(100), postcode: wide(20) };
    expectStatus(await call(gate, 'patch', client(w), w.tokens.ceo, { billingAddress: wide(500) }), 200);
    expectStatus(await call(gate, 'patch', client(w), w.tokens.ceo, { billingAddress: 'Gate After' }), 200);
    expectStatus(await call(gate, 'patch', site(w), w.tokens.ceo, { address }), 200);
    expectStatus(await call(gate, 'patch', site(w), w.tokens.ceo, { address: ADDRESS }), 200);
    const billing = await call(gate, 'get', `${client(w)}/previous-addresses`, w.tokens.ceo);
    expect(billing.body.data?.[0]?.billingAddress).toBe(wide(500));
    const streets = await call(gate, 'get', `${site(w)}/previous-addresses`, w.tokens.ceo);
    expect(streets.body.data?.[0]?.address).toEqual(address);
  });
});
