/**
 * Fill the app's catalogue mirror (`stripe.products`, `stripe.prices`) from the
 * fake Stripe account through the sync library's own backfill, as start-up
 * fills it in a running app (Phase 17, Plan 2, increment 2b, B8). A daily
 * check run on the fake account then finds its catalogue and mirror in step,
 * so a test whose subject is the payments read sees no catalogue finding.
 * Call it after the fake driver is installed. Idempotent: the library upserts.
 */
import { getStripeSync } from "../../lib/stripeClient.js";

export async function fillFakeCatalogueMirror(): Promise<void> {
  const sync = await getStripeSync();
  await sync.syncBackfill({ object: "product" });
  await sync.syncBackfill({ object: "price" });
}
