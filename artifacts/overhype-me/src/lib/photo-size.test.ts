// The browser's minimum-photo-size check (plan docs/plans/PLAN_MIN_PHOTO_SIZE.md).
import { describe, expect, it } from "vitest";
import { PHOTO_SIZE_UNREADABLE_CODE, PHOTO_TOO_SMALL_CODE, PHOTO_TOO_SMALL_MESSAGE } from "@workspace/api-zod";
import { failureCopy, readFailure } from "@/lib/failure-copy";
import { heicSizeFromBytes, isPhotoSizeRefusal, isUnderMinimum, photoTooSmallFailure } from "./photo-size";

/** An ISO box: size, type, then the payload. */
function box(type: string, payload: number[]): number[] {
  const size = 8 + payload.length;
  return [(size >>> 24) & 255, (size >>> 16) & 255, (size >>> 8) & 255, size & 255, ...[...type].map((c) => c.charCodeAt(0)), ...payload];
}
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ispe = (w: number, h: number) => box("ispe", [0, 0, 0, 0, ...u32(w), ...u32(h)]);

describe("the minimum photo size in the browser", () => {
  it("refuses under 512 on the shorter side, in either orientation, and passes exactly 512", () => {
    expect(isUnderMinimum({ width: 2000, height: 511 })).toBe(true);
    expect(isUnderMinimum({ width: 511, height: 2000 })).toBe(true);
    expect(isUnderMinimum({ width: 512, height: 512 })).toBe(false);
    expect(isUnderMinimum({ width: 4032, height: 3024 })).toBe(false);
  });

  it("reads a HEIC's size from its largest size record, ignoring thumbnails and tiles", () => {
    const heic = new Uint8Array([...box("ftyp", [...[..."heic"].map((c) => c.charCodeAt(0))]), ...ispe(320, 240), ...ispe(512, 512), ...ispe(4032, 3024)]);
    expect(heicSizeFromBytes(heic)).toEqual({ width: 4032, height: 3024 });
    expect(heicSizeFromBytes(new Uint8Array([...ispe(400, 300)]))).toEqual({ width: 400, height: 300 });
    expect(heicSizeFromBytes(new Uint8Array(64))).toBeNull();
  });

  it("words the browser's refusal with the agreed line, as the server's is", () => {
    const failure = readFailure(photoTooSmallFailure());
    expect(failure.code).toBe(PHOTO_TOO_SMALL_CODE);
    expect(failureCopy(photoTooSmallFailure(), { fallback: "x" })).toBe(PHOTO_TOO_SMALL_MESSAGE);
    expect(isPhotoSizeRefusal(PHOTO_TOO_SMALL_CODE)).toBe(true);
    expect(isPhotoSizeRefusal(PHOTO_SIZE_UNREADABLE_CODE)).toBe(true);
    expect(isPhotoSizeRefusal("photo_unusable")).toBe(false);
  });
});
