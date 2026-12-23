// The live show's own rules (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md): tilt,
// the quality ladder, the recordings' loops and the remembered mute.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLadder } from "../quality";
import { lean } from "../input";
import { RECORDINGS, SHOWS } from "../roster";
import { playhead, readMuted, rememberMuted, startSound } from "../sound";
import { figureFit } from "../shows/shared";

describe("tilt", () => {
  // Down on the screen's axes for a phone held at `tip` degrees and rolled right by `roll`.
  const held = (tip: number, roll: number) => {
    const t = (tip * Math.PI) / 180, r = (roll * Math.PI) / 180;
    return { x: Math.sin(r), y: Math.sin(t) * Math.cos(r), z: Math.cos(t) * Math.cos(r) };
  };
  it("reads the same roll however upright the phone is held", () => {
    for (const tip of [20, 50, 80, 95]) {
      expect(lean(held(tip, 18)).roll).toBeCloseTo(18, 5);
      expect(lean(held(tip, 18)).tip).toBeCloseTo(tip, 5);
    }
  });
});

describe("the quality ladder", () => {
  const run = (fps: number, seconds: number) => {
    const l = createLadder();
    const steps: number[] = [];
    for (let t = 0; t < seconds; t += 1 / fps) { const s = l.tick(1 / fps); if (s !== null) steps.push(s); }
    return { level: l.level, steps };
  };
  it("keeps a steady 30 fps at full quality (iPhone Low Power Mode)", () => { expect(run(30, 60).level).toBe(0); });
  it("steps an unusable 10 fps down through every level to the still image", () => { expect(run(10, 60).steps).toEqual([1, 2, 3]); });
  it("ignores stalls longer than half a second (a backgrounded tab)", () => {
    const l = createLadder();
    for (let i = 0; i < 20; i++) l.tick(2);
    expect(l.level).toBe(0);
  });
});

describe("the recordings", () => {
  it("are one per animation", () => { expect(new Set(SHOWS.map((s) => RECORDINGS[s].url)).size).toBe(SHOWS.length); });
  it("play from the wait's own beginning, then loop for as long as it takes", () => {
    for (const { loop } of Object.values(RECORDINGS)) {
      const [from, to] = loop;
      expect(playhead(0, loop)).toBe(0);
      expect(playhead(10, loop)).toBe(10);
      expect(playhead(to + 1, loop)).toBeCloseTo(from + 1, 5);
      for (let s = 60; s < 400; s += 7) {
        expect(playhead(s, loop)).toBeGreaterThanOrEqual(from);
        expect(playhead(s, loop)).toBeLessThan(to);
      }
    }
  });
});

describe("the mute", () => {
  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
  it("is remembered both ways, and sound is on until the member says otherwise", () => {
    expect(readMuted()).toBe(false);
    rememberMuted(true);
    expect(readMuted()).toBe(true);
    rememberMuted(false);
    expect(readMuted()).toBe(false);
  });
  it("still works where the browser refuses to remember anything", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("refused"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("refused"); });
    expect(readMuted()).toBe(false);
    expect(() => rememberMuted(true)).not.toThrow();
  });
});

describe("a picture that finishes while the page is hidden", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("ends the sound there and then, so coming back does not start it again", () => {
    const calls: string[] = [];
    const param = () => ({ value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
    const node = () => ({ gain: param(), frequency: param(), Q: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect: (to: unknown) => to });
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    vi.stubGlobal("AudioContext", class {
      state = "running"; currentTime = 0; destination = node(); onstatechange = null;
      createGain = node; createBiquadFilter = node; createDynamicsCompressor = node;
      resume() { calls.push("resume"); this.state = "running"; return Promise.resolve(); }
      suspend() { calls.push("suspend"); this.state = "suspended"; return Promise.resolve(); }
      close() { calls.push("close"); this.state = "closed"; return Promise.resolve(); }
    });
    const sound = startSound(RECORDINGS.vessel, () => 0, () => {})!;
    sound.setHidden(true);
    sound.finish();
    sound.setHidden(false);
    expect(calls).toEqual(["suspend", "close"]);
    expect(sound.port).toBeNull();
    expect(sound.needsTap).toBe(false);
  });
});

describe("the figure's place in a frame", () => {
  const box = { x0: 0.2, x1: 0.8, y0: 0.05, y1: 0.95 };
  it("is whole, centred and never stretched in every shape", () => {
    for (const aspect of [16 / 9, 1]) {
      const [sx, sy, ox, oy] = figureFit(aspect, box);
      expect((sx * 9) / 16 / (sy * aspect)).toBeCloseTo(1, 5); // the sheet is 9:16, so equal scales mean no stretch
      for (const [lo, hi, s, o] of [[box.x0, box.x1, sx, ox], [box.y0, box.y1, sy, oy]] as const) {
        const a = (lo - o) / s, b = (hi - o) / s;
        expect(a).toBeGreaterThan(0);
        expect(b).toBeLessThan(1);
        expect((a + b) / 2).toBeCloseTo(0.5, 5);
      }
    }
  });
  it("fills a portrait frame with the whole sheet", () => { expect(figureFit(9 / 16, box)).toEqual([1, 1, 0, 0]); });
});
