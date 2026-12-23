/**
 * @purpose The card a member was writing a comment on when they left for Pricing (docs/plans/PLAN_UPGRADE_RETURN.md, increment 3), so the page they come back to opens it again: which page, fact and account, for this tab only. The words themselves are the comment's own draft.
 * @subsystem community
 */
const KEY = "overhype.writing.card"; // Under the prefix signing out clears (lib/writing.ts).

interface LeftCard { path: string; factId: number; userId: string | null }

export function noteLeftCard(factId: number, userId: string | null): void {
  try { window.sessionStorage.setItem(KEY, JSON.stringify({ path: window.location.pathname, factId, userId } satisfies LeftCard)); } catch { /* the card is opened by hand */ }
}

/** The fact whose card this page was left from; null for any other page or account. */
export function leftCard(userId: string | null): number | null {
  try {
    const c = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as Partial<LeftCard> | null;
    return c && c.path === window.location.pathname && c.userId === userId && typeof c.factId === "number" ? c.factId : null;
  } catch {
    return null;
  }
}

export function forgetLeftCard(): void {
  try { window.sessionStorage.removeItem(KEY); } catch { /* nothing was noted */ }
}
