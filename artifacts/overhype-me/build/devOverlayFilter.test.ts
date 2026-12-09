import { describe, expect, it } from "vitest";
import { showInDevOverlay, UNKNOWN_RUNTIME_ERROR } from "./devOverlayFilter";

describe("the dev overlay's filter", () => {
  it("drops the message-less error a script outside the app raises (iPhone share sheet)", () => {
    expect(showInDevOverlay(new Error(UNKNOWN_RUNTIME_ERROR))).toBe(false);
  });

  it("still shows every error the app itself throws", () => {
    expect(showInDevOverlay(new Error("Cannot read properties of undefined"))).toBe(true);
    expect(showInDevOverlay(new TypeError(""))).toBe(true);
  });
});
