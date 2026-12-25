/**
 * The admin console's frame, rendered: the menu's order, which entry is lit,
 * the counts, the collapsed menu, the phone drawer, the top bar, and the two
 * screens that stand in for the console (refused, and viewing as a user).
 * These were read in a browser until the test proof (Issue #1971), which saw
 * nothing there that a rendered frame does not show.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const ADMIN = { isAuthenticated: true, isLoading: false, logout: vi.fn(), role: "admin", realRole: "admin" };
const auth: Record<string, unknown> = { ...ADMIN };
const signOut = vi.fn();
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => signOut }));

import { AdminLayout } from "./AdminLayout";

const MENU = [
  "Dashboard", "Moderation", "Safety", "Reports", "Facts", "Users", "Invites", "Billing", "Costs", "Refunds & Disputes",
  "Operations", "Queue Health", "Email Queue", "Trace an image", "Eval", "AI Settings", "Features", "Help",
];

let calls: Array<{ url: string; method: string }>;
beforeEach(() => {
  Object.assign(auth, ADMIN);
  signOut.mockClear();
  localStorage.clear();
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? "GET" });
    const body = String(url).endsWith("/dashboard/menu") ? { moderation: 7, invites: 2 } : String(url).endsWith("/reports/count") ? { count: 3 } : {};
    return new Response(JSON.stringify(body), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function open(path = "/admin/facts") {
  const { hook, history } = memoryLocation({ path, record: true });
  render(<Router hook={hook}><AdminLayout title="Facts Management"><p>the page</p></AdminLayout></Router>);
  return { history };
}
/** The sidebar that is always there; the phone drawer is a second one while it is open. */
const sidebar = () => screen.getByTitle(/(Collapse|Expand) sidebar/).closest("aside")!;
const entries = (menu: HTMLElement) => within(menu).getAllByRole("link");
const labels = (menu: HTMLElement) => entries(menu).map((a) => a.querySelector("span.flex-1")?.textContent);

describe("the page's own scroll", () => {
  it("takes keyboard focus while it scrolls and nothing in it does, and not otherwise", async () => {
    // jsdom lays nothing out, so the pane is given a page taller than itself.
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    try {
      open();
      const pane = screen.getByText("the page").parentElement!;
      expect(pane.getAttribute("tabindex")).toBe("0");
      const button = document.createElement("button");
      pane.append(button);
      await waitFor(() => expect(pane.getAttribute("tabindex")).toBeNull());
      button.remove();
      await waitFor(() => expect(pane.getAttribute("tabindex")).toBe("0"));
      height.mockReturnValue(0);
      pane.append(document.createElement("p"));
      await waitFor(() => expect(pane.getAttribute("tabindex")).toBeNull());
    } finally {
      height.mockRestore();
    }
  });
});

describe("the admin menu", () => {
  it("lists every screen in its order and lights the open one alone", () => {
    open("/admin/facts");
    expect(labels(sidebar())).toEqual(MENU);
    const lit = entries(sidebar()).filter((a) => a.querySelector("div")!.classList.contains("bg-primary"));
    expect(lit.map((a) => a.textContent)).toEqual(["Facts"]);
  });

  it("lists a prototype's page only once the server says this is the dev site", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).endsWith("/dashboard/menu") ? { devSite: true } : { count: 0 }), { status: 200 })));
    open();
    expect(labels(sidebar())).not.toContain("Reels");
    await waitFor(() => expect(labels(sidebar())).toContain("Reels"));
  });

  it("shows each count beside its own entry", async () => {
    open();
    const count = (label: string) => entries(sidebar()).find((a) => a.querySelector("span.flex-1")?.textContent === label)!.querySelector("span.rounded-full")?.textContent;
    await waitFor(() => expect([count("Moderation"), count("Reports"), count("Invites")]).toEqual(["7", "3", "2"]));
    expect(count("Billing")).toBeUndefined();
  });

  it("collapses to narrow icons, each named by its tooltip, and expands again", () => {
    open();
    expect(sidebar().classList.contains("w-56")).toBe(true);
    fireEvent.click(screen.getByTitle("Collapse sidebar"));
    expect(sidebar().classList.contains("w-14")).toBe(true);
    expect(labels(sidebar()).every((l) => l === undefined)).toBe(true);
    expect(entries(sidebar()).map((a) => a.querySelector("div")!.title)).toEqual(MENU);
    fireEvent.click(screen.getByTitle("Expand sidebar"));
    expect(labels(sidebar())).toEqual(MENU);
  });

  it("opens as a drawer on a phone, with every screen in it, and closes", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const drawer = screen.getByRole("dialog", { name: "Admin navigation" });
    expect(labels(drawer)).toEqual(MENU);
    fireEvent.click(within(drawer).getByRole("button", { name: "Close menu" }));
    expect(screen.queryByRole("dialog", { name: "Admin navigation" })).toBeNull();
  });
});

describe("the admin top bar", () => {
  it("names the screen, then offers View Site and Sign Out, and both work", () => {
    const { history } = open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Facts Management");
    const viewSite = screen.getByText("View Site");
    const out = screen.getByRole("button", { name: "Sign Out" });
    expect(viewSite.compareDocumentPosition(out) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(out);
    expect(signOut).toHaveBeenCalledTimes(1);
    fireEvent.click(viewSite);
    expect(history!.at(-1)).toBe("/");
  });
});

describe("who sees the console", () => {
  it.each([
    ["a visitor", { isAuthenticated: false, role: undefined, realRole: undefined }],
    ["a member", { role: "registered", realRole: "registered" }],
  ])("refuses %s, and does not call it viewing as a user", (_who, state) => {
    Object.assign(auth, state);
    open();
    expect(screen.getByRole("heading", { name: "Access Denied" })).toBeTruthy();
    expect(screen.queryByText("Viewing as a user")).toBeNull();
    expect(screen.queryByText("the page")).toBeNull();
    expect(screen.queryByText("Queue Health")).toBeNull();
  });

  it("tells an admin viewing as a user so, in place of the console and never as a refusal, with both ways out", async () => {
    Object.assign(auth, { role: "registered", realRole: "admin" });
    open();
    expect(screen.getByRole("heading", { name: "Viewing as a user" })).toBeTruthy();
    expect(screen.queryByText("Access Denied")).toBeNull();
    expect(screen.queryByText("the page")).toBeNull();
    expect(screen.queryByText("Queue Health")).toBeNull();
    expect(screen.getByRole("link", { name: /Back to site/ }).getAttribute("href")).toBe("/");
    fireEvent.click(screen.getByTestId("admin-resume"));
    await waitFor(() => expect(calls).toContainEqual({ url: "/api/auth/toggle-admin-mode", method: "POST" }));
  });
});
