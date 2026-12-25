// Unfinished work on the making pages (docs/plans/PLAN_UPGRADE_RETURN.md, increment 2): whose it is, two tabs, a day, a browser that refuses, and finished work staying finished.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leaveWithWork, noteSpot, onCantSave, registerWork, takeSpot } from "./leavingWork";

type Drafts = typeof import("./makingDrafts");
/** One browser tab: its own page (module) and its own sessionStorage, over the shared localStorage. */
async function openTab() {
  vi.resetModules();
  const page: Drafts = await import("./makingDrafts");
  const own = new Map<string, string>();
  const here = <T>(run: (d: Drafts) => T): T => {
    sessionStorage.clear();
    for (const [k, v] of own) sessionStorage.setItem(k, v);
    try { return run(page); } finally {
      own.clear();
      for (const k of Object.keys(sessionStorage)) own.set(k, sessionStorage.getItem(k)!);
    }
  };
  return { here, open: (user = "a", fact = "1") => here((d) => d.openDraft<string>("ai-image", user, fact)), save: (id: string | null, data: string) => here((d) => d.saveDraft("ai-image", "a", "1", id, data)), finish: (id: string) => here((d) => d.finishDraft("ai-image", "a", "1", id)) };
}

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("unfinished work", () => {
  it("opens for its own account, fact and kind only", async () => {
    const tab = await openTab();
    tab.save(null, "mine");
    expect(tab.open()?.data).toBe("mine");
    expect(tab.open("b")).toBeNull();
    expect(tab.open("a", "2")).toBeNull();
    expect(tab.here((d) => d.openDraft("overhype", "a", "1"))).toBeNull();
  });

  it("two tabs each keep and reopen their own; a new tab opens the newest", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const one = await openTab(); const two = await openTab();
    one.save(null, "Ana");
    vi.advanceTimersByTime(10);
    two.save(null, "Bo");
    expect(one.open()?.data).toBe("Ana");
    expect(two.open()?.data).toBe("Bo");
    expect((await openTab()).open()).toMatchObject({ data: "Bo", own: false });
  });

  it("a save or a finish never reaches work changed since this page saw it, by its own tab or another", async () => {
    const one = await openTab();
    const id = one.save(null, "start")!;
    const two = await openTab();
    two.open();
    expect(one.save(id, "one's, later")).toBe(id);
    two.finish(id);
    expect(one.open()?.data).toBe("one's, later");
    const parted = two.save(id, "two's");
    expect(parted).not.toBe(id);
    expect(one.open()?.data).toBe("one's, later");
    expect(two.open()).toEqual({ id: parted, data: "two's", own: true });
  });

  it("work opened from another tab stays that tab's, reopened or not, until this one keeps some of its own", async () => {
    const one = await openTab();
    const id = one.save(null, "one's")!;
    const two = await openTab();
    expect(two.open()).toEqual({ id, data: "one's", own: false });
    expect(two.open()).toEqual({ id, data: "one's", own: false });
    const theirs = two.save(null, "two's")!;
    expect(two.open()).toEqual({ id: theirs, data: "two's", own: true });
    two.finish(theirs);
    expect(one.open()).toEqual({ id, data: "one's", own: true });
  });

  it("lasts a day, then goes from the browser", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const tab = await openTab();
    tab.save(null, "x");
    vi.advanceTimersByTime(24 * 60 * 60 * 1000 - 1);
    expect(tab.open()?.data).toBe("x");
    vi.advanceTimersByTime(1);
    expect(tab.open()).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("finished work stays finished, and only it goes", async () => {
    const one = await openTab(); const two = await openTab();
    const id = one.save(null, "made")!;
    const other = two.save(null, "not made")!;
    one.finish(id);
    one.save(id, "a late change");
    expect(two.open()).toEqual({ id: other, data: "not made", own: true });
    expect(Object.keys(localStorage)).toHaveLength(1);
  });

  it("finishing leaves what another tab has since made of the same work", async () => {
    const one = await openTab();
    const id = one.save(null, "start")!;
    const two = await openTab();
    two.open();
    two.save(id, "two's");
    one.finish(id);
    expect(two.open()?.data).toBe("two's");
    // Or as told apart by what it holds, whoever saved it last.
    two.here((d) => d.finishDraft<string>("ai-image", "a", "1", id, (data) => data === "start"));
    expect(two.open()?.data).toBe("two's");
    one.here((d) => d.finishDraft<string>("ai-image", "a", "1", id, (data) => data === "two's"));
    expect(two.open()).toBeNull();
  });

  it("says when the browser refuses, and reads what is not a draft as none", async () => {
    const tab = await openTab();
    localStorage.setItem("overhype.making.draft.ai-image.a.1.bad", "{not json");
    expect(tab.open()).toBeNull();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(tab.here((d) => d.saveDraft("ai-image", "a", "1", null, "x"))).toBeNull();
  });

  it("a purchase finishing in another tab opens the work it was made from, unless that tab has its own", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const one = await openTab(); const later = await openTab(); const bank = await openTab();
    one.save(null, "bought from");
    const noted = one.here((d) => d.draftsOfThisTab());
    vi.advanceTimersByTime(10);
    later.save(null, "newer");
    bank.here((d) => d.adoptDrafts(noted));
    expect(bank.open()?.data).toBe("bought from");
    expect(bank.open()?.own).toBe(true);
    later.here((d) => d.adoptDrafts(noted));
    expect(later.open()?.data).toBe("newer");
    // One that had only looked at the newest takes the purchase's.
    const looked = await openTab();
    expect(looked.open()?.data).toBe("newer");
    looked.here((d) => d.adoptDrafts(noted));
    expect(looked.open()).toMatchObject({ data: "bought from", own: true });
  });

  it("forgetting the browser removes every account's", async () => {
    const tab = await openTab();
    tab.save(null, "x");
    tab.here((d) => { d.saveDraft("overhype", "b", "2", null, "y"); d.clearMakingDrafts(); });
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
});

describe("leaving for Pricing", () => {
  it("saves what is open and goes; asks first when some of it could not be kept", () => {
    const save = vi.fn(() => true); const go = vi.fn(); const ask = vi.fn();
    const close = registerWork(save); const quiet = onCantSave(ask);
    leaveWithWork(go);
    expect(save).toHaveBeenCalledOnce();
    expect(go).toHaveBeenCalledOnce();
    save.mockReturnValue(false);
    leaveWithWork(go);
    expect(go).toHaveBeenCalledOnce();
    ask.mock.calls[0]![0]();
    expect(go).toHaveBeenCalledTimes(2);
    close(); quiet();
    leaveWithWork(go);
    expect(go).toHaveBeenCalledTimes(3);
  });

  it("the spot is for the page it was left on, once", () => {
    window.history.pushState({}, "", "/facts/1/ai-image");
    noteSpot("look");
    window.history.pushState({}, "", "/facts/2/ai-image");
    expect(takeSpot()).toBeNull();
    window.history.pushState({}, "", "/facts/1/ai-image");
    expect(takeSpot()).toBe("look");
    expect(takeSpot()).toBeNull();
  });
});
