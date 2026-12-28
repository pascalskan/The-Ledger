/**
 * Everything of Phase 4 that the gate takes by name from product code that may not be there yet (spec
 * docs/backend/phases/PHASE-4-review-centre.md 6.5, 4.8, 9.1). Each value is resolved at RUN time, so that this tree
 * type-checks before the jobs land, and a row that needs a missing one fails saying which job it needs.
 *
 * Names the specification leaves open, read from the engineers' branches (never the behaviour): the test adapter is
 * `createTestFileStorage({ root, clock })` of `platform/testing`, `clock` answering epoch milliseconds.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as testing from '../../../platform/testing/index.ts';
import type { ModuleRegistration, PortToken } from '../../../platform/testing/index.ts';
import { loadOperational } from '../phase3/part-1.ts';

export type FileContentType = 'image/jpeg' | 'image/png' | 'application/pdf';

export interface SignedFileUrl {
  readonly url: string;
  readonly method: 'PUT' | 'GET';
  readonly expiresAt: Date;
}

/** The interface of 6.5. */
export interface FileStorage {
  signUpload(key: string, contentType: FileContentType, byteSize: number): Promise<SignedFileUrl>;
  signDownload(key: string, contentType: FileContentType): Promise<SignedFileUrl>;
  copy(from: string, to: string): Promise<boolean>;
  inspect(key: string): Promise<{ byteSize: number; head: Uint8Array } | null>;
  delete(key: string): Promise<void>;
}

export function testFileStorage(root: string, clock?: () => number): FileStorage {
  const make = (testing as unknown as Record<string, unknown>).createTestFileStorage;
  if (typeof make !== 'function') throw new Error('gate: needs P1: platform/testing exports no createTestFileStorage');
  return (make as (o: { root: string; clock?: () => number }) => FileStorage)({ root, ...(clock === undefined ? {} : { clock }) });
}

const here = dirname(fileURLToPath(import.meta.url));
const REVIEW_INDEX = resolve(here, '../../../modules/review_centre/index.ts');

export interface ReviewIndex {
  readonly createReviewCentreModule: (options?: Record<string, unknown>) => ModuleRegistration;
}

export async function loadReview(): Promise<ReviewIndex> {
  if (!existsSync(REVIEW_INDEX)) throw new Error('gate: needs M1c: there is no modules/review_centre/index.ts');
  const specifier: string = pathToFileURL(REVIEW_INDEX).href;
  const index = (await import(/* @vite-ignore */ specifier)) as Partial<ReviewIndex>;
  if (typeof index.createReviewCentreModule !== 'function') throw new Error('gate: needs M1c: the review index exports no createReviewCentreModule');
  return index as ReviewIndex;
}

export interface ShiftEndedPort {
  onShiftEnded(uow: unknown, input: Record<string, unknown>): Promise<string>;
}
export interface PendingPort {
  countForJob(uow: unknown, jobId: string): Promise<Record<string, number>>;
  lossesForJob(uow: unknown, jobId: string): Promise<unknown[]>;
  unacknowledgedSeriousIssues(uow: unknown, jobId: string): Promise<string[]>;
}

/** Operational's two tokens of 4.8, which job M1c adds. */
export async function operationalPorts(): Promise<{ shiftEnded: PortToken<ShiftEndedPort>; pending: PortToken<PendingPort> }> {
  const index = (await loadOperational()) as unknown as Record<string, unknown>;
  const shiftEnded = index.shiftEndedPort as PortToken<ShiftEndedPort> | undefined;
  const pending = index.pendingSubmissionsPort as PortToken<PendingPort> | undefined;
  if (shiftEnded === undefined || pending === undefined) {
    throw new Error('gate: needs M1c: the operational index exports no shiftEndedPort and pendingSubmissionsPort');
  }
  return { shiftEnded, pending };
}
