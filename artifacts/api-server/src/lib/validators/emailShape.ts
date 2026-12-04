/**
 * @purpose The one email-address shape check, linear in the address (no backtracking regex): used by the support form and the Seed invites send.
 * @subsystem accounts-auth
 */
/**
 * One "@" with something before it, and a domain with a dot that is neither
 * first nor last; no whitespace. Checked by position rather than a regex, so
 * its cost is linear in the address whatever the visitor sends (CodeQL,
 * polynomial regex on user input). Callers bound the length first.
 */
export function isEmailShape(email: string): boolean {
  if (/\s/.test(email)) return false;
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@")) return false;
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  return dot > 0 && dot < domain.length - 1;
}
