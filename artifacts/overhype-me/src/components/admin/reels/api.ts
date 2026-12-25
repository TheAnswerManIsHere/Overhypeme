/** PROTOTYPE (Issue #2235): what the Reels page asks the server for (routes/adminReels.ts). */
import type { ReelAskKind, ReelAskView, ReelDirection, ReelFactView, ReelOutfitOption, ReelPart, ReelStar, ReelTakeView } from "@workspace/api-zod/reelDirection";
import { readError } from "@/components/admin/readError";

export class ReelRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function call<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  const r = await fetch(`/api/admin/reels${path}`, {
    method: init?.method ?? "GET", credentials: "include",
    ...(init?.body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) } : {}),
  });
  if (!r.ok) throw new ReelRequestError(await readError(r), r.status);
  return (await r.json()) as T;
}

export interface AskRequest { key: string; kind: ReelAskKind; factId: number; star: ReelStar; shape: ReelDirection["shape"]; direction?: ReelDirection; part?: ReelPart }

export const reelsApi = {
  options: () => call<{ outfits: ReelOutfitOption[] }>("/options").then((r) => r.outfits),
  facts: (q: string) => call<{ facts: ReelFactView[] }>(`/facts?q=${encodeURIComponent(q)}`).then((r) => r.facts),
  startAsk: (body: AskRequest) => call<ReelAskView>("/asks", { method: "POST", body }),
  readAsk: (key: string) => call<ReelAskView>(`/asks/${key}`),
  takes: (factId: number) => call<{ takes: ReelTakeView[] }>(`/takes?factId=${factId}`).then((r) => r.takes),
  render: (body: { key: string; factId: number; star: ReelStar; direction: ReelDirection }) => call<{ take: ReelTakeView }>("/takes", { method: "POST", body }).then((r) => r.take),
  judge: (id: number, body: { score?: number | null; notes?: string }) => call<{ take: ReelTakeView }>(`/takes/${id}`, { method: "PATCH", body }).then((r) => r.take),
  collect: (id: number) => call<{ take: ReelTakeView }>(`/takes/${id}/collect`, { method: "POST" }).then((r) => r.take),
};

export const newKey = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const messageOf = (err: unknown): string => (err instanceof ReelRequestError ? err.message : "The connection failed. Check it and try again.");

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One paid request to the AI, from the press to its answer. The key is made
 * once, so a lost reply is looked for under it and never asked again.
 */
export async function askAi(request: Omit<AskRequest, "key">, alive: () => boolean, pollMs = 1500): Promise<Extract<ReelAskView, { state: "done" }> | null> {
  const key = newKey();
  let view: ReelAskView = { state: "working" };
  try {
    view = await reelsApi.startAsk({ ...request, key });
  } catch (err) {
    if (err instanceof ReelRequestError) throw err; // the server said no: nothing was asked
  }
  let misses = 0;
  while (view.state === "working") {
    await wait(pollMs);
    if (!alive()) return null;
    try {
      view = await reelsApi.readAsk(key);
      misses = 0;
    } catch (err) {
      if (err instanceof ReelRequestError && err.status === 404) throw err;
      if (++misses > 20) throw err;
    }
  }
  if (view.state === "failed") throw new ReelRequestError(view.error, 502);
  return view;
}
