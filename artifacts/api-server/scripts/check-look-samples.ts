/**
 * The look samples check (launch Phase 17, plan 3, increment 2, L7;
 * docs/plans/PLAN_PHASE17_LOOKS_MAXIT.md): every active members-only look on
 * the database DATABASE_URL names has a sample whose stored file is a public
 * picture, so the "Stylize it" picker can show it. Reads only; writes nothing.
 *
 * The Seed starts on a fresh production database, and migrations set no
 * sample, so this runs there (through the Replit connector, against the
 * published app's database) before members are let in, and on the dev
 * database after a merge that touches the looks. A look it names as failing is
 * given a sample through the existing machinery, never a new screen: one
 * engine evaluation drawn on Nano Banana 2.1 alone with only the failing
 * looks (Admin → Engine evaluation), then "Use as the <look> sample" on its
 * judging page (`lib/lookSamples.ts`, `setLookSample`). A look that passes keeps
 * its sample and its provenance.
 *
 * Prints one line per look and exits 1 if any fails.
 *
 * Run:
 *   pnpm --filter @workspace/api-server exec tsx scripts/check-look-samples.ts
 */
import { pool } from "@workspace/db";
import { checkLookSamples } from "../src/lib/lookSamples";

async function main(): Promise<number> {
  const looks = await checkLookSamples();
  if (looks.length === 0) {
    process.stdout.write("No members-only look is active on this database: nothing to check.\n");
    return 0;
  }
  for (const look of looks) {
    process.stdout.write(`${look.loads ? "ok  " : "FAIL"}  ${look.label} (${look.lookStyleId})${look.problem ? `: ${look.problem}` : ""}\n`);
  }
  const failing = looks.filter((l) => !l.loads).length;
  process.stdout.write(failing === 0
    ? `All ${looks.length} members-only looks have a sample that loads.\n`
    : `${failing} of ${looks.length} members-only looks have no sample that loads.\n`);
  return failing === 0 ? 0 : 1;
}

main()
  .then(async (code) => { await pool.end(); process.exit(code); })
  .catch(async (err: unknown) => {
    process.stderr.write(`The check could not run: ${(err as Error).message}\n`);
    await pool.end().catch(() => {});
    process.exit(2);
  });
