/** What the browser remembers so a purchase can end where it began (docs/plans/PLAN_UPGRADE_RETURN.md). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetPurchases, forgetSignIn, forgotPasswordHref, keepSignIn, noteTabSignIn, recallReturn, rememberReturn, signInFor, tabSignIn } from "./purchaseMemory";

const HOUR = 60 * 60 * 1000;
const checkout = "/checkout?price=price_1&attempt=a-1&from=%2Flibrary";

beforeEach(() => { vi.useFakeTimers(); window.localStorage.clear(); window.sessionStorage.clear(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the page a purchase came from", () => {
  it("is found only by its own account and attempt, for a day", () => {
    rememberReturn("u1", "a-1", "/library");
    expect(recallReturn("u1", "a-1")).toBe("/library");
    expect(recallReturn("u2", "a-1")).toBeNull();
    expect(recallReturn("u1", "a-2")).toBeNull();
    vi.advanceTimersByTime(25 * HOUR);
    expect(recallReturn("u1", "a-1")).toBeNull();
    rememberReturn("u1", "a-9", "/search");
    expect(Object.keys(window.localStorage), "what lapsed is swept").toHaveLength(1);
  });

  it("is checked again on the way out, whatever was written into storage", () => {
    rememberReturn("u1", "a-1", "https://evil.example/");
    expect(recallReturn("u1", "a-1")).toBeNull();
  });
});

describe("a purchase's sign-in", () => {
  it("is kept under a reference that says nothing about it, and only for a purchase", () => {
    const reference = keepSignIn(checkout)!;
    expect(reference).toMatch(/^[0-9a-f-]{36}$/);
    expect(signInFor(reference)).toBe(checkout);
    expect(forgotPasswordHref("a@b.test", reference)).toBe(`/forgot-password?email=a%40b.test&continue=${reference}`);
    expect(keepSignIn("/library")).toBeNull();
    expect(keepSignIn(null)).toBeNull();
    expect(forgotPasswordHref("", null)).toBe("/forgot-password");
    forgetSignIn(reference);
    expect(signInFor(reference)).toBeNull();
  });

  it("outlasts the hour its reset link works, then lapses; an unknown or malformed reference finds nothing", () => {
    const reference = keepSignIn(checkout)!;
    vi.advanceTimersByTime(1.5 * HOUR);
    expect(signInFor(reference)).toBe(checkout);
    vi.advanceTimersByTime(HOUR);
    expect(signInFor(reference)).toBeNull();
    expect(signInFor(crypto.randomUUID())).toBeNull();
    expect(signInFor("../../x")).toBeNull();
  });

  it("in a tab, a later sign-in that is not a purchase clears it", () => {
    noteTabSignIn(checkout);
    expect(tabSignIn()).toBe(checkout);
    noteTabSignIn("/library");
    expect(tabSignIn()).toBeNull();
  });

  it("signing out forgets all of it, and nothing else", () => {
    window.localStorage.setItem("someone.elses", "1");
    rememberReturn("u1", "a-1", "/library"); keepSignIn(checkout); noteTabSignIn(checkout);
    forgetPurchases();
    expect(Object.keys(window.localStorage)).toEqual(["someone.elses"]);
    expect(tabSignIn()).toBeNull();
  });

  it("a browser that refuses storage gives no reference, and does not throw", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("refused"); });
    expect(keepSignIn(checkout)).toBeNull();
    expect(() => { rememberReturn("u1", "a-1", "/library"); noteTabSignIn(checkout); }).not.toThrow();
  });
});
