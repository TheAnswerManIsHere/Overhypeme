/**
 * The OG shell a crawler is sent for a permalink: `/m/:slug` (a meme) or
 * `/o/:slug` (an Overhype, plan PLAN_PHASE7_OVERHYPES.md §2), else null for a
 * path the worker passes through to the SPA.
 */
const SLUG_RE = /^\/(m|o)\/([A-Za-z0-9_-]+)\/?$/;

export function ogShellPath(pathname: string): string | null {
  const match = pathname.match(SLUG_RE);
  return match ? `/api/og/${match[1]}/${match[2]}` : null;
}
