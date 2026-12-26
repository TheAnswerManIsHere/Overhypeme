/**
 * The post-publish structure check (launch Phase 18, increment 2;
 * src/lib/productionStructureCheck.ts). Run through the Replit connector after
 * every production publish from Phase 18 on (the close-out skill's post-publish
 * list): it reads production in a read-only transaction and compares its
 * structure, the child-safety guards included, with what this checkout's code
 * builds. Run it with the Repl at the commit that was published.
 *
 * Run (on the Repl):
 *   pnpm --filter @workspace/api-server exec tsx scripts/production-structure-check.ts [--out <report.json>]
 *
 * Reads production through RESET_PRODUCTION_DATABASE_URL (David's operator
 * connection) and builds its reference in a scratch database on dev's server,
 * dropped afterwards. Exit 0 when clean; 1 when anything differs, every
 * difference named in the report; 2 when the check could not run.
 */

import { installStdioGuard } from "../src/lib/stdioGuard.js";
installStdioGuard();

import fs from "node:fs";

import { checkProductionStructure } from "../src/lib/productionStructureCheck.js";
import { isProductionEnv } from "../src/lib/env.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

try {
  if (isProductionEnv()) throw new Error("Refusing to run in production");
  const productionUrl = process.env.RESET_PRODUCTION_DATABASE_URL;
  if (!productionUrl) throw new Error("RESET_PRODUCTION_DATABASE_URL (David's operator connection to production) is not set");
  const devUrl = process.env.DATABASE_URL;
  if (!devUrl) throw new Error("DATABASE_URL (dev; its server hosts the reference) is required");
  if (new URL(productionUrl).host === new URL(devUrl).host) throw new Error("RESET_PRODUCTION_DATABASE_URL names dev's own server");

  const report = await checkProductionStructure({ productionUrl, devUrl });
  const text = `${JSON.stringify(report, null, 2)}\n`;
  const out = arg("out");
  if (out) fs.writeFileSync(out, text);
  process.stdout.write(text);
  process.exit(report.verdict === "clean" ? 0 : 1);
} catch (err) {
  process.stderr.write(`structure check could not run: ${(err as Error)?.message ?? err}\n`);
  process.exit(2);
}
