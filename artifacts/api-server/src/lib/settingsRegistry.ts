/**
 * What lives in `admin_config` after settings moved into code (launch Phase 13,
 * increment 6; plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Settings into
 * code and the hardening*).
 *
 * Every key the table has ever held is in exactly one of four lists:
 *
 *  - **Levers** — what an admin changes during an incident, each on the
 *    Billing page beside what it governs, with the bounds written here; a
 *    stored row's own `min_value`/`max_value` no longer decides anything.
 *    There is no settings page (David, 2026-12-07, Issue #1707).
 *  - **Running state** — switches the product writes through its own guarded
 *    routes (Costs, Operations, Safety, member pictures, a release marker).
 *    They stay rows, are never listed as levers, and the generic route
 *    refuses them.
 *  - **Moved into code** — each key's value as production held it on
 *    2026-12-07 (read-only, through the Replit connector). The readers now use
 *    the code value; migration 0222 archives each row in
 *    `retired_settings_capture` and deletes it only when the stored value
 *    equals the value here, refusing otherwise. `settingsRegistry.test.ts`
 *    holds the migration's list equal to this one. Three more followed when
 *    the Configuration page was removed (`MOVED_SETTINGS_0224`, migration
 *    0224).
 *  - **Retired** — keys nothing reads. Archived and deleted without a
 *    comparison, since no value of theirs reaches anything.
 *
 * @purpose The one statement of which admin settings are incident levers (with their bounds), which are running state, and which moved into code at which value.
 * @subsystem admin
 */

import { AI_PAUSE_CONFIG_KEY, AI_PAUSE_LEVEL_CONFIG_KEY, RETIRED_LEVEL_CONFIG_KEY } from "./costLedger/pause";
import { READ_ONLY_CONFIG_KEY } from "./readOnlyMode";
import { RENDER_APPROVAL_AUDIT_KEY } from "./renderApprovalAudit";
import { ACTIVITY_PASS_SCANNED_TO_KEY, ACTIVITY_PASS_SINCE_KEY } from "./activityPassKeys";
import { SOMEONE_ELSE_CONFIG_KEY } from "./memberPictures/someoneElse";
import { MEMBERSHIP_CONFIG } from "./membershipTiming";
import { HEAT_CONFIG } from "./heat";
import { STRIPE_CHECK_BRAKE_DEFAULT, STRIPE_CHECK_BRAKE_KEY } from "./stripeCheck/run";
import { CODE_SETTINGS } from "./codeSettings";
import { NCMEC_SUBMIT_MAX_ATTEMPTS, NCMEC_SUBMIT_RETRY_DELAYS_MS } from "./moderation/ncmecJobs";

// ── Levers ───────────────────────────────────────────────────────────────────

export type LeverDataType = "integer" | "float" | "boolean";

export interface SettingsLever {
  key: string;
  dataType: LeverDataType;
  /** Inclusive bounds for a number; absent for a boolean. */
  min?: number;
  max?: number;
  /** The value a reader uses when the row is absent. */
  fallback: string;
  label: string;
  description: string;
}

/**
 * The incident levers. Bounds are those the rows carried when they moved here
 * (2026-12-07), so no value that was writable becomes unwritable. The brake is
 * set under the check on Billing; Stripe live mode by Billing's mode switch,
 * which verifies the target account first.
 */
export const SETTINGS_LEVERS: readonly SettingsLever[] = [
  {
    key: STRIPE_CHECK_BRAKE_KEY,
    dataType: "integer",
    min: 0,
    max: 1000,
    fallback: String(STRIPE_CHECK_BRAKE_DEFAULT),
    label: "Payment check: members one run may remove",
    description:
      "The daily check against Stripe always restores access or Hypium. It removes them only while one run's removals reach this many members or fewer; above that it removes nothing, lists each removal as held on Billing, and alerts. 0 holds every removal for a person.",
  },
  {
    key: "stripe_live_mode",
    dataType: "boolean",
    fallback: "false",
    label: "Stripe live mode",
    description:
      "On: Stripe uses live credentials and charges real cards. Off: test mode. The switch is refused unless the target mode's Stripe account verifies.",
  },
];

const LEVERS_BY_KEY: ReadonlyMap<string, SettingsLever> = new Map(SETTINGS_LEVERS.map((l) => [l.key, l]));

export function leverFor(key: string): SettingsLever | undefined {
  return LEVERS_BY_KEY.get(key);
}

/**
 * Validate a proposed lever value the way its readers parse it. Returns the
 * canonical stored string, or an error message.
 */
export function validateLeverValue(
  lever: SettingsLever,
  raw: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
    return { ok: false, error: "value is required" };
  }
  const text = String(raw).trim();
  if (text === "" || text.length > 32) return { ok: false, error: "value is required" };
  if (lever.dataType === "boolean") {
    if (text !== "true" && text !== "false") return { ok: false, error: "Value must be true or false" };
    return { ok: true, value: text };
  }
  // Canonical decimal only: readers use parseInt/parseFloat, which read "1e3"
  // as 1 and "2.5abc" as 2.5, so anything else would store one value and apply
  // another.
  const pattern = lever.dataType === "integer" ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/;
  if (!pattern.test(text)) {
    return { ok: false, error: lever.dataType === "integer" ? "Value must be a whole number" : "Value must be a number" };
  }
  const n = Number(text);
  if (lever.min !== undefined && n < lever.min) return { ok: false, error: `Value must be at least ${lever.min}` };
  if (lever.max !== undefined && n > lever.max) return { ok: false, error: `Value must be at most ${lever.max}` };
  return { ok: true, value: text };
}

// ── Running state ────────────────────────────────────────────────────────────

/**
 * Rows the product writes through its own guarded routes. They stay in the
 * table, are not levers and are refused by the generic route. Two NCMEC keys whose readers are gone stay here too, untouched: the
 * legal-safety review decides whether they are deleted, in a later release.
 */
export const RUNNING_STATE_KEYS: readonly string[] = [
  AI_PAUSE_CONFIG_KEY,
  RETIRED_LEVEL_CONFIG_KEY,
  READ_ONLY_CONFIG_KEY,
  RENDER_APPROVAL_AUDIT_KEY,
  SOMEONE_ELSE_CONFIG_KEY,
  "ncmec_submission_enabled",
  "ncmec_ispws_environment",
  "ncmec_backlog_audit_cutoff",
  "ncmec_backlog_audit_completed_at",
];

/**
 * Running state added after migration 0222, whose kept list `RUNNING_STATE_KEYS` mirrors as it stood: rows the
 * product writes itself, refused by the generic route like the rest. The Activity pass's cutoff and watermark
 * (Phase 17 plan 1, increment 6c; lib/activityPass.ts), and the AI pause figure (Issue #2071), whose
 * predecessor above is read only to convert a day re-armed under it.
 */
export const LATER_RUNNING_STATE_KEYS: readonly string[] = [ACTIVITY_PASS_SINCE_KEY, ACTIVITY_PASS_SCANNED_TO_KEY, AI_PAUSE_LEVEL_CONFIG_KEY];

// ── Moved into code ──────────────────────────────────────────────────────────

/**
 * Every moved key and its code value in the form the row stored it. A reader
 * uses the typed constant beside it (`CODE_SETTINGS`, `HEAT_CONFIG`,
 * `MEMBERSHIP_CONFIG`); this map exists so the migration's comparison and the
 * test that guards it read one list.
 */
export const MOVED_SETTINGS: Readonly<Record<string, string>> = {
  // Child-safety and legal.
  arachnid_shield_enabled: String(CODE_SETTINGS.arachnidShieldEnabled),
  arachnid_fail_open: String(CODE_SETTINGS.arachnidFailOpen),
  nsfw_classifier_fail_open: String(CODE_SETTINGS.nsfwClassifierFailOpen),
  nsfw_classifier_threshold: CODE_SETTINGS.nsfwClassifierThreshold.toFixed(2),
  nsfw_classifier_timeout_ms: String(CODE_SETTINGS.nsfwClassifierTimeoutMs),
  ncmec_report_classifier_hits: "false",
  ncmec_safety_alert_email: CODE_SETTINGS.ncmecSafetyAlertEmail,
  // Machine internals.
  async_job_ncmec_submit_max_attempts: String(NCMEC_SUBMIT_MAX_ATTEMPTS),
  async_job_ncmec_submit_retry_delay_4_ms: String(NCMEC_SUBMIT_RETRY_DELAYS_MS[3]),
  instance_heartbeat_ttl_minutes: String(CODE_SETTINGS.instanceHeartbeatTtlMinutes),
  grace_sweep_interval_seconds: String(MEMBERSHIP_CONFIG.grace_sweep_interval_seconds),
  grace_sweep_alert_after_seconds: String(MEMBERSHIP_CONFIG.grace_sweep_alert_after_seconds),
  lease_ttl_seconds: String(MEMBERSHIP_CONFIG.lease_ttl_seconds),
  lease_waiter_timeout_seconds: String(MEMBERSHIP_CONFIG.lease_waiter_timeout_seconds),
  "rate_limit_counters.purge_batch_size": String(CODE_SETTINGS.rateLimitCounterPurgeBatchSize),
  "rate_limit_counters.purge_max_batches": String(CODE_SETTINGS.rateLimitCounterPurgeMaxBatches),
  "image_provenance.retention_days": String(CODE_SETTINGS.imageProvenanceRetentionDays),
  "content.restore_window_days": String(CODE_SETTINGS.contentRestoreWindowDays),
  email_outbox_retention_days: String(CODE_SETTINGS.emailOutboxRetentionDays),
  pricing_refresh_interval_ms: String(CODE_SETTINGS.pricingRefreshIntervalMs),
  fal_active_endpoints: JSON.stringify(CODE_SETTINGS.falActiveEndpoints),
  // Product copy and limits.
  share_copy_twitter_template: CODE_SETTINGS.shareCopy.twitterTemplate,
  share_copy_twitter_hashtags: CODE_SETTINGS.shareCopy.twitterHashtags,
  share_copy_web_share_title_template: CODE_SETTINGS.shareCopy.webShareTitleTemplate,
  share_copy_web_share_text_template: CODE_SETTINGS.shareCopy.webShareTextTemplate,
  // The live subject says "An Overhype" since Issue #2295; the literal is what migration 0222 moved.
  share_copy_email_subject_template: "A meme of {name} on overhype.me",
  share_copy_email_body_template: CODE_SETTINGS.shareCopy.emailBodyTemplate,
  email_from_address: CODE_SETTINGS.emailFromAddress,
  email_reply_to: CODE_SETTINGS.emailReplyTo,
  name_denylist_patterns: JSON.stringify(CODE_SETTINGS.nameDenylistPatterns),
  name_validation_max_chars_per_word: String(CODE_SETTINGS.nameValidationMaxCharsPerWord),
  max_memes_per_fact: String(CODE_SETTINGS.maxOverhypesPerFact),
  user_max_images: String(CODE_SETTINGS.userMaxImages),
  bg_display_limit_upload: String(CODE_SETTINGS.bgDisplayLimitUpload),
  heat_weight_reaction: String(HEAT_CONFIG.reaction),
  heat_weight_share: String(HEAT_CONFIG.share),
  heat_weight_made: String(HEAT_CONFIG.made),
  heat_half_life_days: String(HEAT_CONFIG.halfLifeDays),
};

/**
 * The three levers the Configuration page held until David removed it
 * (2026-12-07, Issue #1707): a setting earns a place only if it must change
 * mid-incident faster than a release and nothing else covers that incident;
 * read-only mode, suspension and the AI pause cover these. Each is at the value
 * production held that day (read-only, through the Replit connector); readers
 * use `CODE_SETTINGS`. Migration 0224 archives and deletes each row only when
 * it equals the value here. Kept apart from `MOVED_SETTINGS`, which is
 * migration 0222's list and is held equal to it.
 */
export const MOVED_SETTINGS_0224: Readonly<Record<string, string>> = {
  upload_rate_limit_registered_per_day: String(CODE_SETTINGS.uploadDailyLimitFree),
  upload_rate_limit_legendary_per_day: String(CODE_SETTINGS.uploadDailyLimitPaying),
  // Retired with the per-Hypium block (Issue #2071); the literal is what migration 0224 moved.
  budget_per_credit_ceiling_usd: "0.30",
};

// ── Retired ──────────────────────────────────────────────────────────────────

/** Keys no code reads; archived and deleted without a comparison. */
export const RETIRED_SETTING_KEYS: readonly string[] = [
  "ai_max_images_per_gender",
  "name_validation_max_words",
  "quarantine_evidence_retention_days",
  "email_max_attempts",
  "email_retry_delay_1_ms",
  "email_retry_delay_2_ms",
  "email_retry_delay_3_ms",
  "email_retry_delay_4_ms",
];

/** Which list a key is in, or `unknown`. */
export function classifySettingKey(key: string): "lever" | "running_state" | "moved" | "retired" | "unknown" {
  if (LEVERS_BY_KEY.has(key)) return "lever";
  if (RUNNING_STATE_KEYS.includes(key) || LATER_RUNNING_STATE_KEYS.includes(key)) return "running_state";
  if (Object.prototype.hasOwnProperty.call(MOVED_SETTINGS, key)) return "moved";
  if (Object.prototype.hasOwnProperty.call(MOVED_SETTINGS_0224, key)) return "moved";
  if (RETIRED_SETTING_KEYS.includes(key)) return "retired";
  return "unknown";
}
