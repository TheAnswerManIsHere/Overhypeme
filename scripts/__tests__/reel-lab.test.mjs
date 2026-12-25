import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GAGS, gagById, narration } from "../reel-lab/gags.mjs";
import { TUNED, TURNED_UP } from "../reel-lab/tuned.mjs";
import { ENGINES, engineById, priceOf } from "../reel-lab/engines.mjs";
import { compile, readable, vary } from "../reel-lab/compile.mjs";
import { blocks, checkTiming, lintPrompt, placeNarration } from "../reel-lab/checks.mjs";
import { committedUsd, hold, readLedger, settle } from "../reel-lab/ledger.mjs";
import { checkReading } from "../reel-lab/coldread.mjs";
import { analyse, compareCuts } from "../reel-lab/arrive.mjs";
import { planEdit } from "../reel-lab/edit.mjs";
import { clipId, letters, viewingPage } from "../reel-lab/page.mjs";

// Money: the ledger is the only way to a send.

const fresh = () => join(mkdtempSync(join(tmpdir(), "reel-ledger-")), "ledger.jsonl");
const ask = (over = {}) => {
  const gag = gagById("g1");
  const engine = engineById("muse2");
  return {
    file: fresh(), clip: "g1-muse2", request: compile(gag, engine), price: { estimateUsd: 1, ceilingUsd: 2 },
    budgetUsd: 5, checks: [], go: { words: "go", date: "x" }, now: "t", ...over,
  };
};

test("nothing is sent without David's go, or past a failed check", () => {
  const a = ask();
  assert.throws(() => hold({ ...a, go: null }), /not said go/);
  assert.throws(() => hold({ ...a, checks: [{ level: "error", text: "bad timing" }] }), /bad timing/);
  assert.deepEqual(readLedger(a.file), []);
});

test("a clip whose answer is unknown is never sent again", () => {
  const a = ask();
  const { take } = hold(a);
  assert.throws(() => hold({ ...a, reason: "retry" }), /read its status/);
  settle({ file: a.file, take, state: "sent", requestId: "r1", now: "t" });
  assert.throws(() => hold({ ...a, reason: "retry" }), /read its status/);
});

test("one retry at most, and it needs a reason", () => {
  const a = ask();
  for (const reason of [null, "reworded the proof beat"]) {
    const { take } = hold({ ...a, reason });
    settle({ file: a.file, take, state: "sent", requestId: "r", now: "t" });
    settle({ file: a.file, take, state: "done", billedUsd: 0.5, now: "t" });
    if (!reason) assert.throws(() => hold(a), /needs a reason/);
  }
  assert.throws(() => hold({ ...a, reason: "again" }), /is the most/);
});

test("the budget counts a clip at its ceiling until the bill is known, and a failure as billed unless said otherwise", () => {
  const a = ask();
  const first = hold(a).take;
  assert.equal(committedUsd(readLedger(a.file)), 2);
  settle({ file: a.file, take: first, state: "failed", now: "t" });
  assert.equal(committedUsd(readLedger(a.file)), 2);
  hold({ ...a, clip: "g1-magi2" });
  assert.throws(() => hold({ ...a, clip: "g1-kling4" }), /budget/);
});

test("a bill learned after a take closed is counted once, and reopens nothing", () => {
  for (const [state, bill] of [["done", 0.5], ["failed", 0]]) {
    const a = ask();
    const { take } = hold(a);
    settle({ file: a.file, take, state: "sent", requestId: "r", now: "t" });
    settle({ file: a.file, take, state, now: "t" });
    assert.equal(committedUsd(readLedger(a.file)), 2);
    assert.throws(() => settle({ file: a.file, take, state, now: "t" }), /cannot become/);
    assert.throws(() => settle({ file: a.file, take, state: state === "done" ? "failed" : "done", billedUsd: bill, now: "t" }), /cannot become/);
    const closed = settle({ file: a.file, take, state, billedUsd: bill, now: "t" });
    assert.equal(closed.requestId, "r");
    assert.equal(committedUsd(readLedger(a.file)), bill);
    assert.throws(() => settle({ file: a.file, take, state, billedUsd: 9, now: "t" }), /cannot become/);
    assert.throws(() => hold(a), /needs a reason/);
  }
});

// The brief reaches each engine whole.

test("every gag compiles for every engine with no blocking finding", () => {
  const tuned = Object.entries(TUNED).map(([id, patch]) => vary(gagById(id), patch));
  for (const gag of [...GAGS, ...tuned]) {
    for (const engine of Object.values(ENGINES)) {
      const request = compile(gag, engine, { seed: 1 });
      const found = [...checkTiming(gag, request.star).findings, ...lintPrompt(gag, engine, request)];
      assert.deepEqual(found.filter((f) => f.level === "error"), [], `${gag.id} on ${engine.id}`);
    }
  }
});

test("a prompt rewriter is always off, and a seed goes only where it is accepted", () => {
  const h3 = compile(gagById("g1"), engineById("h3turbo"), { seed: 7 });
  assert.equal(h3.input.prompt_expansion_mode, "disabled");
  assert.equal(h3.input.seed, 7);
  assert.equal(compile(gagById("g1"), engineById("magi2"), { seed: 7 }).input.enable_prompt_expansion, false);
  const kling = compile(gagById("g1"), engineById("kling4"), { seed: 7 });
  assert.equal("seed" in kling.input, false);
  assert.match(kling.seedNote, /takes no seed/);
});

test("the linter stops a changed spoken line, a lost count, and a left-over placeholder", () => {
  const spoil = (id, from, to) => {
    const gag = gagById(id);
    const engine = engineById("happywan");
    const request = compile(gag, engine);
    request.input.prompt = request.input.prompt.replaceAll(from, to);
    return blocks(lintPrompt(gag, engine, request));
  };
  assert.equal(spoil("g5", "man of the house", "boss of the house"), true);
  assert.equal(spoil("g4", /\btwo\b/gi, "some"), true);
  assert.equal(spoil("g1", "Alex", "STAR"), true);
  assert.equal(spoil("g1", "zzz", ""), false);
});

test("a variant changes the field it names and refuses one that is not there", () => {
  const gag = gagById("g1");
  assert.equal(vary(gag, { shape: "9:16" }).brief.shape, "9:16");
  assert.equal(gag.brief.shape, "16:9");
  assert.throws(() => vary(gag, { shpae: "9:16" }), /does not have/);
});

test("a close photo of the face is sent and named, and only when asked for", () => {
  const engine = engineById("muse2");
  const one = compile(gagById("g7"), engine);
  const two = compile(gagById("g7"), engine, { face: true });
  assert.deepEqual(one.input.reference_image_urls, ["photo:female.jpg"]);
  assert.doesNotMatch(one.input.prompt, /@Image2/);
  assert.deepEqual(two.input.reference_image_urls, ["photo:female.jpg", "face:female.jpg"]);
  assert.match(two.input.prompt, /@Image2 is a close view of her face/);
});

test("a camera move in the brief reaches the prompt in place of the locked camera", () => {
  const moving = compile(vary(gagById("g7"), TUNED.g7), engineById("muse2")).input.prompt;
  assert.match(moving, /creeps slowly closer/);
  assert.doesNotMatch(moving, /locked off/);
  assert.match(compile(gagById("g7"), engineById("muse2")).input.prompt, /locked off/);
});

test("a score and an exaggerated body reach the prompt, and without them it stays silent and true to the photo", () => {
  const engine = engineById("muse2");
  const plain = compile(gagById("g1"), engine).input.prompt;
  assert.match(plain, /No music\./);
  assert.match(plain, /face, hair and build/);
  const loud = compile(vary(gagById("g1"), TURNED_UP.g1), engine).input.prompt;
  assert.doesNotMatch(loud, /No music/);
  assert.match(loud, /Music: a driving/);
  assert.match(loud, /Take his face and hair from that photo/);
  assert.match(loud, /enormously muscular/);
});

test("the reader's copy never says which engine it is for", () => {
  for (const engine of Object.values(ENGINES)) {
    const text = readable(compile(gagById("g5"), engine), engine);
    assert.doesNotMatch(text, /@?Image ?1/);
  }
});

test("narration follows the star's pronouns and stops where STAR takes over", () => {
  assert.equal(narration(gagById("g1"), "woman"), "When Alex does pushups, she doesn't push herself up, she pushes the Earth down.");
  assert.equal(narration(gagById("g5"), "man"), "When Alex left for college, he told his dad,");
});

// Timing.

test("the narrator lands on the proof when there is room, and is done before STAR speaks", () => {
  assert.deepEqual(placeNarration({ seconds: 8, proofAt: 4, narrationSeconds: 2 }), { start: 2, end: 4, overAction: false, fits: true });
  assert.equal(placeNarration({ seconds: 8, proofAt: 1, narrationSeconds: 3 }).start, 0.3);
  assert.equal(placeNarration({ seconds: 8, proofAt: 2, narrationSeconds: 2, spokenAt: 5 }).start, 2.7);
  assert.equal(placeNarration({ seconds: 8, proofAt: 2, narrationSeconds: 4, spokenAt: 4 }).fits, false);
  const slow = checkTiming(gagById("g5"), "man", 6);
  assert.equal(blocks(slow.findings), true);
});

// Arrival arithmetic.

const moving = (n) => Array.from({ length: n }, () => ({ peak: 5, whole: 1 }));
const still = { peak: 0, whole: 0 };

test("repeated frames lower the real rate; a held scene does not", () => {
  const dup = moving(100).map((c, i) => (i % 5 === 3 ? still : c));
  assert.ok(Math.abs(analyse(dup, 30).realFps - 24) < 0.5);
  const held = [...moving(40), ...Array(20).fill(still), ...moving(40)];
  assert.equal(analyse(held, 24).repeatedFrames, 0);
});

test("a frozen end and a cut are found, and cuts are held against the brief", () => {
  const changes = [...moving(48), { peak: 90, whole: 60 }, ...moving(47), ...Array(24).fill(still)];
  const found = analyse(changes, 24);
  assert.equal(found.frozenTailSeconds, 1);
  assert.deepEqual(found.cuts, [2.04]);
  assert.equal(compareCuts([2], found.cuts).asWritten, true);
  assert.equal(compareCuts([], found.cuts).asWritten, false);
  assert.equal(compareCuts([2, 6], found.cuts).asWritten, false);
});

test("one encoder twitch does not hide a frozen end", () => {
  const twitch = { peak: 2, whole: 0.5 };
  const tail = [...Array(4).fill(still), twitch, ...Array(19).fill(still)];
  assert.equal(analyse([...moving(48), ...tail], 24).frozenTailSeconds, 1);
});

// The edit.

const cut = (over) => planEdit({ clipSeconds: 10, frozenTailSeconds: 0, beats: { by: "eye", proof: 5, reaction: 7 }, briefProofAt: 2, narrationSeconds: 2, ...over });

test("the edit trims a late setup and a frozen end, never the payoff", () => {
  assert.equal(cut().from, 3);
  assert.deepEqual(cut().beats, { setup: 0, proof: 2, reaction: 4 });
  assert.equal(cut().to, 10);
  assert.equal(cut({ frozenTailSeconds: 2 }).to, 8.6);
});

test("the edit holds the last picture for a narrator who is still talking", () => {
  const plan = cut({ narrationSeconds: 9 });
  assert.ok(plan.hold > 0);
  assert.ok(plan.seconds >= plan.voiceAt + 9);
});

test("the edit refuses beats nobody has looked at, and a narrator who would talk over STAR", () => {
  assert.throws(() => cut({ beats: { by: "suggested", proof: 5, reaction: 7 } }), /only a suggestion/);
  assert.throws(() => cut({ beats: { by: "eye", proof: 1, reaction: 7 }, narrationSeconds: 4, speechAt: 3 }), /cannot finish/);
});

// Blindness and the cold reader.

test("letters are shuffled per gag and the viewing page names no engine", () => {
  const ids = Object.keys(ENGINES);
  const orders = new Set(GAGS.map((g) => JSON.stringify(letters(g.id, ids, "s"))));
  assert.ok(orders.size > 1);
  const html = viewingPage([{ id: "g1", title: "T", shape: "16:9", proof: "p", fact: "f", clips: [{ id: "x", letter: "A", src: "clips/g1-A.mp4", beats: { setup: 0, proof: 1, reaction: 2 }, stills: {} }] }], { standIns: false });
  for (const e of Object.values(ENGINES)) assert.ok(!html.includes(e.name) && !html.includes(e.id));
});

test("a score belongs to the clip: same on a re-render, new for a new run or a replaced clip", () => {
  assert.equal(clipId("s", Buffer.from("clip")), clipId("s", Buffer.from("clip")));
  assert.notEqual(clipId("s", Buffer.from("clip")), clipId("s2", Buffer.from("clip")));
  assert.notEqual(clipId("s", Buffer.from("clip")), clipId("s", Buffer.from("retake")));
});

test("an unread prompt and a contradicted statement both stop a send; an unmentioned one warns", () => {
  assert.equal(blocks(checkReading(null)), true);
  assert.equal(blocks(checkReading({ marks: [{ statement: "s", mark: "no" }] })), true);
  assert.equal(blocks(checkReading({ marks: [{ statement: "s", mark: "absent" }] })), false);
});

test("a ceiling is never below the estimate", () => {
  for (const e of Object.values(ENGINES)) assert.ok(priceOf(e, 8).ceilingUsd >= priceOf(e, 8).estimateUsd);
});
