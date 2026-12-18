/**
 * @purpose A Payment history record opened on admin Billing (Issue #1621): everything the record holds, in words — a few sentences the record establishes, then every field at every depth as a label and a value — with each Stripe id in it made a link into Stripe's dashboard in the record's own mode, or plain text when the record has no mode.
 * @subsystem payments
 *
 * Plan docs/plans/PLAN_PAYMENT_HISTORY_DETAIL.md. Nothing in a record is
 * hidden: the fields are walked generically, so a field no wording here knows
 * still shows under a label made from its name, at any depth. The sentences
 * say only what the record establishes: a check's window is the period it was
 * MEANT to check (it is recorded even when Stripe could not be reached), a
 * held repair is held on that attempt, and removals are put down to the
 * safety limit only from the run's own `brake` record.
 */
import { REPAIR_OUTCOME, REPLAY_REFUSALS } from "@/components/admin/factSheet/historyWords";
import { stripeDashboardBase, stripeDashboardUrl, type StripeDashboardEntity } from "@/lib/stripeDashboardUrl";
import type { PaymentHistoryEntry } from "./PaymentHistoryPanel";

export type StripeMode = "live" | "test";

/** One field: a label and a value, or a label and the fields under it. */
export interface DetailField {
  label: string;
  value?: string;
  children?: DetailField[];
}

export interface PaymentHistoryDetail {
  /** What the record establishes, in sentences. */
  notes: string[];
  fields: DetailField[];
}

/** The Stripe mode a record names: a run's and a repair's `mode`, a replay's `liveMode`. */
export function modeOf(d: Record<string, unknown>): StripeMode | null {
  if (d["mode"] === "live" || d["mode"] === "test") return d["mode"];
  if (typeof d["liveMode"] === "boolean") return d["liveMode"] ? "live" : "test";
  return null;
}

// ─── Stripe ids ─────────────────────────────────────────────────────────────

/**
 * A Stripe id: a known prefix, an underscore, then at least eight letters and
 * digits including a digit or a capital — Stripe's id shape. So an action name
 * that merely starts like one (`price_created`, `price_archived`) stays text.
 * A Checkout Session carries its mode in the id (`cs_test_…`, `cs_live_…`);
 * no other object the history records does (PR #2014 round 1).
 */
const STRIPE_ID = /\b(?:cs_(?:test_|live_)?|(?:acct|ba|card|ch|cn|cus|du|dp|evt|ii|il|in|issfr|pi|pm|po|price|prod|promo|py|pyr|re|seti|si|sub|src|tr|txn|cpn|plink)_)[A-Za-z0-9]{8,}\b/g;
const looksLikeId = (s: string): boolean => /[0-9A-Z]/.test(s.slice(s.lastIndexOf("_") + 1));

/** The objects with their own page in the dashboard, by prefix; a superset of the pages the check panel opens (api-server `lib/stripeCheck/links.ts`). */
const OWN_PAGE: Array<[prefix: string, entity: StripeDashboardEntity]> = [
  ["cus_", "customers"],
  ["sub_", "subscriptions"],
  ["pi_", "payments"],
  ["ch_", "payments"],
  ["in_", "invoices"],
  ["dp_", "disputes"],
  ["du_", "disputes"],
];

/** Where a Stripe id opens in the record's mode: its own page where the dashboard has one, otherwise a search for it. */
export function stripeIdHref(id: string, mode: StripeMode): string {
  const own = OWN_PAGE.find(([prefix]) => id.startsWith(prefix));
  if (own) return stripeDashboardUrl(own[1], id, { liveMode: mode === "live" });
  if (id.startsWith("evt_")) return `${stripeDashboardBase(mode === "live")}/events/${id}`;
  return `${stripeDashboardBase(mode === "live")}/search?query=${encodeURIComponent(id)}`;
}

export type TextPart = { text: string } | { id: string; href: string | null };

/** A string split into text and Stripe ids; an id carries a link only when the mode is known. */
export function stripeIdParts(text: string, mode: StripeMode | null): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(STRIPE_ID)) {
    if (!looksLikeId(m[0])) continue;
    if (m.index! > at) parts.push({ text: text.slice(at, m.index) });
    parts.push({ id: m[0], href: mode ? stripeIdHref(m[0], mode) : null });
    at = m.index! + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** Whether a record names any Stripe id anywhere in it. */
export function namesStripeId(d: unknown): boolean {
  if (typeof d === "string") return stripeIdParts(d, null).some((p) => "id" in p);
  if (Array.isArray(d)) return d.some(namesStripeId);
  if (d && typeof d === "object") return Object.values(d).some(namesStripeId);
  return false;
}

// ─── Fields ─────────────────────────────────────────────────────────────────

/** Each field's name in words; a field not here is labelled from its own name. */
const LABELS: Record<string, string> = {
  phase: "Recorded as",
  by: "Done by",
  actor: "Started by",
  jobId: "Background job",
  mode: "Stripe mode",
  liveMode: "Stripe mode",
  accountId: "Stripe account",
  eventId: "Event",
  eventType: "Event type",
  objectId: "Object",
  kind: "Kind",
  userId: "Member",
  outcome: "Outcome",
  reason: "Reason",
  status: "How it ended",
  step: "Stopped at",
  deliveryCheck: "The hourly delivery check's test event",
  startedAt: "Started",
  finishedAt: "Finished",
  complete: "Completed",
  incomplete: "Why it did not complete",
  windowFrom: "Meant to check for unrecorded checkouts from",
  windowTo: "Meant to check for unrecorded checkouts until",
  examined: "Payments and records compared",
  findings: "Problems found",
  newItems: "New problems added to the list",
  resolved: "Problems that went away",
  open: "Problems still waiting",
  passedOverDeleted: "Passed over because they belong to a deleted account",
  repaired: "Repaired from Stripe",
  repairedItems: "Repairs listed in this record",
  notRepaired: "Repairs that failed or were refused",
  brake: "Safety limit on removals",
  limit: "Limit: members a run may remove access or Hypium from",
  members: "Members the removals would have reached",
  engaged: "The limit stopped this run's removals",
  replayed: "Missed Stripe events replayed",
  replayFailed: "Replays that failed",
  replayWithheld: "Missed Stripe events held back from replay",
  catalogue: "Catalogue check",
  readable: "Stripe's catalogue could be read",
  mirrorInStep: "The site's copy of the catalogue matched Stripe",
  changes: "Changes made in Stripe",
  mirror: "The site's copy of the catalogue",
  refreshed: "Re-read from Stripe",
  failed: "Could not be re-read",
  after: "Afterwards",
  inStep: "Matched Stripe",
  matchesDefinition: "Stripe matches the approved offers",
  removed: "Ended access or took Hypium back",
  sentence: "What was wrong",
  words: "What changed",
  id: "Stripe object",
};

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A recorded time in the reader's own clock; the row and its detail use the same words. */
export function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "an unknown time" : d.toLocaleString();
}

/** A field name in words, for a field no wording knows: `someNewThing` → "Some new thing". */
function labelOf(key: string): string {
  if (LABELS[key]) return LABELS[key];
  const words = key.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : key;
}

/** A value in words, given the field it sits in. */
function valueOf(key: string, v: string | number | boolean, action: PaymentHistoryEntry["action"]): string {
  if (typeof v === "boolean") return key === "liveMode" ? (v ? "live" : "test") : v ? "yes" : "no";
  if (typeof v === "number") return String(v);
  if (ISO.test(v)) return when(v);
  if (key === "phase") return v === "attempt" ? "the start only" : v === "outcome" ? "the outcome" : v;
  if (key === "actor") return v === "schedule" ? "the automatic check" : `an admin (account ${v})`;
  if (key === "by") return v === "automatic" ? "the automatic check" : v === "admin" ? "an admin" : v;
  // A held repair is held on that attempt only: the record does not say whether the run's limit then stopped it.
  if (key === "outcome" && action === "stripe_check_repair") return v === "held" ? "held on this attempt: it would remove access or Hypium" : REPAIR_OUTCOME[v] ?? v;
  if (key === "reason" && action === "stripe_event_replayed") return REPLAY_REFUSALS[v] ?? v;
  return v;
}

/** The heading an item in a list takes: its own sentence or words where it has them. */
const ITEM_HEADING = ["sentence", "words"];

/**
 * A run's `brake.held` is the limit's only when the brake records that it
 * engaged; otherwise those removals were held because their repair did not go
 * through (`run.ts`, the brake).
 */
function heldLabel(brake: Record<string, unknown>): string {
  return brake["engaged"] === true ? "Held back by the limit" : "Held back because their repair did not go through";
}

function fieldsOf(obj: Record<string, unknown>, action: PaymentHistoryEntry["action"], skip: ReadonlySet<string> = new Set(), parentKey?: string): DetailField[] {
  const out: DetailField[] = [];
  for (const [key, v] of Object.entries(obj)) {
    if (skip.has(key) || v === undefined) continue;
    const field = fieldOf(key, v, action);
    if (parentKey === "brake" && key === "held") field.label = heldLabel(obj);
    out.push(field);
  }
  return out;
}

function fieldOf(key: string, v: unknown, action: PaymentHistoryEntry["action"]): DetailField {
  const label = labelOf(key);
  if (v === null) return { label, value: "none recorded" };
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return { label, value: valueOf(key, v, action) };
  if (Array.isArray(v)) {
    if (v.length === 0) return { label, value: "none" };
    if (v.every((x) => typeof x === "string" || typeof x === "number" || typeof x === "boolean")) {
      return { label, children: v.map((x, i) => ({ label: `${i + 1}`, value: valueOf(key, x as string | number | boolean, action) })) };
    }
    return {
      label,
      children: v.map((x, i) => {
        if (x && typeof x === "object" && !Array.isArray(x)) {
          const item = x as Record<string, unknown>;
          const heading = ITEM_HEADING.find((k) => typeof item[k] === "string");
          return { label: heading ? (item[heading] as string) : `${i + 1}`, children: fieldsOf(item, action, new Set(heading ? [heading] : [])) };
        }
        return fieldOf(`${i + 1}`, x, action);
      }),
    };
  }
  return { label, children: fieldsOf(v as Record<string, unknown>, action, new Set(), key) };
}

// ─── What the record establishes ────────────────────────────────────────────

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function runNotes(d: Record<string, unknown>): string[] {
  const notes: string[] = [];
  if (d["complete"] === false) notes.push("This check did not complete, so no payment problem was marked resolved; why is listed below. The catalogue check runs on its own and can still resolve catalogue problems.");
  const repaired = num(d["repaired"]);
  const listed = Array.isArray(d["repairedItems"]) ? d["repairedItems"].length : 0;
  if (repaired !== null && repaired > listed) notes.push(`${repaired} repaired; ${listed} ${listed === 1 ? "is" : "are"} listed in this record (a check keeps at most 20 in words).`);
  const brake = d["brake"] as { engaged?: unknown; members?: unknown; limit?: unknown; held?: unknown } | undefined;
  if (brake && brake.engaged === true) {
    notes.push(`The safety limit stopped every removal this check would have made: it would have reached ${num(brake.members) ?? "an unrecorded number of"} members, over the limit of ${num(brake.limit) ?? "an unrecorded number"}.`);
  } else if (brake && Array.isArray(brake.held) && brake.held.length > 0) {
    notes.push("The safety limit did not stop this check. The removals listed under it as held back are ones whose repair did not go through.");
  }
  const cat = d["catalogue"] as { readable?: unknown } | undefined;
  if (num(d["replayWithheld"]) && num(d["replayWithheld"])! > 0) notes.push("Missed Stripe events held back from replay are about an object whose repair did not go through, or one whose change was still being delivered.");
  if (cat && cat.readable === false) notes.push("Stripe's catalogue could not be read. That does not make the payment check incomplete.");
  return notes;
}

/** A Payment history record opened: what it establishes in sentences, then every field it holds. */
export function paymentHistoryDetail(e: PaymentHistoryEntry): PaymentHistoryDetail {
  const d = e.detail ?? {};
  const notes: string[] = [];
  if (d["phase"] === "attempt") notes.push("Only the start of this was recorded: no outcome was recorded.");
  if (e.action === "stripe_check_run") notes.push(...runNotes(d));
  if (e.action === "stripe_check_repair" && d["outcome"] === "held") {
    notes.push("Held on this attempt, because the repair would remove access or Hypium. This record does not say what happened next: a held removal can still be made later in the same check.");
  }
  if (!modeOf(d) && namesStripeId(d)) notes.push("The Stripe mode was not recorded, so there is no link.");
  return { notes, fields: fieldsOf(d, e.action) };
}
