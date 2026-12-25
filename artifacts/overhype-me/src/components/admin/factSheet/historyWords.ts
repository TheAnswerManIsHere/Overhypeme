/**
 * @purpose The fact sheet's History tab in words: what each admin-action record says, read from its action and detail.
 * @subsystem moderation
 *
 * Plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, 3C and oracle item 22. The
 * vocabulary is api-zod's ADMIN_ACTION_VALUES, which every writer records
 * with; keyed by it here, so a new action fails the build until it has words.
 * The detail shapes are each writer's (api-server lib/factSheet.ts,
 * lib/factLifecycle.ts, routes/reviews.ts, routes/gags.ts, routes/admin.ts);
 * a field missing from an older record is left out of the line, never guessed.
 */
import { gagName, type AdminAction } from "@workspace/api-zod";
import { emailListCopy } from "@/lib/emailLists";

export interface FactHistoryEntry {
  id: number;
  action: string;
  reviewId: number | null;
  actorId: string | null;
  actorName: string | null;
  detail: Record<string, unknown>;
  /**
   * The gag the record acted on, or null (Issue #1284): its place in the fact's
   * current list now, null when it is no longer in it (#1669).
   */
  gag?: { ordinal: number | null } | null;
  /** The picture a render record is about, or null (Issue #1284). */
  picture?: "male" | "female" | "pet" | null;
  createdAt: string;
}

type Detail = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** A quoted excerpt, kept to one line. */
function quote(v: unknown, max = 140): string | null {
  const s = str(v);
  if (!s) return null;
  const one = s.replace(/\s+/g, " ");
  return `“${one.length > max ? `${one.slice(0, max - 1)}…` : one}”`;
}

/** The scene a gag record carried, quoted. */
function scene(d: Detail): string | null {
  const content = d["content"] as { coreSceneOverride?: unknown } | null | undefined;
  return quote(content?.coreSceneOverride);
}

/** Counts that are non-zero, in words: "1 gag published, 1 removed". */
function counts(parts: [number | null, string][]): string | null {
  const said = parts.filter(([n]) => n != null && n > 0).map(([n, w]) => `${n} ${w}`);
  return said.length ? said.join(", ") : null;
}

export const REPLAY_REFUSALS: Record<string, string> = {
  malformed_id: "refused: that is not a Stripe event id",
  not_found: "refused: Stripe has no such event",
  wrong_mode: "refused: the event is in the other Stripe mode",
  mode_changed: "refused: the Stripe mode changed during the replay",
  unsupported_type: "refused: the webhook is not subscribed to that event type",
  audit_unavailable: "refused: the replay could not be recorded, so nothing was processed",
};

/** A replay record in words: the event, and what came of it (Issue #1275). */
function replayLine(d: Detail): string | null {
  const id = str(d["eventId"]);
  const type = str(d["eventType"]);
  const event = [type, id].filter(Boolean).join(" ") || null;
  if (d["phase"] === "attempt") return event ? `Started for ${event}` : null;
  const outcome = str(d["outcome"]);
  let said: string | null;
  switch (outcome) {
    case "processed": said = "processed"; break;
    case "already_processed": said = "already processed: nothing changed"; break;
    case "ignored_unhandled": said = `recorded as ignored: no handler for ${type ?? "this event type"}`; break;
    case "refused": said = REPLAY_REFUSALS[str(d["reason"]) ?? ""] ?? "refused"; break;
    case "failed": said = "failed; Stripe or the database could not be reached"; break;
    default: said = null;
  }
  if (!said) return event;
  return event ? `${event}: ${said}` : said;
}

/** A check-against-Stripe record in words: complete or not, and what it found. */
function checkRunLine(d: Detail): string | null {
  const mode = str(d["mode"]);
  const by = d["actor"] === "schedule" ? "automatic" : "started by an admin";
  if (d["complete"] === false) {
    const why = list(d["incomplete"])[0];
    return `${mode ? `${mode} mode, ` : ""}${by}: incomplete${why ? ` (${why})` : ""}; nothing was resolved`;
  }
  const found = counts([[num(d["repaired"]), "repaired"], [num(d["replayed"]), "replayed"], [num(d["newItems"]), "new"], [num(d["resolved"]), "resolved"], [num(d["open"]), "waiting"]]);
  return `${mode ? `${mode} mode, ` : ""}${by}: ${num(d["examined"]) ?? 0} checked${found ? `; ${found}` : "; nothing wrong"}`;
}

export const REPAIR_OUTCOME: Record<string, string> = {
  repaired: "repaired from Stripe",
  nothing_to_change: "nothing to change: already matched Stripe",
  held: "held: it would remove access or Hypium, over the run's limit",
  refused: "refused",
  failed: "failed",
};

/** An apply of the launch catalogue (Phase 17, Plan 2, B5): which mode, how it ended, how much it changed. */
function catalogueApplyLine(d: Detail): string | null {
  const mode = d.mode === "live" ? "Live account" : d.mode === "test" ? "Test account" : null;
  const changes = Array.isArray(d.changes) ? d.changes.length : 0;
  const outcome = d.status === "applied" ? `${changes} change(s) made in Stripe`
    : d.status === "nothing_to_do" ? "Stripe already matched; nothing changed"
    : d.status === "failed" ? `stopped part-way after ${changes} change(s)${typeof d.reason === "string" ? `: ${d.reason}` : ""}`
    : d.status === "unreadable" ? "Stripe could not be read; nothing changed"
    : null;
  return [mode, outcome].filter(Boolean).join(" · ") || null;
}

/** A repair from Stripe in words: the object, and what came of it (launch Phase 10, increment 4b). */
function repairLine(d: Detail): string | null {
  const object = str(d["objectId"]);
  if (d["phase"] === "attempt") return object ? `Started for ${object}` : null;
  const outcome = str(d["outcome"]);
  const said = outcome ? REPAIR_OUTCOME[outcome] ?? outcome : null;
  const reason = str(d["reason"]);
  return [object, said ? `${said}${reason && (outcome === "refused" || outcome === "failed") ? ` (${reason})` : ""}` : null].filter(Boolean).join(": ") || null;
}

/** Each action: a short title, and a line of detail when the record carries one. */
export const HISTORY_WORDS: Record<AdminAction, { title: string; detail?: (d: Detail) => string | null }> = {
  provisional_approval: { title: "Provisionally approved", detail: (d) => quote(d["adminNote"]) },
  wording_edit: { title: "Wording edited at Triage", detail: (d) => quote(d["text"]) },
  duplicate_check: { title: "Duplicate check", detail: (d) => str(d["outcome"]) },
  reading_requested: { title: "Reading requested" },
  reading_approval: { title: "Humor Note approved", detail: (d) => quote(d["text"]) },
  humor_note_save: { title: "Humor Note saved", detail: (d) => quote(d["text"]) },
  hashtags_save: {
    title: "Hashtags changed",
    detail: (d) => {
      const added = list(d["added"]);
      const removed = list(d["removed"]);
      const parts = [added.length ? `added ${added.map((t) => `#${t}`).join(", ")}` : null, removed.length ? `removed ${removed.map((t) => `#${t}`).join(", ")}` : null];
      return parts.filter(Boolean).join("; ") || null;
    },
  },
  gag_approval: { title: "First test render asked for: on to testing renders" },
  back_to_gags: { title: "Sent back to the Gags step" },
  test_renders_requested: { title: "Test renders requested" },
  approve_for_production: {
    title: "Approved for production",
    detail: (d) => {
      const tags = list(d["hashtags"]);
      return [tags.length ? tags.map((t) => `#${t}`).join(" ") : null, quote(d["adminNote"])].filter(Boolean).join(" · ") || null;
    },
  },
  reject: { title: "Rejected", detail: (d) => [str(d["reason"]), quote(d["adminNote"])].filter(Boolean).join(" · ") || null },
  classification_edit: { title: "Taxonomy edited" },
  classification_rerun: { title: "Taxonomy re-run requested" },
  fact_edit: {
    title: "Fact edited (old editor)",
    detail: (d) => {
      const changed = d["changed"];
      return changed && typeof changed === "object" ? Object.keys(changed).join(", ") || null : null;
    },
  },
  publish: {
    title: "Changes published",
    detail: (d) => counts([[num(d["published"]), num(d["published"]) === 1 ? "gag published" : "gags published"], [num(d["removed"]), "removed"]]),
  },
  discard: {
    title: "Changes discarded",
    detail: (d) => counts([[num(d["reverted"]), num(d["reverted"]) === 1 ? "gag put back" : "gags put back"], [num(d["removed"]), "unpublished removed"]]),
  },
  deactivate: { title: "Deactivated" },
  reactivate: { title: "Reactivated" },
  delete: { title: "Deleted permanently" },
  gag_create: { title: "Gag added", detail: scene },
  gag_save: { title: "Gag saved", detail: scene },
  gag_discard: { title: "Gag change discarded" },
  gag_remove: { title: "Gag removed" },
  gag_render_approval: { title: "Render approved" },
  gag_description_review: { title: "Gag description reviewed", detail: (d) => str(d["text"]) || null },
  render_delete: { title: "Render deleted", detail: (d) => [str(d["kind"]), str(d["drawnAt"]) ? `drawn ${String(d["drawnAt"]).slice(0, 10)}` : null].filter(Boolean).join(", ") || null },
  gag_ideas_requested: { title: "Gag ideas requested", detail: (d) => (d["noteChanged"] === true ? "after the Humor Note changed" : null) },
  gag_renders_requested: {
    title: "Renders requested",
    detail: (d) => {
      const kinds = list(d["kinds"]);
      return [kinds.length ? kinds.join(", ") : null, d["redraw"] === true ? "redraw" : null].filter(Boolean).join(" · ") || null;
    },
  },
  import: { title: "Imported" },
  content_takedown: { title: "A member's Overhype or photo taken down" },
  stripe_event_replayed: {
    title: "Missed Stripe event replayed",
    // The event and what came of it, in words (Issue #1275; launch Phase 10, increment 4).
    detail: (d) => replayLine(d),
  },
  stripe_check_run: {
    title: "Check against Stripe",
    detail: (d) => checkRunLine(d),
  },
  stripe_check_repair: {
    title: "Repair from Stripe",
    detail: (d) => repairLine(d),
  },
  stripe_catalogue_applied: {
    title: "Apply the approved offers to Stripe",
    detail: (d) => catalogueApplyLine(d),
  },
  look_sample_set: { title: "Look sample set" },
  report_upheld: { title: "A report upheld: kept hidden" },
  report_dismissed: { title: "A report dismissed" },
  report_assess_view: { title: "A report about a minor viewed once to assess" },
  report_child_safety: { title: "A report handed to child safety" },
  report_not_child_safety: { title: "A report about a minor found not a child-safety matter" },
  restriction_lifted: { title: "A restriction lifted" },
  known_copy_restricted: { title: "A copy of an upheld intimate image hidden on arrival" },
  someone_else_account_restricted: { title: "Someone Else turned off for abuse: a \"that's me\" report upheld" },
  someone_else_account_restored: { title: "Someone Else restored" },
  child_safety_disposal: { title: "Destroyed after its child-safety evidence was destroyed" },
  copyright_notice_entered: { title: "A copyright notice entered by hand" },
  copyright_counter_entered: { title: "A copyright counter-notice entered by hand" },
  copyright_counter_accepted: { title: "A copyright counter-notice accepted: restoration scheduled" },
  copyright_counter_rejected: { title: "A copyright counter-notice rejected" },
  copyright_counter_posted: { title: "A copyright counter-notice sent by post" },
  copyright_court_action: { title: "Court action reported: restoration cancelled" },
  copyright_restored: { title: "Restored after a counter-notice: strike voided" },
  // Member actions (PLAN_ADMIN_USERS_SUPPORT.md): never on a fact, worded here because the map covers every action.
  member_edit: { title: "Member details edited", detail: (d) => Object.keys((d["changes"] as Record<string, unknown> | undefined) ?? {}).join(", ") || null },
  member_email_verified: { title: "Email marked verified" },
  member_date_of_birth_corrected: { title: "Date of birth corrected" },
  member_suspended: { title: "Suspended", detail: (d) => quote(d["reason"]) },
  member_unsuspended: { title: "Unsuspended" },
  // Issue #1828: an account registered before the invite gate, let in from Admin → Invites.
  member_admitted: { title: "Admitted to take part", detail: (d) => { const n = num(d["inviteId"]); return n == null ? null : `invite #${n}`; } },
  member_deletion_purge_now: { title: "Deleted now by an admin" },
  member_deletion_cancelled: { title: "Deletion cancelled by an admin" },
  // Issue #1820: an admin ended a record whose Stripe object this account does not have.
  member_membership_record_ended: {
    title: "Membership record ended",
    detail: (d) => {
      const id = str(d["objectId"]);
      const why = str(d["reason"]);
      return `Ended record of missing Stripe ${str(d["recordKind"]) ?? "record"}${id ? ` ${id}` : ""}${why ? ` — ${why}` : ""}`;
    },
  },
  member_stripe_repair: { title: "Put right from Stripe by a re-check", detail: (d) => (typeof d["sentence"] === "string" ? d["sentence"] : null) },
  member_password_reset_sent: { title: "Password-reset email queued", detail: (d) => (str(d["to"]) ? `to ${str(d["to"])}` : null) },
  member_verification_sent: { title: "Verification email queued", detail: (d) => (str(d["to"]) ? `to ${str(d["to"])}${d["pendingChange"] === true ? " (confirms their change of address)" : ""}` : null) },
  member_signed_out_everywhere: { title: "Signed out everywhere", detail: (d) => { const n = num(d["sessionsEnded"]); return n == null ? null : `${n} ${n === 1 ? "sign-in" : "sign-ins"} ended`; } },
  member_sign_in_throttle_cleared: { title: "Sign-in throttle cleared", detail: (d) => { const n = num(d["attempts"]); return n == null ? null : `${n} counted ${n === 1 ? "attempt" : "attempts"} removed`; } },
  member_email_choice_off: { title: "Email choice switched off", detail: (d) => emailListCopy(str(d["topic"]) ?? "")?.name ?? str(d["topic"]) },
};

/** What the record acted on, in words: "Gag 2 · pet picture", or "a removed gag" (Issue #1284, #1669). */
export function historySubject(entry: Pick<FactHistoryEntry, "gag" | "picture">): string | null {
  const gag = entry.gag ? gagName(entry.gag.ordinal) : null;
  const parts = [gag, entry.picture ? `${entry.picture} picture` : null];
  return parts.filter(Boolean).join(" · ") || null;
}

/** One record in words; an action this build does not know is shown by its name. */
export function describeHistory(entry: FactHistoryEntry): { title: string; subject: string | null; detail: string | null } {
  const subject = historySubject(entry);
  const words = (HISTORY_WORDS as Record<string, (typeof HISTORY_WORDS)[AdminAction] | undefined>)[entry.action];
  if (!words) return { title: entry.action, subject, detail: null };
  return { title: words.title, subject, detail: words.detail?.(entry.detail ?? {}) ?? null };
}

/** One labelled part of a record's full detail; `lines` are shown one per line. */
export interface HistoryField { label: string; lines: string[] }

const BUBBLE_WORD: Record<string, string> = { speech: "Speech bubble", thought: "Thought bubble" };

/** A gag's content in full: its scene, every bubble, and the lists an admin wrote (Issue #1284). */
function gagFields(content: unknown): HistoryField[] {
  if (!content || typeof content !== "object") return [];
  const c = content as Record<string, unknown>;
  const out: HistoryField[] = [];
  const sceneText = str(c["coreSceneOverride"]);
  out.push({ label: "Scene", lines: [sceneText ?? "No scene written"] });
  const bubbles = Array.isArray(c["bubbles"]) ? (c["bubbles"] as Record<string, unknown>[]) : [];
  out.push({
    label: "Bubbles",
    lines: bubbles.length
      ? bubbles.map((b) => `${BUBBLE_WORD[String(b?.["type"])] ?? "Bubble"}${str(b?.["entity"]) ? ` (${str(b?.["entity"])})` : ""}: “${str(b?.["text"]) ?? ""}”`)
      : ["None"],
  });
  const cast = Array.isArray(c["cast"])
    ? (c["cast"] as Record<string, unknown>[]).map((e) => [str(e?.["label"]), str(e?.["description"])].filter(Boolean).join(": ")).filter(Boolean)
    : [];
  if (cast.length) out.push({ label: "Also in the scene", lines: cast });
  for (const [key, label] of [["requiredVisualDetails", "Must show"], ["forbiddenVisualDetails", "Must not show"], ["compositionGuidance", "Composition"]] as const) {
    const items = list(c[key]);
    if (items.length) out.push({ label, lines: items });
  }
  return out;
}

/** The plain words for a stored detail field; anything else is shown by its own name. */
const FIELD_LABEL: Record<string, string> = {
  text: "Text", from: "Before", original: "Original wording", adminNote: "Admin note", reason: "Reason",
  outcome: "Outcome", hashtags: "Hashtags", added: "Added", removed: "Removed", kinds: "Pictures",
  redraw: "Redraw", stage: "Step", gagsDiscarded: "Gags discarded", published: "Gags published",
  reverted: "Gags put back", edited: "Edited", withDraft: "With a draft", noteChanged: "After the Humor Note changed",
  referenceIdentityType: "Picture", lookStyleId: "Look", readingId: "Analysis", attemptId: "Picture id",
  changed: "Changed", after: "After", factId: "Fact", kind: "Picture", drawnAt: "Drawn",
  purgedFactId: "Fact purged", rendersPurged: "Renders purged", filesPurged: "Picture files removed",
  purgeSkipped: "Not purged because",
};

function valueLines(v: unknown): string[] {
  if (v == null || v === "") return [];
  if (typeof v === "boolean") return [v ? "Yes" : "No"];
  if (typeof v === "string" || typeof v === "number") return [String(v)];
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" || typeof x === "number" ? String(x) : JSON.stringify(x)));
  if (typeof v === "object") return Object.keys(v as object).length ? [Object.keys(v as object).join(", ")] : [];
  return [String(v)];
}

/**
 * Everything a record stores, in words, for the line's opened view (Issue
 * #1284): what it acted on, a gag's full content, then every other field.
 */
export function historyFields(entry: FactHistoryEntry): HistoryField[] {
  const out: HistoryField[] = [];
  const subject = historySubject(entry);
  if (subject) out.push({ label: "About", lines: [subject] });
  const d = entry.detail ?? {};
  out.push(...gagFields(d["content"]));
  for (const [key, v] of Object.entries(d)) {
    // The gag is named by "About", by its place in the list; its id is never shown (#1669).
    if (key === "content" || key === "gagId") continue;
    const lines = valueLines(v);
    if (lines.length) out.push({ label: FIELD_LABEL[key] ?? key, lines });
  }
  return out;
}

/** The label on the hourly delivery check's own test events, in the missed-events list and the payment history (Operations watch, Phase 1). */
export const DELIVERY_CHECK_LABEL = "The hourly delivery check's test event, not a member's payment";
