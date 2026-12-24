/**
 * The money record for the bake-off, and the only way to a send.
 *
 * One line is appended BEFORE a clip is sent and one after each thing learned
 * about it, so a session that dies mid-send leaves a line saying money may be
 * out. A clip with an unanswered line can never be sent again: its status is
 * read first. The file is append-only JSON lines; the current state of a clip is
 * its last line.
 *
 *   held     the ceiling is set aside; the send is about to happen
 *   sent     fal accepted it and gave a request id
 *   done     it came back (with what it cost, when known)
 *   failed   it came back as an error or a refusal, or fal has no such request
 *
 * A bill learned after a take closed is added by settling the same state again
 * with the amount, once. It reopens nothing.
 *
 * fal is reached through the session's connector, which this code cannot call.
 * So `hold` writes the line and returns the exact request, and the session
 * records what fal answered with `settle`.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const cents = (n) => Math.round(n * 100) / 100;
/** One first take, and at most one reworded retry (Issue #2235). */
const MAX_TAKES = 2;
const NEXT = { held: ["sent", "failed"], sent: ["done", "failed"], done: [], failed: [] };

export function readLedger(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line, i) => {
    try { return JSON.parse(line); } catch { throw new Error(`${file} line ${i + 1} is not readable; fix it before sending anything`); }
  });
}

/** Last known state of every take. */
export function takesOf(entries) {
  const takes = new Map();
  for (const e of entries) takes.set(e.take, { ...takes.get(e.take), ...e });
  return [...takes.values()];
}

/**
 * Money spent or possibly spent. A take counts at its ceiling until its bill
 * is known, and a failure counts too unless it is recorded as not billed.
 */
export function committedUsd(entries) {
  return cents(takesOf(entries).reduce((sum, t) => sum + (t.billedUsd ?? t.ceilingUsd), 0));
}

export function hold({ file, clip, request, price, budgetUsd, checks, go, reason = null, now }) {
  const entries = readLedger(file);
  const mine = takesOf(entries).filter((t) => t.clip === clip);
  const no = (why) => { throw new Error(`${clip} was not sent: ${why}`); };

  if (!go) no("David has not said go (go.json holds no approval)");
  const errors = checks.filter((c) => c.level === "error");
  if (errors.length) no(errors.map((e) => e.text).join("; "));
  const open = mine.find((t) => t.state === "held" || t.state === "sent");
  if (open) no(`${open.take} is "${open.state}"; read its status at fal and record it first`);
  if (mine.length >= MAX_TAKES) no(`it has had ${mine.length} takes, and ${MAX_TAKES} is the most`);
  if (mine.length > 0 && !reason) no("it has been sent before; a second take needs a reason");
  const committed = committedUsd(entries);
  if (committed + price.ceilingUsd > budgetUsd + 1e-9) no(`$${committed.toFixed(2)} is committed and this could cost $${price.ceilingUsd.toFixed(2)}, past the $${budgetUsd.toFixed(2)} budget`);

  const entry = {
    take: `${clip}#${mine.length + 1}`,
    clip,
    state: "held",
    at: now,
    endpoint: request.endpoint,
    promptHash: request.promptHash,
    seed: request.seedNote,
    rewriter: request.rewriterNote,
    settings: Object.fromEntries(Object.entries(request.input).filter(([k, v]) => k !== "prompt" && !Array.isArray(v))),
    estimateUsd: price.estimateUsd,
    ceilingUsd: price.ceilingUsd,
    ...(reason ? { reason } : {}),
  };
  append(file, entry);
  return entry;
}

export function settle({ file, take, state, now, requestId, billedUsd, note }) {
  const current = takesOf(readLedger(file)).find((t) => t.take === take);
  if (!current) throw new Error(`the ledger has no take "${take}"`);
  const lateBill = state === current.state && NEXT[state].length === 0 && billedUsd !== undefined && current.billedUsd === undefined;
  if (!lateBill && !NEXT[current.state].includes(state)) throw new Error(`${take} is "${current.state}" and cannot become "${state}"`);
  if (state === "sent" && !requestId) throw new Error("a sent take needs fal's request id");
  const entry = { take, state, at: now, ...(requestId ? { requestId } : {}), ...(billedUsd === undefined ? {} : { billedUsd }), ...(note ? { note } : {}) };
  append(file, entry);
  return { ...current, ...entry };
}

function append(file, entry) {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(entry)}\n`);
}
