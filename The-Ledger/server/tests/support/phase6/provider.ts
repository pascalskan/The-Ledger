/**
 * The scripted simulated provider (PHASE-6 4.2, 9.1). It keeps what the other books would hold, per reference, and never
 * refuses or merges a second entry: a double shows as a second live entry. What arrives and what is answered are
 * scripted apart. Scripts go by reference, so that another company's leftover rows cannot take them.
 */
import type { AccountingAdapter, SendPayload, SendResult } from '../../../modules/accounting/index.ts';
import { Latch } from '../latch.ts';

export type Operation = 'create' | 'update' | 'void';
export interface Call {
  readonly operation: Operation;
  readonly reference: string;
  readonly sendKey: string;
  readonly payload: SendPayload;
  readonly externalId: string | null;
}
export interface Script {
  /** Whether the send takes effect in the books. */
  readonly arrives: boolean;
  readonly answer: 'accepted' | 'refused' | 'not_reached' | 'unknown' | 'throws';
  /** The call stays out until this latch is released. */
  readonly hold?: Latch;
}
export const ACCEPT: Script = { arrives: true, answer: 'accepted' };
export const REFUSE: Script = { arrives: false, answer: 'refused' };
export const NOT_REACHED: Script = { arrives: false, answer: 'not_reached' };
export const LOST: Script = { arrives: false, answer: 'unknown' };
export const ARRIVED_UNKNOWN: Script = { arrives: true, answer: 'unknown' };

export interface Entry extends SendPayload {
  readonly externalId: string;
}

export class FakeBooks {
  readonly calls: Call[] = [];
  /** What a provider that trusted us would be wrong about: a send key used twice, a change of an entry that is not there. */
  readonly anomalies: Array<{ reference: string; what: string }> = [];
  private readonly live = new Map<string, Entry[]>();
  private readonly plans = new Map<string, Script[]>();
  private made = 0;
  /** Called while a send is out, before it is answered. */
  onCall: ((call: Call) => Promise<void>) | undefined;

  readonly adapter: AccountingAdapter & { canUpdate: boolean; canVoid: boolean } = {
    provider: 'simulated',
    availability: 'available',
    canUpdate: true,
    canVoid: true,
    send: (operation, reference, sendKey, payload, externalId) =>
      this.receive({ operation, reference, sendKey, payload: { ...payload }, externalId }),
  };

  plan(reference: string, ...scripts: Script[]): void {
    this.plans.set(reference, [...(this.plans.get(reference) ?? []), ...scripts]);
  }
  entries(reference: string): Entry[] {
    return [...(this.live.get(reference) ?? [])];
  }
  callsOf(reference: string): Call[] {
    return this.calls.filter((c) => c.reference === reference);
  }
  /** A person deletes what is there, or types an entry by hand, in the other books. */
  delete(reference: string): void {
    this.live.delete(reference);
  }
  type(reference: string, payload: SendPayload): void {
    this.live.set(reference, [...this.entries(reference), { ...payload, externalId: `hand-${(this.made += 1)}` }]);
  }

  private apply(call: Call): string {
    const there = this.entries(call.reference);
    if (call.operation === 'create') {
      const externalId = `ext-${(this.made += 1)}`;
      this.live.set(call.reference, [...there, { ...call.payload, externalId }]);
      return externalId;
    }
    const at = call.externalId === null ? (there.length === 1 ? 0 : -1) : there.findIndex((e) => e.externalId === call.externalId);
    if (at < 0) {
      this.anomalies.push({ reference: call.reference, what: `${call.operation} of an entry that is not there` });
      return call.externalId ?? `ext-${(this.made += 1)}`;
    }
    const externalId = there[at]!.externalId;
    if (call.operation === 'void') there.splice(at, 1);
    else there[at] = { ...call.payload, externalId };
    this.live.set(call.reference, there);
    return externalId;
  }

  private async receive(call: Call): Promise<SendResult> {
    if (this.calls.some((c) => c.sendKey === call.sendKey)) this.anomalies.push({ reference: call.reference, what: 'a send key sent twice' });
    this.calls.push(call);
    const script = this.plans.get(call.reference)?.shift() ?? ACCEPT;
    await this.onCall?.(call);
    if (script.hold) await script.hold.wait();
    const externalId = script.arrives ? this.apply(call) : null;
    if (script.answer === 'throws') throw new Error('gate: the provider call failed');
    if (script.answer === 'accepted') return { outcome: 'accepted', externalId };
    if (script.answer === 'refused') return { outcome: 'refused', code: 'gate_refused' };
    return { outcome: script.answer };
  }
}
