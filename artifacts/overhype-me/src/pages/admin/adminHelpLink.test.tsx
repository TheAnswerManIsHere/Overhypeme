/**
 * @purpose The admin Manual's chapter 11 tells an admin that every admin screen carries a **?** that opens the part of the Manual about that screen. The ? is an icon (no words), so the anchor check (#1933, Phase 1c; docs/doc-coverage/anchors.json) cannot read it statically: this renders a real admin screen through its route component, with the real AdminLayout, and finds the ? there.
 * @subsystem admin-console
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false, logout: vi.fn(), role: "admin", realRole: "admin" }),
}));
import AdminInvites from "./invites";

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (url === "/api/admin/invites" ? json({ invites: [] }) : json({}, 404))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("every admin screen carries a ? (chapter 11)", () => {
  it("the Invites screen, through its route component, shows the ? that opens its chapter", async () => {
    const { hook } = memoryLocation({ path: "/admin/invites" });
    render(<Router hook={hook}><AdminInvites /></Router>);
    const help = await screen.findByTestId("admin-help-link");
    // The ? is the icon alone: no words beside it, named for assistive technology.
    expect(help.getAttribute("aria-label")).toBe("Help for this screen");
    expect(help.textContent?.trim()).toBe("");
    expect(help.querySelector("svg")).not.toBeNull();
    expect(help.closest("a")?.getAttribute("href")).toMatch(/^\/admin\/help\//);
  });
});
