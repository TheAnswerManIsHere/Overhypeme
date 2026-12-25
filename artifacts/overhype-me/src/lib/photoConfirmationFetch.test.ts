import { describe, expect, it, vi } from "vitest";

import { PHOTO_CONFIRMATION_HEADER, withPhotoConfirmation, type AskPhotoConfirmation } from "./photoConfirmationFetch";

const VERSION = "2026-11-30";
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refused = (uploadKey: string) => json(409, { error: "photo_confirmation_required", message: "Confirm this photo before using it.", uploadKey });

describe("withPhotoConfirmation (launch Phase 14, increment 5)", () => {
  it("asks before an upload's bytes are sent, and sends the confirmed version with them", async () => {
    const base = vi.fn(async () => json(200, { objectPath: "/objects/uploads/a.jpg" }));
    const ask = vi.fn<AskPhotoConfirmation>(async () => VERSION);
    const f = withPhotoConfirmation(base as unknown as typeof fetch, ask);
    const res = await f("/api/storage/upload-overhype", { method: "POST", body: "bytes" });
    expect(res.status).toBe(200);
    expect(ask).toHaveBeenCalledWith("photo");
    const [, init] = base.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get(PHOTO_CONFIRMATION_HEADER)).toBe(VERSION);
  });

  it("asks for a friend's-photo confirmation on a friend's upload", async () => {
    const base = vi.fn(async () => json(200, {}));
    const ask = vi.fn<AskPhotoConfirmation>(async () => VERSION);
    await withPhotoConfirmation(base as unknown as typeof fetch, ask)("/api/storage/upload-overhype?purpose=friend", { method: "POST" });
    expect(ask).toHaveBeenCalledWith("friend_photo");
  });

  it("a cancelled upload sends nothing and answers the server's own refusal", async () => {
    const base = vi.fn(async () => json(200, {}));
    const res = await withPhotoConfirmation(base as unknown as typeof fetch, async () => null)("/api/storage/upload-avatar", { method: "POST" });
    expect(base).not.toHaveBeenCalled();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "photo_confirmation_required" });
  });

  it("a refused use of a stored photo asks, records the confirmation and retries once", async () => {
    const calls: string[] = [];
    let first = true;
    const base = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/users/me/uploads/confirm") {
        expect(JSON.parse(String(init?.body))).toEqual({ path: "/objects/uploads/old.jpg", version: VERSION });
        return json(200, { confirmed: true });
      }
      if (first) { first = false; return refused("/objects/uploads/old.jpg"); }
      return json(201, { slug: "x" });
    });
    const res = await withPhotoConfirmation(base as unknown as typeof fetch, async () => VERSION)("/api/overhypes", { method: "POST", body: "{}" });
    expect(res.status).toBe(201);
    expect(calls).toEqual(["POST /api/overhypes", "POST /api/users/me/uploads/confirm", "POST /api/overhypes"]);
  });

  it("a cancel leaves the refusal for the page to show, and confirms nothing", async () => {
    const base = vi.fn(async () => refused("/objects/uploads/old.jpg"));
    const res = await withPhotoConfirmation(base as unknown as typeof fetch, async () => null)("/api/render-preview", { method: "POST" });
    expect(res.status).toBe(409);
    expect(base).toHaveBeenCalledTimes(1);
  });

  it("two refusals for the same photo at once share one question", async () => {
    const answered: Record<string, boolean> = {};
    const base = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/users/me/uploads/confirm") { answered.k = true; return json(200, {}); }
      return answered.k ? json(200, {}) : refused("/objects/uploads/k.jpg");
    });
    let resolveAsk: (v: string) => void = () => {};
    const ask = vi.fn<AskPhotoConfirmation>(() => new Promise((r) => { resolveAsk = r; }));
    const f = withPhotoConfirmation(base as unknown as typeof fetch, ask);
    const both = Promise.all([f("/api/render-preview", { method: "POST" }), f("/api/overhypes", { method: "POST" })]);
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    resolveAsk(VERSION);
    const [a, b] = await both;
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("passes every other answer through untouched", async () => {
    const base = vi.fn(async () => json(409, { error: "something_else" }));
    const ask = vi.fn<AskPhotoConfirmation>(async () => VERSION);
    const res = await withPhotoConfirmation(base as unknown as typeof fetch, ask)("/api/overhypes", { method: "POST" });
    expect(res.status).toBe(409);
    expect(ask).not.toHaveBeenCalled();
  });
});
