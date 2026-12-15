/**
 * @purpose The catalogue comparison (Phase 17, Plan 2, B3): reads one Stripe account's catalogue directly and completely, and reports per launch offer whether it matches, is missing or differs, every other sellable price carrying a catalogue tag, each affected product's default price and sharing, the payment links that sell an affected price, product wording that states a conflicting amount, and — for the account the app sells from — whether its mirror agrees. Writes nothing anywhere.
 * @subsystem payments
 *
 * Read-only by construction: it is handed a `StripeCatalogueApi`, which has
 * no write method, and its only database read is the mirror's.
 *
 * A read that cannot be completed is its own outcome (`unreadable`), never a
 * difference: "Stripe did not answer" is not "the offer is missing".
 */
import type Stripe from "stripe";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import type { StripeCatalogueApi } from "../stripeApi";
import {
  CATALOGUE_CURRENCY,
  LAUNCH_OFFERS,
  classifyPrice,
  tagOf,
  type ClassifiablePrice,
  type ClassifiableProduct,
  type Classification,
  type OfferField,
  type OfferKey,
  type OfferTag,
} from "./definition";

/** How many objects one list may page through before the read is called incomplete (Stripe lists 100 a page). */
const MAX_LISTED = 2_000;

export interface PriceRef {
  priceId: string;
  productId: string;
  productName: string;
  /** Minor units; null for a price with no fixed amount. */
  unitAmount: number | null;
  currency: string;
  interval: string | null;
}

export interface OfferReport {
  offer: OfferKey;
  /**
   * matches: one sellable price is exactly the offer. missing: nothing
   * sellable has its shape. differs: something sellable has its shape and
   * none matches.
   */
  status: "matches" | "missing" | "differs";
  /** The price that is the offer, when it matches. */
  matched: PriceRef | null;
  /** Sellable prices with the offer's shape that differ, with which fields. */
  differing: Array<PriceRef & { fields: OfferField[] }>;
}

export interface ExtraPrice extends PriceRef {
  /** "duplicate": a second price that also matches an offer. "not_an_offer": tagged, but no offer's shape. */
  reason: "duplicate" | "not_an_offer";
  tag: OfferTag;
}

export interface ProductReport {
  productId: string;
  name: string;
  /** The product's default price, if any. */
  defaultPrice: string | null;
  /** True when the default is not the matched offer price the product carries (it must move before that price is archived). */
  defaultIsObsolete: boolean;
  /** True when this product carries a kept offer price beside a price to be retired (two offers on one product are not shared). */
  shared: boolean;
}

export interface PaymentLinkReport {
  id: string;
  url: string;
  /** The affected prices this link sells. */
  priceIds: string[];
}

export interface WordingReport {
  productId: string;
  name: string;
  field: "description" | "unit_label";
  /** What it says that the definition contradicts. */
  says: string;
}

export interface MirrorReport {
  inStep: boolean;
  /** Prices whose mirrored copy disagrees with Stripe: missing, still active, or classified differently. */
  behind: Array<{ priceId: string; stripe: string; mirror: string }>;
}

export type CatalogueComparison =
  | {
      readable: true;
      readAt: string;
      offers: OfferReport[];
      extras: ExtraPrice[];
      products: ProductReport[];
      paymentLinks: PaymentLinkReport[];
      wording: WordingReport[];
      /** Present only for the account the app sells from; null when the mirror could not be read. */
      mirror: MirrorReport | null | undefined;
      /** True when every offer matches, nothing else tagged is sellable, and no product's wording contradicts a price. The mirror is reported apart. */
      matchesDefinition: boolean;
    }
  | { readable: false; readAt: string; reason: string };

/** Page a Stripe list to the end, or fail when it is longer than this read will vouch for. */
async function listAll<T>(page: Stripe.ApiListPromise<T>, what: string): Promise<T[]> {
  const items: T[] = [];
  for await (const item of page) {
    items.push(item);
    if (items.length > MAX_LISTED) throw new Error(`more than ${MAX_LISTED} ${what}; the comparison does not vouch for a partial read`);
  }
  return items;
}

const productIdOf = (p: Stripe.Price) => (typeof p.product === "string" ? p.product : p.product.id);

function refOf(price: Stripe.Price, product: Stripe.Product | undefined): PriceRef {
  return {
    priceId: price.id,
    productId: productIdOf(price),
    productName: product?.name ?? "",
    unitAmount: price.unit_amount,
    currency: price.currency,
    interval: price.recurring?.interval ?? null,
  };
}

/** Sellable: the price and its product are both active. Nothing else can be bought. */
const sellable = (price: Stripe.Price, product: Stripe.Product | undefined): boolean => price.active && !!product?.active;

/**
 * Amounts and Hy counts a product's words state, checked against the offers it
 * carries. "$4.99" against a $2.99 pack, or "30 credits" against 10 Hy, is a
 * conflict a buyer could read; a sentence with no number states nothing.
 */
function conflictingWords(text: string | null | undefined, offers: readonly { unitAmount: number; hy: number }[]): string[] {
  if (!text || offers.length === 0) return [];
  const found: string[] = [];
  for (const m of text.matchAll(/\$\s?(\d+(?:\.\d{1,2})?)/g)) {
    const cents = Math.round(Number(m[1]) * 100);
    if (!offers.some((o) => o.unitAmount === cents)) found.push(m[0]);
  }
  for (const m of text.matchAll(/(\d[\d,]*)\s*(credits?|hypium|hy)\b/gi)) {
    const n = Number(m[1]!.replace(/,/g, ""));
    if (!offers.some((o) => o.hy === n)) found.push(m[0]);
  }
  if (/\b(eur|gbp|cad|aud|€|£)\b/i.test(text) && CATALOGUE_CURRENCY === "usd") found.push("another currency");
  return found;
}

/**
 * Compare one account's catalogue with the definition. Pure over what it is
 * handed: the caller reads Stripe (`readCatalogue`) and, for the active
 * account, the mirror.
 */
export function compareCatalogue(read: {
  prices: Stripe.Price[];
  products: Stripe.Product[];
  paymentLinks: Array<{ id: string; url: string; priceIds: string[] }>;
  mirror?: Map<string, { price: ClassifiablePrice; product: ClassifiableProduct | null }> | null;
  readAt: Date;
}): Extract<CatalogueComparison, { readable: true }> {
  const productById = new Map(read.products.map((p) => [p.id, p]));
  const classified = read.prices.map((price) => {
    const product = productById.get(productIdOf(price));
    return { price, product, c: classifyPrice(price, product ?? null), sellable: sellable(price, product) };
  });

  const offers: OfferReport[] = [];
  const extras: ExtraPrice[] = [];
  const retained = new Set<string>();
  for (const offer of LAUNCH_OFFERS) {
    const inSlot = classified.filter((x) => x.sellable && (x.c.kind === "match" || x.c.kind === "differs") && x.c.offer === offer.key);
    const matches = inSlot.filter((x) => x.c.kind === "match");
    // The one kept when two match: the product's default price, else the newest.
    const keep = matches.find((x) => x.product?.default_price === x.price.id)
      ?? [...matches].sort((a, b) => b.price.created - a.price.created)[0];
    if (keep) retained.add(keep.price.id);
    for (const x of matches) {
      if (x !== keep) extras.push({ ...refOf(x.price, x.product), reason: "duplicate", tag: offer.tag });
    }
    const differing = inSlot.filter((x) => x.c.kind === "differs").map((x) => ({
      ...refOf(x.price, x.product),
      fields: (x.c as Extract<Classification, { kind: "differs" }>).fields,
    }));
    offers.push({
      offer: offer.key,
      status: keep ? "matches" : differing.length > 0 ? "differs" : "missing",
      matched: keep ? refOf(keep.price, keep.product) : null,
      differing,
    });
  }
  for (const x of classified) {
    if (x.sellable && x.c.kind === "tagged_not_offer") extras.push({ ...refOf(x.price, x.product), reason: "not_an_offer", tag: x.c.tag });
  }

  // Every sellable tagged price that is not kept is to be retired (2b's apply).
  const affected = new Set(classified.filter((x) => x.sellable && x.c.kind !== "not_offer" && !retained.has(x.price.id)).map((x) => x.price.id));

  const products: ProductReport[] = [];
  for (const product of read.products) {
    if (!product.active || !tagOf(product)) continue;
    const own = classified.filter((x) => x.product?.id === product.id);
    const keeps = own.filter((x) => retained.has(x.price.id));
    const retires = own.filter((x) => affected.has(x.price.id));
    const def = typeof product.default_price === "string" ? product.default_price : product.default_price?.id ?? null;
    products.push({
      productId: product.id,
      name: product.name,
      defaultPrice: def,
      defaultIsObsolete: keeps.length > 0 && !!def && !retained.has(def),
      shared: keeps.length > 0 && retires.length > 0,
    });
  }

  const paymentLinks = read.paymentLinks
    .map((l) => ({ ...l, priceIds: l.priceIds.filter((id) => affected.has(id)) }))
    .filter((l) => l.priceIds.length > 0);

  const wording: WordingReport[] = [];
  for (const product of read.products) {
    if (!product.active || !tagOf(product)) continue;
    const carried = LAUNCH_OFFERS.filter((o) => classified.some((x) => x.product?.id === product.id && retained.has(x.price.id) && (x.c as { offer?: OfferKey }).offer === o.key));
    if (carried.length === 0) continue;
    for (const field of ["description", "unit_label"] as const) {
      for (const says of conflictingWords(product[field], carried)) wording.push({ productId: product.id, name: product.name, field, says });
    }
  }

  const mirror = read.mirror === undefined ? undefined : read.mirror === null ? null : compareMirror(classified, read.mirror);

  // What a buyer can meet: every offer as defined, nothing else tagged on sale, no product wording contradicting a price.
  const matchesDefinition = offers.every((o) => o.status === "matches") && extras.length === 0 && wording.length === 0;
  return { readable: true, readAt: read.readAt.toISOString(), offers, extras, products, paymentLinks, wording, mirror, matchesDefinition };
}

/** How a price reads to a buyer: sellable as which offer, or not sellable. */
function standing(c: Classification, isSellable: boolean): string {
  if (!isSellable) return "not sellable";
  if (c.kind === "match") return `matches ${c.offer}`;
  if (c.kind === "differs") return `differs from ${c.offer} (${c.fields.join(", ")})`;
  if (c.kind === "tagged_not_offer") return "tagged, not an offer";
  return "not an offer";
}

function compareMirror(
  classified: Array<{ price: Stripe.Price; product: Stripe.Product | undefined; c: Classification; sellable: boolean }>,
  mirror: Map<string, { price: ClassifiablePrice; product: ClassifiableProduct | null }>,
): MirrorReport {
  const behind: MirrorReport["behind"] = [];
  const seen = new Set<string>();
  for (const x of classified) {
    if (x.c.kind === "not_offer") continue;
    seen.add(x.price.id);
    const m = mirror.get(x.price.id);
    const stripeSays = standing(x.c, x.sellable);
    const mirrorSays = m ? standing(classifyPrice(m.price, m.product), m.price.active && !!m.product?.active) : "absent";
    if (mirrorSays !== stripeSays && !(mirrorSays === "absent" && !x.sellable)) behind.push({ priceId: x.price.id, stripe: stripeSays, mirror: mirrorSays });
  }
  // A mirrored price sellable there that Stripe no longer lists at all.
  for (const [priceId, m] of mirror) {
    if (seen.has(priceId)) continue;
    const c = classifyPrice(m.price, m.product);
    const sellableThere = m.price.active && !!m.product?.active;
    if (c.kind !== "not_offer" && sellableThere) behind.push({ priceId, stripe: "absent", mirror: standing(c, true) });
  }
  return { inStep: behind.length === 0, behind };
}

/** Read one account's catalogue and payment links completely, through the catalogue client only. */
export async function readCatalogue(stripe: StripeCatalogueApi): Promise<{
  prices: Stripe.Price[];
  products: Stripe.Product[];
  paymentLinks: Array<{ id: string; url: string; priceIds: string[] }>;
}> {
  // Every price and product, archived included: an archived product's price
  // can still be active, and the report must say so rather than miss it.
  const [prices, products, links] = await Promise.all([
    listAll(stripe.prices.list({ limit: 100 }), "prices"),
    listAll(stripe.products.list({ limit: 100 }), "products"),
    listAll(stripe.paymentLinks.list({ active: true, limit: 100 }), "payment links"),
  ]);
  const paymentLinks = await Promise.all(links.map(async (l) => {
    const lines = await listAll(stripe.paymentLinks.listLineItems(l.id, { limit: 100 }), "payment link lines");
    return { id: l.id, url: l.url, priceIds: lines.map((li) => li.price?.id).filter((id): id is string => !!id) };
  }));
  return { prices, products, paymentLinks };
}

/**
 * The mirror the app sells from, for one account and mode: every mirrored
 * price with its product, as Stripe last sent them (`_raw_data`), so the same
 * classification reads both sides.
 */
export async function readMirror(accountId: string, liveMode: boolean): Promise<Map<string, { price: ClassifiablePrice; product: ClassifiableProduct | null }>> {
  const result = await db.execute(sql`
    SELECT pr.id AS price_id, pr._raw_data AS price, p._raw_data AS product
      FROM stripe.prices pr
      LEFT JOIN stripe.products p ON p.id = pr.product AND p._account_id = pr._account_id
     WHERE pr._account_id = ${accountId} AND pr.livemode = ${liveMode}`);
  const map = new Map<string, { price: ClassifiablePrice; product: ClassifiableProduct | null }>();
  for (const row of result.rows as Array<{ price_id: string; price: ClassifiablePrice; product: ClassifiableProduct | null }>) {
    map.set(row.price_id, { price: row.price, product: row.product });
  }
  return map;
}
