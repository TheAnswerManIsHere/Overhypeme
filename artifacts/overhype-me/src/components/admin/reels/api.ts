/** PROTOTYPE (Issue #2235): what the gags screen asks the server for about video gags (routes/adminReels.ts). */
import type { ReelAskKind, ReelAskView, ReelDirection, ReelGagView, ReelOutfitOption, ReelPart, ReelStar, ReelTakeView } from "@workspace/api-zod/reelDirection";
import type { ReelFinish, ReelMark, ReelReadingView } from "@workspace/api-zod/reelVoice";
import { readError } from "@/components/admin/readError";

export class ReelRequestError extends Error {
  /** `gag` is the newer version a refused save ran into. */
  constructor(message: string, readonly status: number, readonly gag?: ReelGagView) { super(message); }
}

async function call<T>(path: string, init?: { method: string; body?: unknown; keepalive?: boolean }): Promise<T> {
  const r = await fetch(`/api/admin/reels${path}`, {
    method: init?.method ?? "GET", credentials: "include", ...(init?.keepalive ? { keepalive: true } : {}),
    ...(init?.body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) } : {}),
  });
  if (!r.ok) {
    const newer = r.status === 409 ? ((await r.clone().json().catch(() => null)) as { gag?: ReelGagView } | null)?.gag : undefined;
    throw new ReelRequestError(await readError(r), r.status, newer);
  }
  return (await r.json()) as T;
}

export interface AskRequest { key: string; kind: ReelAskKind; factId: number; star: ReelStar; shape: ReelDirection["shape"]; direction?: ReelDirection; part?: ReelPart }

export const reelsApi = {
  options: () => call<{ outfits: ReelOutfitOption[] }>("/options").then((r) => r.outfits),
  place: (factId: number) => call<{ path: string }>(`/place?factId=${factId}`).then((r) => r.path),
  gags: (factId: number) => call<{ gags: ReelGagView[]; template: string }>(`/gags?factId=${factId}`),
  addGag: (factId: number) => call<{ gag: ReelGagView }>("/gags", { method: "POST", body: { factId } }).then((r) => r.gag),
  saveGag: (id: number, body: { version: number; star: ReelStar; direction: ReelDirection }, keepalive = false) =>
    call<{ gag: ReelGagView }>(`/gags/${id}`, { method: "PUT", body, keepalive }).then((r) => r.gag),
  changeGag: (id: number, body: { removed: boolean } | { chosenTakeId: number | null }) => call<{ gag: ReelGagView }>(`/gags/${id}`, { method: "PATCH", body }).then((r) => r.gag),
  saveFinish: (id: number, finish: ReelFinish, keepalive = false) => call<{ gag: ReelGagView }>(`/gags/${id}/finish`, { method: "PUT", body: { finish }, keepalive }).then((r) => r.gag),
  readings: (gagId: number) => call<{ readings: ReelReadingView[] }>(`/readings?gagId=${gagId}`).then((r) => r.readings),
  askReading: (body: { key: string; gagId: number; marks: ReelMark[] }) => call<{ reading: ReelReadingView }>("/readings", { method: "POST", body }).then((r) => r.reading),
  readingSound: async (id: number): Promise<ArrayBuffer> => {
    const r = await fetch(`/api/admin/reels/readings/${id}/audio`, { credentials: "include" });
    if (!r.ok) throw new ReelRequestError(await readError(r), r.status);
    return r.arrayBuffer();
  },
  startAsk: (body: AskRequest) => call<ReelAskView>("/asks", { method: "POST", body }),
  readAsk: (key: string) => call<ReelAskView>(`/asks/${key}`),
  takes: (gagId: number) => call<{ takes: ReelTakeView[] }>(`/takes?gagId=${gagId}`).then((r) => r.takes),
  render: (body: { key: string; gagId: number; star: ReelStar; direction: ReelDirection }) => call<{ take: ReelTakeView }>("/takes", { method: "POST", body }).then((r) => r.take),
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
