/**
 * @purpose Proves every page the app routes to has been classified for the identity sheet (#1547): each route's first path segment is either one of the pages that never ask (`isSuppressedPath`) or named here as a page that asks, so a new page cannot ship asking a visitor for their name by default without someone deciding it should — the way `/support` (#1098) and `/report` (#1547) did.
 * @subsystem public-site
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LEGAL_SLUGS } from "@/generated/legal";
import { isSuppressedPath } from "@/lib/identity";

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP = resolve(__dirname, "..", "App.tsx");

/**
 * Pages where a visitor without a complete identity IS asked for their name
 * and pronouns. Adding a route means adding its first segment here or to
 * `SUPPRESSED_ROOTS` in `lib/identity.ts`: a page that must work before
 * anything is asked (sign-in, legal, support, the report intake) belongs in
 * the latter. "" is the home page.
 */
const ASKING_ROOTS = ["", "search", "facts", "submit", "profile", "check-email", "top-facts", "library", "hall-of-fame", "activity", "m", "o", "pricing"];

function routedRoots(): string[] {
  const src = readFileSync(APP, "utf8");
  const paths = [...src.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]);
  // The legal pages are routed from LEGAL_SLUGS in a loop, not as literals.
  paths.push(...LEGAL_SLUGS.map((s) => `/${s}`));
  return [...new Set(paths.map((p) => p.split("/").filter(Boolean)[0] ?? ""))];
}

describe("every routed page is classified for the identity sheet", () => {
  const roots = routedRoots();

  it("finds the route table", () => {
    expect(roots.length).toBeGreaterThan(10);
    expect(roots).toContain("report");
  });

  it.each(roots)("/%s either never asks or is a named asking page", (root) => {
    const suppressed = isSuppressedPath(`/${root}`);
    const asking = ASKING_ROOTS.includes(root);
    expect({ root, classified: suppressed !== asking }).toEqual({ root, classified: true });
  });
});
