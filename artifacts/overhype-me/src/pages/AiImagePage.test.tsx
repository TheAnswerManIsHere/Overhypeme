/**
 * An AI Image's own page (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §7; PR #1349
 * round 1): its owner's Delete marks every list it changes stale, the
 * Library's included, before landing on Recently deleted; and a private one's
 * Sign in shows only to a signed-out visitor and returns to the AI Image.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import AiImagePage from "./AiImagePage";

let user: { id: string } | null = { id: "owner-1" };
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user, isAuthenticated: !!user, status: "resolved" }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/share/OverhypeShareModal", () => ({ OverhypeShareModal: () => null }));
const { toastSpy } = vi.hoisted(() => ({ toastSpy: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastSpy }) }));
vi.mock("@/components/reactions/ReactionRow", () => ({ ReactionRow: () => <div data-testid="reaction-row" /> }));

const owned = {
  slug: "rex01", factId: 42, factText: "Rex lifts cars.", imageUrl: "/api/ai-images/rex01/image", aspectRatio: "landscape",
  id: 77, isPublic: true, ownerName: "Pat", createdAt: "2026-11-27T00:00:00Z", reactionCounts: { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 }, reactionTotal: 0, viewerReactions: [], isOwner: true, aiImageId: 77,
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
      <Router hook={location.hook}><AiImagePage /></Router>
    </QueryClientProvider>,
  );
  return { location, invalidated };
}

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); user = { id: "owner-1" }; });

describe("an AI Image whose fact is off the site, to its owner (Phase 17 plan 1, Amendment 1)", () => {
  it("a pulled fact: the plain notice, Download and Delete, and nothing that shows it to anyone else", async () => {
    renderAt("/i/rex01", () => ok({ ...owned, factOff: "pulled" }));
    expect((await screen.findByTestId("ai-image-retained")).textContent).toMatch(/taken off the site.*still yours.*only you can see it now/i);
    expect(screen.getByTestId("ai-image-fact").textContent, "a pulled fact's words stay").toBe("Rex lifts cars.");
    expect(screen.getByTestId("ai-image-download")).toBeTruthy();
    expect(screen.getByTestId("ai-image-delete")).toBeTruthy();
    for (const id of ["ai-image-share", "ai-image-make-public", "ai-image-turn-into-overhype"]) expect(screen.queryByTestId(id), id).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText("See the fact")).toBeNull();
  });

  it("a fact held after a report: its words are withheld, and the notice says it is being looked at", async () => {
    renderAt("/i/rex01", () => ok({ ...owned, factOff: "held", factText: null, factReading: null }));
    expect((await screen.findByTestId("ai-image-retained")).textContent).toMatch(/being looked at after a report/);
    expect(screen.queryByTestId("ai-image-fact")?.textContent ?? "").toBe("");
    expect(screen.queryByText("Rex lifts cars.")).toBeNull();
  });
});

describe("an AI Image's own page", () => {
  it("#1384: draws the fact through the shared renderer, the name it was drawn with in the brand orange", async () => {
    user = null;
    renderAt("/i/rex01", () => ok({
      ...owned, isOwner: false, aiImageId: undefined, drawnAs: undefined, canMakePrivate: undefined,
      factText: "Rex lifts his car.", factReading: { template: "{NAME} lifts {POSS} car.", name: "Rex", pronouns: "he/him" },
    }));
    const fact = await screen.findByTestId("ai-image-fact");
    expect(fact.textContent).toBe("Rex lifts his car.");
    const orange = fact.querySelectorAll(".text-primary");
    expect(Array.from(orange).map((e) => e.textContent)).toEqual(["Rex"]);
    expect((screen.getByTestId("ai-image-image") as HTMLImageElement).alt, "the alt text stays the finished sentence").toBe("Rex lifts his car.");
  });

  it("#1384: one with no name it was drawn with shows its neutral text, with nothing in orange", async () => {
    user = null;
    renderAt("/i/rex01", () => ok({ ...owned, isOwner: false, factText: "Someone lifts cars.", factReading: null }));
    const fact = await screen.findByTestId("ai-image-fact");
    expect(fact.textContent).toBe("Someone lifts cars.");
    expect(fact.querySelectorAll(".text-primary")).toHaveLength(0);
  });

  it("Delete asks once in place, then marks the builder's list and the Library's AI Images and Recently deleted stale, and lands on Recently deleted", async () => {
    const { location, invalidated } = renderAt("/i/rex01", (url, init) =>
      init?.method === "DELETE" ? ok({ ok: true }) : ok(owned));
    fireEvent.click(await screen.findByTestId("ai-image-delete"));
    const message = (await screen.findByTestId("delete-confirm-message")).textContent;
    expect(message).toMatch(/Recently deleted/);
    expect(message).toMatch(/Hypium is not returned/);
    fireEvent.click(screen.getByTestId("delete-confirm-delete"));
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
    const { invalidated } = renderAt("/i/rex01", (url, init) =>
      init?.method === "PATCH" ? ok({ isPublic: JSON.parse(String(init.body)).isPublic }) : ok({ ...owned, isPublic, canMakePrivate }));
    void invalidated;
    const privateBtn = await screen.findByTestId("overhype-visibility-private");
    expect(privateBtn.getAttribute("aria-pressed")).toBe(privatePressed);
    expect(!!screen.queryByText(/only you/i)).toBe(helper);
  });

  it("a private AI Image's owner without the entitlement: Private sends nothing and opens no upgrade; Public publishes", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    renderAt("/i/rex01", (url, init) => {
      calls.push({ url, init });
      return init?.method === "PATCH" ? ok({ isPublic: true }) : ok({ ...owned, isPublic: false, canMakePrivate: false });
    });
    fireEvent.click(await screen.findByTestId("overhype-visibility-private"));
    expect(screen.queryByTestId("unified-upgrade-modal")).toBeNull();
    expect(calls.some((c) => c.init?.method === "PATCH")).toBe(false);
    fireEvent.click(screen.getByTestId("overhype-visibility-public"));
    await waitFor(() => expect(calls.find((c) => c.init?.method === "PATCH")?.init?.body).toBe(JSON.stringify({ isPublic: true })));
  });

  it("a public Overhype's owner without the entitlement: Private sells making AI Images private again, never Overhypes (David, 2026-12-11)", async () => {
    renderAt("/i/rex01", () => ok({ ...owned, isPublic: true, canMakePrivate: false }));
    fireEvent.click(await screen.findByTestId("overhype-visibility-private"));
    await screen.findByTestId("unified-upgrade-modal");
    const headline = screen.getByRole("heading").textContent ?? "";
    expect(headline).toMatch(/go legendary to make your ai images private again/i);
    expect(headline).not.toMatch(/\bmemes?\b/i);
  });

  // The loop's one button (launch Phase 6, increment 3; Q3: 3, Q4: 1, Q5).
  it("a signed-in visitor's Make your own opens this fact's AI Image page", async () => {
    user = { id: "stranger-2" };
    renderAt("/i/rex01", () => ok({ ...owned, isOwner: false, aiImageId: undefined, drawnAs: undefined }));
    const make = await screen.findByTestId("make-your-own");
    expect(make.textContent).toMatch(/make your own/i);
    expect(make.textContent).toMatch(/about you or a friend/i);
    expect(make.getAttribute("href")).toBe("/facts/42/ai-image");
  });

  it("a signed-out visitor's Make your own is sign-up with this fact's AI Image page, not the AI Image, as the return-to", async () => {
    user = null;
    renderAt("/i/rex01", () => ok({ ...owned, isOwner: false, aiImageId: undefined, drawnAs: undefined }));
    expect((await screen.findByTestId("make-your-own")).getAttribute("href")).toBe(`/signup?from=${encodeURIComponent("/facts/42/ai-image")}`);
  });

  it("its owner gets no Make your own", async () => {
    renderAt("/i/rex01", () => ok(owned));
    await screen.findByTestId("ai-image-owner");
    expect(screen.queryByTestId("make-your-own")).toBeNull();
  });

  it("a private one's Sign in shows to a signed-out visitor and returns to the AI Image; a signed-in stranger is not asked", async () => {
    user = null;
    renderAt("/i/secret01", () => ok({ private: true }, 403));
    expect((await screen.findByTestId("ai-image-private-sign-in")).getAttribute("href")).toBe("/login?from=%2Fi%2Fsecret01");
  });

  it("a signed-in stranger sees the private page without a sign-in link", async () => {
    renderAt("/i/secret01", () => ok({ private: true }, 403));
    await screen.findByTestId("ai-image-private");
    expect(screen.queryByTestId("ai-image-private-sign-in")).toBeNull();
  });

  // #1398: a marked picture carries "Made with AI" drawn in, so no label is laid over it.
  it("lays no Made with AI label over a picture that carries the drawn mark", async () => {
    renderAt("/i/rex01", () => ok({ ...owned, marked: true }));
    await screen.findByTestId("ai-image-image");
    expect(screen.queryByTestId("made-with-ai")).toBeNull();
  });

  it("keeps the label over an older picture made before marked copies", async () => {
    renderAt("/i/rex01", () => ok({ ...owned, marked: false }));
    await screen.findByTestId("ai-image-image");
    expect(screen.getByTestId("made-with-ai")).toBeTruthy();
  });

  it("its owner is told what to do now, worded for a public or a private one; a visitor never sees it (plan PLAN_OVERHYPE_GUIDANCE.md)", async () => {
    renderAt("/i/rex01", () => ok(owned));
    const whatNow = await screen.findByTestId("ai-image-what-now");
    expect(whatNow.textContent).toContain("Turn it into an Overhype");
    expect(whatNow.textContent).toContain("kept in your Library");
    expect(screen.getByTestId("ai-image-what-now-share").textContent).toContain("anyone with the link");
    cleanup();

    renderAt("/i/rex01", () => ok({ ...owned, isPublic: false }));
    expect((await screen.findByTestId("ai-image-what-now-share")).textContent).toContain("opens for you alone");
    cleanup();

    renderAt("/i/rex01", () => ok({ ...owned, isOwner: false, aiImageId: undefined, canMakePrivate: undefined }));
    await screen.findByTestId("ai-image-share");
    expect(screen.queryByTestId("ai-image-what-now")).toBeNull();
  });
});

// One design for both item pages (plan docs/plans/PLAN_ITEM_PAGES.md).
describe("an AI Image's page — who sees which buttons", () => {
  it("its maker: Turn this into an Overhype first, Share next, then Download, the switch and Delete", async () => {
    renderAt("/i/rex01", () => ok(owned));
    const share = await screen.findByTestId("ai-image-share");
    const turn = screen.getByTestId("ai-image-turn-into-overhype");
    expect(turn.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const id of ["ai-image-download", "overhype-visibility", "ai-image-delete", "ai-image-what-now"]) expect(screen.getByTestId(id)).toBeTruthy();
    expect(screen.queryByTestId("ai-image-make-public")).toBeNull();
  });

  it("its maker, while private: Make it public to share under it, which publishes and nothing else", async () => {
    const calls: Array<{ init?: RequestInit }> = [];
    renderAt("/i/rex01", (url, init) => { calls.push({ init }); return init?.method === "PATCH" ? ok({ isPublic: true }) : ok({ ...owned, isPublic: false }); });
    fireEvent.click(await screen.findByTestId("ai-image-make-public"));
    await waitFor(() => expect(calls.find((c) => c.init?.method === "PATCH")?.init?.body).toBe(JSON.stringify({ isPublic: true })));
    expect(screen.queryByTestId("ai-image-share")).toBeNull();
  });

  it.each([
    ["a server refusal", () => ok({ error: "server words", code: "private_not_allowed", upgradeRequired: true }, 403), "Keeping it private is a Legendary feature."],
    ["a request that never completes", () => { throw new TypeError("Failed to fetch"); }, /connection/i],
  ] as const)("a failed Make it public (%s) says why, gives the button back and leaves it private", async (_label, fail, message) => {
    toastSpy.mockClear();
    renderAt("/i/rex01", (url, init) => (init?.method === "PATCH" ? fail() : ok({ ...owned, isPublic: false })));
    fireEvent.click(await screen.findByTestId("ai-image-make-public"));
    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(message), variant: "destructive" })));
    await waitFor(() => expect((screen.getByTestId("ai-image-make-public") as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByTestId("ai-image-share")).toBeNull();
  });

  it("anyone else signed in: Make your own, then Share; none of the maker's controls", async () => {
    user = { id: "stranger-2" };
    renderAt("/i/rex01", () => ok({ ...owned, isOwner: false }));
    const make = await screen.findByTestId("make-your-own");
    expect(make.compareDocumentPosition(screen.getByTestId("ai-image-share")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const id of ["ai-image-owner", "ai-image-download", "ai-image-turn-into-overhype", "ai-image-sign-up"]) expect(screen.queryByTestId(id)).toBeNull();
  });

  it("signed out: Make your own with the free sign-up line, then Share", async () => {
    user = null;
    renderAt("/i/rex01", () => ok({ ...owned, isOwner: false }));
    expect((await screen.findByTestId("ai-image-sign-up")).textContent).toMatch(/Free to sign up\. Your first Overhype is on us\./);
    expect(screen.getByTestId("ai-image-share")).toBeTruthy();
  });

  it("says who made it and when, to everyone", async () => {
    user = null;
    renderAt("/i/rex01", () => ok({ ...owned, isOwner: false }));
    expect((await screen.findByTestId("ai-image-byline")).textContent).toMatch(/Overhyped by Pat · .*2026/);
  });
});

describe("an AI Image's address that stopped working (Phase 17, increment 2)", () => {
  it("a malformed link says it is missing characters, not that the AI Image is gone (round 1)", async () => {
    renderAt("/i/bad-link", () => ok({ error: "AI Image not found", code: "BAD_ADDRESS" }, 404));
    expect(await screen.findByText(/link is missing some characters/)).toBeTruthy();
  });

  it("a plain 404 reads as an AI Image that doesn't exist anymore", async () => {
    renderAt("/i/nosuch", () => ok({ error: "AI Image not found" }, 404));
    expect(await screen.findByText(/leads to an AI Image that doesn't exist anymore/)).toBeTruthy();
  });

  it("a removal says so plainly, and under review says only that", async () => {
    renderAt("/i/gone1", () => ok({ error: "AI Image not available", code: "ITEM_REMOVED", reason: null }, 410));
    expect(await screen.findByText("This AI Image was removed.")).toBeTruthy();
    cleanup();
    renderAt("/i/held1", () => ok({ error: "AI Image not available", code: "ITEM_UNDER_REVIEW", reason: null }, 410));
    expect(await screen.findByText("This AI Image isn't available right now.")).toBeTruthy();
  });
});
