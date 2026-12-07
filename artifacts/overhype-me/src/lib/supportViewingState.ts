/**
 * @purpose What this tab knows about its viewing as a member (plan docs/plans/PLAN_SUPPORT_VIEWING_ENDED_LOCK.md): the server's last answer about the viewing (GET /api/support-viewing) and whether the viewing has ended, held once for the bar and the lock. Only the server's own answer that the viewing ended, or a request refused with SUPPORT_VIEWING_ENDED or SUPPORT_VIEWING_INVALID, marks it ended; a network failure, a server error, any other refusal and the client's own countdown never do. Ended is sticky: nothing but Exit's full page load leaves it. A refusal starts one fresh state read so the bar can name how it ended, and a read already in flight before that refusal cannot stand in for it.
 * @subsystem accounts-auth
 */

export interface ViewingAnswer {
  state: "live" | "ended";
  member: { name: string; handle: string | null };
  endsAt: string | null;
  endReason: string | null;
  now: string;
}

export interface SupportViewingSnapshot {
  /** The server's last readable answer about this viewing. */
  answer: ViewingAnswer | null;
  /** The last state read failed without saying the viewing ended. */
  readFailed: boolean;
  /** Set once the viewing is known to have ended; never cleared. `reason` is the server's end reason, when known. */
  ended: { reason: string | null } | null;
  /** Server clock minus this browser's, from the last answer. */
  skew: number;
}

export const SUPPORT_VIEWING_STATE_PATH = "/api/support-viewing";
const ENDING_CODES = new Set(["SUPPORT_VIEWING_ENDED", "SUPPORT_VIEWING_INVALID"]);
const INITIAL: SupportViewingSnapshot = { answer: null, readFailed: false, ended: null, skew: 0 };

let snapshot: SupportViewingSnapshot = INITIAL;
const listeners = new Set<() => void>();

function update(patch: Partial<SupportViewingSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

function markEnded(reason: string | null): void {
  if (!snapshot.ended) update({ ended: { reason } });
  else if (reason && !snapshot.ended.reason) update({ ended: { reason } });
}

async function refusalCode(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { code?: unknown };
    return typeof body.code === "string" ? body.code : null;
  } catch {
    return null;
  }
}

// Refusals bump the generation; a read is shared only with callers of the
// generation it began in, so the read after a refusal is always a fresh one.
let generation = 0;
let inflight: { generation: number; read: Promise<void> } | null = null;

type Outcome = { answer: ViewingAnswer } | { ended: true } | { failed: true };

async function readState(): Promise<Outcome> {
  let res: Response;
  try {
    res = await fetch(SUPPORT_VIEWING_STATE_PATH, { credentials: "include" });
  } catch {
    return { failed: true };
  }
  if (res.ok) {
    try { return { answer: (await res.json()) as ViewingAnswer }; } catch { return { failed: true }; }
  }
  if (res.status === 401 && ENDING_CODES.has((await refusalCode(res)) ?? "")) return { ended: true };
  return { failed: true };
}

function apply(outcome: Outcome): void {
  if ("answer" in outcome) {
    const body = outcome.answer;
    const skew = Date.parse(body.now) - Date.now();
    // A live answer after an ending can only be stale: the server ends a viewing once and for good.
    update({ answer: body, readFailed: false, skew: Number.isFinite(skew) ? skew : 0 });
    if (body.state === "ended") markEnded(body.endReason ?? null);
  } else if ("ended" in outcome) {
    markEnded(null);
  } else {
    update({ readFailed: true });
  }
}

/** Reads the server's state about this viewing; callers of the same generation share one read. */
export function refreshSupportViewing(): Promise<void> {
  if (inflight && inflight.generation === generation) return inflight.read;
  const entry: { generation: number; read: Promise<void> } = { generation, read: Promise.resolve() };
  // The read is no longer shared from the moment its answer is in, before anyone hears it.
  entry.read = readState().then((outcome) => { if (inflight === entry) inflight = null; apply(outcome); });
  inflight = entry;
  return entry.read;
}

/** A request was refused because the viewing ended or its credential is refused: lock now, then learn how. */
export function noteSupportRefusal(): void {
  if (snapshot.ended) return;
  markEnded(null);
  generation += 1;
  void refreshSupportViewing();
}

function isStatePath(url: string): boolean {
  try { return new URL(url, window.location.origin).pathname.replace(/\/+$/, "") === SUPPORT_VIEWING_STATE_PATH; } catch { return false; }
}

/**
 * The fetch interceptor's look at a support request's answer. The caller keeps
 * the original response; the state read handles its own refusal.
 */
export async function inspectForSupportRefusal(url: string, res: Response): Promise<void> {
  if (res.status !== 401 || isStatePath(url)) return;
  if (ENDING_CODES.has((await refusalCode(res.clone())) ?? "")) noteSupportRefusal();
}

export function subscribeSupportViewing(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getSupportViewingSnapshot(): SupportViewingSnapshot {
  return snapshot;
}

/** Tests only: forget everything. */
export function resetSupportViewingStateForTests(): void {
  snapshot = INITIAL;
  generation = 0;
  inflight = null;
  listeners.clear();
}
