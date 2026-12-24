/**
 * The top of Profile: whose account it is, which membership it shows, the way
 * into the console for an admin (one viewing as a user included), the admin
 * alert switches, and the member's photo on the photo card. The groups below
 * are their own cards' tests and e2e/profileRedesign.spec.ts. Read in a browser
 * until the test proof (Issue #1971).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { getGetMyProfileQueryKey } from "@workspace/api-client-react";

const auth: Record<string, unknown> = {};
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
const nothing = vi.hoisted(() => () => null);
vi.mock("@/components/creators/HandleCard", () => ({ HandleCard: nothing }));
vi.mock("@/components/SubscriptionPanel", () => ({ SubscriptionPanel: nothing }));
vi.mock("@/components/account/DeleteAccountSection", () => ({ DeleteAccountSection: nothing }));
vi.mock("@/components/account/EmailChoicesSection", () => ({ EmailChoicesSection: nothing }));
vi.mock("@/components/account/CreditsCard", () => ({ CreditsCard: nothing }));
vi.mock("@/components/profile/IdentityCard", () => ({ IdentityCard: nothing }));
vi.mock("@/components/profile/EmailAddressCard", () => ({ EmailAddressCard: nothing }));
vi.mock("@/components/profile/SignInCard", () => ({ SignInCard: nothing }));
vi.mock("@/components/profile/SessionCard", () => ({ SessionCard: nothing }));

import Profile from "./Profile";

const PHOTO = "/api/storage/objects/uploads/a-stored-photo";
const PROFILE = { id: "u1", displayName: "Alex Tester", email: "alex@example.test", profileImageUrl: null, adminNotifications: true, disputeNotifications: true };

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 }))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function open(role: string, realRole = role, profile: Record<string, unknown> = {}) {
  Object.assign(auth, { isAuthenticated: true, isLoading: false, user: { id: "u1" }, role, realRole, refreshUser: vi.fn(async () => {}), logout: vi.fn() });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(getGetMyProfileQueryKey(), { ...PROFILE, ...profile });
  const { hook, history } = memoryLocation({ path: "/profile", record: true });
  render(<QueryClientProvider client={client}><Router hook={hook}><Profile /></Router></QueryClientProvider>);
  return history!;
}
const shown = () => ({
  badge: screen.queryByText("Legendary") !== null,
  goLegendary: screen.queryByRole("button", { name: "Go Legendary" }) !== null,
  adminPanel: screen.queryByRole("button", { name: "Admin Panel" }) !== null,
  adminAlerts: screen.queryByRole("heading", { name: "Admin alerts" }) !== null,
});

describe("the top of Profile", () => {
  it.each([
    ["a free member", "registered", "registered", { badge: false, goLegendary: true, adminPanel: false, adminAlerts: false }],
    ["a Legendary member", "legendary", "legendary", { badge: true, goLegendary: false, adminPanel: false, adminAlerts: false }],
    ["an admin", "admin", "admin", { badge: true, goLegendary: false, adminPanel: true, adminAlerts: true }],
    ["an admin viewing as a user", "registered", "admin", { badge: false, goLegendary: true, adminPanel: true, adminAlerts: true }],
  ])("shows %s their own membership and controls", (_who, role, realRole, expected) => {
    open(role, realRole);
    expect(shown()).toEqual(expected);
  });

  it("the Admin Panel button opens the console", () => {
    const history = open("admin");
    fireEvent.click(screen.getByRole("button", { name: "Admin Panel" }));
    expect(history.at(-1)).toBe("/admin");
  });

  it("names the account: the email under the name, or as the heading when there is no name", () => {
    open("registered");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Alex Tester");
    expect(screen.getByTestId("profile-header-email").textContent).toBe("alex@example.test");
    cleanup();
    open("registered", "registered", { displayName: null });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("alex@example.test");
    expect(screen.queryByTestId("profile-header-email")).toBeNull();
  });

  it("a free member's stored photo is their picture", () => {
    open("registered", "registered", { profileImageUrl: PHOTO });
    expect([...document.querySelectorAll("img")].map((i) => i.getAttribute("src")?.split("?")[0])).toContain(PHOTO);
  });
});
