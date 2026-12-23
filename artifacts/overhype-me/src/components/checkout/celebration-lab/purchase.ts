/**
 * @purpose What the celebration lab pretends was bought, and the words that say so (prototype, #2186; plan docs/plans/PLAN_PURCHASE_CELEBRATION_LAB.md).
 * @subsystem membership
 */
export type Direction = "entrance" | "forge" | "reaction" | "sky" | "crowd";
export const DIRECTIONS: Direction[] = ["entrance", "forge", "reaction", "sky", "crowd"];
export type Device = "full" | "light" | "reduced";
export type PurchaseId = "legendary" | "pack1" | "pack3" | "pack99";

export interface Purchase {
  legendary: boolean;
  /** The Hy it brings: a pack's own, or a month of Legendary's. */
  hy: number;
  /** The words, as the site says them today. */
  words: string;
}

const HAD = 21;
const pack = (n: number): Purchase => ({ legendary: false, hy: n * 10, words: `${n * 10} Hy added. You now have ${n * 10 + HAD} Hy.` });
export const PURCHASES: Record<PurchaseId, Purchase> = {
  legendary: { legendary: true, hy: 20, words: "You're Legendary." },
  pack1: pack(1), pack3: pack(3), pack99: pack(99),
};

/** Lines written for the lab: the name only, so no pronoun can be wrong. */
const FACTS = [
  "{N} didn't go Legendary. Legendary went {N}.",
  "Legendary was just a word until {N} signed up.",
  "The dictionary called {N} to ask permission to print “Legendary”.",
  "{N} was Legendary yesterday. Today it’s official.",
  "Legends tell stories about {N}.",
];
export const factFor = (name: string, turn: number): string => FACTS[turn % FACTS.length]!.replaceAll("{N}", name);
