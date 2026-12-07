/**
 * @purpose Once a viewing as a member ends, only Exit works (plan docs/plans/PLAN_SUPPORT_VIEWING_ENDED_LOCK.md): only the server's ended answer or a SUPPORT_VIEWING_ENDED / SUPPORT_VIEWING_INVALID refusal marks the viewing ended, never a network failure, a server error, another refusal or the client's countdown; ended is sticky; a refusal starts one fresh state read, which a read already in flight cannot stand in for, and a refused state read starts none; the interceptor's look leaves the caller its response; and the lock makes everything else on the page inert, stops input meant for anything beneath (input starting on the lock included), keeps focus on Exit, and lets only Exit's activation through.
 * @subsystem accounts-auth
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { SupportViewingBar } from "./SupportViewingBar";
import {
  getSupportViewingSnapshot, inspectForSupportRefusal, noteSupportRefusal, refreshSupportViewing, resetSupportViewingStateForTests,
} from "@/lib/supportViewingState";
import { dropSupportCredential, readSupportCredential } from "@/lib/supportViewing";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const answer = (state: "live" | "ended", extra: Record<string, unknown> = {}) => json({
  state, member: { name: "Tess", handle: null }, endsAt: new Date(Date.now() + 10 * 60_000).toISOString(), endReason: null,
  now: new Date().toISOString(), ...extra,
});
const refused = (code: string, status = 401) => json({ error: "no", code }, status);

let stateCalls: number;
let respond: (url: string, method: string) => Response | Promise<Response>;
const assign = vi.fn();

beforeEach(() => {
  stateCalls = 0;
  resetSupportViewingStateForTests();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/support-viewing") stateCalls += 1;
    return respond(url, init?.method ?? "GET");
  }));
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign, reload: vi.fn(), origin: "http://localhost", hash: "", pathname: "/" } });
  assign.mockReset();
  dropSupportCredential();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); dropSupportCredential(); document.body.innerHTML = ""; });

describe("what marks a viewing ended", () => {
  it("the server's ended answer does, with its reason", async () => {
    respond = () => answer("ended", { endReason: "member_stopped" });
    await refreshSupportViewing();
    expect(getSupportViewingSnapshot().ended).toEqual({ reason: "member_stopped" });
  });

  it.each([
    ["SUPPORT_VIEWING_ENDED"], ["SUPPORT_VIEWING_INVALID"],
  ])("a state read refused with %s does, without a reason, and starts no further read", async (code) => {
    respond = () => refused(code);
    await refreshSupportViewing();
    expect(getSupportViewingSnapshot().ended).toEqual({ reason: null });
    expect(stateCalls).toBe(1);
  });

  it.each([
    ["a network failure", () => { throw new TypeError("network"); }],
    ["a server error", () => json({ error: "boom" }, 500)],
    ["a plain 401", () => json({ error: "Sign in." }, 401)],
    ["a look-only refusal", () => refused("SUPPORT_VIEWING_NOT_ALLOWED", 403)],
    ["an unreadable body", () => new Response("<html>", { status: 200 })],
  ] as Array<[string, () => Response]>)("%s never does", async (_name, reply) => {
    respond = reply;
    await refreshSupportViewing();
    expect(getSupportViewingSnapshot().ended).toBeNull();
    expect(getSupportViewingSnapshot().readFailed).toBe(true);
  });

  it("the client's countdown reaching zero never does: it asks the server instead", async () => {
    sessionStorage.setItem("support_viewing", "cred");
    const past = new Date(Date.now() - 1_000).toISOString();
    respond = () => answer("live", { endsAt: past });
    render(<SupportViewingBar />);
    await waitFor(() => expect(stateCalls).toBeGreaterThanOrEqual(2));
    expect(getSupportViewingSnapshot().ended).toBeNull();
    expect(screen.queryByTestId("support-viewing-lock")).toBeNull();
    expect(screen.getByTestId("support-viewing-bar").textContent).toContain("checking");
  });
});

describe("ended is sticky", () => {
  it("a later failed read or live answer never clears it", async () => {
    respond = () => answer("ended", { endReason: "time" });
    await refreshSupportViewing();
    respond = () => { throw new TypeError("network"); };
    await refreshSupportViewing();
    respond = () => answer("live");
    await refreshSupportViewing();
    expect(getSupportViewingSnapshot().ended).toEqual({ reason: "time" });
  });

  it("a refusal whose re-read fails keeps ended with no reason, and the bar says so without inventing one", async () => {
    sessionStorage.setItem("support_viewing", "cred");
    respond = () => answer("live");
    render(<SupportViewingBar />);
    await waitFor(() => expect(screen.getByTestId("support-viewing-bar").textContent).toContain("Viewing as Tess"));
    respond = () => { throw new TypeError("network"); };
    act(() => noteSupportRefusal());
    await waitFor(() => expect(getSupportViewingSnapshot().readFailed).toBe(true));
    expect(getSupportViewingSnapshot().ended).toEqual({ reason: null });
    const words = screen.getByTestId("support-viewing-lock-ended").textContent ?? "";
    expect(words).toContain("Viewing as Tess has ended.");
    expect(words).not.toMatch(/stopped|minutes|permission/);
  });
});

describe("the fresh re-check after a refusal", () => {
  it("concurrent refusals start one read, and a refused state read starts none", async () => {
    respond = () => answer("ended", { endReason: "member_stopped" });
    noteSupportRefusal();
    noteSupportRefusal();
    noteSupportRefusal();
    await waitFor(() => expect(getSupportViewingSnapshot().ended?.reason).toBe("member_stopped"));
    expect(stateCalls).toBe(1);
  });

  it("the ordered race: a read begun before the refusal cannot stand in for the fresh one", async () => {
    let releaseStale!: (r: Response) => void;
    respond = () => new Promise<Response>((resolve) => { releaseStale = resolve; });
    const stale = refreshSupportViewing();                 // a scheduled read, while live
    respond = () => answer("ended", { endReason: "member_stopped" });
    noteSupportRefusal();                                   // a request refused: locked at once
    expect(getSupportViewingSnapshot().ended).toEqual({ reason: null });
    await waitFor(() => expect(getSupportViewingSnapshot().ended?.reason).toBe("member_stopped"));
    expect(stateCalls).toBe(2);                              // the fresh read, not the stale one
    releaseStale(answer("live"));                            // the stale live answer arrives last
    await stale;
    expect(getSupportViewingSnapshot().ended).toEqual({ reason: "member_stopped" });
  });
});

describe("the interceptor's look at a support request's answer", () => {
  it.each([["SUPPORT_VIEWING_ENDED"], ["SUPPORT_VIEWING_INVALID"]])("%s from any route marks it ended, and the caller still reads the body", async (code) => {
    respond = () => answer("ended", { endReason: "time" });
    const res = refused(code);
    await inspectForSupportRefusal("/api/users/me/ai-images", res);
    expect(getSupportViewingSnapshot().ended).not.toBeNull();
    expect(((await res.json()) as { code: string }).code).toBe(code);
  });

  it("other answers mark nothing", async () => {
    for (const res of [refused("SUPPORT_VIEWING_NOT_ALLOWED", 403), json({ error: "x" }, 401), json({}, 500), json({})]) {
      await inspectForSupportRefusal("/api/facts", res);
    }
    expect(getSupportViewingSnapshot().ended).toBeNull();
    expect(stateCalls).toBe(0);
  });

  it("the state read's own refusal is not routed back through it", async () => {
    await inspectForSupportRefusal("/api/support-viewing", refused("SUPPORT_VIEWING_INVALID"));
    await inspectForSupportRefusal("http://localhost/api/support-viewing/", refused("SUPPORT_VIEWING_INVALID"));
    expect(getSupportViewingSnapshot().ended).toBeNull();
    expect(stateCalls).toBe(0);
  });
});

describe("the lock", () => {
  async function viewing(state: "live" | "ended") {
    sessionStorage.setItem("support_viewing", "cred");
    const page = document.createElement("div");
    page.id = "page";
    page.innerHTML = `<a href="/library" id="link">Library</a>`;
    document.body.appendChild(page);
    respond = (url) => url === "/api/support-viewing" ? answer(state, { endReason: state === "ended" ? "member_stopped" : null }) : json({ restored: true });
    const utils = render(<SupportViewingBar />);
    await waitFor(() => expect(stateCalls).toBeGreaterThanOrEqual(1));
    return { page, ...utils };
  }

  it("while live, nothing is inert and there is no lock", async () => {
    const { page } = await viewing("live");
    await waitFor(() => expect(screen.getByTestId("support-viewing-bar").textContent).toContain("Viewing as Tess"));
    expect(page.hasAttribute("inert")).toBe(false);
    expect(screen.queryByTestId("support-viewing-lock")).toBeNull();
  });

  it("once ended, every other body child is inert, later ones too, and Exit has focus", async () => {
    const { page } = await viewing("ended");
    const exit = await screen.findByTestId("support-viewing-lock-exit");
    const host = document.querySelector("[data-support-viewing-lock]")!;
    for (const child of Array.from(document.body.children)) {
      expect(child === host || child.hasAttribute("inert"), `${child.tagName}#${child.id}`).toBe(true);
    }
    expect(page.hasAttribute("inert")).toBe(true);
    expect(host.hasAttribute("inert")).toBe(false);
    const menu = document.createElement("div");
    document.body.appendChild(menu);                        // a portal opened after the lock
    await waitFor(() => expect(menu.hasAttribute("inert")).toBe(true));
    expect(document.activeElement).toBe(exit);
    expect(screen.getByTestId("support-viewing-lock").style.pointerEvents).toBe("auto");
  });

  it("input meant for anything beneath, or starting on the lock, reaches no handler of the page; Tab stays on Exit", async () => {
    await viewing("ended");
    const exit = await screen.findByTestId("support-viewing-lock-exit");
    const heard: string[] = [];
    const listen = (e: Event) => heard.push(`${e.type}:${(e as KeyboardEvent).key ?? ""}`);
    for (const t of ["keydown", "mousedown", "touchstart", "click"]) document.addEventListener(t, listen, { capture: true });
    exit.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    screen.getByTestId("support-viewing-lock-backdrop").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    screen.getByTestId("support-viewing-lock-backdrop").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    document.getElementById("link")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    const tab = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    exit.dispatchEvent(tab);
    expect(heard).toEqual([]);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(exit);
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ["a click", (el: HTMLElement) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))],
    ["Enter", (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))],
    ["Space", (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))],
  ] as Array<[string, (el: HTMLElement) => void]>)("only Exit's activation by %s gets through, and leaves by a full page load", async (_how, activate) => {
    await viewing("ended");
    const exit = await screen.findByTestId("support-viewing-lock-exit");
    const heard: string[] = [];
    document.addEventListener("click", (e) => heard.push(e.type), { capture: true });
    activate(exit);
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/admin/users"));
    expect(heard).toEqual([]);
    expect(readSupportCredential()).toBeNull();
  });
});
