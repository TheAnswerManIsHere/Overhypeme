/**
 * @purpose Help addresses that moved, so an old link still opens its answer (Phase 17 plan 2, increment 1; PLAN_PHASE17_HYPIUM_PRICES.md, A2): the currency's rename from credits to Hypium renamed one page and four of its passages. Read by the help page before it looks a page up; holds string literals only.
 * @subsystem public-site
 */

/** An old page slug and the page that replaced it. */
export const MOVED_HELP_PAGES: Readonly<Record<string, string>> = {
  "credits-and-membership": "hypium-and-membership",
};

/** Per current page: an old passage (heading anchor) and the passage that replaced it. */
export const MOVED_HELP_SECTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "hypium-and-membership": {
    "what-are-credits": "what-is-hypium",
    "should-i-buy-a-credit-pack-or-go-legendary": "should-i-buy-a-hypium-pack-or-go-legendary",
    "what-happens-to-my-credits-if-i-delete-my-account": "what-happens-to-my-hypium-if-i-delete-my-account",
    "i-paid-but-my-credits-havent-arrived": "i-paid-but-my-hypium-hasnt-arrived",
  },
  overhypes: { "do-i-get-my-credit-back-if-my-overhype-is-removed": "do-i-get-my-hypium-back-if-my-overhype-is-removed" },
  "your-profile": { "where-can-i-see-my-credits": "where-can-i-see-my-hypium" },
};

/** Where an address now points: the current page and passage for one that moved, or null when nothing moved. */
export function movedHelpAddress(page: string, section: string): { page: string; section: string } | null {
  const to = MOVED_HELP_PAGES[page] ?? page;
  const sec = MOVED_HELP_SECTIONS[to]?.[section] ?? section;
  return to === page && sec === section ? null : { page: to, section: sec };
}
