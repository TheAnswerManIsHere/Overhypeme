/**
 * One step through the facts on the moderation queue's current page — the
 * one rule behind the j / k keys and the review window's Previous and Next
 * buttons (Issue #1594; plan docs/plans/PLAN_MODERATION_PREV_NEXT.md).
 *
 * Next opens the fact after the open one, Previous the one before; with none
 * open, or the open one no longer on the page (a stage-filtered page that
 * reloaded without it), Next opens the first and Previous the last. It never
 * wraps and never leaves the page. Returns null when nothing would move: the
 * page is empty, or the step lands on the fact already open.
 */
export function stepFrom<T extends { id: number }>(
  list: readonly T[],
  openId: number | null,
  direction: "next" | "previous",
): T | null {
  if (list.length === 0) return null;
  const i = openId === null ? -1 : list.findIndex((r) => r.id === openId);
  const to = direction === "next"
    ? (i < 0 ? 0 : Math.min(i + 1, list.length - 1))
    : (i < 0 ? list.length - 1 : Math.max(i - 1, 0));
  const target = list[to]!;
  return target.id === openId ? null : target;
}
