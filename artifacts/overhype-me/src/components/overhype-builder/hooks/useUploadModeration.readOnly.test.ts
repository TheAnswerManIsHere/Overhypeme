/**
 * #1109 D8: a photo upload refused because the site is read-only says so,
 * instead of "Something went wrong. Check your connection and try again."
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useUploadModeration } from "./useUploadModeration";
import { UPLOAD_ERROR_COPY } from "../copy";
import { READ_ONLY_REFUSED_FULL } from "@/lib/readOnlyNotice";
import { AI_PAUSED_LINE } from "@/lib/failure-copy";
// jsdom decodes no image: every picked photo here reads as one that meets the minimum photo size (plan PLAN_MIN_PHOTO_SIZE.md).
vi.mock("@/lib/photo-size", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/photo-size")>()),
  readPhotoSize: vi.fn(async () => ({ width: 1200, height: 900 })),
  assertPhotoMeetsMinimum: vi.fn(async () => ({ width: 1200, height: 900 })),
}));


afterEach(() => vi.unstubAllGlobals());

const jpeg = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], "me.jpg", { type: "image/jpeg" });

describe("a refused Overhype-builder upload", () => {
  it("is 'paused' for a read-only refusal, with the maintenance message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: "READ_ONLY_MODE", error: "paused" }), { status: 503 })));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const { result } = renderHook(() => useUploadModeration());
    await act(async () => { await result.current.upload(jpeg()); });
    expect(result.current.error).toBe("paused");
    expect(UPLOAD_ERROR_COPY.paused).toBe(READ_ONLY_REFUSED_FULL);
  });

  // #1888: paid AI work paused (the stop or the tripwire) refuses the upload's safety check;
  // the member reads the paused line every other photo upload shows, never "check your connection".
  it.each(["AI_PAUSED", "ai_paused"])("is 'ai-paused' for the pause's refusal (%s), with the shared paused line", async (code) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code, error: "server words never shown" }), { status: 503 })));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const { result } = renderHook(() => useUploadModeration());
    await act(async () => { await result.current.upload(jpeg()); });
    expect(result.current.error).toBe("ai-paused");
    expect(UPLOAD_ERROR_COPY["ai-paused"]).toBe(AI_PAUSED_LINE);
    expect(UPLOAD_ERROR_COPY["ai-paused"]).toMatch(/paused for a moment/);
  });

  // Issue #2071: the member's own account is stopped, or turned off: its own words, not the site's pause.
  it.each([["ai_account_stopped", /unusual amount of AI today.*paused until tomorrow/], ["ai_account_off", /turned off for your account/]] as const)("says so for the account's own refusal (%s)", async (code, words) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code, error: "x" }), { status: 503 })));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const { result } = renderHook(() => useUploadModeration());
    await act(async () => { await result.current.upload(jpeg()); });
    expect(result.current.error).toBe(code);
    expect(UPLOAD_ERROR_COPY[code]).toMatch(words);
  });

  it("is still 'network' for any other server failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const { result } = renderHook(() => useUploadModeration());
    await act(async () => { await result.current.upload(jpeg()); });
    expect(result.current.error).toBe("network");
  });
});

// Phase 17, increment 5: today's photo allowance used up is a limit with a Legendary offer, never a dropped connection.
describe("an upload over the day's allowance", () => {
  it("is 'limit', carrying the answer for the offer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: "upload_limit_reached", limit: 20, error: "Daily upload limit reached." }), { status: 429 })));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const { result } = renderHook(() => useUploadModeration());
    await act(async () => { await result.current.upload(jpeg()); });
    expect(result.current.error).toBe("limit");
    expect(result.current.failure?.code).toBe("upload_limit_reached");
    expect(result.current.failure?.data?.["limit"]).toBe(20);
    expect(UPLOAD_ERROR_COPY.limit).toMatch(/today's photo upload limit/);
  });
});
