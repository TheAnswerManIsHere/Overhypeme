#!/usr/bin/env node
/**
 * Every vendor the code can reach is in the cost inventory.
 * ────────────────────────────────────────────────────────────────────────────
 * Launch Phase 11, increment 3 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Every other cost of the platform*; Issue #1460). The Costs page lists every
 * vendor in `artifacts/api-server/src/lib/costLedger/inventory.ts`, with an
 * amount or a missing mark. This refuses a vendor the code reaches that the
 * inventory does not name:
 *   - a credential the server, its libraries or the site reads
 *     (`process.env.NAME`, `process.env["NAME"]`, `import.meta.env.NAME`) whose
 *     name looks like one (KEY, SECRET, TOKEN, PASSWORD, DSN, CLIENT_ID,
 *     USERNAME);
 *   - a dependency, in any workspace package.json, on a known vendor's SDK.
 * Each must be named on a vendor or as NOT_A_COST with the reason.
 *
 * Limits, stated so a pass is not read as more: it reads text, so a name built
 * from pieces is invisible to it; the SDK list is of vendors known to bill, so
 * a new vendor's package needs adding to VENDOR_PACKAGES; and it cannot see a
 * subscription absent from the code, which is why the page asks for bills.
 *
 * Run with tsx (it imports the TypeScript inventory):
 *   pnpm run check:cost-inventory
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ownerOfCredential, ownerOfPackage } from "../artifacts/api-server/src/lib/costLedger/inventory.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCAN = ["artifacts/api-server/src", "artifacts/overhype-me/src", "lib"];
const SKIP_DIRS = new Set(["node_modules", "dist", "__tests__", "testing", "generated", "e2e", "migrations"]);

export const CREDENTIAL_SHAPE = /KEY|SECRET|TOKEN|PASSWORD|DSN|CLIENT_ID|USERNAME/;
const ENV_READ = /process\.env\.([A-Z][A-Z0-9_]*)|process\.env\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]|import\.meta\.env\.([A-Z][A-Z0-9_]*)/g;

/** Packages of vendors known to bill; a dependency matching one must be in the inventory. */
export const VENDOR_PACKAGES = [
  /^@fal-ai\//, /^openai$/, /^@anthropic-ai\//, /^stripe/, /^resend$/, /^@sentry\//, /^posthog/, /^@google-cloud\//,
  /^google-auth-library$/, /^@replit\//, /^wrangler$/, /^@cloudflare\//, /^@aws-sdk\//, /^@vercel\//, /^@supabase\//,
  /^firebase/, /^twilio$/, /^@sendgrid\//, /^mailgun/, /^postmark$/, /^replicate$/, /^@google\/genai$/, /^@google\/generative-ai$/,
  /^cohere/, /^@mistralai\//, /^groq-sdk$/, /^@upstash\//, /^algoliasearch$/, /^pusher/, /^@clerk\//, /^@auth0\//,
  /^@datadog\//, /^dd-trace$/, /^newrelic$/, /^@segment\//, /^mixpanel/, /^@amplitude\//, /^launchdarkly/, /^@elevenlabs\//,
];

/** Credential-shaped env names a source text reads. */
export function credentialsIn(text) {
  const out = new Set();
  for (const m of text.matchAll(ENV_READ)) {
    const name = m[1] ?? m[2] ?? m[3];
    if (CREDENTIAL_SHAPE.test(name)) out.add(name);
  }
  return [...out];
}

/** Vendor SDKs among a package.json's dependencies. */
export function vendorPackagesIn(pkgJson) {
  const deps = { ...(pkgJson.dependencies ?? {}), ...(pkgJson.devDependencies ?? {}) };
  return Object.keys(deps).filter((d) => VENDOR_PACKAGES.some((re) => re.test(d)));
}

/** Everything the inventory does not name, as messages. */
export function unnamed({ credentials, packages }) {
  return [
    ...credentials.filter((c) => !ownerOfCredential(c.name)).map((c) => `${c.where}: reads ${c.name}, a credential no inventory vendor names`),
    ...packages.filter((p) => !ownerOfPackage(p.name)).map((p) => `${p.where}: depends on ${p.name}, a vendor SDK no inventory vendor names`),
  ];
}

function* walk(dir, test) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) yield* walk(full, test);
    else if (test(name)) yield full;
  }
}

function main() {
  const credentials = [];
  const packages = [];
  for (const dir of SCAN) {
    for (const file of walk(join(ROOT, dir), (n) => /\.(ts|tsx|mjs|js)$/.test(n) && !/\.(test|spec)\.(ts|tsx|mjs|js)$/.test(n))) {
      for (const name of credentialsIn(readFileSync(file, "utf8"))) credentials.push({ name, where: relative(ROOT, file) });
    }
  }
  for (const dir of [".", "artifacts", "lib", "cloudflare", "scripts"]) {
    const base = join(ROOT, dir);
    const files = dir === "." ? [join(ROOT, "package.json")] : [...walk(base, (n) => n === "package.json")];
    for (const file of files) {
      for (const name of vendorPackagesIn(JSON.parse(readFileSync(file, "utf8")))) packages.push({ name, where: relative(ROOT, file) });
    }
  }
  const problems = unnamed({ credentials, packages });
  if (problems.length > 0) {
    console.error("The cost inventory does not name a vendor the code reaches:\n" + [...new Set(problems)].map((p) => "  " + p).join("\n"));
    console.error("Add it to VENDORS (or NOT_A_COST, with the reason) in artifacts/api-server/src/lib/costLedger/inventory.ts, so the Costs page asks for its cost.");
    process.exit(1);
  }
  console.log(`Cost inventory check: ${new Set(credentials.map((c) => c.name)).size} credentials and ${new Set(packages.map((p) => p.name)).size} vendor packages, all named.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
