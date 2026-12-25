/**
 * @purpose The one wording of what Legendary gives besides its credits (David, Q2: 1 on #1447), shared by the pricing page and every upsell so the list cannot drift (#1483); since Phase 17, increment 5 each perk speaks of Overhypes and AI Images where it covers both (F48), and the list advertises no ads and the daily Overhype limit, stated from the limit the server enforces.
 * @subsystem membership
 */
import { OVERHYPE_DAILY_SAVE_CAP_LEGENDARY, maxItAllowanceWords, maxItFactorWords } from "@workspace/api-zod";
import { HY, HYPIUM } from "@/lib/creditWord";

/** Each perk by name, so an offer can lead with the one being unlocked at that moment. */
export const LEGENDARY_PERK = {
  watermark: "No Overhype.me watermark on your Overhypes and AI Images (“Made with AI” always stays)",
  private: "Private Overhypes, only you can see them, and AI Images made private again after you publish them",
  // Members-only looks (Phase 17 plan 3, L6; Q80: 3): on Pricing, the offers and help in the release that locks them.
  looks: "Every look for your AI Images: Anime, 3D Cartoon, Caricature, Retro Photo and Painting",
  // Outfits (Issue #2281; PLAN_VIRTUAL_OUTFITS_LIVE.md, PI-9), in the release that locks them.
  outfits: "Virtual outfits: put the star of your Overhypes in any of our costumes, for people and pets",
  // The monthly redo (Phase 17 plan 2, C7), on Pricing and in help only once it works.
  redo: `One redo each membership month: return an AI Image you're not happy with and get its ${HY} back`,
  // "Max it" (Phase 17 plan 3, M11): named on Pricing, the offers and help in the release that makes it work.
  maxIt: `Max it: a sharper version of your Overhypes and AI Images, up to ${maxItFactorWords()} as wide and tall, for full screen and downloads (${maxItAllowanceWords()})`,
  overhypeLimit: `Save up to ${OVERHYPE_DAILY_SAVE_CAP_LEGENDARY} Overhypes a day`,
  noAds: "No ads",
} as const;

export type LegendaryPerkKey = keyof typeof LEGENDARY_PERK;

/** Legendary's perks besides credits, worded as the pricing page shows them. */
export const LEGENDARY_PERKS = [
  LEGENDARY_PERK.watermark,
  LEGENDARY_PERK.private,
  LEGENDARY_PERK.looks,
  LEGENDARY_PERK.outfits,
  LEGENDARY_PERK.redo,
  LEGENDARY_PERK.maxIt,
  LEGENDARY_PERK.overhypeLimit,
  LEGENDARY_PERK.noAds,
] as const;

/** The redo in a few words, for the Legendary card's figures line (Product Intent 4). */
export const LEGENDARY_REDO_SHORT = "One redo each membership month.";

/** The Hypium line where no plan's Hy count is to hand. */
export const LEGENDARY_CREDITS_PERK = `${HYPIUM} every month`;

/** The short form after a credits lead: what else Legendary gives, in a few words. */
export const LEGENDARY_GIST_TAIL = "Every look and outfit, no watermark, no ads, private Overhypes.";

/** The short form: the pricing page's Legendary gist, and the Free plan's nudge. */
export const LEGENDARY_GIST = `${LEGENDARY_CREDITS_PERK}. ${LEGENDARY_GIST_TAIL}`;
