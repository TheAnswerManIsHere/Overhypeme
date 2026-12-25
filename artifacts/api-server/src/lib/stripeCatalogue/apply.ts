/**
 * @purpose Apply (Phase 17, Plan 2, B5): make one Stripe account's catalogue match the approved launch offers on an admin's confirmed request — create what is missing and verify it, then retire every other tagged price on sale — and, for the account the app sells from, refresh the app's mirror of every object it changed or found stale. Audited; one apply per account at a time.
 * @subsystem payments
 *
 * The order is the safety (B5): replacement offers are created and verified
 * BEFORE anything is retired, so an account is never left with an offer off
 * sale; a failure part-way stops, says what was done, and is safe to press
 * again. Convergence rests on re-reading the whole catalogue, never on
 * idempotency keys: each run reads, reuses any object that already fits (a
 * product made before its price included), and gives each creation its own
 * key only to make one network retry harmless.
 *
 * What it may touch, and nothing else:
 *  - it creates products and prices that carry the definition's shape;
 *  - it archives a price that the comparison calls affected (sellable, tagged,
 *    not kept);
 *  - on a product that still carries a kept offer, it moves the default price
 *    to the kept one, the one permitted edit to an existing product;
 *  - it archives a wholly superseded product only where Stripe requires it (a
 *    product's default price cannot be archived), keeping its metadata and
 *    identity, which historic grants can still read
 *    (`credits/membership.ts`).
 * A product without a catalogue tag, a subscription, a customer and a payment
 * are never touched; it never deletes. Product wording it cannot fix without
 * editing a historic product is reported, not changed.
 *
 * The definition is code: nothing a request carries names a price, an amount
 * or a product.
 */
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminActionsTable } from "@workspace/db/schema";
import type { AdminAction } from "@workspace/api-zod";
import type { StripeCatalogueApi } from "../stripeApi";
import { getCatalogueStripeClient, getStripeSync } from "../stripeClient";
import { readStripeLiveModeStrict } from "../stripeModeRead";
import { expectedAccountIdFor } from "../stripeAccountGuard";
import { MEMBERSHIP_PRODUCT_METADATA_KEY } from "../membershipPricing";
import { CREDIT_PACK_METADATA_KEY } from "../credits/pack";
import { logger } from "../logger";
import { asId } from "../entitlementVerification";
import { CATALOGUE_CURRENCY, LAUNCH_OFFERS, tagOf, type OfferDefinition, type OfferTag } from "./definition";
import { compareCatalogue, readCatalogue, readMirror, type CatalogueComparison, type MirrorReport } from "./compare";

type ReadableComparison = Extract<CatalogueComparison, { readable: true }>;
type Catalogue = Awaited<ReturnType<typeof readCatalogue>>;

/** One change apply made in Stripe, in an admin's words. */
export interface ApplyChange {
  kind: "product_created" | "price_created" | "default_moved" | "price_archived" | "product_archived";
  /** The Stripe object changed. */
  id: string;
  words: string;
}

/** The mirror's refresh after apply, for the account the app sells from. */
export interface MirrorRefresh {
  /** Objects re-read from Stripe into the mirror. */
  refreshed: string[];
  /** Objects that could not be, with why; pressing Apply again retries them. */
  failed: Array<{ id: string; reason: string }>;
  /** The mirror compared with Stripe afterwards; null when it could not be read. */
  after: MirrorReport | null;
}

export type ApplyResult =
  /** Another apply to this account is running now; nothing was done. */
  | { status: "busy" }
  /** Stripe's catalogue could not be read first; nothing was done. */
  | { status: "unreadable"; reason: string }
  | {
      /** applied: Stripe was changed. nothing_to_do: Stripe already matched (the mirror may still have been refreshed). */
      status: "applied" | "nothing_to_do";
      changes: ApplyChange[];
      after: ReadableComparison;
      /** null when this account is not the one the app sells from: its mirror is left alone (B2). */
      mirror: MirrorRefresh | null;
      /** What apply leaves for a person: product wording it may not edit. */
      leftForAPerson: string[];
    }
  | {
      /** Stopped part-way: `changes` is what was done, and pressing Apply again is safe. */
      status: "failed";
      changes: ApplyChange[];
      step: string;
      reason: string;
      after: CatalogueComparison | null;
      mirror: MirrorRefresh | null;
    };

const money = (o: Pick<OfferDefinition, "unitAmount" | "interval">) =>
  `${(o.unitAmount / 100).toFixed(2)} ${CATALOGUE_CURRENCY.toUpperCase()} ${o.interval ? `a ${o.interval}` : "once"}`;

/** The metadata a created product carries: its tag, and the Hy of every offer it can sell. */
function productMetadata(tag: OfferTag): Record<string, string> {
  const meta: Record<string, string> = tag === "membership" ? { [MEMBERSHIP_PRODUCT_METADATA_KEY]: "true" } : { [CREDIT_PACK_METADATA_KEY]: "true" };
  for (const o of LAUNCH_OFFERS) if (o.tag === tag) meta[o.hyKey] = String(o.hy);
  return meta;
}

/** What a created product says to a buyer; its numbers are the definition's, so the wording check passes it. */
function productDescription(tag: OfferTag): string {
  if (tag === "membership") return "Legendary membership on Overhype.me: no watermark, private Overhypes, and Hypium with every payment.";
  const pack = LAUNCH_OFFERS.find((o) => o.key === "pack")!;
  return `${pack.hy} Hypium for Overhype.me. One Hypium makes one AI Image. Hypium never expires.`;
}

/** An active product that can carry this offer as defined: its tag, its name and this offer's Hy. */
function fitsOffer(product: Stripe.Product, offer: OfferDefinition): boolean {
  return product.active && tagOf(product) === offer.tag && product.name === offer.productName
    && (product.metadata?.[offer.hyKey] ?? "") === String(offer.hy);
}

const productIdOf = (p: Stripe.Price) => asId(p.product)!;

/** A step of the retirement, planned from one complete read and its comparison. */
export type RetireStep =
  | { op: "move_default"; productId: string; from: string; to: string }
  | { op: "archive_price"; priceId: string; productId: string }
  | { op: "archive_product"; productId: string };

/**
 * Plan the retirement (B5) from a read whose offers all match: every affected
 * price is archived; a product's default that is to retire moves to the kept
 * offer price on that product first, and where the product keeps none, the
 * product itself is archived instead of its default price, which Stripe will
 * not archive. Pure, so the rules are proven without Stripe.
 */
export function planRetirement(read: Pick<Catalogue, "prices" | "products">, c: ReadableComparison): RetireStep[] {
  const affected = new Set<string>([
    ...c.extras.map((x) => x.priceId),
    ...c.offers.flatMap((o) => o.differing.map((d) => d.priceId)),
  ]);
  const priceById = new Map(read.prices.map((p) => [p.id, p]));
  const byProduct = new Map<string, string[]>();
  for (const id of affected) {
    const price = priceById.get(id);
    if (!price) continue;
    const pid = productIdOf(price);
    byProduct.set(pid, [...(byProduct.get(pid) ?? []), id]);
  }
  const steps: RetireStep[] = [];
  for (const product of read.products) {
    const toRetire = byProduct.get(product.id);
    if (!toRetire || !tagOf(product)) continue; // an untagged product is never touched
    const def = asId(product.default_price);
    // The kept offer prices this product carries, in the definition's order (the comparison's).
    const keptHere = c.offers.flatMap((o) => (o.matched?.productId === product.id ? [o.matched.priceId] : []));
    const defaultRetires = !!def && toRetire.includes(def);
    if (defaultRetires && keptHere.length > 0) steps.push({ op: "move_default", productId: product.id, from: def!, to: keptHere[0]! });
    const wholly = defaultRetires && keptHere.length === 0;
    for (const priceId of [...toRetire].sort()) {
      if (wholly && priceId === def) continue; // Stripe keeps a product's default price; archiving the product takes it off sale
      steps.push({ op: "archive_price", priceId, productId: product.id });
    }
    if (wholly) steps.push({ op: "archive_product", productId: product.id });
  }
  return steps;
}

class StepFailed extends Error {
  constructor(readonly step: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw new StepFailed(name, err);
  }
}

async function readAndCompare(stripe: StripeCatalogueApi, now: Date): Promise<{ read: Catalogue; c: ReadableComparison }> {
  const read = await readCatalogue(stripe);
  return { read, c: compareCatalogue({ ...read, readAt: now }) };
}

/** Create every offer that is not on sale as defined, reusing any product that already fits it. */
async function createMissing(stripe: StripeCatalogueApi, read: Catalogue, c: ReadableComparison, runId: string, changes: ApplyChange[]): Promise<void> {
  const products = [...read.products];
  for (const offer of LAUNCH_OFFERS) {
    if (c.offers.find((o) => o.offer === offer.key)?.status === "matches") continue;
    let product = products.find((p) => fitsOffer(p, offer));
    if (!product) {
      product = await step(`create the ${offer.productName} product`, () => stripe.products.create(
        { name: offer.productName, description: productDescription(offer.tag), metadata: productMetadata(offer.tag) },
        { idempotencyKey: `catalogue-apply:${runId}:product:${offer.tag}` },
      ));
      products.push(product);
      changes.push({ kind: "product_created", id: product.id, words: `Created the product "${product.name}" (${product.id}).` });
    }
    const productId = product.id;
    const price = await step(`create the ${offer.label} price`, () => stripe.prices.create(
      {
        product: productId,
        currency: CATALOGUE_CURRENCY,
        unit_amount: offer.unitAmount,
        ...(offer.interval ? { recurring: { interval: offer.interval, interval_count: 1, usage_type: "licensed" as const } } : {}),
      },
      { idempotencyKey: `catalogue-apply:${runId}:price:${offer.key}` },
    ));
    changes.push({ kind: "price_created", id: price.id, words: `Created ${offer.label} at ${money(offer)} (${price.id}) on "${product.name}".` });
    // A product apply made names its first offer as its default, as the dashboard does.
    if (!asId(product.default_price)) {
      const updated = await step(`set the ${offer.productName} product's default price`, () => stripe.products.update(productId, { default_price: price.id }));
      products[products.findIndex((p) => p.id === productId)] = updated;
      changes.push({ kind: "default_moved", id: productId, words: `Made ${price.id} the default price of "${product.name}".` });
    }
  }
}

async function retire(stripe: StripeCatalogueApi, steps: RetireStep[], read: Catalogue, changes: ApplyChange[]): Promise<void> {
  const name = (pid: string) => read.products.find((p) => p.id === pid)?.name ?? pid;
  for (const s of steps) {
    if (s.op === "move_default") {
      await step(`move the default price of "${name(s.productId)}"`, () => stripe.products.update(s.productId, { default_price: s.to }));
      changes.push({ kind: "default_moved", id: s.productId, words: `Moved the default price of "${name(s.productId)}" from ${s.from} to ${s.to}.` });
    } else if (s.op === "archive_price") {
      await step(`archive ${s.priceId}`, () => stripe.prices.update(s.priceId, { active: false }));
      changes.push({ kind: "price_archived", id: s.priceId, words: `Archived ${s.priceId} on "${name(s.productId)}".` });
    } else {
      await step(`archive "${name(s.productId)}"`, () => stripe.products.update(s.productId, { active: false }));
      changes.push({ kind: "product_archived", id: s.productId, words: `Archived the product "${name(s.productId)}" (${s.productId}); its metadata is kept.` });
    }
  }
}

/**
 * Refresh the mirror for the account the app sells from: every object apply
 * changed, and every price the comparison found out of step with its product,
 * re-read from Stripe by id through the sync library. Its list sync reads
 * active prices only, so an archive whose event was missed would otherwise
 * leave an obsolete active row (B5). With nothing to refresh it only reports
 * the mirror it was handed.
 */
async function refreshMirror(live: boolean, changes: ApplyChange[], read: Catalogue, now: Date): Promise<MirrorRefresh> {
  const accountId = expectedAccountIdFor(live)!;
  const mirrorNow = () => readMirror(accountId, live).catch((err: unknown) => {
    logger.warn({ err }, "[catalogue] the mirror could not be read");
    return null;
  });
  const compareTo = (mirror: Awaited<ReturnType<typeof readMirror>> | null) => (mirror ? compareCatalogue({ ...read, mirror, readAt: now }).mirror ?? null : null);
  const before = await mirrorNow();
  const ids = idsToRefresh(changes, read, compareTo(before)?.behind ?? []);
  if (ids.length === 0) return { refreshed: [], failed: [], after: compareTo(before) };

  const sync = await getStripeSync();
  // The sync client follows the app's mode; refuse rather than write another account's objects.
  if ((await sync.getAccountId()) !== accountId) {
    return { refreshed: [], failed: ids.map((id) => ({ id, reason: "the app's Stripe sync is not on this account now" })), after: compareTo(before) };
  }
  const refreshed: string[] = [];
  const failed: MirrorRefresh["failed"] = [];
  for (const id of ids) {
    try {
      await sync.syncSingleEntity(id);
      refreshed.push(id);
    } catch (err) {
      failed.push({ id, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return { refreshed, failed, after: compareTo(await mirrorNow()) };
}

/** The ids a mirror refresh re-reads, products first: what changed and each stale price, with every such price's product. */
function idsToRefresh(changes: ApplyChange[], read: Catalogue, behind: MirrorReport["behind"]): string[] {
  const priceById = new Map(read.prices.map((p) => [p.id, p]));
  const ids = new Set([...changes.map((c) => c.id), ...behind.map((b) => b.priceId)]);
  for (const id of [...ids]) {
    const price = priceById.get(id);
    if (price) ids.add(productIdOf(price));
  }
  const isProduct = (id: string) => id.startsWith("prod_");
  return [...[...ids].filter(isProduct).sort(), ...[...ids].filter((id) => !isProduct(id)).sort()];
}

/**
 * Apply's audit (B5): who, when, which account and mode, and what changed —
 * an attempt row before Stripe is touched and an outcome row after, each
 * written on its own (never inside the lock's transaction), so a run that
 * dies part-way still leaves its trail. Payment history shows the pair as one
 * record (`stripeCheck/history.ts`, the attempt/outcome phases).
 */
async function audit(adminId: string, live: boolean, phase: "attempt" | "outcome", result?: Exclude<ApplyResult, { status: "busy" }>): Promise<void> {
  const base = { by: "admin", phase, objectId: `catalogue:${live ? "live" : "test"}`, mode: live ? "live" : "test", accountId: expectedAccountIdFor(live) ?? null };
  let outcome: Record<string, unknown> = {};
  if (result?.status === "unreadable") outcome = { status: result.status, changes: [], reason: result.reason };
  else if (result) {
    outcome = {
      status: result.status,
      changes: result.changes,
      mirror: result.mirror ? { refreshed: result.mirror.refreshed, failed: result.mirror.failed, inStep: result.mirror.after?.inStep ?? null } : null,
      ...(result.status === "failed"
        ? { step: result.step, reason: result.reason, matchesDefinition: result.after?.readable ? result.after.matchesDefinition : null }
        : { matchesDefinition: result.after.matchesDefinition }),
    };
  }
  await db.insert(adminActionsTable).values({ actorId: adminId, action: "stripe_catalogue_applied" satisfies AdminAction, detail: { ...base, ...outcome } });
}

/**
 * Apply the definition to one target. The caller has checked the admin, the
 * typed confirmation and that this environment can reach the target. Holds a
 * lock per mode for the whole run, so two presses cannot both create offers.
 */
export async function applyCatalogue(live: boolean, adminId: string, now: () => Date = () => new Date()): Promise<ApplyResult> {
  const runId = randomUUID();
  return db.transaction(async (tx) => {
    // The transaction holds only the lock; the audit rows are written apart from it (`audit`).
    const lock = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(hashtext('stripe_catalogue_apply'), ${live ? 1 : 0}) AS got`);
    if (!(lock.rows[0] as { got: boolean }).got) return { status: "busy" } as const;
    await audit(adminId, live, "attempt");
    const result = await run(live, runId, now);
    await audit(adminId, live, "outcome", result);
    return result;
  });
}

/** One apply, start to finish, under the caller's lock. */
async function run(live: boolean, runId: string, now: () => Date): Promise<Exclude<ApplyResult, { status: "busy" }>> {
  let stripe: StripeCatalogueApi;
  let latest: { read: Catalogue; c: ReadableComparison };
  try {
    stripe = await getCatalogueStripeClient(live);
    latest = await readAndCompare(stripe, now());
  } catch (err) {
    return { status: "unreadable", reason: err instanceof Error ? err.message : String(err) };
  }
  // The app's mirror is this account's only when the app sells from it now (B2).
  const active = (await readStripeLiveModeStrict().catch(() => null)) === live && !!expectedAccountIdFor(live);
  const changes: ApplyChange[] = [];
  try {
    // 1. Create what is missing, then verify every offer is on sale as defined before retiring anything.
    if (latest.c.offers.some((o) => o.status !== "matches")) {
      await createMissing(stripe, latest.read, latest.c, runId, changes);
      latest = await step("read the catalogue again to verify the new offers", () => readAndCompare(stripe, now()));
      const unverified = latest.c.offers.filter((o) => o.status !== "matches").map((o) => o.offer);
      if (unverified.length > 0) throw new StepFailed("verify the new offers", new Error(`not on sale as defined after creating them: ${unverified.join(", ")}; nothing was retired`));
    }
    // 2. Retire every other tagged price on sale.
    const steps = planRetirement(latest.read, latest.c);
    if (steps.length > 0) {
      await retire(stripe, steps, latest.read, changes);
      latest = await step("read the catalogue again after retiring", () => readAndCompare(stripe, now()));
    }
  } catch (err) {
    const failure = err instanceof StepFailed ? err : new StepFailed("apply", err);
    logger.error({ err, live, changes: changes.length }, "[catalogue] apply stopped part-way");
    const after = await readAndCompare(stripe, now()).catch(() => null);
    const mirror = active ? await refreshMirror(live, changes, after?.read ?? latest.read, now()).catch(() => null) : null;
    return { status: "failed", changes, step: failure.step, reason: failure.message, after: after?.c ?? null, mirror };
  }

  // 3. The mirror, for the account the app sells from only (B2): what changed and whatever is stale.
  const mirror = active ? await refreshMirror(live, changes, latest.read, now()) : null;
  const leftForAPerson = latest.c.wording.map((w) => `"${w.name}" says "${w.says}" in its ${w.field === "unit_label" ? "unit label" : "description"}; edit it in Stripe's dashboard.`);
  return { status: changes.length > 0 ? "applied" : "nothing_to_do", changes, after: latest.c, mirror, leftForAPerson };
}
