/**
 * @purpose Which animation and phrase set a picture gets (plan docs/plans/PLAN_DRAWING_SHOW.md, *The deal*): a pure function of the member's shuffle seed and the picture's place among their pictures, so every card of a deck is seen once before any is seen twice, and no card repeats across a cycle boundary.
 * @subsystem visual-pipeline
 */

/** A small seeded generator (mulberry32): the same seed gives the same shuffle on every device. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mix(...parts: number[]): number {
  let h = 2166136261;
  for (const p of parts) {
    h ^= p >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function deckId(deck: string): number {
  let h = 0;
  for (let i = 0; i < deck.length; i++) h = (Math.imul(h, 31) + deck.charCodeAt(i)) >>> 0;
  return h;
}

function shuffled(seed: number, deck: string, n: number, cycle: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  const r = rng(mix(seed, deckId(deck), cycle));
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/**
 * Cycle `cycle` of a deck of `n`: a permutation whose first card is never the
 * previous cycle's last. The guard swaps only the first two cards, so a
 * cycle's last card is its plain shuffle's whenever `n > 2`: one look back is
 * enough.
 */
export function cycleOrder(seed: number, deck: string, n: number, cycle: number): number[] {
  const order = shuffled(seed, deck, n, cycle);
  if (cycle > 0 && n > 2 && order[0] === shuffled(seed, deck, n, cycle - 1)[n - 1]) [order[0], order[1]] = [order[1]!, order[0]!];
  return order;
}

/**
 * The card a picture is dealt from a deck of `n`. `ordinal` is its zero-based
 * place among the member's pictures since the show began; null (a picture made
 * before it) takes the first cycle's last card, which the member then meets
 * again only after every other card.
 */
export function dealCard(seed: number, deck: string, n: number, ordinal: number | null): number {
  if (ordinal === null || ordinal < 0) return cycleOrder(seed, deck, n, 0)[n - 1]!;
  return cycleOrder(seed, deck, n, Math.floor(ordinal / n))[ordinal % n]!;
}

/**
 * The animation for a picture: the member's own order of the deck, repeated. Any `n` pictures in a
 * row are then `n` different animations wherever in their history the row starts, which a deck
 * reshuffled each cycle cannot promise a member who is mid-cycle when the deck changes size.
 */
export function dealShow(seed: number, n: number, ordinal: number | null): number {
  return dealCard(seed, "animation", n, ordinal === null ? null : ordinal % n);
}
