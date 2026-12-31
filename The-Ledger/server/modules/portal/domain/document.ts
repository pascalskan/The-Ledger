// What a share of §3.3 is made of.

export const SHARE_KINDS = ["report_summary", "report_photo", "file"] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];

export const SHARE_CATEGORIES = [
  "work_report",
  "qa_summary",
  "site_photo",
  "risk_assessment",
  "method_statement",
  "certificate",
  "other",
] as const;
export type ShareCategory = (typeof SHARE_CATEGORIES)[number];

export const SHARE_TITLE_MAX = 150;

export interface ShareLine {
  readonly lineNo: number;
  readonly type: string;
  readonly description: string;
}
