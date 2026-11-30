/**
 * @purpose Proves the server-drawn preview of a meme on an Overhype (plan docs/plans/PLAN_OVERHYPE_WHO_2.md): edits are coalesced and paced below the render limit, the latest edit always wins, a non-JSON 429 with Retry-After waits and recovers to the latest state, and a stale answer is never shown as current.
 * @subsystem meme-studio
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useServerPreview, SERVER_PREVIEW_MIN_INTERVAL_MS } from "../useServerPreview";

let sent: string[] = [];
let answer: (body: string) => Response | Promise<Response>;

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  answer = () => new Response("jpg", { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { sent.push(String(init.body)); return answer(String(init.body)); }));
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:${sent.length}`, revokeObjectURL: () => {} }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const flush = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe("useServerPreview", () => {
  it("coalesces a burst of edits and paces requests below the limit, ending on the latest", async () => {
    const { result, rerender } = renderHook(({ b }) => useServerPreview(b), { initialProps: { b: { x: 0 } as Record<string, unknown> | null } });
    for (let x = 1; x <= 30; x++) { rerender({ b: { x } }); await flush(100); }
    await flush(10_000);
    // 30 edits over 3 seconds, then quiet: far fewer requests than edits, never faster than the pace.
    expect(sent.length).toBeLessThanOrEqual(Math.ceil(13_000 / SERVER_PREVIEW_MIN_INTERVAL_MS) + 1);
    expect(JSON.parse(sent.at(-1)!)).toEqual({ x: 30 });
    expect(result.current.status).toBe("current");
  });

  it("a non-JSON 429 waits its Retry-After and recovers using the latest state", async () => {
    let limited = true;
    answer = () => (limited
      ? new Response("<html>Too many requests</html>", { status: 429, headers: { "Retry-After": "5", "Content-Type": "text/html" } })
      : new Response("jpg", { status: 200 }));
    const { result, rerender } = renderHook(({ b }) => useServerPreview(b), { initialProps: { b: { x: 1 } as Record<string, unknown> | null } });
    await flush(500);
    expect(result.current.status).toBe("waiting");
    rerender({ b: { x: 2 } });
    limited = false;
    await flush(4_000);
    expect(sent).toHaveLength(1);
    await flush(2_000);
    expect(JSON.parse(sent.at(-1)!)).toEqual({ x: 2 });
    expect(result.current.status).toBe("current");
  });

  it("an answer for an older edit is never shown as current", async () => {
    let release: (r: Response) => void = () => {};
    answer = (body) => (JSON.parse(body).x === 1 ? new Promise<Response>((r) => { release = r; }) : new Response("new"));
    const { result, rerender } = renderHook(({ b }) => useServerPreview(b), { initialProps: { b: { x: 1 } as Record<string, unknown> | null } });
    await flush(500);
    rerender({ b: { x: 2 } });
    await act(async () => { release(new Response("old")); });
    expect(result.current.url).toBeNull();
    expect(result.current.status).toBe("drawing");
    await flush(SERVER_PREVIEW_MIN_INTERVAL_MS + 500);
    expect(JSON.parse(sent.at(-1)!)).toEqual({ x: 2 });
    expect(result.current.status).toBe("current");
  });

  it("an answer arriving after the builder is gone schedules nothing more, whether a 429 or a failure (PR #1377, round 1)", async () => {
    for (const late of [
      () => new Response("<html>slow down</html>", { status: 429, headers: { "Retry-After": "3" } }),
      () => new Response("nope", { status: 500 }),
    ]) {
      sent = [];
      let release: (r: Response) => void = () => {};
      answer = () => new Promise<Response>((r) => { release = r; });
      const { unmount } = renderHook(() => useServerPreview({ x: 1 }));
      await flush(500);
      expect(sent).toHaveLength(1);
      unmount();
      await act(async () => { release(late()); });
      await flush(60_000);
      expect(sent).toHaveLength(1);
    }
  });

  it("does nothing for a photo meme", async () => {
    const { result } = renderHook(() => useServerPreview(null));
    await flush(5_000);
    expect(sent).toHaveLength(0);
    expect(result.current.status).toBe("idle");
  });
});
