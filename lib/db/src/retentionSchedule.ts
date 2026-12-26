/**
 * @purpose The retention schedule for the database: for every table, whether it holds personal data, how long its rows are kept, and what actually enforces that, so no table can exist without a stated rule (launch Phase 14, increment 6, plan S-h).
 * @subsystem data-lifecycle
 *
 * What enforces a rule is one of:
 *   - `job`: a job in the daily maintenance run (api-server lib/maintenance.ts,
 *     named by its id), which a test holds to that list;
 *   - `with-parent`: the rows go when the named parent row goes;
 *   - `account-deletion`: deleted, or stripped of the person, when the
 *     account is purged (itself the `account-deletion` job). When that purge
 *     happens is `ACCOUNT_PURGE`, below, and is the same for every table;
 *   - `kept`: kept on purpose, with the reason (or the decision) that says so;
 *   - `legal-hold`: kept because the law requires it (the child-safety
 *     records; increment 7 adds their purge after filing);
 *   - `gap`: no rule is enforced yet. Named so it is visible, never hidden;
 *     each says what would close it.
 *
 * A table may carry several rules (an Overhype goes at its account's purge and
 * after its restore window). The tests (api-server
 * `retentionSchedule.test.ts`) fail when a table exists that this file does
 * not name, when it names one that does not exist, and when a `job` rule
 * names a job the maintenance run does not have.
 *
 * Scope here is the database. Backups, monitoring and vendors' copies, and the
 * Privacy page's table rendered from this, are the increment's second part.
 */

export type RetentionRule =
  | { kind: "job"; job: string; window: string }
  | { kind: "with-parent"; parent: string }
  | { kind: "account-deletion"; effect: "deleted" | "anonymised" }
  | { kind: "kept"; reason: string }
  | { kind: "legal-hold"; reason: string }
  | { kind: "gap"; closeBy: string };

export interface RetentionEntry {
  /** What personal data a row holds, in a few words; null for none. */
  personal: string | null;
  rules: readonly RetentionRule[];
}

/**
 * When an account's purge happens, for every `account-deletion` rule above.
 * The engine is api-server `lib/accountDeletion.ts`, and a test holds the day
 * counts here equal to its constants.
 *
 * - A member's own request: purged `coolingOffDays` later unless they keep
 *   the account. An admin's removal: purged at once.
 * - A self-registered sign-up never onboarded: a deletion request is opened
 *   `unfinishedSignUpAfterDays` after the account was created, then the
 *   cooling-off runs as for a member's own request. A kept account is never
 *   scheduled again; an account created by an admin or before onboarding
 *   existed never is.
 * - An open billing dispute on any of the person's purchases holds the purge
 *   until it is settled.
 */
export const ACCOUNT_PURGE = {
  coolingOffDays: 14,
  unfinishedSignUpAfterDays: 30,
} as const;

/**
 * How long a Seed invite's address is kept after the invite expires or is
 * revoked, in days (plan PLAN_PHASE13_ADMIN_CONSOLE.md, increment 4): an
 * invitee who never joined has agreed to nothing. The retention-windows job
 * reads this value.
 */
export const SEED_INVITE_ADDRESS_RETENTION_DAYS = 30;

const configKept: RetentionEntry = { personal: null, rules: [{ kind: "kept", reason: "configuration: how the system behaves" }] };
const systemKept = (reason: string): RetentionEntry => ({ personal: null, rules: [{ kind: "kept", reason }] });
const adminRecord = (parent: string | null, reason: string): RetentionEntry => ({
  personal: "an admin's account id (cleared when that account is deleted)",
  rules: parent ? [{ kind: "with-parent", parent }, { kind: "kept", reason }] : [{ kind: "kept", reason }],
});

const PAYMENT_LEDGER = "payment records, kept while the account exists; the purge removes them and Stripe keeps the financial record";

export const RETENTION_SCHEDULE: Readonly<Record<string, RetentionEntry>> = {
  // ── Accounts and sign-in ─────────────────────────────────────────────────
  users: {
    personal: "email, name, birth date, pronouns, profile picture, password hash, marketing consent, when a set-up form gave a date under 18",
    rules: [
      {
        kind: "job",
        job: "account-deletion",
        window: `a self-registered sign-up never onboarded: a deletion request opened at ${ACCOUNT_PURGE.unfinishedSignUpAfterDays} days, purged ${ACCOUNT_PURGE.coolingOffDays} days later unless kept; never again once kept`,
      },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  sessions: {
    personal: "the account a session belongs to",
    rules: [
      { kind: "job", job: "expired-sessions", window: "until it expires (7 days after its last use)" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  email_verification_tokens: {
    personal: "the account and the email address being verified",
    rules: [{ kind: "job", job: "retention-windows", window: "until it expires" }, { kind: "account-deletion", effect: "deleted" }],
  },
  password_reset_tokens: {
    personal: "the account",
    rules: [{ kind: "job", job: "retention-windows", window: "until it expires" }, { kind: "account-deletion", effect: "deleted" }],
  },
  oauth_pending_states: {
    personal: "the account being linked, during a Google or Apple sign-in",
    rules: [{ kind: "job", job: "expired-sign-in-states", window: "10 minutes" }, { kind: "account-deletion", effect: "deleted" }],
  },
  pending_sign_in_identities: {
    personal: "a Google or Apple sign-in that matched no account yet: the provider's account id, email and name, while the person chooses to connect it or create an account",
    rules: [{ kind: "job", job: "expired-sign-in-states", window: "10 minutes" }],
  },
  account_deletion_requests: {
    personal: "the account, who asked, and any hold reason",
    rules: [{ kind: "account-deletion", effect: "deleted" }],
  },
  // Sign in as a member (0221; plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5).
  support_access_grants: {
    personal: "the member, the admin who asked, and when access was asked for, allowed and stopped",
    rules: [
      { kind: "account-deletion", effect: "deleted" },
      { kind: "kept", reason: "the member's History of who was allowed to look at their account (plan PLAN_ADMIN_USERS_SUPPORT.md, History recording)" },
    ],
  },
  support_viewings: {
    personal: "the member, the admin who looked, when, and the admin's sign-in held while they looked",
    rules: [
      { kind: "account-deletion", effect: "deleted" },
      { kind: "kept", reason: "the member's History of each look at their account (plan PLAN_ADMIN_USERS_SUPPORT.md, History recording); the admin's held sign-in is cleared when the look ends" },
    ],
  },

  // ── What members make ────────────────────────────────────────────────────
  facts: {
    personal: "who submitted it",
    rules: [
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "kept", reason: "facts persist, credited to a former member (decisions.md, account deletion)" },
    ],
  },
  pending_reviews: {
    personal: "the submitter and the submitted text",
    rules: [
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "kept", reason: "submissions stay with the community, without the person's name (decisions.md, account deletion)" },
    ],
  },
  comments: {
    personal: "the author and what they wrote",
    rules: [
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "with-parent", parent: "facts" },
      { kind: "kept", reason: "comments stay with the community, without the person's name (decisions.md, account deletion)" },
    ],
  },
  external_links: {
    personal: "who added it",
    rules: [
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "with-parent", parent: "facts" },
      { kind: "kept", reason: "links stay with the community, without the person's name (decisions.md, account deletion)" },
    ],
  },
  reactions: {
    personal: "who voted or hearted what",
    rules: [
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "kept", reason: "votes stay in every total, without the person's name (decisions.md, account deletion)" },
    ],
  },
  overhypes: {
    personal: "the maker, the Overhype's text and picture",
    rules: [
      { kind: "job", job: "content-purge", window: "deleted ones, after the restore window (30 days)" },
      { kind: "account-deletion", effect: "deleted" },
      { kind: "with-parent", parent: "facts" },
    ],
  },
  upload_image_metadata: {
    personal: "an uploaded photo and its owner",
    rules: [
      { kind: "job", job: "content-purge", window: "deleted ones, after the restore window (30 days)" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  picture_copies: {
    personal: "the smaller copies of an uploaded photo, made for showing it at screen size (Issue #2017)",
    rules: [
      { kind: "job", job: "content-purge", window: "with their photo: deleted ones, after the restore window (30 days)" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  user_ai_images: {
    personal: "a generated picture of a person and its owner",
    rules: [
      { kind: "job", job: "content-purge", window: "deleted ones, after the restore window (30 days)" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  overhype_enlargements: {
    personal: "the larger file of a member's Overhype, redrawn from the picture or photo they maxed",
    rules: [
      { kind: "with-parent", parent: "overhypes" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  picture_enlargements: {
    personal: "which of a member's AI Images or uploaded photos they maxed, and its larger files",
    rules: [
      { kind: "account-deletion", effect: "deleted" },
      { kind: "kept", reason: "a run outlives its purged picture (whose files are deleted with it), so the member's \"Max it\" allowance still counts it (plan PLAN_PHASE17_LOOKS_MAXIT.md, M2)" },
    ],
  },
  handle_history: {
    personal: "the handles an account let go of, and which admin reassigned one",
    rules: [
      { kind: "job", job: "retention-windows", window: "a member's old handle once its 30-day hold is over" },
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "kept", reason: "an admin's reassignment is its audit record (launch Phase 6, increment 5); a purged account's handle is held 30 days with no one named" },
    ],
  },
  heat_events: {
    personal: "who first reacted to, shared or made an Overhype or AI Image of which fact (the credit behind a fact's heat)",
    rules: [
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "with-parent", parent: "facts" },
      { kind: "kept", reason: "a fact's heat is derived from these, so they stay without the person's name; deleted if an admin removes the account (decisions.md, account deletion; launch Phase 6)" },
    ],
  },
  share_intents: {
    personal: "who shared which Overhype where",
    rules: [{ kind: "account-deletion", effect: "deleted" }, { kind: "with-parent", parent: "overhypes" }],
  },
  legal_acceptances: {
    personal: "which version of the Terms and the Privacy page an account accepted, and when; and each photo an account confirmed, with the wording version and when",
    rules: [
      { kind: "kept", reason: "the evidence of what each account agreed to, and of each photo's confirmation (launch Phase 14, increments 4 and 5; plan S-b)" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  user_sign_in_identities: {
    personal: "each Google or Apple account connected to an account: the provider's account id and its email, and when it was connected, last used and disconnected",
    rules: [
      { kind: "kept", reason: "while the account exists: which Google or Apple sign-in opens it, and which it disconnected (plan PLAN_LINKED_SIGN_IN.md)" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  // ── Email choices (launch Phase 12) ──────────────────────────────────────
  email_list_choices: {
    personal: "a member's current list-email choices (Fact of the Day, Product news)",
    rules: [
      { kind: "kept", reason: "while the account exists: whether each list email may be sent (plan PLAN_PHASE12_EMAIL_AND_LIST.md)" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  email_list_choice_history: {
    personal: "every change of a member's list-email choices, with its source and time",
    rules: [
      { kind: "kept", reason: "while the account exists: the record that each list email was consented to (plan PLAN_PHASE12_EMAIL_AND_LIST.md)" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  email_address_tokens: {
    personal: "an email address and the random token its unsubscribe links carry",
    rules: [
      { kind: "kept", reason: "while the account exists: every list email's unsubscribe link must keep working (plan PLAN_PHASE12_EMAIL_AND_LIST.md); an invite token, issued for a bare address with no account, is kept so every invite's block link keeps working" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  seed_invites: {
    personal: "an invited address and the invitee's first and last name (migration 0243), the random credential its email's block link carries (which resolves only while the address is kept), the admin who sent or revoked the invite, and the account that joined with it",
    rules: [
      { kind: "job", job: "retention-windows", window: `the invited address and name are cleared ${SEED_INVITE_ADDRESS_RETENTION_DAYS} days after the invite expires or is revoked, and once the account that joined with it is deleted (a name left beside an already-cleared address is cleared on the next run); the row keeps its dates and state` },
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "kept", reason: "the invite's state and dates, with no address or name, so the Seed numbers stay true (plan PLAN_PHASE13_ADMIN_CONSOLE.md, increment 4)" },
    ],
  },
  email_suppressions: {
    personal: "an email address, and whether it bounced, reported our email as spam, or asked for no more invites",
    rules: [
      { kind: "kept", reason: "so a bounce, a spam report or an invite block goes on being honoured, including after the account that used the address is deleted: it holds the bare address and the reason only (plan PLAN_PHASE12_EMAIL_AND_LIST.md, increment 4)" },
    ],
  },
  support_requests: {
    personal: "a support request: the sender's email address, their message, and their account",
    rules: [
      { kind: "kept", reason: "the permanent record of every support request (launch Phase 16, plan amendment 3, Q17: 1)" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  search_history: {
    personal: "a member's searches",
    rules: [{ kind: "job", job: "retention-windows", window: "90 days" }, { kind: "account-deletion", effect: "deleted" }],
  },
  user_fact_preferences: {
    personal: "the facts shown to a member, and when (their seen list)",
    rules: [{ kind: "account-deletion", effect: "deleted" }, { kind: "with-parent", parent: "facts" }],
  },
  activity_feed: {
    personal: "a member's activity entries",
    rules: [{ kind: "account-deletion", effect: "deleted" }],
  },
  user_generation_costs: {
    personal: "an account id against what its pictures cost",
    // David, Q15, 2026-11-18.
    rules: [
      { kind: "job", job: "retention-windows", window: "13 months" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },

  // ── Operations (launch Phase 18, increment 2) ─────────────────────────────
  // Each change of the operational-health verdict and which parts failed;
  // Admin → Operations lists the last 30 days.
  health_transitions: { personal: null, rules: [{ kind: "job", job: "retention-windows", window: "30 days" }] },
  // The delivery checks' current results (Operations watch, Phase 1): one row per
  // check, overwritten on each run; nothing accumulates.
  delivery_check_results: { personal: null, rules: [{ kind: "kept", reason: "one row per delivery check, current state only, overwritten on each run (PLAN_OPS_CANARY.md)" }] },
  item_status_records: {
    personal: null,
    rules: [{ kind: "kept", reason: "why a public address stopped working (Phase 17 plan, Q60: 1): a removal's row is kept; a maker-delete row is dropped by the content purger with the item" }],
  },

  // ── Someone Else's permission (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md) ──
  someone_permission_events: {
    personal: "an account id, the picture it ticked for, which tick and its wording version; never the photo, a name or an email",
    // David, Q47: 1, 2026-12-03: kept 3 years from creation in this one
    // record, surviving the account's purge and the picture's and fact's
    // deletion (plain ids, no foreign key); nothing else deletes it.
    rules: [
      { kind: "job", job: "retention-windows", window: "36 months" },
      { kind: "kept", reason: "survives account purge and content deletion until its 3 years are up (Q47: 1, decisions.md 2026-12-03)" },
    ],
  },

  // ── How pictures were made ───────────────────────────────────────────────
  image_provenance: {
    personal: "the account id and email of whoever made a picture",
    rules: [
      { kind: "job", job: "image-provenance", window: "the image_provenance.retention_days setting; 0 (the default) keeps it" },
      { kind: "kept", reason: "the provenance record outlives deletion, indefinitely by default (decisions.md 2026-11-10)" },
    ],
  },
  // ── What the platform spends on AI (launch Phase 11) ────────────────────
  ai_cost_records: {
    personal: "no account id; a fal request id, which image provenance can link to a person until the account is purged",
    rules: [
      { kind: "job", job: "ai-cost-record", window: "120 days, a whole day at a time once the day is final" },
      { kind: "account-deletion", effect: "anonymised" },
    ],
  },
  ai_account_costs: {
    personal: "an account id against what each AI submission it caused cost",
    rules: [
      { kind: "job", job: "retention-windows", window: "35 days" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  ai_spend_alerts: {
    personal: "an account id against the days its AI spending raised an alert",
    rules: [
      { kind: "job", job: "retention-windows", window: "35 days" },
      { kind: "account-deletion", effect: "deleted" },
    ],
  },
  ai_deleted_account_returns: {
    personal: null,
    rules: [{ kind: "job", job: "retention-windows", window: "35 days" }],
  },
  ai_cost_daily_totals: {
    personal: null,
    rules: [{ kind: "kept", reason: "the platform's spending history, with no identifier of any kind (David, 2026-11-30: a ledger of all our spending)" }],
  },
  ai_cost_days: {
    personal: null,
    rules: [{ kind: "kept", reason: "whether each day's spending totals are final and complete" }],
  },
  server_starts: {
    personal: null,
    rules: [{ kind: "kept", reason: "the evidence a day's spending record is complete rests on; one row per server start" }],
  },
  provider_daily_bills: {
    personal: null,
    rules: [{ kind: "kept", reason: "what fal and OpenAI billed per day, with no identifier (David, 2026-11-30: a ledger of all our spending)" }],
  },
  revenue_daily_totals: {
    personal: null,
    rules: [{ kind: "kept", reason: "Stripe's takings and fees per day, with no payment, customer or person, so a deletion never changes past revenue" }],
  },
  cost_source_reads: {
    personal: null,
    rules: [{ kind: "kept", reason: "when each bill and revenue source was last read; one row per source" }],
  },
  vendor_cost_entries: adminRecord(null, "the costs an admin entered for the ledger: a vendor, an amount and its days, never a member"),
  vendor_cost_shares: adminRecord(null, "Overhype.me's share of a vendor shared with other work, from a month on"),
  cost_ledger_changes: adminRecord(null, "the record of changes to entered costs and shares"),
  cost_recording_observations: {
    personal: null,
    rules: [{ kind: "job", job: "ai-cost-record", window: "until the day it evidences is final (120 days)" }],
  },
  image_generation_requests: {
    personal: "the account id and email of whoever asked, and the request sent to the engine",
    rules: [
      { kind: "job", job: "image-provenance", window: "with its provenance records, under the same setting" },
      { kind: "kept", reason: "part of the provenance record (decisions.md 2026-11-10)" },
    ],
  },
  image_prompt_attempts: {
    personal: "a description of a member's photo, its fingerprint, the name the picture was made with (in the rendered fact text, the engine prompt, the legacy plan and the render controls' frozen identity), the caption's name and pronouns, the photo link sent to the engine, and the account; all cleared when the account is deleted",
    // David, Q15 and Q17, 2026-11-18: the purge clears the photo's description
    // and fingerprint, the rendered fact text, the engine prompt, the legacy
    // plan and the subject check; PR #1334 adds the caption and the render
    // controls' frozen identity and photo link. The attempt, naming no one,
    // stays with its fact.
    rules: [
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "with-parent", parent: "facts" },
    ],
  },
  transient_renders: {
    personal: "a hashed IP address, and the account (cleared when the account is deleted)",
    rules: [{ kind: "job", job: "transient-renders", window: "the transient_renders.retention_days setting (30 days)" }],
  },

  // ── Payments ─────────────────────────────────────────────────────────────
  membership_entitlements: { personal: "the account and its Stripe references", rules: [{ kind: "account-deletion", effect: "deleted" }] },
  credit_ledger: { personal: "the account, its credits and the admins who adjusted them", rules: [{ kind: "account-deletion", effect: "deleted" }] },
  credit_purchases: { personal: "the account and the Stripe payment of each credit pack it bought", rules: [{ kind: "account-deletion", effect: "deleted" }] },
  credit_movement_causes: { personal: "why Hypium was taken back or given back on a payment (a refund or a dispute)", rules: [{ kind: "with-parent", parent: "credit_ledger" }] },
  entitlement_source_disputes: {
    personal: "a Stripe dispute reference",
    rules: [
      { kind: "with-parent", parent: "membership_entitlements" },
      { kind: "kept", reason: "an open dispute holds its account's purge until it is settled (ACCOUNT_PURGE)" },
    ],
  },
  membership_history: { personal: "the account and its Stripe payment references", rules: [{ kind: "account-deletion", effect: "deleted" }, { kind: "kept", reason: PAYMENT_LEDGER }] },
  stripe_checkout_request_ledger: { personal: "the account and its checkout session", rules: [{ kind: "account-deletion", effect: "deleted" }, { kind: "kept", reason: PAYMENT_LEDGER }] },
  membership_leases: systemKept("short-lived locks released by the code that took them"),
  stripe_processed_events: {
    personal: "Stripe event ids, each of which Stripe resolves to the customer it concerns",
    // David, Q18, 2026-11-18. Kept so a redelivered event is never applied
    // twice; Stripe stops redelivering within days.
    rules: [{ kind: "job", job: "retention-windows", window: "90 days" }],
  },
  // The check against Stripe (launch Phase 10, increment 4).
  stripe_check_items: {
    personal: "the account, and the Stripe object ids and a sentence about a payment mismatch",
    rules: [
      { kind: "account-deletion", effect: "deleted" },
      { kind: "job", job: "retention-windows", window: "90 days after the item is resolved" },
    ],
  },
  stripe_check_coverage: systemKept("one row per Stripe account and mode: how far the check has read, and its newest run's counts"),
  stripe_webhook_audit: {
    // Its one writer is WebhookHandlers.audit (api-server lib/webhookHandlers.ts):
    // `detail` is set only on a failed delivery, to the first 400 characters
    // of whatever error the processing threw, which includes Stripe's own
    // API errors about the customer's subscriptions, payments and disputes.
    personal: "Stripe event ids; for a failed delivery, the error text, which can carry a Stripe customer, subscription or payment reference",
    // David, Q15, 2026-11-18. The admin page reads recent failures and a
    // duplicate count only.
    rules: [{ kind: "job", job: "retention-windows", window: "90 days" }],
  },

  // ── Child safety ─────────────────────────────────────────────────────────
  quarantined_overhypes: { personal: "the uploader and the preserved evidence", rules: [{ kind: "job", job: "child-safety-evidence-purge", window: "the evidence bytes, only once the case is filed and its retention date (filing + 1 year + 30 days) has passed with no hold; the row is kept" }, { kind: "legal-hold", reason: "18 U.S.C. § 2258A preservation; the case record outlives its evidence" }] },
  ncmec_reports: { personal: "the uploader's details a report needs", rules: [{ kind: "legal-hold", reason: "18 U.S.C. § 2258A; the case is the record of a report, kept after its evidence is deleted" }] },
  ncmec_safety_audit_log: { personal: "the admin who acted", rules: [{ kind: "legal-hold", reason: "the audit trail of the reports it records" }] },

  // ── Reports (launch Phase 9, increment 2; Q13: 1) ──────────────────────────
  content_reports: {
    personal: "who reported what: a member's account, or a legal reporter's name and email, and a snapshot of what was reported and who owned it",
    rules: [
      { kind: "job", job: "reports-upkeep", window: "a legal reporter's name and email, and the form's signature, whom they act for and the account they were signed in as, 3 years after the report is closed" },
      { kind: "kept", reason: "a report outlives the content and the accounts it names (Q13): it is the record of a takedown decision; the reporter's and owner's accounts are cleared from it by their foreign keys when deleted, and a legal reporter's account from its form" },
    ],
  },
  report_match_hashes: { personal: "none: the content hashes of a reported intimate image's stored files", rules: [{ kind: "kept", reason: "a report matches identical copies by these after the original is gone (#1635); they go with the report" }] },
  content_restrictions: { personal: "the admin who placed or lifted a restriction", rules: [{ kind: "kept", reason: "the record of what a report kept hidden, and why it came back" }] },
  // A friend's photo, increment 4 (0218; PLAN_FRIEND_PHOTO_PROTECTIONS.md intent 9 and 10).
  someone_else_account_restrictions: {
    personal: "the account Someone Else is turned off for, and the admins who placed and lifted it",
    rules: [
      { kind: "account-deletion", effect: "deleted" },
      { kind: "kept", reason: "the record that Someone Else was turned off for abuse and when it was restored (Q46: 1)" },
    ],
  },
  someone_else_refused_photos: {
    personal: "a photo file's SHA-256 and the admin who refused it; never the photo",
    rules: [{ kind: "kept", reason: "one row per upheld report, kept while that removal stands; deleted when it is reversed, with the hash in that report's snapshot (PR #1656, round 1)" }],
  },
  preservation_claims: { personal: "the owner's account id, and a fact's or comment's text, held while a report needs it", rules: [{ kind: "kept", reason: "a claim is the record that reported material was preserved, and released" }] },
  // ── Copyright (launch Phase 9, increment 3; Q13: 1) ────────────────────────
  copyright_notices: { personal: "the admin who entered a notice that came by email or post", rules: [{ kind: "kept", reason: "the record of when a copyright notice reached us; the complainant's details live on its report and are cleared with it" }] },
  copyright_counter_notices: {
    personal: "the sender's name, email, postal address, telephone and signature, and the admins who decided it",
    rules: [
      { kind: "job", job: "reports-upkeep", window: "the sender's name, email, address, telephone and signature, 3 years after the material is restored, a court action is reported, or the counter-notice is refused" },
      { kind: "kept", reason: "the record of a counter-notice and the restoration it scheduled" },
    ],
  },
  copyright_strikes: { personal: "the account a strike is against", rules: [{ kind: "kept", reason: "the repeat-infringer record the published policy promises; the account is cleared from it by its foreign key when deleted" }] },
  handling_copies: {
    personal: "a copy of reported material and who owned it",
    rules: [
      { kind: "job", job: "reports-upkeep", window: "30 days after an intimate-image or picture-of-me matter closes, 12 months after a copyright one, never while another open report names the item; never one child safety governs" },
    ],
  },

  // ── Background work and runtime ──────────────────────────────────────────
  async_jobs: {
    personal: "what a job was given (an email job carries its recipient)",
    rules: [
      { kind: "job", job: "finished-jobs", window: "finished rows, by when they were queued, each queue's retention setting (30 days); no row is exempt, staff alerts included" },
    ],
  },
  rate_limit_counters: {
    personal: "the IP address, account, session or email a limit counts",
    rules: [{ kind: "job", job: "rate-limit-counters", window: "removed by the cleanup once the counter has expired (windows up to 24 hours, the daily upload limit); hourly while the app runs, daily from outside" }],
  },
  worker_lane_heartbeats: systemKept("worker liveness, pruned by the worker itself"),
  picture_copy_attempts: systemKept("one row per attempt to make a screen-size copy: a path and its state, naming no person; an attempt goes with its copy's source (Issue #2017)"),
  picture_copy_conversion: systemKept("one row per kind of picture: when this environment's screen-size copy conversion started"),
  maintenance_runs: systemKept("90 days: each daily run deletes older records as it records itself (api-server lib/maintenanceRuns.ts)"),
  // Engine cleanup of a member's photo (migration 0215; plan
  // PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 8): the record outlives the
  // content it describes so the copy is always deleted; the account id goes at
  // the account's purge (api-server lib/vendorCleanup.ts, releaseVendorCopiesForAccount).
  vendor_file_cleanups: {
    personal: "the account a photo copy belongs to, and the copy's address at the image engine (the copy itself is deleted there)",
    rules: [
      { kind: "account-deletion", effect: "anonymised" },
      { kind: "kept", reason: "the record that a copy at the image engine was deleted, or still has to be; it names no one once the account is gone" },
    ],
  },
  stored_file_deletions: systemKept("picture files still to delete, and the record of each one removed (migration 0174); a storage path, no person"),
  fact_gag_fold_archive: systemKept("the reversal record of the gag fold (migration 0147)"),
  reel_takes: systemKept("an admin's test renders of an Overhype Reel starring our own example photos (migration 0251, prototype); no person"),
  reel_readings: systemKept("an announcer's readings of a fact with our example star's name (migration 0258, prototype); no person"),
  reel_gags: systemKept("a fact's video gags, as an admin directs them on the dev site (migration 0256, prototype); no person"),
  reference_research_cache: systemKept("cached research about a fact"),
  share_link_open_days: systemKept("a count of opened share links per day (migration 0201); nothing about any visitor"),
  email_webhook_events: systemKept("the id and type of each email-provider report already processed (migration 0198), so a redelivered report changes nothing; no address"),
  fact_of_the_day_sends: systemKept("which fact Fact of the Day sent on each New York day and how many emails it queued (migration 0195): the picker's 30-day memory; no person"),
  fal_pricing_cache: systemKept("engine prices"),
  entitlement_grid_revision: systemKept("a version counter"),
  feature_permissions_migration_log: systemKept("a migration's record"),

  // ── Admin records (an admin's account id, cleared at that account's deletion) ─
  admin_actions: adminRecord(null, "the record of moderation decisions"),
  tier_feature_permission_audit: adminRecord(null, "the record of entitlement changes"),
  retired_settings_capture: adminRecord(null, "the settings and entitlement cells retired into code, kept to restore them"),
  fact_taxonomy_runs: adminRecord("facts", "a fact's taxonomy run history"),
  fact_readings: adminRecord("facts", "a fact's readings: the research and draft humor note of each run"),
  fact_gags: adminRecord("facts", "a fact's gags"),
  fact_gag_examples: adminRecord("fact_gags", "a gag's examples"),
  example_face_masks: adminRecord("image_prompt_attempts", "where a moderator placed an example picture's face cut-out"),
  fact_gag_descriptions: adminRecord("fact_gags", "a gag's one-line descriptions"),
  prompt_recipe_versions: adminRecord(null, "prompt wording, never edited"),
  prompt_recipe_promotions: adminRecord(null, "which prompt wording was live when"),
  comparison_sets: adminRecord(null, "engine comparison data"),
  comparison_panels: adminRecord("comparison_sets", "engine comparison data"),
  comparison_cells: adminRecord("comparison_panels", "engine comparison data"),
  comparison_picks: adminRecord("comparison_panels", "engine comparison judgements"),
  comparison_runs: adminRecord("comparison_sets", "engine comparison runs"),
  comparison_reservations: adminRecord("comparison_runs", "engine comparison spend"),
  hashtags: systemKept("the hashtag list"),
  fact_hashtags: { personal: null, rules: [{ kind: "with-parent", parent: "facts" }] },

  // ── Configuration ────────────────────────────────────────────────────────
  admin_config: configKept,
  feature_flags: configKept,
  look_styles: configKept,
  tier_feature_permissions: configKept,
};
