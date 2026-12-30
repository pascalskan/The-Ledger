/**
 * Asking for a correction and deciding it through the routes of part 5.4 (spec docs/backend/phases/
 * PHASE-5-financial-normalization.md 4.7, 6.1, 6.2), shared by the G4 gate files.
 */
import { randomUUID } from 'node:crypto';
import type { Test } from 'supertest';
import { expect } from 'vitest';
import { call } from '../phase3/api.ts';
import type { Gate5 } from './app.ts';

/** The values an adjustment states, flat in the body (6.1); `'void'` asks for a void. */
export type Values = Record<string, unknown> | 'void';
export interface Asking {
  readonly requestId?: string;
  readonly reason?: string;
  /** The record's correction count as shown; read with the asker's token when not given. */
  readonly baseSequence?: number;
}

export const askPath = (recordId: string) => `/financial/records/${recordId}/correction-requests`;

export async function askBody(g: Gate5, token: string, recordId: string, values: Values, more: Asking = {}): Promise<Record<string, unknown>> {
  let { baseSequence } = more;
  if (baseSequence === undefined) {
    const shown = await call(g.gate, 'get', `/financial/records/${recordId}`, token);
    baseSequence = (shown.body?.data?.sequence as number | undefined) ?? 0;
  }
  return {
    requestId: more.requestId ?? randomUUID(), reason: more.reason ?? 'Gate correction reason', baseSequence,
    kind: values === 'void' ? 'void' : 'adjustment', ...(values === 'void' ? {} : values),
  };
}
/** `POST …/correction-requests` with exactly this body. */
export const ask = (g: Gate5, token: string, recordId: string, body: object): Test => call(g.gate, 'post', askPath(recordId), token, body);

/** A new request, `201`; its id, what was sent and the `RequestView` answered. */
export async function asked(g: Gate5, token: string, recordId: string, values: Values, more: Asking = {}) {
  const sent = await askBody(g, token, recordId, values, more);
  const res = await ask(g, token, recordId, sent);
  expect([res.status, res.body?.error?.code, res.body?.error?.details]).toEqual([201, undefined, undefined]);
  return { requestId: sent.requestId as string, sent, view: res.body.data };
}

export interface Approving {
  readonly exported?: boolean;
  readonly confirmedOverlaps?: readonly string[];
  readonly confirmedCosts?: readonly string[];
}
export const approve = (g: Gate5, token: string, requestId: string, more: Approving = {}): Test =>
  call(g.gate, 'post', `/financial/correction-requests/${requestId}/approve`, token, { exported: false, ...more });
export const reject = (g: Gate5, token: string, requestId: string, decisionNote = 'Gate decision note'): Test =>
  call(g.gate, 'post', `/financial/correction-requests/${requestId}/reject`, token, { decisionNote });
export const requestDetail = (g: Gate5, token: string, requestId: string): Test =>
  call(g.gate, 'get', `/financial/correction-requests/${requestId}`, token);

/** `200`, the approval's answer: the request detail, `correction` and `confirmedOwnEntry`. */
export async function approvedRequest(g: Gate5, token: string, requestId: string, more: Approving = {}) {
  const res = await approve(g, token, requestId, more);
  expect([res.status, res.body?.error?.code, res.body?.error?.details]).toEqual([200, undefined, undefined]);
  return res.body.data;
}
/** One whole correction: `by` asks, `approver` approves. */
export async function correctedByRoute(
  g: Gate5, by: string, approver: string, recordId: string, values: Values, more: Asking & Approving = {},
) {
  const { requestId, reason, baseSequence, ...approving } = more;
  const request = await asked(g, by, recordId, values, { requestId, reason, baseSequence });
  return { requestId: request.requestId, answer: await approvedRequest(g, approver, request.requestId, approving) };
}
