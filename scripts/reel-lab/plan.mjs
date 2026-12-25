/**
 * Which clips the bake-off sends, and in what order. Price weighs more than
 * quality (David, 2026-12-24), so the three cheap engines draw every gag and the
 * dear ones draw only the gags that answer a question about them.
 *
 * About $40 of the $50 budget is left. The first round is sized to leave room
 * for retries; the later questions (taking one change, repeating, a second
 * star, two levels of prompt detail) are asked only of the engines that survive
 * it, through `patch`, `star` and `detail`.
 */
import { GAGS, gagById } from "./gags.mjs";
import { PUSHUPS, TUNED, TURNED_UP } from "./tuned.mjs";
import { engineById, priceOf } from "./engines.mjs";
import { compile, readable, readingHash, vary } from "./compile.mjs";
import { checkTiming, lintPrompt } from "./checks.mjs";
import { checkReading, readingFor } from "./coldread.mjs";

export const BUDGET_USD = 40;
/** The same seed everywhere one is accepted, so a repeat can be asked for later. */
export const SEED = 2235;

/** Magi 2 is out by David's decision of 2026-12-24; its profile stays in `engines.mjs`. */
const CHEAP = ["muse2", "happywan", "h3turbo"];

export const ROUND_ONE = [
  ...GAGS.flatMap((g) => CHEAP.map((engine) => ({ gag: g.id, engine }))),
  // Kling 4.0: rhythm, animals, a spoken line, water.
  ...["g1", "g4", "g5", "g6"].map((gag) => ({ gag, engine: "kling4" })),
  // Kling 4.5 costs six times the cheapest engine, so it gets the one gag that asks most of an engine.
  { gag: "g1", engine: "kling45" },
  // Seedance: one clip, to learn whether it takes a real face at all.
  { gag: "g4", engine: "seedance26f" },
];

/** David asked for one or two of round one's prompts, unchanged, on FLUX 3.1: the hardest physics, and the spoken line. */
export const FLUX_LOOK = ["g1", "g5"].map((gag) => ({ gag, engine: "flux31", label: "FLUX 3.1, first prompt" }));

/**
 * Muse, tuned. The woman is small in her photo, so she also gets a close crop of
 * her face; two gags are sent without it as well, to see whether the crop is
 * what helps.
 */
export const MUSE_TUNING = [
  ...Object.entries(TUNED).map(([gag, patch]) => ({ gag, engine: "muse2", patch, tag: "t2", label: "Tuned", face: gagById(gag).brief.star === "woman" })),
  ...["g2", "g7"].map((gag) => ({ gag, engine: "muse2", patch: TUNED[gag], tag: "t2-oneface", label: "Tuned, no face close-up" })),
];

/** Pushups, twice more, and FLUX 3.1 on the two gags whose tuned prompts David scored 5. */
export const SECOND_PASS = [
  { gag: "g1", engine: "muse2", patch: PUSHUPS.arms, tag: "t3-arms", label: "New: the park sinks" },
  { gag: "g1", engine: "muse2", patch: PUSHUPS.jolt, tag: "t3-jolt", label: "New: the Earth jolts" },
  { gag: "g2", engine: "flux31", patch: TUNED.g2, tag: "t2", face: true, label: "FLUX 3.1, tuned" },
  { gag: "g5", engine: "flux31", patch: TUNED.g5, tag: "t2", label: "FLUX 3.1, tuned" },
];

/** David's direction after the bake-off: an action movie turned up to 11. */
export const TURNED_UP_PASS = [
  { gag: "g1", engine: "muse2", patch: TURNED_UP.g1, tag: "t4-action", label: "Action movie: music, shockwaves, moving camera" },
];

/** The prompt page for David: per gag, Muse's first clip and what replaced it. Muse only, since he closed the bake-off. */
export const COMPARE = Object.keys(TUNED).flatMap((gag) => [
  { gag, engine: "muse2", label: "First prompt" },
  ...[...MUSE_TUNING, ...SECOND_PASS, ...TURNED_UP_PASS].filter((item) => item.gag === gag && item.engine === "muse2" && item.tag !== "t2-oneface"),
]);

export const PLANNED = [...ROUND_ONE, ...FLUX_LOOK, ...MUSE_TUNING, ...SECOND_PASS, ...TURNED_UP_PASS];

/** One planned clip with everything known about it before it is paid for. */
export function prepare(item, { readingsDir, narrationSeconds = null }) {
  const base = gagById(item.gag);
  const gag = item.patch ? vary(base, item.patch) : base;
  const engine = engineById(item.engine);
  const request = compile(gag, engine, { star: item.star, detail: item.detail, seed: SEED, face: item.face });
  const timing = checkTiming(gag, request.star, narrationSeconds);
  const hash = readingHash(request, engine);
  const reading = readingFor(readingsDir, hash);
  const lint = lintPrompt(gag, engine, request);
  const variant = [item.star, item.detail, item.tag ?? (item.patch && Object.keys(item.patch).join("+"))].filter(Boolean).join("-");
  return {
    clip: `${gag.id}-${engine.id}${variant ? `-${variant}` : ""}`,
    gag, engine, request, timing, lint, reading,
    hash, text: readable(request, engine), star: request.star,
    price: priceOf(engine, gag.brief.seconds),
    checks: [...timing.findings, ...lint, ...checkReading(reading)],
  };
}

export const totalOf = (clips, key) => Math.round(clips.reduce((sum, c) => sum + c.price[key], 0) * 100) / 100;
