/**
 * The admin alert switches: each shows the stored setting, saves the moment it
 * is flipped, and goes back with the reason when the save is refused. Read in a
 * browser until the test proof (Issue #1971).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getGetMyProfileQueryKey, useGetMyProfile, type UserProfile } from "@workspace/api-client-react";
import { AdminNotificationsCard } from "./AdminNotificationsCard";

function Page() {
  const { data } = useGetMyProfile({ query: { queryKey: getGetMyProfileQueryKey(), enabled: false } });
  return <AdminNotificationsCard profile={data as UserProfile} />;
}

function open(save: Response) {
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    sent.push([String(url), init?.method, JSON.parse(String(init?.body))]);
    return save;
  }));
  const client = new QueryClient();
  client.setQueryData(getGetMyProfileQueryKey(), { adminNotifications: true, disputeNotifications: false } as unknown as UserProfile);
  render(<QueryClientProvider client={client}><Page /></QueryClientProvider>);
  return sent;
}
const position = (name: RegExp) => screen.getByRole("switch", { name }).getAttribute("aria-checked");

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the admin alert switches", () => {
  it("show what is stored; a flip saves that one setting and stays", async () => {
    const sent = open(new Response(JSON.stringify({ adminNotifications: false, disputeNotifications: false }), { status: 200 }));
    expect([position(/^Moderation alerts/), position(/^Dispute alerts/)]).toEqual(["true", "false"]);
    fireEvent.click(screen.getByRole("switch", { name: /^Moderation alerts/ }));
    await waitFor(() => expect(screen.getByTestId("profile-admin-notifications-status").textContent).toContain("Saved"));
    expect(position(/^Moderation alerts/)).toBe("false");
    expect(sent).toEqual([["/api/users/me/notifications", "PATCH", { adminNotifications: false }]]);
  });

  it("a refused save puts the switch back and says why", async () => {
    open(new Response(JSON.stringify({ error: "Admins only." }), { status: 403 }));
    fireEvent.click(screen.getByRole("switch", { name: /^Moderation alerts/ }));
    expect(await screen.findByText("Admins only.")).toBeTruthy();
    expect(position(/^Moderation alerts/)).toBe("true");
  });
});
