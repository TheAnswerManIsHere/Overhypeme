/**
 * @purpose The drawing show lab's machine checks (prototype phase, #2046): the clock's progress depends on time alone, the three waits end as agreed, the blind letters are fixed and complete, and the quality ladder keeps a steady 30 fps animated while stepping an unusable rate down to the still image.
 * @subsystem visual-pipeline
 */
import { describe, expect, it } from "vitest";
import { DONE_AT, readClock } from "./clock";
import { createLadder } from "./quality";
import { LETTERS, ROSTER } from "./roster";

describe("lab clock", () => {
  it("takes no input: progress is a function of the wait and elapsed time only", () => {
    // The signature is the guarantee; this pins it so a later change has to break a test to add input.
    expect(readClock.length).toBe(2);
    expect(readClock("normal", 20_000)).toEqual(readClock("normal", 20_000));
  });

  it("normal: done at 45 s, the bar ~0.8 at the typical time and full once done", () => {
    expect(readClock("normal", 44_999).done).toBe(false);
    expect(readClock("normal", 44_999).progress).toBeCloseTo(0.8, 2);
    const after = readClock("normal", 45_000 + 2_500);
    expect(after.done).toBe(true);
    expect(after.progress).toBe(1);
    expect(after.reveal).toBe(1);
  });

  it("slow: says it is taking longer past 90 s, then completes at 120 s", () => {
    expect(readClock("slow", 89_000).longWait).toBe(false);
    expect(readClock("slow", 91_000).longWait).toBe(true);
    expect(readClock("slow", 91_000).progress).toBeLessThan(0.97);
    expect(readClock("slow", DONE_AT.slow + 2_500).reveal).toBe(1);
  });

  it("instant: starts complete and begins its reveal at once", () => {
    const r0 = readClock("instant", 0);
    expect(r0.done).toBe(true);
    expect(r0.progress).toBe(1);
    expect(readClock("instant", 100).reveal).toBeGreaterThan(0);
    expect(readClock("instant", 1_700).reveal).toBe(1);
  });

  it("progress never decreases and never reaches 1 before done", () => {
    for (const mode of ["normal", "slow"] as const) {
      let last = -1;
      for (let t = 0; t < DONE_AT[mode]; t += 250) {
        const r = readClock(mode, t);
        expect(r.progress).toBeGreaterThanOrEqual(last);
        expect(r.progress).toBeLessThan(1);
        last = r.progress;
      }
    }
  });
});

describe("blind letters", () => {
  it("are six fixed letters over six distinct samples, two builders × three stories", () => {
    expect(LETTERS.map((l) => l.letter)).toEqual(["A", "B", "C", "D", "E", "F"]);
    const ids = LETTERS.map((l) => l.id);
    expect(new Set(ids).size).toBe(6);
    for (const b of ["claude", "astra"]) for (const s of ["hero", "forge", "vessel"]) expect(ids).toContain(`${b}-${s}`);
  });

  it("every letter has its sample, and each sample declares the id its letter names", () => {
    expect(ROSTER.map((r) => r.letter)).toEqual(LETTERS.map((l) => l.letter));
    for (const { letter, entry } of ROSTER) expect(entry.id).toBe(LETTERS.find((l) => l.letter === letter)!.id);
  });
});

describe("quality ladder", () => {
  const run = (fps: number, seconds: number, start: 0 | 1 | 2 = 0) => {
    const l = createLadder(start);
    const steps: number[] = [];
    for (let t = 0; t < seconds; t += 1 / fps) { const s = l.tick(1 / fps); if (s !== null) steps.push(s); }
    return { level: l.level, steps };
  };

  it("keeps a steady 30 fps animated at full quality (iPhone Low Power Mode)", () => {
    expect(run(30, 60).level).toBe(0);
  });

  it("steps an unusable 10 fps down through every level to the still image", () => {
    expect(run(10, 60).steps).toEqual([1, 2, 3]);
  });

  it("ignores stalls longer than half a second (a backgrounded tab)", () => {
    const l = createLadder(0);
    for (let i = 0; i < 20; i++) l.tick(2);
    expect(l.level).toBe(0);
  });
});
