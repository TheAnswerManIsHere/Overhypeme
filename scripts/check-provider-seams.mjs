#!/usr/bin/env node
/**
 * Every paid AI call leaves the server through the cost record's seam.
 * ────────────────────────────────────────────────────────────────────────────
 * Launch Phase 11, increment 1 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *The record is made at the seams, not at call sites*; Issue #1435). The
 * record is complete by construction only while no server code reaches fal or
 * OpenAI except through:
 *   - lib/aiClients.ts        (the OpenAI clients, built with the ledger's fetch)
 *   - lib/falClient.ts        (the fal client, configured with the ledger's fetch)
 *   - lib/renderFalTransport.ts and lib/comparison/transport.ts
 *                             (the two queue transports, posting through it)
 *   - lib/costLedger/         (the seam itself)
 *   - lib/aiDouble/           (the recorded double and the recorder)
 *
 * Everywhere else in the running server, this refuses: a value import of the
 * `openai` or `@fal-ai/client` package (a type import is free), `new OpenAI(`,
 * `createFalClient`, or a provider host written out (`queue.fal.run`,
 * `fal.run/`, `api.openai.com`). Calling the controlled getters and the
 * wrapped facade is what every other file does, and passes.
 *
 * Limits, stated so a pass is not read as more: it reads text, so a host
 * assembled from pieces, or a client reached through a variable holding the
 * package, is invisible to it. Scripts and the acceptance harness are outside
 * the running service and are not scanned (the fleet's paid-run rule covers
 * scripts).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCAN = "artifacts/api-server/src";
const SERVER = ["artifacts", "api-server", "src"].join(sep) + sep;
const ALLOWED = [
  "lib/aiClients.ts",
  "lib/falClient.ts",
  "lib/renderFalTransport.ts",
  "lib/comparison/transport.ts",
  "lib/costLedger/",
  "lib/aiDouble/",
].map((p) => SERVER + p.split("/").join(sep));
const SKIP_DIRS = new Set(["node_modules", "dist", "__tests__", "testing", "generated"]);

const RULES = [
  { re: /^\s*import\s+(?!type\b)[^;]*\bfrom\s+["']openai["']/, why: "a value import of the openai package" },
  { re: /^\s*import\s+(?!type\b)[^;]*\bfrom\s+["']@fal-ai\/client["']/, why: "a value import of the fal client package" },
  { re: /\bnew\s+OpenAI\s*\(/, why: "an OpenAI client built outside the seam" },
  { re: /\bcreateFalClient\b/, why: "a fal client built outside the seam" },
  { re: /queue\.fal\.run|(^|[^.\w])fal\.run\/|api\.openai\.com/, why: "a provider host written out" },
];

/**
 * The Stripe catalogue's calls have one home too (Phase 17, Plan 2, B5: "the
 * catalogue module is their only caller, held by the provider-seam check"):
 * listing prices, products or payment links is the comparison's read, and
 * (from increment 2b) creating or archiving them is its apply. Anywhere else in
 * the server, a call of that shape refuses. The fake driver declares these
 * members (it implements the contract) and is allowed to.
 */
const CATALOGUE_ALLOWED = ["lib/stripeCatalogue/", "lib/stripeFakeDriver.ts"].map((p) => SERVER + p.split("/").join(sep));
const CATALOGUE_RULES = [
  { re: /\.prices\.(list|create|update|search)\s*\(/, why: "a Stripe price list or write outside the catalogue module" },
  { re: /\.products\.(list|create|update|del|search)\s*\(/, why: "a Stripe product list or write outside the catalogue module" },
  { re: /\.paymentLinks\.\w+\s*\(/, why: "a Stripe payment link call outside the catalogue module" },
];

export function findCatalogueBreaches(text) {
  const hits = [];
  text.split("\n").forEach((line, i) => {
    for (const r of CATALOGUE_RULES) if (r.re.test(line)) hits.push({ line: i + 1, why: r.why, text: line.trim() });
  });
  return hits;
}

export function findBreaches(text) {
  const hits = [];
  text.split("\n").forEach((line, i) => {
    for (const r of RULES) if (r.re.test(line)) hits.push({ line: i + 1, why: r.why, text: line.trim() });
  });
  return hits;
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) yield* walk(full);
    else if (/\.(ts|tsx|mjs|js)$/.test(name) && !/\.test\.(ts|tsx|mjs|js)$/.test(name)) yield full;
  }
}

function main() {
  const violations = [];
  for (const file of walk(join(ROOT, SCAN))) {
    const rel = relative(ROOT, file);
    const text = readFileSync(file, "utf8");
    const within = (list) => list.some((a) => (a.endsWith(sep) ? rel.startsWith(a) : rel === a));
    if (!within(CATALOGUE_ALLOWED)) {
      for (const hit of findCatalogueBreaches(text)) violations.push(`${rel}:${hit.line}: ${hit.why}: ${hit.text}`);
    }
    if (within(ALLOWED)) continue;
    for (const hit of findBreaches(text)) violations.push(`${rel}:${hit.line}: ${hit.why}: ${hit.text}`);
  }
  if (violations.length > 0) {
    console.error("A provider is reached outside its seam:\n" + violations.map((v) => "  " + v).join("\n"));
    console.error("Call getOpenAIClient()/getEmbeddingsClient() or the fal facade instead, so the call is recorded (plan PLAN_PHASE11_SPEND_CONTROLS.md); a Stripe catalogue call belongs in lib/stripeCatalogue/ (PLAN_PHASE17_HYPIUM_PRICES.md, B5).");
    process.exit(1);
  }
  console.log("Every provider call goes through the cost record's seam, and every Stripe catalogue call through the catalogue module.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
