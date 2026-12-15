/**
 * The catalogue comparison answering "matches the definition", for tests whose
 * subject is the payments read, not the catalogue (Phase 17, Plan 2, increment
 * 2a). The fake Stripe account still carries the placeholder catalogue until
 * increment 2b gives it the launch values (B8); until then a daily check run on
 * it would also report the catalogue, which those tests do not assert.
 * The catalogue's own proof is `phase17.catalogue.test.ts`.
 */
import type { CatalogueComparison } from "../../lib/stripeCatalogue/compare.js";

export const catalogueInStep = async (): Promise<CatalogueComparison> => ({
  readable: true,
  readAt: new Date().toISOString(),
  offers: [],
  extras: [],
  products: [],
  paymentLinks: [],
  wording: [],
  mirror: { inStep: true, behind: [] },
  matchesDefinition: true,
});
