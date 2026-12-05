/**
 * @purpose One reading of a paged admin list's `offset` and `limit` query parameters: an offset of zero or more, and a limit between 1 and a cap, falling back to the list's own page size; shared so the clamp cannot drift between lists.
 * @subsystem admin-console
 */

/** The page a request asks for: `offset` from 0, `limit` from 1 to `max`, `defaultLimit` when absent or unreadable. */
export function pageParams(query: Record<string, unknown>, defaultLimit: number, max = 100): { offset: number; limit: number } {
  const int = (v: unknown) => Number.parseInt(String(v ?? ""), 10);
  const offset = Math.max(0, int(query["offset"]) || 0);
  const limit = Math.min(max, Math.max(1, int(query["limit"]) || defaultLimit));
  return { offset, limit };
}
