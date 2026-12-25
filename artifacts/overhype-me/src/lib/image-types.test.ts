import { describe, it, expect } from "vitest";
import { OVERHYPE_PICKER_ACCEPT, convertOrSendAsIs, imageTypeOf } from "./image-types";

// Plan PLAN_PHASE7_IMAGE_OFFERING.md §7: the browser's conversion to JPEG is an
// optimisation; the server converts a PNG or HEIC itself.
const fails = () => Promise.reject(new Error("Failed to load image"));
const file = (name: string, type: string) => new File([new Uint8Array(8)], name, { type });

describe("convertOrSendAsIs", () => {
  it("sends the browser's JPEG when the conversion works", async () => {
    const blob = new Blob([new Uint8Array(4)], { type: "image/jpeg" });
    const out = await convertOrSendAsIs(file("p.png", "image/png"), async () => ({ blob, width: 2, height: 2 }));
    expect(out.body).toBe(blob);
    expect(out.contentType).toBe("image/jpeg");
    expect(out.converted?.width).toBe(2);
  });

  it("sends a PNG or HEIC as it is when the browser cannot convert it", async () => {
    for (const [name, type] of [["p.png", "image/png"], ["a.heic", "image/heic"], ["b.heif", "image/heif"]]) {
      const f = file(name!, type!);
      const out = await convertOrSendAsIs(f, fails);
      expect(out).toEqual({ body: f, contentType: type, converted: null });
    }
  });

  it("refuses a WebP the browser cannot convert, since the server does not take one", async () => {
    await expect(convertOrSendAsIs(file("w.webp", "image/webp"), fails)).rejects.toThrow("Failed to load image");
  });

  it("has no fallback when given no types to send as they are (an avatar)", async () => {
    await expect(convertOrSendAsIs(file("p.png", "image/png"), fails, new Set())).rejects.toThrow("Failed to load image");
  });
});

describe("imageTypeOf", () => {
  it("reads a HEIC's type from its name when the browser reports none", () => {
    expect(imageTypeOf(file("IMG_0001.HEIC", ""))).toBe("image/heic");
    expect(imageTypeOf(file("x.unknown", ""))).toBe("");
    expect(imageTypeOf(file("p.png", "image/png"))).toBe("image/png");
  });
});

it("the picker offers HEIC by type and by extension", () => {
  expect(OVERHYPE_PICKER_ACCEPT.split(",")).toEqual(expect.arrayContaining(["image/heic", "image/heif", ".heic", ".heif", "image/webp"]));
});
