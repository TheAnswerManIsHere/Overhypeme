/**
 * @purpose Sign in as a member in the browser (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 5): the Sign-in tab asks permission, offers View only under this admin's own approval and never for an administrator or a member whose deletion is requested, and leaves the admin themselves with the reason when the viewing does not start; the bar renders from the server's answer, live with the time left or ended with how, and Exit leaves by a full page load; the fetch interceptor's credential is held per tab and dropped on leaving.
 * @subsystem accounts-auth
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const auth = { user: { id: "admin-1" } as { id: string } | null };
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));

import { SignInTab } from "@/components/admin/memberSheet/SignInTab";
import type { AdminMember, MemberSignIn, SupportAccessGrant } from "@/components/admin/memberSheet/memberSheetView";
import { SupportViewingBar } from "./SupportViewingBar";
import { dropSupportCredential, readSupportCredential } from "@/lib/supportViewing";
import { resetSupportViewingStateForTests } from "@/lib/supportViewingState";

const member = {
  id: "u-1", email: "tess@test.local", displayName: "Tess", isAdmin: false, isActive: true, suspendedAt: null, hasPassword: true,
  lastPasswordSignInAt: null, emailVerifiedAt: "2026-12-01T00:00:00Z", pendingEmail: null,
} as unknown as AdminMember;

const page = <T,>(rows: T[]) => ({ rows, total: rows.length, offset: 0, limit: 25 });
const signIn = (grants: SupportAccessGrant[]): MemberSignIn => ({
  identities: page([]), legacyProviders: [], sessions: page([]), outstanding: { verification: null, reset: null }, throttle: null, supportAccess: grants,
});
const allowedFor = (adminId: string): SupportAccessGrant => ({
  id: 1, adminId, adminName: "Sam", state: "allowed", requestedAt: "2026-12-06T10:00:00Z", requestExpiresAt: "2026-12-13T10:00:00Z", accessExpiresAt: "2026-12-07T10:00:00Z",
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let calls: Array<{ url: string; method: string; body: unknown }>;
let respond: (url: string, method: string) => Response;
const assign = vi.fn();
const reload = vi.fn();

beforeEach(() => {
  calls = [];
  auth.user = { id: "admin-1" };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return respond(url, method);
  }));
  vi.stubGlobal("confirm", () => true);
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign, reload, hash: "", pathname: "/" } });
  assign.mockReset();
  reload.mockReset();
  dropSupportCredential();
  resetSupportViewingStateForTests();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); dropSupportCredential(); });

describe("the Sign-in tab's view-as section", () => {
  it("with nothing asked, asks by one post", async () => {
    respond = (url, method) => method === "POST" ? json({ message: "Asked." }) : json(signIn([]));
    render(<SignInTab member={member} onMember={() => {}} onDirty={() => {}} />);
    expect((await screen.findByTestId("member-view-as-state")).textContent).toContain("No permission");
    expect(screen.queryByTestId("member-view-as-start")).toBeNull();
    fireEvent.click(screen.getByTestId("member-view-as-ask"));
    expect((await screen.findByTestId("member-view-as-ask-status")).textContent).toContain("Asked.");
    expect(calls.filter((c) => c.method === "POST").map((c) => c.url)).toEqual(["/api/admin/users/u-1/support-access"]);
  });

  it("offers View only under this admin's own approval", async () => {
    respond = () => json(signIn([allowedFor("someone-else")]));
    render(<SignInTab member={member} onMember={() => {}} onDirty={() => {}} />);
    expect((await screen.findByTestId("member-view-as-state")).textContent).toContain("Allowed for Sam");
    expect(screen.queryByTestId("member-view-as-start")).toBeNull();
  });

  it("starts: holds the credential, confirms with it, and only then loads the page as the member", async () => {
    respond = (url, method) => {
      if (url.endsWith("/viewings")) return json({ credential: "cred-1" });
      if (url === "/api/support-viewing/confirm") return json({ state: "live" });
      return method === "GET" ? json(signIn([allowedFor("admin-1")])) : json({}, 404);
    };
    render(<SignInTab member={member} onMember={() => {}} onDirty={() => {}} />);
    fireEvent.click(await screen.findByTestId("member-view-as-start"));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/profile"));
    expect(readSupportCredential()).toBe("cred-1");
    expect(calls.map((c) => c.url)).toContain("/api/support-viewing/confirm");
  });

  it("a confirmation refused leaves the admin themselves, with the reason, and drops the credential", async () => {
    respond = (url, method) => {
      if (url.endsWith("/viewings")) return json({ credential: "cred-2" });
      if (url === "/api/support-viewing/confirm") return json({ error: "The member's permission or account changed, so the viewing didn't start." }, 409);
      return method === "GET" ? json(signIn([allowedFor("admin-1")])) : json({}, 404);
    };
    render(<SignInTab member={member} onMember={() => {}} onDirty={() => {}} />);
    fireEvent.click(await screen.findByTestId("member-view-as-start"));
    expect((await screen.findByTestId("member-view-as-error")).textContent).toContain("didn't start");
    expect(readSupportCredential()).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it("a confirmation whose answer is lost keeps the credential and loads the viewing, never claiming the admin is still themselves", async () => {
    respond = (url, method) => {
      if (url.endsWith("/viewings")) return json({ credential: "cred-lost" });
      if (url === "/api/support-viewing/confirm") throw new TypeError("network");
      return method === "GET" ? json(signIn([allowedFor("admin-1")])) : json({}, 404);
    };
    render(<SignInTab member={member} onMember={() => {}} onDirty={() => {}} />);
    fireEvent.click(await screen.findByTestId("member-view-as-start"));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/profile"));
    expect(readSupportCredential()).toBe("cred-lost");
    expect(screen.queryByTestId("member-view-as-error")).toBeNull();
  });

  it("a server error from the confirmation is an unknown outcome too: the credential is kept", async () => {
    respond = (url, method) => {
      if (url.endsWith("/viewings")) return json({ credential: "cred-500" });
      if (url === "/api/support-viewing/confirm") return json({ error: "boom" }, 500);
      return method === "GET" ? json(signIn([allowedFor("admin-1")])) : json({}, 404);
    };
    render(<SignInTab member={member} onMember={() => {}} onDirty={() => {}} />);
    fireEvent.click(await screen.findByTestId("member-view-as-start"));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/profile"));
    expect(readSupportCredential()).toBe("cred-500");
  });

  it("is not offered for an administrator or a member whose deletion is requested", async () => {
    respond = () => json(signIn([]));
    render(<SignInTab member={{ ...member, isAdmin: true }} onMember={() => {}} onDirty={() => {}} />);
    expect((await screen.findByTestId("member-view-as-blocked")).textContent).toContain("administrator");
    cleanup();
    render(<SignInTab member={{ ...member, deletionPending: true }} onMember={() => {}} onDirty={() => {}} />);
    expect((await screen.findByTestId("member-view-as-blocked")).textContent).toContain("deleted");
    expect(screen.queryByTestId("member-view-as-ask")).toBeNull();
  });
});

describe("the viewing bar", () => {
  it("shows nothing in a tab that is not viewing", () => {
    respond = () => json({});
    render(<SupportViewingBar />);
    expect(screen.queryByTestId("support-viewing-bar")).toBeNull();
  });

  it("names the member and the time left from the server's answer; Exit leaves by a full page load", async () => {
    sessionStorage.setItem("support_viewing", "cred-3");
    const now = new Date().toISOString();
    respond = (url) => url === "/api/support-viewing"
      ? json({ state: "live", member: { name: "Tess", handle: "tess" }, endsAt: new Date(Date.parse(now) + 10 * 60_000).toISOString(), endReason: null, now })
      : json({ restored: true });
    render(<SupportViewingBar />);
    const bar = await screen.findByTestId("support-viewing-bar");
    await waitFor(() => expect(bar.textContent).toContain("Viewing as Tess"));
    expect(bar.textContent).toMatch(/(9|10):\d\d left/);
    fireEvent.click(screen.getByTestId("support-viewing-exit"));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/admin/users"));
    expect(readSupportCredential()).toBeNull();
    expect(calls.find((c) => c.url === "/api/support-viewing/exit")?.method).toBe("POST");
  });

  it("an Exit whose answer is lost keeps the credential and reloads, so Exit can be pressed again", async () => {
    sessionStorage.setItem("support_viewing", "cred-x");
    respond = (url) => {
      if (url === "/api/support-viewing/exit") throw new TypeError("network");
      return json({ state: "live", member: { name: "Tess", handle: null }, endsAt: new Date(Date.now() + 60_000).toISOString(), endReason: null, now: new Date().toISOString() });
    };
    render(<SupportViewingBar />);
    fireEvent.click(await screen.findByTestId("support-viewing-exit"));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(readSupportCredential()).toBe("cred-x");
    expect(assign).not.toHaveBeenCalled();
  });

  it("says when the viewing has ended, and how", async () => {
    sessionStorage.setItem("support_viewing", "cred-4");
    respond = () => json({ state: "ended", member: { name: "Tess", handle: null }, endsAt: null, endReason: "member_stopped", now: new Date().toISOString() });
    render(<SupportViewingBar />);
    await waitFor(() => expect(screen.getByTestId("support-viewing-bar").textContent).toContain("The member stopped your access"));
  });
});
