/**
 * @purpose The accessibility guard's baseline (Issue #1596, plan PLAN_ACCESSIBILITY.md, Settled Decisions): the findings that existed when the guard landed, each keyed by entry, state, rule and element and carrying the launch stage it must be gone by. It can only shrink — a finding not in it fails, an entry that no longer occurs fails, an entry added after the guard landed fails, and an entry past its stage fails. No whole-rule disables and no counts.
 * @subsystem public-site
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const BASELINE_PATH = path.join(here, "baseline.json");
export const LAUNCH_STAGE_PATH = path.join(here, "launchStage.json");

/** Launch stages in order (launch-definition.md). The go/no-go of each flips `launchStage.json` to it. */
export const STAGES = ["pre-seed", "seed", "soft", "full-us"] as const;
export type Stage = (typeof STAGES)[number];
/** A baseline entry's deadline: keyboard findings go before Soft, every other one before Full (US) (Q3: 2). */
export type Deadline = "soft" | "full-us";

export interface BaselineEntry {
  entry: string;
  state: string;
  rule: string;
  element: string;
  deadline: Deadline;
}

export interface Finding {
  rule: string;
  element: string;
  /** axe's category tags for the rule, e.g. `cat.keyboard`. */
  keyboard: boolean;
}

export function keyOf(e: { entry: string; state: string; rule: string; element: string }): string {
  return `${e.entry} | ${e.state} | ${e.rule} | ${e.element}`;
}

/** The deadline a finding of this kind must carry: keyboard-related findings are due before Soft. */
export function deadlineFor(keyboard: boolean): Deadline {
  return keyboard ? "soft" : "full-us";
}

export function readBaseline(file = BASELINE_PATH): BaselineEntry[] {
  return (JSON.parse(fs.readFileSync(file, "utf8")) as { entries: BaselineEntry[] }).entries;
}

export function readStage(file = LAUNCH_STAGE_PATH): Stage {
  const { stage } = JSON.parse(fs.readFileSync(file, "utf8")) as { stage: string };
  if (!(STAGES as readonly string[]).includes(stage)) throw new Error(`launchStage.json names an unknown stage "${stage}"; expected one of ${STAGES.join(", ")}`);
  return stage as Stage;
}

/** An entry whose deadline the current stage has reached: it should already be gone. */
export function overdue(entry: BaselineEntry, stage: Stage): boolean {
  return STAGES.indexOf(stage) >= STAGES.indexOf(entry.deadline);
}

/** Entries in `head` that `base` did not have: the baseline grew. */
export function added(base: BaselineEntry[], head: BaselineEntry[]): BaselineEntry[] {
  const before = new Set(base.map(keyOf));
  return head.filter((e) => !before.has(keyOf(e)));
}

/** One scan's comparison against the baseline: what is new, and which baselined findings no longer occur. */
export function compare(entry: string, state: string, findings: Finding[], baseline: BaselineEntry[]): { unexpected: string[]; stale: string[] } {
  const mine = baseline.filter((b) => b.entry === entry && b.state === state);
  const allowed = new Set(mine.map(keyOf));
  const seen = new Set(findings.map((f) => keyOf({ entry, state, ...f })));
  return {
    unexpected: [...seen].filter((k) => !allowed.has(k)).sort(),
    stale: [...allowed].filter((k) => !seen.has(k)).sort(),
  };
}
