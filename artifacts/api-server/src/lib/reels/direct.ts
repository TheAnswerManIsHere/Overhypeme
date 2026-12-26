/**
 * @purpose PROTOTYPE (Issue #2235): the AI's three jobs on an Overhype Reel's direction: draft every part from the fact, suggest one part again, and read a finished prompt back. Each makes exactly one request, never retried.
 * @subsystem visual-pipeline
 */
import { z } from "zod";
import { zodResponseFormat } from "openai/helpers/zod";
import { renderTemplateWithIdentityForms, resolveIdentityForms } from "@workspace/api-zod";
import {
  REEL_CHARACTERS_MAX, REEL_SECONDS_MAX, REEL_SECONDS_MIN, emptyReelDirection, reelDirectionSchema, withReelPart,
  type ReelDirection, type ReelPart, type ReelReading, type ReelStar,
} from "@workspace/api-zod/reelDirection";
import { engineById } from "../engineInterpreter";
import { callUtilityLLM, withoutLlmRetries } from "../utilityLLM";
import { REEL_DRAFT_SYSTEM, REEL_READ_SYSTEM, REEL_SUGGEST_SYSTEM } from "./prompts";

/** The model that writes the gags also writes these: its engine's code definition. */
const REEL_WRITER_ENGINE_ID = "openai-gag-writer";
const REEL_ASK_TIMEOUT_MS = 240_000;

const characterWire = z.object({ who: z.string(), does: z.string(), says: z.string(), voice: z.string() });
const pace = z.enum(["quick", "steady", "linger"]);
const setupWire = z.object({ place: z.string(), time: z.string(), weather: z.string(), look: z.string(), others: z.string() });
const beatWire = z.object({ happens: z.string(), characters: z.array(characterWire), camera: z.string(), cut: z.boolean(), pace });
const draftWire = z.object({
  setup: setupWire, wardrobe: z.string(), turnedUp: z.string(),
  beat1: beatWire, beat2: beatWire, beat3: beatWire,
  effects: z.string(), music: z.string(), seconds: z.number(),
});
const textWire = z.object({ text: z.string() });
const charactersWire = z.object({ characters: z.array(characterWire) });
const timingWire = z.object({ seconds: z.number(), beat1: pace, beat2: pace, beat3: pace });
const readingWire = z.object({ pictures: z.string(), unclear: z.array(z.string()) });

type Character = z.infer<typeof characterWire>;

/** The words a fact puts in quotation marks: the only words the star may speak. */
export function quotedWords(fact: string): string[] {
  return [...fact.matchAll(/["“]([^"“”]+)["”]|(?<![\p{L}\p{N}])['‘]([^‘]+?)['’](?![\p{L}\p{N}])/gu)].map((m) => (m[1] ?? m[2])!.trim());
}

const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const cut = (t: string, max: number) => t.trim().slice(0, max);
const star = (t: string) => t.replace(/\{?\bSTAR\b\}?/g, "STAR");

/** A bystander's shout: this many words at most (David, 2026-12-25). The star has none. */
const SHOUT_WORDS = 3;

/** The AI's characters within the page's limits. The star's lines are the fact's own quoted words; a bystander may also shout. Any other line is taken out. */
function characters(list: Character[], fact: string): Character[] {
  const quotes = quotedWords(fact).map(plain);
  return list.slice(0, REEL_CHARACTERS_MAX).map((c) => {
    const line = plain(c.says);
    const shout = !/\bSTAR\b/.test(c.who) && line.split(" ").length <= SHOUT_WORDS;
    const allowed = line !== "" && (shout || quotes.some((q) => q.includes(line)));
    return { who: cut(star(c.who), 120), does: cut(star(c.does), 800), says: allowed ? cut(c.says, 300) : "", voice: allowed ? cut(c.voice, 160) : "" };
  });
}

const seconds = (n: number) => Math.min(REEL_SECONDS_MAX, Math.max(REEL_SECONDS_MIN, Math.round(Number.isFinite(n) ? n : 12)));

function setup(s: z.infer<typeof setupWire>) {
  return { place: cut(s.place, 400), time: cut(s.time, 160), weather: cut(s.weather, 160), look: cut(s.look, 300), others: cut(star(s.others), 600) };
}

function fromDraft(w: z.infer<typeof draftWire>, fact: string, shape: ReelDirection["shape"]): ReelDirection {
  const beat = (b: z.infer<typeof beatWire>, i: number) => ({
    happens: cut(star(b.happens), 1200), characters: characters(b.characters, fact), camera: cut(star(b.camera), 600), cut: i > 0 && b.cut, pace: b.pace,
  });
  return reelDirectionSchema.parse({
    setup: setup(w.setup), outfit: { id: null, words: cut(star(w.wardrobe), 400) }, turnedUp: cut(star(w.turnedUp), 800),
    beats: [w.beat1, w.beat2, w.beat3].map(beat),
    sound: { effects: cut(star(w.effects), 800), music: cut(w.music, 500) }, seconds: seconds(w.seconds), shape,
  });
}

/** The fact as the AI reads it, with STAR for the name and the star's own pronouns. */
export function factForStar(template: string, who: ReelStar): string {
  return renderTemplateWithIdentityForms(template, resolveIdentityForms("STAR", who === "male" ? "he/him" : who === "female" ? "she/her" : "they/them"));
}
const starIs = (who: ReelStar) => `STAR is ${who === "male" ? "a man" : who === "female" ? "a woman" : "a cat, who does everything a cat's body can do, and the impossible besides"}.`;

export class ReelAskError extends Error {}

/** One request, one answer. The SDK's own retries are off: an unanswered request may have been charged. */
async function ask<T extends z.ZodType>(system: string, user: string, schema: T, name: string): Promise<z.infer<T>> {
  const engine = engineById(REEL_WRITER_ENGINE_ID);
  if (!engine?.isActive || !engine.endpointId) throw new ReelAskError("The AI writer is switched off.");
  const response = await withoutLlmRetries(() => callUtilityLLM({
    model: engine.endpointId, maxTokens: engine.defaultMaxTokens ?? 4000, reasoningEffort: engine.defaultReasoningEffort ?? undefined,
    timeoutMs: REEL_ASK_TIMEOUT_MS, responseFormat: zodResponseFormat(schema, name),
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
  }));
  const choice = response.choices[0];
  let parsed: unknown = null;
  try { parsed = JSON.parse(choice?.message?.content ?? ""); } catch { /* refused below */ }
  const out = schema.safeParse(parsed);
  if (!out.success) throw new ReelAskError(choice?.finish_reason === "length" ? "The AI's answer was cut off." : choice?.message?.refusal ? `The AI declined: ${choice.message.refusal}` : "The AI's answer could not be read.");
  return out.data;
}

export async function draftReel(template: string, who: ReelStar, shape: ReelDirection["shape"]): Promise<ReelDirection> {
  const fact = factForStar(template, who);
  const w = await ask(REEL_DRAFT_SYSTEM, `The fact: ${fact}\n${starIs(who)}\nThe frame is ${shape === "wide" ? "wide" : "tall, for a phone"}.`, draftWire, "reel_direction");
  return fromDraft(w, fact, shape);
}

/** The direction with one part written again; every other part is the one that was sent. */
export async function suggestReelPart(template: string, who: ReelStar, now: ReelDirection, part: ReelPart): Promise<ReelDirection> {
  const fact = factForStar(template, who);
  const user = `The fact: ${fact}\n${starIs(who)}\n\nThe direction as it stands:\n${JSON.stringify(now)}\n\nThe part to write again: ${part}`;
  const next = { ...emptyReelDirection(), beats: now.beats.map((b) => ({ ...b })), sound: { ...now.sound } };
  if (part === "setup") {
    next.setup = setup(await ask(REEL_SUGGEST_SYSTEM, user, setupWire, "reel_setup"));
  } else if (part === "timing") {
    const t = await ask(REEL_SUGGEST_SYSTEM, user, timingWire, "reel_timing");
    next.seconds = seconds(t.seconds);
    next.beats = next.beats.map((b, i) => ({ ...b, pace: [t.beat1, t.beat2, t.beat3][i]! }));
  } else if (part.endsWith(".characters")) {
    const list = characters((await ask(REEL_SUGGEST_SYSTEM, user, charactersWire, "reel_characters")).characters, fact);
    next.beats = next.beats.map((b) => ({ ...b, characters: list }));
  } else {
    const text = star((await ask(REEL_SUGGEST_SYSTEM, user, textWire, "reel_part")).text);
    next.outfit = { id: null, words: cut(text, 400) };
    next.turnedUp = cut(text, 800);
    next.sound = { effects: cut(text, 800), music: cut(text, 500) };
    next.beats = next.beats.map((b) => ({ ...b, happens: cut(text, 1200), camera: cut(text, 600) }));
  }
  return reelDirectionSchema.parse(withReelPart(now, next, part));
}

export async function readReelPrompt(prompt: string): Promise<ReelReading> {
  const r = await ask(REEL_READ_SYSTEM, prompt, readingWire, "reel_reading");
  return { pictures: r.pictures.trim(), unclear: r.unclear.map((u) => u.trim()).filter(Boolean).slice(0, 6) };
}
