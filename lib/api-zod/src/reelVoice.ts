/**
 * @purpose PROTOTYPE (Issue #2235): the announcer and the captions laid over a finished Reel. How a fact's words are marked for the voice and coloured in the captions, the script the voice is sent, its phrases and their pacing, the finished voice track, and when each caption shows. Pure: marks belong to the fact's template, so they hold for any member's name.
 * @subsystem visual-pipeline
 */
import { z } from "zod";
import { CAPTION_FONT_IDS, DEFAULT_CAPTION_FONT_ID } from "./captionFonts";
import { renderTemplateWithIdentityForms, type ResolvedIdentityForms } from "./resolvedIdentityForms";

export const REEL_VOICE_ENDPOINT = "elevenlabs/tts/eleven-v4";
/** Voice 4 of the 2026-12-26 tests, chosen by David. */
export const REEL_VOICE_NAME = "Brian";
export const REEL_VOICE_USD_PER_CHARACTER = 0.08 / 1000;
const VOICE_MANNER = "[deep booming movie trailer announcer, gravelly, epic]";

export const reelMarkSchema = z.strictObject({
  /** The voice leans on it. */
  stress: z.boolean(),
  /** The wait after it. */
  pause: z.enum(["none", "short", "long"]),
  /** Orange in the captions. */
  orange: z.boolean(),
});
export type ReelMark = z.infer<typeof reelMarkSchema>;
export const reelMarksSchema = z.array(reelMarkSchema).max(200);
const NO_MARK: ReelMark = { stress: false, pause: "none", orange: false };

export const REEL_SPEED = { min: 0.7, max: 1.4, step: 0.05 } as const;
export const REEL_WAIT = { min: 0, max: 6, step: 0.1 } as const;
export const reelPacingSchema = z.strictObject({
  /** The wait before each phrase; the first one's is where the voice comes in. */
  waits: z.array(z.number().min(REEL_WAIT.min).max(REEL_WAIT.max)).max(200),
  speeds: z.array(z.number().min(REEL_SPEED.min).max(REEL_SPEED.max)).max(200),
});
export type ReelPacing = z.infer<typeof reelPacingSchema>;

export const REEL_CAPTION_SIZE = { min: 50, max: 160 } as const;
export const REEL_CAPTION_PLACE = { min: 5, max: 95 } as const;
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
export const reelCaptionsSchema = z.strictObject({
  on: z.boolean(),
  font: z.enum(CAPTION_FONT_IDS),
  /** Percent of the usual size. */
  size: z.number().min(REEL_CAPTION_SIZE.min).max(REEL_CAPTION_SIZE.max),
  /** The caption's middle, in percent down the frame. */
  y: z.number().min(REEL_CAPTION_PLACE.min).max(REEL_CAPTION_PLACE.max),
  color,
  outline: color,
  effect: z.enum(["outline", "shadow", "none"]),
  allCaps: z.boolean(),
});
export type ReelCaptions = z.infer<typeof reelCaptionsSchema>;

export const reelFinishSchema = z.strictObject({
  marks: reelMarksSchema,
  /** The reading laid over the clip. */
  readingId: z.number().int().positive().max(2_147_483_647).nullable(),
  /** Each reading's pacing, by its id. */
  pacing: z.record(z.string().regex(/^\d{1,10}$/), reelPacingSchema).refine((r) => Object.keys(r).length <= 100),
  captions: reelCaptionsSchema,
});
export type ReelFinish = z.infer<typeof reelFinishSchema>;
export const emptyReelFinish = (): ReelFinish => ({ marks: [], readingId: null, pacing: {}, captions: { on: true, font: DEFAULT_CAPTION_FONT_ID, size: 100, y: 74, color: "#ffffff", outline: "#000000", effect: "outline", allCaps: true } });

// ─── The words ──────────────────────────────────────────────────────────────

/** The template's words: a break at every space outside braces. */
function templateWords(template: string): string[] {
  return template.trim().match(/(?:\{[^{}]*\}|[^\s{}]|[{}])+/g) ?? [];
}
const split = (t: string) => t.trim().split(/\s+/).filter(Boolean);

/** Each template word as this star's line says it. A name of two words is one of them. */
export function reelLineWords(template: string, forms: ResolvedIdentityForms): string[] {
  // Counted alone, taken from the whole line: only the whole line gets "a" or "an" right.
  const whole = split(renderTemplateWithIdentityForms(template, forms));
  let at = 0;
  return templateWords(template).map((t) => { const n = split(renderTemplateWithIdentityForms(t, forms)).length; const w = whole.slice(at, at + n).join(" "); at += n; return w; });
}

export const markAt = (marks: readonly ReelMark[], i: number): ReelMark => marks[i] ?? NO_MARK;
/** `marks` with one word's changed. */
export function withMark(marks: readonly ReelMark[], i: number, change: Partial<ReelMark>): ReelMark[] {
  return Array.from({ length: Math.max(marks.length, i + 1) }, (_, k) => (k === i ? { ...markAt(marks, k), ...change } : markAt(marks, k)));
}
/** Whether the voice would read both the same. Colour is not heard. */
export function sameReading(a: readonly ReelMark[], b: readonly ReelMark[]): boolean {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (markAt(a, i).stress !== markAt(b, i).stress || markAt(a, i).pause !== markAt(b, i).pause) return false;
  return true;
}

/** A stressed word as it is written for the voice: capitals, and an ending it can land on. */
function stressed(word: string, last: boolean, waits: boolean): string {
  const loud = word.toUpperCase();
  if (last) return `${loud.replace(/[.,;:]+$/, "")}${/[!?]["”’']?$/.test(loud) ? "" : "!"}`;
  return waits ? `${loud.replace(/[,;:]+$/, "")}${/[.!?]["”’']?$/.test(loud) ? "" : "."}` : loud;
}

export interface ReelScript { /** What the voice is sent. */ text: string; /** The words it speaks, in order, and which template word each belongs to. */ spoken: Array<{ text: string; of: number }> }

export function reelScript(words: readonly string[], marks: readonly ReelMark[]): ReelScript {
  const spoken: ReelScript["spoken"] = [];
  const parts = [VOICE_MANNER];
  let fresh = false;
  words.forEach((w, i) => {
    const m = markAt(marks, i);
    const last = i === words.length - 1;
    // Square brackets are orders to the voice, so none may come from the words.
    const clean = w.replace(/[[\]]/g, "");
    const waits = m.pause === "long";
    const said = m.stress ? stressed(clean, last, waits) : fresh ? clean.charAt(0).toUpperCase() + clean.slice(1) : clean;
    fresh = m.stress && waits;
    // The captions show the fact's own word, not how it was written for the voice.
    for (const text of split(clean)) spoken.push({ text, of: i });
    if (m.stress) parts.push(last ? "[booming, strong emphasis]" : "[strong emphasis]");
    parts.push(said);
    if (m.pause !== "none" && !last) parts.push(m.pause === "long" ? "[long pause]" : "[pause]");
  });
  return { text: parts.join(" "), spoken };
}
export const reelReadingPriceUsd = (script: string): number => script.length * REEL_VOICE_USD_PER_CHARACTER;

/** One spoken word and its seconds in the reading. */
export interface ReelSpokenWord { text: string; of: number; from: number; to: number }
interface Timed { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }

/** When each word was spoken, from the voice's own letter times; null when they do not match what was sent. */
export function reelSpokenWords(timestamps: unknown, spoken: ReelScript["spoken"]): ReelSpokenWord[] | null {
  if (!Array.isArray(timestamps)) return null;
  const out: Array<{ text: string; from: number; to: number }> = [];
  let depth = 0;
  let open = false;
  for (const seg of timestamps as Array<Partial<Timed> | null>) {
    const { characters: c, character_start_times_seconds: s, character_end_times_seconds: e } = seg ?? {};
    if (!Array.isArray(c) || !Array.isArray(s) || !Array.isArray(e)) return null;
    for (let i = 0; i < c.length; i++) {
      const ch = c[i]!;
      if (ch === "[") { depth++; open = false; continue; }
      if (ch === "]") { depth = Math.max(0, depth - 1); continue; }
      if (depth) continue;
      if (!ch.trim()) { open = false; continue; }
      if (!Number.isFinite(s[i]) || !Number.isFinite(e[i])) return null;
      if (open) { const w = out[out.length - 1]!; w.text += ch; w.to = e[i]!; } else { out.push({ text: ch, from: s[i]!, to: e[i]! }); open = true; }
    }
  }
  return out.length === spoken.length ? out.map((w, i) => ({ ...spoken[i]!, from: w.from, to: w.to })) : null;
}

// ─── Phrases and pacing ─────────────────────────────────────────────────────

export interface ReelPhrase { words: ReelSpokenWord[]; from: number; to: number; /** Nothing but stressed words. */ loud: boolean }

/** The reading in the pieces that can be moved: a stressed word stands alone, and a pause or a stop ends one. */
export function reelPhrases(words: readonly ReelSpokenWord[], marks: readonly ReelMark[]): ReelPhrase[] {
  const out: ReelPhrase[] = [];
  let ended = true;
  words.forEach((w, i) => {
    const m = markAt(marks, w.of);
    const before = out[out.length - 1];
    if (ended || !before || before.loud !== m.stress) out.push({ words: [w], from: w.from, to: w.to, loud: m.stress });
    else { before.words.push(w); before.to = w.to; }
    const endsWord = words[i + 1]?.of !== w.of;
    ended = endsWord && (m.pause !== "none" || /[.,;:!?…—]["”’')]*$/.test(w.text));
  });
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, n));
/** As the voice read it, coming in after half a second. */
export function naturalPacing(phrases: readonly ReelPhrase[]): ReelPacing {
  return { waits: phrases.map((p, i) => (i === 0 ? 0.5 : round(clamp(p.from - phrases[i - 1]!.to, REEL_WAIT)))), speeds: phrases.map(() => 1) };
}
/** The pacing saved for a reading, where it still fits it. */
export const pacingFor = (phrases: readonly ReelPhrase[], saved: ReelPacing | undefined): ReelPacing =>
  (saved && saved.waits.length === phrases.length && saved.speeds.length === phrases.length ? saved : naturalPacing(phrases));

export interface ReelPlaced extends ReelPhrase { at: number; end: number; speed: number }
/** Where each phrase lands on the clip. */
export function placePhrases(phrases: readonly ReelPhrase[], pacing: ReelPacing): ReelPlaced[] {
  let at = 0;
  return phrases.map((p, i) => {
    at += pacing.waits[i]!;
    const speed = pacing.speeds[i]!;
    const placed = { ...p, at, end: at + (p.to - p.from) / speed, speed };
    at = placed.end;
    return placed;
  });
}

// ─── Captions ───────────────────────────────────────────────────────────────

export interface ReelCue { from: number; to: number; big: boolean; words: Array<{ text: string; orange: boolean }> }
const CUE_WORDS = 5;
const CUE_LINGER = 0.5;

/** What is on screen and when, from the words as they land. */
export function reelCues(placed: readonly ReelPlaced[], marks: readonly ReelMark[]): ReelCue[] {
  const cues = placed.flatMap((p) => {
    const at = (t: number) => p.at + (t - p.from) / p.speed;
    // An even split, so no word is left on a line of its own.
    const parts = Math.ceil(p.words.length / CUE_WORDS);
    return Array.from({ length: parts }, (_, k): ReelCue => {
      const some = p.words.slice(Math.round((k * p.words.length) / parts), Math.round(((k + 1) * p.words.length) / parts));
      return {
        from: at(some[0]!.from), to: at(some[some.length - 1]!.to) + CUE_LINGER, big: p.loud && p.words.length <= 2,
        words: some.map((w) => ({ text: w.text, orange: markAt(marks, w.of).orange })),
      };
    });
  });
  return cues.map((c, i) => {
    const last = c.words[c.words.length - 1]!;
    const words = c.big ? [...c.words.slice(0, -1), { ...last, text: last.text.replace(/[.,;:]+$/, "") }] : c.words;
    return { ...c, words, to: Math.min(c.to, cues[i + 1]?.from ?? Infinity) };
  });
}
export const cueAt = (cues: readonly ReelCue[], t: number): ReelCue | null => cues.find((c) => t >= c.from && t < c.to) ?? null;

// ─── The voice track ────────────────────────────────────────────────────────

/** The quietest moment between two times: where a cut is not heard. */
function quietest(a: Float32Array, rate: number, from: number, to: number): number {
  const size = Math.round(rate * 0.02);
  const start = Math.max(0, Math.round(from * rate));
  const stop = Math.min(a.length - size, Math.round(to * rate));
  let best = Math.min(a.length, start + (size >> 1));
  let least = Infinity;
  for (let i = start; i <= stop; i += size >> 1) {
    let sum = 0;
    for (let k = i; k < i + size; k++) sum += a[k]! * a[k]!;
    if (sum < least) { least = sum; best = i + (size >> 1); }
  }
  return best;
}

/** The same voice, faster or slower, at the same pitch: overlapping slices, each laid where it best continues the last. */
export function changeSpeed(a: Float32Array, rate: number, speed: number): Float32Array {
  if (Math.abs(speed - 1) < 0.01 || a.length < rate * 0.1) return a;
  const size = Math.round(rate * 0.02) * 2;
  const hop = size / 2;
  const reach = Math.round(rate * 0.012);
  const out = new Float32Array(Math.ceil(a.length / speed) + size);
  const window = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const read = (i: number) => a[i] ?? 0;
  let last = 0;
  for (let k = 0; k * hop < a.length / speed; k++) {
    let from = Math.round(k * hop * speed);
    if (k > 0) {
      const wanted = last + hop;
      let best = -Infinity;
      let at = from;
      const score = (i: number) => { let s = 0, e = 1e-9; for (let n = 0; n < hop; n += 4) { const x = read(i + n); s += x * read(wanted + n); e += x * x; } return s / Math.sqrt(e); };
      for (let i = from - reach; i <= from + reach; i += 4) { const s = score(i); if (s > best) { best = s; at = i; } }
      const near = at;
      for (let i = near - 3; i <= near + 3; i++) { const s = score(i); if (s > best) { best = s; at = i; } }
      from = at;
    }
    // The first slice has nothing before it to fade over.
    for (let n = 0; n < size; n++) out[k * hop + n]! += read(from + n) * (k === 0 && n < hop ? 1 : window[n]!);
    last = from;
  }
  return out.subarray(0, Math.ceil(a.length / speed));
}

const TRACK_PEAK = 0.9;
/** The reading cut into its phrases, each at its speed and in its place. */
export function buildVoiceTrack(a: Float32Array, rate: number, placed: readonly ReelPlaced[]): Float32Array {
  if (!placed.length) return new Float32Array(0);
  const cuts = placed.map((p, i) => (i === 0 ? Math.max(0, Math.round((p.from - 0.08) * rate)) : quietest(a, rate, placed[i - 1]!.to - 0.06, p.from + 0.02)));
  cuts.push(a.length);
  const end = placed[placed.length - 1]!.end + 0.6;
  const out = new Float32Array(Math.ceil(end * rate));
  const fade = Math.round(rate * 0.008);
  placed.forEach((p, i) => {
    // A long silence after a phrase is the wait's to give, not the reading's.
    const stop = Math.min(cuts[i + 1]!, Math.round((p.to + 0.35) * rate));
    const piece = Float32Array.from(changeSpeed(a.subarray(cuts[i]!, Math.max(cuts[i]!, stop)), rate, p.speed));
    for (let n = 0; n < Math.min(fade, piece.length); n++) { piece[n]! *= n / fade; piece[piece.length - 1 - n]! *= n / fade; }
    const lead = (p.from * rate - cuts[i]!) / p.speed;
    const at = Math.round(p.at * rate - lead);
    for (let n = Math.max(0, -at); n < piece.length && at + n < out.length; n++) out[at + n]! += piece[n]!;
  });
  let peak = 0;
  for (const x of out) peak = Math.max(peak, Math.abs(x));
  if (peak > 0) for (let n = 0; n < out.length; n++) out[n]! *= TRACK_PEAK / peak;
  return out;
}

/** When the clip's own sound steps back for the voice. Short gaps stay quiet, so it does not pump. */
export function quietSpans(placed: readonly ReelPlaced[]): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  for (const p of placed) {
    const last = out[out.length - 1];
    if (last && p.at - last.to < 0.6) last.to = p.end; else out.push({ from: p.at, to: p.end });
  }
  return out;
}

// ─── What the page and the server say to each other ─────────────────────────

export interface ReelReadingView {
  id: number;
  gagId: number;
  marks: ReelMark[];
  text: string;
  status: "asking" | "done" | "failed";
  error: string | null;
  words: ReelSpokenWord[];
  createdAt: string;
}
