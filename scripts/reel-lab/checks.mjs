/**
 * The checks that run before any money is spent: does the timing work, and is
 * the prompt one the engine can follow. An `error` blocks the send; a `warn` is
 * a known risk to read beside the clip.
 *
 * What a pass does not show: that the prompt says what the gag means. That is
 * the cold reader's job (`coldread.mjs`).
 */
import { narration } from "./gags.mjs";
import { shotsOf } from "./compile.mjs";

export const WORDS_PER_SECOND = 2.5;
export const NARRATION_LEAD = 0.3;
export const HANDOVER = 0.3;
const MIN_PROOF = 1.5;
const MIN_REACTION = 1.5;

const wordCount = (t) => t.trim().split(/\s+/).filter(Boolean).length;
const round = (n) => Math.round(n * 100) / 100;
export const speechSeconds = (line) => wordCount(line) / WORDS_PER_SECOND;

/**
 * Where the narrator goes. The line ends as the proof lands when there is room
 * before it, and otherwise starts at once and runs over the action. A narrator
 * who hands over to STAR has to be finished first. `spokenAt` is where STAR's
 * line starts, from the brief before a clip exists and from the clip after.
 */
export function placeNarration({ seconds, proofAt, narrationSeconds, spokenAt = null }) {
  const limit = spokenAt === null ? proofAt : spokenAt - HANDOVER;
  const start = Math.max(NARRATION_LEAD, limit - narrationSeconds);
  const end = start + narrationSeconds;
  return {
    start: round(start),
    end: round(end),
    overAction: end > proofAt + 1e-6,
    fits: end <= seconds + 1e-6 && (spokenAt === null || end <= spokenAt - HANDOVER + 1e-6),
  };
}

export function checkTiming(gag, star, narrationSeconds = null) {
  const { brief } = gag;
  const out = [];
  const add = (level, text) => out.push({ level, text });
  let at = 0;
  for (const beat of brief.beats) {
    if (Math.abs(beat.at[0] - at) > 1e-6) add("error", `the ${beat.role} beat starts at ${beat.at[0]} s but the one before ends at ${at} s`);
    at = beat.at[1];
  }
  if (Math.abs(at - brief.seconds) > 1e-6) add("error", `the beats end at ${at} s and the reel is ${brief.seconds} s`);
  for (const role of ["setup", "proof", "reaction"]) {
    const n = brief.beats.filter((b) => b.role === role).length;
    if (n !== 1) add("error", `there must be one ${role} beat, and there are ${n}`);
  }
  if (out.length) return { findings: out, voice: null };

  const span = (role) => { const b = brief.beats.find((x) => x.role === role); return b.at[1] - b.at[0]; };
  if (span("proof") < MIN_PROOF) add("error", `the proof shot is ${span("proof")} s; under ${MIN_PROOF} s it does not read`);
  if (span("reaction") < MIN_REACTION) add("error", `the reaction is ${span("reaction")} s; under ${MIN_REACTION} s it does not read`);

  for (const sp of brief.speech) {
    const beat = brief.beats.find((b) => b.role === sp.role);
    const end = sp.from + speechSeconds(sp.line);
    if (sp.from < beat.at[0] || end > beat.at[1] + 1e-6) add("error", `STAR's line runs ${sp.from} to ${round(end)} s, outside its beat (${beat.at.join(" to ")} s)`);
  }

  const words = narration(gag, star);
  const length = narrationSeconds ?? wordCount(words) / WORDS_PER_SECOND;
  const voice = placeNarration({
    seconds: brief.seconds,
    proofAt: brief.beats.find((b) => b.role === "proof").at[0],
    narrationSeconds: length,
    spokenAt: brief.speech[0]?.from ?? null,
  });
  if (!voice.fits) add("error", `the narration is ${round(length)} s and does not fit${brief.speech.length ? " before STAR's line" : ""}`);
  else if (voice.overAction && !brief.speech.length) add("warn", `the narrator is still talking when the proof shot starts (${voice.end} s)`);
  return { findings: out, voice: { ...voice, words, seconds: round(length), measured: narrationSeconds !== null } };
}

const CHANGE_VERBS = /\b(becomes?|transforms?|morphs?|turns? into|shifts? into|resolves? into)\b/i;
const NAMED_FEELINGS = /\b(happy|happily|sad|sadly|angry|angrily|scared|relieved|shocked|amazed|embarrassed|defeated|confused|proud|proudly)\b/i;
const VAGUE = /\b(medium speed|moderately|somewhat|slightly|kind of|sort of|a bit)\b/i;
const COURTESY = /\b(cinematic masterpiece|8k|award[- ]winning|stunning|epic)\b/i;

/** Read the compiled prompt the way a careful editor would. */
export function lintPrompt(gag, engine, request) {
  const { brief } = gag;
  const { prompt } = request.input;
  const out = [];
  const add = (level, text) => out.push({ level, text });
  const seconds = brief.seconds;

  if (seconds < engine.seconds.min || seconds > engine.seconds.max) add("error", `${engine.name} makes ${engine.seconds.min} to ${engine.seconds.max} s and this reel is ${seconds} s`);
  if (engine.promptMax && prompt.length > engine.promptMax) add("error", `the prompt is ${prompt.length} characters and ${engine.name} takes ${engine.promptMax}`);
  if (/\bSTAR\b|\{\w+\}|undefined|NaN/.test(prompt)) add("error", "a placeholder was left in the prompt");
  if (!prompt.includes(engine.ref)) add("error", `the photo is never named as ${engine.ref}`);
  if (/@Image1/.test(prompt) && engine.ref !== "@Image1") add("error", "the photo is named in another engine's way");

  const quoted = [...prompt.matchAll(/"([^"]+)"|<d>\[English\] ([^<]+)<\/d>/g)].map((m) => m[1] ?? m[2]);
  const lines = brief.speech.map((s) => s.line);
  if (quoted.join("|") !== lines.join("|")) add("error", `the spoken words are [${quoted.join("; ")}] and the brief has [${lines.join("; ")}]`);

  for (const c of brief.counts) {
    if (!new RegExp(`\\b${c.word}\\b`, "i").test(prompt)) add("error", `the count "${c.word} ${c.of}" is missing`);
  }
  for (const [re, why] of [
    [CHANGE_VERBS, "asks for one thing to turn into another, which engines blend"],
    [NAMED_FEELINGS, "names a feeling; say what the camera would see"],
    [VAGUE, "is a middling word, which engines average"],
    [COURTESY, "is praise, not direction"],
  ]) {
    const hit = prompt.match(re);
    if (hit) add("warn", `"${hit[0]}" ${why}`);
  }

  const shots = shotsOf(brief);
  for (const shot of shots) {
    if (shot.end - shot.start < 2) add("warn", `a shot lasts ${round(shot.end - shot.start)} s; under 2 s it may not read`);
  }
  if (engine.layout === "h3") {
    const most = seconds <= 7 ? 2 : seconds <= 13 ? 3 : 4;
    if (shots.length > most) add("error", `${shots.length} shots in ${seconds} s; ${engine.name} takes at most ${most}`);
    for (const shot of shots) if ((shot.start * 2) % 1) add("error", `a cut at ${shot.start} s is off ${engine.name}'s half-second grid`);
  }
  for (const [kind, text] of Object.entries(engine.traps)) {
    if (brief.classes.includes(kind) || kind === "real-face") add("warn", `known trap (${kind}): ${text}`);
  }
  return out;
}

export const blocks = (findings) => findings.some((f) => f.level === "error");
