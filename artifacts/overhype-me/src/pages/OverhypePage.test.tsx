/**
 * An Overhype's own page (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §7; PR #1349
 * round 1): its owner's Delete marks every list it changes stale, the
 * Library's included, before landing on Recently deleted; and a private one's
 * Sign in shows only to a signed-out visitor and returns to the Overhype.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import OverhypePage from "./OverhypePage";

let user: { id: string } | null = { id: "owner-1" };
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/share/MemeShareModal", () => ({ MemeShareModal: () => null }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const owned = {
  slug: "rex01", factId: 42, factText: "Rex lifts cars.", imageUrl: "/api/overhypes/rex01/image", aspectRatio: "landscape",
  isPublic: true, ownerName: "Pat", createdAt: "2026-11-27T00:00:00Z", isOwner: true, aiImageId: 77,
  drawnAs: { name: "Rex", pronouns: "he/him" }, canMakePrivate: false,
};

function renderAt(path: string, reply: (url: string, init?: RequestInit) => Response) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => reply(url, init)));
  const location = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidated: unknown[] = [];
  const original = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters?: { queryKey?: unknown }) => { invalidated.push(filters?.queryKey); return original(filters as never); }) as typeof client.invalidateQueries;
  render(
    <QueryClientProvider client={client}>
      <Router hook={location.hook}><OverhypePage /></Router>
    </QueryClientProvider>,
  );
  return { location, invalidated };
}

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); user = { id: "owner-1" }; });

describe("an Overhype's own page", () => {
  it("Delete marks the builder's list and the Library's Overhypes and Recently deleted stale, then lands on Recently deleted", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { location, invalidated } = renderAt("/o/rex01", (url, init) =>
      init?.method === "DELETE" ? ok({ ok: true }) : ok(owned));
    fireEvent.click(await screen.findByTestId("overhype-delete"));
    await waitFor(() => expect(location.history.at(-1)).toBe("/library?tab=deleted"));
    expect(invalidated).toEqual(expect.arrayContaining([
      ["member-pictures", "finished", "42"], ["my-member-pictures"], ["my-recently-deleted"],
    ]));
  });

  it("a private one's Sign in shows to a signed-out visitor and returns to the Overhype; a signed-in stranger is not asked", async () => {
    user = null;
    renderAt("/o/secret01", () => ok({ private: true }, 403));
    expect((await screen.findByTestId("overhype-private-sign-in")).getAttribute("href")).toBe("/login?from=%2Fo%2Fsecret01");
  });

  it("a signed-in stranger sees the private page without a sign-in link", async () => {
    renderAt("/o/secret01", () => ok({ private: true }, 403));
    await screen.findByTestId("overhype-private");
    expect(screen.queryByTestId("overhype-private-sign-in")).toBeNull();
  });
});
