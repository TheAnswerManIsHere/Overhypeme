/**
 * #718: two photos dropped while the first is still uploading. Whichever
 * request finished last used to write the hook's state, so the older photo
 * could replace the newer one. The invariant: only the newest upload (or a
 * reset after it) decides the state; a superseded upload writes nothing,
 * revokes its own preview and resolves null, however its request ends.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useUploadModeration, type UploadedImage } from "./useUploadModeration";
// jsdom decodes no image: every picked photo here reads as one that meets the minimum photo size (plan PLAN_MIN_PHOTO_SIZE.md).
vi.mock("@/lib/photo-size", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/photo-size")>()),
  readPhotoSize: vi.fn(async () => ({ width: 1200, height: 900 })),
  assertPhotoMeetsMinimum: vi.fn(async () => ({ width: 1200, height: 900 })),
}));


afterEach(() => vi.unstubAllGlobals());

const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type: "image/jpeg" });

const ok = (objectPath: string) =>
  new Response(JSON.stringify({ objectPath, width: 800, height: 600, isLowRes: false, fileSizeBytes: 3 }), { status: 200 });

/** fetch whose Nth call waits until the test resolves it. */
function deferredFetches() {
  const resolvers: Array<(r: Response) => void> = [];
  const fetchMock = vi.fn(() => new Promise<Response>((resolve) => resolvers.push(resolve)));
  vi.stubGlobal("fetch", fetchMock);
  return { resolvers, fetchMock };
}

function stubBlobUrls() {
  let n = 0;
  const revoked: string[] = [];
  vi.stubGlobal("URL", Object.assign(URL, {
    createObjectURL: () => `blob:${++n}`,
    revokeObjectURL: (u: string) => { revoked.push(u); },
  }));
  return revoked;
}

async function untilFetched(fetchMock: ReturnType<typeof vi.fn>, calls: number) {
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(calls));
}

describe("two uploads in flight (#718)", () => {
  it("keeps the newer photo when the older one finishes last", async () => {
    const { resolvers, fetchMock } = deferredFetches();
    const revoked = stubBlobUrls();
    const { result } = renderHook(() => useUploadModeration());

    let first!: Promise<UploadedImage | null>;
    let second!: Promise<UploadedImage | null>;
    act(() => { first = result.current.upload(jpeg("old.jpg")); });
    await untilFetched(fetchMock, 1);
    act(() => { second = result.current.upload(jpeg("new.jpg")); });
    await untilFetched(fetchMock, 2);

    await act(async () => { resolvers[1]!(ok("/objects/new")); await second; });
    await act(async () => { resolvers[0]!(ok("/objects/old")); });

    expect(await first).toBeNull();
    expect((await second)?.objectPath).toBe("/objects/new");
    expect(result.current.status).toBe("ready");
    expect(result.current.image?.objectPath).toBe("/objects/new");
    expect(result.current.image?.previewBlobUrl).toBe("blob:2");
    expect(revoked).toContain("blob:1");
    expect(revoked).not.toContain("blob:2");
  });

  it("does not let an older upload's failure replace the newer photo", async () => {
    const { resolvers, fetchMock } = deferredFetches();
    stubBlobUrls();
    const { result } = renderHook(() => useUploadModeration());

    let first!: Promise<UploadedImage | null>;
    act(() => { first = result.current.upload(jpeg("old.jpg")); });
    await untilFetched(fetchMock, 1);
    let second!: Promise<UploadedImage | null>;
    act(() => { second = result.current.upload(jpeg("new.jpg")); });
    await untilFetched(fetchMock, 2);

    await act(async () => { resolvers[1]!(ok("/objects/new")); await second; });
    await act(async () => { resolvers[0]!(new Response("boom", { status: 422 })); });

    expect(await first).toBeNull();
    expect(result.current.status).toBe("ready");
    expect(result.current.error).toBeNull();
    expect(result.current.image?.objectPath).toBe("/objects/new");
  });

  it("writes nothing for an upload that finishes after a reset", async () => {
    const { resolvers, fetchMock } = deferredFetches();
    const revoked = stubBlobUrls();
    const { result } = renderHook(() => useUploadModeration());

    let first!: Promise<UploadedImage | null>;
    act(() => { first = result.current.upload(jpeg("old.jpg")); });
    await untilFetched(fetchMock, 1);
    act(() => { result.current.reset(); });
    await act(async () => { resolvers[0]!(ok("/objects/old")); });

    expect(await first).toBeNull();
    expect(result.current.status).toBe("idle");
    expect(result.current.image).toBeNull();
    expect(revoked).toContain("blob:1");
  });

  it("still lets a single upload finish normally", async () => {
    const { resolvers, fetchMock } = deferredFetches();
    stubBlobUrls();
    const { result } = renderHook(() => useUploadModeration());
    let only!: Promise<UploadedImage | null>;
    act(() => { only = result.current.upload(jpeg("me.jpg")); });
    await untilFetched(fetchMock, 1);
    await act(async () => { resolvers[0]!(ok("/objects/me")); await only; });
    expect((await only)?.objectPath).toBe("/objects/me");
    expect(result.current.image?.objectPath).toBe("/objects/me");
  });
});
