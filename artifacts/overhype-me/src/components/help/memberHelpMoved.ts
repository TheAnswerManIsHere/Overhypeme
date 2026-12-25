/**
 * @purpose Help addresses that moved, so an old link still opens its answer (Phase 17 plan 2, increment 1; PLAN_PHASE17_HYPIUM_PRICES.md, A2): the currency's rename from credits to Hypium renamed one page and four of its passages. The bare picture's and the finished thing's renames moved "who can see it" on both their pages, and the builder's one entrance two more passages (plan docs/plans/PLAN_ONE_BUILDER.md). Read wherever a help address is opened (the help page and the in-app panel); holds string literals only.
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
  facts: { "whats-the-difference-between-overhype-me-and-make-a-meme": "what-does-overhype-me-do" },
  "making-memes": { "how-do-i-make-a-meme": "how-do-i-use-my-own-photo", "who-can-see-my-meme": "who-can-see-my-overhype", "what-can-i-do-on-a-memes-page": "what-can-i-do-on-an-overhypes-page" },
  overhypes: {
    "do-i-get-my-credit-back-if-my-overhype-is-removed": "do-i-get-my-hypium-back-if-my-ai-image-is-removed",
    "do-i-get-my-hypium-back-if-my-overhype-is-removed": "do-i-get-my-hypium-back-if-my-ai-image-is-removed",
    "can-i-return-an-overhype-im-not-happy-with": "can-i-return-an-ai-image-im-not-happy-with",
    "what-can-i-do-on-an-overhypes-page": "what-can-i-do-on-an-ai-images-page",
    "what-happens-to-my-overhype-if-its-fact-is-taken-off-the-site": "what-happens-to-my-ai-image-if-its-fact-is-taken-off-the-site",
    "who-can-see-my-overhype": "who-can-see-my-ai-image",
  },
  "your-profile": { "where-can-i-see-my-credits": "where-can-i-see-my-hypium" },
};

export interface HelpAddress { page: string; section: string }

/** Where an address points now: the current page and passage, the same address when nothing moved. */
export function currentHelpAddress(page: string, section: string): HelpAddress {
  const to = MOVED_HELP_PAGES[page] ?? page;
  return { page: to, section: MOVED_HELP_SECTIONS[to]?.[section] ?? section };
}
