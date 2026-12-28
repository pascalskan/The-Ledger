import type { LimitCode } from "./repositories";

// What the first page of the queue says of accounts that send, or enter, unusually much (§4.15).
// Information only: nothing is refused, marked or stored for it.

/** More than `day` in any 24 hours, or `week` in 7 days, warns. The same everywhere; no setting. */
export const WARNING_THRESHOLDS = {
  /** One account's submissions and problems on one job. */
  onOneJob: { day: 50, week: 100 },
  /** One person's timesheets, on any jobs. */
  timesheets: { day: 30, week: 60 },
  /** The hours one manager entered for others, on any jobs. */
  handEntries: { day: 100, week: 200 },
} as const;

export type WarningThreshold = (typeof WARNING_THRESHOLDS)[keyof typeof WARNING_THRESHOLDS];

/** An account over a threshold, with one job on which rows that were counted are. */
export interface Warned {
  readonly accountId: string;
  readonly jobId: string;
}

export interface NoticedLimit extends Warned {
  readonly code: LimitCode;
}

export interface EnteredHours {
  readonly workerId: string;
  readonly enteredBy: string;
  readonly jobId: string;
}

export interface NoticeFacts {
  readonly onOneJob: readonly Warned[];
  readonly timesheets: readonly Warned[];
  readonly handEntries: readonly Warned[];
  readonly notices: readonly NoticedLimit[];
  readonly entered: readonly EnteredHours[];
}

export interface AccountNotice {
  readonly accountId: string;
  readonly jobIds: readonly string[];
  readonly warning: boolean;
  readonly limits: readonly LimitCode[];
  readonly handEntries: boolean;
  readonly enteredBy: readonly string[];
}

/** The accounts a `NoticeFacts` names, before any is left out. */
export const namedAccounts = (facts: Omit<NoticeFacts, "entered">): string[] => [
  ...new Set([...facts.onOneJob, ...facts.timesheets, ...facts.handEntries, ...facts.notices].map((r) => r.accountId)),
];

/**
 * One entry for each account with a warning or a notice the viewer may see, by account. `managed` is
 * null for the CEO, who sees all; for a PM it is the jobs they manage, and they see only the codes of
 * one job, never one of the whole account.
 */
export function accountNotices(facts: NoticeFacts, managed: ReadonlySet<string> | null): AccountNotice[] {
  const inScope = (jobId: string) => managed === null || managed.has(jobId);
  const of = <T extends { readonly jobId: string }>(rows: readonly T[], test: (row: T) => boolean) =>
    rows.filter((row) => test(row) && inScope(row.jobId));
  return namedAccounts(facts)
    .sort()
    .flatMap((accountId) => {
      const mine = (row: Warned) => row.accountId === accountId;
      const hand = of(facts.handEntries, mine);
      const warned = [...of(facts.onOneJob, mine), ...of(facts.timesheets, mine), ...hand];
      const noticed = of(facts.notices, (n) => mine(n) && (managed === null || n.code.startsWith("job_items_")));
      if (warned.length === 0 && noticed.length === 0) return [];
      return [
        {
          accountId,
          jobIds: [...new Set([...warned, ...noticed].map((row) => row.jobId))].sort(),
          warning: warned.length > 0,
          limits: [...new Set(noticed.map((n) => n.code))].sort(),
          handEntries: hand.length > 0,
          enteredBy: [...new Set(of(facts.entered, (e) => e.workerId === accountId).map((e) => e.enteredBy))].sort(),
        },
      ];
    });
}
