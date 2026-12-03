/**
 * An Overhype's own page (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §7; PR #1349
 * round 1): its owner's Delete marks every list it changes stale, the
 * Library's included, before landing on Recently deleted; and a private one's
 * Sign in shows only to a signed-out visitor and returns to the Overhype.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import OverhypePage from "./OverhypePage";

let user: { id: string } | null = { id: "owner-1" };
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/share/MemeShareModal", () => ({ MemeShareModal: () => null }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/reactions/ReactionRow", () => ({ ReactionRow: () => <div data-testid="reaction-row" /> }));

const owned = {
  slug: "rex01", factId: 42, factText: "Rex lifts cars.", imageUrl: "/api/overhypes/rex01/image", aspectRatio: "landscape",
  id: 77, isPublic: true, ownerName: "Pat", createdAt: "2026-11-27T00:00:00Z", reactionCounts: { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 }, reactionTotal: 0, viewerReaction: null, isOwner: true, aiImageId: 77,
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
  it("#1384: draws the fact through the shared renderer, the name it was drawn with in the brand orange", async () => {
    user = null;
    renderAt("/o/rex01", () => ok({
      ...owned, isOwner: false, aiImageId: undefined, drawnAs: undefined, canMakePrivate: undefined,
      factText: "Rex lifts his car.", factReading: { template: "{NAME} lifts {POSS} car.", name: "Rex", pronouns: "he/him" },
    }));
    const fact = await screen.findByTestId("overhype-fact");
    expect(fact.textContent).toBe("Rex lifts his car.");
    const orange = fact.querySelectorAll(".text-primary");
    expect(Array.from(orange).map((e) => e.textContent)).toEqual(["Rex"]);
    expect((screen.getByTestId("overhype-image") as HTMLImageElement).alt, "the alt text stays the finished sentence").toBe("Rex lifts his car.");
  });

  it("#1384: one with no name it was drawn with shows its neutral text, with nothing in orange", async () => {
    user = null;
    renderAt("/o/rex01", () => ok({ ...owned, isOwner: false, factText: "Someone lifts cars.", factReading: null }));
    const fact = await screen.findByTestId("overhype-fact");
    expect(fact.textContent).toBe("Someone lifts cars.");
    expect(fact.querySelectorAll(".text-primary")).toHaveLength(0);
  });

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

  it.each([
    { isPublic: false, canMakePrivate: false, privatePressed: "true", helper: true },
    { isPublic: false, canMakePrivate: true, privatePressed: "true", helper: true },
    { isPublic: true, canMakePrivate: false, privatePressed: "false", helper: false },
    { isPublic: true, canMakePrivate: true, privatePressed: "false", helper: false },
  ])("the owner's switch shows the stored audience (public $isPublic, entitled $canMakePrivate)", async ({ isPublic, canMakePrivate, privatePressed, helper }) => {
    const { invalidated } = renderAt("/o/rex01", (url, init) =>
      init?.method === "PATCH" ? ok({ isPublic: JSON.parse(String(init.body)).isPublic }) : ok({ ...owned, isPublic, canMakePrivate }));
    void invalidated;
    const privateBtn = await screen.findByTestId("meme-visibility-private");
    expect(privateBtn.getAttribute("aria-pressed")).toBe(privatePressed);
    expect(!!screen.queryByText(/only you/i)).toBe(helper);
  });

  it("a private Overhype's owner without the entitlement: Private sends nothing and opens no upgrade; Public publishes", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    renderAt("/o/rex01", (url, init) => {
      calls.push({ url, init });
      return init?.method === "PATCH" ? ok({ isPublic: true }) : ok({ ...owned, isPublic: false, canMakePrivate: false });
    });
    fireEvent.click(await screen.findByTestId("meme-visibility-private"));
    expect(screen.queryByTestId("unified-upgrade-modal")).toBeNull();
    expect(calls.some((c) => c.init?.method === "PATCH")).toBe(false);
    fireEvent.click(screen.getByTestId("meme-visibility-public"));
    await waitFor(() => expect(calls.find((c) => c.init?.method === "PATCH")?.init?.body).toBe(JSON.stringify({ isPublic: true })));
  });

  // The loop's one button (launch Phase 6, increment 3; Q3: 3, Q4: 1, Q5).
  it("a signed-in visitor's Make your own opens this fact's Overhype page", async () => {
    user = { id: "stranger-2" };
    renderAt("/o/rex01", () => ok({ ...owned, isOwner: false, aiImageId: undefined, drawnAs: undefined }));
    const make = await screen.findByTestId("make-your-own");
    expect(make.textContent).toMatch(/make your own/i);
    expect(make.textContent).toMatch(/about you or a friend/i);
    expect(make.getAttribute("href")).toBe("/facts/42/overhype");
  });

  it("a signed-out visitor's Make your own is sign-up with this fact's Overhype page, not the Overhype, as the return-to", async () => {
    user = null;
    renderAt("/o/rex01", () => ok({ ...owned, isOwner: false, aiImageId: undefined, drawnAs: undefined }));
    expect((await screen.findByTestId("make-your-own")).getAttribute("href")).toBe(`/signup?from=${encodeURIComponent("/facts/42/overhype")}`);
  });

  it("its owner gets no Make your own", async () => {
    renderAt("/o/rex01", () => ok(owned));
    await screen.findByTestId("overhype-owner");
    expect(screen.queryByTestId("make-your-own")).toBeNull();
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

  // #1398: a marked picture carries "Made with AI" drawn in, so no label is laid over it.
  it("lays no Made with AI label over a picture that carries the drawn mark", async () => {
    renderAt("/o/rex01", () => ok({ ...owned, marked: true }));
    await screen.findByTestId("overhype-image");
    expect(screen.queryByTestId("made-with-ai")).toBeNull();
  });

  it("keeps the label over an older picture made before marked copies", async () => {
    renderAt("/o/rex01", () => ok({ ...owned, marked: false }));
    await screen.findByTestId("overhype-image");
    expect(screen.getByTestId("made-with-ai")).toBeTruthy();
  });

  it("its owner is told what to do now, worded for a public or a private one; a visitor never sees it (plan PLAN_OVERHYPE_GUIDANCE.md)", async () => {
    renderAt("/o/rex01", () => ok(owned));
    const whatNow = await screen.findByTestId("overhype-what-now");
    expect(whatNow.textContent).toContain("Turn it into a meme");
    expect(whatNow.textContent).toContain("Library → My Overhypes");
    expect(screen.getByTestId("overhype-what-now-share").textContent).toContain("anyone with the link");
    cleanup();

    renderAt("/o/rex01", () => ok({ ...owned, isPublic: false }));
    expect((await screen.findByTestId("overhype-what-now-share")).textContent).toContain("opens for you alone");
    cleanup();

    renderAt("/o/rex01", () => ok({ ...owned, isOwner: false, aiImageId: undefined, canMakePrivate: undefined }));
    await screen.findByTestId("overhype-share");
    expect(screen.queryByTestId("overhype-what-now")).toBeNull();
  });
});
