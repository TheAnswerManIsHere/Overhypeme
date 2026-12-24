/**
 * @purpose Presents one verified purchase once its return is finished (docs/plans/PLAN_PURCHASE_CELEBRATION.md): waits for the page to be looked at, gets the celebration ready within a second, spends the purchase, and plays it; or says today's short message. Nothing about the return waits for any of it.
 * @subsystem membership
 */
import { dealShow } from "@/components/ai-picture/show/deal";
import { disarmSound } from "./armedSound";
import { openEarned, retirePurchase, spendPurchase } from "./earned";
import { DIRECTIONS, type Purchase } from "./purchase";
import { setCelebrating } from "./showing";

/** Longer than this to get ready, and it would be a surprise in the middle of something: the short message instead. */
const READY_MS = 1_000;

export interface Verified {
  attemptId: string;
  userId: string;
  sessionId: string;
  /** Null when the server named nothing to celebrate. */
  purchase: Purchase | null;
}

export interface Around {
  /** The signed-in account now, or null. */
  account(): { id: string; name: string } | null;
  /** Whether the buyer is still on the page the purchase ended on. */
  stillThere(): boolean;
  /** Today's short message; `silent` when a screen reader has already been told. */
  say(silent: boolean): void;
}

/** The celebration's own code, fetched ahead while the buyer is on checkout. */
export const loadStage = () => import("./stage");

function seen(): Promise<void> {
  if (!document.hidden) return Promise.resolve();
  return new Promise((ok) => {
    const look = () => { if (!document.hidden) { document.removeEventListener("visibilitychange", look); ok(); } };
    document.addEventListener("visibilitychange", look);
  });
}

const late = Symbol("late");
const within = <T,>(work: Promise<T>): Promise<T | typeof late> => Promise.race([work, new Promise<typeof late>((r) => setTimeout(() => r(late), READY_MS))]);

let leave: (() => void) | null = null;
/** The buyer has moved on: end whatever is playing. */
export function endCelebration(): void { leave?.(); }

let givenWay = false;
/** The page has a question to put to the buyer now: whatever is playing ends, and one still getting ready is the short message, so the question is never behind it. */
export function giveWay(): void { givenWay = true; endCelebration(); }

export async function present(v: Verified, around: Around): Promise<void> {
  // Answered now, so an old checkout address opened later has nothing left to celebrate.
  if (!v.purchase) { void retirePurchase(v.attemptId); around.say(false); return; }
  setCelebrating(true);
  givenWay = false;
  try {
    await seen();
    const readying = (async () => {
      const [stage, db] = await Promise.all([loadStage(), openEarned()]);
      await stage.lettersReady(around.account()?.name ?? "");
      return { stage, db };
    })();
    const ready = await within(readying).catch((): typeof late => late);
    const mine = () => around.account()?.id === v.userId && around.stillThere();
    if (ready === late) {
      void readying.then(({ db }) => db.close(), () => { /* never opened */ });
      void retirePurchase(v.attemptId);
      if (mine()) around.say(false);
      return;
    }
    const { stage, db } = ready;
    try {
      if (!mine()) { await retirePurchase(v.attemptId); return; }
      if (givenWay) { await retirePurchase(v.attemptId); around.say(false); return; }
      // No clock runs against this: once it commits, a turn is spent and must be shown.
      const turn = await spendPurchase(db, { ...v, kind: v.purchase.legendary ? "membership" : "pack" }).catch(() => null);
      if (!mine()) return;
      if (!turn || givenWay) { around.say(false); return; }
      const name = around.account()!.name, purchase = v.purchase;
      const how = await new Promise<"ended" | "left">((done) => {
        leave = stage.celebrate({ direction: DIRECTIONS[dealShow(turn.seed, DIRECTIONS.length, turn.ordinal)]!, purchase, name, turn: turn.ordinal, device: matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduced" : "full", onClosed: done });
      });
      if (how === "left" && mine()) around.say(true);
    } finally { db.close(); }
  } finally { leave = null; setCelebrating(false); disarmSound(); }
}
