/**
 * @purpose What a celebration celebrates: the kind, the exact Hy and the words, from the server's verified answer and nothing else (docs/plans/PLAN_PURCHASE_CELEBRATION.md). Also the five celebrations and the lines The Entrance tells.
 * @subsystem membership
 */
export const DIRECTIONS = ["entrance", "forge", "reaction", "sky", "crowd"] as const;
export type Direction = (typeof DIRECTIONS)[number];
export type Device = "full" | "light" | "reduced";

export interface Purchase {
  legendary: boolean;
  /** A pack purchase's Hy, or what the membership includes each period. Never a claim that a membership's has arrived. */
  hy: number;
  period: "month" | "year" | null;
  /** Today's words: "You're Legendary.", or what a pack added and the balance after it. */
  words: string;
}

/** The server's description of what may be celebrated, or null when it names nothing whole. */
export function celebrates(answer: unknown, sessionId: string, words: string): Purchase | null {
  const c = answer as { kind?: unknown; sessionId?: unknown; hy?: unknown; period?: unknown } | null | undefined;
  if (!c || c.sessionId !== sessionId || typeof c.hy !== "number" || !Number.isInteger(c.hy) || c.hy < 1) return null;
  if (c.kind === "pack") return { legendary: false, hy: c.hy, period: null, words };
  return c.kind === "membership" && (c.period === "month" || c.period === "year") ? { legendary: true, hy: c.hy, period: c.period, words } : null;
}

/** The line under the words: whose it is, and what a membership comes with. */
export const secondLine = (p: Purchase, name: string): string =>
  !p.legendary ? name : `${name}, with ${p.hy} Hy ${p.period === "year" ? "for the year" : "every month"}.`;

/** The name only, so no pronoun can be wrong. */
const FACTS = [
  "{N} didn't go Legendary. Legendary went {N}.",
  "Legendary was just a word until {N} signed up.",
  "The dictionary called {N} to ask permission to print “Legendary”.",
  "{N} was Legendary yesterday. Today it’s official.",
  "Legends tell stories about {N}.",
];
export const factFor = (name: string, turn: number): string => FACTS[turn % FACTS.length]!.replaceAll("{N}", () => name);
