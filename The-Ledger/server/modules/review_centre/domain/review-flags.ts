import type { SubmissionFlag, SubmissionStatus, SubmissionType } from "./codes";

// The flags of §4.5 as facts give them. Information for a reviewer; none refuses anything. One entry
// for each code. What a viewer may not see is left out in `flagsForViewer`; the review token is made
// from the whole.

export const USAGE_FLAGS = [
  "item_discontinued",
  "asset_retired",
  "asset_in_maintenance",
  "asset_not_assigned",
  "asset_elsewhere",
] as const;
export type UsageFlag = (typeof USAGE_FLAGS)[number];

export const RELATED_EXPENSE_FLAGS = [
  "same_day_expenses",
  "same_cost_other_sender",
  "uncorrected_ceo_expense",
] as const;
export type RelatedExpenseFlag = (typeof RELATED_EXPENSE_FLAGS)[number];

export interface OverlapRow {
  readonly jobId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly status: SubmissionStatus;
  readonly managerId: string;
  readonly submissionId: string;
}

export interface RelatedExpenseRow {
  readonly submissionId: string;
  readonly status: SubmissionStatus;
  readonly requiresCeo: boolean;
}

export interface UsageLine {
  readonly lineNo: number;
  readonly id: string;
}

type CodeOnly = Exclude<SubmissionFlag, "overlap" | RelatedExpenseFlag | UsageFlag>;

export type Flag =
  | { readonly code: CodeOnly }
  | { readonly code: "overlap"; readonly rows: readonly OverlapRow[] }
  | { readonly code: RelatedExpenseFlag; readonly rows: readonly RelatedExpenseRow[] }
  | { readonly code: UsageFlag; readonly lines: readonly UsageLine[] };

export interface TimesheetFlagFacts {
  readonly workerId: string;
  readonly startedAt: Date;
  readonly endedAt: Date;
  readonly breakMinutes: number;
  readonly workedSeconds: number;
  readonly pmClosed: boolean;
  readonly pmClosedBy: string | null;
  readonly recordedBy: string;
  readonly heldShiftId: string | null;
  readonly startsBeforeAssignment: boolean;
  readonly endsAfterRemoval: boolean;
  readonly endsAfterCompletion: boolean;
}

/** The shift's first timesheet, the one made at shift end. */
export interface FirstHours {
  readonly submissionId: string;
  readonly workedSeconds: number;
  readonly breakMinutes: number;
}

export interface ExpenseFlagFacts {
  /** Decimal text with two places. */
  readonly amount: string;
  readonly receiptArrived: boolean;
  readonly assignmentRemovedAt: Date | null;
}

export interface FlagFacts {
  readonly type: SubmissionType;
  readonly submissionId: string;
  readonly viewerId: string;
  readonly offlineQueued: boolean;
  readonly arrivedLate: boolean;
  readonly workOf: string | null;
  readonly isCorrection: boolean;
  /** For a timesheet. */
  readonly timesheet?: TimesheetFlagFacts & { readonly first: FirstHours; readonly overlaps: readonly OverlapRow[] };
  /** For an expense. */
  readonly expense?: ExpenseFlagFacts & {
    readonly related: Readonly<Record<RelatedExpenseFlag, readonly RelatedExpenseRow[]>>;
  };
  /** For a report: whether a declared file has not arrived. */
  readonly filesMissing?: boolean;
}

/** The receipt is needed above 25.00, whatever the currency; compared in hundredths, never as a float. */
export function needsReceipt(amount: string): boolean {
  return BigInt(amount.replace(".", "")) > 2500n;
}

export function submissionFlags(facts: FlagFacts): Flag[] {
  const flags: Flag[] = [];
  const add = (code: CodeOnly, present: boolean) => {
    if (present) flags.push({ code });
  };
  const { timesheet: t, expense: e } = facts;
  if (t !== undefined) {
    add("starts_before_assignment", t.startsBeforeAssignment);
    add("ends_after_removal", t.endsAfterRemoval);
    add("ends_after_completion", t.endsAfterCompletion);
    add("under_one_minute", t.endedAt.getTime() - t.startedAt.getTime() < 60_000);
    if (t.overlaps.length > 0) flags.push({ code: "overlap", rows: t.overlaps });
    add(
      "hours_differ",
      t.first.submissionId !== facts.submissionId &&
        (t.first.workedSeconds !== t.workedSeconds || t.first.breakMinutes !== t.breakMinutes),
    );
    add("manual_entry", t.recordedBy !== t.workerId);
    add("pm_closed", t.pmClosed);
    add("late_hours", t.heldShiftId !== null);
    add(
      "reviewer_involved",
      facts.viewerId !== t.workerId && (t.recordedBy === facts.viewerId || t.pmClosedBy === facts.viewerId),
    );
  }
  add("offline", facts.offlineQueued);
  add("arrived_late", facts.arrivedLate);
  add("entered_for", facts.workOf !== null);
  if (e !== undefined) {
    add("receipt_missing", needsReceipt(e.amount) && !e.receiptArrived);
    add("assignment_ended", e.assignmentRemovedAt !== null);
    for (const code of RELATED_EXPENSE_FLAGS) {
      if (e.related[code].length > 0) flags.push({ code, rows: e.related[code] });
    }
  }
  add("files_missing", facts.filesMissing === true);
  add("resubmission", facts.isCorrection);
  return flags;
}

/**
 * The same flags with what the viewer may not see left out: the id of an overlapping timesheet that
 * is outside their scope and not approved (§4.7 shows an approved one, so that it can be named).
 */
export function flagsForViewer(flags: readonly Flag[], inScope: (jobId: string) => boolean): unknown[] {
  return flags.map((flag) =>
    flag.code !== "overlap"
      ? flag
      : {
          code: flag.code,
          rows: flag.rows.map(({ submissionId, ...row }) =>
            inScope(row.jobId) || row.status === "approved" ? { ...row, submissionId } : row,
          ),
        },
  );
}

/** A line of a report and the item or asset it names. */
export interface NamedStock {
  readonly id: string;
  readonly status: string;
}
export interface NamedAsset extends NamedStock {
  readonly assignment: "here" | "elsewhere" | "none";
}

/**
 * The five flags of a report's lines (§4.5), from what the catalogue says of the items and assets now.
 * A status flag and an assignment flag are independent.
 */
export function usageFlags(
  stockLines: readonly UsageLine[],
  equipmentLines: readonly UsageLine[],
  stock: readonly NamedStock[],
  assets: readonly NamedAsset[],
): Flag[] {
  const of = (code: UsageFlag, lines: readonly UsageLine[], ids: ReadonlySet<string>): Flag[] => {
    const hit = lines.filter((line) => ids.has(line.id));
    return hit.length === 0 ? [] : [{ code, lines: hit }];
  };
  const stockIn = (status: string) => new Set(stock.filter((item) => item.status === status).map((item) => item.id));
  const assetWhere = (test: (asset: NamedAsset) => boolean) =>
    new Set(assets.filter(test).map((asset) => asset.id));
  return [
    ...of("item_discontinued", stockLines, stockIn("discontinued")),
    ...of("asset_retired", equipmentLines, assetWhere((a) => a.status === "retired")),
    ...of("asset_in_maintenance", equipmentLines, assetWhere((a) => a.status === "maintenance")),
    ...of("asset_not_assigned", equipmentLines, assetWhere((a) => a.assignment === "none")),
    ...of("asset_elsewhere", equipmentLines, assetWhere((a) => a.assignment === "elsewhere")),
  ];
}
