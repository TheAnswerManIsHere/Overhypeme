/**
 * @purpose The links into Stripe's dashboard that each waiting item on the admin Billing panel's "Check against Stripe" offers: the deepest page that lands somewhere useful for the item's object, in the item's own Stripe mode.
 * @subsystem payments
 *
 * Issue #1622. The deepest link is the object itself. Two cases need more:
 *
 *  - **Stripe does not have the object** (an `unverifiable` item written by
 *    `Run.lookUp`): its own page would be Stripe's "not found", so no link to
 *    it is offered, nor to the member's linked customer, which is often from
 *    the same earlier account. Instead, a dashboard search of this account
 *    for the member's email: whatever this account holds for them, and an
 *    empty result is itself the answer. With no member, a search for the id.
 *  - **An object with no page address we know** (a Checkout Session): a
 *    dashboard search for its id.
 *
 * Every item whose member has a Stripe customer also links that customer,
 * after the object: the second place anyone researching a mismatch looks.
 */
import type { StripeCheckKind } from "@workspace/db/schema";
import { stripeDashboardBase, stripeDashboardUrl, type StripeDashboardEntity } from "../stripeDashboardUrl";
import { namesAbsentObject } from "./compare";

export interface StripeCheckLink {
  /** What the link opens, in words. */
  label: string;
  href: string;
}

/** The objects a finding can name, by id prefix, with their dashboard page and their name in words. */
const OBJECT_PAGES: Array<{ prefix: string; entity: StripeDashboardEntity; words: string }> = [
  { prefix: "sub_", entity: "subscriptions", words: "subscription" },
  { prefix: "pi_", entity: "payments", words: "payment" },
  { prefix: "in_", entity: "invoices", words: "invoice" },
  { prefix: "dp_", entity: "disputes", words: "dispute" },
];

const pageOf = (objectId: string) => OBJECT_PAGES.find((p) => objectId.startsWith(p.prefix)) ?? null;

export function stripeCheckLinks(item: {
  objectId: string;
  kind: StripeCheckKind;
  sentence: string;
  live: boolean;
  /** The member's Stripe customer, when one is linked. */
  customerId: string | null;
  /** The member's email, when there is a member with one. */
  email: string | null;
}): StripeCheckLink[] {
  const base = stripeDashboardBase(item.live);
  const page = pageOf(item.objectId);
  const search = (q: string): string => `${base}/search?query=${encodeURIComponent(q)}`;
  const customer: StripeCheckLink | null = item.customerId
    ? { label: "Open this member's customer in Stripe", href: stripeDashboardUrl("customers", item.customerId, { liveMode: item.live }) }
    : null;

  if (namesAbsentObject(item.kind, item.sentence)) {
    return item.email
      ? [{ label: "Search this Stripe account for this member's email", href: search(item.email) }]
      : [{ label: `Search this Stripe account for ${item.objectId}`, href: search(item.objectId) }];
  }

  if (item.kind === "catalogue_differs") {
    // A catalogue finding names an offer, a price or a product; the catalogue page holds all three.
    const catalogue: StripeCheckLink = { label: "Open the product catalogue in Stripe", href: `${base}/products` };
    return item.objectId.startsWith("catalogue:") ? [catalogue] : [{ label: `Search Stripe for ${item.objectId}`, href: search(item.objectId) }, catalogue];
  }

  const own: StripeCheckLink = page
    ? { label: `Open this ${page.words} in Stripe`, href: stripeDashboardUrl(page.entity, item.objectId, { liveMode: item.live }) }
    : { label: `Search Stripe for ${item.objectId}`, href: search(item.objectId) };
  return customer ? [own, customer] : [own];
}
