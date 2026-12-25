// Whose the work on an open page is (docs/plans/PLAN_UPGRADE_RETURN.md, MNC-5 and MNC-8): another account signing in, a lapsed session, somebody signing in where nobody was, and signing out, here or in another tab.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

let account: string | null = null;
const reload = vi.fn();
const settled = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });

beforeEach(() => {
  vi.resetModules();
  localStorage.clear(); sessionStorage.clear(); reload.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ user: account ? { id: account } : null, entitlements: {}, entitlementVersion: { gridRevision: 1, principalFingerprint: "f" } }))));
  vi.stubGlobal("location", { ...window.location, pathname: "/support", href: "http://localhost/support", reload });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** A support message open on the page, with the modules a page load would have of its own. */
async function openForm(value: string) {
  const { useWriting } = await import("./use-writing");
  const { AuthProvider, useAuth } = await import("@workspace/replit-auth-web");
  const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;
  const page = renderHook((p: { value: string }) => ({ auth: useAuth(), form: useWriting<string>({ form: "support", value: p.value, isEmpty: (v) => !v, onRestore: () => undefined }) }), { wrapper, initialProps: { value: "" } });
  await settled();
  page.rerender({ value });
  return page;
}
const kept = (who: string) => JSON.parse(sessionStorage.getItem(`overhype.writing.draft.${who}.support`) ?? "null")?.value ?? null;

describe("the account changes under an open page", () => {
  it("another account is not published there: the page loads afresh, and the last words are the first account's", async () => {
    account = "a";
    const page = await openForm("a's words");
    account = "b";
    await act(async () => { expect(await page.result.current.auth.refreshUser()).toBe(false); });
    expect(reload).toHaveBeenCalledOnce();
    expect(page.result.current.auth.user?.id).toBe("a");
    window.dispatchEvent(new Event("pagehide"));
    expect(kept("a")).toBe("a's words");
    expect(kept("b")).toBeNull();
  });

  it("a lapsed session changes nothing: what is typed after it is still the account's, and another account is still another", async () => {
    account = "a";
    const page = await openForm("before");
    account = null;
    await act(async () => { await page.result.current.auth.refreshUser(); });
    expect(page.result.current.auth).toMatchObject({ user: null, accountId: "a", isAuthenticated: false });
    page.rerender({ value: "before and after" });
    window.dispatchEvent(new Event("pagehide"));
    expect(kept("a")).toBe("before and after");
    expect(kept("guest")).toBeNull();
    account = "b";
    await act(async () => { await page.result.current.auth.refreshUser(); });
    expect(reload).toHaveBeenCalledOnce();
    expect(kept("b")).toBeNull();
  });

  it("signed in where nobody was: the words on the page are kept as theirs at once, with nothing more typed", async () => {
    account = null;
    const page = await openForm("a guest's");
    window.dispatchEvent(new Event("pagehide"));
    expect(kept("guest")).toBe("a guest's");
    account = "b";
    await act(async () => { await page.result.current.auth.refreshUser(); });
    await settled();
    expect(reload).not.toHaveBeenCalled();
    expect(kept("b")).toBe("a guest's");
  });
});

describe("signing out", () => {
  it("nothing waiting puts anything back: the autosave, the page going, the form closing, or either making page", async () => {
    vi.useFakeTimers();
    account = "a";
    const { stopKeeping } = await import("@/lib/keeping");
    const { clearWriting } = await import("@/lib/writing");
    const { clearMakingDrafts, saveDraft } = await import("@/lib/makingDrafts");
    const page = await openForm("typed just now");
    const overhype = saveDraft("overhype", "a", "1", null, "an Overhype");
    stopKeeping(); clearWriting(); clearMakingDrafts();
    act(() => { vi.advanceTimersByTime(5_000); });
    window.dispatchEvent(new Event("pagehide"));
    page.unmount();
    saveDraft("overhype", "a", "1", overhype, "a late change");
    saveDraft("ai-image", "a", "1", null, "another");
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toMatch(/typed|Overhype|late|another/);
  });

  it("is told to the other tabs, once each; a tab opened since, or one that has acted on it, does nothing", async () => {
    const { tellOtherTabsSignedOut, whenSignedOutElsewhere } = await import("@/lib/keeping");
    const forget = vi.fn();
    const end = whenSignedOutElsewhere(forget);
    const mine = { ...sessionStorage } as Record<string, string>;
    // Another tab, with a sessionStorage of its own.
    sessionStorage.clear(); tellOtherTabsSignedOut();
    sessionStorage.clear(); for (const [k, v] of Object.entries(mine)) sessionStorage.setItem(k, v);
    const heard = () => window.dispatchEvent(new StorageEvent("storage", { key: "overhype.signedOut" }));
    heard(); heard();
    expect(forget).toHaveBeenCalledOnce();
    end();
    whenSignedOutElsewhere(forget)();
    expect(forget).toHaveBeenCalledOnce();
    // One the phone had thrown away opens again with what it held.
    sessionStorage.clear(); for (const [k, v] of Object.entries(mine)) sessionStorage.setItem(k, v);
    whenSignedOutElsewhere(forget)();
    expect(forget).toHaveBeenCalledTimes(2);
    sessionStorage.clear();
    whenSignedOutElsewhere(forget)();
    expect(forget).toHaveBeenCalledTimes(2);
  });
});
