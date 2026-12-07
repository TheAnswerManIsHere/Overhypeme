/**
 * Issue #1622: each waiting item on "Check against Stripe" links into Stripe's
 * dashboard at the deepest page that lands somewhere useful, in its own mode —
 * the object itself; never the object when Stripe does not have it (that page
 * is "not found"), but a search of this account for the member's email, or
 * the id with no member; a search for an object with no known page; and the
 * member's customer after a present object.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { stripeCheckLinks } from "../lib/stripeCheck/links";
import { ABSENT_FROM_ACCOUNT } from "../lib/stripeCheck/compare";

const ABSENT = `Our record names membership subscription sub_gone, ${ABSENT_FROM_ACCOUNT}: it may come from an earlier Stripe account, or have been deleted. Look it up in Stripe's dashboard and decide what the record should say.`;
const hrefs = (l: Array<{ href: string }>) => l.map((x) => x.href);

describe("stripeCheckLinks", () => {
  it("links the object itself first, then the member's customer, in the item's mode", () => {
    assert.deepEqual(hrefs(stripeCheckLinks({ objectId: "sub_1", kind: "access_kept", sentence: "x", live: false, customerId: "cus_9", email: null })), [
      "https://dashboard.stripe.com/test/subscriptions/sub_1",
      "https://dashboard.stripe.com/test/customers/cus_9",
    ]);
    assert.deepEqual(hrefs(stripeCheckLinks({ objectId: "pi_1", kind: "credits_owed_back", sentence: "x", live: true, customerId: null, email: null })), [
      "https://dashboard.stripe.com/payments/pi_1",
    ]);
    assert.deepEqual(hrefs(stripeCheckLinks({ objectId: "in_1", kind: "credits_missing", sentence: "x", live: true, customerId: null, email: null })), ["https://dashboard.stripe.com/invoices/in_1"]);
    assert.deepEqual(hrefs(stripeCheckLinks({ objectId: "dp_1", kind: "dispute_unrecorded", sentence: "x", live: true, customerId: null, email: null })), ["https://dashboard.stripe.com/disputes/dp_1"]);
  });

  it("an unverifiable item that Stripe could read still links its object", () => {
    const l = stripeCheckLinks({ objectId: "sub_1", kind: "unverifiable", sentence: "This membership subscription could not be verified: it has no customer. Look it up in Stripe's dashboard.", live: false, customerId: null, email: null });
    assert.deepEqual(hrefs(l), ["https://dashboard.stripe.com/test/subscriptions/sub_1"]);
  });

  it("an object Stripe does not have is never linked, nor its linked customer: this account is searched for the member's email, else the id", () => {
    const member = stripeCheckLinks({ objectId: "sub_gone", kind: "unverifiable", sentence: ABSENT, live: false, customerId: "cus_old", email: "pat+1@example.com" });
    assert.deepEqual(hrefs(member), ["https://dashboard.stripe.com/test/search?query=pat%2B1%40example.com"]);
    const nobody = stripeCheckLinks({ objectId: "sub_gone", kind: "unverifiable", sentence: ABSENT, live: true, customerId: null, email: null });
    assert.deepEqual(hrefs(nobody), ["https://dashboard.stripe.com/search?query=sub_gone"]);
    for (const l of member) assert.ok(!l.href.includes("sub_gone") && !l.href.includes("cus_old"), l.href);
  });

  it("a checkout, which has no page address we know, is searched for by its id", () => {
    assert.deepEqual(hrefs(stripeCheckLinks({ objectId: "cs_test_1", kind: "no_owner", sentence: "x", live: false, customerId: null, email: null })), [
      "https://dashboard.stripe.com/test/search?query=cs_test_1",
    ]);
  });
});
