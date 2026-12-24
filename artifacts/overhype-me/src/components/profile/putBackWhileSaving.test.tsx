// A Profile field put back to its old value while its save is still running is a newer edit, and comes back after Pricing, and is asked about before it is lost (docs/plans/PLAN_UPGRADE_RETURN.md, PI-10): left at once, or long after the save finished.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getGetMyProfileQueryKey, type UserProfile } from "@workspace/api-client-react";
import { leaveWithWork } from "@/lib/leavingWork";
import { LEAVE_STAY, UnsavedChangesGuard } from "@/lib/unsavedChanges";

const h = vi.hoisted(() => ({ finish: null as null | ((ok: boolean) => void), handle: "alice", name: "Alice" }));
const request = <T,>(done: () => T) => new Promise<T>((yes, no) => { h.finish = (ok) => { if (ok) yes(done()); else no(new Error("refused")); }; });
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "u1" }, isLoading: false, refreshUser: async () => true }) }));
vi.mock("wouter", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>, useLocation: () => ["/profile", vi.fn()] }));
vi.mock("@/components/PausedWhenReadOnly", () => ({ PausedWhenReadOnly: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<object>()),
  useUpdateMyProfile: () => ({ mutateAsync: ({ data }: { data: { displayName: string } }) => request(() => { h.name = data.displayName; client.setQueryData(getGetMyProfileQueryKey(), profile()); }) }),
}));
vi.mock("@/components/creators/creatorApi", async (orig) => ({
  ...(await orig<object>()),
  fetchMyHandle: async () => ({ handle: h.handle, changesLeft: 2, nextChangeAt: null }),
  changeMyHandle: (sent: string) => request(() => { h.handle = sent; return { handle: sent, changesLeft: 1, nextChangeAt: null }; }),
}));
vi.mock("@/components/creators/HandleField", () => ({
  useHandleStatus: () => ({ state: "available" }),
  HandleField: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <input data-testid="field" value={value} onChange={(e) => onChange(e.target.value)} />,
}));
import { IdentityCard } from "./IdentityCard";
import { HandleCard } from "@/components/creators/HandleCard";

let client: QueryClient;
const profile = () => ({ displayName: h.name, pronouns: "they/them", firstName: "", lastName: "" }) as unknown as UserProfile;
const CARDS = {
  name: { Card: function Names() { return <IdentityCard profile={(client.getQueryData(getGetMyProfileQueryKey()) as UserProfile | undefined) ?? profile()} />; }, field: () => screen.getByLabelText("Display name"), save: () => screen.getByRole("button", { name: /save/i }), old: "Alice", next: "Beth" },
  handle: { Card: HandleCard, field: () => screen.getByTestId("field"), save: () => screen.getByTestId("profile-handle-save"), old: "alice", next: "beth" },
} as const;
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers(); sessionStorage.clear(); h.finish = null; h.handle = "alice"; h.name = "Alice"; client = new QueryClient(); });
afterEach(() => { cleanup(); vi.runOnlyPendingTimers(); vi.useRealTimers(); });

describe.each(["name", "handle"] as const)("%s", (which) => {
  const { Card, field, save, old, next } = CARDS[which];
  const open = async () => { const page = render(<QueryClientProvider client={client}><Card /></QueryClientProvider>); await wait(10); return page; };
  const type = (value: string) => act(async () => { fireEvent.change(field(), { target: { value } }); });
  const value = () => (field() as HTMLInputElement).value;
  const putBackWhileSaving = async () => { const page = await open(); await type(next); await act(async () => { fireEvent.click(save()); }); await type(old); return page; };
  const leave = async (page: { unmount: () => void }) => { await act(async () => { leaveWithWork(() => page.unmount()); }); };

  it("is unsaved while the save runs, so another page asks before it opens (PR #1584 round 4)", async () => {
    window.history.replaceState(null, "", "/profile");
    render(<QueryClientProvider client={client}><UnsavedChangesGuard><Card /></UnsavedChangesGuard></QueryClientProvider>);
    await wait(10);
    await type(next);
    await act(async () => { fireEvent.click(save()); });
    await type(old);
    await act(async () => { window.history.pushState(null, "", "/library"); });
    expect(screen.queryByText(LEAVE_STAY)).not.toBeNull();
    expect(window.location.pathname).toBe("/profile");
  });

  it("comes back when they leave while the save runs", async () => {
    const page = await putBackWhileSaving();
    await leave(page);
    await act(async () => { h.finish!(true); });
    await open();
    expect(value()).toBe(old);
  });

  it("comes back when they leave long after a slow save finished", async () => {
    const page = await putBackWhileSaving();
    await wait(2_000);
    await act(async () => { h.finish!(true); });
    await wait(3_000);
    expect(value()).toBe(old);
    await leave(page);
    await open();
    expect(value()).toBe(old);
  });

  it("is clean again when the save is refused, and what was being sent comes back if they left during it", async () => {
    await putBackWhileSaving();
    await wait(2_000);
    await act(async () => { h.finish!(false); });
    await wait(2_000);
    expect(Object.keys(sessionStorage).filter((k) => k.includes(".draft."))).toEqual([]);
    cleanup();
    const page = await open();
    await type(next);
    await act(async () => { fireEvent.click(save()); });
    await leave(page);
    await act(async () => { h.finish!(false); });
    await open();
    expect(value()).toBe(next);
  });
});
