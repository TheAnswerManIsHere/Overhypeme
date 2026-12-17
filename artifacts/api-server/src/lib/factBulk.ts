/**
 * @purpose The Facts page's bulk actions: re-run the taxonomy, or redraw a live fact's stale or missing examples, over a selection, each a tracked run with its cost stated before it starts, and neither able to approve or publish anything.
 * @subsystem moderation
 *
 * Plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, 3D ("bulk actions limited to
 * the mechanical ones … each a tracked job with queued, running, done, failed
 * and skipped counts and a stated cost before any paid run; a bulk re-draw only
 * prepares replacement pictures in draft sets and can neither approve nor
 * publish them"); Issue #1018, increment 3.3.
 *
 * A run is one `fact_bulk` job per selected fact on the shared queue, all
 * carrying the run's `batchId`; the run's status is read back from those jobs
 * (and, for a redraw, from the renders recorded under the same batch id), so
 * there is no second status channel and no table of its own. A fact the run
 * leaves out still gets its job, which records why it was skipped, so a
 * reloaded page shows the whole run.
 *
 * What each job does is the same thing its one-fact button does:
 *  - re-run taxonomy: the stored-taxonomy run (`runEnrichmentForFact`, origin
 *    "rerun"), recorded as "classification_rerun";
 *  - redraw examples: `drawGagKinds` for each published gag's kinds whose
 *    published example is missing or stale and that have no current draft pick,
 *    recorded as "gag_renders_requested". Drawing makes a render; only a
 *    moderator's approval (`approveGagRender`) makes it a pick, and only
 *    "Publish changes" makes a pick what members see.
 *
 * Both act on live facts only: a deactivated fact's taxonomy run is skipped by
 * the run's own guard (`resolveGenericFactEnrichmentDecision`), and a
 * deactivated fact's pictures are offered to nobody (from 2.2's build report:
 * "a stale-example bulk redraw should leave out deactivated facts").
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, factsTable } from "@workspace/db";
import { asyncJobsTable, factTaxonomyRunsTable, imagePromptAttemptsTable, type AsyncJobRow } from "@workspace/db/schema";
import {
  FACT_BULK_MAX_FACTS,
  GAG_EXAMPLE_KINDS,
  REQUIRED_GAG_EXAMPLE_KINDS,
  type FactBulkAction,
  type FactBulkEstimate,
  type FactBulkItemState,
  type FactBulkRunStatus,
  type FactBulkSkipReason,
  type GagExampleKind,
  gagName,
} from "@workspace/api-zod";
import { RESUMES_FROM_CHECKPOINTS, enqueueJob, registerJobHandler, terminalFailure, type HandlerResult, type JobHandler } from "./asyncJobs";
import { recordAdminAction } from "./adminActions";
import { draftHoldsCurrentPick, publishedExampleIsCurrent } from "./factAttention";
import { runEnrichmentForFact } from "./enrichmentJobs";
import { enrichFact, resolveFactEnrichmentLLMSettings } from "./factEnrichment";
import { resolveFactEnrichmentSystemPrompt } from "./factEnrichmentConfig";
import { FACT_CHARACTERS_SYSTEM_PROMPT } from "./factCharacters";
import { REASONING_TOKEN_HEADROOM, chatModelTuningParams } from "./openaiChatParams";
import { withoutLlmRetries } from "./utilityLLM";
import { drawGagKinds } from "./reviewRenderScenarios";
import { assertCanRunGagRenders } from "./gags/gagStore";
import { currentRenderRouting, fallbackEngineIdFor } from "./imageEngineRouting";
import { codeEngineDefinition } from "./engineInterpreter";
import { perCallBoundUsd, type PriceModel } from "./engines";
import { UNPRICED_CALL_BOUND_USD } from "./memberPictures/spend";
import { logger } from "./logger";
import { ordinalsForFacts } from "./gags/ordinals";

export const FACT_BULK_QUEUE = "fact_bulk";

/**
 * OpenAI's published GPT-5.5 rates, US dollars a million tokens (the model's
 * page, read 2026-11-28). The catalogue holds no price for the enricher
 * (`openai-enricher`, `estimatedCostUsdPerCall: null`), so they are kept beside
 * the model they price. Another model is priced at the highest rates here.
 */
const ENRICHER_USD_PER_MILLION: Readonly<Record<string, { input: number; output: number }>> = {
  "gpt-5.5": { input: 5, output: 30 },
};

/** The paid calls one taxonomy run makes at most: the classification, its one corrective re-ask, and the character list (lib/factEnrichment.ts `enrichFact`). */
export const TAXONOMY_CALLS_PER_RUN = 3;

/** Characters a token is counted at, low on purpose so an input allowance is never short (English runs about four). */
const CHARS_PER_TOKEN = 3;
/** The most a corrective re-ask adds to the first call's input: its instruction and the error it quotes. */
const CORRECTIVE_EXTRA_CHARS = 2000;

/**
 * The most one taxonomy run on a fact can cost, in US dollars: each of its
 * three calls at its input allowance plus the completion ceiling its request
 * carries (PR #1364 round 3). The ceiling is taken from the rule that shapes
 * the request (`resolveFactEnrichmentLLMSettings`, then
 * `chatModelTuningParams`, which adds the reasoning headroom), so a change to
 * either moves the quote. The run makes each call once: the bulk job runs
 * inside `withoutLlmRetries`.
 */
export async function taxonomyRunWorstCaseUsd(factTextChars: number): Promise<number> {
  const settings = await resolveFactEnrichmentLLMSettings();
  const model = settings.model ?? "";
  const tuning = chatModelTuningParams({ model: model || "gpt-5.5", maxTokens: settings.maxTokens, temperature: settings.temperature, reasoningEffort: settings.reasoningEffort });
  const completion = Math.max(tuning.max_completion_tokens ?? 0, tuning.max_tokens ?? 0, settings.maxTokens + REASONING_TOKEN_HEADROOM * (model ? 0 : 1));
  const known = Object.values(ENRICHER_USD_PER_MILLION);
  const rates = ENRICHER_USD_PER_MILLION[model] ?? {
    input: Math.max(...known.map((r) => r.input)),
    output: Math.max(...known.map((r) => r.output)),
  };
  const classifyPrompt = (await resolveFactEnrichmentSystemPrompt()).prompt.length;
  const inputChars = [
    classifyPrompt + factTextChars, // the classification
    classifyPrompt + factTextChars + CORRECTIVE_EXTRA_CHARS, // its corrective re-ask
    FACT_CHARACTERS_SYSTEM_PROMPT.length + factTextChars, // the character list
  ];
  return inputChars.reduce((usd, chars) =>
    usd + (Math.ceil(chars / CHARS_PER_TOKEN) * rates.input + completion * rates.output) / 1_000_000, 0);
}

/**
 * What Start accepted for one fact, from the same read that produced the cost
 * the admin accepted: the reason it was left out, or (a redraw) the gag kinds
 * counted. A job does at most this, narrowed by what is still needed when it
 * runs, so a run never does paid work it was not priced for (PR #1364 round 1).
 */
interface AcceptedScope {
  skip?: FactBulkSkipReason;
  targets?: Array<{ gagId: number; kind: GagExampleKind }>;
}

interface BulkJobPayload {
  batchId: string;
  action: FactBulkAction;
  factId: number;
  adminId: string;
  accepted: AcceptedScope;
}

interface BulkJobResult {
  skipped?: FactBulkSkipReason;
  renders?: number;
}

/** A redraw's work on one gag: the kinds whose published example is missing or stale. */
export interface RedrawTarget {
  factId: number;
  gagId: number;
  kind: GagExampleKind;
  why: "missing" | "stale";
}

const kindArray = sql`ARRAY[${sql.join(GAG_EXAMPLE_KINDS.map((k) => sql`${k}`), sql`, `)}]::text[]`;
const requiredArray = sql`ARRAY[${sql.join(REQUIRED_GAG_EXAMPLE_KINDS.map((k) => sql`${k}`), sql`, `)}]::text[]`;

/**
 * Each published gag's kinds on the given live facts whose published example
 * is missing (a required kind with none) or stale (`publishedExampleIsCurrent` false),
 * leaving out a kind whose draft already holds a current pick
 * (`draftHoldsCurrentPick`): the replacement is there, waiting to be
 * published. The conditions the "example missing" and "example stale" checks
 * read (lib/factAttention.ts), per kind; the stale check leaves out the same
 * waiting picks, through the same definition (Issue #1366).
 */
export async function redrawTargets(factIds: readonly number[]): Promise<RedrawTarget[]> {
  if (factIds.length === 0) return [];
  const rows = await db.execute<{ fact_id: number; gag_id: string | number; kind: GagExampleKind; why: "missing" | "stale" }>(sql`
    SELECT g.fact_id, g.id AS gag_id, k.kind,
      CASE WHEN pub.id IS NULL THEN 'missing' ELSE 'stale' END AS why
    FROM fact_gags g
    JOIN facts f ON f.id = g.fact_id
    CROSS JOIN unnest(${kindArray}) AS k(kind)
    LEFT JOIN fact_gag_examples pub ON pub.gag_id = g.id AND pub.stage = 'approved' AND pub.subject_kind = k.kind
    WHERE g.fact_id IN (${sql.join(factIds.map((id) => sql`${id}`), sql`, `)})
      AND f.is_active AND f.approved_at IS NOT NULL
      AND g.removed_at IS NULL AND g.approved_content IS NOT NULL AND NOT g.draft_removed
      AND (
        (pub.id IS NULL AND k.kind = ANY(${requiredArray}))
        OR (pub.id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM image_prompt_attempts a WHERE a.id = pub.attempt_id AND ${publishedExampleIsCurrent}))
      )
      AND NOT ${draftHoldsCurrentPick(sql`g.id`, sql`k.kind`)}
    ORDER BY g.fact_id, g.id, k.kind`);
  return rows.rows.map((r) => ({ factId: Number(r.fact_id), gagId: Number(r.gag_id), kind: r.kind, why: r.why }));
}

/** Why each fact is left out of the action, or undefined when it is acted on. */
async function eligibility(
  action: FactBulkAction,
  factIds: readonly number[],
): Promise<{ skip: Map<number, FactBulkSkipReason>; targets: RedrawTarget[]; textChars: Map<number, number> }> {
  const skip = new Map<number, FactBulkSkipReason>();
  if (factIds.length === 0) return { skip, targets: [], textChars: new Map() };
  const facts = await db.select({ id: factsTable.id, approvedAt: factsTable.approvedAt, isActive: factsTable.isActive, textChars: sql<number>`length(${factsTable.text})`.mapWith(Number) })
    .from(factsTable).where(inArray(factsTable.id, [...factIds]));
  const byId = new Map(facts.map((f) => [f.id, f]));
  const textChars = new Map(facts.map((f) => [f.id, f.textChars]));
  const live: number[] = [];
  for (const id of factIds) {
    const f = byId.get(id);
    if (!f) skip.set(id, "not_found");
    else if (!f.approvedAt) skip.set(id, "not_approved");
    else if (!f.isActive) skip.set(id, "deactivated");
    else live.push(id);
  }
  if (action !== "redraw_examples") return { skip, targets: [], textChars };
  const targets = await redrawTargets(live);
  const withWork = new Set(targets.map((t) => t.factId));
  for (const id of live) if (!withWork.has(id)) skip.set(id, "nothing_to_redraw");
  return { skip, targets, textChars };
}

/** The most one picture of today's photoreal reference-photo engine can cost, a refusal's fallback redraw included. */
export async function pictureWorstCaseUsd(): Promise<number> {
  const routed = (await currentRenderRouting()).i2i;
  const bound = (engineId: string | null): number => {
    if (!engineId) return 0;
    const def = codeEngineDefinition(engineId);
    if (def?.priceModel) return perCallBoundUsd(def.priceModel as PriceModel);
    const est = def?.estimatedCostUsdPerCall != null ? Number(def.estimatedCostUsdPerCall) : NaN;
    return Number.isFinite(est) ? est : UNPRICED_CALL_BOUND_USD;
  };
  return bound(routed) + bound(fallbackEngineIdFor(routed));
}

/** One read of what the action would do: the estimate, and the per-fact scope it was worked out from. */
async function planBulkAction(action: FactBulkAction, ids: readonly number[]): Promise<{ estimate: FactBulkEstimate; skip: Map<number, FactBulkSkipReason>; targets: RedrawTarget[] }> {
  const { skip, targets, textChars } = await eligibility(action, ids);
  const eligible = ids.length - skip.size;
  let paidCalls: number;
  let worstCaseUsd: number;
  if (action === "rerun_taxonomy") {
    const acted = ids.filter((id) => !skip.has(id));
    paidCalls = acted.length * TAXONOMY_CALLS_PER_RUN;
    worstCaseUsd = (await Promise.all(acted.map((id) => taxonomyRunWorstCaseUsd(textChars.get(id) ?? 0)))).reduce((a, b) => a + b, 0);
  } else {
    paidCalls = targets.length;
    worstCaseUsd = paidCalls ? paidCalls * await pictureWorstCaseUsd() : 0;
  }
  const estimate: FactBulkEstimate = {
    action,
    selected: ids.length,
    eligible,
    skipped: [...skip].map(([factId, reason]) => ({ factId, reason })),
    paidCalls,
    // Rounded up, so the stated ceiling is never a cent under the bound.
    worstCaseUsd: Math.ceil(worstCaseUsd * 100 - 1e-9) / 100,
  };
  return { estimate, skip, targets };
}

/** What the action would do over these facts and the most it could cost. Reads only. */
export async function estimateBulkAction(action: FactBulkAction, factIds: readonly number[]): Promise<FactBulkEstimate> {
  return (await planBulkAction(action, [...new Set(factIds)])).estimate;
}

export type StartBulkResult =
  | { kind: "started"; batchId: string; queued: number; alreadyQueued: number[]; estimate: FactBulkEstimate }
  /** Every fact is still queued or running in an earlier run of the action: no run was made. */
  | { kind: "nothing_new"; alreadyQueued: number[]; estimate: FactBulkEstimate }
  | { kind: "cost_changed"; estimate: FactBulkEstimate }
  | { kind: "too_many" };

/**
 * Start a run: one job per fact, the skipped ones included so the run records
 * them. Refused when the cost, worked out again now, exceeds what the admin
 * accepted: the selection's work can grow between the estimate and the click.
 * A fact whose job from an earlier run of the same action is still queued or
 * running stays with that run (`alreadyQueued`), so nothing is done twice;
 * when that is every fact, no run is made and none is named (`nothing_new`).
 * Each job carries the scope this one read accepted (`AcceptedScope`).
 */
export async function startBulkAction(
  action: FactBulkAction,
  factIds: readonly number[],
  acceptedUsd: number,
  adminId: string,
): Promise<StartBulkResult> {
  const ids = [...new Set(factIds)];
  if (ids.length === 0 || ids.length > FACT_BULK_MAX_FACTS) return { kind: "too_many" };
  const { estimate, skip, targets } = await planBulkAction(action, ids);
  if (estimate.worstCaseUsd > acceptedUsd + 1e-9) return { kind: "cost_changed", estimate };
  const batchId = randomUUID();
  let queued = 0;
  const alreadyQueued: number[] = [];
  for (const factId of ids) {
    const reason = skip.get(factId);
    const accepted: AcceptedScope = reason ? { skip: reason }
      : action === "redraw_examples" ? { targets: targets.filter((t) => t.factId === factId).map(({ gagId, kind }) => ({ gagId, kind })) }
      : {};
    const payload: BulkJobPayload = { batchId, action, factId, adminId, accepted };
    // One attempt: a run's cost is stated for one try of each fact; a failure
    // shows as failed and is run again by choice.
    const r = await enqueueJob({ queue: FACT_BULK_QUEUE, payload: payload as never, dedupeKey: `fact-bulk:${action}:${factId}`, maxAttempts: 1 });
    if (r.inserted) queued++; else alreadyQueued.push(factId);
  }
  if (queued === 0) return { kind: "nothing_new", alreadyQueued, estimate };
  logger.info({ batchId, action, queued, alreadyQueued: alreadyQueued.length, worstCaseUsd: estimate.worstCaseUsd }, "[fact-bulk] run started");
  return { kind: "started", batchId, queued, alreadyQueued, estimate };
}

const STATE_OF_STATUS: Record<string, FactBulkItemState> = {
  pending: "queued",
  recovering: "queued",
  processing: "running",
  done: "done",
  failed: "failed",
};

/** A gag as a redraw failure stores it: by id, so its name can follow the list when read. Writer and reader share these two. */
const storedGagRef = (gagId: number) => `gag ${gagId}:`;
const STORED_GAG_REF = /\bgag (\d+):/g;

/** "gag 412: …" → "Gag 2: …", or "a removed gag: …" when it is no longer in its fact's list. */
export function nameStoredGagRefs(text: string, ordinals: Map<number, number>): string {
  return text.replace(STORED_GAG_REF, (_m, id: string) => `${gagName(ordinals.get(Number(id)))}:`);
}

/** How long a run can be read back: the recent-runs list's window too. A run's ids are fresh, so the window also bounds the scan. */
const RUN_WINDOW = sql`now() - interval '7 days'`;

/** A run as it stands, from its jobs (and a redraw's renders); null when no job of the last week carries the batch id. */
export async function bulkRunStatus(batchId: string): Promise<FactBulkRunStatus | null> {
  const jobs = await db.select().from(asyncJobsTable)
    .where(and(
      eq(asyncJobsTable.queue, FACT_BULK_QUEUE),
      sql`${asyncJobsTable.createdAt} > ${RUN_WINDOW}`,
      sql`${asyncJobsTable.payload} ->> 'batchId' = ${batchId}`,
    ))
    .orderBy(asc(asyncJobsTable.id));
  if (jobs.length === 0) return null;
  const first = jobs[0]!.payload as BulkJobPayload;
  const isRedraw = first.action === "redraw_examples";
  // A redraw's pictures, per fact, in one read: the fact lines and the run's
  // picture totals come from the same rows, so they cannot disagree.
  const perFact = new Map<number, { drawing: number; done: number; failed: number; error: string | null }>();
  if (isRedraw) {
    const rows = await db.select({
      factId: imagePromptAttemptsTable.factId,
      done: sql<number>`count(*) FILTER (WHERE ${imagePromptAttemptsTable.generatedImageObjectPath} IS NOT NULL)`.mapWith(Number),
      failed: sql<number>`count(*) FILTER (WHERE ${imagePromptAttemptsTable.generatedImageObjectPath} IS NULL AND ${imagePromptAttemptsTable.error} IS NOT NULL)`.mapWith(Number),
      drawing: sql<number>`count(*) FILTER (WHERE ${imagePromptAttemptsTable.generatedImageObjectPath} IS NULL AND ${imagePromptAttemptsTable.error} IS NULL)`.mapWith(Number),
      error: sql<string | null>`min(${imagePromptAttemptsTable.error})`,
    }).from(imagePromptAttemptsTable)
      .where(eq(imagePromptAttemptsTable.reviewRenderBatchId, batchId))
      .groupBy(imagePromptAttemptsTable.factId);
    for (const r of rows) if (r.factId != null) perFact.set(r.factId, { drawing: r.drawing, done: r.done, failed: r.failed, error: r.error });
  }
  const facts: Record<FactBulkItemState, number> = { queued: 0, running: 0, done: 0, failed: 0, skipped: 0 };
  const items = jobs.map((j) => {
    const p = j.payload as BulkJobPayload;
    const result = (j.result ?? null) as BulkJobResult | null;
    const skipped = j.status === "done" && result?.skipped ? result.skipped : null;
    let state: FactBulkItemState = skipped ? "skipped" : (STATE_OF_STATUS[j.status] ?? "queued");
    let error = state === "failed" ? (j.lastError ?? null) : null;
    // A redraw fact whose job is done takes its state from its own pictures in
    // the run (PR #1364 round 3): running while any draws, failed when any
    // failed, done when all drew. One with no picture of its own (all reused,
    // so the earlier run that drew them tracks them) stays done.
    const pics = perFact.get(p.factId);
    if (isRedraw && state === "done" && pics) {
      if (pics.drawing > 0) state = "running";
      else if (pics.failed > 0) {
        state = "failed";
        error = `${pics.failed} of its ${pics.failed + pics.done} picture${pics.failed + pics.done === 1 ? "" : "s"} failed: ${pics.error ?? "no reason recorded"}`;
      }
    }
    facts[state]++;
    return { factId: p.factId, state, reason: skipped, error };
  });
  // A redraw failure stores each gag by id ("gag 412: …", runRedrawJob); it is
  // named here, when read, by the gag's place in its fact's list now (#1669).
  const withGag = items.filter((i) => i.error?.match(STORED_GAG_REF));
  if (withGag.length) {
    const ordinals = await ordinalsForFacts(withGag.map((i) => i.factId));
    for (const i of withGag) i.error = nameStoredGagRefs(i.error!, ordinals);
  }
  let pictures: FactBulkRunStatus["pictures"] = null;
  if (isRedraw) {
    pictures = { drawing: 0, done: 0, failed: 0 };
    for (const v of perFact.values()) { pictures.drawing += v.drawing; pictures.done += v.done; pictures.failed += v.failed; }
  }
  return { batchId, action: first.action, startedAt: jobs[0]!.createdAt.toISOString(), facts, items, pictures };
}

/**
 * The runs a page shows, newest first: the latest run of each action from the
 * last week, and every run still in flight however many runs of its action
 * started after it (PR #1364 round 2). In flight is what the page's
 * `runIsBusy` means: a fact job queued or running, or a redraw's picture still
 * drawing.
 */
export async function recentBulkRuns(): Promise<FactBulkRunStatus[]> {
  const rows = await db.execute<{ batch_id: string }>(sql`
    SELECT batch_id FROM (
      SELECT DISTINCT ON (payload ->> 'action') payload ->> 'batchId' AS batch_id
      FROM async_jobs
      WHERE queue = ${FACT_BULK_QUEUE} AND created_at > ${RUN_WINDOW}
      ORDER BY payload ->> 'action', id DESC
    ) latest
    UNION
    SELECT DISTINCT payload ->> 'batchId' FROM async_jobs
    WHERE queue = ${FACT_BULK_QUEUE} AND created_at > ${RUN_WINDOW}
      AND status IN ('pending', 'recovering', 'processing')
    UNION
    SELECT DISTINCT j.payload ->> 'batchId' FROM async_jobs j
    WHERE j.queue = ${FACT_BULK_QUEUE} AND j.created_at > ${RUN_WINDOW}
      AND EXISTS (
        SELECT 1 FROM image_prompt_attempts a
        WHERE a.review_render_batch_id = j.payload ->> 'batchId'
          AND a.generated_image_object_path IS NULL AND a.error IS NULL)`);
  const runs = await Promise.all(rows.rows.map((r) => bulkRunStatus(r.batch_id)));
  return runs.filter((r): r is FactBulkRunStatus => r !== null).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

let classifier: typeof enrichFact = enrichFact;
/** Test seam: the taxonomy classifier a bulk re-run calls; null restores the real one. */
export function __setBulkClassifierForTest(fn: typeof enrichFact | null): void {
  classifier = fn ?? enrichFact;
}

const skipped = (reason: FactBulkSkipReason): HandlerResult => ({ ok: true, result: { skipped: reason } satisfies BulkJobResult });

async function runTaxonomyJob(p: BulkJobPayload): Promise<HandlerResult> {
  if (p.accepted.skip) return skipped(p.accepted.skip);
  const { skip } = await eligibility("rerun_taxonomy", [p.factId]);
  const reason = skip.get(p.factId);
  if (reason) return skipped(reason);
  await db.update(factsTable).set({ enrichmentStatus: "pending" }).where(eq(factsTable.id, p.factId));
  await recordAdminAction({ factId: p.factId }, p.adminId, "classification_rerun", { bulkRunId: p.batchId });
  const ranAt = await dbNow();
  // Each call once: the stated cost counts one try of each (no SDK retries).
  const result = await withoutLlmRetries(() => runEnrichmentForFact(p.factId, { classify: classifier }, { origin: "rerun", requestedBy: p.adminId }));
  if (!result.ok) return result;
  // The run's own guard can retire it as a no-op (no history row) or discard
  // its result (a "discarded" row) when the fact left the live state while it
  // ran: nothing was stored, so the fact is not reported done (PR #1364 round 2).
  const [run] = await db.select({ outcome: factTaxonomyRunsTable.outcome }).from(factTaxonomyRunsTable)
    .where(and(eq(factTaxonomyRunsTable.factId, p.factId), gte(factTaxonomyRunsTable.createdAt, ranAt)))
    .orderBy(desc(factTaxonomyRunsTable.id)).limit(1);
  if (!run || run.outcome === "discarded") {
    await db.update(factsTable).set({ enrichmentStatus: sql`CASE WHEN ${factsTable.enrichment} IS NULL THEN NULL ELSE 'ok' END` })
      .where(and(eq(factsTable.id, p.factId), eq(factsTable.enrichmentStatus, "pending")));
    return skipped("deactivated");
  }
  return result;
}

/** The database's clock, so a row's created_at compares with it whatever the server's clock says. */
async function dbNow(): Promise<Date> {
  const rows = await db.execute<{ now: Date | string }>(sql`SELECT now() AS now`);
  return new Date(rows.rows[0]!.now);
}

async function runRedrawJob(p: BulkJobPayload): Promise<HandlerResult> {
  if (p.accepted.skip) return skipped(p.accepted.skip);
  const { skip, targets } = await eligibility("redraw_examples", [p.factId]);
  const reason = skip.get(p.factId);
  if (reason) return skipped(reason);
  // Only what Start counted, and of that only what is still needed now.
  const acceptedKinds = new Set((p.accepted.targets ?? []).map((t) => `${t.gagId}:${t.kind}`));
  const byGag = new Map<number, GagExampleKind[]>();
  for (const t of targets) {
    if (acceptedKinds.has(`${t.gagId}:${t.kind}`)) byGag.set(t.gagId, [...(byGag.get(t.gagId) ?? []), t.kind]);
  }
  if (byGag.size === 0) return skipped("nothing_to_redraw");
  let renders = 0;
  const errors: string[] = [];
  for (const [gagId, kinds] of byGag) {
    try {
      await assertCanRunGagRenders(p.factId, gagId, { adminId: p.adminId, reviewId: null });
      const result = await drawGagKinds(gagId, kinds, { adminUserId: p.adminId, batchId: p.batchId, reuseOnlyCurrent: true });
      if ("error" in result) { errors.push(`${storedGagRef(gagId)} ${result.error}`); continue; }
      renders += result.enqueued.length;
      await recordAdminAction({ factId: p.factId }, p.adminId, "gag_renders_requested", { gagId, kinds, redraw: false, bulkRunId: p.batchId });
    } catch (err) {
      errors.push(`${storedGagRef(gagId)} ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (errors.length) {
    // Any accepted gag that could not be started fails the fact, naming each
    // one (PR #1364 round 2). What did start is counted from the renders
    // themselves, since a gag can throw after one of its kinds was queued; those
    // renders are left to finish, and a run by choice later reuses them.
    const [{ started }] = await db.select({ started: sql<number>`count(*)`.mapWith(Number) }).from(imagePromptAttemptsTable)
      .where(and(eq(imagePromptAttemptsTable.reviewRenderBatchId, p.batchId), eq(imagePromptAttemptsTable.factId, p.factId)));
    const startedWords = started === 0 ? "No picture was started" : `${started} picture${started === 1 ? " was" : "s were"} started`;
    return terminalFailure("REDRAW_FAILED", `${startedWords}; ${errors.length === 1 ? "this gag" : "these gags"} could not be: ${errors.join("; ")}.`);
  }
  return { ok: true, result: { renders } satisfies BulkJobResult };
}

export const factBulkJobHandler: JobHandler = {
  async run(payload: unknown): Promise<HandlerResult> {
    const p = payload as Partial<BulkJobPayload>;
    if (typeof p.factId !== "number" || typeof p.batchId !== "string" || typeof p.adminId !== "string") {
      return terminalFailure("BAD_PAYLOAD", "fact_bulk payload is missing its fact, run or admin");
    }
    // No fallback for a job without the accepted scope: working the scope out
    // again here is the gap the scope closes (startBulkAction is the only producer).
    const a = p.accepted;
    if (!a || typeof a !== "object" || (p.action === "redraw_examples" && !a.skip && !Array.isArray(a.targets))) {
      return terminalFailure("BAD_PAYLOAD", "fact_bulk payload is missing the scope its run accepted");
    }
    if (p.action === "rerun_taxonomy") return runTaxonomyJob(p as BulkJobPayload);
    if (p.action === "redraw_examples") return runRedrawJob(p as BulkJobPayload);
    return terminalFailure("BAD_PAYLOAD", `unknown bulk action ${String(p.action)}`);
  },
  // A taxonomy run that ends failed leaves the fact's status failed, not pending.
  async onAbandon(row: AsyncJobRow): Promise<void> {
    const p = (row.payload ?? {}) as Partial<BulkJobPayload>;
    if (p.action === "rerun_taxonomy" && typeof p.factId === "number") {
      await db.update(factsTable).set({ enrichmentStatus: "failed" })
        .where(and(eq(factsTable.id, p.factId), eq(factsTable.enrichmentStatus, "pending")));
    }
  },
};

/** Register the bulk queue with the shared worker. */
export function registerFactBulkHandler(): void {
  // Execution limit (Issue #1000): a taxonomy run's two calls of up to 3 tries of 120 s, or a redraw's
  // few enqueues (each may upload a reference photo), plus margin. Resumes after a stop (plan
  // PLAN_JOB_RESUME.md): a redraw run again reuses the renders its predecessor queued
  // (`reuseOnlyCurrent`, under drawGagKinds' per-kind lock), and a taxonomy run again is the
  // enrichment queue's own run, which repeats its paid call only where no result was committed.
  registerJobHandler(FACT_BULK_QUEUE, factBulkJobHandler, { executionLimitMs: 20 * 60_000, ...RESUMES_FROM_CHECKPOINTS });
}
