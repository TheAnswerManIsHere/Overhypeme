// @vitest-environment node
/**
 * @purpose Holds `check:doc-coverage` and `docs:confirm` to the plan's Testing Plan (#1933, Phases 2 and 3). Phase 3: an untagged checkout change puts the agent document describing it on the worklist without failing the check, the item survives an omitted weekly pass and confirmation clears it; every agent document is declared or excluded, KITT's files are excluded as such, and directory and @subsystem sources track their files but not their tests. Phase 2: an edit inside a declared symbol or route fails while one outside it in the same file passes; editing a section's text without confirming it fails; a new heading with no entry, an entry for a vanished section and a missing or ambiguous source fail; confirmation names sections one by one, refuses a wildcard or "all", and writes nothing else, so a legal confirmation leaves the legal body, its generated module and versions.lock.json byte-identical; and the real trees' declarations hold. #1971: each branch confirms in a file of its own, so two that change the same code merge without a conflict and without confirming again.
 * @subsystem public-site
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  blockingOf, checkCoverage, confirmSections, readCoveredDocs, resolveSource, sectionsOf, sectionTextForHash, worklistOf,
  type Coverage, type Lock,
} from "./doc-coverage";
import { branchProblems, checkoutProblems, confirmOnBranch } from "./doc-coverage-git";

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
});

describe("the real trees", () => {
  it("declare every section, with sources that resolve", () => {
    const coverage = JSON.parse(readFileSync(resolve(REPO, "docs/doc-coverage/coverage.json"), "utf8")) as Coverage;
    // Whether a change was confirmed is the check's to say, with the commits to compare; `changed` marks those.
    const problems = blockingOf(checkCoverage({ repoRoot: REPO, docs: readCoveredDocs(REPO), coverage, lock: { sections: {} } })).filter((p) => !p.changed);
    expect(problems.map((p) => `${p.key}: ${p.message}`)).toEqual([]);
  }, 120_000);
});

// ── The commands, in a git repository: each branch confirms in its own file (#1971) ──

describe("confirming on a branch", () => {
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...a], { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  const commit = (message = "c") => { git("add", "-A"); git("commit", "-qm", message); return git("rev-parse", "HEAD"); };
  const confirm = (...keys: string[]) => expect(confirmOnBranch(root, keys).errors).toEqual([]);
  /** The sections the check blocks on: the working tree against `main`, or as CI compares two commits. */
  const blocked = (base = "", head = "") => {
    vi.stubEnv("DOC_COVERAGE_BASE", base);
    vi.stubEnv("DOC_COVERAGE_HEAD", head);
    return branchProblems(root).map((p) => p.key);
  };
  const declarations = () => checkoutProblems(root, COVERAGE, { sections: {} }).map((p) => p.key);
  /** The real command, its exit status and what it said. */
  const command = (...args: string[]) => spawnSync(resolve(__dirname, "..", "node_modules", ".bin", "tsx"), [resolve(__dirname, "check-doc-coverage.ts"), ...args], { env: { ...process.env, DOC_COVERAGE_BASE: "", DOC_COVERAGE_HEAD: "", DOC_COVERAGE_ROOT: root }, encoding: "utf8" });
  const files = () => (existsSync(join(root, "docs/doc-coverage/confirmed")) ? readdirSync(join(root, "docs/doc-coverage/confirmed")).sort() : []);
  const BUYING = "help/things.md#Buying things";
  const PAYMENTS = "legal/terms.md#1. Payments";
  const HOW_MANY = "help/things.md#How many things?";
  const checkout = (body: string) => write("api/routes.ts", ROUTES.replace("{ ok: true }", body));

  beforeEach(() => {
    write("docs/doc-coverage/coverage.json", JSON.stringify(COVERAGE));
    git("init", "-qb", "main");
    commit("main");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-qb", "a");
    vi.stubEnv("DOC_COVERAGE_BASE", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("asks a branch for what it changed, and passes once each section is confirmed by name", () => {
    expect(blocked()).toEqual([]);
    checkout("{ ok: false }");
    expect(blocked()).toEqual([BUYING, PAYMENTS]);
    confirm(BUYING);
    expect(blocked()).toEqual([PAYMENTS]);
    confirm(PAYMENTS);
    expect(blocked()).toEqual([]);
    // The second confirmation joined the first file.
    expect(files()).toHaveLength(1);
  });

  it("asks again when the code changes after it was confirmed", () => {
    checkout("{ ok: false }");
    confirm(BUYING, PAYMENTS);
    commit();
    checkout("{ ok: null }");
    expect(blocked()).toEqual([BUYING, PAYMENTS]);
  });

  it("does not take a confirmation already on main, or an edit to its file, for this branch's own", () => {
    checkout("{ ok: false }");
    confirm(BUYING, PAYMENTS);
    commit();
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-qb", "b");
    expect(blocked()).toEqual([]);
    const [old] = files();
    checkout("{ ok: null }");
    expect(blocked()).toEqual([BUYING, PAYMENTS]);
    confirm(BUYING, PAYMENTS);
    const [own] = files().filter((f) => f !== old);
    write(`docs/doc-coverage/confirmed/${old}`, read(`docs/doc-coverage/confirmed/${own}`));
    rmSync(join(root, "docs/doc-coverage/confirmed", own));
    expect(blocked()).toEqual([BUYING, PAYMENTS]);
  });

  it("lets two branches that changed the same code both merge: no conflict, and neither is asked again", () => {
    const base = git("rev-parse", "main");
    write("api/routes.ts", ROUTES.replace("Math.min(n, 3)", "Math.min(n, 4)"));
    confirm(HOW_MANY);
    const a = commit("a");
    git("checkout", "-qb", "b", "main");
    // The same section's other source, and the same file.
    write("api/routes.ts", ROUTES.replace("limit: cap(5)", "limit: cap(6)"));
    confirm(HOW_MANY);
    const b = commit("b");
    git("checkout", "-q", "main");
    git("merge", "-q", "--squash", "a");
    commit("a (#1)");
    git("merge", "-q", "--no-ff", "-m", "test merge", "b");
    expect(files()).toHaveLength(2);
    // As CI compares them: the checkout is the merge, the commits are the branch's own.
    expect(blocked(base, b)).toEqual([]);
    expect(blocked(base, a)).toEqual([]);
    expect(declarations()).toEqual([]);
  });

  it("does not ask again for another pull request's change once main is merged into the branch", () => {
    write("api/routes.ts", ROUTES.replace("Math.min(n, 3)", "Math.min(n, 4)"));
    confirm(HOW_MANY);
    commit("a");
    git("checkout", "-qb", "b", "main");
    write("api/routes.ts", ROUTES.replace("limit: cap(5)", "limit: cap(6)"));
    confirm(HOW_MANY);
    commit("b");
    git("checkout", "-q", "main");
    git("merge", "-q", "--squash", "a");
    commit("a (#1)");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-q", "b");
    git("merge", "-q", "--no-edit", "main");
    expect(blocked()).toEqual([]);
    // Its own change still counts as its own.
    write("api/routes.ts", read("api/routes.ts").replace("limit: cap(6)", "limit: cap(7)"));
    expect(blocked()).toEqual([HOW_MANY]);
  });

  it.each([["1.json", "2.json"], ["2.json", "1.json"]])("keeps what each of two combined branches confirmed (%s, then %s)", (first, second) => {
    const file = (name: string) => `docs/doc-coverage/confirmed/${name}`;
    const CAP = ["Math.min(n, 3)", "Math.min(n, 4)"] as const;
    const LIMIT = ["limit: cap(5)", "limit: cap(6)"] as const;
    const branch = (from: string, to: string, name: string) => {
      write("api/routes.ts", ROUTES.replace(from, to));
      confirm(HOW_MANY);
      const text = read(file(files()[0]));
      rmSync(join(root, "docs/doc-coverage/confirmed"), { recursive: true });
      return () => write(file(name), text);
    };
    const one = branch(...CAP, first);
    const two = branch(...LIMIT, second);
    one(); two();
    const both = ROUTES.replace(...CAP).replace(...LIMIT);
    write("api/routes.ts", both);
    expect(blocked()).toEqual([]);
    // Either change put back is still asked for.
    write("api/routes.ts", ROUTES.replace(...LIMIT));
    expect(blocked()).toEqual([HOW_MANY]);
    write("api/routes.ts", ROUTES.replace(...CAP));
    expect(blocked()).toEqual([HOW_MANY]);
    // Confirming another section folds the files together and loses neither.
    write("api/routes.ts", both);
    confirm(BUYING);
    expect(files()).toHaveLength(1);
    expect(blocked()).toEqual([]);
  });

  it("asks when two files confirm the same part differently, until the section is confirmed again", () => {
    checkout("{ ok: false }");
    confirm(BUYING, PAYMENTS);
    const old = read(`docs/doc-coverage/confirmed/${files()[0]}`);
    checkout("{ ok: null }");
    confirm(BUYING, PAYMENTS);
    write("docs/doc-coverage/confirmed/0.json", old);
    expect(blocked()).toEqual([BUYING, PAYMENTS]);
    confirm(BUYING, PAYMENTS);
    expect(blocked()).toEqual([]);
  });

  it("asks again when the code is put back after the section was confirmed against it", () => {
    checkout("{ ok: false }");
    write("docs/manual/help/things.md", FILES["docs/manual/help/things.md"].replace("Checkout works.", "Checkout is off."));
    confirm(BUYING, PAYMENTS);
    expect(blocked()).toEqual([]);
    checkout("{ ok: true }");
    expect(blocked()).toEqual([BUYING, PAYMENTS]);
  });

  it("asks for a source dropped from a declaration, and passes once that is confirmed", () => {
    write("docs/doc-coverage/coverage.json", JSON.stringify({ sections: { ...COVERAGE.sections, [HOW_MANY]: { covers: ["api/routes.ts#cap"] } } }));
    expect(blocked()).toEqual([HOW_MANY]);
    confirm(HOW_MANY);
    expect(blocked()).toEqual([]);
  });

  it("asks for a new section, a changed declaration and edited text, and for nothing when a section goes", () => {
    write("docs/manual/help/things.md", FILES["docs/manual/help/things.md"].replace("Intro text.", "New intro.") + "\n## Refunds\n\nAlways.\n");
    const sections: Coverage["sections"] = { ...COVERAGE.sections, [BUYING]: { covers: ["api/routes.ts#POST /things/checkout", "api/routes.ts#OTHER"] }, "help/things.md#Refunds": { none: "a promise" } };
    delete sections["legal/terms.md#1. Payments"];
    write("docs/legal/terms.md", FILES["docs/legal/terms.md"].replace(/## 1[^]*$/, ""));
    write("docs/doc-coverage/coverage.json", JSON.stringify({ sections }));
    expect(blocked()).toEqual(["help/things.md#_intro", BUYING, "help/things.md#Refunds"]);
  });

  it("still fails a broken declaration on main, where confirmations are not compared", () => {
    checkout("{ ok: false }");
    expect(declarations()).toEqual([]);
    write("docs/manual/help/things.md", FILES["docs/manual/help/things.md"] + "\n## Refunds\n\nAlways.\n");
    expect(declarations()).toEqual(["help/things.md#Refunds"]);
  });

  it("fails, rather than passes, when it cannot tell what the branch changed", () => {
    git("update-ref", "-d", "refs/remotes/origin/main");
    expect(() => blocked()).toThrow(/git fetch origin main/);
  });

  it("exits 1 for an unconfirmed section, and 0 on main, where confirmations are not compared", () => {
    checkout("{ ok: false }");
    const r = command();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`docs:confirm '${BUYING}' '${PAYMENTS}'`);
    expect(command("--declarations-only").status).toBe(0);
  }, 30_000);

  it("counts a help confirmation an older branch made in the lock", () => {
    checkout("{ ok: false }");
    const { lock } = confirmSections({ repoRoot: root, docs: docs(), coverage: COVERAGE, lock: { sections: {} }, keys: [BUYING] });
    write("docs/doc-coverage/coverage.lock.json", JSON.stringify(lock));
    expect(blocked()).toEqual([PAYMENTS]);
  });

  it("lets a new confirmation replace an older one made in the lock, and still counts the lock's others", () => {
    checkout("{ ok: false }");
    const { lock } = confirmSections({ repoRoot: root, docs: docs(), coverage: COVERAGE, lock: { sections: {} }, keys: [BUYING, PAYMENTS] });
    write("docs/doc-coverage/coverage.lock.json", JSON.stringify(lock));
    expect(blocked()).toEqual([]);
    // The code put back: asked for, and cleared by confirming, once.
    checkout("{ ok: true }");
    expect(blocked()).toEqual([BUYING, PAYMENTS]);
    confirm(BUYING);
    expect(blocked()).toEqual([PAYMENTS]);
    // The first change made again is not what was last confirmed for the one section, and is for the other.
    checkout("{ ok: false }");
    expect(blocked()).toEqual([BUYING]);
  });

  it("writes only its own file: a legal confirmation leaves the legal body, its generated module and versions.lock.json byte-identical", () => {
    confirm(PAYMENTS, "legal/terms.md#_intro");
    expect(git("status", "--porcelain", "-uall")).toBe(`?? docs/doc-coverage/confirmed/${files()[0]}`);
    expect(Object.keys((JSON.parse(read(`docs/doc-coverage/confirmed/${files()[0]}`)) as Lock).sections)).toEqual([PAYMENTS, "legal/terms.md#_intro"]);
  });

  describe("with agent documents in the lock", () => {
    const LOCK = "docs/doc-coverage/coverage.lock.json";
    const agentProblems = () => checkoutProblems(root, JSON.parse(read("docs/doc-coverage/coverage.json")) as Coverage, JSON.parse(read(LOCK)) as Lock);
    beforeEach(() => {
      for (const [p, s] of Object.entries(AGENT_FILES)) write(p, s);
      write("docs/doc-coverage/coverage.json", JSON.stringify(AGENT));
      confirm(...Object.keys(AGENT.agent!.sections));
      commit();
    });

    it("leaves the lock byte-identical when only help is confirmed", () => {
      const before = read(LOCK);
      checkout("{ ok: false }");
      confirm(BUYING);
      expect(read(LOCK)).toBe(before);
    });

    it.each([["a remaining agent document", "engineering/runbook.md"], ["a help section", BUYING]])("drops a deleted agent document's entry when %s is confirmed, and keeps the worklist", (_what, key) => {
      write("lib/feed/feed.ts", AGENT_FILES["lib/feed/feed.ts"].replace("FEED = 1", "FEED = 2"));
      rmSync(join(root, "docs/ai-context/payments.md"));
      const sections = { ...AGENT.agent!.sections };
      delete sections["ai-context/payments.md"];
      write("docs/doc-coverage/coverage.json", JSON.stringify({ ...AGENT, agent: { ...AGENT.agent!, sections } }));
      expect(blockingOf(agentProblems()).map((p) => p.key)).toEqual(["ai-context/payments.md"]);
      confirm(key);
      expect(blockingOf(agentProblems())).toEqual([]);
      expect(worklistOf(agentProblems()).map((p) => p.key)).toEqual(["ai-context/community.md#The feed"]);
    });
  });

  it("confirms an agent document in the lock, and nowhere else", () => {
    for (const [p, s] of Object.entries(AGENT_FILES)) write(p, s);
    write("docs/doc-coverage/coverage.json", JSON.stringify(AGENT));
    commit();
    confirm("ai-context/payments.md");
    expect(files()).toEqual([]);
    expect(Object.keys((JSON.parse(read("docs/doc-coverage/coverage.lock.json")) as Lock).sections)).toEqual(["ai-context/payments.md"]);
  });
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
    const run = () => execFileSync(resolve(__dirname, "..", "node_modules", ".bin", "tsx"), [resolve(__dirname, "check-doc-coverage.ts"), "--json", "--declarations-only"], { env: { ...process.env, DOC_COVERAGE_ROOT: root }, stdio: "pipe", encoding: "utf8" });
    const ok = JSON.parse(run()) as { blocking: unknown[]; worklist: { key: string }[] };
    expect(ok.blocking).toEqual([]);
    expect(ok.worklist.map((w) => w.key)).toEqual(["ai-context/payments.md"]);
    write("docs/engineering/new-runbook.md", "# New\n");
    expect(() => run()).toThrow();
  });
});
