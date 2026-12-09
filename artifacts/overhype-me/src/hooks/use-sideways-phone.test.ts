/**
 * Whether a device is a phone held sideways (Issue #1738; plan
 * docs/plans/PLAN_FACTS_ROTATE_MESSAGE.md, *The condition*): the decision's
 * logic on every case the plan names. These prove the logic, not what Safari
 * reports; the iPad's readings under fingerprinting protection are taken from
 * WebKit's source, and only the explicit iPad exclusion depends on them.
 */
import { describe, expect, it } from "vitest";
import { isSidewaysPhone, type DeviceSignals } from "./use-sideways-phone";

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

/** An iPhone held sideways in Safari: iOS reports its screen upright whatever the turn. */
const phone: DeviceSignals = { coarse: true, screenWidth: 390, screenHeight: 844, orientationType: "landscape-primary", legacyOrientation: 90, userAgent: IPHONE_UA, maxTouchPoints: 5 };

describe("a phone held sideways", () => {
  it("is a coarse pointer, a phone-sized screen, turned landscape", () => {
    expect(isSidewaysPhone(phone)).toBe(true);
    expect(isSidewaysPhone({ ...phone, orientationType: "landscape-secondary", legacyOrientation: -90 })).toBe(true);
    expect(isSidewaysPhone({ ...phone, screenWidth: 844, screenHeight: 390 })).toBe(true); // a browser that swaps the screen with the turn
    expect(isSidewaysPhone({ ...phone, screenWidth: 440, screenHeight: 956 })).toBe(true); // the largest iPhone
  });

  it("is not a phone held upright", () => {
    expect(isSidewaysPhone({ ...phone, orientationType: "portrait-primary", legacyOrientation: 0 })).toBe(false);
  });

  it("is not an upright phone whose keyboard made the visible page wider than tall: the screen's orientation stays portrait", () => {
    expect(isSidewaysPhone({ ...phone, orientationType: "portrait-primary", legacyOrientation: 0 })).toBe(false);
  });

  it("is never an iPad: a full screen, a small window, either browser identity, even one reporting a phone-sized screen", () => {
    const ipad = { ...phone, screenWidth: 820, screenHeight: 1180, userAgent: IPAD_UA };
    expect(isSidewaysPhone(ipad)).toBe(false);
    expect(isSidewaysPhone({ ...ipad, screenWidth: 375, screenHeight: 667 })).toBe(false); // fingerprinting protection: the window's size
    expect(isSidewaysPhone({ ...ipad, userAgent: MAC_UA })).toBe(false);
    expect(isSidewaysPhone({ ...ipad, userAgent: MAC_UA, screenWidth: 375, screenHeight: 667 })).toBe(false);
  });

  it("is not an iPhone set to Request Desktop Website, which looks like an iPad (Q7: 1)", () => {
    expect(isSidewaysPhone({ ...phone, userAgent: MAC_UA })).toBe(false);
  });

  it("is not a short laptop window: a fine pointer and a large screen", () => {
    expect(isSidewaysPhone({ coarse: false, screenWidth: 1440, screenHeight: 900, orientationType: "landscape-primary", legacyOrientation: null, userAgent: MAC_UA, maxTouchPoints: 0 })).toBe(false);
    // A touch-screen laptop's large screen, its window short.
    expect(isSidewaysPhone({ coarse: true, screenWidth: 1920, screenHeight: 1080, orientationType: "landscape-primary", legacyOrientation: null, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 10 })).toBe(false);
  });

  it("falls back to the legacy orientation where the screen's is missing (Safari before 16.4), and shows nothing where neither is", () => {
    expect(isSidewaysPhone({ ...phone, orientationType: null, legacyOrientation: 90 })).toBe(true);
    expect(isSidewaysPhone({ ...phone, orientationType: null, legacyOrientation: 0 })).toBe(false);
    expect(isSidewaysPhone({ ...phone, orientationType: null, legacyOrientation: null })).toBe(false);
  });

  it("an Android phone held sideways is one too", () => {
    expect(isSidewaysPhone({ ...phone, userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9)", screenWidth: 412, screenHeight: 915 })).toBe(true);
  });
});
