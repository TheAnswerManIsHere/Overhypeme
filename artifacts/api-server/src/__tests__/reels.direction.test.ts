/**
 * The Reel prompt builder's rules (prototype, Issue #2235; plan
 * PLAN_REEL_PROMPT_BUILDER.md, *Done when*): the same parts always make the
 * same prompt, one part's edit changes that part's words alone, and the beats
 * always add up to the length.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  REEL_PARTS, compileReel, emptyReelDirection, reelBeatSpans, reelChanges, reelDirectionSchema, reelImages, reelLineStarts, reelPartTexts, reelPriceUsd, reelWarnings, withReelPart,
  type ReelDirection, type ReelPace,
} from "@workspace/api-zod/reelDirection";
import { quotedWords } from "../lib/reels/direct.js";

/** The pushups direction David liked, its second, bigger shockwave folded into the big moment. */
export const PUSHUPS: ReelDirection = {
  setup: { place: "a city park, a skyline behind, a wooden bench on the lawn", time: "golden hour", weather: "clear, low sun flaring through the trees", look: "warm, high contrast", others: "a woman jogger in a yellow top on the bench with a paper cup of coffee; a small brown dog dozing by the bench" },
  outfit: { id: null, words: "a plain grey T-shirt and dark shorts" },
  turnedUp: "STAR is enormously muscular, with huge shoulders and arms that strain the T-shirt, built like an action-movie hero.",
  beats: [
    { happens: "STAR is at the bottom of a pushup.", characters: [{ who: "The jogger", does: "sips her coffee", says: "", voice: "" }], camera: "Low at grass level in front of STAR.", cut: false, pace: "quick" },
    {
      happens: "STAR drives both palms into the ground and the Earth is punched downward. A shockwave rips out through the lawn. STAR goes down again, harder, and a bigger shockwave tears across the park.",
      characters: [{ who: "STAR", does: "STAR's palms and toes never leave the grass", says: "", voice: "" }, { who: "The jogger", does: "wraps both arms round the bench, legs flying out behind", says: "", voice: "" }],
      camera: "Pushes in fast on the first push and shakes hard with every impact.", cut: false, pace: "linger",
    },
    { happens: "The ground booms again behind them.", characters: [{ who: "The dog", does: "stands braced and barks once", says: "", voice: "" }], camera: "Sweeps round to the bench.", cut: false, pace: "steady" },
  ],
  sound: { effects: "a huge sub-bass boom on every push, earth cracking", music: "a driving, intense orchestral action score" },
  seconds: 12, shape: "wide",
};
const change = (f: (d: ReelDirection) => void): ReelDirection => { const d = structuredClone(PUSHUPS); f(d); return d; };
const prompt = (d: ReelDirection) => compileReel(d, "male", null).prompt;

describe("the prompt", () => {
  it("keeps the pushups direction whole: build, contact, music, camera and times", () => {
    const p = prompt(PUSHUPS);
    assert.equal(p, prompt(structuredClone(PUSHUPS)));
    for (const words of [
      "Alex is enormously muscular", "Alex's palms and toes never leave the grass", "a bigger shockwave tears across the park",
      "Music: a driving, intense orchestral action score.", "Camera: Pushes in fast on the first push", "Camera: Sweeps round to the bench.",
      "From 0 to ", " to 12 seconds:", "One continuous take with no cuts.", "Nobody speaks.", "The jogger wraps both arms round the bench",
    ]) assert.ok(p.includes(words), `the prompt lost "${words}":\n${p}`);
    assert.ok(!/STAR|No music|locked/.test(p), p);
    assert.ok(!p.includes("Alex Alex"), p);
  });

  it("an edit to one part changes only that part's words", () => {
    const edits: Array<[string, (d: ReelDirection, v: string) => void]> = [
      ["place", (d, v) => { d.setup.place = v; }], ["others", (d, v) => { d.setup.others = v; }], ["wardrobe", (d, v) => { d.outfit.words = v; }], ["turned up", (d, v) => { d.turnedUp = v; }],
      ...[0, 1, 2].flatMap((i): Array<[string, (d: ReelDirection, v: string) => void]> => [
        [`beat ${i} happens`, (d, v) => { d.beats[i]!.happens = v; }], [`beat ${i} does`, (d, v) => { d.beats[i]!.characters[0]!.does = v; }], [`beat ${i} camera`, (d, v) => { d.beats[i]!.camera = v; }],
      ]),
      ["effects", (d, v) => { d.sound.effects = v; }], ["music", (d, v) => { d.sound.music = v; }],
    ];
    for (const [name, edit] of edits) {
      const a = prompt(change((d) => edit(d, "zzfirst")));
      const b = prompt(change((d) => edit(d, "zzsecond")));
      assert.ok(a.includes("zzfirst"), `${name} is not in the prompt`);
      assert.equal(a.replaceAll("zzfirst", "zzsecond"), b, `${name} changed something else`);
    }
  });

  it("every length from 4 to 30, at every pace, gives beats that add up to it", () => {
    const paces: ReelPace[] = ["quick", "steady", "linger"];
    for (let seconds = 4; seconds <= 30; seconds++) for (const a of paces) for (const b of paces) for (const c of paces) {
      const d = change((x) => { x.seconds = seconds; [a, b, c].forEach((p, i) => { x.beats[i]!.pace = p; }); });
      const spans = reelBeatSpans(d);
      assert.equal(spans[0]!.from, 0);
      assert.equal(spans[2]!.to, seconds);
      spans.forEach((s, i) => { assert.ok(s.to - s.from >= 1, `${seconds}s ${a}/${b}/${c}: a beat of ${s.to - s.from}s`); if (i) assert.equal(s.from, spans[i - 1]!.to); });
    }
    const [quick, linger] = reelBeatSpans(PUSHUPS);
    assert.ok(linger!.to - linger!.from > quick!.to - quick!.from, "a lingering beat is longer than a quick one");
  });

  it("numbers the pictures as they are sent, and dresses only the star", () => {
    const outfit = { id: "x", fits: "person" as const, lettering: false };
    const { prompt: p, images } = compileReel(PUSHUPS, "female", outfit);
    assert.deepEqual(images, ["photo", "face", "outfit"]);
    assert.match(p, /@Image2 is a close view of her face/);
    assert.match(p, /@Image3 shows a costume on an empty mannequin/);
    assert.match(p, /Nobody else wears any part of the costume/);
    assert.ok(!p.includes("grey T-shirt and dark shorts"), "his own words are not sent beside a picked outfit");
    assert.deepEqual(reelImages("male", outfit), ["photo", "outfit"]);
    assert.match(compileReel(PUSHUPS, "male", outfit).prompt, /@Image2 shows a costume/);
    assert.match(compileReel(PUSHUPS, "nonhuman_animal", { ...outfit, fits: "pet" }).prompt, /pet costume on an empty animal-shaped stand/);
  });

  it("ties a spoken line to a second inside its beat, in quotes, with its accent", () => {
    const d = change((x) => { Object.assign(x.beats[2]!.characters[0]!, { says: "“Good boy”", voice: "a dry American accent" }); });
    const at = reelLineStarts(d.beats[2]!, reelBeatSpans(d)[2]!).get(0)!;
    const span = reelBeatSpans(d)[2]!;
    assert.ok(at > span.from && at < span.to);
    assert.ok(prompt(d).includes(`At ${at} seconds The dog says, in a dry American accent: "Good boy".`), prompt(d));
    assert.match(prompt(d), /Nobody says any words except the quoted lines\. No voice-over\./);
  });

  it("says where a cut falls, and nothing forbids slow motion he asked for", () => {
    const d = change((x) => { x.beats[2]!.cut = true; x.beats[1]!.camera = "Slow-motion push in."; });
    assert.match(prompt(d), new RegExp(`2 shots, with one hard cut at ${reelBeatSpans(d)[2]!.from} seconds`));
    assert.ok(!prompt(d).includes("no slow motion"));
    assert.ok(prompt(PUSHUPS).includes("no slow motion"));
  });
});

describe("one part at a time", () => {
  it("takes the part that was asked for and leaves every other as it was", () => {
    const other = change((d) => {
      d.setup.place = "n"; d.outfit.words = "n"; d.turnedUp = "n"; d.sound = { effects: "n", music: "n" }; d.seconds = 20;
      d.beats = d.beats.map(() => ({ happens: "n", characters: [], camera: "n", cut: false, pace: "steady" as const }));
    });
    const all = reelPartTexts(PUSHUPS, "male", null);
    const seen = new Set<string>();
    for (const part of REEL_PARTS) {
      const changed = reelChanges(reelPartTexts(withReelPart(PUSHUPS, other, part), "male", null), all).map((c) => c.key);
      assert.ok(changed.length > 0, `${part} changed nothing`);
      for (const k of changed) { assert.ok(!seen.has(k), `${k} was changed by two parts`); seen.add(k); }
    }
  });
});

describe("warnings", () => {
  it("name what would waste a take, and are silent on a good direction", () => {
    assert.deepEqual(reelWarnings(PUSHUPS), []);
    const bad = change((d) => {
      d.beats[0]!.characters[0]!.says = "one two three four five six seven eight nine ten eleven twelve";
      d.beats[1]!.happens = ""; d.beats[1]!.characters = [];
      d.beats[2]!.characters[0]!.does = "looks amazed";
      for (const b of d.beats) b.camera = "static";
    });
    const w = reelWarnings(bad).join("\n");
    assert.match(w, /The setup: the spoken words need/);
    assert.match(w, /The big moment: nothing happens/);
    assert.match(w, /"looks amazed" names a feeling/);
    assert.match(w, /The camera never moves/);
  });
});

it("an empty direction is valid, and prices are whole cents", () => {
  assert.ok(reelDirectionSchema.safeParse(emptyReelDirection()).success);
  assert.ok(compileReel(emptyReelDirection(), "nonhuman_animal", null).prompt.length > 0);
  assert.deepEqual([4, 12, 30].map(reelPriceUsd), [0.16, 0.48, 1.2]);
});

it("reads the words a fact quotes, and not its apostrophes", () => {
  assert.deepEqual(quotedWords(`When STAR says "sit", the sun sits.`), ["sit"]);
  assert.deepEqual(quotedWords("STAR said ‘I’m home’ and it was true"), ["I’m home"]);
  assert.deepEqual(quotedWords("STAR doesn't do pushups. STAR's Earth moves."), []);
});
