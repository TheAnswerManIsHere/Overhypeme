/**
 * The acceptance fixture (the Shell, KITT #370): every acceptance spec in this
 * directory imports `test` and `obligation` from here, never from
 * @playwright/test. It is LOCKED while any manifest exists (the overlay's
 * *Acceptance lock* section names it), so a change to it needs both assessors'
 * agreement: it decides how a locked test is judged.
 *
 * It does two things the review gate relies on (`scripts/acceptance-lock.mjs`):
 *
 * 1. **The obligation-step rule.** A test mapped to a plan item whose manifest
 *    state is `pending` is marked expected to fail. The gate then accepts it
 *    only if it failed inside `test.step("<item id> obligation")` and nowhere
 *    else, so a broken sign-in or fixture cannot pass for "not built yet". An
 *    unexpected pass fails the run: promote the item in the increment that
 *    delivers it.
 * 2. **The lock it ran.** Every test is annotated `acceptance-lock` with the
 *    hash of the locked set in the checked-out revision
 *    (`node scripts/acceptance-lock.mjs hash --ref HEAD`). In CI that is the
 *    merge revision Playwright exercised, which the gate compares with the
 *    lock the PR would produce against the current base.
 *
 * The manifests are read from the checked-out tree, `.agents/acceptance/`. A
 * test maps to an item by its repository path and its title as the gate
 * flattens it: describe titles and the test title joined by " › ".
 * Run locally on a committed tree: the hash is HEAD's, not the working tree's.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test as base, type TestInfo } from "@playwright/test";

export { expect } from "@playwright/test";

export const LOCK_ANNOTATION = "acceptance-lock";
const MANIFEST_DIR = ".agents/acceptance";

interface Obligation {
  item: string;
  state: "pending" | "required";
}

interface AcceptanceContext {
  /** The lock hash of HEAD, or null where the base declares no lock. */
  lock: string | null;
  /** `<repo path>\u0000<title>` → the item that test proves, and its state. */
  obligations: Map<string, Obligation>;
  repoRoot: string;
}

function readContext(): AcceptanceContext {
  const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const out = execFileSync("node", ["scripts/acceptance-lock.mjs", "hash", "--ref", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  const hash = out.match(/^([0-9a-f]{64})\b/)?.[1] ?? null;
  if (!hash && !out.startsWith("disabled")) throw new Error(`acceptance fixture: unreadable lock hash: ${out}`);

  const obligations = new Map<string, Obligation>();
  const dir = path.join(repoRoot, MANIFEST_DIR);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];
  for (const f of files) {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as {
      items?: Record<string, { state?: string; tests?: { file: string; title: string }[] }>;
    };
    for (const [item, entry] of Object.entries(manifest.items ?? {})) {
      const state = entry.state === "pending" ? "pending" : "required";
      for (const t of entry.tests ?? []) obligations.set(`${t.file}\u0000${t.title}`, { item, state });
    }
  }
  return { lock: hash, obligations, repoRoot };
}

/** The test's title as the gate reads it from the JSON report: describes and title, without the file. */
function gateTitle(info: TestInfo): string {
  return info.titlePath.slice(1).join(" › ");
}

export const test = base.extend<{ acceptanceRule: void }, { acceptance: AcceptanceContext }>({
  acceptance: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await use(readContext());
    },
    { scope: "worker" },
  ],
  acceptanceRule: [
    async ({ acceptance }, use, info) => {
      if (acceptance.lock) info.annotations.push({ type: LOCK_ANNOTATION, description: acceptance.lock });
      const file = path.relative(acceptance.repoRoot, info.file).split(path.sep).join("/");
      const ob = acceptance.obligations.get(`${file}\u0000${gateTitle(info)}`);
      if (ob?.state === "pending") {
        info.fail(true, `${ob.item} is pending: expected to fail inside its "${ob.item} obligation" step`);
      }
      await use();
    },
    { auto: true },
  ],
});

/**
 * The decisive assertions for one plan item. A pending item's test must fail
 * in here, and only in here; once the item is required they must pass.
 */
export function obligation(item: string, body: () => Promise<void>): Promise<void> {
  return test.step(`${item} obligation`, body);
}
