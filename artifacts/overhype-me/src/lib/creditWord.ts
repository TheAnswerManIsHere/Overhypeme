/**
 * @purpose The currency's name as a member reads it, in one place: Hypium as a mass noun, Hy after a number, the Hypium pack (Phase 17 plan 2, increment 1; PLAN_PHASE17_HYPIUM_PRICES.md, A1). Copy says the currency through these, and `scripts/check-currency-word.mjs` refuses the old word in visible text.
 * @subsystem membership
 */
// One source with the server's words (Phase 17 plan 1, Amendment 1): `@workspace/api-zod`'s creditLedger.
export { HYPIUM, HY, HYPIUM_PACK, hy } from "@workspace/api-zod";
