// @vitest-environment node
/**
 * @purpose Holds the weekly audit's rotation to the plan (#1933, Phase 3, *The weekly pass*, step 2): each pass reads three documents drawn in turn from the four trees; the position moves only when a pass completes, so an omitted week skips nothing; a document added since is reached in its place, one removed is passed over, and each tree wraps round; excluded agent documents are never drawn.
 * @subsystem public-site
 */
import { describe, it, expect } from "vitest";
import { pick, treeDocs, type Rotation } from "./audit-rotation";

const DOCS = [
  "ai-context/a.md", "ai-context/b.md", "engineering/c.md", "ai-context/strategy.md",
  "help/one.md", "help/two.md",
  "manual/1-x.md", "manual/README.md",
  "legal/privacy.md", "legal/terms.md",
];
const COVERAGE = { sections: {}, agent: { sections: {}, excluded: { "ai-context/strategy.md": { kind: "product-intent" as const, reason: "x" } } } };
const fresh = (): Rotation => ({ next: "agent", last: { agent: null, member: null, admin: null, legal: null }, passes: [] });
const trees = (docs = DOCS) => treeDocs(docs, COVERAGE);

describe("the audit rotation", () => {
  it("draws three documents in turn from the trees, never an excluded one", () => {
    const first = pick(fresh(), trees());
    expect(first.docs).toEqual(["ai-context/a.md", "help/one.md", "manual/1-x.md"]);
    const second = pick(first.after, trees());
    expect(second.docs).toEqual(["legal/privacy.md", "ai-context/b.md", "help/two.md"]);
    expect(trees().agent).not.toContain("ai-context/strategy.md");
  });

  it("skips nothing when a week is omitted: the position moves only with a completed pass", () => {
    const r = fresh();
    expect(pick(r, trees()).docs).toEqual(pick(r, trees()).docs);
  });

  it("wraps round a tree, reaches a document added since, and passes over one removed", () => {
    let r = fresh();
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) { const p = pick(r, trees()); seen.push(...p.docs); r = p.after; }
    // Every in-scope document is read within a rotation, and the agent tree has wrapped to its first.
    for (const d of DOCS.filter((d) => d !== "ai-context/strategy.md")) expect(seen).toContain(d);
    const afterA: Rotation = { ...fresh(), last: { agent: "ai-context/a.md", member: null, admin: null, legal: null } };
    expect(pick(afterA, trees()).docs[0]).toBe("ai-context/b.md");
    expect(pick(afterA, trees([...DOCS, "ai-context/aa.md"])).docs[0]).toBe("ai-context/aa.md");
    const removedLast: Rotation = { ...fresh(), last: { agent: "ai-context/gone.md", member: null, admin: null, legal: null } };
    expect(pick(removedLast, trees()).docs[0]).toBe("engineering/c.md");
  });
});
