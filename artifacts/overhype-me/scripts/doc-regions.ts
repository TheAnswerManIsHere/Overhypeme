/**
 * Derived regions: text in `docs/manual/` that the code already holds, written
 * into the prose from that source so it cannot drift (#1933, Phase 1a;
 * docs/plans/PLAN_DOCS_STAY_CURRENT.md, *Derived regions*).
 *
 * A region is the text between `<!-- derived: <name> -->` and `<!-- /derived -->`,
 * each marker on a line of its own. `generate:doc-regions` rewrites every region
 * from REGIONS; `check:doc-regions` fails when:
 *   - a region differs from what the generator would write (a hand edit);
 *   - a region names a source REGIONS does not hold, or its markers do not balance;
 *   - a required region is missing from its designated section, so deleting the
 *     markers while keeping the prose fails too.
 *
 * The output is checked-in, readable markdown in the member vocabulary, so the
 * help generators keep reading plain markdown and every guard they run (links,
 * vocabularies, no executable content) plus the tuning-language and currency
 * checks still apply to derived text.
 *
 * A derived line holding a generated value (a numeral: every character of a
 * region comes from code) carries the line-level `<!-- tuning-ok -->` exception.
 * The generator writes it, never a person: any hand-placed copy inside a region
 * is a hand edit, and fails.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { LEGENDARY_PERKS } from "../src/components/pricing/legendaryPerks";
import { hy, launchOfferValues } from "@workspace/api-zod";

export const TUNING_OK = "<!-- tuning-ok -->";
const OPEN_RE = /^<!-- derived: ([a-z0-9-]+) -->$/;
const CLOSE = "<!-- /derived -->";
const ANY_MARKER_RE = /<!--\s*\/?\s*derived\b/;

export interface RegionSpec {
  /** The region's body lines, before the generator's tuning exception is added. */
  produce: () => string[];
  /** Where the region must appear: a document under docs/manual/ and the `##` section holding it. */
  requiredIn: { file: string; section: string }[];
}

export const REGIONS: Record<string, RegionSpec> = {
  /** Legendary's perks besides Hypium, as Pricing words them (`LEGENDARY_PERKS`). */
  "legendary-perks": {
    produce: () => LEGENDARY_PERKS.map((perk) => `- ${perk}`),
    requiredIn: [
      { file: "help/hypium-and-membership.md", section: "What does Legendary give me?" },
      { file: "10-payments-and-membership.md", section: "What it does" },
    ],
  },
  /** The Hy each Legendary payment gives, from the launch catalogue Pricing sells from (Issue #1943). */
  "legendary-hypium": {
    produce: () => [
      `Legendary adds Hypium: ${hy(launchOfferValues("monthly").hy)} every month on Monthly, or ${hy(launchOfferValues("annual").hy)} up front on Annual.`,
    ],
    requiredIn: [
      { file: "help/hypium-and-membership.md", section: "What does Legendary give me?" },
      { file: "help/ai-images.md", section: "What does it cost?" },
      { file: "10-payments-and-membership.md", section: "What it does" },
    ],
  },
  /** The Hy one Hypium pack gives, from the same catalogue (Issue #1943). */
  "hypium-pack": {
    produce: () => [`Each Hypium pack gives ${hy(launchOfferValues("pack").hy)}.`],
    requiredIn: [
      { file: "help/hypium-and-membership.md", section: "Should I buy a Hypium pack or go Legendary?" },
      { file: "10-payments-and-membership.md", section: "What it does" },
    ],
  },
};

/** A region's exact body: the source's lines, each holding a generated value marked with the generator's exception. */
export function renderRegion(lines: string[]): string[] {
  return lines.map((line) => (/\d/.test(line) ? `${line} ${TUNING_OK}` : line));
}

export interface Region { name: string; open: number; close: number; body: string[] }
export interface Problem { file: string; line: number; message: string }

/** Every region in one document, with marker problems. Lines are 0-based internally, 1-based in problems. */
export function parseRegions(file: string, text: string): { regions: Region[]; problems: Problem[] } {
  const lines = text.split("\n");
  const regions: Region[] = [];
  const problems: Problem[] = [];
  let open: { name: string; line: number } | null = null;
  lines.forEach((raw, i) => {
    const line = raw.trim();
    const m = OPEN_RE.exec(line);
    if (m) {
      if (open) problems.push({ file, line: i + 1, message: `region "${m[1]}" opens inside region "${open.name}" (opened at line ${open.line + 1})` });
      open = { name: m[1], line: i };
      return;
    }
    if (line === CLOSE) {
      if (!open) problems.push({ file, line: i + 1, message: "`<!-- /derived -->` with no region open" });
      else regions.push({ name: open.name, open: open.line, close: i, body: lines.slice(open.line + 1, i) });
      open = null;
      return;
    }
    if (ANY_MARKER_RE.test(raw)) {
      problems.push({ file, line: i + 1, message: "a derived-region marker must be `<!-- derived: <name> -->` or `<!-- /derived -->`, alone on its line" });
    }
  });
  if (open) {
    const o = open as { name: string; line: number };
    problems.push({ file, line: o.line + 1, message: `region "${o.name}" is never closed` });
  }
  for (const r of regions) {
    if (!REGIONS[r.name]) problems.push({ file, line: r.open + 1, message: `region "${r.name}" names no known source; known: ${Object.keys(REGIONS).join(", ")}` });
  }
  return { regions, problems };
}

/** The `##` heading in force at a 0-based line, ignoring fenced code. */
function sectionAt(lines: string[], at: number): string | null {
  let fenced = false;
  let current: string | null = null;
  for (let i = 0; i <= at && i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) fenced = !fenced;
    if (fenced) continue;
    const m = /^##\s+(.+?)\s*#*\s*$/.exec(lines[i]);
    if (m && !lines[i].startsWith("###")) current = m[1];
  }
  return current;
}

/** The document with every known region rewritten from its source. Marker problems leave the text untouched. */
export function applyRegions(file: string, text: string): { text: string; problems: Problem[] } {
  const { regions, problems } = parseRegions(file, text);
  if (problems.length) return { text, problems };
  const lines = text.split("\n");
  for (const r of [...regions].reverse()) {
    lines.splice(r.open + 1, r.close - r.open - 1, ...renderRegion(REGIONS[r.name].produce()));
  }
  return { text: lines.join("\n"), problems };
}

/** Every problem across a set of documents keyed by their path under docs/manual/. */
export function checkDocuments(docs: Map<string, string>): Problem[] {
  const problems: Problem[] = [];
  for (const [file, text] of docs) {
    const applied = applyRegions(file, text);
    problems.push(...applied.problems);
    if (applied.problems.length) continue;
    const { regions } = parseRegions(file, text);
    for (const r of regions) {
      const want = renderRegion(REGIONS[r.name].produce());
      if (want.join("\n") !== r.body.join("\n")) {
        problems.push({ file, line: r.open + 1, message: `region "${r.name}" differs from its source; it is written by the generator, never by hand` });
      }
    }
  }
  for (const [name, spec] of Object.entries(REGIONS)) {
    for (const req of spec.requiredIn) {
      const text = docs.get(req.file);
      if (text === undefined) {
        problems.push({ file: req.file, line: 0, message: `the document that must hold region "${name}" does not exist` });
        continue;
      }
      const lines = text.split("\n");
      const { regions } = parseRegions(req.file, text);
      const found = regions.some((r) => r.name === name && sectionAt(lines, r.open) === req.section);
      if (!found) {
        problems.push({ file: req.file, line: 0, message: `region "${name}" is required under "## ${req.section}" and is missing there` });
      }
    }
  }
  return problems;
}

/** Every markdown file under a directory, keyed by its path relative to that directory. */
export function readManual(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith(".md")) out.set(relative(dir, p).split("\\").join("/"), readFileSync(p, "utf8"));
    }
  };
  walk(dir);
  return out;
}
