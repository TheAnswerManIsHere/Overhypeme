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
  it("takes a phone drawing slower than two frames a second to the still image too, within an ordinary wait", () => {
    expect(run(1 / 0.6, 40).steps).toEqual([1, 2, 3]);
    expect(run(1 / 2, 60).steps).toEqual([1, 2, 3]);
  });
  it("forgives a lone long stall, however long", () => {
    const l = createLadder();
    for (let i = 0; i < 60 * 40; i++) l.tick(i > 0 && i % 600 === 0 ? 8 : 1 / 60);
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

/** A browser's audio, reduced to what `startSound` touches. Gains remember where they were last sent. */
function fakeAudio(state: "running" | "suspended") {
  const calls: string[] = [];
  const param = () => {
    const p = { value: 0, target: 0, setTargetAtTime(v: number) { p.target = v; }, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} };
    return p;
  };
  const node = () => ({ gain: param(), frequency: param(), Q: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect: (to: unknown) => to });
  const gains: ReturnType<typeof node>[] = [];
  const audio = {
    state: state as string, currentTime: 0, destination: node(), onstatechange: null as (() => void) | null,
    createGain: () => { const g = node(); gains.push(g); return g; },
    createBiquadFilter: node, createDynamicsCompressor: node,
    createBuffer: () => ({}), createBufferSource: () => ({ ...node(), start() {} }),
    decodeAudioData: () => Promise.resolve({}),
    allowed: state === "running",
    resume() { calls.push("resume"); if (audio.allowed) { audio.state = "running"; audio.onstatechange?.(); } return Promise.resolve(); },
    suspend() { calls.push("suspend"); audio.state = "suspended"; return Promise.resolve(); },
    close() { calls.push("close"); audio.state = "closed"; return Promise.resolve(); },
  };
  vi.stubGlobal("AudioContext", function () { return audio; });
  return { audio, calls, gains };
}

describe("a picture that finishes while the page is hidden", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("ends the sound there and then, so coming back does not start it again", () => {
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const { calls } = fakeAudio("running");
    const sound = startSound(RECORDINGS.vessel, () => 0, () => {})!;
    sound.setHidden(true);
    sound.finish();
    sound.setHidden(false);
    expect(calls).toEqual(["suspend", "close"]);
    expect(sound.port).toBeNull();
    expect(sound.needsTap).toBe(false);
  });
});

describe("sound the browser holds until a tap", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const held = async () => {
    vi.stubGlobal("fetch", () => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }));
    const fake = fakeAudio("suspended");
    const sound = startSound(RECORDINGS.star, () => 0, () => {})!;
    await new Promise((r) => setTimeout(r, 0));
    /** Where every level stands: the music's copy and the electric one trade places while it crackles. */
    const levels = () => fake.gains.map((g) => g.gain.target);
    return { ...fake, sound, levels, tap: () => { fake.audio.allowed = true; sound.unlock(); } };
  };
  it("gives the animation nothing to play into until then, so no effects pile up", async () => {
    const { sound, tap } = await held();
    expect(sound.port).toBeNull();
    tap();
    expect(sound.port).not.toBeNull();
  });
  it("forgets a touch that ended before the tap, and hears one still held", async () => {
    const quiet = await held();
    quiet.tap();
    const music = quiet.levels();
    const before = await held();
    before.sound.zap(true);
    before.sound.zap(false);
    before.tap();
    expect(before.levels()).toEqual(music);
    before.sound.zap(true);
    expect(before.levels()).not.toEqual(music);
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
