/**
 * @purpose PROTOTYPE (Issue #2235): one press, one paid request to the AI. The page names each press with a key; a key already seen starts nothing, and its answer is read back by that key.
 * @subsystem visual-pipeline
 *
 * Held in this process's memory (a shortcut, in the feature's LEDGER.md): after
 * a restart a key is unknown, the page says so, and nothing is asked again
 * until an admin presses again. A draft can take a minute or two, longer than
 * a web request should be held open, so the answer is polled for.
 */
import type { ReelAskView } from "@workspace/api-zod/reelDirection";
import { withCostContext } from "../costLedger/context";
import { aiPauseReasonOf } from "../costLedger/pause";
import { logger } from "../logger";
import { ReelAskError } from "./direct";

const KEEP_MS = 60 * 60_000;
const asks = new Map<string, { at: number; view: ReelAskView }>();

const reason = (err: unknown): string => {
  if (aiPauseReasonOf(err)) return "AI work is paused, so nothing was sent.";
  if (err instanceof ReelAskError) return err.message;
  return "The AI did not answer. Nothing is asked again by itself; press the button to ask again.";
};

/** Start `work` under `key`, unless that key has been used. */
export function startAsk(key: string, work: () => Promise<ReelAskView & { state: "done" }>): ReelAskView {
  const seen = asks.get(key);
  if (seen) return seen.view;
  for (const [k, a] of asks) if (Date.now() - a.at > KEEP_MS) asks.delete(k);
  const entry: { at: number; view: ReelAskView } = { at: Date.now(), view: { state: "working" } };
  asks.set(key, entry);
  void withCostContext({ kind: "reel_builder" }, work).then(
    (view) => { entry.view = view; },
    (err: unknown) => {
      logger.warn({ err }, "[reels] an AI request failed");
      entry.view = { state: "failed", error: reason(err) };
    },
  );
  return entry.view;
}

export const readAsk = (key: string): ReelAskView | null => asks.get(key)?.view ?? null;
