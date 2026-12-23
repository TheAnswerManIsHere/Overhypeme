// The drawing screen's show (plan docs/plans/PLAN_DRAWING_SHOW.md): the bar,
// the "usually takes" words, the deal and the phrases, as pure functions.
import { describe, it, expect } from "vitest";
import { barAt, BAR_CEILING, isLongWait, typicalWords, elapsedSince } from "../pacing";
import { cycleOrder, dealCard, dealShow } from "../deal";
import { PHRASE_SETS, PHRASE_CUTS, phraseAt, DONE_PHRASE, QUEUED_PHRASE } from "../phrases";

describe("the bar", () => {
  it("is monotonic, reaches 80% at the typical time, and stays under 97% for every time, equal percentiles included", () => {
    for (const p of [{ medianMs: 30_000, p90Ms: 60_000 }, { medianMs: 45_000, p90Ms: 45_000 }, null]) {
      let prev = -1;
      for (let t = 0; t <= 3_600_000; t += 500) {
        const b = barAt(t, p);
        expect(b).toBeGreaterThanOrEqual(prev);
        expect(b).toBeLessThan(BAR_CEILING);
        prev = b;
      }
    }
    expect(barAt(30_000, { medianMs: 30_000, p90Ms: 60_000 })).toBeCloseTo(0.8, 6);
    expect(barAt(45_000, null)).toBeCloseTo(0.8, 6);
  });

  it("says longer than usual only past the stored 90th percentile, and never without one", () => {
    expect(isLongWait(70_001, { medianMs: 40_000, p90Ms: 70_000 })).toBe(true);
    expect(isLongWait(70_000, { medianMs: 40_000, p90Ms: 70_000 })).toBe(false);
    expect(isLongWait(10_000_000, null)).toBe(false);
  });

  it("counts elapsed time from the server's clock plus this page's own", () => {
    expect(elapsedSince({ serverNow: "2026-01-01T00:00:20Z", createdAt: "2026-01-01T00:00:00Z", readAtMono: 1000 }, 3500)).toBe(22_500);
    expect(elapsedSince({ serverNow: "2026-01-01T00:00:00Z", createdAt: "2026-01-01T00:00:05Z", readAtMono: 0 }, 0)).toBe(0);
  });
});

describe("the typical time in words", () => {
  it("rounds to 5 seconds under a minute and to a half minute above", () => {
    expect(typicalWords(2_000)).toBe("about 5 seconds");
    expect(typicalWords(42_400)).toBe("about 40 seconds");
    expect(typicalWords(42_600)).toBe("about 45 seconds");
    expect(typicalWords(57_000)).toBe("about 55 seconds");
    expect(typicalWords(58_000)).toBe("about a minute");
    expect(typicalWords(74_000)).toBe("about a minute");
    expect(typicalWords(76_000)).toBe("about 1½ minutes");
    expect(typicalWords(120_000)).toBe("about 2 minutes");
    expect(typicalWords(165_000)).toBe("about 3 minutes");
  });
});

describe("the deal", () => {
  it("from a member's first picture, every card is seen once before any twice, cycle after cycle, and no card repeats across a boundary", () => {
    const n = 12;
    for (let seed = 0; seed < 300; seed++) {
      const cards = Array.from({ length: n * 5 }, (_, i) => dealCard(seed * 2654435761, "phrases", n, i));
      for (let c = 0; c < 5; c++) expect(new Set(cards.slice(c * n, c * n + n)).size).toBe(n);
      for (let i = 1; i < cards.length; i++) expect(cards[i]).not.toBe(cards[i - 1]);
    }
  });

  it("is the same on every call, and different members shuffle differently", () => {
    expect(cycleOrder(42, "phrases", 12, 3)).toEqual(cycleOrder(42, "phrases", 12, 3));
    const orders = new Set(Array.from({ length: 50 }, (_, s) => cycleOrder(s, "phrases", 12, 0).join(",")));
    expect(orders.size).toBeGreaterThan(30);
  });

  it("an older picture takes the first cycle's last card", () => {
    for (let seed = 0; seed < 50; seed++) expect(dealCard(seed, "phrases", 12, null)).toBe(cycleOrder(seed, "phrases", 12, 0)[11]);
  });
});

describe("the animation's deal", () => {
  it("any five pictures in a row are five different animations, from any starting point", () => {
    for (let seed = 0; seed < 300; seed++) for (let from = 0; from < 12; from++) {
      expect(new Set([0, 1, 2, 3, 4].map((i) => dealShow(seed * 2654435761, 5, from + i))).size).toBe(5);
    }
  });

  it("an older picture takes the last card, as every deck does", () => {
    for (let seed = 0; seed < 50; seed++) expect(dealShow(seed, 5, null)).toBe(dealShow(seed, 5, 4));
  });
});

describe("the phrases' deal", () => {
  it("is what it was before the animations changed", () => {
    // Recorded from main at aa7a0f0.
    for (const [seed, ordinal, set] of [[7, 0, 4], [7, 1, 1], [7, 2, 11], [7, 3, 7], [0, 5, 10], [0, 11, 3], [41, 24, 9], [123456, 60, 8]] as const) {
      expect(dealCard(seed, "phrases", PHRASE_SETS.length, ordinal)).toBe(set);
    }
  });
});

describe("the phrases", () => {
  it("every set gives seven phrases for each subject, with no gaps", () => {
    for (const set of PHRASE_SETS) {
      for (const kind of ["me", "someone", "pet"] as const) {
        const list = set.phrases({ o: kind, p: kind, lead: kind });
        expect(list).toHaveLength(PHRASE_CUTS.length);
        for (const ph of list) expect(ph).not.toMatch(/undefined|\{|\}/);
      }
    }
    expect(PHRASE_SETS).toHaveLength(12);
  });

  it("follows the bar, the status and who is drawn", () => {
    const at = (bar: number, extra: Partial<Parameters<typeof phraseAt>[0]> = {}) =>
      phraseAt({ set: 0, subject: { kind: "someone", name: "Sam", pronouns: null }, status: "drawing", bar, elapsedMs: 1000, medianMs: 40_000, ...extra });
    expect(at(0)).toBe("Checking them out…");
    expect(at(0.15)).toBe("Looking them up and down…");
    expect(at(0.9)).toBe("Rendering perfection…");
    expect(at(0, { subject: null })).toBe("Checking you out…");
    expect(at(0, { subject: { kind: "pet", name: "Rex", pronouns: null } })).toBe("Checking your sidekick out…");
    expect(at(0.5, { status: "queued" })).toBe(`${QUEUED_PHRASE}…`);
    expect(at(0.9, { status: "done" })).toBe(DONE_PHRASE);
    expect(at(0.9, { elapsedMs: 51_000 })).toBe("Perfection takes a moment…");
  });
});
