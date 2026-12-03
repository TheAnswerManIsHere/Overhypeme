/**
 * @purpose The two query parameters that name a shared fact link's recipient (`displayName`, `pronouns`): how pronouns are read from one, and how the pair is written back. The share invite route and the fact preview card both use them, so the emailed link and the crawler's card agree (launch Phase 6, increment 2).
 * @subsystem studio
 */

/** The longest pronouns string a recipient link carries; a longer one is ignored. */
export const RECIPIENT_PRONOUNS_MAX = 120;

/** The pronouns a link carries, trimmed, or null when absent, empty or too long. */
export function recipientPronouns(raw: unknown): string | null {
  const p = typeof raw === "string" ? raw.trim() : "";
  return p && p.length <= RECIPIENT_PRONOUNS_MAX ? p : null;
}

/** The query string naming a recipient: `displayName`, then `pronouns` when there are any. */
export function recipientQuery(name: string, pronouns: string | null): string {
  const params = new URLSearchParams({ displayName: name });
  if (pronouns) params.set("pronouns", pronouns);
  return params.toString();
}
