/**
 * The per-worker copies of the ordinary E2E accounts (CI Phase 2a, Issue #1971).
 *
 * The browser suite runs several Playwright workers at once against one
 * server, so each worker signs in as its own copy of the free and paid
 * accounts. The seed (`seed-e2e-test-accounts.ts`) writes every copy and the
 * browser helper (`artifacts/overhype-me/e2e/helpers/testAccounts.ts`) picks
 * one by the worker's parallelIndex; both derive the address here, so they
 * cannot drift. Copy 0 is the account as defined, unchanged, so every reader
 * of `e2e-test-accounts.json` that knows nothing of workers still finds it.
 */

/**
 * Copy `k` of an account definition: the same names and pronouns, and the
 * address with `+w<k>` before the `@` (copy 0 keeps the address as written).
 *
 * @template {{ email: string }} T
 * @param {T} def
 * @param {number} k
 * @returns {T}
 */
export function accountCopy(def, k) {
  if (!Number.isInteger(k) || k < 0) throw new Error(`account copy index must be a whole number ≥ 0, got ${k}`);
  if (k === 0) return def;
  const at = def.email.indexOf("@");
  if (at < 1) throw new Error(`not an email address: ${def.email}`);
  return { ...def, email: `${def.email.slice(0, at)}+w${k}${def.email.slice(at)}` };
}
