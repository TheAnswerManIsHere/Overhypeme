/**
 * @purpose The daily check's catalogue findings (Phase 17, Plan 2, B3): what the comparison of the active account says is wrong, as worklist items of the one kind `catalogue_differs` — an offer missing or differing, a tagged price on sale that is no offer, product wording that contradicts a price, the app's mirror out of step. Never repaired by the check.
 * @subsystem payments
 */
import type { Finding } from "../stripeCheck/compare";
import type { CatalogueComparison } from "./compare";
import { OFFER_FIELD_WORDS, offerOf } from "./definition";

/** The object id of a finding about an offer as a whole, or the mirror: no single Stripe object is wrong. */
export const catalogueObjectId = (what: string) => `catalogue:${what}`;

function amountWords(unitAmount: number | null, currency: string, interval: string | null): string {
  if (unitAmount == null) return "no fixed amount";
  const base = `${(unitAmount / 100).toFixed(2)} ${currency.toUpperCase()}`;
  return interval ? `${base} a ${interval}` : `${base} once`;
}

function finding(objectId: string, sentence: string): Finding {
  return { objectId, kind: "catalogue_differs", action: "another_action", userId: null, sentence, relatedIds: [objectId] };
}

/** The findings one readable comparison makes; an unreadable one makes none, and resolves none. */
export function catalogueFindings(c: Extract<CatalogueComparison, { readable: true }>): Finding[] {
  const out: Finding[] = [];
  for (const o of c.offers) {
    const offer = offerOf(o.offer);
    if (o.status === "missing") {
      out.push(finding(catalogueObjectId(o.offer), `${offer.label} is not on sale in this account: no active price has its shape.`));
    } else if (o.status === "differs") {
      out.push(finding(catalogueObjectId(o.offer), `${offer.label} is not on sale as approved: every price with its shape differs from it.`));
    }
    // Each differing price on sale is its own finding, beside a matching price or not:
    // it is still sellable, so the account does not sell only the approved offers.
    for (const d of o.differing) {
      const fields = d.fields.map((f) => OFFER_FIELD_WORDS[f]).join(", ");
      out.push(finding(d.priceId, `Price ${d.priceId} ("${d.productName}", ${amountWords(d.unitAmount, d.currency, d.interval)}) is on sale in ${offer.label}'s shape but differs from it in ${fields}.`));
    }
  }
  for (const x of c.extras) {
    out.push(finding(x.priceId, x.reason === "duplicate"
      ? `Price ${x.priceId} ("${x.productName}", ${amountWords(x.unitAmount, x.currency, x.interval)}) is a second copy of an offer on sale.`
      : `Price ${x.priceId} ("${x.productName}", ${amountWords(x.unitAmount, x.currency, x.interval)}) is on sale with a catalogue tag but is not one of the launch offers.`));
  }
  for (const w of c.wording) {
    out.push(finding(w.productId, `Product "${w.name}" says "${w.says}" in its ${w.field === "unit_label" ? "unit label" : "description"}, which contradicts the approved offer.`));
  }
  if (c.mirror && !c.mirror.inStep) {
    out.push(finding(catalogueObjectId("mirror"), `The app's copy of the catalogue disagrees with Stripe on ${c.mirror.behind.length} price(s); Pricing reads that copy.`));
  }
  // One item per object: a product named twice (two contradictions) is one finding.
  const seen = new Set<string>();
  return out.filter((f) => (seen.has(f.objectId) ? false : (seen.add(f.objectId), true)));
}
