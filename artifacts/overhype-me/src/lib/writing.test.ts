// Where words being written are kept (docs/plans/PLAN_UPGRADE_RETURN.md, increment 3): whose they are, through which sign-in they follow their writer, which tab they stay in, and what is told to another.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearWriting, noteCameBackTo, noteSignInLeadsTo, noteSignInOver, settleGuestWriting, writingAdapter, writingIsElsewhere, writingWaitsHere, type WritingStore } from "./writing";

const at = (path: string) => window.history.pushState({}, "", path);
const support = (userId: string | null, store: WritingStore = "tab") => writingAdapter<string>({ form: "support", userId, store });
const load = (userId: string | null, store: WritingStore = "tab") => (support(userId, store).load() as { value: string } | null)?.value ?? null;
/** As another tab of this browser: its own sessionStorage. */
function inAnotherTab<T>(run: () => T): T {
  const own = { ...sessionStorage } as Record<string, string>;
  sessionStorage.clear();
  try { return run(); } finally { sessionStorage.clear(); for (const [k, v] of Object.entries(own)) sessionStorage.setItem(k, v); }
}

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); at("/support"); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("words being written", () => {
  it("are their own account's, for a day", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    void support("a").save("mine");
    expect(load("a")).toBe("mine");
    expect(load("b")).toBeNull();
    expect(load(null)).toBeNull();
    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(load("a")).toBeNull();
  });

  it.each([
    ["the checkout of a purchase begun there", "/checkout?price=p&attempt=a&from=%2Fsupport%3Flink%3Dx"],
    ["the page itself", "/support"],
    ["Pricing opened from it", "/pricing?from=%2Fsupport"],
  ])("written signed out, follow a sign-in that leads back through %s", (_, from) => {
    void support(null).save("a guest's");
    noteSignInLeadsTo(from);
    settleGuestWriting();
    expect(load("a")).toBe("a guest's");
    expect(load("a"), "and are that account's from then on").toBe("a guest's");
    expect(load(null)).toBeNull();
    expect(load("b")).toBeNull();
  });

  it.each([null, "/library", "/pricing", "/pricing?from=%2Freport", "/checkout?price=p&attempt=a&from=%2Freport"])("written signed out, are gone after a sign-in that leads to %s", (from) => {
    for (const store of ["tab", "browser"] as const) {
      void support(null, store).save("a guest's");
      noteSignInLeadsTo("/support");
      noteSignInLeadsTo(from);
      settleGuestWriting();
      expect(load("a", store)).toBeNull();
      expect(load(null, store)).toBeNull();
    }
  });

  it.each(["tab", "browser"] as const)("written signed out, open in place of older ones of the account's, which come back once those are sent (%s)", (store) => {
    void support("a", store).save("older");
    void support(null, store).save("just written");
    noteSignInLeadsTo("/support");
    settleGuestWriting();
    expect(load("a", store)).toBe("just written");
    expect(load("a", store), "the next time too").toBe("just written");
    const open = support("a", store);
    void open.load();
    void open.save("just written, and finished");
    void open.clear();
    expect(load("a", store)).toBe("older");
    const again = support("a", store);
    void again.load();
    void again.clear();
    expect(load("a", store)).toBeNull();
  });

  it("written signed out for a sign-in that leads elsewhere, never take the place of the account's own", () => {
    void support("a").save("the account's");
    void support(null).save("a guest's");
    noteSignInLeadsTo("/library");
    expect(load("a")).toBe("the account's");
    expect(load(null)).toBeNull();
  });

  it("when the browser refuses to keep them as the account's, are shown all the same and still kept, and so are the older", () => {
    void support("a").save("older");
    void support(null).save("just written");
    noteSignInLeadsTo("/support");
    const put = Storage.prototype.setItem;
    const refusing = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) { if (k.includes(".a.") && !k.includes("~")) throw new Error("full"); put.call(this, k, v); });
    expect(load("a")).toBe("just written");
    refusing.mockRestore();
    expect(load(null)).toBe("just written");
    expect(JSON.stringify({ ...sessionStorage })).toContain("older");
  });

  it("once signed in and gone from the page it led to, a sign-in covers nothing written about something else there", () => {
    at("/report");
    void writingAdapter<string>({ form: "report.overhype.1", userId: null, store: "tab" }).save("about Overhype 1");
    noteSignInLeadsTo("/report?kind=overhype&key=2");
    const moved = (to: string) => { noteSignInOver(to, true); settleGuestWriting(); };
    moved("/login"); moved("/report");
    expect(Object.values({ ...sessionStorage }).join()).toContain("about Overhype 1");
    moved("/o/abc"); moved("/report");
    expect(writingAdapter<string>({ form: "report.overhype.1", userId: "a", store: "tab" }).load()).toBeNull();
  });

  it("the last save is the page's they were written on, though the member is already on the next one", () => {
    const open = support(null);
    void open.save("a long messag");
    at("/login");
    void open.save("a long message");
    noteSignInLeadsTo("/support");
    settleGuestWriting();
    expect(load("a")).toBe("a long message");
    at("/support");
    const signedIn = support("a");
    void signedIn.load();
    at("/pricing");
    void signedIn.save("a longer message");
    inAnotherTab(() => { at("/support"); noteCameBackTo("/support"); expect(writingIsElsewhere()).toBe(true); });
    at("/report");
    void writingAdapter<string>({ form: "report.x", userId: "a", store: "tab" }).clear();
    inAnotherTab(() => { at("/support"); noteCameBackTo("/support"); expect(writingIsElsewhere(), "an empty form elsewhere leaves the note").toBe(true); });
    at("/pricing");
    void signedIn.clear();
    inAnotherTab(() => { at("/support"); noteCameBackTo("/support"); expect(writingIsElsewhere(), "sent").toBe(false); });
  });

  it("private writing never leaves its tab, and only a tab a purchase brought to its page is told where it is", () => {
    const form = support("a");
    void form.save("private words");
    expect(JSON.stringify({ ...localStorage })).not.toContain("private words");
    inAnotherTab(() => {
      expect(load("a")).toBeNull();
      expect(writingIsElsewhere(), "opened by hand").toBe(false);
      noteCameBackTo("/support");
      expect(writingIsElsewhere()).toBe(true);
      at("/report");
      expect(writingIsElsewhere()).toBe(false);
      at("/support");
    });
    noteCameBackTo("/support");
    expect(writingIsElsewhere(), "its own tab").toBe(false);
    void form.clear();
    inAnotherTab(() => { noteCameBackTo("/support"); expect(writingIsElsewhere(), "sent").toBe(false); });
  });

  it("two tabs writing the same comment each get their own back; a tab with none opens the newest", () => {
    const one = support("a", "browser");
    void one.save("one's");
    let sent!: () => void;
    inAnotherTab(() => {
      const two = support("a", "browser");
      expect((two.load() as { value: string }).value).toBe("one's");
      void two.save("two's");
      expect(load("a", "browser")).toBe("two's");
      sent = () => void two.clear();
    });
    expect(load("a", "browser")).toBe("one's");
    void one.clear();
    expect(load("a", "browser"), "sending one leaves the other's").toBe("two's");
    sessionStorage.clear();
    sent();
    expect(load("a", "browser")).toBeNull();
  });

  it("what is sent takes away only itself: words written since stay", () => {
    for (const store of ["tab", "browser"] as const) {
      const before = support("a", store);
      void before.save("sent");
      const since = support("a", store);
      void since.load();
      void since.save("written since");
      void before.clear();
      expect(load("a", store), store).toBe("written since");
      void since.clear();
      expect(load("a", store), store).toBeNull();
    }
  });

  it("a sign-in given up leads nowhere: what was written signed out is no later account's", () => {
    void support(null).save("a guest's");
    noteSignInLeadsTo("/support");
    for (const on of ["/login", "/signup", "/check-email", "/pricing", "/checkout"]) noteSignInOver(on, false);
    settleGuestWriting();
    noteSignInOver("/support", false);
    settleGuestWriting();
    expect(load("b")).toBeNull();
  });

  it("the tab is worth keeping open only while its sign-in leads back to what is written in it", () => {
    expect(writingWaitsHere()).toBe(false);
    noteSignInLeadsTo("/support");
    expect(writingWaitsHere()).toBe(false);
    void support(null).save("a guest's");
    expect(writingWaitsHere()).toBe(true);
    noteSignInLeadsTo("/library");
    expect(writingWaitsHere()).toBe(false);
  });

  it("say when the browser refuses", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(() => support("a").save("x")).toThrow();
  });

  it("all go with the browser's sign-out, the older drafts included", () => {
    void support("a").save("x"); void support("b", "browser").save("y"); void support(null).save("z");
    localStorage.setItem("submit_fact_draft", "{}"); localStorage.setItem("comment_draft::a::1", "{}"); localStorage.setItem("theme", "dark");
    clearWriting();
    expect(Object.keys(localStorage)).toEqual(["theme"]);
    expect(sessionStorage.length).toBe(0);
  });
});
