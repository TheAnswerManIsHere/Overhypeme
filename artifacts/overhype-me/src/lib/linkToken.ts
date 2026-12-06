/**
 * @purpose The token an emailed link carries in the page address's fragment (`#t=…`), so no request line or log carries it: the copyright counter-notice and the sign-in-as-a-member Allow and Stop pages read it here.
 * @subsystem security
 */

/** The token from `#t=…`; empty when there is none. */
export function tokenFromHash(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, "")).get("t") ?? "";
}
