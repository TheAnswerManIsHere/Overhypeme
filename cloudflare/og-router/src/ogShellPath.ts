/**
 * @purpose Which permalinks a crawler is served an OG shell for, and the shell's address: /o/:slug, /i/:slug, /facts/:id (the last carrying the recipient a shared fact link names) and a creator page /@handle.
 * @subsystem worker
 */

const SLUG_RE = /^\/(o|i)\/([A-Za-z0-9_-]+)\/?$/;
const FACT_RE = /^\/facts\/(\d{1,9})\/?$/;
/** A creator page (launch Phase 6, increment 5): the handle's own characters only, so nothing else reaches the shell. */
const CREATOR_RE = /^\/@([A-Za-z0-9_.]{1,20})\/?$/;

/** The query parameters naming a shared fact's recipient: the only ones a fact shell is fetched with. */
export const RECIPIENT_PARAMS = ["displayName", "pronouns"] as const;

/** The OG shell path for an Overhype's or an AI Image's permalink, else null. */
export function ogShellPath(pathname: string): string | null {
  const match = pathname.match(SLUG_RE);
  return match ? `/api/og/${match[1]}/${match[2]}` : null;
}

/** True when a URL names a recipient: its answer is theirs alone and is never cached at the edge. */
export function namesRecipient(url: URL): boolean {
  return RECIPIENT_PARAMS.some((p) => !!url.searchParams.get(p)?.trim());
}

/**
 * The OG shell a crawler gets for a permalink, else null. A fact's shell
 * carries the recipient the link names (launch Phase 6, increment 2) and no
 * other parameter, so a stray query never makes a new cache key.
 */
export function ogShellUrl(url: URL): URL | null {
  const slugShell = ogShellPath(url.pathname);
  if (slugShell) return new URL(slugShell, url.origin);
  // A handle is stored lowercase; the shell is keyed on that one spelling.
  const creator = url.pathname.match(CREATOR_RE);
  if (creator) return new URL(`/api/og/creators/${creator[1]!.toLowerCase()}`, url.origin);
  const fact = url.pathname.match(FACT_RE);
  if (!fact) return null;
  const out = new URL(`/api/og/facts/${fact[1]}`, url.origin);
  for (const p of RECIPIENT_PARAMS) {
    const v = url.searchParams.get(p)?.trim();
    if (v) out.searchParams.set(p, v);
  }
  return out;
}
