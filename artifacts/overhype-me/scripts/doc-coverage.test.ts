// @vitest-environment node
/**
 * @purpose Holds `check:doc-coverage` and `docs:confirm` to the plan's Testing Plan (#1933, Phases 2 and 3). Phase 3: an untagged checkout change puts the agent document describing it on the worklist without failing the check, the item survives an omitted weekly pass and confirmation clears it; every agent document is declared or excluded, KITT's files are excluded as such, and directory and @subsystem sources track their files but not their tests. Phase 2: an edit inside a declared symbol or route fails while one outside it in the same file passes; editing a section's text without confirming it fails; a new heading with no entry, an entry for a vanished section and a missing or ambiguous source fail; confirmation names sections one by one, refuses a wildcard or "all", and writes only the lock, so a legal confirmation leaves the legal body, its generated module and versions.lock.json byte-identical; and the real trees pass.
 * @subsystem public-site
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  blockingOf, checkCoverage, confirmSections, readCoveredDocs, resolveSource, sectionsOf, sectionTextForHash, worklistOf,
  type Coverage, type Lock,
} from "./doc-coverage";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, "..", "..", "..");

const ROUTES = `
import { Router } from "express";
const router = Router();
export function cap(n: number) { return Math.min(n, 3); }
export const OTHER = "unrelated";
router.get("/things", (_req, res) => { res.json({ limit: cap(5) }); });
router.post("/things/checkout", (_req, res) => { res.json({ ok: true }); });
router.route("/things/:id").delete((_req, res) => { res.sendStatus(204); });
export default router;
`;

const FILES: Record<string, string> = {
  "docs/manual/help/things.md": "# Things\n\nIntro text.\n\n## How many things?\n\nUp to three.\n\n## Buying things\n\nCheckout works.\n",
  "docs/manual/README.md": "# Manual\n\nOrientation.\n",
  "docs/legal/terms.md": "---\ntitle: Terms\nversion: 2026-01-01\n---\n\nIntro.\n\n## 1. Payments\n\nWe charge you.\n",
  "docs/legal/versions.lock.json": '{"terms":{"version":"2026-01-01"}}\n',
  "artifacts/overhype-me/src/generated/legal/terms.ts": "export const terms = 'generated';\n",
  "api/routes.ts": ROUTES,
};

const COVERAGE: Coverage = {
  sections: {
    "help/things.md#_intro": { none: "orientation" },
    "help/things.md#How many things?": { covers: ["api/routes.ts#cap", "api/routes.ts#GET /things"] },
    "help/things.md#Buying things": { covers: ["api/routes.ts#POST /things/checkout"] },
    "manual/README.md#_intro": { none: "orientation" },
    "legal/terms.md#_intro": { none: "agreement boilerplate" },
    "legal/terms.md#1. Payments": { covers: ["api/routes.ts#POST /things/checkout"] },
  },
};

let root: string;
const write = (p: string, s: string) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), s); };
const read = (p: string) => readFileSync(join(root, p), "utf8");
const docs = () => readCoveredDocs(root);
const allKeys = (c: Coverage) => Object.keys(c.sections);
/** A lock confirming every section as the fixture stands. */
function confirmedLock(coverage = COVERAGE): Lock {
  const r = confirmSections({ repoRoot: root, docs: docs(), coverage, lock: { sections: {} }, keys: allKeys(coverage) });
  expect(r.errors).toEqual([]);
  return r.lock;
}
const problemsOf = (lock: Lock, coverage = COVERAGE) =>
  checkCoverage({ repoRoot: root, docs: docs(), coverage, lock }).map((p) => `${p.key}: ${p.message}${p.changed?.length ? ` [${p.changed.join("; ")}]` : ""}`);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "doc-coverage-"));
  for (const [p, s] of Object.entries(FILES)) write(p, s);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("covered sections", () => {
  it("passes a tree whose every section is declared and confirmed", () => {
    expect(problemsOf(confirmedLock())).toEqual([]);
  });

  it("fails an edit inside a declared symbol, naming the section and the source", () => {
    const lock = confirmedLock();
    write("api/routes.ts", ROUTES.replace("Math.min(n, 3)", "Math.min(n, 4)"));
    expect(problemsOf(lock)).toEqual(["help/things.md#How many things?: changed since it was last confirmed [api/routes.ts#cap]"]);
  });

  it("fails an edit inside a declared inline route handler, and only the sections declaring that route", () => {
    const lock = confirmedLock();
    write("api/routes.ts", ROUTES.replace("{ ok: true }", "{ ok: false }"));
    expect(problemsOf(lock)).toEqual([
      "help/things.md#Buying things: changed since it was last confirmed [api/routes.ts#POST /things/checkout]",
      "legal/terms.md#1. Payments: changed since it was last confirmed [api/routes.ts#POST /things/checkout]",
    ]);
  });

  it("passes an edit outside every declared symbol and route in the same file", () => {
    const lock = confirmedLock();
    write("api/routes.ts", ROUTES.replace('"unrelated"', '"still unrelated"').replace("204", "200"));
    expect(problemsOf(lock)).toEqual([]);
  });

  it("does not count comments or formatting inside a declared symbol as a change", () => {
    const lock = confirmedLock();
    write("api/routes.ts", ROUTES.replace("export function cap(n: number) { return Math.min(n, 3); }", "export function cap(n: number) {\n  // at most three\n  return Math.min(n, 3);\n}"));
    expect(problemsOf(lock)).toEqual([]);
  });

  it("does not count a JSDoc comment, on a declaration or at the top of a whole-file source, as a change", () => {
    const covered: Coverage = { sections: { ...COVERAGE.sections, "help/things.md#_intro": { covers: ["api/routes.ts"] } } };
    const lock = confirmedLock(covered);
    write("api/routes.ts", "/**\n * @purpose The things routes.\n */\n" + ROUTES.replace("export function cap", "/** At most three. */\nexport function cap"));
    expect(problemsOf(lock, covered)).toEqual([]);
  });

  it("fails an edit to a covered section's text that is not confirmed, and passes once it is", () => {
    const lock = confirmedLock();
    write("docs/manual/help/things.md", FILES["docs/manual/help/things.md"].replace("Up to three.", "Up to three. You can also get unlimited things."));
    expect(problemsOf(lock)).toEqual(["help/things.md#How many things?: changed since it was last confirmed [the section's own text]"]);
    const again = confirmSections({ repoRoot: root, docs: docs(), coverage: COVERAGE, lock, keys: ["help/things.md#How many things?"] });
    expect(again.errors).toEqual([]);
    expect(problemsOf(again.lock)).toEqual([]);
  });

  it("fails an edit to a `none` section's text too, so new prose cannot bring in an unexamined claim", () => {
    const lock = confirmedLock();
    write("docs/manual/help/things.md", FILES["docs/manual/help/things.md"].replace("Intro text.", "Intro text. Things refund automatically."));
    expect(problemsOf(lock)).toEqual(["help/things.md#_intro: changed since it was last confirmed [the section's own text]"]);
  });

  it("fails a new heading with no entry", () => {
    const lock = confirmedLock();
    write("docs/manual/help/things.md", FILES["docs/manual/help/things.md"] + "\n## Refunds\n\nAlways.\n");
    expect(problemsOf(lock)).toContain("help/things.md#Refunds: this section has no entry in docs/doc-coverage/coverage.json: declare what it `covers`, or `none` with a reason");
  });

  it("fails an entry naming a section that no longer exists", () => {
    const lock = confirmedLock();
    write("docs/manual/help/things.md", FILES["docs/manual/help/things.md"].replace("## Buying things", "## Purchasing things"));
    const p = problemsOf(lock);
    expect(p).toContain("help/things.md#Buying things: coverage.json names a section that no longer exists; remove or rename the entry");
    expect(p).toContain("help/things.md#Purchasing things: this section has no entry in docs/doc-coverage/coverage.json: declare what it `covers`, or `none` with a reason");
  });

  it("fails a section that was declared but never confirmed", () => {
    const lock = confirmedLock();
    delete lock.sections["help/things.md#Buying things"];
    expect(problemsOf(lock)).toEqual(["help/things.md#Buying things: this section has never been confirmed"]);
  });

  it("fails a source added to or dropped from a declaration until it is confirmed", () => {
    const lock = confirmedLock();
    const widened: Coverage = { sections: { ...COVERAGE.sections, "help/things.md#Buying things": { covers: ["api/routes.ts#POST /things/checkout", "api/routes.ts#OTHER"] } } };
    expect(problemsOf(lock, widened)).toEqual(["help/things.md#Buying things: changed since it was last confirmed [api/routes.ts#OTHER (newly declared)]"]);
  });

  it("fails a missing file, a missing symbol, a missing route, and an ambiguous route", () => {
    write("api/dup.ts", `const r = { get: (..._a: unknown[]) => 0 };\nr.get("/x", () => 1);\nr.get("/x", () => 2);\n`);
    expect(resolveSource(root, "api/nope.ts")).toMatchObject({ ok: false, message: '"api/nope.ts" does not exist' });
    expect(resolveSource(root, "api/routes.ts#nope")).toMatchObject({ ok: false });
    expect(resolveSource(root, "api/routes.ts#PUT /things")).toMatchObject({ ok: false });
    expect(resolveSource(root, "api/dup.ts#GET /x")).toMatchObject({ ok: false, message: '"api/dup.ts#GET /x" is ambiguous: 2 registrations of GET /x in api/dup.ts' });
    expect(resolveSource(root, "api/routes.ts#DELETE /things/:id")).toMatchObject({ ok: true });
    expect(resolveSource(root, "../outside.ts")).toMatchObject({ ok: false });
  });

  it("fails a `covers` entry with no sources and a `none` entry with no reason", () => {
    const bad: Coverage = { sections: { ...COVERAGE.sections, "help/things.md#_intro": { none: " " }, "help/things.md#Buying things": { covers: [] } } };
    const p = problemsOf(confirmedLock(), bad);
    expect(p.some((m) => m.startsWith("help/things.md#_intro: a `none` entry needs"))).toBe(true);
    expect(p.some((m) => m.startsWith("help/things.md#Buying things: a `covers` entry must name"))).toBe(true);
  });

  it("subdivides a section at third level once an entry names one of its parts", () => {
    write("docs/manual/help/things.md", "# Things\n\n## Buying things\n\nLead.\n\n### By card\n\nCard.\n\n### By invoice\n\nInvoice.\n");
    const sub: Coverage = { sections: { "help/things.md#Buying things > By card": { covers: ["api/routes.ts#POST /things/checkout"] } } };
    const keys = sectionsOf("help/things.md", read("docs/manual/help/things.md"), new Set(["help/things.md#Buying things"])).map((s) => s.key);
    expect(keys).toEqual(["help/things.md#_intro", "help/things.md#Buying things", "help/things.md#Buying things > By card", "help/things.md#Buying things > By invoice"]);
    const p = checkCoverage({ repoRoot: root, docs: docs(), coverage: sub, lock: { sections: {} } }).map((x) => x.key);
    expect(p).toContain("help/things.md#Buying things > By invoice");
  });

  it("leaves a derived region's text out of the section's fingerprint", () => {
    const a = "## X\n\nLead.\n\n<!-- derived: legendary-perks -->\n- one\n<!-- /derived -->\n";
    const b = "## X\n\nLead.\n\n<!-- derived: legendary-perks -->\n- one\n- two\n<!-- /derived -->\n";
    expect(sectionTextForHash(a)).toBe(sectionTextForHash(b));
  });

  it("does not read a legal page's front matter as a heading", () => {
    expect(sectionsOf("legal/terms.md", read("docs/legal/terms.md")).map((s) => s.heading)).toEqual(["_intro", "1. Payments"]);
  });
});

describe("docs:confirm", () => {
  it("refuses a wildcard, \"all\", nothing, an unknown section and an undeclared one", () => {
    const run = (keys: string[], coverage = COVERAGE) => confirmSections({ repoRoot: root, docs: docs(), coverage, lock: { sections: {} }, keys }).errors;
    expect(run(["help/things.md#*"])[0]).toMatch(/no wildcard/);
    expect(run(["all"])[0]).toMatch(/no wildcard and no "all"/);
    expect(run(["help/things.md"])[0]).toMatch(/<doc>#<heading>/);
    expect(run([])[0]).toMatch(/at least one section/);
    expect(run(["help/things.md#Nope"])[0]).toMatch(/names no single section/);
    expect(run(["help/things.md#Buying things"], { sections: {} })[0]).toMatch(/no entry in coverage.json/);
  });

  it("confirms only the sections it names", () => {
    const lock = confirmedLock();
    write("api/routes.ts", ROUTES.replace("{ ok: true }", "{ ok: false }"));
    const r = confirmSections({ repoRoot: root, docs: docs(), coverage: COVERAGE, lock, keys: ["help/things.md#Buying things"] });
    expect(problemsOf(r.lock)).toEqual(["legal/terms.md#1. Payments: changed since it was last confirmed [api/routes.ts#POST /things/checkout]"]);
  });

  it("writes only the lock: a legal confirmation leaves the legal body, its generated module and versions.lock.json byte-identical", () => {
    mkdirSync(join(root, "docs/doc-coverage"), { recursive: true });
    writeFileSync(join(root, "docs/doc-coverage/coverage.json"), JSON.stringify(COVERAGE));
    const guarded = ["docs/legal/terms.md", "docs/legal/versions.lock.json", "artifacts/overhype-me/src/generated/legal/terms.ts"];
    const before = guarded.map(read);
    execFileSync(resolve(__dirname, "..", "node_modules", ".bin", "tsx"), [resolve(__dirname, "confirm-doc-coverage.ts"), "legal/terms.md#1. Payments", "legal/terms.md#_intro"], {
      env: { ...process.env, DOC_COVERAGE_ROOT: root }, stdio: "pipe",
    });
    expect(guarded.map(read)).toEqual(before);
    const lock = JSON.parse(read("docs/doc-coverage/coverage.lock.json")) as Lock;
    expect(Object.keys(lock.sections)).toEqual(["legal/terms.md#1. Payments", "legal/terms.md#_intro"]);
  });
});

describe("the real trees", () => {
  it("pass check:doc-coverage on this revision", () => {
    const dir = resolve(REPO, "docs", "doc-coverage");
    const coverage = JSON.parse(readFileSync(resolve(dir, "coverage.json"), "utf8")) as Coverage;
    const lockPath = resolve(dir, "coverage.lock.json");
    const lock = existsSync(lockPath) ? (JSON.parse(readFileSync(lockPath, "utf8")) as Lock) : { sections: {} };
    // Agent documents may sit on the worklist: that is for the weekly pass, and fails nothing.
    expect(blockingOf(checkCoverage({ repoRoot: REPO, docs: readCoveredDocs(REPO), coverage, lock })).map((p) => `${p.key}: ${p.message}`)).toEqual([]);
  }, 120_000);
});

// ── Phase 3: agent-facing docs are a worklist ────────────────────────────────

const CHECKOUT = `
import { Router } from "express";
const router = Router();
router.post("/pay", (_req, res) => { res.json({ link: true }); });
export default router;
`;

const AGENT_FILES: Record<string, string> = {
  "api/checkout.ts": CHECKOUT,
  "api/billing/plans.ts": "export const PLANS = ['monthly', 'annual'];\n",
  "api/billing/plans.test.ts": "it('has plans', () => {});\n",
  "lib/feed/feed.ts": "/**\n * @purpose The feed.\n * @subsystem community\n */\nexport const FEED = 1;\n",
  "lib/feed/__tests__/feed.test.ts": "/**\n * @subsystem community\n */\nit('feeds', () => {});\n",
  "docs/ai-context/payments.md": "# Payments\n\nCheckout keeps Link's save option on.\n",
  "docs/ai-context/community.md": "# Community\n\n## The feed\n\nIt lists things.\n",
  "docs/ai-context/strategy.md": "# Strategy\n\nWhat we sell.\n",
  "docs/ai-context/rules.md": "# Rules\n\n<!-- SYNCED FROM KITT — do not edit in a consumer repo. -->\n\nRules.\n",
  "docs/engineering/runbook.md": "# Runbook\n\nNothing about code.\n",
};

const AGENT: Coverage = {
  sections: COVERAGE.sections,
  agent: {
    sections: {
      "ai-context/payments.md": { covers: ["api/checkout.ts#POST /pay", "api/billing/"] },
      "ai-context/community.md#_intro": { none: "orientation" },
      "ai-context/community.md#The feed": { covers: ["lib/feed/feed.ts", "@subsystem:community"] },
      "engineering/runbook.md": { none: "a procedure with no claim about code" },
    },
    excluded: {
      "ai-context/strategy.md": { kind: "product-intent", reason: "what is sold, set by David" },
      "ai-context/rules.md": { kind: "kitt", reason: "KITT keeps it current" },
    },
  },
};

const agentKeys = (c: Coverage) => [...Object.keys(c.sections), ...Object.keys(c.agent?.sections ?? {})];
function confirmedAgentLock(coverage = AGENT): Lock {
  const r = confirmSections({ repoRoot: root, docs: docs(), coverage, lock: { sections: {} }, keys: agentKeys(coverage) });
  expect(r.errors).toEqual([]);
  return r.lock;
}
const split = (lock: Lock, coverage = AGENT) => {
  const all = checkCoverage({ repoRoot: root, docs: docs(), coverage, lock });
  const fmt = (ps: typeof all) => ps.map((p) => `${p.key}: ${p.message}${p.changed?.length ? ` [${p.changed.join("; ")}]` : ""}`);
  return { blocking: fmt(blockingOf(all)), worklist: fmt(worklistOf(all)) };
};

describe("agent-facing docs", () => {
  beforeEach(() => { for (const [p, t] of Object.entries(AGENT_FILES)) write(p, t); });

  it("passes with an empty worklist when every agent document is declared or excluded and confirmed", () => {
    expect(split(confirmedAgentLock())).toEqual({ blocking: [], worklist: [] });
  });

  it("puts an untagged checkout change on the worklist, keeps it through an omitted pass, and clears it on confirmation", () => {
    const lock = confirmedAgentLock();
    write("api/checkout.ts", CHECKOUT.replace("{ link: true }", "{ link: false }"));
    const first = split(lock);
    expect(first.blocking).toEqual([]);
    expect(first.worklist).toEqual(["ai-context/payments.md: changed since it was last confirmed [api/checkout.ts#POST /pay]"]);
    // The weekly pass is skipped: another change lands and nothing is confirmed. The item is computed against the lock, so it is still there.
    write("lib/feed/feed.ts", AGENT_FILES["lib/feed/feed.ts"].replace("FEED = 1", "FEED = 2"));
    expect(split(lock).worklist).toEqual([
      "ai-context/community.md#The feed: changed since it was last confirmed [lib/feed/feed.ts; @subsystem:community]",
      "ai-context/payments.md: changed since it was last confirmed [api/checkout.ts#POST /pay]",
    ]);
    // A document declared whole is confirmed by its own key.
    const r = confirmSections({ repoRoot: root, docs: docs(), coverage: AGENT, lock, keys: ["ai-context/payments.md"] });
    expect(r.errors).toEqual([]);
    expect(split(r.lock).worklist).toEqual(["ai-context/community.md#The feed: changed since it was last confirmed [lib/feed/feed.ts; @subsystem:community]"]);
  });

  it("lists editing an agent document's text without confirming it", () => {
    const lock = confirmedAgentLock();
    write("docs/ai-context/payments.md", "# Payments\n\nCheckout turns Link off.\n");
    expect(split(lock).worklist).toEqual(["ai-context/payments.md: changed since it was last confirmed [the document's own text]"]);
  });

  it("tracks a directory's files and their names, but not its tests", () => {
    const lock = confirmedAgentLock();
    write("api/billing/plans.test.ts", "it('changed', () => {});\n");
    expect(split(lock).worklist).toEqual([]);
    write("api/billing/discounts.ts", "export const NONE = 0;\n");
    expect(split(lock).worklist).toEqual(["ai-context/payments.md: changed since it was last confirmed [api/billing/]"]);
  });

  it("tracks an @subsystem tag's files, a newly tagged file included, but not tagged tests", () => {
    const lock = confirmedAgentLock();
    write("lib/feed/__tests__/feed.test.ts", "/**\n * @subsystem community\n */\nit('changed', () => {});\n");
    expect(split(lock).worklist).toEqual([]);
    write("lib/other.ts", "/**\n * @subsystem community\n */\nexport const X = 1;\n");
    expect(split(lock).worklist).toEqual(["ai-context/community.md#The feed: changed since it was last confirmed [@subsystem:community]"]);
  });

  it("reports a tag no file carries, and refuses a tag standing alone", () => {
    const tagless: Coverage = { ...AGENT, agent: { ...AGENT.agent!, sections: { ...AGENT.agent!.sections, "ai-context/community.md#The feed": { covers: ["lib/feed/feed.ts", "@subsystem:nobody"] } } } };
    expect(split({ sections: {} }, tagless).worklist).toContain('ai-context/community.md#The feed: "@subsystem:nobody": no file carries @subsystem nobody');
    const alone: Coverage = { ...AGENT, agent: { ...AGENT.agent!, sections: { ...AGENT.agent!.sections, "ai-context/community.md#The feed": { covers: ["@subsystem:community"] } } } };
    expect(split(confirmedAgentLock(), alone).blocking).toEqual(["ai-context/community.md#The feed: an @subsystem tag only supplements explicit sources; name at least one file, directory, symbol or route"]);
  });

  it("puts an agent document whose source has gone on the worklist, and refuses to confirm it until the declaration is mended", () => {
    const lock = confirmedAgentLock();
    rmSync(join(root, "api/checkout.ts"));
    expect(split(lock)).toEqual({ blocking: [], worklist: ['ai-context/payments.md: "api/checkout.ts" does not exist'] });
    expect(confirmSections({ repoRoot: root, docs: docs(), coverage: AGENT, lock, keys: ["ai-context/payments.md"] }).errors).toEqual(['"ai-context/payments.md": "api/checkout.ts" does not exist']);
  });

  it("fails a new agent document that is neither declared nor excluded, once", () => {
    write("docs/engineering/new-runbook.md", "# New\n\n## Step one\n\nDo it.\n");
    expect(split(confirmedAgentLock()).blocking).toEqual(["engineering/new-runbook.md: a new agent document: declare what it covers in coverage.json's agent.sections, or list it in agent.excluded with its kind"]);
  });

  it("verifies the exclusions against the directories", () => {
    const lock = confirmedAgentLock();
    const ex = (excluded: NonNullable<Coverage["agent"]>["excluded"], sections = AGENT.agent!.sections): Coverage => ({ ...AGENT, agent: { sections, excluded } });
    const base = AGENT.agent!.excluded;
    expect(split(lock, ex({ ...base, "ai-context/gone.md": { kind: "process", reason: "x" } })).blocking).toEqual(["ai-context/gone.md: agent.excluded names a document that does not exist; remove the exclusion"]);
    expect(split(lock, ex({ "ai-context/strategy.md": base["ai-context/strategy.md"] })).blocking).toEqual(['ai-context/rules.md: carries "SYNCED FROM KITT", so it is KITT\'s to keep current: exclude it with kind "kitt"']);
    expect(split(lock, ex({ ...base, "ai-context/strategy.md": { kind: "kitt", reason: "x" } })).blocking).toEqual(['ai-context/strategy.md: is excluded as "kitt" but does not carry "SYNCED FROM KITT"']);
    expect(split(lock, ex({ ...base, "ai-context/payments.md": { kind: "process", reason: "x" } })).blocking).toEqual(["ai-context/payments.md: both declared and excluded; choose one"]);
  });

  it("fails a document declared both whole and section by section", () => {
    const both: Coverage = { ...AGENT, agent: { ...AGENT.agent!, sections: { ...AGENT.agent!.sections, "ai-context/payments.md#_intro": { none: "x" } } } };
    expect(split(confirmedAgentLock(), both).blocking).toContain("ai-context/payments.md: declared both whole and section by section; choose one");
  });

  it("exits 0 with a worklist and 1 on a blocking problem", () => {
    mkdirSync(join(root, "docs/doc-coverage"), { recursive: true });
    writeFileSync(join(root, "docs/doc-coverage/coverage.json"), JSON.stringify(AGENT));
    writeFileSync(join(root, "docs/doc-coverage/coverage.lock.json"), JSON.stringify(confirmedAgentLock()));
    write("api/checkout.ts", CHECKOUT.replace("{ link: true }", "{ link: false }"));
    const run = () => execFileSync(resolve(__dirname, "..", "node_modules", ".bin", "tsx"), [resolve(__dirname, "check-doc-coverage.ts"), "--json"], { env: { ...process.env, DOC_COVERAGE_ROOT: root }, stdio: "pipe", encoding: "utf8" });
    const ok = JSON.parse(run()) as { blocking: unknown[]; worklist: { key: string }[] };
    expect(ok.blocking).toEqual([]);
    expect(ok.worklist.map((w) => w.key)).toEqual(["ai-context/payments.md"]);
    write("docs/engineering/new-runbook.md", "# New\n");
    expect(() => run()).toThrow();
  });
});
