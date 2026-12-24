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

/** One planned clip with everything known about it before it is paid for. */
export function prepare(item, { readingsDir, narrationSeconds = null }) {
  const base = gagById(item.gag);
  const gag = item.patch ? vary(base, item.patch) : base;
  const engine = engineById(item.engine);
  const request = compile(gag, engine, { star: item.star, detail: item.detail, seed: SEED });
  const timing = checkTiming(gag, request.star, narrationSeconds);
  const hash = readingHash(request, engine);
  const reading = readingFor(readingsDir, hash);
  const lint = lintPrompt(gag, engine, request);
  const variant = [item.star, item.detail, item.patch && Object.keys(item.patch).join("+")].filter(Boolean).join("-");
  return {
    clip: `${gag.id}-${engine.id}${variant ? `-${variant}` : ""}`,
    gag, engine, request, timing, lint, reading,
    hash, text: readable(request, engine), star: request.star,
    price: priceOf(engine, gag.brief.seconds),
    checks: [...timing.findings, ...lint, ...checkReading(reading)],
  };
}

export const totalOf = (clips, key) => Math.round(clips.reduce((sum, c) => sum + c.price[key], 0) * 100) / 100;
