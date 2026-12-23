/**
 * @purpose The five animations the drawing screen deals from, in the deal's order, with each one's recording and how to load it (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md). Only the dealt one's code and recording are ever fetched.
 * @subsystem visual-pipeline
 */
import type { Show } from "./types";

export const SHOWS = ["vessel", "star", "hero", "honey", "forge"] as const;
export type ShowName = (typeof SHOWS)[number];

export interface Recording {
  url: string;
  /** Seconds. A whole number of bars, joined where the recording matches itself. */
  loop: readonly [number, number];
  /**
   * The same music with the electricity of a finger's lightning in it. The effect's licence allows it only
   * combined with other material, so no file holds it alone (docs/ai-context/decisions.md).
   */
  electric?: string;
}

export const RECORDINGS: Record<ShowName, Recording> = {
  vessel: { url: new URL("./audio/vessel.mp3", import.meta.url).href, loop: [21, 52.979] },
  star: { url: new URL("./audio/star.mp3", import.meta.url).href, loop: [27.89, 51.428], electric: new URL("./audio/star-electric.mp3", import.meta.url).href },
  hero: { url: new URL("./audio/hero.mp3", import.meta.url).href, loop: [25.05, 48.276] },
  honey: { url: new URL("./audio/honey.mp3", import.meta.url).href, loop: [14.03, 38.03] },
  forge: { url: new URL("./audio/forge.mp3", import.meta.url).href, loop: [26.85, 50.851] },
};

const LOADERS: Record<ShowName, () => Promise<{ create: () => Show }>> = {
  vessel: () => import("./shows/vessel"),
  star: () => import("./shows/star"),
  hero: () => import("./shows/hero"),
  honey: () => import("./shows/honey"),
  forge: () => import("./shows/forge"),
};

export const loadShow = (name: ShowName): Promise<Show> => LOADERS[name]().then((m) => m.create());

/** What a long press and a shake bring when the animation itself has nothing to say. Never a score, never about speed. */
export const SURPRISES: Record<ShowName, { press: string; shake: string }> = {
  vessel: { press: "You're holding molten gold with one finger. Naturally.", shake: "Easy. It's a vessel, not a cocktail shaker." },
  star: { press: "You just held a star still. It let you.", shake: "You shook a star. The star apologized." },
  hero: { press: "The ink stopped to admire your fingerprint.", shake: "Shaken. The ink is, not you." },
  honey: { press: "Even honey hurries when you press it.", shake: "The bees heard that. They're impressed." },
  forge: { press: "Most people need tongs for that.", shake: "The forge felt that. The forge never feels anything." },
};
