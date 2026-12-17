/**
 * @purpose Holds `check:doc-regions` to its contract (#1933, Phase 1a): a hand-edited region, an unknown source, unbalanced markers and a required region missing from its section each fail, and the generator alone writes the tuning exception on a line holding a value.
 * @subsystem public-site
 */
import { describe, it, expect } from "vitest";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { LEGENDARY_PERKS } from "../src/components/pricing/legendaryPerks";
import { REGIONS, TUNING_OK, applyRegions, checkDocuments, readManual, renderRegion } from "./doc-regions";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MANUAL_DIR = resolve(__dirname, "..", "..", "..", "docs", "manual");

const OPEN = "<!-- derived: legendary-perks -->";
const CLOSE = "<!-- /derived -->";
const body = () => renderRegion(REGIONS["legendary-perks"].produce()).join("\n");
const page = (heading: string, inner = body()) => `# Page\n\n## ${heading}\n\nIntro.\n\n${OPEN}\n${inner}\n${CLOSE}\n\nAfter.\n`;

/** A tree holding both required regions where they belong, with any overrides. */
function tree(overrides: Record<string, string> = {}) {
  return new Map(Object.entries({
    "help/hypium-and-membership.md": page("What does Legendary give me?"),
    "10-payments-and-membership.md": page("What it does"),
    ...overrides,
  }));
}
const messages = (docs: Map<string, string>) => checkDocuments(docs).map((p) => `${p.file}: ${p.message}`);

describe("derived regions", () => {
  it("passes a tree whose regions match their source and sit where they are required", () => {
    expect(messages(tree())).toEqual([]);
  });

  it("passes the real docs/manual/ tree", () => {
    expect(messages(readManual(MANUAL_DIR))).toEqual([]);
  });

  it("writes every Legendary perk, in Pricing's order and words", () => {
    expect(REGIONS["legendary-perks"].produce()).toEqual(LEGENDARY_PERKS.map((p) => `- ${p}`));
  });

  it("marks exactly the lines holding a generated value with the tuning exception", () => {
    expect(renderRegion(["- No ads", "- Save up to 200 memes a day"])).toEqual(["- No ads", `- Save up to 200 memes a day ${TUNING_OK}`]);
  });

  it("fails a hand-edited region", () => {
    const edited = body().replace("No ads", "No adverts");
    expect(messages(tree({ "10-payments-and-membership.md": page("What it does", edited) }))).toEqual([
      '10-payments-and-membership.md: region "legendary-perks" differs from its source; it is written by the generator, never by hand',
    ]);
  });

  it("fails a hand-placed tuning exception on a line holding no value", () => {
    const edited = body().replace("- No ads", `- No ads ${TUNING_OK}`);
    expect(messages(tree({ "10-payments-and-membership.md": page("What it does", edited) }))).toHaveLength(1);
  });

  it("fails a region whose value line lost its exception", () => {
    const edited = body().replace(` ${TUNING_OK}`, "");
    expect(messages(tree({ "10-payments-and-membership.md": page("What it does", edited) }))).toHaveLength(1);
  });

  it("fails an unknown source", () => {
    const extra = "# X\n\n<!-- derived: no-such-list -->\n<!-- /derived -->\n";
    expect(messages(tree({ "x.md": extra }))).toEqual(['x.md: region "no-such-list" names no known source; known: legendary-perks']);
  });

  it("fails unbalanced markers", () => {
    expect(messages(tree({ "x.md": `${OPEN}\n- a\n` }))).toEqual(['x.md: region "legendary-perks" is never closed']);
    expect(messages(tree({ "x.md": `- a\n${CLOSE}\n` }))).toEqual(["x.md: `<!-- /derived -->` with no region open"]);
    expect(messages(tree({ "x.md": `${OPEN}\n${OPEN}\n${CLOSE}\n` }))).toContain(
      'x.md: region "legendary-perks" opens inside region "legendary-perks" (opened at line 1)',
    );
    expect(messages(tree({ "x.md": "text <!-- derived: legendary-perks --> inline\n" }))).toHaveLength(1);
  });

  it("fails a required region whose markers were deleted, even with its prose kept", () => {
    const kept = `# Page\n\n## What does Legendary give me?\n\n${body()}\n`;
    expect(messages(tree({ "help/hypium-and-membership.md": kept }))).toEqual([
      'help/hypium-and-membership.md: region "legendary-perks" is required under "## What does Legendary give me?" and is missing there',
    ]);
  });

  it("fails a required region moved out of its designated section", () => {
    const moved = page("What it does").replace("## What it does", "## What it does\n\nx\n\n## Somewhere else");
    expect(messages(tree({ "10-payments-and-membership.md": moved }))).toEqual([
      '10-payments-and-membership.md: region "legendary-perks" is required under "## What it does" and is missing there',
    ]);
  });

  it("does not count a third-level heading as leaving the section", () => {
    const nested = page("What it does").replace("Intro.", "### A subsection");
    expect(messages(tree({ "10-payments-and-membership.md": nested }))).toEqual([]);
  });

  it("rewrites a stale region to its source and leaves everything else byte-identical", () => {
    const stale = page("What it does", "- old perk");
    const { text, problems } = applyRegions("10-payments-and-membership.md", stale);
    expect(problems).toEqual([]);
    expect(text).toBe(page("What it does"));
  });
});
