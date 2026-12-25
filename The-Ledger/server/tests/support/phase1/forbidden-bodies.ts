/**
 * Table FB (spec 9.1): the forbidden `PATCH /api/v1/tenant/configuration` bodies, used by G1-25, G1-43 and G1-45.
 * Bodies are raw JSON TEXT, so FB-9's `__proto__` key is sent as written. None of them may change anything.
 */
export interface ForbiddenBody {
  readonly id: string;
  /** The raw request body (send with `Content-Type: application/json`). */
  readonly body: string;
}

const TEXT_FIELDS = ['legalName', 'address', 'contactEmail', 'contactPhone', 'website'] as const;

/** `marker` goes where the body carries free text the spec does not fix. FB-14 is one row per field and wrong type. */
export function forbiddenBodies(options: { companyB: string; marker: string }): ForbiddenBody[] {
  const { companyB, marker } = options;
  const fb = (n: number, body: unknown): ForbiddenBody => ({ id: `FB-${n}`, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const wrongTypes = TEXT_FIELDS.flatMap((field) => [7, true, [marker], { value: marker }].map((value) => fb(14, { [field]: value })));
  return [
    fb(1, { status: 'terminated' }),
    fb(2, { isDemo: false }),
    fb(3, { companyId: companyB }),
    fb(4, { planCode: 'gate_plan_alt' }),
    fb(5, { lifecycleVersion: 99 }),
    fb(6, { defaultCurrency: 'USD' }),
    fb(7, { featureFlags: {} }),
    fb(8, { legalName: marker, status: 'suspended' }),
    fb(9, '{"__proto__":{"status":"suspended"}}'),
    fb(10, {}),
    fb(11, { legalName: null }),
    fb(12, { legalName: '' }),
    fb(13, { address: '' }),
    ...wrongTypes,
    fb(15, { legalName: marker.padEnd(201, 'a') }),
    fb(16, { legalName: `${marker}\ttab` }),
    fb(17, { contactEmail: 'a@b' }),
    fb(18, { contactEmail: 'x y@z.co' }),
    fb(19, { contactPhone: '07x' }),
    fb(20, { website: 'javascript:alert(1)' }),
    fb(21, { website: 'ftp://x' }),
  ];
}
