/**
 * The accessibility guard (Issue #1596, plan PLAN_ACCESSIBILITY.md, increment 1).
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
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { INVENTORY, type ScanEntry } from "./a11y/inventory";
import { checkCoverage, publicPageKeys, routeDeclarations } from "./a11y/coverage";
import {
  BASELINE_PATH, added, compare, deadlineFor, keyOf, overdue, readBaseline, readStage, type BaselineEntry, type Finding,
} from "./a11y/baseline";
import { LEGAL_SLUGS } from "../src/generated/legal/index";
import { seedIdentity } from "./helpers/identity";
import { FREE_ACCOUNT, PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(here, "../src/App.tsx");
const PUBLIC = path.join(here, "../public");
const DESKTOP = { width: 1280, height: 900 };

/** Customer surfaces: WCAG 2.2 level AA, which includes A and every earlier version's criteria. */
const CUSTOMER_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** Admin surfaces: the rules axe files under keyboard (Q2: 1). */
const ADMIN_TAGS = ["cat.keyboard"];

test.describe("accessibility guard: coverage", () => {
  test("every route declaration in App.tsx and every public page has a scan entry", () => {
    const declarations = routeDeclarations(fs.readFileSync(APP, "utf8"), LEGAL_SLUGS);
    declarations.keys.push(...publicPageKeys(fs.readdirSync(PUBLIC)));
    const report = checkCoverage(declarations, INVENTORY.map((e) => e.declaration));
    expect(report.unmappable, "declarations the coverage check cannot read — teach coverage.ts the shape").toEqual([]);
    expect(report.uncovered, "declarations with no entry in e2e/a11y/inventory.ts").toEqual([]);
    expect(report.orphaned, "inventory entries naming a declaration App.tsx no longer has").toEqual([]);
    // The route with three surfaces has three entries (plan, Settled Decisions).
    expect(INVENTORY.filter((e) => e.declaration === "/facts/:id/:sub?").map((e) => e.id).sort()).toEqual(["fact", "meme-builder", "overhype-builder"]);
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
    const base = baselineOnMain();
    test.skip(base === "absent", "main has no baseline yet: this is the change that introduces it");
    const grown = added(base as BaselineEntry[], readBaseline());
    expect(grown.map(keyOf), "fix these instead of baselining them").toEqual([]);
  });
});

/** The baseline as `main` has it, fetched fresh; "absent" before the guard lands on main. */
function baselineOnMain(): BaselineEntry[] | "absent" {
  const rel = path.relative(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(), BASELINE_PATH);
  execFileSync("git", ["fetch", "--quiet", "--depth=1", "origin", "main"], { stdio: "ignore" });
  try {
    const text = execFileSync("git", ["show", `FETCH_HEAD:${rel}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return (JSON.parse(text) as { entries: BaselineEntry[] }).entries;
  } catch {
    return "absent";
  }
}

// ── The scans ───────────────────────────────────────────────────────────────

const sessions = new Map<"free" | "paid", Awaited<ReturnType<BrowserContext["cookies"]>>>();

async function openEntry(page: Page, entry: ScanEntry): Promise<void> {
  if (entry.firstVisit) {
    await page.context().clearCookies();
    await page.addInitScript(() => { try { localStorage.clear(); } catch { /* storage blocked */ } });
  } else {
    await seedIdentity(page);
  }
  if (entry.account === "admin") {
    expect((await page.context().request.post("/api/auth/dev-admin-login")).ok(), "dev admin sign-in").toBe(true);
  } else if (entry.account === "free" || entry.account === "paid") {
    // One form sign-in per account per run; later scans reuse its session cookies.
    const saved = sessions.get(entry.account);
    if (saved) await page.context().addCookies(saved);
    else {
      const account = entry.account === "free" ? FREE_ACCOUNT : PAID_ACCOUNT;
      await signInThroughForm(page, account.email, TEST_ACCOUNT_PASSWORD);
      sessions.set(entry.account, await page.context().cookies());
    }
  }
  await entry.prepare?.(page);
  await page.goto(entry.url);
  await entry.ready(page);
  await settle(page);
}

/** Waits for every finite animation to finish, so contrast is read on the settled screen. */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => {
    const iterations = a.effect?.getTiming().iterations;
    return iterations === Infinity || a.playState !== "running";
  }), undefined, { timeout: 10_000 }).catch(() => { /* an animation that never ends is scanned as it stands */ });
  await page.waitForTimeout(400);
}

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

async function scan(page: Page, entry: ScanEntry): Promise<Finding[]> {
  const builder = new AxeBuilder({ page })
    .withTags(entry.audience === "admin" ? ADMIN_TAGS : CUSTOMER_TAGS)
    // Other companies' steps are held to their own statements (Q5: 1); our side of each step is in scope.
    .exclude('iframe[src*="challenges.cloudflare.com"]');
  const results = await builder.analyze();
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
  expect(unexpected, `new accessibility findings on ${entry.url} (${state}) — fix them; the baseline cannot grow`).toEqual([]);
  expect(stale, `baselined findings on ${entry.url} (${state}) that no longer occur — delete them from e2e/a11y/baseline.json`).toEqual([]);
}

test.describe("accessibility guard: scans", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  for (const entry of INVENTORY) {
    test.describe(entry.id, () => {
      if (entry.firstVisit) test.use({ storageState: { cookies: [], origins: [] } });

      test(`${entry.url} — default`, async ({ page }) => {
        await openEntry(page, entry);
        assertAgainstBaseline(entry, "default", await scan(page, entry));
      });

      for (const state of entry.states ?? []) {
        test(`${entry.url} — ${state.name}`, async ({ page }) => {
          await openEntry(page, entry);
          await state.open(page);
          await settle(page);
          assertAgainstBaseline(entry, state.name, await scan(page, entry));
        });
      }
    });
  }
});
