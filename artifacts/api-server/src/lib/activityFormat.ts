/**
 * @purpose The Activity feed's one formatter (Phase 17 plan 1, increment 6): every entry is worded from its kind and structured data when the feed is read, and the feed's filter matches exactly the words this returns, so what a member can find is what they can see. An entry written before migration 0232 keeps its stored words.
 * @subsystem community
 *
 * Plain voice throughout: an entry is about something at stake for the member (a decision, their content,
 * their money), so nothing here rotates (Q11: 3). No wording reveals who reacted, or what was done to whom
 * after a report.
 */
import { REJECTION_REASON_LABELS, type RejectionReason } from "@workspace/api-zod";
import type { ActivityFeedEntry } from "@workspace/db";
import type { ActivityKind } from "./activity";

export interface ActivityDetail { label: string; value: string }

/** One entry as the member sees it; the only shape the feed sends. */
export interface ActivityView {
  id: number;
  kind: ActivityKind;
  read: boolean;
  createdAt: string;
  /** The small heading above the entry. */
  label: string;
  text: string;
  /** A quoted excerpt under the text, when there is one. */
  excerpt: string | null;
  details: ActivityDetail[];
  /** Where the entry opens, when it opens anything. */
  link: { href: string; text: string } | null;
}

type Data = Record<string, unknown>;

const str = (d: Data, k: string): string | null => (typeof d[k] === "string" && (d[k] as string).length ? (d[k] as string) : null);
const num = (d: Data, k: string): number | null => (typeof d[k] === "number" && Number.isFinite(d[k]) ? (d[k] as number) : null);

/** What a member calls each kind of thing an entry can be about. */
const NOUN: Record<string, string> = { fact: "fact", meme: "meme", overhype: "Overhype", photo: "photo", comment: "comment" };
const nounOf = (d: Data, k: string): string => NOUN[str(d, k) ?? ""] ?? "post";

function people(n: number): string {
  return n === 1 ? "1 person" : `${n} people`;
}

function reasonLabel(code: string | null): string | null {
  return code ? (REJECTION_REASON_LABELS[code as RejectionReason] ?? code) : null;
}

function detail(label: string, value: string | null): ActivityDetail[] {
  return value ? [{ label, value }] : [];
}

/**
 * Word one entry. `openable` says whether the item a report entry is about may still be opened by this
 * member (the feed resolves it for the entries it sends); undefined treats it as not openable.
 */
export function formatActivity(row: Pick<ActivityFeedEntry, "id" | "actionType" | "message" | "metadata" | "read" | "createdAt">, openable?: boolean): ActivityView {
  const d: Data = row.metadata ?? {};
  const base = { id: row.id, kind: row.actionType, read: row.read, createdAt: row.createdAt.toISOString() };
  const v = (label: string, text: string, extra: Partial<Pick<ActivityView, "excerpt" | "details" | "link">> = {}): ActivityView =>
    ({ ...base, label, text, excerpt: extra.excerpt ?? null, details: extra.details ?? [], link: extra.link ?? null });
  const factId = num(d, "factId");
  const factLink = factId !== null ? { href: `/facts/${factId}`, text: "View fact" } : null;
  const href = str(d, "href");

  // An entry written before migration 0232 keeps its stored words and how they were shown.
  if (row.message !== null) {
    const legacyLabel: Partial<Record<ActivityKind, string>> = {
      fact_approved: "Fact approved", duplicate_flagged: "Duplicate flagged", review_approved: "Fact approved",
      review_rejected: "Fact not added", comment_approved: "Comment approved", comment_rejected: "Comment not approved",
      system_message: "Update",
    };
    const rejected = row.actionType === "review_rejected";
    return v(legacyLabel[row.actionType] ?? "Update", row.message, {
      excerpt: str(d, "text"),
      details: rejected ? [...detail("Reason", reasonLabel(str(d, "rejectionReason"))), ...detail("Note", str(d, "adminNote"))] : [],
      link: factLink,
    });
  }

  switch (row.actionType) {
    case "review_approved":
      return v("Fact approved", "Your fact was approved and is now on the site.", { details: detail("Note", str(d, "adminNote")), link: factLink });
    case "review_rejected":
      return v("Fact not added", "Your fact was reviewed and couldn't be added.", {
        details: [...detail("Reason", reasonLabel(str(d, "rejectionReason"))), ...detail("Note", str(d, "adminNote"))],
      });
    case "comment_approved":
      return v("Comment approved", "Your comment was approved and is now visible.", { link: factLink && { ...factLink, text: "See the comment" } });
    case "comment_rejected":
      return v("Comment not approved", "Your comment wasn't approved.", { details: detail("Note", str(d, "note")) });
    case "report_received":
      return v("Report received", `We got your report about a ${nounOf(d, "itemKind")}. We'll look at it and tell you here what we decided.`,
        { link: openable && href ? { href, text: "View it" } : null });
    case "report_outcome":
      return v("Report decided", d["actionTaken"] === true
        ? `We looked at your report about a ${nounOf(d, "itemKind")} and took action. Thank you for telling us.`
        : `We looked at your report about a ${nounOf(d, "itemKind")} and didn't find a reason to act on it.`,
        { link: openable && href ? { href, text: "View it" } : null });
    case "reactions_received": {
      const n = Array.isArray(d["reactors"]) ? (d["reactors"] as unknown[]).length : 0;
      return v("Reactions", `${people(n)} reacted to your ${nounOf(d, "itemKind")}.`, { link: href ? { href, text: `See your ${nounOf(d, "itemKind")}` } : null });
    }
    case "comment_on_your_fact":
      return v("New comment", "Someone commented on your fact.", { link: factLink && { ...factLink, text: "See the comment" } });
    case "made_from_your_fact":
      return v("Made from your fact", `Someone made ${str(d, "itemKind") === "overhype" ? "an Overhype" : "a meme"} from your fact.`,
        { link: href ? { href, text: "See it" } : null });
    default:
      return v("Update", "");
  }
}

/** The words of an entry the filter matches: exactly what the card shows. */
export function activityWords(view: ActivityView): string[] {
  return [view.label, view.text, view.excerpt ?? "", ...view.details.flatMap((x) => [x.label, x.value])];
}
