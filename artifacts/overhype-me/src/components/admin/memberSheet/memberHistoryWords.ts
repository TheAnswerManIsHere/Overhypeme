/**
 * @purpose A member's History in words (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 3, "History recording"): an audit-trail entry through the admin actions' own words (factSheet/historyWords.ts, keyed by every action so a new one fails the build until it has words), and a domain-history entry (a Legendary for Life grant or revoke, a credit adjustment, a handle replaced) by its own record; an edit's fields with their values before and after.
 * @subsystem accounts-auth
 */
import { describeHistory } from "@/components/admin/factSheet/historyWords";
import { eventLabel } from "@/components/subscriptionHelpers";
import type { MemberHistoryEntry } from "./memberSheetView";

/** An edited field's name, as the sheet labels it. */
const FIELD_WORDS: Record<string, string> = {
  displayName: "Display name",
  firstName: "First name",
  lastName: "Last name",
  email: "Email",
  pronouns: "Pronouns",
  isAdmin: "Admin access",
  adminNotifications: "Admin alert emails",
  disputeNotifications: "Dispute alert emails",
  mayTestPurchase: "May make test purchases",
  monthlyGenerationLimitOverrideUsd: "Monthly AI limit (USD)",
  dateOfBirth: "Date of birth",
  emailVerifiedAt: "Email verified",
  subscribed: "Subscribed",
};

function shown(v: unknown): string {
  if (v === null || v === undefined || v === "") return "none";
  if (typeof v === "boolean") return v ? "on" : "off";
  return String(v);
}

/** One line per changed field: "Display name: Ann → Anne". A field recorded without values says only that it changed. */
export function changeLines(detail: Record<string, unknown>): string[] {
  const changes = detail["changes"];
  if (!changes || typeof changes !== "object") return [];
  return Object.entries(changes as Record<string, { from?: unknown; to?: unknown }>).map(([key, c]) => {
    const label = FIELD_WORDS[key] ?? key;
    if (c == null || (c.from == null && c.to == null)) return `${label}: changed`;
    return `${label}: ${shown(c.from)} → ${shown(c.to)}`;
  });
}

/** An entry's title and its one-line detail. */
export function describeMemberHistory(entry: MemberHistoryEntry): { title: string; detail: string | null } {
  const d = entry.detail ?? {};
  switch (entry.source) {
    case "membership":
      if (entry.action === "admin_grant") return { title: "Legendary for Life granted", detail: typeof d["plan"] === "string" ? d["plan"] : null };
      if (entry.action === "admin_revoke") return { title: "Legendary for Life revoked", detail: null };
      return { title: eventLabel(entry.action), detail: null };
    case "credits": {
      const n = typeof d["credits"] === "number" ? d["credits"] : Number(d["credits"]);
      const note = typeof d["note"] === "string" && d["note"].trim() ? `“${d["note"].trim()}”` : null;
      const amount = Number.isFinite(n) ? `${n > 0 ? "+" : ""}${n} credits` : null;
      return { title: n < 0 ? "Credits removed" : "Credits added", detail: [amount, note].filter(Boolean).join(" · ") || null };
    }
    case "handle":
      return { title: "Handle replaced", detail: typeof d["handle"] === "string" ? `@${d["handle"]} replaced with a system-assigned handle` : null };
    case "audit":
    default: {
      const said = describeHistory({ id: 0, action: entry.action, reviewId: null, actorId: null, actorName: entry.actorName, detail: d, createdAt: entry.createdAt });
      return { title: said.title, detail: said.detail };
    }
  }
}
