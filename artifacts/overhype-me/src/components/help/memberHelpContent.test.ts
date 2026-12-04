/**
 * @purpose Holds the generated member help bundle to what the plan promises (launch Phase 13, increment 5): it never reaches an operator chapter or an admin screen, every page names a real contact category, every page has a working `/help` address in its links, and every tip's words are exactly its help section's opening paragraph in docs/manual/help/.
 * @subsystem public-site
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { MEMBER_HELP_PAGES } from "@/generated/memberHelp/manifest";
import { MEMBER_TIPS } from "@/generated/memberHelp/tips";
import { MEMBER_TIP_IDS } from "@/generated/memberHelp/tipIds";
import { SUPPORT_CATEGORIES } from "@/lib/supportCategories";

const __dirname = dirname(fileURLToPath(import.meta.url));
const GENERATED = resolve(__dirname, "..", "..", "generated", "memberHelp", "content");
const SOURCE = resolve(__dirname, "..", "..", "..", "..", "..", "docs", "manual", "help");

const htmlOf = (file: string) => readFileSync(resolve(GENERATED, file), "utf8");
const contentFiles = readdirSync(GENERATED);

describe("generated member help", () => {
  it("has one content module per page plus the index", () => {
    expect(contentFiles.sort()).toEqual(["_index.ts", ...MEMBER_HELP_PAGES.map((p) => `${p.slug}.ts`)].sort());
  });

  it("never links to an operator chapter, an admin screen or the repository", () => {
    for (const f of contentFiles) {
      const html = htmlOf(f);
      expect(html, f).not.toMatch(/href=\\?"\/admin/);
      expect(html, f).not.toMatch(/github\.com/);
      expect(html, f).not.toMatch(/\.md[#"\\]/);
    }
  });

  it("links within help only to pages that exist", () => {
    const slugs = new Set(MEMBER_HELP_PAGES.map((p) => p.slug));
    for (const f of contentFiles) {
      for (const m of htmlOf(f).matchAll(/data-help-page=\\?"([^"\\]*)/g)) {
        expect(m[1] === "" || slugs.has(m[1]), `${f} links to help page "${m[1]}"`).toBe(true);
      }
    }
  });

  it("gives every page a real contact category", () => {
    const valid = SUPPORT_CATEGORIES.map((c) => c.value as string);
    for (const p of MEMBER_HELP_PAGES) expect(valid, p.slug).toContain(p.supportCategory);
  });

  it("makes every tip the opening paragraph of the section it names, word for word", () => {
    expect(MEMBER_TIP_IDS.length).toBeGreaterThan(0);
    for (const id of MEMBER_TIP_IDS) {
      const tip = MEMBER_TIPS[id];
      const src = readFileSync(resolve(SOURCE, `${tip.page}.md`), "utf8");
      const lines = src.split("\n");
      const at = lines.findIndex((l) => l === `## ${tip.title}`);
      expect(at, `${id}: heading "${tip.title}" is in the source`).toBeGreaterThan(-1);
      const para: string[] = [];
      for (let i = at + 1; i < lines.length; i++) {
        if (lines[i].trim() === "" && para.length === 0) continue;
        if (lines[i].trim() === "") break;
        para.push(lines[i].trim());
      }
      const plain = para.join(" ").replace(/\*\*|\*|`/g, "");
      expect(tip.text, id).toBe(plain);
    }
  });
});
