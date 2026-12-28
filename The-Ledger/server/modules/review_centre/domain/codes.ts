import { InvalidValueError, type FieldName } from "./errors";

// The fixed code lists of the Review Centre (Phase 4 spec §3, §4.1, §4.5), as the domain documents
// state them.

/** The three kinds of submission. An issue is not one: it is acknowledged, never approved. */
export const SUBMISSION_TYPES = ["timesheet", "report", "expense"] as const;
export type SubmissionType = (typeof SUBMISSION_TYPES)[number];

export const SUBMISSION_STATUSES = ["pending_review", "approved", "rejected", "withdrawn"] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const ISSUE_STATUSES = ["open", "acknowledged", "in_progress", "resolved", "closed"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const SEVERITIES = ["informational", "operational", "safety", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const ISSUE_TYPES = [
  "access",
  "equipment_failure",
  "asset_damage",
  "scope_change",
  "safety_hazard",
  "materials_shortage",
  "subcontractor_problem",
  "client_communication",
  "other",
] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export const EXPENSE_CATEGORIES = [
  "travel",
  "accommodation",
  "materials",
  "tools_equipment",
  "subcontractor",
  "meals_subsistence",
  "communication",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** The kinds of QA observation on a report. */
export const OBSERVATION_TYPES = [
  "completed",
  "incomplete",
  "site_condition",
  "client_asset",
  "defect",
  "safety",
] as const;
export type ObservationType = (typeof OBSERVATION_TYPES)[number];

/** Information for a reviewer; none refuses anything (§4.5). */
export const SUBMISSION_FLAGS = [
  "starts_before_assignment",
  "ends_after_removal",
  "ends_after_completion",
  "under_one_minute",
  "overlap",
  "hours_differ",
  "manual_entry",
  "pm_closed",
  "offline",
  "late_hours",
  "reviewer_involved",
  "receipt_missing",
  "files_missing",
  "assignment_ended",
  "same_day_expenses",
  "same_cost_other_sender",
  "uncorrected_ceo_expense",
  "resubmission",
  "item_discontinued",
  "asset_retired",
  "asset_in_maintenance",
  "asset_not_assigned",
  "asset_elsewhere",
] as const;
export type SubmissionFlag = (typeof SUBMISSION_FLAGS)[number];

/** One of a fixed list of codes, matched exactly: not trimmed and not case-folded. */
function parseCode<Code extends string>(field: FieldName, raw: unknown, codes: readonly Code[]): Code {
  const code = codes.find((candidate) => candidate === raw);
  if (code === undefined) throw new InvalidValueError(field, "format", "Choose one of the options.");
  return code;
}

export const parseSubmissionType = (raw: unknown): SubmissionType =>
  parseCode("submissionType", raw, SUBMISSION_TYPES);
export const parseSeverity = (raw: unknown): Severity => parseCode("severity", raw, SEVERITIES);
export const parseIssueType = (raw: unknown): IssueType => parseCode("issueType", raw, ISSUE_TYPES);
export const parseExpenseCategory = (raw: unknown): ExpenseCategory =>
  parseCode("category", raw, EXPENSE_CATEGORIES);
export const parseObservationType = (raw: unknown): ObservationType =>
  parseCode("observationType", raw, OBSERVATION_TYPES);
