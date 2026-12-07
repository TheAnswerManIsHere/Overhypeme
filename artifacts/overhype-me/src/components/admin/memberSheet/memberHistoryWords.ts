/**
 * @purpose A member's History in words (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 3, "History recording"): an audit-trail entry through the admin actions' own words (factSheet/historyWords.ts, keyed by every action so a new one fails the build until it has words), and a domain-history entry (a Legendary for Life grant or revoke, a credit adjustment, a handle replaced, a permission to view as them and each viewing) by its own record; an edit's fields with their values before and after.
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

/** How a viewing as the member ended, in words (support_viewings.end_reason). */
const VIEWING_END_WORDS: Record<string, string> = {
  exit: "the admin pressed Exit",
  time: "its 30 minutes ran out",
  member_stopped: "the member stopped access",
  access_expired: "the member's permission ran out",
  deletion: "the member asked for deletion",
  member_gone: "the account is gone",
  member_admin: "the member became an administrator",
  operator_not_admin: "the admin stopped being an administrator",
  session_revoked: "the admin's own sign-in was ended",
  not_confirmed: "it never started",
};

function until(d: Record<string, unknown>): string | null {
  return typeof d["until"] === "string" ? `until ${new Date(d["until"]).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : null;
}

/** Sign in as a member (increment 5): the permission and the viewings, read from their own records. */
function describeSupport(action: string, d: Record<string, unknown>): { title: string; detail: string | null } {
  switch (action) {
    case "support_access_asked": return { title: "Asked permission to view as them", detail: "emailed to the member" };
    case "support_access_allowed": return { title: "Member allowed viewing as them", detail: until(d) };
    case "support_access_stopped": return { title: "Member stopped access", detail: null };
    case "support_access_request_expired": return { title: "Permission request expired unanswered", detail: null };
    case "support_access_expired": return { title: "Permission to view as them ran out", detail: null };
    case "support_viewing_started": return { title: "Viewed as them (look only)", detail: until(d) };
    case "support_viewing_ended": return { title: "Viewing as them ended", detail: typeof d["how"] === "string" ? VIEWING_END_WORDS[d["how"]] ?? d["how"] : null };
    default: return { title: action, detail: null };
  }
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
    case "support":
      return describeSupport(entry.action, d);
    case "audit":
    default: {
      const said = describeHistory({ id: 0, action: entry.action, reviewId: null, actorId: null, actorName: entry.actorName, detail: d, createdAt: entry.createdAt });
      return { title: said.title, detail: said.detail };
    }
  }
}
