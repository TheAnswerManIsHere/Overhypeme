/**
 * @purpose The seven report categories (launch Phase 9, David's Q2: 1 on Issue #1488) and who may use each (Q4: 2): anyone, signed in or not, for the three legal ones on the fuller form at `/report`; members only for the other four. Shared by the `/report` page and the Report control on each fact, Overhype, AI Image and comment.
 * @subsystem community
 */
export type ReportCategory = "spam" | "harassment" | "sexual_violent" | "other" | "minor" | "about_me" | "copyright";

/** The categories the fuller, legal form takes (`POST /api/reports/legal`). */
export const LEGAL_CATEGORIES = new Set<ReportCategory>(["minor", "about_me", "copyright"]);

export const REPORT_CATEGORIES: Array<{ id: ReportCategory; label: string; membersOnly: boolean }> = [
  { id: "spam", label: "Spam", membersOnly: true },
  { id: "harassment", label: "Harassment or hate", membersOnly: true },
  { id: "sexual_violent", label: "Sexual or violent content", membersOnly: true },
  { id: "minor", label: "Involves a minor", membersOnly: false },
  { id: "about_me", label: "It's a picture of me, or about me, without my permission", membersOnly: false },
  { id: "copyright", label: "Copyright", membersOnly: false },
  { id: "other", label: "Something else", membersOnly: true },
];

/** Whether a value (a `?category=` parameter, say) names one of the legal categories. */
export function isLegalCategory(raw: string | null): raw is ReportCategory {
  return LEGAL_CATEGORIES.has(raw as ReportCategory);
}
