/**
 * Settings that used to be `admin_config` rows and now live in code (launch
 * Phase 13, increment 6; plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md,
 * *Settings into code and the hardening*).
 *
 * Each value is the one production held when it moved (read-only through the
 * Replit connector, 2026-12-07), or, for a key production never stored, the
 * default its reader already used — so nothing changes value on the move.
 * Changing one is a code change and a deploy. An incident is handled by the
 * levers (`settingsRegistry.ts`), the AI pause, read-only mode or suspension,
 * never by loosening a child-safety value.
 *
 * The daily photo-upload caps and the AI spend allowed per credit joined these
 * when the Configuration page was removed (David, 2026-12-07, Issue #1707;
 * migration 0224), at production's values read that day.
 *
 * The heat weights and the membership timings live beside their own logic
 * (`heat.ts`, `membershipTiming.ts`); the NCMEC filing job's retries in
 * `moderation/ncmecJobs.ts`.
 *
 * @purpose The values of every former admin setting that is not an incident lever or running state, at the value production held when it moved into code.
 * @subsystem admin
 */
import {
  CONTENT_RESTORE_WINDOW_DAYS,
  OVERHYPE_DAILY_SAVE_CAP_FREE,
  OVERHYPE_DAILY_SAVE_CAP_LEGENDARY,
  HEIC_PREPARE_DAILY_LIMIT_FREE,
  HEIC_PREPARE_DAILY_LIMIT_LEGENDARY,
  UPLOAD_DAILY_LIMIT_FREE,
  UPLOAD_DAILY_LIMIT_LEGENDARY,
  MAX_IT_FACTOR,
  MAX_IT_ALLOWANCE,
} from "@workspace/api-zod";

export const CODE_SETTINGS = {
  // ── Child-safety and legal ────────────────────────────────────────────────
  /** Every upload is scanned by Arachnid Shield. */
  arachnidShieldEnabled: true,
  /** An Arachnid outage refuses the upload rather than letting it through. */
  arachnidFailOpen: false,
  /** An NSFW classifier error refuses the upload rather than letting it through. */
  nsfwClassifierFailOpen: false,
  nsfwClassifierThreshold: 0.85,
  nsfwClassifierTimeoutMs: 15_000,
  /** An extra address for child-safety case alerts; empty sends only to the fixed address and the admins. */
  ncmecSafetyAlertEmail: "",

  // ── Machine internals ─────────────────────────────────────────────────────
  instanceHeartbeatTtlMinutes: 15,
  rateLimitCounterPurgeBatchSize: 5_000,
  rateLimitCounterPurgeMaxBatches: 20,
  /** 0 keeps image provenance indefinitely. */
  imageProvenanceRetentionDays: 0,
  transientRenderRetentionDays: 30,
  contentRestoreWindowDays: CONTENT_RESTORE_WINDOW_DAYS,
  emailOutboxRetentionDays: 30,
  /** Retention of a finished background job, per queue, when the queue sets none. */
  asyncJobRetentionDays: 30,
  pricingRefreshIntervalMs: 3_600_000,
  /** Extra fal.ai endpoints whose prices are cached, beyond every engine's own. */
  falActiveEndpoints: ["fal-ai/flux-pro/v1.1"] as readonly string[],

  // ── Product copy and limits ───────────────────────────────────────────────
  shareCopy: {
    twitterTemplate: "{fact_text}",
    twitterHashtags: "overhype,legendsaremadeup",
    /** An AI Image is not an Overhype, so it is not tagged as one. */
    aiImageTwitterHashtags: "legendsaremadeup",
    emailSubjectTemplate: "An Overhype of {name} on overhype.me",
    emailBodyTemplate:
      "{name} thought you'd appreciate this:\n\n\"{fact_text}\"\n\nSee it: {permalink}\n\n— Sent from overhype.me, where legends are made up.",
    webShareTitleTemplate: "{name} on overhype.me",
    webShareTextTemplate: "{fact_text}",
    aiImageEmailSubjectTemplate: "An AI Image of {name} on overhype.me",
    aiImageWebShareTitleTemplate: "An AI Image of {name} on overhype.me",
  },
  emailFromAddress: "legends@overhype.me",
  emailReplyTo: "support@overhype.me",
  /** Regular expressions a personal name may not match. */
  nameDenylistPatterns: [] as readonly string[],
  nameValidationMaxCharsPerWord: 20,
  maxOverhypesPerFact: 40,
  userMaxImages: 1000,
  bgDisplayLimitUpload: 20,
  memberPicturesMaxInProgress: 3,
  /** The daily limits Legendary raises live in `@workspace/api-zod` (dailyLimits.ts), which the offers state. */
  overhypeDailySaveCapFree: OVERHYPE_DAILY_SAVE_CAP_FREE,
  overhypeDailySaveCapLegendary: OVERHYPE_DAILY_SAVE_CAP_LEGENDARY,
  /** Photos a free or signed-out member may upload in a day. */
  uploadDailyLimitFree: UPLOAD_DAILY_LIMIT_FREE,
  /** Photos a paying (Legendary) member may upload in a day. */
  uploadDailyLimitPaying: UPLOAD_DAILY_LIMIT_LEGENDARY,
  /** iPhone (HEIC) photos a member may have made ready for the framing window in a day; not uploads (Issue #2189). */
  heicPrepareDailyLimitFree: HEIC_PREPARE_DAILY_LIMIT_FREE,
  heicPrepareDailyLimitPaying: HEIC_PREPARE_DAILY_LIMIT_LEGENDARY,

  // ── "Max it" (Phase 17 plan 3, increment 3; plan PLAN_PHASE17_LOOKS_MAXIT.md) ──
  /** How many times wider and taller a maxed picture is, and the allowance: shared with the page's words (`@workspace/api-zod`, maxIt.ts; Q96, Q97). */
  maxItFactor: MAX_IT_FACTOR,
  maxItAllowance: MAX_IT_ALLOWANCE,

  // ── Admin alert switches ──────────────────────────────────────────────────
  emailAdminAbandonedAlertsEnabled: false,
  stripeNotifyTestModeAlerts: false,
} as const;
