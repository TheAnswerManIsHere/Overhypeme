/**
 * The announcer and the captions of a Reel (prototype, Issue #2235): marks
 * belong to the fact, so any name keeps them; a phrase lands where its pacing
 * says, at the same pitch; and each caption shows while its words are spoken.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveIdentityForms } from "@workspace/api-zod";
import {
  buildVoiceTrack, changeSpeed, naturalPacing, pacingFor, placePhrases, reelCues, reelLineWords, reelPhrases, reelScript, reelSpokenWords, withMark,
  type ReelMark,
} from "@workspace/api-zod/reelVoice";

const FACT = "When {NAME} {does|do} pushups, {SUBJ} {doesn't|don't} push {REFL} up, {SUBJ} {pushes|push} the Earth down.";
const line = (name: string, pronouns: string) => reelLineWords(FACT, resolveIdentityForms(name, pronouns));
let MARKS: ReelMark[] = withMark([], 8, { stress: true, pause: "long", orange: true });
MARKS = withMark(withMark(MARKS, 12, { pause: "short" }), 13, { stress: true, orange: true });

const RATE = 16_000;
const WORD = 0.3;
const script = reelScript(line("Alex", "he/him"), MARKS);
/** Each word is a burst of one tone, with a tenth of silence after it. */
const words = script.spoken.map((w, i) => ({ ...w, from: 0.1 + i * 0.4, to: 0.1 + i * 0.4 + WORD }));
const tone = new Float32Array(Math.ceil((words.at(-1)!.to + 0.3) * RATE));
for (const w of words) for (let i = Math.round(w.from * RATE); i < w.to * RATE; i++) tone[i] = 0.5 * Math.sin((2 * Math.PI * 200 * i) / RATE);
const level = (a: Float32Array, from: number, to: number) => { let s = 0; const x = a.subarray(Math.round(from * RATE), Math.round(to * RATE)); for (const v of x) s += v * v; return Math.sqrt(s / x.length); };
const pitch = (a: Float32Array) => { let n = 0; for (let i = 1; i < a.length; i++) if (a[i - 1]! < 0 && a[i]! >= 0) n++; return n / (a.length / RATE); };

describe("a Reel's announcer and captions", () => {
  it("keeps the marks on the same words for any name", () => {
    assert.match(script.text, /When Alex does pushups, he doesn't push himself \[strong emphasis\] UP\. \[long pause\] He pushes the Earth \[pause\] \[booming, strong emphasis\] DOWN!$/);
    const other = reelScript(line("Mary Jane", "they/them"), MARKS);
    assert.match(other.text, /When Mary Jane do pushups, they don't push .* \[strong emphasis\] UP\. .* DOWN!$/);
    assert.equal(other.spoken.length, script.spoken.length + 1);
    assert.equal(reelLineWords("A {NAME} waits.", resolveIdentityForms("Alex", "he/him")).join(" "), "An Alex waits.");
    assert.doesNotMatch(reelScript(["[whispers]", "hi"], []).text, /\[whispers\]/, "a fact cannot give the voice orders");
  });

  it("refuses word times that do not fit", () => {
    const t = (s: string) => [{ characters: [...s], character_start_times_seconds: [...s].map((_, i) => i), character_end_times_seconds: [...s].map((_, i) => i + 1) }];
    assert.deepEqual(reelSpokenWords(t("[a tag] hi yo"), [{ text: "hi", of: 0 }, { text: "yo", of: 1 }]), [{ text: "hi", of: 0, from: 8, to: 10 }, { text: "yo", of: 1, from: 11, to: 13 }]);
    for (const bad of [t("hi"), null, [null], [{ characters: ["h"] }]]) assert.equal(reelSpokenWords(bad, [{ text: "hi", of: 0 }, { text: "yo", of: 1 }]), null);
  });

  it("lands each phrase where its pacing says, and shows its caption then", () => {
    const phrases = reelPhrases(words, MARKS);
    assert.deepEqual(phrases.map((p) => p.words.map((w) => w.text).join(" ")), ["When Alex does pushups,", "he doesn't push himself", "up,", "he pushes the Earth", "down."]);
    const natural = naturalPacing(phrases);
    assert.deepEqual(pacingFor(phrases, { waits: [1], speeds: [1] }), natural, "pacing made for another reading is not used");
    const pacing = { waits: natural.waits.map((w, i) => (i === 4 ? 2 : w)), speeds: natural.speeds.map((_, i) => (i === 0 ? 1.3 : 1)) };
    const placed = placePhrases(phrases, pacing);
    const track = buildVoiceTrack(tone, RATE, placed);
    for (const p of placed) assert.ok(level(track, p.at + 0.05, p.at + 0.2) > 0.3, `${p.words[0]!.text} is heard at ${p.at}`);
    assert.ok(level(track, placed[3]!.end + 0.1, placed[4]!.at - 0.1) < 0.01, "and the wait is silent");
    const cues = reelCues(placed, MARKS);
    assert.deepEqual(cues.at(-1), { from: placed[4]!.at, to: placed[4]!.end + 0.5, big: true, words: [{ text: "down", orange: true }] });
    cues.forEach((c, i) => assert.ok(c.from < c.to && c.to <= (cues[i + 1]?.from ?? Infinity)));
  });

  it("changes the speed and not the pitch", () => {
    const a = Float32Array.from({ length: RATE * 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / RATE));
    for (const speed of [0.7, 1.4]) {
      const out = changeSpeed(a, RATE, speed);
      assert.ok(Math.abs(out.length / RATE - 2 / speed) < 0.01);
      assert.ok(Math.abs(pitch(out) - 200) < 4, `${pitch(out)} at ${speed}`);
    }
  });
});
