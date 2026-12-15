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
import { listAllPages } from "../entitlementVerification";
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
      /** True when every offer matches, no other tagged price is on sale (an extra or a differing one beside a match), and no product's wording contradicts a price. The mirror is reported apart. */
      matchesDefinition: boolean;
    }
  | { readable: false; readAt: string; reason: string };

/**
 * Page a Stripe list to the end through the codebase's one bounded loop
 * (`listAllPages`): a comparison drawn from part of a list is not one, so an
 * incomplete list fails the whole read.
 */
async function listAll<T extends { id: string }>(fetchPage: Parameters<typeof listAllPages<T>>[0], what: string): Promise<T[]> {
  const r = await listAllPages(fetchPage);
  if (!r.complete) throw new Error(`the ${what} could not be listed completely: ${r.reason}`);
  return r.items;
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
const sellable = (price: { active: boolean }, product: { active: boolean } | null | undefined): boolean => price.active && !!product?.active;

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
  for (const m of text.matchAll(/\bUSD\s?(\d+(?:\.\d{1,2})?)/gi)) {
    const cents = Math.round(Number(m[1]) * 100);
    if (!offers.some((o) => o.unitAmount === cents)) found.push(m[0]);
  }
  // A symbol is no word, so it takes no word boundary; a code does.
  if (CATALOGUE_CURRENCY === "usd" && (/[€£]/.test(text) || /\b(eur|gbp|cad|aud)\b/i.test(text))) found.push("another currency");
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
  /** Each kept price, by id, with the offer it is. */
  const retained = new Map<string, OfferKey>();
  for (const offer of LAUNCH_OFFERS) {
    const matches: typeof classified = [];
    const differing: OfferReport["differing"] = [];
    for (const x of classified) {
      if (!x.sellable || (x.c.kind !== "match" && x.c.kind !== "differs") || x.c.offer !== offer.key) continue;
      if (x.c.kind === "match") matches.push(x);
      else differing.push({ ...refOf(x.price, x.product), fields: x.c.fields });
    }
    // The one kept when two match: the product's default price, else the newest.
    const keep = matches.find((x) => x.product?.default_price === x.price.id)
      ?? [...matches].sort((a, b) => b.price.created - a.price.created)[0];
    if (keep) retained.set(keep.price.id, offer.key);
    for (const x of matches) {
      if (x !== keep) extras.push({ ...refOf(x.price, x.product), reason: "duplicate", tag: offer.tag });
    }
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

  const byProduct = new Map<string, typeof classified>();
  for (const x of classified) if (x.product) byProduct.set(x.product.id, [...(byProduct.get(x.product.id) ?? []), x]);

  const products: ProductReport[] = [];
  const wording: WordingReport[] = [];
  for (const product of read.products) {
    if (!product.active || !tagOf(product)) continue;
    const own = byProduct.get(product.id) ?? [];
    const kept = own.filter((x) => retained.has(x.price.id));
    const def = typeof product.default_price === "string" ? product.default_price : product.default_price?.id ?? null;
    products.push({
      productId: product.id,
      name: product.name,
      defaultPrice: def,
      defaultIsObsolete: kept.length > 0 && !!def && !retained.has(def),
      shared: kept.length > 0 && own.some((x) => affected.has(x.price.id)),
    });
    // Words are checked against the offers the product actually sells.
    const carried = LAUNCH_OFFERS.filter((o) => kept.some((x) => retained.get(x.price.id) === o.key));
    for (const field of ["description", "unit_label"] as const) {
      for (const says of conflictingWords(product[field], carried)) wording.push({ productId: product.id, name: product.name, field, says });
    }
  }

  const paymentLinks = read.paymentLinks
    .map((l) => ({ ...l, priceIds: l.priceIds.filter((id) => affected.has(id)) }))
    .filter((l) => l.priceIds.length > 0);

  const mirror = read.mirror === undefined ? undefined : read.mirror === null ? null : compareMirror(classified, read.mirror);

  // What a buyer can meet: every offer as defined, nothing else tagged on sale, no product wording contradicting a price.
  const matchesDefinition = offers.every((o) => o.status === "matches") && affected.size === 0 && wording.length === 0;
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
    const mirrorSays = m ? standing(classifyPrice(m.price, m.product), sellable(m.price, m.product)) : "absent";
    if (mirrorSays !== stripeSays && !(mirrorSays === "absent" && !x.sellable)) behind.push({ priceId: x.price.id, stripe: stripeSays, mirror: mirrorSays });
  }
  // A mirrored price sellable there that Stripe no longer lists at all.
  for (const [priceId, m] of mirror) {
    if (seen.has(priceId)) continue;
    const c = classifyPrice(m.price, m.product);
    if (c.kind !== "not_offer" && sellable(m.price, m.product)) behind.push({ priceId, stripe: "absent", mirror: standing(c, true) });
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
    listAll((p) => stripe.prices.list(p), "prices"),
    listAll((p) => stripe.products.list(p), "products"),
    listAll((p) => stripe.paymentLinks.list({ ...p, active: true }), "payment links"),
  ]);
  const paymentLinks = await Promise.all(links.map(async (l) => {
    const lines = await listAll((p) => stripe.paymentLinks.listLineItems(l.id, p), "payment link lines");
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
