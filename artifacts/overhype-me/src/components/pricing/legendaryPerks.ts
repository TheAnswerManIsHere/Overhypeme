/**
 * @purpose The one wording of what Legendary gives besides its credits (David, Q2: 1 on #1447), shared by the pricing page and every upsell so the list cannot drift (#1483); since Phase 17, increment 5 each perk speaks of memes and Overhypes where it covers both (F48), and the list advertises no ads and the daily meme limit, stated from the limit the server enforces.
 * @subsystem membership
 */
import { MEME_DAILY_SAVE_CAP_LEGENDARY } from "@workspace/api-zod";
import { CREDITS } from "@/lib/creditWord";

/** Each perk by name, so an offer can lead with the one being unlocked at that moment. */
export const LEGENDARY_PERK = {
  watermark: "No Overhype.me watermark on your memes and Overhypes (“Made with AI” always stays)",
  private: "Private memes and Overhypes, only you can see them",
  memeLimit: `Save up to ${MEME_DAILY_SAVE_CAP_LEGENDARY} memes a day`,
  noAds: "No ads",
  captcha: "No CAPTCHAs when you comment",
} as const;

export type LegendaryPerkKey = keyof typeof LEGENDARY_PERK;

/** Legendary's perks besides credits, worded as the pricing page shows them. */
export const LEGENDARY_PERKS = [
  LEGENDARY_PERK.watermark,
  LEGENDARY_PERK.private,
  LEGENDARY_PERK.memeLimit,
  LEGENDARY_PERK.noAds,
  LEGENDARY_PERK.captcha,
] as const;

/** The credits line where no plan's credit count is to hand. */
export const LEGENDARY_CREDITS_PERK = `${CREDITS[0]!.toUpperCase()}${CREDITS.slice(1)} every month`;

/** The short form after a credits lead: what else Legendary gives, in a few words. */
export const LEGENDARY_GIST_TAIL = "No watermark, no ads, private memes and Overhypes.";

/** The short form: the pricing page's Legendary gist, and the Free plan's nudge. */
export const LEGENDARY_GIST = `${LEGENDARY_CREDITS_PERK}, no watermark, no ads, private memes and Overhypes.`;
