/** The e-mail transport of a gate app (9.1, "Test seams"): it captures, and can refuse, fail, stall or wait. */
import { EmailRefused, type EmailTransport, type OutgoingEmail } from '../../../platform/testing/index.ts';
import { Latch } from '../latch.ts';
import { forbidInLogs } from '../log-capture.ts';

/** `refuse`: the definite refusal. `fail`: anything else. `stall`: never settles, for the send's time limit. */
export type SendMode = 'accept' | 'refuse' | 'fail' | 'stall';

export interface RecordingEmail {
  readonly transport: EmailTransport;
  /** Every message handed to the transport, whatever came of it. */
  readonly sent: OutgoingEmail[];
  mode: SendMode;
  /** The error a `fail` throws. */
  failure: (message: OutgoingEmail) => unknown;
  /**
   * The next sends wait at the returned latch, then answer as `mode` says at that moment. A held send fails after
   * `boundMs`, which by default is longer than the capability's own limits.
   */
  hold(boundMs?: number): Latch;
  /** The token of the last link to an address. */
  linkToken(to: string): string;
  /** The last sign-in code to an address. */
  signInCode(to: string): string;
  clear(): void;
}

export function recordingEmail(): RecordingEmail {
  const sent: OutgoingEmail[] = [];
  let held: Latch | undefined;
  const last = (to: string): OutgoingEmail => {
    const found = [...sent].reverse().find((m) => m.to === to);
    if (found === undefined) throw new Error('gate: no message to that address');
    return found;
  };
  const email: RecordingEmail = {
    sent,
    mode: 'accept',
    failure: () => new Error('gate: the transport failed'),
    transport: {
      async send(message) {
        sent.push(message);
        if (message.kind !== 'sign_in_code') forbidInLogs(message.link);
        if (held !== undefined) await held.wait();
        if (email.mode === 'refuse') throw new EmailRefused();
        if (email.mode === 'fail') throw email.failure(message);
        if (email.mode === 'stall') await new Promise<never>(() => undefined);
      },
    },
    hold(boundMs = 45_000) {
      held = new Latch({ label: 'e-mail send', boundMs });
      return held;
    },
    linkToken(to) {
      const message = last(to);
      const token = message.kind === 'sign_in_code' ? undefined : message.link.split('#token=')[1];
      if (token === undefined) throw new Error('gate: the last message to that address holds no link token');
      return token;
    },
    signInCode(to) {
      const message = last(to);
      if (message.kind !== 'sign_in_code') throw new Error('gate: the last message to that address holds no code');
      return message.code;
    },
    clear() {
      sent.length = 0;
      held = undefined;
      email.mode = 'accept';
    },
  };
  return email;
}
