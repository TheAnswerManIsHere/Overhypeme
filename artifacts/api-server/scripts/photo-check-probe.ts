/**
 * Photo check probe (Issue #1204, item 1): send a few real photos through the
 * real photo check and print what it decides, so the people-or-pets rule
 * (decisions.md, 2026-11-15) is proven in practice, not only as a sentence in
 * the prompt. Every test stubs the check; this does not.
 *
 * A PAID run: one helper-model call per photo (the photo check's estimated
 * price is PHOTO_CHECK_USD, $0.002, so six photos are about $0.01). Nothing is
 * written: no upload, no cache, no cost record. Never retried.
 *
 * Also prints one read-only count: stored photo verdicts written while the old
 * detector was dead (analyzer `v2`, `classificationMethod: not_analyzed`).
 *
 * Run (on the Repl, which holds the app's keys), each argument `label=url`:
 *   pnpm --filter @workspace/api-server exec tsx scripts/photo-check-probe.ts \
 *     person=https://… pet=https://… statue=https://… mascot=https://… car=https://… person-with-car=https://…
 * `--count-only` prints the count and calls nothing.
 */
import { sql } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { uploadImageMetadataTable } from "@workspace/db/schema";
import { runTier3AiVisionFallback, photoCheckFailureKind } from "../src/lib/sourceImageAnalysis/tier3AiVisionFallback";
import { verdictOf } from "../src/lib/photoSubjectCheck";

const t = uploadImageMetadataTable;

async function deadDetectorCount(): Promise<{ v2NotAnalyzed: number; v2Total: number }> {
  const [row] = await db.select({
    v2NotAnalyzed: sql<number>`count(*) FILTER (WHERE ${t.sourceImageAnalysis}->>'classificationMethod' = 'not_analyzed')::int`,
    v2Total: sql<number>`count(*)::int`,
  }).from(t).where(sql`${t.sourceImageAnalysisVersion} = 'v2'`);
  return row ?? { v2NotAnalyzed: 0, v2Total: 0 };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const countOnly = args.includes("--count-only");
  const photos = args.filter((a) => a.includes("=")).map((a) => {
    const i = a.indexOf("=");
    return { label: a.slice(0, i), url: a.slice(i + 1) };
  });
  const report: Record<string, unknown> = { deadDetector: await deadDetectorCount() };
  if (!countOnly) {
    const results = [];
    for (const { label, url } of photos) {
      try {
        const verdict = await runTier3AiVisionFallback(url);
        const read = verdictOf({ ...verdict, classificationMethod: "ai_vision_fallback" });
        results.push({
          label, subjectKind: verdict.subjectKind, confidence: verdict.confidence,
          suggestedRenderMode: verdict.suggestedRenderMode, decision: read?.subject ?? null,
          description: verdict.subjectDescription, warnings: verdict.warnings,
        });
      } catch (err) {
        results.push({ label, failed: photoCheckFailureKind(err), error: err instanceof Error ? err.message.slice(0, 200) : String(err) });
      }
    }
    report.photos = results;
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main()
  .catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
