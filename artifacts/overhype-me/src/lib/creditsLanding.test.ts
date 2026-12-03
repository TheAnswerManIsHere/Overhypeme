/**
 * @purpose Which URLs are the credit-pack destination (#1502): only /pricing with the #credits fragment, so the app's top reset yields for that one arrival and for nothing else.
 * @subsystem frontend-shell
 */
import { describe, expect, it } from "vitest";
import { isCreditsArrival } from "./creditsLanding";

describe("isCreditsArrival", () => {
  it("is true only for /pricing#credits", () => {
    expect(isCreditsArrival("/pricing", "#credits")).toBe(true);
    expect(isCreditsArrival("/pricing", "")).toBe(false);
    expect(isCreditsArrival("/pricing", "#membership")).toBe(false);
    expect(isCreditsArrival("/admin/help", "#credits")).toBe(false);
    expect(isCreditsArrival("/pricing/", "#credits")).toBe(false);
  });
});
