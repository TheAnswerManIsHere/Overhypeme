/**
 * @purpose The Facts page's calls for its needs-attention strip, select-all, step-through and bulk runs, and the words each bulk action and skip reason is shown in.
 * @subsystem moderation
 *
 * Plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, 3D; Issue #1018, increment
 * 3.3. Server: api-server routes/admin.ts (`/admin/facts/ids`,
 * `/admin/facts/bulk…`) and lib/factBulk.ts.
 */
import type { FactBulkAction, FactBulkEstimate, FactBulkRunStatus, FactBulkSkipReason } from "@workspace/api-zod";

export const BULK_ACTION_WORDS: Record<FactBulkAction, { label: string; does: string; done: string }> = {
  rerun_taxonomy: {
    label: "Re-run taxonomy",
    does: "Runs the AI taxonomy again on each live fact. The new result replaces the stored one; nothing members see changes.",
    done: "taxonomy runs",
  },
  redraw_examples: {
    label: "Redraw stale or missing examples",
    does: "Draws new pictures for each live fact's gags whose published example is missing or out of date. Nothing is approved or published: open each fact to approve its new pictures, then Publish changes.",
    done: "facts redrawn",
  },
};

export const SKIP_WORDS: Record<FactBulkSkipReason, string> = {
  not_found: "no longer exists",
  not_approved: "not an approved fact",
  deactivated: "deactivated",
  nothing_to_redraw: "nothing to redraw",
};

export function usd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

async function readJson<T>(r: Response, what: string): Promise<T> {
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw Object.assign(new Error(data.error ?? `Could not ${what} (${r.status}).`), { status: r.status, body: data });
  return data;
}

/** Every fact id the list's filters match, newest first. */
export async function loadFactIds(params: URLSearchParams): Promise<{ ids: number[]; truncated: boolean }> {
  const r = await fetch(`/api/admin/facts/ids?${params}`, { credentials: "include" });
  return readJson(r, "load the facts");
}

export async function estimateBulk(action: FactBulkAction, factIds: number[]): Promise<FactBulkEstimate> {
  const r = await fetch("/api/admin/facts/bulk/estimate", {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, factIds }),
  });
  return readJson(r, "work out the cost");
}

export type StartBulkAnswer =
  | { kind: "started"; batchId: string; alreadyQueued: number[] }
  /** Every fact is still in an earlier run of the action: no new run, nothing to follow. */
  | { kind: "nothing_new"; alreadyQueued: number[] }
  | { kind: "cost_changed"; estimate: FactBulkEstimate; message: string };

export async function startBulk(action: FactBulkAction, factIds: number[], acceptedUsd: number): Promise<StartBulkAnswer> {
  const r = await fetch("/api/admin/facts/bulk", {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, factIds, acceptedUsd }),
  });
  if (r.status === 409) {
    const body = (await r.json().catch(() => ({}))) as { code?: string; estimate?: FactBulkEstimate; error?: string };
    if (body.code === "COST_CHANGED" && body.estimate) return { kind: "cost_changed", estimate: body.estimate, message: body.error ?? "The cost went up." };
  }
  const data = await readJson<{ batchId: string | null; alreadyQueued: number[] }>(r, "start the run");
  if (!data.batchId) return { kind: "nothing_new", alreadyQueued: data.alreadyQueued ?? [] };
  return { kind: "started", batchId: data.batchId, alreadyQueued: data.alreadyQueued ?? [] };
}

export async function loadBulkRuns(): Promise<FactBulkRunStatus[]> {
  const r = await fetch("/api/admin/facts/bulk", { credentials: "include" });
  return (await readJson<{ runs: FactBulkRunStatus[] }>(r, "load the bulk runs")).runs;
}

export async function loadBulkRun(batchId: string): Promise<FactBulkRunStatus> {
  const r = await fetch(`/api/admin/facts/bulk/${batchId}`, { credentials: "include" });
  return readJson(r, "load the run");
}

/** Whether a run still has work in flight: facts queued or running, or a redraw's pictures drawing. */
export function runIsBusy(run: FactBulkRunStatus): boolean {
  return run.facts.queued + run.facts.running > 0 || (run.pictures?.drawing ?? 0) > 0;
}
