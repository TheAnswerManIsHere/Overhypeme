/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_REEL_PROMPT_BUILDER.md): an Overhype Reel's direction in parts (setup, outfit, turned up, three beats, sound, length and pace, shape), and the rules that turn it into the prompt Muse Video 2 is sent, its timing, its price and its plain warnings. Pure: the page and the server run the same code, so what is shown is what is sent.
 * @subsystem visual-pipeline
 *
 * The same direction always gives the same prompt, and no AI rewrites it.
 * The rules carry what the engine bake-off taught (scripts/reel-lab/README.md).
 */
import { z } from "zod";
import type { ReelFinish } from "./reelVoice";

export const REEL_SECONDS_MIN = 4;
export const REEL_SECONDS_MAX = 30;
/** What fal gives the app's own account for this engine, read with the app's key on 2026-12-25. */
export const REEL_USD_PER_SECOND = 0.04;
export const REEL_ENDPOINT = "meta/muse-video-2/reference-to-video";
/** The one quality the engine makes. */
export const REEL_RESOLUTION = "720p";
/** The engine's own limit on a prompt's length. */
export const REEL_PROMPT_MAX = 32_000;

const words = (max: number) => z.string().max(max);

export const reelStarSchema = z.enum(["male", "female", "nonhuman_animal"]);
export type ReelStar = z.infer<typeof reelStarSchema>;
export const reelPaceSchema = z.enum(["quick", "steady", "linger"]);
export type ReelPace = z.infer<typeof reelPaceSchema>;
export const reelShapeSchema = z.enum(["wide", "tall"]);

export const REEL_CHARACTERS_MAX = 6;
export const reelCharacterSchema = z.strictObject({
  who: words(120),
  does: words(800),
  /** The words spoken, without quotation marks; empty when silent. */
  says: words(300),
  /** How they are spoken, accent included. */
  voice: words(160),
});
export type ReelCharacter = z.infer<typeof reelCharacterSchema>;

export const reelBeatSchema = z.strictObject({
  happens: words(1200),
  characters: z.array(reelCharacterSchema).max(REEL_CHARACTERS_MAX),
  camera: words(600),
  /** True when this beat cuts to a new shot; the first beat never does. */
  cut: z.boolean(),
  pace: reelPaceSchema,
});
export type ReelBeat = z.infer<typeof reelBeatSchema>;

export const reelSetupSchema = z.strictObject({ place: words(400), time: words(160), weather: words(160), look: words(300), others: words(600) });
export type ReelSetup = z.infer<typeof reelSetupSchema>;

export const reelDirectionSchema = z.strictObject({
  setup: reelSetupSchema,
  outfit: z.strictObject({
    /** One of the outfits designed for pictures (#2281); null for `words`. */
    id: z.string().max(64).nullable(),
    words: words(400),
  }),
  turnedUp: words(800),
  beats: z.array(reelBeatSchema).min(3).max(3),
  sound: z.strictObject({ effects: words(800), music: words(500) }),
  seconds: z.number().int().min(REEL_SECONDS_MIN).max(REEL_SECONDS_MAX),
  shape: reelShapeSchema,
});
export type ReelDirection = z.infer<typeof reelDirectionSchema>;

export const REEL_BEAT_NAMES = ["The setup", "The big moment", "The reaction"] as const;

export function emptyReelDirection(): ReelDirection {
  const beat = (pace: ReelPace): ReelBeat => ({ happens: "", characters: [], camera: "", cut: false, pace });
  return {
    setup: { place: "", time: "", weather: "", look: "", others: "" },
    outfit: { id: null, words: "" },
    turnedUp: "",
    beats: [beat("quick"), beat("linger"), beat("steady")],
    sound: { effects: "", music: "" },
    seconds: 12,
    shape: "wide",
  };
}

// ─── The parts an AI can be asked for one at a time ─────────────────────────

export const REEL_PARTS = [
  "setup", "outfit", "turnedUp",
  "beat1.happens", "beat1.characters", "beat1.camera",
  "beat2.happens", "beat2.characters", "beat2.camera",
  "beat3.happens", "beat3.characters", "beat3.camera",
  "effects", "music", "timing",
] as const;
export const reelPartSchema = z.enum(REEL_PARTS);
export type ReelPart = z.infer<typeof reelPartSchema>;

const BEAT_PART = /^beat([123])\.(happens|characters|camera)$/;

/** `to` with one part, and only that part, taken from `from`. */
export function withReelPart(to: ReelDirection, from: ReelDirection, part: ReelPart): ReelDirection {
  const m = BEAT_PART.exec(part);
  if (m) {
    const at = Number(m[1]) - 1;
    const key = m[2] as "happens" | "characters" | "camera";
    return { ...to, beats: to.beats.map((b, i) => (i === at ? { ...b, [key]: from.beats[at]![key] } : b)) };
  }
  switch (part) {
    case "setup": return { ...to, setup: from.setup };
    case "outfit": return { ...to, outfit: from.outfit };
    case "turnedUp": return { ...to, turnedUp: from.turnedUp };
    case "effects": return { ...to, sound: { ...to.sound, effects: from.sound.effects } };
    case "music": return { ...to, sound: { ...to.sound, music: from.sound.music } };
    default: return { ...to, seconds: from.seconds, beats: to.beats.map((b, i) => ({ ...b, pace: from.beats[i]!.pace })) };
  }
}

// ─── Timing ─────────────────────────────────────────────────────────────────

const PACE_WEIGHT: Record<ReelPace, number> = { quick: 1, steady: 1.75, linger: 2.75 };
/** Seconds are handed out in halves, and every beat gets at least one second. */
const STEP = 0.5;
const WORDS_PER_SECOND = 2.6;

export interface ReelSpan { from: number; to: number }

/** Each beat's stretch of the clip: its pace's share of the whole length, always adding up to it. */
export function reelBeatSpans(d: Pick<ReelDirection, "seconds" | "beats">): ReelSpan[] {
  const total = Math.round(d.seconds / STEP);
  const least = Math.round(1 / STEP);
  const spare = total - least * d.beats.length;
  const weights = d.beats.map((b) => PACE_WEIGHT[b.pace]);
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => Math.max(0, (total * w) / sum - least));
  const scale = spare / exact.reduce((a, b) => a + b, 0);
  const steps = exact.map((x) => Math.floor(x * scale));
  let left = spare - steps.reduce((a, b) => a + b, 0);
  const byRemainder = exact.map((x, i) => ({ i, r: x * scale - steps[i]! })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of byRemainder) { if (left <= 0) break; steps[i]!++; left--; }
  let at = 0;
  return steps.map((s) => { const from = at; at += (s + least) * STEP; return { from, to: at }; });
}

const QUOTE_OR_SPACE = /["“”\s]/;
/** The words a character says, without any quotation marks typed around them. */
function said(c: ReelCharacter): string {
  let from = 0;
  let to = c.says.length;
  while (from < to && QUOTE_OR_SPACE.test(c.says[from]!)) from++;
  while (to > from && QUOTE_OR_SPACE.test(c.says[to - 1]!)) to--;
  return c.says.slice(from, to);
}
export const reelLineSeconds = (line: string): number => Math.max(0.6, line.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND);

/** When each spoken line of a beat starts: spread through the beat, never before it begins. Keyed by the character's place. */
export function reelLineStarts(beat: ReelBeat, span: ReelSpan): Map<number, number> {
  const speaking = beat.characters.map((c, i) => ({ i, line: said(c) })).filter((x) => x.line);
  const talk = speaking.reduce((a, x) => a + reelLineSeconds(x.line), 0);
  const gap = Math.max(0, span.to - span.from - talk) / (speaking.length + 1);
  const starts = new Map<number, number>();
  let at = span.from;
  for (const x of speaking) {
    at += gap;
    starts.set(x.i, Math.min(Math.round(at * 10) / 10, span.to));
    at += reelLineSeconds(x.line);
  }
  return starts;
}

export const reelPriceUsd = (seconds: number): number => Math.round(seconds * REEL_USD_PER_SECOND * 100) / 100;

// ─── The prompt ─────────────────────────────────────────────────────────────

export const REEL_STAR_NAME = "Alex";
const STAR_WORDS: Record<ReelStar, { noun: string; their: string; from: string }> = {
  male: { noun: "man", their: "his", from: "face and hair" },
  female: { noun: "woman", their: "her", from: "face and hair" },
  nonhuman_animal: { noun: "animal", their: "its", from: "face, fur and markings" },
};
/** The example woman is small in her photo, so a close crop of her face goes along. */
const SENDS_FACE: Record<ReelStar, boolean> = { male: false, female: true, nonhuman_animal: false };

/** The designed outfit a direction names, as the server's list describes it. */
export interface ReelOutfit { id: string; fits: "person" | "pet"; lettering: boolean }

export type ReelImage = "photo" | "face" | "outfit";
/** The pictures sent, in the order the prompt numbers them. */
export function reelImages(star: ReelStar, outfit: ReelOutfit | null): ReelImage[] {
  return ["photo", ...(SENDS_FACE[star] ? ["face" as const] : []), ...(outfit ? ["outfit" as const] : [])];
}

const num = (n: number) => String(Math.round(n * 100) / 100);
/** STAR, however it was typed in capitals, becomes the star's name, so "the man" can never mean two people. */
const named = (t: string) => t.trim().replace(/\s+/g, " ").replace(/\bSTAR\b/g, REEL_STAR_NAME);
/** One or more sentences, ended. Empty for nothing. */
const sentence = (t: string) => { const s = named(t); return !s ? "" : /[.!?…]["”']?$/.test(s) ? s : `${s}.`; };
/** Words that sit inside a sentence of ours: no closing full stop. */
const phrase = (t: string) => named(t).replace(/[.;,\s]+$/, "");
const join = (parts: Array<string | false>, by = " ") => parts.filter(Boolean).join(by);

export interface CompiledReel { prompt: string; images: ReelImage[]; spans: ReelSpan[] }

export function compileReel(d: ReelDirection, star: ReelStar, outfit: ReelOutfit | null): CompiledReel {
  const s = STAR_WORDS[star];
  const images = reelImages(star, outfit);
  const ref = (kind: ReelImage) => `@Image${images.indexOf(kind) + 1}`;
  const spans = reelBeatSpans(d);
  const name = REEL_STAR_NAME;

  const cuts = d.beats.flatMap((b, i) => (i > 0 && b.cut ? [num(spans[i]!.from)] : []));
  const takes = cuts.length === 0
    ? "One continuous take with no cuts."
    : `${cuts.length + 1} shots, with ${cuts.length === 1 ? "one hard cut" : "hard cuts"} at ${cuts.map((c) => `${c} seconds`).join(" and ")} and nowhere else.`;
  const speaks = d.beats.some((b) => b.characters.some((c) => said(c)));
  const quiet = `${speaks ? "Nobody says any words except the quoted lines." : "Nobody speaks."} No voice-over.`;

  const face = images.includes("face");
  const bind = join([
    face
      ? `${name} is the ${s.noun} in ${ref("photo")} and ${ref("face")}. ${ref("face")} is a close view of ${s.their} face: match that face exactly in every shot. Take ${s.their} hair from ${ref("photo")}.`
      : `${name} is the ${s.noun} in ${ref("photo")}. Take ${s.their} ${s.from} from that photo and keep them the same throughout.`,
    `Ignore ${face ? "those photos'" : "the photo's"} ${star === "nonhuman_animal" ? "" : "clothes, "}pose and background.`,
    outfit
      ? join([
        `${ref("outfit")} shows ${outfit.fits === "pet" ? "a pet costume on an empty animal-shaped stand" : "a costume on an empty mannequin"}.`,
        `${name} wears exactly that complete costume, with every piece, color, pattern and fastening on the same side of the body as in ${ref("outfit")}, ${outfit.fits === "pet" ? `remade to fit ${s.their} own body, with ${s.their} face and tail uncovered` : `fitted to ${s.their} own body`}, and keeps it on throughout.`,
        `Take only the costume from ${ref("outfit")}, not its ${outfit.fits === "pet" ? "stand" : "mannequin"}, pose or background.`,
        "Nobody else wears any part of the costume.",
        outfit.lettering && "The lettering printed on the costume is part of it and stays exactly as shown.",
      ])
      : phrase(d.outfit.words) && `Here ${name} wears ${phrase(d.outfit.words)}.`,
  ]);

  const { place, time, weather, look, others } = d.setup;
  const where = join([phrase(place).replace(/^(?:A|An|The) /, (a) => a.toLowerCase()), phrase(time), phrase(weather)], ", ");
  const everything = JSON.stringify(d).toLowerCase();
  const scene = join([
    where && `The scene is ${where}.`,
    phrase(others) && `Also present: ${phrase(others)}.`,
    phrase(look) && `The look: ${phrase(look)}.`,
    d.turnedUp.trim() && `Bigger than life: ${sentence(d.turnedUp)}`,
    `Live action, photorealistic, lit and shot like a big action movie${/slow[\s-]*mo/.test(everything) ? "" : ", real time with no slow motion"}.`,
  ]);

  const beats = d.beats.map((b, i) => {
    const span = spans[i]!;
    const starts = reelLineStarts(b, span);
    return join([
      `From ${num(span.from)} to ${num(span.to)} seconds:`,
      i > 0 && b.cut && "Hard cut to a new shot.",
      sentence(b.happens),
      ...b.characters.map((c, k) => {
        const who = phrase(c.who) || "Someone";
        const line = said(c);
        const does = named(c.does);
        // "STAR drives down" written out in full already names its subject.
        const act = !does ? "" : sentence(does.toLowerCase().startsWith(who.toLowerCase()) ? does : `${who} ${does.charAt(0).toLowerCase()}${does.slice(1)}`);
        return join([act, line && `At ${num(starts.get(k)!)} seconds ${who} says${phrase(c.voice) ? `, in ${phrase(c.voice)}` : ""}: "${line}"${/[.!?…]$/.test(line) ? "" : "."}`]);
      }),
      sentence(b.camera) && `Camera: ${sentence(b.camera)}`,
    ]);
  });

  const sound = join([
    phrase(d.sound.effects) && `Sound: ${phrase(d.sound.effects)}.`,
    phrase(d.sound.music) && `Music: ${phrase(d.sound.music)}.`,
    quiet,
    "No subtitles and no on-screen text.",
  ]);

  return { prompt: [`${takes} ${quiet}`, `${bind} ${scene}`, beats.join("\n\n"), sound].join("\n\n"), images, spans };
}

// ─── Warnings: they inform, and never block ─────────────────────────────────

const FEELING = /\b(?:looks?|feels?|seems?|is|are|gets?|becomes?|in)\s+(?:very |so |completely |totally |absolutely )?(amazed|amazement|shocked|shock|surprised|terrified|scared|afraid|horrified|happy|sad|angry|nervous|anxious|confused|confusion|proud|embarrassed|impressed|excited|awe|awestruck|disbelief|determined|stunned|worried|relieved)\b/i;
const STILL = /^(?:the camera (?:is|stays) )?(?:locked(?: off)?|static|still|fixed|none|no movement)\.?$/i;

export function reelWarnings(d: ReelDirection): string[] {
  const out: string[] = [];
  const spans = reelBeatSpans(d);
  d.beats.forEach((b, i) => {
    const beat = REEL_BEAT_NAMES[i]!;
    const long = spans[i]!.to - spans[i]!.from;
    const talk = b.characters.reduce((a, c) => a + (said(c) ? reelLineSeconds(said(c)) : 0), 0);
    if (talk > long) out.push(`${beat}: the spoken words need about ${num(Math.ceil(talk * 2) / 2)} seconds and this beat has ${num(long)}. Shorten them, slow the beat down, or make the Reel longer.`);
    if (!b.happens.trim() && !b.characters.some((c) => c.does.trim())) out.push(`${beat}: nothing happens in it yet.`);
    for (const text of [b.happens, ...b.characters.map((c) => c.does)]) {
      const m = FEELING.exec(text);
      if (m) { out.push(`${beat}: "${m[0]}" names a feeling. Say what we would see instead: a dropped jaw, a spilled coffee, hands gripping the bench.`); break; }
    }
  });
  if (d.beats.every((b) => !b.camera.trim() || STILL.test(b.camera.trim()))) out.push("The camera never moves. Give at least one beat a camera move.");
  return out;
}

// ─── What changed between two takes ─────────────────────────────────────────

export interface ReelPartText { key: string; label: string; text: string }

/** A direction as labelled lines, for reading back a take and comparing two. */
export function reelPartTexts(d: ReelDirection, star: ReelStar, outfitLabel: string | null): ReelPartText[] {
  const starLabel = { male: "Example man", female: "Example woman", nonhuman_animal: "Example pet" }[star];
  const characters = (b: ReelBeat) => b.characters.map((c) => join([`${c.who || "Someone"}: ${c.does}`.trim(), said(c) && `Says "${said(c)}"${c.voice.trim() ? ` (${c.voice.trim()})` : ""}`])).join("\n");
  return [
    { key: "star", label: "Star", text: starLabel },
    { key: "place", label: "Place", text: d.setup.place },
    { key: "time", label: "Time of day", text: d.setup.time },
    { key: "weather", label: "Weather", text: d.setup.weather },
    { key: "look", label: "Look", text: d.setup.look },
    { key: "others", label: "Who else is there", text: d.setup.others },
    { key: "outfit", label: "Outfit", text: d.outfit.id ? (outfitLabel ?? d.outfit.id) : d.outfit.words },
    { key: "turnedUp", label: "Turned up", text: d.turnedUp },
    ...d.beats.flatMap((b, i) => [
      { key: `beat${i + 1}.happens`, label: `${REEL_BEAT_NAMES[i]}: what happens`, text: b.happens },
      { key: `beat${i + 1}.characters`, label: `${REEL_BEAT_NAMES[i]}: who does what`, text: characters(b) },
      { key: `beat${i + 1}.camera`, label: `${REEL_BEAT_NAMES[i]}: camera`, text: b.camera },
      { key: `beat${i + 1}.pace`, label: `${REEL_BEAT_NAMES[i]}: pace`, text: `${b.pace}${i > 0 ? (b.cut ? ", cuts to a new shot" : ", same shot") : ""}` },
    ]),
    { key: "effects", label: "Sound effects", text: d.sound.effects },
    { key: "music", label: "Music", text: d.sound.music },
    { key: "seconds", label: "Length", text: `${d.seconds} seconds` },
    { key: "shape", label: "Shape", text: d.shape === "wide" ? "Wide" : "Tall" },
  ].map((p) => ({ ...p, text: p.text.trim() }));
}

/** The parts of `now` whose words differ from `before`, with the words they had. */
export function reelChanges(now: ReelPartText[], before: ReelPartText[]): Array<ReelPartText & { before: string }> {
  const old = new Map(before.map((p) => [p.key, p.text]));
  return now.filter((p) => old.get(p.key) !== p.text).map((p) => ({ ...p, before: old.get(p.key) ?? "" }));
}

// ─── What the page and the server say to each other ─────────────────────────

export type ReelTakeStatus = "saved" | "sending" | "rendering" | "done" | "failed" | "unresolved";
export interface ReelTakeView {
  id: number;
  gagId: number;
  star: ReelStar;
  direction: ReelDirection;
  prompt: string;
  seconds: number;
  priceUsd: number;
  status: ReelTakeStatus;
  error: string | null;
  hasVideo: boolean;
  createdAt: string;
}
export const REEL_GAGS_MAX = 3;
export interface ReelGagView {
  id: number;
  star: ReelStar;
  direction: ReelDirection;
  /** Goes up with every saved change; a save names the one it started from. */
  version: number;
  chosenTakeId: number | null;
  removed: boolean;
  /** The announcer and the captions, once worked on. */
  finish: ReelFinish | null;
  takes: number;
  latest: ReelTakeStatus | null;
}
export interface ReelOutfitOption extends ReelOutfit { label: string; group: string; imagePath: string }
export interface ReelReading { pictures: string; unclear: string[] }
export type ReelAskKind = "draft" | "suggest" | "read";
/** Where one paid request to the AI stands. */
export type ReelAskView =
  | { state: "working" }
  | { state: "done"; direction?: ReelDirection; reading?: ReelReading }
  | { state: "failed"; error: string };
