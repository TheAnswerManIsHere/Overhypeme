#!/usr/bin/env node
/**
 * The Overhype Reel bake-off harness (Issue #2235). See README.md.
 *
 *   check                         timing, prompt and cold-reading checks, with cost
 *   reader <out.json>             the package for a cold reader (prompts not yet read)
 *   marker <accounts.json> <out>  the package for the marker
 *   readings <accounts> <marks>   keep the readings
 *   send <clip> [--reason "…"]    hold the money and print the request (needs go.json)
 *   settle <take> <state> [--id …] [--billed …] [--note "…"]   (same state again adds a late bill)
 *   arrive <clip> <file>          measure a clip and make its contact sheet
 *   edit <clip> <file> <voice.wav> <beats.json>
 *   page <clips dir> <new dir>    the blind viewing page from real clips (below)
 *   compare <clips dir> <new dir> the tuned clips beside the first ones, named, not blind
 *   dry-run <dir>                 the whole path on stand-in clips; nothing is paid
 *
 * `page` reads, from one folder, `<clip>.mp4` as it arrived, `voice-<gag>.mp3`,
 * and `beats.json`: { "<clip>": { "by": "eye", "proof": 2.4, "reaction": 6.1 } }.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { BUDGET_USD, COMPARE, PLANNED, ROUND_ONE, prepare, totalOf } from "./plan.mjs";
import { blocks } from "./checks.mjs";
import { committedUsd, hold, readLedger, settle } from "./ledger.mjs";
import { markerPackage, readerPackage, saveReadings } from "./coldread.mjs";
import { arrive, contactSheet, readJson, soundSeconds } from "./arrive.mjs";
import { planEdit, renderEdit, stills } from "./edit.mjs";
import { clipId, letters, reportPage, viewingPage } from "./page.mjs";
import { FAULTS, checkMeasured, makeStandIn, standInVoice } from "./standin.mjs";
import { narration } from "./gags.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const READINGS = join(HERE, "readings");
const LEDGER = join(HERE, "ledger.jsonl");
const GO = join(HERE, "go.json");
const now = () => new Date().toISOString();
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const usd = (n) => `$${n.toFixed(2)}`;

const planned = () => PLANNED.map((item) => prepare(item, { readingsDir: READINGS }));
function clipById(id) {
  const clip = planned().find((c) => c.clip === id);
  if (!clip) throw new Error(`"${id}" is not in the plan`);
  return clip;
}
const oncePerPrompt = (clips) => [...new Map(clips.map((c) => [c.hash, c])).values()];

/** `go.json` holds David's own words. Until he has said go, no clip can be sent. */
function approval() {
  const go = readJson(GO);
  return go.words && go.date ? go : null;
}

function check() {
  const clips = planned();
  for (const c of clips) {
    const errors = c.checks.filter((f) => f.level === "error");
    const warns = c.checks.filter((f) => f.level === "warn");
    console.log(`${errors.length ? "✗" : "✓"} ${c.clip.padEnd(18)} ${usd(c.price.estimateUsd)}  prompt ${c.request.promptHash}  ${warns.length} warning(s)`);
    for (const e of errors) console.log(`    error: ${e.text}`);
    for (const w of warns) console.log(`    warn:  ${w.text}`);
  }
  console.log(`\n${clips.length} clips, about ${usd(totalOf(clips, "estimateUsd"))}, at most ${usd(totalOf(clips, "ceilingUsd"))} of ${usd(BUDGET_USD)}. Ledger: ${usd(committedUsd(readLedger(LEDGER)))} committed.`);
  if (clips.some((c) => blocks(c.checks))) process.exitCode = 1;
}

function editClip(clip, file, voiceFile, voiceSeconds, beats, out, found = arrive(file, clip.gag)) {
  const { brief } = clip.gag;
  const plan = planEdit({
    clipSeconds: found.seconds,
    frozenTailSeconds: found.frozenTailSeconds,
    beats,
    briefProofAt: brief.beats.find((b) => b.role === "proof").at[0],
    narrationSeconds: voiceSeconds,
    speechAt: brief.speech.length ? beats.speech : null,
  });
  renderEdit({ clip: file, narration: voiceFile, plan, shape: brief.shape, hasSound: found.hasSound, out });
  return plan;
}

/** One real clip, edited for the viewing page. Runs in its own process. */
function viewClip(jobFile) {
  const { id, file, voice, beats, out, stillBase, secret } = readJson(jobFile);
  const plan = editClip(clipById(id), file, voice, soundSeconds(voice), beats, out);
  stills({ video: out, plan, outFor: (beat) => `${stillBase}-${beat}.jpg` });
  writeJson(`${jobFile}.done`, { id: clipId(secret, readFileSync(file)), beats: plan.beats });
}

/**
 * A page from clips that were paid for. Blind, the clips are lettered and the key
 * goes beside the page's folder, never in it. Not blind, `labelOf` names them.
 */
async function buildPage(from, dir, items, labelOf = null) {
  if (existsSync(dir)) throw new Error(`${dir} already exists; give a new folder`);
  const beats = readJson(join(from, "beats.json"));
  const here = items.map((item) => ({ ...prepare(item, { readingsDir: READINGS }), item })).filter((c) => existsSync(join(from, `${c.clip}.mp4`)));
  const unmarked = here.filter((c) => !beats[c.clip]).map((c) => c.clip);
  if (unmarked.length) throw new Error(`no beats marked for ${unmarked.join(", ")}`);
  const view = join(dir, "viewing");
  const work = join(dir, "work");
  for (const d of [join(view, "clips"), work]) mkdirSync(d, { recursive: true });
  const secret = randomBytes(8).toString("hex");
  const key = {};
  const jobs = [];
  const gags = [...new Set(here.map((c) => c.gag.id))].map((id) => {
    const mine = here.filter((c) => c.gag.id === id);
    const { gag } = mine[0];
    const label = labelOf ? null : letters(id, mine.map((c) => c.engine.id), secret);
    const clips = mine.map((c) => {
      const letter = labelOf ? labelOf(c.item) : label[c.engine.id];
      const name = labelOf ? c.clip : `${id}-${letter}`;
      key[name] = c.engine.name;
      const job = join(work, `${c.clip}.json`);
      writeJson(job, { id: c.clip, file: join(from, `${c.clip}.mp4`), voice: join(from, `voice-${gag.id.replace(/[ab]$/, "")}.mp3`), beats: beats[c.clip], out: join(view, "clips", `${name}.mp4`), stillBase: join(view, "clips", name), secret });
      jobs.push(job);
      return { job, letter, ...(labelOf ? { prompt: c.request.input.prompt } : {}), src: `clips/${name}.mp4`, stills: Object.fromEntries(["setup", "proof", "reaction"].map((b) => [b, `clips/${name}-${b}.jpg`])) };
    });
    const words = mine[0].timing.voice.words;
    return {
      id: gag.id, title: gag.card.title, shape: gag.brief.shape, proof: gag.card.proof,
      fact: gag.brief.speech.length ? `${words} “${gag.brief.speech[0].line}”` : words,
      clips: labelOf ? clips : clips.sort((a, b) => a.letter.localeCompare(b.letter)),
    };
  });
  await inParallel("view-clip", jobs);
  for (const gag of gags) gag.clips = gag.clips.map(({ job, ...clip }) => ({ ...clip, ...readJson(`${job}.done`) }));
  writeFileSync(join(view, "index.html"), viewingPage(gags, { standIns: false, blind: !labelOf }));
  if (!labelOf) writeJson(join(dir, "key.json"), { secret, key });
  rmSync(work, { recursive: true });
  console.log(`${jobs.length} clips on ${join(view, "index.html")}${labelOf ? "" : `; the key is ${join(dir, "key.json")}`}`);
}

/** One stand-in clip, start to finish: made, measured against its known fault, edited. Runs in its own process. */
function standInClip(jobFile) {
  const { item, label, voice, file, out, stillBase, sheet, secret } = readJson(jobFile);
  const c = prepare(item, { readingsDir: READINGS });
  const truth = makeStandIn({ gag: c.gag, engineId: c.engine.id, label, out: file });
  const found = arrive(file, c.gag);
  const wrong = checkMeasured(c.engine.id, c.gag, found);
  if (wrong.length) throw new Error(`${c.clip}: ${wrong.join("; ")}`);
  const beats = { by: "eye", proof: truth.proofAt, reaction: truth.reactionAt, speech: truth.speechAt };
  const plan = editClip(c, file, voice.file, voice.seconds, beats, out, found);
  stills({ video: out, plan, outFor: (beat) => `${stillBase}-${beat}.jpg` });
  if (sheet) contactSheet(file, sheet, found.seconds);
  writeJson(`${jobFile}.done`, { id: clipId(secret, readFileSync(file)), beats: plan.beats });
}

/** Several clips at once, one process each; the first failure stops the run. */
async function inParallel(command, jobFiles) {
  const queue = [...jobFiles];
  const lane = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      await promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), command, job])
        .catch((err) => { queue.length = 0; throw new Error(err.stderr.trim() || err.message); });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 1) }, lane));
}

async function dryRun(dir) {
  if (existsSync(dir)) throw new Error(`${dir} already exists; give a new folder`);
  const view = join(dir, "viewing");
  const work = join(dir, "work");
  for (const d of [join(view, "clips"), work]) mkdirSync(d, { recursive: true });
  const ledger = join(dir, "dry-ledger.jsonl");
  const secret = randomBytes(8).toString("hex");
  const proofs = [];

  // Voices first: the timing check then uses the voice's real length.
  const voices = {};
  for (const item of ROUND_ONE) {
    if (voices[item.gag]) continue;
    const c = prepare(item, { readingsDir: READINGS });
    const file = join(work, `${item.gag}.wav`);
    voices[item.gag] = { file, seconds: standInVoice(narration(c.gag, c.star), file) };
  }
  const clips = ROUND_ONE.map((item) => prepare(item, { readingsDir: READINGS, narrationSeconds: voices[item.gag].seconds }));

  let refused = 0;
  const key = {};
  const pages = new Map();
  const jobs = [];
  for (const [i, c] of clips.entries()) {
    const base = { file: ledger, clip: c.clip, request: c.request, price: c.price, budgetUsd: BUDGET_USD, checks: c.checks, go: "dry run" };
    const take = hold({ ...base, now: now() }).take;
    refused += refusal(() => hold({ ...base, reason: "test", now: now() }), /read its status/);
    settle({ file: ledger, take, state: "sent", requestId: `dry-${c.clip}`, now: now() });
    if (!FAULTS[c.engine.id]) {
      settle({ file: ledger, take, state: "failed", billedUsd: 0, note: "dry run: refused for a real face", now: now() });
      continue;
    }
    settle({ file: ledger, take, state: "done", billedUsd: c.price.estimateUsd, now: now() });

    const page = pages.get(c.gag.id) ?? { gag: c.gag, words: c.timing.voice.words, clips: [] };
    pages.set(c.gag.id, page);
    const label = letters(c.gag.id, clips.filter((x) => x.gag.id === c.gag.id && FAULTS[x.engine.id]).map((x) => x.engine.id), secret)[c.engine.id];
    const name = `${c.gag.id}-${label}`;
    key[name] = c.engine.name;
    const job = join(work, `${c.clip}.json`);
    writeJson(job, { item: ROUND_ONE[i], label, voice: voices[c.gag.id], file: join(work, `${c.clip}.mp4`), out: join(view, "clips", `${name}.mp4`), stillBase: join(view, "clips", name), sheet: jobs.length === 0 ? join(dir, "contact-sheet.png") : null, secret });
    jobs.push(job);
    page.clips.push({ letter: label, job, src: `clips/${name}.mp4`, stills: Object.fromEntries(["setup", "proof", "reaction"].map((b) => [b, `clips/${name}-${b}.jpg`])) });
  }
  await inParallel("stand-in", jobs);
  for (const page of pages.values()) page.clips = page.clips.map(({ job, ...clip }) => ({ ...clip, ...readJson(`${job}.done`) }));
  const measured = jobs.length;
  const withoutGo = refusal(() => hold({ file: ledger, clip: "test", request: clips[0].request, price: clips[0].price, budgetUsd: BUDGET_USD, checks: [], go: null, now: now() }), /has not said go/);

  proofs.push(`${measured} stand-in clips were measured, and every fault put in was found: ${Object.values(FAULTS).filter((f) => f.says !== "nothing").map((f) => f.says).join("; ")}.`);
  proofs.push(`A second send of a clip still waiting for its answer was refused ${refused} times out of ${clips.length}.`);
  if (withoutGo) proofs.push("A send without your go was refused.");
  proofs.push(`One refusal was recorded as failed and not billed, and was not sent again.`);
  proofs.push(`The practice ledger ends at ${usd(committedUsd(readLedger(ledger)))}. The real ledger holds ${usd(committedUsd(readLedger(LEDGER)))}.`);

  const gags = [...pages.values()].map((p) => ({
    id: p.gag.id, title: p.gag.card.title, shape: p.gag.brief.shape, proof: p.gag.card.proof,
    fact: p.gag.brief.speech.length ? `${p.words} “${p.gag.brief.speech[0].line}”` : p.words,
    clips: p.clips.sort((a, b) => a.letter.localeCompare(b.letter)),
  }));
  writeFileSync(join(view, "index.html"), viewingPage(gags, { standIns: true }));
  const engines = [...new Set(clips.map((c) => c.engine))].map((e) => {
    const mine = clips.filter((c) => c.engine === e);
    return { name: e.name, clips: mine.length, usd: totalOf(mine, "estimateUsd") };
  }).sort((a, b) => b.usd - a.usd);
  mkdirSync(join(dir, "report"));
  writeFileSync(join(dir, "report", "index.html"), reportPage({
    gags: [...pages.values()].map((p) => p.gag), clips, engines, budget: BUDGET_USD,
    estimate: totalOf(clips, "estimateUsd"), ceiling: totalOf(clips, "ceilingUsd"), proofs,
  }));
  writeJson(join(dir, "key.json"), { secret, key });
  rmSync(work, { recursive: true });
  for (const p of proofs) console.log(`✓ ${p}`);
  console.log(`Pages: ${join(view, "index.html")} and ${join(dir, "report", "index.html")}`);
}

/** Counts a refusal, and stops the run if the thing was allowed or refused for another reason. */
function refusal(attempt, why) {
  try { attempt(); } catch (err) {
    if (why.test(err.message)) return 1;
    throw err;
  }
  throw new Error(`something was allowed that should have been refused (${why})`);
}

const { values: opts, positionals: [command, ...args] } = parseArgs({
  allowPositionals: true,
  options: { reason: { type: "string" }, id: { type: "string" }, billed: { type: "string" }, note: { type: "string" } },
});

const COMMANDS = {
  check,
  reader(out) {
    const unread = oncePerPrompt(planned()).filter((c) => !c.reading);
    writeJson(out, readerPackage(unread));
    console.log(`${unread.length} prompts to read`);
  },
  marker(accounts, out) {
    writeJson(out, markerPackage(oncePerPrompt(planned()).filter((c) => !c.reading), readJson(accounts)));
  },
  readings(accounts, marks) {
    const given = readJson(accounts);
    const items = oncePerPrompt(planned()).filter((c) => given[c.hash]);
    saveReadings(READINGS, items, given, readJson(marks));
    console.log(`kept ${items.length} readings`);
  },
  send(id) {
    const c = clipById(id);
    const entry = hold({ file: LEDGER, clip: c.clip, request: c.request, price: c.price, budgetUsd: BUDGET_USD, checks: c.checks, go: approval(), reason: opts.reason, now: now() });
    console.log(JSON.stringify({ take: entry.take, endpoint_id: c.request.endpoint, input: c.request.input }, null, 2));
  },
  settle(take, state) {
    const billedUsd = opts.billed === undefined ? undefined : Number(opts.billed);
    if (billedUsd !== undefined && !(billedUsd >= 0)) throw new Error("--billed must be a number of dollars");
    console.log(JSON.stringify(settle({ file: LEDGER, take, state, now: now(), requestId: opts.id, billedUsd, note: opts.note })));
  },
  arrive(id, file) {
    const c = clipById(id);
    const found = arrive(file, c.gag);
    contactSheet(file, `${file}.sheet.png`, found.seconds);
    writeJson(`${file}.arrival.json`, found);
    console.log(JSON.stringify(found, null, 2));
  },
  edit(id, file, voice, beats) {
    const c = clipById(id);
    const seconds = soundSeconds(voice);
    console.log(JSON.stringify(editClip(c, file, voice, seconds, readJson(beats), `${file}.edit.mp4`), null, 2));
  },
  "dry-run"(dir) { return dryRun(resolve(dir)); },
  "stand-in"(job) { standInClip(job); },
  page(from, dir) { return buildPage(resolve(from), resolve(dir), ROUND_ONE); },
  compare(from, dir) { return buildPage(resolve(from), resolve(dir), COMPARE, (item) => item.label); },
  "view-clip"(job) { viewClip(job); },
};

try {
  const wanted = COMMANDS[command];
  if (!wanted) throw new Error(`commands: ${Object.keys(COMMANDS).join(", ")}`);
  if (args.length < wanted.length) throw new Error(`${command} needs ${wanted.length} argument(s)`);
  await wanted(...args);
} catch (err) {
  console.error(`✗ ${err.message}`);
  process.exitCode = 1;
}
