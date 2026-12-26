// Sentry must be the very first import so its hooks register before any other
// module loads. Because we bundle with esbuild, OTel can't intercept express
// via the module loader — but setupExpressErrorHandler in app.ts captures all
// unhandled errors, which is all we need.
import "./instrument";
// MUST stay here, second only to ./instrument: this module asserts required
// production configuration at IMPORT time, so it has to be evaluated before
// the imports below pull in the database-backed module graph. See
// lib/bootChecks.ts for why a call in the body of this file is too late.
import "./lib/bootChecks.js";
// Third, and for the same reason: which role this process was started as, and
// whether it has every setting that role needs (lib/processRole.ts).
import "./lib/roleChecks.js";
import * as Sentry from "@sentry/node";
import { createApp } from "./app";
import { logger } from "./lib/logger";
import { runFriendPhotoCleanup } from "./lib/memberPictures/friendPhoto";
import { stripeDriver } from "./lib/stripeDriver.js";
import { absorbFatalStreamError } from "./lib/stdioGuard";
import { ensureSchema } from "./lib/seed";
import { assertSchemaCurrent, closePool, runMigrations } from "@workspace/db";
import { isProductionEnv } from "./lib/env";
import { processRole, runsBackgroundWork, servesRequests } from "./lib/processRole";
import { keepRunning } from "./lib/keepRunning";
import { assertStripeMirrorCurrent, migrateStripeMirror } from "./lib/stripeMirrorSchema";
import { reportAuditBoundary } from "./lib/auditBoundaryReport";
import { assertFingerprintFillWorked, backfillEmbeddings } from "./lib/embeddings";
import { refreshPricingCache } from "./lib/falPricing";
import { CODE_SETTINGS } from "./lib/codeSettings";
import { beginTaskMonitoring } from "./lib/recurringTasks";
import { msUntilNextTopOfHour, scheduleRecurringTask } from "./lib/taskScheduler";
import { deliveryCheck } from "./lib/deliveryChecks/table";
import { factOfTheDayStep, msUntilNextSend } from "./jobs/factOfTheDay";
import { attachShutdownHandlers } from "./shutdown";
import { keepIdleConnectionsOpen } from "./lib/httpKeepAlive";
import { registerEmailHandler } from "./lib/email.js";
import { prepareListMailAtStart } from "./lib/emailChoices.js";
import { registerEnrichmentJobHandlers } from "./lib/enrichmentJobs.js";
import { registerReadingJobHandlers } from "./lib/readingJobs.js";
import { registerImagePromptHandlers } from "./lib/imagePromptJobs.js";
import { registerEnlargementHandler } from "./lib/enlargements/job.js";
import { registerOverhypeEnlargementHandler } from "./lib/enlargements/overhypes.js";
import { ENLARGEMENT_ENDPOINTS } from "./lib/enlargements/recipe.js";
import { registerComparisonHandlers } from "./lib/comparison/runs.js";
import { registerGagFoldHandler } from "./lib/gags/foldJob.js";
import { registerReelTakeHandler } from "./lib/reels/takes.js";
import { registerFactBulkHandler } from "./lib/factBulk.js";
import { registerVisualConceptJobHandlers } from "./lib/visualConceptJobs.js";
import { registerGagPrefillJobHandler } from "./lib/gags/prefill.js";
import { registerOperationsDrillHandler } from "./lib/operationsDrill.js";
import { registerPhotoSubjectCheckHandler } from "./lib/memberPictures/photoCheckJob.js";
import { registerPictureCopyHandler } from "./lib/pictureCopies/work.js";
import { registerStripeCheckHandler } from "./lib/stripeCheck/run.js";
import { registerMemberStripeCheckHandler } from "./lib/stripeCheck/member.js";
import { registerNcmecSubmitHandler, scheduleNcmecReconciler } from "./lib/moderation/ncmecSubmission";
import { runAsyncJobsWorker } from "./lib/asyncJobs.js";
import { ALL_ENGINES } from "./lib/engines";
import { ensureFalConfigured, getFalApiKey } from "./lib/falClient";
import { runStripeBootVerification, startStripeAfterBoot } from "./lib/stripeInit.js";

const rawPort = process.env["PORT"];

if (servesRequests() && !rawPort) {
  throw new Error("PORT environment variable is required but was not provided.");
}

const port = Number(rawPort);

if (servesRequests() && (Number.isNaN(port) || port <= 0)) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// Boot-time visibility for the per-mode Stripe env vars. Both mode-specific
// secret keys and webhook signing secrets are required so that flipping the
// stripe_live_mode toggle never lands on an unconfigured mode at runtime.
// Without a mode's webhook signing secret every delivery in that mode is
// REFUSED — there is no fallback to the managed-webhook row any more (launch
// Phase 15, increment 4) — and Stripe setup reports the mode as not set up.
// The secret-key check is also a warning rather than fatal so the server can
// still boot for non-Stripe routes; getCredentials() throws when invoked.
// The fake driver holds no credentials by design (#566), so it gets one info
// line instead of warnings describing a misconfiguration that is not there.
const isFakeStripe = stripeDriver().kind === "fake";
const stripePresence = stripeDriver().credentialPresence();
if (isFakeStripe) {
  logger.info("Stripe: the FAKE driver is selected (STRIPE_BACKEND=fake-double) — test mode only, no real account");
}
const missingStripeSecretVars: string[] = [];
if (!isFakeStripe && !stripePresence.secretKeyTest) missingStripeSecretVars.push("STRIPE_SECRET_KEY_TEST");
if (!isFakeStripe && !stripePresence.secretKeyLive) missingStripeSecretVars.push("STRIPE_SECRET_KEY_LIVE");
if (missingStripeSecretVars.length > 0) {
  logger.warn(
    { missing: missingStripeSecretVars },
    "Missing Stripe secret-key env var(s) — Stripe calls in the affected mode will throw until they are set.",
  );
}

const missingWebhookSecretVars: string[] = [];
if (!isFakeStripe && !stripePresence.webhookSecretTest) missingWebhookSecretVars.push("STRIPE_WEBHOOK_SECRET_TEST");
if (!isFakeStripe && !stripePresence.webhookSecretLive) missingWebhookSecretVars.push("STRIPE_WEBHOOK_SECRET_LIVE");
if (!isFakeStripe && !stripePresence.webhookEndpointTest) missingWebhookSecretVars.push("STRIPE_WEBHOOK_ENDPOINT_ID_TEST");
if (!isFakeStripe && !stripePresence.webhookEndpointLive) missingWebhookSecretVars.push("STRIPE_WEBHOOK_ENDPOINT_ID_LIVE");
if (missingWebhookSecretVars.length > 0) {
  logger.warn(
    { missing: missingWebhookSecretVars },
    "Missing Stripe webhook env var(s) — the affected mode(s) are not set up: without a signing secret every delivery is refused, and without an endpoint id Stripe setup cannot check the endpoint. The operator provisions one endpoint per environment and mode in Stripe and sets both, unsynced per environment.",
  );
}

// The boot-time tier reconciler is gone.
//
// It scanned for "an active subscription row but tier != legendary" and set the
// tier directly — a seventh writer of the field this model derives, and one that
// could only ever UPGRADE. It had no notion of the allowlist, of a lost dispute,
// of a refunded purchase or of an expired grace window, so under the new model it
// would have re-granted access the derivation had just correctly withdrawn.
//
// Its actual job — catching webhook gaps — is what reconciliation does, on a
// cadence, against authoritative Stripe state rather than against local rows.

// ── fal.ai Pricing Cache ────────────────────────────────────────────────────
//
// The pricing cache covers every fal endpoint the platform calls. We seed it
// from two sources, deduped:
//   1. `CODE_SETTINGS.falActiveEndpoints` (lib/codeSettings.ts), the list that
//      was the `fal_active_endpoints` setting until it moved into code.
//   2. Every engine's endpoint, so nobody keeps two lists in sync.
//
// Runtime callers (videoPipelineRunner, etc.) read from this cache via
// getCachedPrice(). fal is the source of truth for pricing — code-side
// `estimatedCostUsdPerSecond` on EngineDefinition is only a fallback for
// when the cache hasn't been populated yet (boot race, new engine just added).
async function resolveActiveEndpoints(): Promise<string[]> {
  const engineIds = ALL_ENGINES.map((e) => e.endpointId);
  // Dedupe preserving insertion order.
  // "Max it"'s upscalers (Phase 17 plan 3, M8): priced at fal's published rate, not an estimate.
  return Array.from(new Set([...CODE_SETTINGS.falActiveEndpoints, ...engineIds, ...ENLARGEMENT_ENDPOINTS]));
}

// Every recurring task below runs on the shared scheduler (lib/taskScheduler.ts):
// its first run comes when the inventory says (recurringTasks.ts, firstRunMs),
// a failed run or an unrecorded completion is tried again in minutes, and
// otherwise it waits its cadence. Each task here is safe to run again soon.
const HOURLY_MS = 60 * 60 * 1000;

// The fal.ai pricing cache: warmed at boot (the first run, at once), then
// refreshed every `CODE_SETTINGS.pricingRefreshIntervalMs` (one hour).
async function initPricingCache(): Promise<void> {
  scheduleRecurringTask({
    cadenceMs: CODE_SETTINGS.pricingRefreshIntervalMs,
    steps: [
      {
        id: "pricing_refresh",
        run: async () => {
          const ids = await resolveActiveEndpoints();
          await refreshPricingCache(ids);
          logger.info({ count: ids.length }, "fal.ai pricing cache refreshed");
        },
        failureMessage: "fal.ai pricing cache refresh failed — continuing on the cache it has",
      },
    ],
  });
}

// Hourly at the top of the hour: purge transient_renders rows older than the
// configured TTL, and image provenance past its retention (a no-op while that
// setting is 0). Also once a couple of minutes after a start, so a restart
// that straddles the top of the hour never skips an hour's run.
function scheduleTransientRenderPurger() {
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    nextMarkMs: () => msUntilNextTopOfHour(),
    steps: [
      {
        id: "transient_render_purge",
        run: async () => {
          const { runTransientRenderPurger } = await import("./jobs/transientRenderPurger");
          const result = await runTransientRenderPurger();
          if (result.deleted > 0) logger.info(result, "transient_renders purger run");
        },
        failureMessage: "transient_renders purger failed",
      },
      {
        id: "provenance_retention_purge",
        run: async () => {
          const { runProvenanceRetentionPurge } = await import("./jobs/provenanceRetentionPurger");
          await runProvenanceRetentionPurge();
        },
        failureMessage: "image provenance retention purge failed",
      },
    ],
  });
}

// Hourly: delete expired `rate_limit_counters` rows in bounded batches. A run
// that stops on its budget with rows still eligible comes back in a minute,
// so a backlog drains promptly. Safe on several instances at once: batches
// take their rows FOR UPDATE SKIP LOCKED.
// Every minute: settle members' AI pictures that will not be delivered (failed,
// abandoned or stranded), returning their credits, and end stranded moderation
// renders. Settlement never waits on
// the queue's best-effort abandonment hook (launch Phase 7, increment 2).
function scheduleMemberPictureSettlement() {
  scheduleRecurringTask({
    cadenceMs: 60_000,
    steps: [
      {
        id: "member_picture_settlement",
        run: async () => {
          const { runMemberPictureSettlementPass } = await import("./lib/memberPictures/settlement");
          await runMemberPictureSettlementPass();
        },
        failureMessage: "member picture settlement pass failed",
      },
      // A "Max it" run whose job is gone, or that ran past its deadline, ends failed and gives its place
      // back, whether or not a job hook ran (Phase 17 plan 3, M3).
      {
        id: "enlargement_settlement",
        run: async () => {
          const { runEnlargementSettlementPass } = await import("./lib/enlargements/settlement");
          await runEnlargementSettlementPass();
        },
        failureMessage: "Max it settlement pass failed",
      },
      // Every eligible Overhype of a maxed source gets its larger file (PLAN_PHASE17_MEME_MAXIT.md D5): stranded
      // redraws end, and whatever a source's completion or an Overhype's save missed is scheduled.
      {
        id: "overhype_enlargement_pass",
        run: async () => {
          const { runOverhypeEnlargementPass } = await import("./lib/enlargements/overhypes");
          await runOverhypeEnlargementPass();
        },
        failureMessage: "larger Overhype pass failed",
      },
      // A moderation render the queue gave up on, whose failure was never
      // written (a crash at that moment), ends instead of reading "Drawing…"
      // for good (Issue #1020).
      {
        id: "stranded_render_pass",
        run: async () => {
          const { runStrandedRenderPass } = await import("./lib/strandedRenders");
          await runStrandedRenderPass();
        },
        failureMessage: "stranded render pass failed",
      },
    ],
  });
  // Every five minutes: friend's photos (plan PLAN_OVERHYPE_WHO.md, C3). Close
  // those past their 24 hours, then clean every closed one no attempt still
  // needs, from live storage and the image engine. A failed step is retried.
  // Then the engine cleanup of every member's photo copy and request.
  scheduleRecurringTask({
    cadenceMs: 5 * 60_000,
    steps: [
      {
        id: "friend_photo_cleanup",
        run: async () => {
          const r = await runFriendPhotoCleanup();
          if (r.closed || r.cleaned || r.failed) logger.info(r, "[friendPhoto] cleanup run");
        },
        failureMessage: "friend photo cleanup failed",
      },
      {
        // Every copy of a member's photo at the image engine, and every
        // request made with one, deleted there once nothing of ours still
        // needs it (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 8;
        // lib/vendorCleanup.ts). Failures are kept and retried.
        id: "vendor_cleanup",
        run: async () => {
          const { runVendorCleanup } = await import("./lib/vendorCleanup");
          await runVendorCleanup();
        },
        failureMessage: "engine cleanup failed",
      },
    ],
  });
}

function scheduleRateLimitCounterPurger() {
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    steps: [
      {
        id: "rate_limit_counter_purge",
        run: async () => {
          const { runRateLimitCounterPurger } = await import("./jobs/rateLimitCounterPurger");
          // The purger logs its own counts.
          const result = await runRateLimitCounterPurger();
          return result.budgetExhausted ? { followUpMs: 60 * 1000 } : undefined;
        },
        failureMessage: "rate_limit_counters purge failed",
      },
    ],
  });
}

// Every fifteen minutes: reports upkeep (launch Phase 9, increment 2;
// jobs/reportsUpkeep.ts). Safe on several instances at once.
function scheduleReportsUpkeep() {
  scheduleRecurringTask({
    cadenceMs: 15 * 60_000,
    steps: [
      {
        id: "reports_upkeep",
        run: async () => {
          const { runReportsUpkeep } = await import("./jobs/reportsUpkeep");
          await runReportsUpkeep();
        },
        failureMessage: "reports upkeep failed",
      },
    ],
  });
}

// Every fifteen minutes: copyright restorations that have come due (launch
// Phase 9, increment 3; lib/reports/copyright.ts). Safe on several
// instances at once.
function scheduleCopyrightRestoration() {
  scheduleRecurringTask({
    cadenceMs: 15 * 60_000,
    steps: [
      {
        id: "copyright_restoration",
        run: async () => {
          const { runCopyrightRestorations } = await import("./lib/reports/copyright");
          await runCopyrightRestorations();
        },
        failureMessage: "copyright restoration failed",
      },
    ],
  });
}

// Hourly: remove the photos, generated images and Overhypes their owners deleted
// more than the restore window ago (jobs/contentPurger.ts). Safe on several
// instances at once: each row is claimed under its owner's lock and re-read.
function scheduleContentPurger() {
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    steps: [
      {
        id: "content_purge",
        run: async () => {
          const { runContentPurger } = await import("./jobs/contentPurger");
          await runContentPurger();
        },
        failureMessage: "[content-purger] run failed",
      },
      {
        // Picture files still on the durable cleanup list (lib/storedFileDeletions.ts):
        // retried until gone. A batch a run; a run that leaves a full batch
        // comes back in a minute, so a backlog drains promptly.
        id: "stored_file_cleanup",
        run: async () => {
          const { runStoredFileCleanup } = await import("./lib/storedFileDeletions");
          const result = await runStoredFileCleanup();
          return result.deleted >= 200 ? { followUpMs: 60 * 1000 } : undefined;
        },
        failureMessage: "[stored-file-deletions] sweep failed",
      },
      {
        // Screen-size copies (Issue #2017): reconcile attempts a stopped worker left, then queue every
        // source still missing an applicable copy (a lost enqueue, a failed job), within the conversion gate.
        id: "picture_copy_sweep",
        run: async () => {
          const { runCopySweep } = await import("./lib/pictureCopies/work");
          await runCopySweep();
        },
        failureMessage: "[picture-copies] sweep failed",
      },
    ],
  });
}

// Hourly: fill what fal billed for each gag render (lib/renderBilling.ts),
// with the billing-read key, so viewing a render's history calls nobody. Its
// own timer: a fal outage retries this alone, not its neighbours.
function scheduleRenderBillingFill() {
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    steps: [
      {
        id: "render_billing_fill",
        run: async () => {
          const { runRenderBillingFill } = await import("./lib/renderBilling");
          await runRenderBillingFill();
        },
        failureMessage: "[render-billing] fill failed",
      },
    ],
  });
}

// Every ten minutes: draft a one-line description for every gag version that
// has none for its content (lib/gags/descriptions.ts; plan
// PLAN_PHASE7_AI_PICTURE_FLOW.md, Q14: 1). It reads stored gags, so editor
// saves, the prefill job and the backfill are one path. A full batch comes
// back in a minute, so the first backfill drains promptly. Drafts are
// unreviewed: nothing here reaches members.
function scheduleGagDescriptionSweep() {
  scheduleRecurringTask({
    cadenceMs: 10 * 60 * 1000,
    steps: [
      {
        id: "gag_description_sweep",
        run: async () => {
          const { runDescriptionSweep, DESCRIPTION_SWEEP_BATCH } = await import("./lib/gags/descriptions");
          const result = await runDescriptionSweep();
          if (result.queued > 0 || result.failed > 0) logger.info({ ...result }, "[gag-descriptions] sweep run");
          return result.queued >= DESCRIPTION_SWEEP_BATCH ? { followUpMs: 60 * 1000 } : undefined;
        },
        failureMessage: "[gag-descriptions] sweep failed",
      },
    ],
  });
}

// Hourly (and a few minutes after a start): fill the duplicate fingerprint of
// every approved fact that lacks one, live or deactivated, a bounded batch a
// run (plan PLAN_FACT_LIFECYCLE_REBUILD.md 2C: "Missing fingerprints are
// filled automatically; nothing else runs on its own"). A fact whose embedding
// fails is logged and tried again next run. A run in which every fact failed
// is a failed run, so it is retried soon and, still failing, reads as overdue
// on the health check (Issue #1018, increment 3.3).
// The AI cost record (launch Phase 11, increment 1): every process's start is
// written once, durably, and a recording server's presence every ten-minute slot, so a day's
// coverage rests on evidence a heartbeat prune cannot erase. Hourly: render
// receipts whose live cost write never landed are repaired, and open days'
// totals recomputed. Making days final and removing their detail is the daily
// maintenance run's job ("ai-cost-record").
function scheduleCostLedger() {
  scheduleRecurringTask({
    cadenceMs: 5 * 60 * 1000,
    steps: [
      {
        id: "cost_recording_observation",
        run: async () => (await import("./lib/costLedger/upkeep")).observeRecording(),
        failureMessage: "[costLedger] coverage observation failed",
      },
    ],
  });
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    steps: [
      {
        id: "ai_cost_upkeep",
        run: async () => {
          const { repairRenderReceipts, recomputeOpenDays } = await import("./lib/costLedger/upkeep");
          const repaired = await repairRenderReceipts();
          const recomputed = await recomputeOpenDays();
          if (repaired.confirmed + repaired.possible + repaired.failed > 0) logger.info({ repaired, recomputed }, "[costLedger] upkeep run");
        },
        failureMessage: "[costLedger] upkeep failed",
      },
    ],
  });
  // Every minute (launch Phase 11, increment 4; Issue #2071): the day's
  // uncovered AI spending, the site's and each account's, against its figures;
  // rings David's phone, and pauses AI for everyone past the site's figure.
  // Rough by intent: a minute stale.
  scheduleRecurringTask({
    cadenceMs: 60 * 1000,
    steps: [
      {
        id: "ai_tripwire",
        run: async () => {
          await (await import("./lib/costLedger/accountStop")).runDailySpendChecks();
        },
        failureMessage: "[aiPause] the tripwire could not run",
      },
    ],
  });
  // Hourly (launch Phase 11, increment 2): what fal and OpenAI billed, per
  // submission and per day, and Stripe's takings and fees per day. Its own
  // timer, so a provider's outage retries these alone; a provider's failure is
  // noted against its source (two days unread rings), never thrown.
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    steps: [
      {
        id: "cost_bill_reads",
        run: async () => (await import("./lib/costLedger/reads")).runCostLedgerReads(),
        failureMessage: "[costLedger] bill and revenue reads failed",
      },
    ],
  });
}

// Every five minutes (Phase 17 plan 1, increment 6c): the Activity feed's entries for credits, AI Images and
// membership, read from the permanent record after commit (lib/activityPass.ts). Safe on several instances at
// once: every entry has its occurrence identity, and the watermark only moves forward.
function scheduleActivityPass() {
  scheduleRecurringTask({
    cadenceMs: 5 * 60 * 1000,
    steps: [
      {
        id: "activity_pass",
        run: async () => {
          const counts = await (await import("./lib/activityPass")).runActivityPass();
          if (Object.values(counts).some((n) => n > 0)) logger.info({ counts }, "[activity] recurring pass wrote entries");
        },
        failureMessage: "[activity] recurring pass failed",
      },
    ],
  });
}

// Daily (Issue #1921): fill in the facts older Hypium history lines name — a pack's count, a membership's plan,
// why Hypium moved — from the records that establish them (lib/credits/historyFill.ts). Idempotent and safe on
// several instances: every write only fills a missing fact.
function scheduleCreditHistoryFill() {
  scheduleRecurringTask({
    cadenceMs: 24 * 60 * 60 * 1000,
    steps: [
      {
        id: "credit_history_fill",
        run: async () => (await import("./lib/credits/historyFill")).scheduledCreditHistoryFill(),
        failureMessage: "[credit-history] fill pass failed",
      },
    ],
  });
}

function scheduleFingerprintFill() {
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    steps: [
      {
        id: "fingerprint_fill",
        run: async () => {
          const { processed, failed } = await backfillEmbeddings();
          if (processed > 0 || failed > 0) logger.info({ processed, failed }, "Duplicate fingerprint fill run");
          assertFingerprintFillWorked({ processed, failed });
        },
        failureMessage: "duplicate fingerprint fill failed",
      },
    ],
  });
}

// Hourly: advance every pending account deletion (lib/accountDeletion.ts).
// Safe on several instances at once: every stage is a compare-and-set, and the
// purge runs under the owner's lock.
function scheduleAccountDeletionWorker() {
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    steps: [
      {
        id: "account_deletion",
        run: async () => {
          const { runAccountDeletionWorker } = await import("./lib/accountDeletion");
          await runAccountDeletionWorker();
        },
        failureMessage: "[account-deletion] worker run failed",
      },
    ],
  });
}

// Hourly: delete expired sign-in sessions (lib/sessionSweep.ts), and the
// retention windows' expired rows (lib/dataLifecycle.ts). The daily
// maintenance call runs both too. Safe on several instances at once: the
// session sweep takes its rows SKIP LOCKED, and the windows' deletes are
// idempotent. One failing does not stop the other.
function scheduleSessionAndRetentionWindowJobs() {
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    steps: [
      {
        id: "session_sweep",
        run: async () => {
          const { sweepExpiredSessions } = await import("./lib/sessionSweep");
          const result = await sweepExpiredSessions();
          if (result.deleted > 0) logger.info(result, "[session-sweep] run");
        },
        failureMessage: "[session-sweep] run failed",
      },
      {
        id: "retention_windows",
        run: async () => {
          const { runRetentionWindowJobs } = await import("./lib/dataLifecycle");
          const result = await runRetentionWindowJobs();
          if (Object.values(result).some((n) => n > 0)) logger.info(result, "[retention-windows] run");
        },
        failureMessage: "[retention-windows] run failed",
      },
    ],
  });
}

// Every five minutes: expired sign-in states and unproven sign-ins (routes/auth.ts).
// Safe on several instances at once: each run only deletes rows already expired.
function scheduleSignInStateSweep() {
  scheduleRecurringTask({
    cadenceMs: 5 * 60_000,
    steps: [
      {
        id: "oauth_state_sweep",
        run: async () => {
          const { runSignInStateSweep } = await import("./routes/auth");
          await runSignInStateSweep();
        },
        failureMessage: "expired sign-in state sweep failed",
      },
    ],
  });
}

// Daily: the automatic check against Stripe (launch Phase 10, increment 4;
// lib/stripeCheck/run.ts). The step queues one run as a job on the bulk lane,
// unless a run happened inside the cadence: every server arms this timer, and
// the job's dedupe key keeps two runs from ever overlapping. The job records
// the task's completion itself, and only for a complete read of Stripe.
function scheduleStripeCheck() {
  scheduleRecurringTask({
    cadenceMs: 24 * HOURLY_MS,
    steps: [
      {
        id: "stripe_check",
        recordsItself: true,
        run: async () => {
          const { scheduledStripeCheck } = await import("./lib/stripeCheck/run");
          // A skip returns when the next run is due; the scheduler wakes then.
          return scheduledStripeCheck();
        },
        failureMessage: "[stripe-check] the daily run could not be queued",
      },
    ],
  });
}

// Hourly, at the top of the hour: the Stripe delivery checks (Operations
// watch, Phase 1; PLAN_OPS_CANARY.md; lib/deliveryChecks/). The heartbeat asks
// Stripe for a harmless signed event and judges it a few minutes later and at
// fifteen minutes (its follow-ups); production also knocks on the development
// site's payment address from outside, five minutes past. Each environment
// runs only the checks its table row says run here. Every run is safe on
// several instances: the hour is the attempt's identity and Stripe's
// idempotency key.
function scheduleDeliveryChecks() {
  if (deliveryCheck("stripe_heartbeat").runsHere()) {
    scheduleRecurringTask({
      cadenceMs: HOURLY_MS,
      nextMarkMs: () => msUntilNextTopOfHour(),
      steps: [
        {
          id: "stripe_delivery_check",
          run: async () => (await import("./lib/deliveryChecks/heartbeat")).scheduledHeartbeat(),
          failureMessage: "[deliveryChecks] the Stripe heartbeat run failed",
        },
      ],
    });
  }
  if (deliveryCheck("dev_webhook_probe").runsHere()) {
    scheduleRecurringTask({
      cadenceMs: HOURLY_MS,
      nextMarkMs: () => msUntilNextTopOfHour() + 5 * 60_000,
      steps: [
        {
          id: "dev_delivery_probe",
          run: async () => (await import("./lib/deliveryChecks/probe")).scheduledProbe(),
          failureMessage: "[deliveryChecks] the development probe run failed",
        },
      ],
    });
  }
}

// Once per boot, a couple of minutes in: bake every recipe Overhype saved before
// Overhypes were baked at save (launch Phase 5, plan S16; lib/overhypeBake.ts). A
// no-op once every Overhype is a file, and safe on several instances at once: a
// file already stored counts as baked, and baked_at is set only when null.
function scheduleOverhypeBakeBackfill() {
  setTimeout(async () => {
    try {
      const { backfillOverhypeBakes } = await import("./lib/overhypeBake");
      const counts = await backfillOverhypeBakes();
      if (counts.selected > 0) logger.info(counts, "[overhype-bake] backfill");
    } catch (err) {
      logger.error({ err }, "[overhype-bake] backfill failed");
    }
  }, 2 * 60 * 1000).unref();
}

// Hourly, in production only: one media-backup pair (the
// database point and the media states it needs), and once a day the backup's
// expiry (jobs/mediaBackupJob.ts). A retry is safe: the capture takes an
// advisory lock and skips when a recent pair exists.
function scheduleMediaBackup() {
  // Said once at boot, loudly when production has no backup: every
  // photo delete and ACL change is then refused (lib/mediaBackup/config.ts).
  import("./lib/mediaBackup/config")
    .then(({ preservation }) => {
      const p = preservation();
      if (p.mode === "unavailable") logger.error({ reason: p.reason }, "[media-backup] not configured: photo deletes and access changes are refused until it is");
      else logger.info({ mode: p.mode }, "[media-backup] preservation");
    })
    .catch((err: unknown) => logger.error({ err }, "[media-backup] misconfigured: photo deletes and access changes will fail"));
  if (!isProductionEnv()) return;
  scheduleRecurringTask({
    cadenceMs: HOURLY_MS,
    steps: [
      {
        id: "media_backup",
        run: async () => {
          const { runScheduledMediaBackup } = await import("./jobs/mediaBackupJob");
          const outcome = await runScheduledMediaBackup();
          // A skip is a completed run that had nothing to do.
          if (outcome.startsWith("skipped")) logger.info({ outcome }, "[media-backup] capture");
        },
        failureMessage: "[media-backup] capture failed",
      },
    ],
  });
}

// Daily at 08:00 America/New_York, and a few minutes after a start: Fact of the Day.
// runDailyFactOfTheDay queues the day's emails and writes the day's mark in one
// transaction, so the scheduler's retry after a failure, its catch-up after a
// start and the jobs route never email anyone twice (Issue #1092).
function scheduleDailyFactJob() {
  scheduleRecurringTask({
    cadenceMs: 24 * HOURLY_MS,
    nextMarkMs: () => msUntilNextSend(),
    steps: [factOfTheDayStep()],
  });
}

// ── Startup sequence ─────────────────────────────────────────────────────────
// Only the two DB steps run before listen() so the port opens in seconds.
// Everything else (Stripe, membership reconcile, backfills) runs in the
// background and does not block port binding.

// What this process does is its role (lib/processRole.ts). `api` and `worker`
// never migrate: they refuse to start until this release's `migrate` has run.
if (processRole() === "api" || processRole() === "worker") {
  await assertSchemaCurrent();
  await assertStripeMirrorCurrent();
} else {
  // Apply any pending database migrations before accepting requests
  await runMigrations();

  // Idempotent schema & config seed (ADD COLUMN IF NOT EXISTS, INSERT … ON CONFLICT DO NOTHING)
  await ensureSchema();
}

if (processRole() === "migrate") {
  await migrateStripeMirror({ databaseUrl: process.env["DATABASE_URL"]! });
  await closePool();
  logger.info("The database is at this release's schema");
  process.exit(0);
}

// One [audit-boundary] line: the NCMEC ledger's protection as it is. Damage to the guard
// alerts in a deployment and never stops the start, so the port does not wait for it; it
// never throws (Launch Phase 15, 5c).
if (runsBackgroundWork()) void reportAuditBoundary();

// Configure the fal.ai client once at boot. Every fal-calling code path
// (videoPipelineRunner, falAutoSubtitle, legacyAiImagePipeline, userImageUpload,
// the comparison runs, …) imports from lib/falClient.ts and
// relies on this module-level config rather than calling fal.config()
// individually. Boot fails loudly when the key is missing so we don't
// surface a misleading "Unauthorized" from fal at the first request.
if (getFalApiKey()) {
  ensureFalConfigured();
} else {
  logger.warn(
    "[falClient] FAL_AI_API_KEY not set — fal.ai integration disabled. " +
      "Image/video generation routes will return 503 until the key is provided.",
  );
}

// ── The Stripe account guard's boot phase ────────────────────────────────────
// This is deliberately the LAST thing before the port is bound, and its
// position is the requirement — not "outside initStripe()", not "earlier in the
// file". A confirmed wrong account must never serve a request, and a process
// that binds its port and then exits is a crash loop that serves requests in
// between. See lib/stripeInit.ts.
//
// It is bounded by a timeout, so an unreachable Stripe delays boot by at most
// that bound rather than blocking it: only a CONFIRMED mismatch is fatal.
const stripeBootOutcome = await runStripeBootVerification();
if (stripeBootOutcome.kind === "fatal") {
  logger.error(
    { reason: stripeBootOutcome.reason },
    "REFUSING TO START — the Stripe credentials do not belong to the account this environment declared. No Stripe mutation was attempted and the port was never bound.",
  );
  process.exit(1);
}

// Bind the port now — deployment health checks can pass immediately.
function serve(): (signal: string) => void {
  const server = createApp().listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info({ port }, "Server listening");
    // Load the watermark marker now (under half a second) rather than on the first Overhype; a failure here is logged and
    // the first Overhype retries the load, refusing to send the Overhype if it still fails (image tracing, #912).
    void import("./lib/provenance/watermark")
      .then((m) => m.warmWatermarkMarker())
      .then(() => logger.info("[provenance] watermark marker loaded"))
      .catch((err) => logger.error({ err }, "[provenance] watermark marker failed to load"));
  });

  keepIdleConnectionsOpen(server);

  return attachShutdownHandlers(server, {
    onClose: () => logger.info("Server closed"),
    onTimeout: () => logger.warn("Graceful shutdown timed out — forcing exit"),
  });
}

// A worker binds nothing. Its jobs and tasks are all safe to stop at any
// moment (a stopped holder's job is run again), so it stops at once.
const shutdown = servesRequests() ? serve() : keepRunning();

process.on("SIGTERM", () => {
  logger.info({ signal: "SIGTERM" }, "Received signal, shutting down gracefully");
  shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  logger.info({ signal: "SIGINT" }, "Received signal, shutting down gracefully");
  shutdown("SIGINT");
});

// Catch-all for crashes that aren't already wrapped in try/catch.
// Without these, an unhandled async error tears the process down silently
// (no Sentry capture, no log of *what* crashed). We capture, flush, and exit
// non-zero so the dev-supervisor.sh wrapper restarts the process and the
// production deployment runtime restarts the container.
//
// Re-entrancy guard: cascading failures (e.g. an uncaughtException that
// triggers an unhandledRejection during Sentry.flush) must not race two
// flush/exit paths against each other. The first call wins; subsequent
// fatal events are logged but ignored, and a hard 5s safety timeout
// guarantees we never block forever inside flush.
let fatalExitInProgress = false;
async function fatalExit(err: unknown, kind: "uncaughtException" | "unhandledRejection") {
  // Stream-teardown errors on stdout/stderr are not application bugs — they
  // happen when the parent pipe goes away (workflow restart, terminal
  // disconnect, container log-pipe overrun). The stdio guard absorbs them
  // when emitted as async `error` events, but a synchronous throw from a TTY
  // write can still land here. absorbFatalStreamError() reports the first
  // occurrence to Sentry and returns true so we skip process.exit and keep
  // serving requests.
  const absorbed = absorbFatalStreamError(err, { kind }, {
    captureException: (e, ctx) => Sentry.captureException(e, ctx),
    warn: (obj, msg) => logger.warn(obj, msg),
  });
  if (absorbed) return;

  if (fatalExitInProgress) {
    logger.error({ err, kind }, "Additional fatal error during shutdown — ignoring (already exiting)");
    return;
  }
  fatalExitInProgress = true;
  const safetyTimer = setTimeout(() => process.exit(1), 5_000);
  safetyTimer.unref();
  try {
    logger.fatal({ err, kind }, "Fatal error — capturing to Sentry and exiting");
    Sentry.captureException(err, { tags: { fatal: kind } });
    await Sentry.flush(2000);
  } catch (flushErr) {
    logger.error({ err: flushErr }, "Sentry flush failed during fatal exit");
  } finally {
    clearTimeout(safetyTimer);
    process.exit(1);
  }
}
process.on("uncaughtException", (err) => { void fatalExit(err, "uncaughtException"); });
process.on("unhandledRejection", (reason) => { void fatalExit(reason, "unhandledRejection"); });

// Boot-time visibility into Stripe webhook freshness. Logs the most recently
// processed Stripe event so a stalled webhook (signing-secret rotation, server
// down for hours, etc.) is obvious in the workflow logs without having to
// query the DB. Warns if the latest event is more than 24h old.
async function logLastStripeEvent(): Promise<void> {
  try {
    const { db } = await import("@workspace/db");
    const { stripeProcessedEventsTable } = await import("@workspace/db/schema");
    const { desc } = await import("drizzle-orm");
    const [row] = await db
      .select()
      .from(stripeProcessedEventsTable)
      .orderBy(desc(stripeProcessedEventsTable.processedAt))
      .limit(1);
    if (!row) {
      logger.warn("No Stripe webhook events have ever been processed — webhook may not be configured");
      return;
    }
    const processedAt = new Date(row.processedAt);
    const ageHours = (Date.now() - processedAt.getTime()) / 3_600_000;
    const summary = {
      eventId: row.eventId,
      processedAt: processedAt.toISOString(),
      ageHours: Math.round(ageHours * 10) / 10,
    };
    if (ageHours > 24) {
      logger.warn(summary, "Last Stripe webhook is more than 24h old — webhook delivery may be stale");
    } else {
      logger.info(summary, "Last Stripe webhook event");
    }
  } catch (err) {
    logger.warn({ err }, "Could not query last Stripe webhook event for boot summary");
  }
}
if (runsBackgroundWork()) void logLastStripeEvent();

// Non-blocking background tasks — failures are logged but never crash the server.
//
// The Stripe REFUSAL is no longer one of them: it was decided above, before the
// port was bound. What is left here is the remaining initialization (webhook
// registration, then backfill), which runs only for a verified account — or the
// retry loop, when the boot answer was indefinite.
startStripeAfterBoot(stripeBootOutcome);
// This start, for the AI cost record: every role can make a paid call.
void import("./lib/costLedger/upkeep").then((m) => m.noteServerStart());
if (runsBackgroundWork()) {
  // Grace convergence + authoritative reconciliation. The first is cosmetic if it
  // dies (the read path already enforces the deadline); the second is this model's
  // answer to "regardless of whether the event arrives at all".
  import("./lib/membershipSchedules")
    .then((m) => m.scheduleMembershipJobs())
    .catch((err: unknown) => logger.error({ err }, "Membership job scheduling failed"));
  scheduleFingerprintFill();
  scheduleActivityPass();
  scheduleCreditHistoryFill();
  scheduleCostLedger();
  // When monitoring of each recurring task began (launch Phase 16): the health
  // check's reference for a task that has not completed a run yet.
  void beginTaskMonitoring();
  // The render-approval boundary (lib/renderApprovalAudit.ts): set once, by the
  // first boot of the release that records approvals with their pick.
  void import("./lib/renderApprovalAudit").then((m) => m.markRenderApprovalAuditBoundary());
  // List-mail cutover (launch Phase 12, increment 1): retire list mail an earlier
  // release queued and give every onboarded member their choice rows, BEFORE the
  // daily producer and the email worker start. Never throws.
  await prepareListMailAtStart();
}
if (servesRequests()) {
  // Intimate-image match hashes (#1635): record every pending report, those
  // from before the migration included, before uploads are served. Uploads and
  // Overhypes also catch up inside their own boundary, so a failure here only logs.
  try {
    const { catchUpMatchHashes } = await import("./lib/reports/copyMatching");
    await catchUpMatchHashes();
  } catch (err) {
    logger.error({ err }, "[reports] the start-up match-hash catch-up failed; uploads will record pending reports as they arrive");
  }
}
if (runsBackgroundWork()) {
  scheduleDailyFactJob();
  scheduleTransientRenderPurger();
  scheduleMemberPictureSettlement();
  scheduleRateLimitCounterPurger();
  scheduleContentPurger();
  scheduleReportsUpkeep();
  scheduleCopyrightRestoration();
  scheduleRenderBillingFill();
  scheduleGagDescriptionSweep();
  scheduleAccountDeletionWorker();
  scheduleSignInStateSweep();
  scheduleSessionAndRetentionWindowJobs();
  scheduleMediaBackup();
  scheduleStripeCheck();
  scheduleDeliveryChecks();
  scheduleOverhypeBakeBackfill();
  // Engines live in the code catalogue (decisions.md 2026-11-14); the pricing
  // cache warms from it directly.
  initPricingCache().catch((err: unknown) =>
    logger.warn({ err }, "Pricing cache init error"),
  );
}
// Register all async-job handlers before starting the worker, in every role:
// `api` runs none, and its health and admin pages read what is registered. New
// queues (future fal_*) call their own register* function here.
registerEmailHandler();
registerEnrichmentJobHandlers();
registerReadingJobHandlers();
registerImagePromptHandlers();
registerEnlargementHandler();
registerOverhypeEnlargementHandler();
registerGagFoldHandler();
registerReelTakeHandler();
registerFactBulkHandler();
registerComparisonHandlers();
registerVisualConceptJobHandlers();
registerGagPrefillJobHandler();
registerOperationsDrillHandler();
registerPhotoSubjectCheckHandler();
registerPictureCopyHandler();
registerStripeCheckHandler();
registerMemberStripeCheckHandler();
// Automated NCMEC filing (launch Phase 14, increment 7b.1): the worker, and
// the reconciler on the shared task scheduler, outside every lane. Neither
// files anything while `ncmec_submission_enabled` is off, and real filing
// runs only in the published app.
registerNcmecSubmitHandler();
if (runsBackgroundWork()) {
  scheduleNcmecReconciler();
  runAsyncJobsWorker();
}
logger.info({ role: processRole() }, "Started");
