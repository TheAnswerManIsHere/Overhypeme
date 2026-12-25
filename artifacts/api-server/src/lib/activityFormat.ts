/**
 * @purpose The Activity feed's one formatter (Phase 17 plan 1, increment 6): every entry is worded from its kind and structured data when the feed is read, and the feed's filter matches exactly the words this returns, so what a member can find is what they can see. An entry written before migration 0232 keeps its stored words.
 * @subsystem community
 *
 * Plain voice throughout: an entry is about something at stake for the member (a decision, their content,
 * their money), so nothing here rotates (Q11: 3). No wording reveals who reacted, or what was done to whom
 * after a report.
 */
import { creditLineWords, HYPIUM, hy, type CreditLineFacts, REJECTION_REASON_LABELS, type RejectionReason } from "@workspace/api-zod";
import type { ActivityFeedEntry } from "@workspace/db";
import type { ActivityKind } from "./activity";
import { CATEGORY_WORDS } from "./reports/mail";

interface ActivityDetail { label: string; value: string }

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
const NOUN: Record<string, string> = { fact: "fact", overhype: "Overhype", ai_image: "AI Image", photo: "photo", comment: "comment" };
const nounOf = (d: Data, k: string): string => NOUN[str(d, k) ?? ""] ?? "post";

/** The noun with its article: "an Overhype", "a comment". */
const aNoun = (d: Data, k: string): string => { const noun = nounOf(d, k); return `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`; };

function people(n: number): string {
  return n === 1 ? "1 person" : `${n} people`;
}

/** Where a credit or membership entry opens: Profile's Membership and credits section, which holds the history. */
const MEMBERSHIP_HREF = "/profile#membership";
const MEMBERSHIP_AND_CREDITS = { href: MEMBERSHIP_HREF, text: "See your history" };
const MEMBERSHIP = { href: MEMBERSHIP_HREF, text: "See your membership" };

/** The heading of the kinds an entry written before migration 0232 can be, shared with the new wording. */
const LABEL: Partial<Record<ActivityKind, string>> = {
  fact_approved: "Fact approved", duplicate_flagged: "Duplicate flagged", review_approved: "Fact approved",
  review_rejected: "Fact not added", comment_approved: "Comment approved", comment_rejected: "Comment not approved",
  system_message: "Update",
};

function reasonLabel(code: string | null): string | null {
  return code ? (REJECTION_REASON_LABELS[code as RejectionReason] ?? code) : null;
}

function detail(label: string, value: string | null): ActivityDetail[] {
  return value ? [{ label, value }] : [];
}

/**
 * Word one entry. `openable` says whether the item a report entry is about may still be opened by this
 * member (the feed resolves it for the entries it sends); undefined treats it as not openable. `creditFacts`
 * are a Hypium entry's facts, resolved when the feed is read (Issue #1921, `lib/credits/lineFacts.ts`), so an
 * entry written before its purchase was filled in reads as the history reads it now.
 */
export function formatActivity(row: Pick<ActivityFeedEntry, "id" | "actionType" | "message" | "metadata" | "read" | "createdAt">, openable?: boolean, creditFacts: CreditLineFacts | null = null): ActivityView {
  const d: Data = row.metadata ?? {};
  const base = { id: row.id, kind: row.actionType, read: row.read, createdAt: row.createdAt.toISOString() };
  const v = (label: string, text: string, extra: Partial<Pick<ActivityView, "excerpt" | "details" | "link">> = {}): ActivityView =>
    ({ ...base, label, text, excerpt: extra.excerpt ?? null, details: extra.details ?? [], link: extra.link ?? null });
  const factId = num(d, "factId");
  const factLink = factId !== null ? { href: `/facts/${factId}`, text: "View fact" } : null;
  const href = str(d, "href");
  const commentLink = factLink && { ...factLink, text: "See the comment" };
  const reportLink = openable && href ? { href, text: "View it" } : null;
  const noun = nounOf(d, "itemKind");
  const seeYour = (what: string) => (href ? { href, text: `See your ${what}` } : null);
  const category = str(d, "category");
  const reportedAs = detail("Reported as", category ? (CATEGORY_WORDS[category as keyof typeof CATEGORY_WORDS] ?? null) : null);
  const rejection = () => [...detail("Reason", reasonLabel(str(d, "rejectionReason"))), ...detail("Note", str(d, "adminNote"))];

  // An entry written before migration 0232 keeps its stored words and how they were shown.
  if (row.message !== null) {
    return v(LABEL[row.actionType] ?? "Update", row.message, {
      excerpt: str(d, "text"),
      details: row.actionType === "review_rejected" ? rejection() : [],
      link: factLink,
    });
  }

  switch (row.actionType) {
    case "review_approved":
      return v(LABEL.review_approved!, "Your fact was approved and is now on the site.", { details: detail("Note", str(d, "adminNote")), link: factLink });
    case "review_rejected":
      return v(LABEL.review_rejected!, "Your fact was reviewed and couldn't be added.", { details: rejection() });
    case "comment_approved":
      return v(LABEL.comment_approved!, "Your comment was approved and is now visible.", { link: commentLink });
    case "comment_rejected":
      return v(LABEL.comment_rejected!, "Your comment wasn't approved.", { details: detail("Note", str(d, "note")) });
    case "report_received":
      return v("Report received", `We got your report about ${aNoun(d, "itemKind")}. We'll look at it and tell you here what we decided.`,
        { link: reportLink });
    case "report_outcome":
      return v("Report decided", d["actionTaken"] === true
        ? `We looked at your report about ${aNoun(d, "itemKind")} and took action. Thank you for telling us.`
        : `We looked at your report about ${aNoun(d, "itemKind")} and didn't find a reason to act on it.`,
        { link: reportLink });
    case "reactions_received": {
      const n = Array.isArray(d["reactors"]) ? (d["reactors"] as unknown[]).length : 0;
      return v("Reactions", `${people(n)} reacted to your ${nounOf(d, "itemKind")}.`, { link: seeYour(noun) });
    }
    case "comment_on_your_fact":
      return v("New comment", "Someone commented on your fact.", { link: commentLink });
    case "made_from_your_fact":
      return v("Made from your fact", `Someone made ${str(d, "itemKind") === "ai_image" ? "an AI Image" : "an Overhype"} from your fact.`,
        { link: href ? { href, text: "See it" } : null });
    case "content_hidden":
      return v("Hidden for review", `Your ${noun} is hidden while we review a report about it.`,
        { details: reportedAs, link: seeYour(noun) });
    case "content_removed":
      return v("Removed", `We removed your ${noun} from the site.`, { details: reportedAs, link: { href: "/library", text: "Open your Library" } });
    case "content_restored":
      return v("Back on the site", `Your ${noun} is back on the site.`,
        { link: seeYour(noun) });
    case "ai_image_fact_off":
      return v("Fact taken off the site", "The fact your AI Image is made from was taken off the site, so only you can see your AI Image now.",
        { link: seeYour("AI Image") });
    case "ai_image_fact_back":
      return v("Fact back on the site", "The fact your AI Image is made from is back on the site, so everyone can see your AI Image again.",
        { link: seeYour("AI Image") });
    case "credits_arrived": {
      const n = num(d, "credits") ?? 0;
      if (str(d, "lineKind") === "picture_removed_return") {
        return v(`${HYPIUM} returned`, `We removed your AI Image and returned the ${hy(n)} it cost.`,
          { link: { href: "/library", text: "Open your Library" } });
      }
      return v(`${HYPIUM} added`, `${hy(n)} added to your balance.`,
        { details: detail("From", lineWords(str(d, "lineKind"), creditFacts)), link: MEMBERSHIP_AND_CREDITS });
    }
    case "credits_taken_back":
      return v(`${HYPIUM} taken back`, `${hy(num(d, "credits") ?? 0)} taken from your balance.`,
        { details: detail("Why", lineWords(str(d, "lineKind"), creditFacts)), link: MEMBERSHIP_AND_CREDITS });
    case "ai_image_finished":
      return v("AI Image ready", "Your AI Image is ready.", { link: href ? { href, text: "See your AI Image" } : null });
    case "ai_image_failed":
      return v("AI Image didn't finish", `Your AI Image couldn't be made, so we returned its ${HYPIUM}.`,
        { link: factLink && { ...factLink, text: "Try the fact again" } });
    case "membership_started":
    case "membership_renewed":
    case "membership_set_to_end":
    case "membership_ending_undone":
    case "membership_ended": {
      // Each entry is a fact about one source (a subscription, a lifetime purchase, a complimentary grant),
      // written whether or not the member's Legendary access as a whole changed: another source can still hold
      // it. So it is worded about that source, never as the member gaining or losing Legendary (PR #1902 round 1).
      const words = MEMBERSHIP_WORDS[str(d, "event") ?? ""] ?? MEMBERSHIP_WORDS_BY_KIND[row.actionType];
      return words ? v(words[0], words[1], { link: MEMBERSHIP }) : v("Update", "", { link: MEMBERSHIP });
    }
    default:
      return v("Update", "");
  }
}

/** A membership entry's heading and words, by the history event that wrote it: always about that one source. */
const MEMBERSHIP_WORDS: Record<string, readonly [string, string]> = {
  subscription_activated: ["Subscription started", "Your Legendary subscription started."],
  lifetime_purchase: ["Legendary for Life", "You bought Legendary for Life."],
  admin_grant: ["Complimentary Legendary", "Overhype.me gave you complimentary Legendary."],
  invoice_paid: ["Subscription renewed", "Your Legendary subscription renewed."],
  subscription_set_to_end: ["Subscription set to end", "Your Legendary subscription is set to end when this billing period is over."],
  subscription_end_undone: ["Subscription continues", "Your Legendary subscription will keep renewing."],
  subscription_cancelled: ["Subscription ended", "Your Legendary subscription ended."],
  admin_revoke: ["Complimentary Legendary ended", "Your complimentary Legendary ended."],
};

/** The same words for an entry whose event is missing: the subscription's, the source each family is written from most. */
const MEMBERSHIP_WORDS_BY_KIND: Partial<Record<ActivityKind, readonly [string, string]>> = {
  membership_started: MEMBERSHIP_WORDS["subscription_activated"],
  membership_renewed: MEMBERSHIP_WORDS["invoice_paid"],
  membership_set_to_end: MEMBERSHIP_WORDS["subscription_set_to_end"],
  membership_ending_undone: MEMBERSHIP_WORDS["subscription_end_undone"],
  membership_ended: MEMBERSHIP_WORDS["subscription_cancelled"],
};

/** A credit line's own words from the member's history, by the one function, so the entry names it as the history does. */
function lineWords(kind: string | null, facts: CreditLineFacts | null): string | null {
  if (!kind) return null;
  const words = creditLineWords(kind, facts);
  return words === kind ? null : words;
}

/** The words of an entry the filter matches: exactly what the card shows. */
export function activityWords(view: ActivityView): string[] {
  return [view.label, view.text, view.excerpt ?? "", ...view.details.flatMap((x) => [x.label, x.value])];
}
