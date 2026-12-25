import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { LEGAL_SLUGS } from "@/generated/legal";
import { MEMBER_HELP_PAGES } from "@/generated/memberHelp/manifest";
import { hasMemberHelpControl, memberHelpPageFor } from "./memberHelpMap";

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP = readFileSync(resolve(__dirname, "..", "..", "App.tsx"), "utf8");
const PAGES = new Set(MEMBER_HELP_PAGES.map((p) => p.slug));

/** The router's literal non-admin, non-help paths, with sample values for parameters. */
function routedPaths(): string[] {
  const out: string[] = [];
  for (const m of APP.matchAll(/<Route\s+path="(\/[^"]*)"/g)) {
    const path = m[1];
    if (path.startsWith("/admin") || path.startsWith("/help")) continue;
    out.push(path.replace(/\/:[a-zA-Z]+\?/g, "").replace(/:[a-zA-Z]+/g, "sample"));
  }
  return out;
}

describe("member help map", () => {
  it("reads the router (guards the assertions below)", () => {
    const paths = routedPaths();
    expect(paths.length).toBeGreaterThan(25);
    expect(paths).toContain("/");
    expect(paths).toContain("/support");
    // The creator page and the legal pages are routed without a literal path.
    expect(APP).toMatch(/component=\{CreatorPage\}/);
    expect(APP).toMatch(/LEGAL_SLUGS\.map/);
  });

  it("gives every routed member page a help page that exists", () => {
    const missing = routedPaths().filter((p) => !PAGES.has(memberHelpPageFor(p)));
    expect(missing).toEqual([]);
  });

  it("gives every route a help control except admin screens and help itself", () => {
    for (const p of routedPaths()) expect(hasMemberHelpControl(p), p).toBe(true);
    expect(hasMemberHelpControl("/admin")).toBe(false);
    expect(hasMemberHelpControl("/admin/facts")).toBe(false);
    expect(hasMemberHelpControl("/help")).toBe(false);
    expect(hasMemberHelpControl("/help/facts")).toBe(false);
  });

  it("answers each surface of the fact route with its own page", () => {
    expect(memberHelpPageFor("/facts/12")).toBe("facts");
    expect(memberHelpPageFor("/facts/12/overhype")).toBe("making-overhypes");
    expect(memberHelpPageFor("/facts/12/ai-image")).toBe("ai-images");
    expect(memberHelpPageFor("/facts/12/picture")).toBe("ai-images");
    expect(memberHelpPageFor("/o/abc")).toBe("making-overhypes");
    expect(memberHelpPageFor("/i/abc")).toBe("ai-images");
  });

  it("covers the routes the router builds without a literal path", () => {
    expect(memberHelpPageFor("/@someone")).toBe("your-profile");
    // The Facts page's tabs, and the old Top Facts addresses that open G.O.A.T (Issue #1616).
    for (const path of ["/hot", "/goat", "/fresh", "/discover", "/top-facts", "/hall-of-fame"]) expect(memberHelpPageFor(path)).toBe("home");
    for (const slug of LEGAL_SLUGS) expect(memberHelpPageFor(`/${slug}`)).toBe("privacy-and-terms");
    // The not-found page answers with Home's help.
    expect(memberHelpPageFor("/no-such-page")).toBe("home");
  });

  it("ignores the query and fragment", () => {
    expect(memberHelpPageFor("/support?category=billing")).toBe("contacting-us");
    expect(memberHelpPageFor("/profile#credits")).toBe("your-profile");
  });

  it("maps to every member help page at least once, so none is unreachable from a page", () => {
    const reached = new Set([...routedPaths(), "/@someone", ...LEGAL_SLUGS.map((s) => `/${s}`)].map(memberHelpPageFor));
    expect([...PAGES].filter((p) => !reached.has(p as never))).toEqual([]);
  });
});
