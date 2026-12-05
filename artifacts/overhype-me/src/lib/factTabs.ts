/**
 * @purpose The Facts page's tab addresses (Issue #1616, increment 2), in one place for every reader that must recognise them: the page itself, the top navigation and the analytics route patterns. A leaf module with no imports, so the shell can read it without pulling in the page.
 * @subsystem public-site
 */

/** Each tab's address. The bare Facts address, "/", opens one of them. */
export const FACT_TAB_PATHS = {
  hot: "/hot",
  goat: "/goat",
  fresh: "/fresh",
  discover: "/discover",
} as const;

export type FactTabId = keyof typeof FACT_TAB_PATHS;

/** Whether a path (no query or fragment) is the Facts page: its bare address or one of its tabs. */
export function isFactsPagePath(path: string): boolean {
  return path === "/" || (Object.values(FACT_TAB_PATHS) as string[]).includes(path);
}
