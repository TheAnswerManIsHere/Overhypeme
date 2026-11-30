/**
 * @purpose The drawing screen's pacing (plan docs/plans/PLAN_DRAWING_SHOW.md, Issue #1370): an engine's typical time, measured from the member pictures delivered on the engine they were routed to, chosen once per picture at its creation and stored on it.
 * @subsystem visual-pipeline
 */
import { and, desc, isNotNull, sql } from "drizzle-orm";
import { db, imagePromptAttemptsTable, type MemberPacing } from "@workspace/db";

export type { MemberPacing };

/** The most recent deliveries an engine's typical time is taken from. */
const PACING_WINDOW = 50;
/** Fewer deliveries than this, and an engine has no typical time: nothing is shown or claimed. */
const PACING_MIN_SAMPLES = 10;

/** The engine a member picture was routed to: the fallback's routed engine when it fell back, else the engine it was built for (David, Q8: 1). */
const ROUTED_ENGINE = sql<string>`COALESCE(${imagePromptAttemptsTable.engineFallback}->>'routedEngineId', ${imagePromptAttemptsTable.actualImageEngineId})`;

/** Nearest-rank percentile of an ascending list. */
function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

/** The pacing a set of wait durations gives, or null when there are too few. Pure, for the tests. */
export function pacingFromSamples(durationsMs: number[]): MemberPacing | null {
  const ok = durationsMs.filter((d) => Number.isFinite(d) && d > 0);
  if (ok.length < PACING_MIN_SAMPLES) return null;
  const sorted = [...ok].sort((a, b) => a - b);
  return { medianMs: Math.round(percentile(sorted, 0.5)), p90Ms: Math.round(percentile(sorted, 0.9)) };
}

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; value: Promise<MemberPacing | null> }>();

/** Forget cached statistics (tests). */
export function clearPacingCache(): void { cache.clear(); }

/**
 * An engine's typical time now: the median and 90th percentile of the waits
 * (`created_at` to `member_delivered_at`, David Q9: 1) of its last
 * `PACING_WINDOW` delivered member pictures, by routed engine. Null under
 * `PACING_MIN_SAMPLES`. A minute of staleness is immaterial, so it is cached.
 */
export function currentEnginePacing(engineId: string): Promise<MemberPacing | null> {
  const hit = cache.get(engineId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  // The promise is cached, so requests arriving together share one query.
  const value = db.select({
    ms: sql<number>`(EXTRACT(EPOCH FROM (${imagePromptAttemptsTable.memberDeliveredAt} - ${imagePromptAttemptsTable.createdAt})) * 1000)::float8`,
  }).from(imagePromptAttemptsTable)
    .where(and(
      isNotNull(imagePromptAttemptsTable.memberRequestId),
      isNotNull(imagePromptAttemptsTable.memberDeliveredAt),
      sql`${ROUTED_ENGINE} = ${engineId}`,
    ))
    .orderBy(desc(imagePromptAttemptsTable.memberDeliveredAt))
    .limit(PACING_WINDOW)
    .then((rows) => pacingFromSamples(rows.map((r) => Number(r.ms))));
  cache.set(engineId, { at: Date.now(), value });
  value.catch(() => cache.delete(engineId));
  return value;
}

