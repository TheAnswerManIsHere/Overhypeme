import type Stripe from "stripe";
import { logger } from "./logger";
import { adaptStripeSync } from "./stripeSyncAdaptations";
import { stripeDriver } from "./stripeDriver.js";
import { guardPool } from "@workspace/db";
import type { StripeApi, StripeCatalogueApi, StripeSyncApi } from "./stripeApi.js";
import {
  readStripeLiveModeStrict,
  throttledRefusalFor,
  verificationInFlightFor,
  verifyStripeAccount,
} from "./stripeAccountGuard.js";
import { StripeUnverifiedError } from "./stripeVerificationErrors.js";
import { isPublishedDeployment } from "./env.js";

export async function isLiveMode(): Promise<boolean> {
  try {
    // Use getConfigStringRaw to read `value` directly, bypassing debug-mode resolution.
    // Stripe mode must be independent from the debug overlay (task requirement).
    const { getConfigStringRaw } = await import("./adminConfig");
    const val = await getConfigStringRaw("stripe_live_mode", "false");
    return val === "true";
  } catch {
    return false;
  }
}

/**
 * Resolve the Stripe webhook signing secret for the active mode.
 *
 * Each mode reads from exactly one env var — no legacy fallback:
 *   live mode  → STRIPE_WEBHOOK_SECRET_LIVE
 *   test mode  → STRIPE_WEBHOOK_SECRET_TEST
 *
 * Returns `null` when the env var for the active mode is not configured, and
 * then every delivery in that mode is REFUSED (`closeManagedWebhooks` below).
 * It used to fall back to the managed-webhook secret the library keeps in
 * `stripe._managed_webhooks`; that row is no longer trusted for
 * verification (launch Phase 15, increment 4), so rotating the secret is a
 * configuration change and nothing the database holds can outlive it.
 */
export async function getStripeWebhookSecret(liveMode?: boolean): Promise<string | null> {
  const useLive = liveMode !== undefined ? liveMode : await isLiveMode();
  return stripeDriver().webhookSecret(useLive);
}

/** Thrown by a sync built with no configured signing secret, for every delivery. */
export class StripeWebhookSecretNotConfiguredError extends Error {
  constructor(readonly setting: string) {
    super(`Stripe webhook signing secret is not configured (${setting}), so deliveries are refused`);
    this.name = "StripeWebhookSecretNotConfiguredError";
  }
}

/** Thrown by a library endpoint-management method this application has closed. */
export class StripeWebhookManagementClosedError extends Error {
  constructor(readonly method: string) {
    super(`${method} is closed: Stripe webhook endpoints are the operator's, and this server never creates, enables, replaces or deletes one`);
    this.name = "StripeWebhookManagementClosedError";
  }
}

const LIBRARY_ENDPOINT_WRITERS = ["findOrCreateManagedWebhook", "updateManagedWebhook", "deleteManagedWebhook"] as const;

/**
 * Close the library's managed-webhook paths on one build.
 *
 * - **Verification.** `StripeSync.processWebhook` reads `config.stripeWebhookSecret`
 *   and, when that is empty, the first `stripe._managed_webhooks` row for the
 *   account (`stripe-replit-sync/dist/index.js`, `processWebhook`). With no
 *   configured secret the method becomes a refusal, so the row is never read
 *   for verification on ANY path through this build.
 * - **Endpoint writes.** `findOrCreateManagedWebhook`, `updateManagedWebhook` and
 *   `deleteManagedWebhook` create, replace or delete endpoints and store their
 *   secrets in that table. `StripeSyncApi` already leaves them out, so a call is
 *   a compile error; replacing them here makes a cast reach a refusal too.
 *
 * The table itself stays: the library owns it.
 */
export function closeManagedWebhooks<T extends { processWebhook: (payload: Buffer, signature: string) => Promise<unknown> }>(
  build: T,
  webhookSecret: string | null,
  setting: string,
): T {
  if (!webhookSecret) {
    build.processWebhook = async () => {
      throw new StripeWebhookSecretNotConfiguredError(setting);
    };
  }
  const writable = build as unknown as Record<string, unknown>;
  for (const method of LIBRARY_ENDPOINT_WRITERS) {
    writable[method] = async () => {
      throw new StripeWebhookManagementClosedError(method);
    };
  }
  return build;
}

/** What an operator is told when live mode is asked for outside the published app (Issue #1234). */
export const LIVE_STRIPE_REFUSED_OUTSIDE_PUBLISHED =
  "Live Stripe mode is refused here: only the published app may use the live Stripe account, and this is not the published app. Use test mode for development.";

/** Live mode was asked for outside the published deployment, so no live credential was handed out. */
export class StripeLiveModeRefusedError extends Error {
  constructor() {
    super(LIVE_STRIPE_REFUSED_OUTSIDE_PUBLISHED);
    this.name = "StripeLiveModeRefusedError";
  }
}

/**
 * Outside the published deployment no live-mode credential leaves this module
 * against real Stripe (launch Phase 10, increment 2; plan section C; Q3: 1;
 * Issue #1234). Every Stripe client and every `StripeSync` — checkout,
 * webhooks, the admin routes, boot, the mode toggle, a dev database that
 * already stores live mode — is built from a key `getCredentials` returns, so
 * refusing here is refusing them all. `isPublishedDeployment` decides, never
 * `NODE_ENV`, which a dev build can set to `production` (`env.ts`). The fake
 * driver is unaffected: it holds no credential and reaches no account.
 */
function refuseLiveOutsidePublished(liveMode: boolean): void {
  if (liveMode && stripeDriver().kind === "real" && !isPublishedDeployment()) {
    throw new StripeLiveModeRefusedError();
  }
}

/** Both keys for a mode, from the active driver. Throws when either is absent, or for live mode outside the published app. */
async function getCredentials(liveMode?: boolean) {
  const useLive = liveMode !== undefined ? liveMode : await isLiveMode();
  refuseLiveOutsidePublished(useLive);
  return stripeDriver().credentials(useLive);
}

/**
 * The client factory, indirected for ONE reason: `stripe@20` keeps the secret
 * in a private field, so a test cannot read back which credential the returned
 * client carries. Asserting only the *retrieval sequence* would pass against a
 * constructor that correctly re-verifies for the new mode and then hands back
 * the stale client anyway — a claim wider than what establishes it, which is
 * precisely the species this workstream keeps finding.
 */
let rawClientFactory: ((secretKey: string) => Stripe) | null = null;

/** Test seam. Returns a restore function. */
export function __setRawClientFactoryForTests(fn: (secretKey: string) => Stripe): () => void {
  const previous = rawClientFactory;
  rawClientFactory = fn;
  return () => { rawClientFactory = previous; };
}

/**
 * One of the two exported construction boundaries, and the one checkout and the
 * admin mutation routes use directly.
 *
 * Guarding only `getStripeSync()` would satisfy almost every test this guard
 * has and still hand checkout a wrong-account client, so this constructor
 * carries the same verification — and, like the other, captures the mode ONCE
 * and threads it to both the expected account id and the credential.
 */
export async function getVerifiedStripeClient(): Promise<{ client: StripeApi; liveMode: boolean }> {
  await refuseIfThrottled(await isLiveMode());

  for (let attempt = 0; attempt < MAX_CONSTRUCTION_ATTEMPTS; attempt++) {
    const generationAtStart = constructionGeneration;
    const liveMode = await captureModeForConstruction();
    const { secretKey } = await getCredentials(liveMode);
    await verifyStripeAccount({ liveMode, secretKey });

    // Two checks, because they catch different toggles. The generation counter
    // is process-local, so it never moves for a toggle committed by ANOTHER
    // autoscale instance — and verification is a network round-trip, which is a
    // wide window for one to land in. Re-reading the row closes it: what the
    // caller gets is a client for the mode the row holds *after* the account was
    // verified, not before.
    if (constructionGeneration !== generationAtStart || (await captureModeForConstruction()) !== liveMode) {
      // Nothing to dispose: unlike a StripeSync build, no client exists yet.
      continue;
    }
    return { client: (rawClientFactory ? rawClientFactory(secretKey) : stripeDriver().createClient(secretKey)), liveMode };
  }

  throw new StripeUnverifiedError(
    `The Stripe mode changed on every one of ${MAX_CONSTRUCTION_ATTEMPTS} construction attempts; ` +
      `no client is handed out for a mode that is no longer current.`,
    null,
  );
}

/**
 * The client alone, for the callers that do not gate on which mode they got.
 *
 * A caller whose SAFETY depends on the mode must use `getVerifiedStripeClient()`
 * and gate on the `liveMode` it returns — never on a separate read. Round 3
 * caught the difference: `/admin/stripe/test-event` refuses to run in live mode,
 * and it checked that through the lenient config-cached read while its client
 * was built from the strict one. On an instance that had not handled a toggle
 * those two disagree for the cache's TTL, so the route could pass its
 * "test mode only" gate and then create a real customer on the LIVE account.
 *
 * The two reads disagreeing is a consequence of THIS increment — before it, the
 * gate and the client resolved the mode through the same cached path, so they
 * always agreed. Returning the verified mode alongside the client is what makes
 * a gate and a mutation impossible to split.
 */
export async function getUncachableStripeClient(): Promise<StripeApi> {
  return (await getVerifiedStripeClient()).client;
}

/**
 * A client for one named catalogue target (Phase 17, Plan 2, B2): test mode is
 * this environment's sandbox, live mode the live account. It is built for the
 * target asked for, never from the mode the app is selling in, so comparing
 * live while the published app sells in test mode leaves that mode, the
 * memberships and the active mirror alone.
 *
 * Before any call it verifies that the key belongs to the account this
 * environment declares for that mode (`verifyStripeAccount`), and live mode
 * is refused outside the published app, exactly as for every other client.
 * It can reach the catalogue and the payment links that sell it, and nothing
 * else (`StripeCatalogueApi`).
 */
export async function getCatalogueStripeClient(liveMode: boolean): Promise<StripeCatalogueApi> {
  const { secretKey } = await getCredentials(liveMode);
  await verifyStripeAccount({ liveMode, secretKey });
  const client: StripeApi = rawClientFactory ? (rawClientFactory(secretKey) as unknown as StripeApi) : stripeDriver().createClient(secretKey);
  return { paymentLinks: client.paymentLinks, prices: client.prices, products: client.products };
}

export async function getStripePublishableKey(liveMode?: boolean) {
  const { publishableKey } = await getCredentials(liveMode);
  return publishableKey;
}

export async function getStripeSecretKey(liveMode?: boolean) {
  const { secretKey } = await getCredentials(liveMode);
  return secretKey;
}

/**
 * Capture the mode for ONE construction, through the strict read.
 *
 * Every credential and the expected account id for a single construction are
 * resolved from this one value. Before this existed, `getStripeSync()` read the
 * mode, then `getStripeSecretKey()` read it again, then
 * `getStripeWebhookSecret()` read it a third time — three independent reads
 * (the `getStripeSync()` entry in `deferred-work.md`, found on PR #299's
 * review). Adding verification on top of that would have made a FOURTH read:
 * verify the account for mode A, hand back a client built for mode B, and stamp
 * it verified. That is worse
 * than no guard, which is why mode-coherence had to land in the same increment.
 *
 * A mode read that FAILS resolves to unverified, never to a default — see
 * `stripeAccountGuard.ts` point 2.
 */
/**
 * Refuse now, on the cached mode, if an attempt for it just failed.
 *
 * This runs BEFORE the strict read, and that ordering is the point: the strict
 * read is an uncached row select, so without this an unauthenticated flood on
 * the webhook route would be throttled at the Stripe call and not at the
 * database. Reading `process.env` and a Map costs nothing.
 *
 * It can only ever WITHHOLD a client, never hand one out, so acting on a
 * possibly-stale mode here is safe — the strict read still decides everything
 * that grants access.
 */
async function refuseIfThrottled(cachedMode: boolean): Promise<void> {
  const secretKey = stripeDriver().configuredSecretKey(cachedMode);
  if (!secretKey) return;
  // An attempt still running has not failed: join it, then read its outcome
  // (#1935). Waiting costs no database read, so a flood that arrives during
  // the attempt still pays nothing per request.
  const running = verificationInFlightFor(cachedMode, secretKey);
  if (running) await running;
  const refusal = throttledRefusalFor(cachedMode, secretKey);
  if (refusal) throw refusal;
}

async function captureModeForConstruction(): Promise<boolean> {
  try {
    const live = await readStripeLiveModeStrict();
    // Stamped only on success: a failed read establishes nothing about the
    // stored mode, so it must not postpone the next attempt to learn it.
    lastStrictModeReadAt = Date.now();
    lastStrictMode = live;
    return live;
  } catch (err) {
    throw new StripeUnverifiedError(
      `The stored Stripe mode could not be read, so no credential can be trusted to belong to it: ` +
        `${err instanceof Error ? err.message : String(err)}`,
      null,
    );
  }
}

let stripeSync: Awaited<ReturnType<typeof buildStripeSync>> | null = null;
let stripeSyncLiveMode: boolean | null = null;

/**
 * Bumped by every `invalidateStripeSync()`, and read by BOTH exported
 * constructors. A construction that completes after its generation has been
 * superseded is discarded rather than handed out — the second half of
 * the `getStripeSync()` entry in `deferred-work.md`, where an old-mode build
 * could publish *after* the invalidation meant to remove it.
 *
 * It has to cover both, and covering only the sync path was round 1's P1: the
 * verification in the middle of a construction is a network round-trip, so an
 * admin toggle has a whole Stripe timeout in which to commit a new mode while a
 * checkout sits waiting — and the caller would then mutate the account that is
 * no longer active. Guarding one of two constructors is the same asymmetry the
 * plan review already caught once, for verification itself.
 */
let constructionGeneration = 0;

/** Test seam: how many StripeSync instances this process has built. */
let stripeSyncBuilds = 0;
export function __stripeSyncBuildsForTests(): number {
  return stripeSyncBuilds;
}

async function buildStripeSync(liveMode: boolean) {
  stripeSyncBuilds++;
  const secretKey = await getStripeSecretKey(liveMode);
  const webhookSecret = await getStripeWebhookSecret(liveMode);
  const build = await stripeDriver().buildSync({ liveMode, secretKey, webhookSecret });
  closeManagedWebhooks(build, webhookSecret, stripeDriver().settingNames(liveMode).webhookSecret);
  // The library's mirror cannot take an id-less preview invoice; skip just that
  // (stripeSyncAdaptations.ts, Q40). Here so delivery and replay both get it.
  adaptStripeSync(build);
  // stripe-replit-sync builds its own `pg.Pool` with no error listener at all
  // (`dist/index.js:37`), so a connection the database drops, idle or held,
  // would crash the server (#826). Guard it where it is reachable.
  const syncPool = (build as unknown as { postgresClient?: { pool?: unknown } }).postgresClient?.pool;
  if (syncPool && typeof (syncPool as { on?: unknown }).on === "function") {
    guardPool(syncPool as Parameters<typeof guardPool>[0], "Stripe sync pool");
  }
  return build;
}

/**
 * Close a build the generation check rejected.
 *
 * "Dispose" would be an instruction with no referent: `grep -n "pool.end\|close()\|dispose"`
 * over `stripe-replit-sync/dist/index.js` returns nothing — the library exposes
 * no teardown. And the pool exists by the time any check can run, because
 * `PostgresClient`'s constructor calls `new pg.Pool(...)` synchronously
 * (`dist/index.js:34-38`, reached from `:565`). So dropping the reference is a
 * leak of one pool per delayed toggle; ending it is the only disposal available.
 */
async function discardRejectedBuild(build: Awaited<ReturnType<typeof buildStripeSync>>): Promise<void> {
  const pool = (build as unknown as { postgresClient?: { pool?: { end?: () => Promise<void>; ended?: boolean } } })
    .postgresClient?.pool;
  try {
    await pool?.end?.();
  } catch (err) {
    logger.warn({ err }, "Failed to close the pool of a superseded Stripe sync build");
  }
  discardedBuildPoolEnded = pool?.ended ?? null;
  discardedBuildCount++;
}

/**
 * Observability for the disposal above, test-only.
 *
 * `pool.ended` is read AFTER the end() resolves, so the assertion is that the
 * pool actually closed — not merely that a function was called. "Discarded"
 * without this assertion means "leaked once per delayed toggle".
 */
let discardedBuildPoolEnded: boolean | null = null;
let discardedBuildCount = 0;

export function __discardedBuildsForTests(): { count: number; lastPoolEnded: boolean | null } {
  return { count: discardedBuildCount, lastPoolEnded: discardedBuildPoolEnded };
}

/**
 * Test-only: close the pool of the currently cached sync, so a suite that
 * builds real StripeSync instances does not leave connections open.
 *
 * Deliberately NOT what `invalidateStripeSync()` does — an in-flight caller may
 * still hold a previously cached instance, so that path leaves the pool to
 * pg-pool's idle release (see the comment there).
 */
/**
 * Test seam: make the next `getStripeSync()` re-read the stored mode, without
 * a test having to sleep out `SYNC_MODE_RECHECK_MS` in real time.
 *
 * A five-second sleep in a suite that runs in under thirty is both waste and a
 * timing dependency — the kind that passes on one machine and not another.
 */
export function __expireModeRecheckForTests(): void {
  lastStrictModeReadAt = 0;
  lastStrictMode = null;
  strictModeInFlight = null;
  strictModeFailure = null;
}

export async function __endCachedSyncForTests(): Promise<void> {
  lastStrictModeReadAt = 0;
  lastStrictMode = null;
  strictModeInFlight = null;
  strictModeFailure = null;
  // A construction still in flight from the previous test must not publish
  // into this one: the generation bump makes it discard its build.
  constructionGeneration++;
  syncConstructions.clear();
  const current = stripeSync;
  stripeSync = null;
  stripeSyncLiveMode = null;
  if (current) await discardRejectedBuild(current);
  discardedBuildPoolEnded = null;
  discardedBuildCount = 0;
}

/** Bounded so a toggle storm cannot spin either constructor forever. */
const MAX_CONSTRUCTION_ATTEMPTS = 3;

/**
 * How long a published sync may be reused before the stored mode is re-read
 * from the row rather than from the config cache.
 *
 * This is the middle of two bad extremes, and both were tried on this PR.
 *
 * A **strict read on every call** bounds staleness to zero and hands an
 * unauthenticated flood one uncached query each: `getStripeSync()` runs before
 * signature validation on the one route the rate limiter exempts *because* it
 * has a signature gate.
 *
 * **Never re-reading** — reusing a published sync purely on the lenient cached
 * mode — is what round 2 caught. A toggle only busts the config cache and
 * invalidates the sync on the instance that handled it; every other instance of
 * this autoscale deployment keeps both for the cache's full 60-second TTL, and
 * an admin sync or a webhook routed there operates against the previous account
 * and mixes its data into the shared database while the Billing surface already
 * reports the new mode.
 *
 * So: one row read per process per interval, whatever the request rate. The
 * flood costs at most one query per interval; the cross-instance window drops
 * from the cache's TTL to this. It does not make the fleet coherent — an
 * instance can still be this far behind, and full coherence needs shared state
 * that *Must Not Change* item 5 forbids here — it bounds how far.
 */
export const SYNC_MODE_RECHECK_MS = 5_000;

let lastStrictModeReadAt = 0;
let lastStrictMode: boolean | null = null;

/**
 * Single-flight for the strict recheck, and a throttle on FAILED attempts.
 *
 * Round 5 found the amplification the interval alone does not bound. When
 * `SYNC_MODE_RECHECK_MS` expires, every concurrent caller observes the recheck
 * as due before any of them has refreshed the timestamp, so each pays for its
 * own uncached row read. `getStripeSync()` runs before signature validation on
 * the one route the rate limiter exempts *because* it has a signature gate, so
 * "concurrent callers" there means "as many as an attacker sends" — a burst
 * every interval rather than the one query per interval the interval promises.
 *
 * The failure half is the sharper one: `captureModeForConstruction()` stamps
 * the read time only on SUCCESS, deliberately, so a failed read cannot postpone
 * the next attempt to learn the mode. Correct for one caller, and it means a
 * database that is refusing reads never refreshes the timestamp at all — so
 * every request keeps querying it, for as long as it stays down. The attempt
 * stamp below is separate from the read stamp for exactly that reason: it
 * throttles retries of a failure without ever making a failure look like an
 * answer.
 */
let strictModeInFlight: Promise<boolean> | null = null;
let strictModeFailure: { at: number; error: unknown } | null = null;

function refreshVerifiedStripeMode(): Promise<boolean> {
  // Join the read already in flight rather than starting another.
  if (strictModeInFlight !== null) return strictModeInFlight;

  // Replay a recent failure instead of re-querying a database that just
  // refused. Bounded by the same interval, so a transient outage costs one
  // read per interval and recovery is never postponed by more than that.
  if (strictModeFailure !== null && Date.now() - strictModeFailure.at < SYNC_MODE_RECHECK_MS) {
    return Promise.reject(strictModeFailure.error);
  }

  const attempt = captureModeForConstruction().then(
    (live) => {
      strictModeInFlight = null;
      strictModeFailure = null;
      return live;
    },
    (err: unknown) => {
      strictModeInFlight = null;
      strictModeFailure = { at: Date.now(), error: err };
      throw err;
    },
  );
  strictModeInFlight = attempt;
  return attempt;
}

/**
 * The authoritative Stripe mode, read from the row and bounded by
 * `SYNC_MODE_RECHECK_MS`.
 *
 * **One source, shared by everything whose answer is tied to a Stripe account.**
 * Round 4 found the cost of not having this: the client boundary read the mode
 * strictly while `GET /stripe/plans` still read it through the 60-second config
 * cache, so after a toggle handled by another instance a customer could be shown
 * prices from the old account and then submit one to a client built for the new
 * one — where Stripe rejects it as missing. That is the second time this
 * increment's strict read has diverged from a reader that used to agree with it,
 * which is why this is a shared accessor rather than another point repair.
 *
 * Bounded, not per-call: `/stripe/plans` and `/stripe/config` are public, so a
 * row read per request would be the same amplification the throttle exists to
 * prevent. The window is the recheck interval, not the config cache's TTL.
 */
export async function getVerifiedStripeMode(): Promise<boolean> {
  if (lastStrictMode !== null && Date.now() - lastStrictModeReadAt < SYNC_MODE_RECHECK_MS) {
    return lastStrictMode;
  }
  return refreshVerifiedStripeMode();
}

/**
 * Constructions in flight, keyed by `${mode}:${generation}` and joined by
 * concurrent cache misses for that key. Each resolves to the published sync, or
 * `null` when a toggle superseded the build.
 *
 * A map, not one slot: a remote toggle changes the mode without changing the
 * local generation, so with a single slot a test → live → test flip during one
 * slow construction let the live caller evict the test flight and a later test
 * caller start a second, concurrent test build — both then published (Codex,
 * #657 round 2). Keyed, a flight for one mode can never displace another's.
 */
const syncConstructions = new Map<string, Promise<Awaited<ReturnType<typeof buildStripeSync>> | null>>();

/**
 * Verify, build and publish a sync for `live`, or return `null` when a toggle
 * landed while it was in flight (the build is then discarded, never published).
 */
async function constructAndPublish(
  live: boolean,
  generationAtStart: number,
): Promise<Awaited<ReturnType<typeof buildStripeSync>> | null> {
  // Verification precedes construction, so a refusal means no sync object was
  // ever built for an unverified account — the invariant is "no client
  // exists", not "a client exists and callers are asked not to use it".
  const secretKey = await getStripeSecretKey(live);
  await verifyStripeAccount({ liveMode: live, secretKey });

  const built = await buildStripeSync(live);

  // Same pair as the raw-client constructor: the generation catches a local
  // toggle, the row re-read catches one committed by another instance while
  // this construction was out at Stripe.
  if (constructionGeneration !== generationAtStart || (await captureModeForConstruction()) !== live) {
    // A toggle landed while this build was in flight. Publishing it now would
    // reinstate the mode the invalidation just removed.
    await discardRejectedBuild(built);
    return null;
  }

  stripeSync = built;
  stripeSyncLiveMode = live;
  return built;
}

export async function getStripeSync(): Promise<StripeSyncApi> {
  // The fast path compares the published sync against the AUTHORITATIVE mode,
  // never against the interval alone.
  //
  // Round 5's P1: once `lastStrictModeReadAt` became a value SHARED with
  // `getVerifiedStripeMode()`, a request to `/stripe/plans` or `/stripe/config`
  // could refresh it — learning the new mode — while this instance's config
  // cache and its published sync still described the old one. The old test
  // (`stripeSyncLiveMode === cachedMode && !recheckDue`) then saw a fresh
  // timestamp and reused the superseded sync for another full interval. The
  // shared timestamp had made a stale sync look current, which is the opposite
  // of what sharing the read was for.
  //
  // So the published sync is reused only while the strict answer is fresh AND
  // the sync was built for it. The lenient read no longer participates in that
  // decision at all — it cannot outvote the row.
  if (
    stripeSync &&
    lastStrictMode !== null &&
    stripeSyncLiveMode === lastStrictMode &&
    Date.now() - lastStrictModeReadAt < SYNC_MODE_RECHECK_MS
  ) {
    return stripeSync;
  }

  // Still the lenient read: this pre-check can only WITHHOLD, and paying for a
  // row read before refusing is the amplification round 3 closed.
  await refuseIfThrottled(await isLiveMode());

  for (let attempt = 0; attempt < MAX_CONSTRUCTION_ATTEMPTS; attempt++) {
    const generationAtStart = constructionGeneration;
    // Through the shared accessor, so a flood arriving the moment the interval
    // expires collapses to one row read rather than one each.
    const live = await getVerifiedStripeMode();

    // The lenient read disagreed with the row — either it was stale, or a
    // toggle raced back. The strict answer decides.
    if (stripeSync && stripeSyncLiveMode === live) return stripeSync;

    // A toggle landed while this caller was reading the mode. Its build would
    // be discarded by the generation check anyway, so it starts none: it goes
    // round again and joins the current construction rather than spending a
    // verification and a pool on a doomed build (Codex, #657 round 1).
    if (constructionGeneration !== generationAtStart) continue;

    // ONE construction per (mode, generation), shared by every caller that
    // misses at the same moment. Without it, concurrent misses each verified,
    // each built a StripeSync with its own pool, and the later publish silently
    // replaced the earlier — routine on a toggle, where setup's getSync() and
    // the route's own full sync both arrive here together. Keyed by the
    // generation too, so a toggle never joins a build for the mode it just
    // left; and removed on settle, rejection included, so a failure is never
    // cached (the guardrail the deferred-work entry set for any single-flight).
    const key = `${live ? "live" : "test"}:${generationAtStart}`;
    let flight = syncConstructions.get(key);
    if (!flight) {
      const started = constructAndPublish(live, generationAtStart);
      syncConstructions.set(key, started);
      const clear = () => {
        if (syncConstructions.get(key) === started) syncConstructions.delete(key);
      };
      started.then(clear, clear);
      flight = started;
    }
    const published = await flight;
    if (published === null) continue;
    return published;
  }
  throw new StripeUnverifiedError(
    `The Stripe mode changed on every one of ${MAX_CONSTRUCTION_ATTEMPTS} construction attempts; ` +
      `no client is published for a mode that is no longer current.`,
    null,
  );
}

/**
 * The mode `sync` was built and verified for, or `null` when `sync` is no
 * longer the published instance (a toggle superseded it).
 *
 * Exists so a caller that MUTATES through a sync — webhook registration — can
 * credit the effect to the account it actually reached. The stored mode is the
 * wrong evidence: `getStripeSync()` does its own strict read, so a mode read
 * before or after the call can name a different account than the sync's.
 */
export function liveModeOfPublishedStripeSync(sync: unknown): boolean | null {
  return sync !== null && sync === stripeSync ? stripeSyncLiveMode : null;
}

export function invalidateStripeSync() {
  // Force the next call to re-read the row rather than trust the interval: a
  // local toggle is the one moment we KNOW the mode moved.
  lastStrictModeReadAt = 0;
  lastStrictMode = null;
  // The pool of the instance being dropped here is deliberately NOT ended, and
  // the omission is easy to mistake for an oversight now that a disposal helper
  // exists a few lines up: an in-flight caller (a webhook, a running sync) may
  // still hold this object, and ending its pool would fail that work
  // mid-query. Nothing leaks by leaving it — the pool sets no idle options, so
  // pg-pool's defaults (min 0, idleTimeoutMillis 10000) close its connections
  // once that work is done. Only a build the generation check REJECTS is ended
  // at once, since no caller ever received it.
  stripeSync = null;
  stripeSyncLiveMode = null;
  constructionGeneration++;
}
