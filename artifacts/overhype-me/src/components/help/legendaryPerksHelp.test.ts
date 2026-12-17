// @vitest-environment node
/**
 * @purpose The automated perk check (#1933, Phase 1a): the member help answer "What does Legendary give me?" and admin help chapter 10 as built carry every Legendary perk Pricing lists and the Monthly/Annual Hypium distinction, and their sources pass the tuning-language and currency checks, so nobody has to compare them with Pricing by eye.
 * @subsystem membership
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { LEGENDARY_PERKS } from "@/components/pricing/legendaryPerks";
// @ts-expect-error -- repository scripts are plain ESM without type declarations
import { scanText } from "../../../../../scripts/check-manual-tuning-language.mjs";
// @ts-expect-error -- repository scripts are plain ESM without type declarations
import { scanProse } from "../../../../../scripts/check-currency-word.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MANUAL = resolve(__dirname, "..", "..", "..", "..", "..", "docs", "manual");

/** The built page's readable text: tags dropped, entities decoded, whitespace collapsed. */
function readable(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

/** The text of one `<h2>` section of a built page. */
function section(html: string, heading: string): string {
  const parts = html.split(/<h2[^>]*>/);
  const hit = parts.find((p) => readable(p.split("</h2>")[0]).trim() === heading);
  if (!hit) throw new Error(`no section "${heading}"`);
  return readable(hit);
}

const pages = [
  {
    name: "member help, What does Legendary give me?",
    source: "help/hypium-and-membership.md",
    load: () => import("@/generated/memberHelp/content/hypium-and-membership"),
    heading: "What does Legendary give me?",
  },
  {
    name: "admin help chapter 10, What it does",
    source: "10-payments-and-membership.md",
    load: () => import("@/generated/help/content/10-payments-and-membership"),
    heading: "What it does",
  },
];

describe.each(pages)("$name", ({ source, load, heading }) => {
  it("lists every Legendary perk exactly as Pricing words it", async () => {
    const text = section((await load()).html, heading);
    for (const perk of LEGENDARY_PERKS) expect(text).toContain(perk);
  });

  it("says Hypium comes every month on Monthly and up front on Annual", async () => {
    const text = section((await load()).html, heading);
    expect(text).toMatch(/every month on Monthly/);
    expect(text).toMatch(/up front on Annual/);
    expect(text).not.toMatch(/Hypium every month/);
  });

  it("passes the tuning-language and currency checks", () => {
    const raw = readFileSync(resolve(MANUAL, source), "utf8");
    expect(scanText(raw)).toEqual([]);
    expect(scanProse(`docs/manual/${source}`, raw)).toEqual([]);
  });
});
