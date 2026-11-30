/**
 * Read-only mode in the web app (launch Phase 16, increment 4): a refused
 * request raises the notice and the refusal message, and the caller can
 * still read the response it was given.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __resetReadOnlyNoticeForTests,
  inspectForReadOnly,
  isReadOnlyNow,
  onReadOnlyChange,
  noteReadOnlyRefusal,
  onReadOnlyRefusal,
  confirmNotReadOnly,
  isReadOnlyRefusal,
  applyReadOnlyRead,
  noteReadOnlySaved,
  setReadOnlyNow,
  SAVE_HOLD_MS,
} from "./readOnlyNotice";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.restoreAllMocks();
  __resetReadOnlyNoticeForTests();
});

describe("a refused request", () => {
  it("turns the notice on and announces the refusal; the caller still reads the body", async () => {
    const changed = vi.fn();
    const refused = vi.fn();
    onReadOnlyChange(changed);
    onReadOnlyRefusal(refused);
    const res = json(503, { code: "READ_ONLY_MODE", error: "paused" });
    await inspectForReadOnly(res);
    expect(isReadOnlyNow()).toBe(true);
    expect(changed).toHaveBeenCalledWith(true);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(await res.json()).toEqual({ code: "READ_ONLY_MODE", error: "paused" });
  });

  it("any other answer, a 503 included, changes nothing", async () => {
    const refused = vi.fn();
    onReadOnlyRefusal(refused);
    await inspectForReadOnly(json(503, { error: "down" }));
    await inspectForReadOnly(new Response("<html>", { status: 503 }));
    await inspectForReadOnly(json(403, { code: "READ_ONLY_MODE" }));
    await inspectForReadOnly(json(200, { ok: true }));
    expect(refused).not.toHaveBeenCalled();
    expect(isReadOnlyNow()).toBe(false);
  });
});

describe("isReadOnlyRefusal (Issue #1107)", () => {
  it("is true only for this request's own 503 carrying the read-only code", () => {
    expect(isReadOnlyRefusal({ status: 503, data: { code: "READ_ONLY_MODE" } })).toBe(true);
    expect(isReadOnlyRefusal({ status: 503 }, { code: "READ_ONLY_MODE" })).toBe(true);
    expect(isReadOnlyRefusal({ status: 503, data: { code: "OTHER" } })).toBe(false);
    expect(isReadOnlyRefusal({ status: 500, data: { code: "READ_ONLY_MODE" } })).toBe(false);
    expect(isReadOnlyRefusal(new TypeError("Failed to fetch"))).toBe(false);
    expect(isReadOnlyRefusal(undefined)).toBe(false);
  });

  it("does not follow the site's read-only state: another failure while paused is not a refusal", () => {
    noteReadOnlyRefusal();
    expect(isReadOnlyNow()).toBe(true);
    expect(isReadOnlyRefusal({ status: 401, data: { error: "Sign in" } })).toBe(false);
  });
});

describe("confirmNotReadOnly (#1109 D8)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stops a navigation and raises the refusal when the config says the site is paused", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { readOnlyMode: true })));
    const refused = vi.fn();
    onReadOnlyRefusal(refused);
    expect(await confirmNotReadOnly()).toBe(false);
    expect(isReadOnlyNow()).toBe(true);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("lets it go when the site is open, or when it cannot tell", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { readOnlyMode: false })));
    expect(await confirmNotReadOnly()).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await confirmNotReadOnly()).toBe(true);
  });
});

// Issue #1114: on a live site with more than one server, a server that has not
// picked up this tab's save answers the old value for up to 30 s.
describe("a background read after this tab saved the switch (Issue #1114)", () => {
  const at = (ms: number) => vi.spyOn(Date, "now").mockReturnValue(ms);

  it("holds the saved value against a contradicting read, in both directions", () => {
    at(1_000_000);
    noteReadOnlySaved(true);
    at(1_000_000 + SAVE_HOLD_MS - 1);
    applyReadOnlyRead(false);
    expect(isReadOnlyNow()).toBe(true);

    noteReadOnlySaved(false);
    at(1_000_000 + 2 * SAVE_HOLD_MS - 2);
    applyReadOnlyRead(true);
    expect(isReadOnlyNow()).toBe(false);
  });

  it("covers the servers' 30 s refresh with room for the answer in flight", () => {
    expect(SAVE_HOLD_MS).toBeGreaterThan(30_000);
  });

  it("takes any read once the hold has passed, so a change saved elsewhere still arrives", () => {
    at(2_000_000);
    noteReadOnlySaved(true);
    at(2_000_000 + SAVE_HOLD_MS);
    applyReadOnlyRead(false);
    expect(isReadOnlyNow()).toBe(false);
  });

  it("takes every read when this tab saved nothing", () => {
    at(3_000_000);
    applyReadOnlyRead(true);
    expect(isReadOnlyNow()).toBe(true);
    applyReadOnlyRead(false);
    expect(isReadOnlyNow()).toBe(false);
  });

  it("still shows the notice when a request is refused during the hold", () => {
    at(4_000_000);
    noteReadOnlySaved(false);
    noteReadOnlyRefusal();
    expect(isReadOnlyNow()).toBe(true);
  });

  it("clears the notice on a read agreeing with a saved \"off\", after a refusal turned it on during the hold", () => {
    at(6_000_000);
    noteReadOnlySaved(false);
    noteReadOnlyRefusal();
    expect(isReadOnlyNow()).toBe(true);
    at(6_000_000 + 10_000);
    applyReadOnlyRead(false);
    expect(isReadOnlyNow()).toBe(false);
  });

  it("still holds a saved \"on\" against a stale \"off\" read after a refusal: a refusal does not end the hold", () => {
    at(7_000_000);
    noteReadOnlySaved(true);
    noteReadOnlyRefusal();
    at(7_000_000 + 10_000);
    applyReadOnlyRead(false);
    expect(isReadOnlyNow()).toBe(true);
  });

  it("forgets the saved value on reset", () => {
    at(8_000_000);
    noteReadOnlySaved(true);
    __resetReadOnlyNoticeForTests();
    applyReadOnlyRead(false);
    expect(isReadOnlyNow()).toBe(false);
    applyReadOnlyRead(true);
    expect(isReadOnlyNow()).toBe(true);
  });

  it("leaves setReadOnlyNow itself unheld", () => {
    at(5_000_000);
    noteReadOnlySaved(true);
    setReadOnlyNow(false);
    expect(isReadOnlyNow()).toBe(false);
  });
});
