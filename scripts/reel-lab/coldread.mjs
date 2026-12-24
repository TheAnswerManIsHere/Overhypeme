/**
 * The cold reader: someone who has seen only the prompt says what they expect
 * to see, and that account is marked against the gag's own statements. A
 * statement the account does not support is one the engine has no reason to draw.
 *
 * Two people, never one: the reader gets no card, no brief and no statements,
 * and the marker gets the account and the statements but not the prompt. This
 * module writes both packages and reads the marks back; the session hands them
 * to two fresh agents. A reading is kept under the hash of the words read, so
 * any change to the prompt needs a new one.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fill } from "./compile.mjs";

export const READER_TASK = `You are given prompts for short video clips. For each one, describe in plain words the clip you expect to see: who is in it, what happens in order, what it ends on, what you would hear, and whether the camera moves or cuts. Say what the prompt makes you picture, not what you think it was meant to say. If anything is unclear, contradictory, or could be drawn two ways, say so in one line starting "Unclear:". Read nothing else.`;

export const MARKER_TASK = `You are given, for each clip, one person's account of what they expect to see and a list of statements. Mark each statement "yes" if the account supports it, "no" if the account contradicts it, and "absent" if the account does not say. The statements call the main person Alex; the account may say "she", "a man in blue shorts" or the like for the same person. "No speech" in an account covers everyone in it. Judge only from the account. Do not guess what was meant.`;

export function readerPackage(items) {
  return { task: READER_TASK, answer: "{ \"<id>\": \"<account>\" }", prompts: Object.fromEntries(items.map((i) => [i.hash, i.text])) };
}

export function markerPackage(items, accounts) {
  return {
    task: MARKER_TASK,
    answer: "{ \"<id>\": [\"yes\" | \"no\" | \"absent\", one per statement, in order] }",
    clips: Object.fromEntries(items.filter((i) => accounts[i.hash]).map((i) => [i.hash, { account: accounts[i.hash], statements: statementsOf(i.gag, i.star) }])),
  };
}

export function statementsOf(gag, star) {
  return gag.brief.check.map((c) => fill(c, star));
}

export function saveReadings(dir, items, accounts, marks) {
  mkdirSync(dir, { recursive: true });
  for (const { hash, gag, star } of items) {
    const statements = statementsOf(gag, star);
    const given = marks[hash];
    if (!accounts[hash] || !given) throw new Error(`the reading for ${gag.id} (${hash}) is missing its account or its marks`);
    if (given.length !== statements.length || given.some((m) => !["yes", "no", "absent"].includes(m))) throw new Error(`the marks for ${gag.id} (${hash}) do not match its ${statements.length} statements`);
    writeFileSync(join(dir, `${hash}.json`), `${JSON.stringify({ gag: gag.id, account: accounts[hash], marks: statements.map((s, i) => ({ statement: s, mark: given[i] })) }, null, 2)}\n`);
  }
}

export function readingFor(dir, hash) {
  const file = join(dir, `${hash}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

/** A missing reading or a contradicted statement stops the send; an absent one is a warning. */
export function checkReading(reading) {
  if (!reading) return [{ level: "error", text: "nobody has cold-read this prompt" }];
  return reading.marks.filter((m) => m.mark !== "yes").map((m) => (m.mark === "no"
    ? { level: "error", text: `the cold reader pictured something else: "${m.statement}"` }
    : { level: "warn", text: `the cold reader did not mention: "${m.statement}"` }));
}
