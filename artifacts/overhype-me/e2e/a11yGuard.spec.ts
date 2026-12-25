/**
 * The page guard (Issue #1596, plan PLAN_ACCESSIBILITY.md): one visit to every page, and every
 * check that holds on every page.
 *
 * The keyboard walk (`a11y/keyboard.ts`: Tab to the end and back, inside an open window too)
 * and the phone-width button labels (`helpers/buttonLabels.ts`) were suites of their own that
 * opened the same pages again; they are made here on the same visit (docs/tests/BROWSER_TEST_PROOF.md).
 *
 * Every surface in `a11y/inventory.ts` is opened in the state it names and
 * scanned with axe-core: customer surfaces against WCAG 2.0, 2.1 and 2.2 A and
 * AA, admin surfaces against the keyboard rules only (Q2: 1). Each scan first
 * asserts that its intended surface rendered. A finding not in
 * `a11y/baseline.json` fails; so does a baselined finding that no longer
 * occurs (delete it), a baseline entry added after the guard landed, and one
 * whose launch stage has arrived (`a11y/launchStage.json`).
 *
 * The scanner finds some failures and proves none absent. It is one of three
 * kinds of evidence; keyboard journeys and the per-criterion map are the other
 * two.
 *
 * Coverage is checked, not remembered: every route declaration in App.tsx and
 * every page in public/ must have an entry, and a declaration the reader cannot
 * map fails.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:smoke` (the guard runs in
 * that script beside the route-load smoke), with the dev stack up and the E2E
 * accounts seeded, as for the other suites.
 *
 * Re-seeding the baseline (only ever to remove entries, since it cannot grow):
 * `A11Y_OBSERVED_DIR=<dir> pnpm exec playwright test a11yGuard`, then
 * `pnpm exec tsx e2e/a11y/writeBaseline.ts <dir>`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { INVENTORY, REDIRECTS, type ScanEntry } from "./a11y/inventory";
import { checkCoverage, publicPageKeys, routeDeclarations } from "./a11y/coverage";
import {
  BASELINE_PATH, added, compare, deadlineFor, keyOf, overdue, readBaseline, readStage, type BaselineEntry, type Finding,
} from "./a11y/baseline";
import { LEGAL_SLUGS } from "../src/generated/legal/index";
import { openEntry, settle } from "./a11y/open";
import { NONE, check, markTopWindow } from "./a11y/keyboard";
import { expectFocusKept } from "./a11y/journey";
import { labelsLeavingButtons } from "./helpers/buttonLabels";
import { scrollAreasWithoutCues } from "./helpers/scrollAreas";
import { seedIdentity } from "./helpers/identity";

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(here, "../src/App.tsx");
const PUBLIC = path.join(here, "../public");
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

/** Customer surfaces: WCAG 2.2 level AA, which includes A and every earlier version's criteria. */
const CUSTOMER_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** Admin surfaces: the rules axe files under keyboard (Q2: 1). */
const ADMIN_TAGS = ["cat.keyboard"];

test.describe("accessibility guard: coverage", () => {
  test("every route declaration in App.tsx and every public page has a scan entry", () => {
    const declarations = routeDeclarations(fs.readFileSync(APP, "utf8"), LEGAL_SLUGS);
    declarations.keys.push(...publicPageKeys(fs.readdirSync(PUBLIC)));
    const report = checkCoverage(declarations, [...INVENTORY, ...REDIRECTS].map((e) => e.declaration));
    expect(report.unmappable, "declarations the coverage check cannot read — teach coverage.ts the shape").toEqual([]);
    expect(report.uncovered, "declarations with no entry in e2e/a11y/inventory.ts").toEqual([]);
    expect(report.orphaned, "inventory entries naming a declaration App.tsx no longer has").toEqual([]);
    // The route with three surfaces has three entries (plan, Settled Decisions).
    expect(INVENTORY.filter((e) => e.declaration === "/facts/:id/:sub?").map((e) => e.id).sort()).toEqual(["ai-image-builder", "fact", "overhype-builder"]);
    const ids = INVENTORY.map((e) => e.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i), "duplicate entry ids").toEqual([]);
  });

  test("the coverage check fails on a route with no entry and on a declaration it cannot read", () => {
    const app = `<Switch>
      <Route path="/" component={Home} />
      <Route path="/brand-new" component={BrandNew} />
      <Route path={/^\\/x\\/(?<id>\\d+)$/} component={X} />
      {LEGAL_SLUGS.map((slug) => (
        <Route key={slug} path={\`/\${slug}\`}>{() => <LegalPage slug={slug} />}</Route>
      ))}
      <Route path={someComputedPath} component={Mystery} />
      <Route component={NotFound} />
    </Switch>`;
    const declarations = routeDeclarations(app, ["terms"]);
    expect(declarations.keys).toEqual(["/", "/brand-new", "pattern:/^\\/x\\/(?<id>\\d+)$/", "/terms", "fallback"]);
    expect(declarations.unmappable).toHaveLength(1);
    expect(declarations.unmappable[0]).toContain("someComputedPath");
    const report = checkCoverage(declarations, ["/", "pattern:/^\\/x\\/(?<id>\\d+)$/", "/terms", "fallback", "/gone"]);
    expect(report.uncovered).toEqual(["/brand-new"]);
    expect(report.orphaned).toEqual(["/gone"]);
    expect(routeDeclarations("<Switch></Switch><Switch></Switch>", []).unmappable).toHaveLength(1);
  });
});

test.describe("accessibility guard: baseline", () => {
  test("every entry is well formed, names a real scan, carries the deadline its kind requires, and is not overdue", () => {
    const baseline = readBaseline();
    const stage = readStage();
    const states = new Map(INVENTORY.map((e) => [e.id, new Set(["default", ...(e.states ?? []).map((s) => s.name)])]));
    const problems: string[] = [];
    for (const b of baseline) {
      if (!states.get(b.entry)?.has(b.state)) problems.push(`${keyOf(b)}: no such scan in the inventory`);
      if (b.deadline !== "soft" && b.deadline !== "full-us") problems.push(`${keyOf(b)}: unknown deadline "${b.deadline}"`);
      if (overdue(b, stage)) problems.push(`${keyOf(b)}: due before ${b.deadline}, and the launch stage is ${stage}`);
    }
    // Admin surfaces are scanned for keyboard rules only, so every admin finding is due before Soft.
    for (const b of baseline.filter((x) => INVENTORY.find((e) => e.id === x.entry)?.audience === "admin")) {
      if (b.deadline !== "soft") problems.push(`${keyOf(b)}: an admin finding is keyboard-related and due before soft`);
    }
    const keys = baseline.map(keyOf);
    problems.push(...keys.filter((k, i) => keys.indexOf(k) !== i).map((k) => `${k}: listed twice`));
    expect(problems).toEqual([]);
  });

  test("a new finding fails, a baselined one that no longer occurs fails, and an entry past its stage fails", () => {
    const entry = (over: Partial<BaselineEntry>): BaselineEntry => ({ entry: "login", state: "default", rule: "color-contrast", element: 'span "SIGN IN"', deadline: "full-us", ...over });
    const baseline = [entry({}), entry({ element: 'div "gone"' })];
    const { unexpected, stale } = compare("login", "default", [
      { rule: "color-contrast", element: 'span "SIGN IN"', keyboard: false },
      { rule: "button-name", element: "button", keyboard: false },
    ], baseline);
    expect(unexpected).toEqual(["login | default | button-name | button"]);
    expect(stale).toEqual(['login | default | color-contrast | div "gone"']);
    expect(overdue(entry({ deadline: "soft" }), "seed")).toBe(false);
    expect(overdue(entry({ deadline: "soft" }), "soft")).toBe(true);
    expect(overdue(entry({}), "soft")).toBe(false);
    expect(overdue(entry({}), "full-us")).toBe(true);
    expect(added([entry({})], baseline).map(keyOf)).toEqual(['login | default | color-contrast | div "gone"']);
    expect(deadlineFor(true)).toBe("soft");
  });

  test("the baseline only shrinks: no entry is added after the guard landed", () => {
    const base = baselineBefore();
    test.skip(base === "absent", "main has no baseline yet: this is the change that introduces it");
    const grown = added(base as BaselineEntry[], readBaseline());
    expect(grown.map(keyOf), "fix these instead of baselining them").toEqual([]);
  });
});

/**
 * Scans whose id changed with the page's name (docs/plans/PLAN_OVERHYPE_RENAME.md, increment 2), old to new, so an
 * earlier baseline is read in today's ids. Only the id is translated: the rule, element, state and deadline still have
 * to match. Once this is on `main`, the next pull request that touches the guard may remove these two.
 */
const RENAMED_SCANS: Record<string, string> = { meme: "overhype", "meme-builder": "overhype-builder" };

/**
 * The baseline this change started from; "absent" before the guard lands on main.
 * CI checks out a merge commit (a pull request) or a squash commit (`main`), and
 * its first parent is `main` as this change met it. `main`'s newest commit is the
 * wrong one: a later pull request that shrinks the baseline would make every run
 * still going look as if it had grown it. A local run has no such commit, and
 * compares with where its branch left `main`.
 */
function baselineBefore(): BaselineEntry[] | "absent" {
  const rel = path.relative(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(), BASELINE_PATH);
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let before: string;
  if (process.env["CI"]) {
    // The checkout is shallow, so its parent is named in the commit but not yet here.
    before = /^parent (\S+)$/m.exec(git("cat-file", "-p", "HEAD"))![1]!;
    git("fetch", "--quiet", "--depth=1", "origin", before);
  } else {
    before = git("merge-base", "origin/main", "HEAD").trim();
  }
  if (!git("ls-tree", "--name-only", "--full-tree", before, "--", rel).trim()) return "absent";
  const { entries } = JSON.parse(git("show", `${before}:${rel}`)) as { entries: BaselineEntry[] };
  return entries.map((e) => ({ ...e, entry: RENAMED_SCANS[e.entry] ?? e.entry }));
}

// ── The scans ───────────────────────────────────────────────────────────────

/**
 * Each finding's element, named so a restyle does not change it: its test id,
 * else its tag and accessible text (digits masked), else axe's own selector.
 * One round trip for all of a scan's targets.
 */
async function elementKeys(page: Page, targets: string[][]): Promise<string[]> {
  const named = await page.evaluate((selectors) => selectors.map((sel) => {
    // A target inside a frame or shadow root has more than one part; its selector is its name.
    if (sel.length !== 1) return null;
    const el = document.querySelector(sel[0]!);
    if (!el) return null;
    const tag = el.tagName.toLowerCase();
    const testId = el.getAttribute("data-testid");
    if (testId) return `${tag}[data-testid="${testId}"]`;
    const text = (el.getAttribute("aria-label") ?? el.getAttribute("alt") ?? el.getAttribute("placeholder") ?? el.getAttribute("title") ?? el.textContent ?? "")
      // Digits become "#", so a year, a count or a date does not change the key.
      .replace(/\s+/g, " ").replace(/\d+/g, "#").trim().slice(0, 60);
    return text ? `${tag} "${text}"` : null;
  }), targets);
  return named.map((n, i) => n ?? targets[i]!.join(" >> "));
}

async function scan(page: Page, entry: ScanEntry, within?: string): Promise<Finding[]> {
  const builder = (within ? new AxeBuilder({ page }).include(within) : new AxeBuilder({ page }))
    .withTags(entry.audience === "admin" ? ADMIN_TAGS : CUSTOMER_TAGS)
    // Other companies' steps are held to their own statements (Q5: 1); our side of each step is in scope.
    .exclude('iframe[src*="challenges.cloudflare.com"]');
  // axe cannot judge contrast through a mask, and a scrolling area's fade is one (components/ui/Scroller.tsx):
  // every word in it would come back undecided, and a real finding would look fixed. The fade is lifted to read, and put back.
  const lifted = await page.evaluateHandle(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("[data-scroller] { mask-image: none !important; -webkit-mask-image: none !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return sheet;
  });
  const results = await builder.analyze();
  await lifted.evaluate((sheet) => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet); });
  const nodes = results.violations.flatMap((v) => v.nodes.map((node) => ({ rule: v.id, keyboard: v.tags.includes("cat.keyboard"), target: node.target as string[] })));
  const keys = await elementKeys(page, nodes.map((n) => n.target));
  return nodes.map((n, i) => ({ rule: n.rule, element: keys[i]!, keyboard: n.keyboard }));
}

let cachedBaseline: BaselineEntry[] | null = null;
const baseline = () => (cachedBaseline ??= readBaseline());

function record(entry: ScanEntry, state: string, findings: Finding[]): void {
  const dir = process.env["A11Y_OBSERVED_DIR"];
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const rows: BaselineEntry[] = findings.map((f) => ({ entry: entry.id, state, rule: f.rule, element: f.element, deadline: deadlineFor(f.keyboard) }));
  fs.writeFileSync(path.join(dir, `${entry.id}__${state}.json`), JSON.stringify(rows, null, 2));
}

function assertAgainstBaseline(entry: ScanEntry, state: string, findings: Finding[]): void {
  record(entry, state, findings);
  if (process.env["A11Y_OBSERVED_DIR"]) return;
  const { unexpected, stale } = compare(entry.id, state, findings, baseline());
  expect.soft(unexpected, `new accessibility findings on ${entry.url} (${state}) — fix them; the baseline cannot grow`).toEqual([]);
  expect.soft(stale, `baselined findings on ${entry.url} (${state}) that no longer occur — delete them from e2e/a11y/baseline.json`).toEqual([]);
}

/**
 * Everything one open page is held to, in one visit: the axe scan, the keyboard
 * walk, every area that scrolls showing it at computer and at phone width (walk
 * item W15; decisions.md 2026-12-23), and on a customer page no button's label
 * leaving its button at phone width (walk item W31, Issue #1566), after the walk
 * because they resize the page. Each check reports for itself, so one failing never hides another.
 */
async function checkPage(page: Page, entry: ScanEntry, state: string, within?: string): Promise<void> {
  assertAgainstBaseline(entry, state, await scan(page, entry, within));
  if (process.env["A11Y_OBSERVED_DIR"]) return;
  const where = `${entry.url} (${state})`;
  // A window open over the page holds the keyboard; walk inside it. Otherwise (a validation error) walk the page.
  const scope = state === "default" ? null : await markTopWindow(page);
  const { walk, problems } = await check(page, scope);
  expect.soft(walk.forward.length, `${where} has Tab stops`).toBeGreaterThan(0);
  expect.soft(problems, `keyboard walk of ${where}`).toEqual(NONE);
  expect.soft(await scrollAreasWithoutCues(page), `scrolling areas at computer width on ${where}`).toEqual([]);
  await page.setViewportSize(PHONE);
  await settle(page);
  expect.soft(await scrollAreasWithoutCues(page), `scrolling areas at phone width on ${where}`).toEqual([]);
  if (entry.audience === "customer") expect.soft(await labelsLeavingButtons(page), `button labels at phone width on ${where}`).toEqual([]);
  if (scope) {
    // A window closes on Escape, and focus goes somewhere on the page, never to its body.
    await page.keyboard.press("Escape");
    await expect(page.locator(scope)).toHaveCount(0);
    await expectFocusKept(page, `Escape on ${state}`);
  }
}

test.describe("accessibility guard: pages", () => {
  // Each visit opens its own surface and writes nothing, so they spread across
  // the workers rather than run one by one on a single worker (CI Phase 2a,
  // Issue #1971). Each worker signs in as its own account copies, once.
  test.describe.configure({ mode: "parallel" });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  for (const entry of INVENTORY) {
    test.describe(entry.id, () => {
      if (entry.firstVisit) test.use({ storageState: { cookies: [], origins: [] } });

      test(`${entry.url} — default`, async ({ page }) => {
        await openEntry(page, entry);
        await checkPage(page, entry, "default");
        // Still the page it opened: one that changed by itself meanwhile was not what was checked.
        await entry.ready(page);
      });

      for (const state of entry.states ?? []) {
        test(`${entry.url} — ${state.name}`, async ({ page }) => {
          await openEntry(page, entry);
          await state.open(page);
          await settle(page);
          await checkPage(page, entry, state.name, state.within);
        });
      }
    });
  }

  test("an address that only sends you on arrives at the page checked above", async ({ page }) => {
    await seedIdentity(page);
    expect((await page.context().request.post("/api/auth/dev-admin-login")).ok(), "dev admin sign-in").toBe(true);
    for (const r of REDIRECTS) {
      const target = INVENTORY.find((e) => e.id === r.to)!;
      await page.goto(r.from);
      await expect(page, `${r.from} opens ${target.url}`).toHaveURL((u) => u.pathname === target.url);
    }
  });

  test("a walk starts at the page's top even when a late control has focus", async ({ page }) => {
    const support = INVENTORY.find((e) => e.id === "support")!;
    await openEntry(page, support);
    await page.getByRole("button", { name: /send message/i }).focus();
    const { walk } = await check(page);
    expect(walk.forward.map((s) => s.name), "the fields above Send message are walked").toEqual(expect.arrayContaining([expect.stringContaining("#support-email")]));
  });

  test("the scrolling check sees an area with no cue, a missing fade and an arrow to nowhere, and passes what does not scroll", async ({ page }) => {
    const area = (id: string, height: number, mask = "", cue = "") => `<div>
      <div data-testid="${id}" style="height:100px;width:200px;overflow-y:auto;${mask}"><div style="height:${height}px">words</div></div>
      ${cue ? `<span data-scroll-cue="${cue}">v</span>` : ""}</div>`;
    await page.setContent([
      area("bare", 400),
      area("arrow-only", 400, "", "bottom"),
      area("nowhere", 400, "mask-image:linear-gradient(#000,transparent)", "top"),
      area("fits", 50),
      `<div style="height:50px;overflow:hidden"><div style="height:400px">cut off, not scrolled</div></div>`,
      `<textarea style="height:40px">${"line\n".repeat(40)}</textarea>`,
      `<div data-page-scroll style="height:50px;overflow:auto"><div style="height:400px">the page's own</div></div>`,
    ].join(""));
    const found = (await scrollAreasWithoutCues(page)).filter((f) => f.includes("as it opens"));
    expect(found.map((f) => /\[(.+?)\]/.exec(f)?.[1])).toEqual(["bare", "arrow-only", "nowhere"]);
    expect(found[1]).toContain("no fade");
  });
});
