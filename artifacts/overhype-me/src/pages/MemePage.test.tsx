/**
 * The meme page's "Make your own" (#851; launch Phase 6, increment 3).
 *
 * @purpose Proves that a visitor's "Make your own" on someone else's meme opens the standard meme builder on the fact's own builder route, with that fact already chosen — directly when signed in, and through sign-up with that builder as the return-to when signed out — and that the meme page no longer opens a separate builder of its own.
 * @subsystem public-site
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import MemePage from "./MemePage";

let role = "registered";
let user: { id: string } | null = { id: "viewer-1" };
let factAvailable = true;
vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({ user, role, isAuthenticated: !!user, status: "resolved", can: (k: string) => k === "meme_private_visibility" && role === "legendary" }),
}));
vi.mock("@workspace/api-client-react", () => ({
  useGetFact: (id: number) => ({ data: id && factAvailable ? { id, text: "{NAME} fought a bear and won." } : undefined }),
  getGetFactQueryKey: (id: number) => ["fact", id],
}));
vi.mock("@/components/layout/Layout", () => ({
  Layout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/reactions/ReactionRow", () => ({ ReactionRow: ({ ownContent }: { ownContent?: boolean }) => <div data-testid="reaction-row" data-own={String(!!ownContent)} /> }));
const { downloadSpy } = vi.hoisted(() => ({ downloadSpy: vi.fn(async () => true) }));
vi.mock("@/lib/download", async (orig) => ({ ...(await orig<object>()), downloadPicture: downloadSpy }));
vi.mock("@/components/share/MemeShareModal", () => ({ MemeShareModal: ({ open, slug, fallbackPermalink }: { open: boolean; slug: string; fallbackPermalink: string }) => (open ? <div data-testid="share" data-slug={slug} data-link={fallbackPermalink} /> : null) }));
vi.mock("@/components/upgrade/UnifiedUpgradeModal", () => ({
  UnifiedUpgradeModal: ({ open }: { open: boolean }) => (open ? <div data-testid="unified-upgrade-modal" /> : null),
}));
const { toastSpy } = vi.hoisted(() => ({ toastSpy: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastSpy }) }));

const meme = {
  id: 7,
  slug: "abc",
  factId: 42,
  factText: "Raena fought a bear and won.",
  imageUrl: "https://example.test/m.jpg",
  createdById: "creator-9",
  reactionCounts: { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 },
  reactionTotal: 0,
  viewerReactions: [],
  originalWidth: 1080,
  originalHeight: 1080,
  createdAt: "2026-11-20T12:00:00.000Z",
  createdByName: "Raena",
  isPublic: true,
};

afterEach(() => cleanup());

function renderAt(path: string) {
  const location = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Router hook={location.hook}>
        <MemePage />
      </Router>
    </QueryClientProvider>,
  );
  return location;
}

describe("MemePage — Make your own (#851; launch Phase 6, increment 3)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(meme), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    role = "registered";
    user = { id: "viewer-1" };
  });

  it.each(["registered", "legendary"])(
    "a %s visitor goes to the standard builder with the fact chosen",
    async (r) => {
      role = r;
      const location = renderAt("/m/abc");
      const [button] = await screen.findAllByTestId("make-your-own");
      expect(button.textContent).toMatch(/make your own/i);
      expect(button.textContent).toMatch(/about you or a friend/i);
      fireEvent.click(button);
      expect(location.history.at(-1)).toBe("/facts/42/meme");
      // The meme page's own builder, with its own header, is gone.
      expect(screen.queryByText(/make this fact about you/i)).toBeNull();
    },
  );

  it("a signed-out visitor goes to sign-up with the builder, not the meme page, as the return-to (Q3: 3)", async () => {
    role = "anonymous";
    user = null;
    const location = renderAt("/m/abc");
    const [button] = await screen.findAllByTestId("make-your-own");
    fireEvent.click(button);
    // Straight to Create account, which says why (Issue #1731, version 3).
    expect(location.history.at(-1)).toBe(`/signup?from=${encodeURIComponent("/facts/42/meme")}`);
  });
});

// Image-surface audit R8 (#875): the meme page says who made it and when, and
// links to its fact; one layout serves phone and desktop (plan PLAN_ITEM_PAGES.md).
describe("MemePage — when it was made, and its fact (#875 R8)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(meme), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("says who made it and when, and links to the fact", async () => {
    renderAt("/m/abc");
    expect((await screen.findByTestId("meme-byline")).textContent).toMatch(/Made by Raena · .*2026/);
    expect(screen.getByRole("link", { name: /see the fact/i }).getAttribute("href")).toBe("/facts/42");
  });

  it("a Legendary maker carries the mark beside their name, and no one else does (Phase 17, increment 5)", async () => {
    renderAt("/m/abc");
    expect(within(await screen.findByTestId("meme-byline")).queryByTestId("legendary-mark")).toBeNull();
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...meme, createdByLegendary: true }))));
    renderAt("/m/abc");
    expect(within(await screen.findByTestId("meme-byline")).getByTestId("legendary-mark")).toBeTruthy();
  });

  it("its maker sees the counts others gave with nothing to press, and downloads the meme's own picture; a visitor may react", async () => {
    renderAt("/m/abc");
    expect((await screen.findByTestId("reaction-row")).dataset["own"]).toBe("false");
    cleanup();
    user = { id: "creator-9" };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...meme, viewerOwns: true }))));
    renderAt("/m/abc");
    expect((await screen.findByTestId("reaction-row")).dataset["own"]).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /download/i }));
    await waitFor(() => expect(downloadSpy).toHaveBeenCalledWith(meme.imageUrl, "overhype-abc"));
    user = { id: "viewer-1" };
  });

  it("Share hands over the meme's own page", async () => {
    renderAt("/m/abc");
    fireEvent.click(await screen.findByTestId("meme-share"));
    expect(screen.getByTestId("share").dataset).toMatchObject({ slug: "abc", link: `${window.location.origin}/m/abc` });
  });

  it("does not repeat the fact beside the meme, whose picture carries it; the picture's description does (#1552 UAT, Q6: 1)", async () => {
    renderAt("/m/abc");
    expect((await screen.findByTestId("meme-image")).getAttribute("alt")).toBe("Raena fought a bear and won.");
    expect(screen.queryByTestId("meme-fact")).toBeNull();
  });
});

// #591 (David, 2026-11-21, Q2): a private meme's link reads as private, not as
// an error, and a signed-out visitor is offered sign-in in case it is theirs.
describe("MemePage — a private meme (#591)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "This meme is private", private: true }), { status: 403, headers: { "Content-Type": "application/json" } })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    user = { id: "viewer-1" };
  });

  it("says the meme is private, not that it was not found", async () => {
    renderAt("/m/abc");
    expect(await screen.findByTestId("meme-private")).toBeTruthy();
    expect(screen.getByText(/this overhype is private/i)).toBeTruthy();
    expect(screen.queryByText(/not found/i)).toBeNull();
  });

  it("offers a signed-out visitor sign-in that comes back to this meme", async () => {
    user = null;
    renderAt("/m/abc");
    const signIn = await screen.findByTestId("meme-private-sign-in");
    expect(signIn.closest("a")?.getAttribute("href")).toBe("/login?from=%2Fm%2Fabc");
  });

  it("offers a signed-in non-owner no sign-in and no request-access button", async () => {
    renderAt("/m/abc");
    await screen.findByTestId("meme-private");
    expect(screen.queryByTestId("meme-private-sign-in")).toBeNull();
    expect(screen.queryByText(/request/i)).toBeNull();
  });
});

describe("MemePage — a meme that does not exist", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Meme not found" }), { status: 404, headers: { "Content-Type": "application/json" } })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("still reads as not found", async () => {
    renderAt("/m/abc");
    expect(await screen.findByText(/leads to an Overhype that doesn't exist anymore/i)).toBeTruthy();
    expect(screen.queryByTestId("meme-private")).toBeNull();
  });
});

// #875 R3: the owner manages the meme from its own page.
describe("MemePage — the owner's visibility and delete controls (#875)", () => {
  let calls: Array<{ url: string; method: string; body?: string }>;
  beforeEach(() => {
    calls = [];
    user = { id: "creator-9" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
        if (init?.method === "PATCH") return new Response(JSON.stringify({ isPublic: false }), { status: 200 });
        if (init?.method === "DELETE") return new Response(JSON.stringify({ success: true }), { status: 200 });
        return new Response(JSON.stringify(meme), { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    user = { id: "viewer-1" };
  });

  it("a Legendary owner can make a public meme private", async () => {
    role = "legendary";
    renderAt("/m/abc");
    fireEvent.click(await screen.findByTestId("meme-visibility-private"));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.url).toBe("/api/memes/abc/visibility");
    expect(JSON.parse(patch.body!)).toEqual({ isPublic: false });
    // A copy cached while it was public can outlive the switch; the owner is told (Phase 5 answer 5(b)).
    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({
      title: "Your Overhype is private", description: expect.stringMatching(/up to a day/),
    })));
  });

  it("a free owner's Private is locked and opens the upgrade, sending nothing", async () => {
    role = "registered";
    renderAt("/m/abc");
    const priv = await screen.findByTestId("meme-visibility-private");
    expect(priv.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(priv);
    expect(screen.getByTestId("unified-upgrade-modal")).toBeTruthy();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("delete asks once, says where the meme goes, then deletes and opens Recently deleted", async () => {
    role = "registered";
    const location = renderAt("/m/abc");
    fireEvent.click(await screen.findByTestId("meme-delete"));
    const message = (await screen.findByTestId("delete-confirm-message")).textContent;
    expect(message).toMatch(/Recently deleted/);
    expect(message).toMatch(/30 days/);
    expect(message).toMatch(/up to a day/);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByTestId("delete-confirm-delete"));
    await waitFor(() => expect(location.history.at(-1)).toBe("/library?tab=deleted"));
    expect(calls.find((c) => c.method === "DELETE")!.url).toBe("/api/memes/abc");
  });
});

// Launch Phase 6, increment 2: anyone who can see a public meme can share it,
// signed in or not (Q13); the owner's own share sits in its owner controls.
describe("MemePage — sharing someone else's meme (Phase 6)", () => {
  function serve(body: object) {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })));
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    user = { id: "viewer-1" };
    role = "registered";
  });

  it.each([
    ["a signed-in visitor", { id: "viewer-1" }],
    ["a signed-out visitor", null],
  ])("offers %s a Share button on a public meme", async (_label, who) => {
    user = who;
    serve(meme);
    renderAt("/m/abc");
    expect((await screen.findAllByTestId("meme-share")).length).toBeGreaterThan(0);
  });

  it("gives the owner one Share, as the primary button", async () => {
    user = { id: "creator-9" };
    serve(meme);
    renderAt("/m/abc");
    await screen.findByTestId("meme-byline");
    expect(screen.getAllByTestId("meme-share")).toHaveLength(1);
    expect(screen.queryByTestId("make-your-own")).toBeNull();
  });

  it("offers a signed-in admin looking at someone else's private meme no Share and none of its maker's controls", async () => {
    role = "admin";
    serve({ ...meme, isPublic: false });
    renderAt("/m/abc");
    await screen.findByTestId("make-your-own");
    expect(screen.queryByTestId("meme-share")).toBeNull();
    expect(screen.queryByTestId("meme-owner")).toBeNull();
  });
});

// One design for both item pages (plan docs/plans/PLAN_ITEM_PAGES.md).
describe("MemePage — what the meme is, who is looking, and the next step", () => {
  let calls: Array<{ url: string; method: string; body?: string }>;
  function serve(body: object, patch: () => Response = () => new Response(JSON.stringify({ isPublic: true }), { status: 200 })) {
    calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
      if (init?.method === "PATCH") return patch();
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    user = { id: "viewer-1" };
    role = "registered";
    factAvailable = true;
    toastSpy.mockClear();
  });

  it("a signed-out visitor is told signing up is free, under Make your own", async () => {
    user = null;
    role = "anonymous";
    serve(meme);
    renderAt("/m/abc");
    await screen.findByTestId("make-your-own");
    expect(screen.getByTestId("meme-sign-up").textContent).toMatch(/Free to sign up\. Your first Overhype is on us\./);
  });

  it("the maker of a meme on their own photo: Share, then Overhype it to this fact's Overhype page", async () => {
    user = { id: "creator-9" };
    serve({ ...meme, imageSource: { type: "upload" } });
    renderAt("/m/abc");
    const share = await screen.findByTestId("meme-share");
    const overhype = screen.getByTestId("meme-overhype-it");
    expect(share.compareDocumentPosition(overhype) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(overhype.getAttribute("href")).toBe("/facts/42/overhype");
    for (const id of ["meme-download", "meme-visibility", "meme-delete", "meme-what-now"]) expect(screen.getByTestId(id)).toBeTruthy();
  });

  it("the maker of a meme built on an Overhype: Share and no next step", async () => {
    user = { id: "creator-9" };
    serve({ ...meme, imageSource: { type: "ai_picture", aiImageId: 5 } });
    renderAt("/m/abc");
    await screen.findByTestId("meme-share");
    expect(screen.queryByTestId("meme-overhype-it")).toBeNull();
    expect(screen.getByTestId("meme-what-now").textContent).not.toMatch(/overhype it/i);
  });

  it("offers no Overhype it while the meme's fact is unavailable, and still lets its maker manage it", async () => {
    user = { id: "creator-9" };
    factAvailable = false;
    serve({ ...meme, imageSource: { type: "upload" } });
    renderAt("/m/abc");
    await screen.findByTestId("meme-share");
    expect(screen.queryByTestId("meme-overhype-it")).toBeNull();
    expect(screen.getByTestId("meme-delete")).toBeTruthy();
  });

  it.each([
    ["signed in", { id: "viewer-1" }, "/facts/42/overhype"],
    ["signed out", null, `/signup?from=${encodeURIComponent("/facts/42/overhype")}`],
  ])("a visitor %s on a meme built on an Overhype: Make your own leads to the fact's Overhype page (Q4: 1)", async (_l, who, href) => {
    user = who;
    role = who ? "registered" : "anonymous";
    serve({ ...meme, imageSource: { type: "ai_picture", aiImageId: 5 } });
    renderAt("/m/abc");
    expect((await screen.findByTestId("make-your-own")).getAttribute("href")).toBe(href);
  });

  it("its maker, while private: Make it public to share, which publishes", async () => {
    user = { id: "creator-9" };
    serve({ ...meme, isPublic: false });
    renderAt("/m/abc");
    fireEvent.click(await screen.findByTestId("meme-make-public"));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toBe(JSON.stringify({ isPublic: true })));
    expect(screen.queryByTestId("meme-share")).toBeNull();
  });

  it.each([
    ["a server refusal", () => new Response(JSON.stringify({ error: "server words", code: "READ_ONLY_MODE" }), { status: 503 }), /undergoing maintenance/],
    ["a request that never completes", () => { throw new TypeError("Failed to fetch"); }, /didn't work/],
  ] as const)("a failed Make it public (%s) says why, gives the button back and leaves it private", async (_l, fail, message) => {
    user = { id: "creator-9" };
    serve({ ...meme, isPublic: false }, fail);
    renderAt("/m/abc");
    fireEvent.click(await screen.findByTestId("meme-make-public"));
    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(message), variant: "destructive" })));
    await waitFor(() => expect((screen.getByTestId("meme-make-public") as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByTestId("meme-share")).toBeNull();
  });
});

describe("MemePage — why a meme's address stopped working (Phase 17, increment 2)", () => {
  afterEach(() => vi.unstubAllGlobals());
  function answer(status: number, body: Record<string, unknown>) {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })));
  }

  it("a maker's own delete says so, with one of David's lines", async () => {
    answer(410, { error: "Meme not available", code: "ITEM_DELETED", reason: null });
    renderAt("/m/abc");
    expect(await screen.findByText("Deleted by its maker")).toBeTruthy();
    expect((await screen.findByTestId("missing-item")).textContent).toMatch(/This Overhype (is gone|has left)\./);
  });

  it("under review says only that it isn't available right now", async () => {
    answer(410, { error: "Meme not available", code: "ITEM_UNDER_REVIEW", reason: null });
    renderAt("/m/abc");
    expect(await screen.findByText("This Overhype isn't available right now.")).toBeTruthy();
  });

  it("removed after a decision gives the one public reason, plainly", async () => {
    answer(410, { error: "Meme not available", code: "ITEM_REMOVED", reason: "copyright" });
    renderAt("/m/abc");
    expect(await screen.findByText("This Overhype was removed in response to a copyright complaint.")).toBeTruthy();
    cleanup();
    answer(410, { error: "Meme not available", code: "ITEM_REMOVED", reason: "guidelines" });
    renderAt("/m/abc");
    expect(await screen.findByTestId("missing-guidelines-link")).toBeTruthy();
    cleanup();
    answer(410, { error: "Meme not available", code: "ITEM_REMOVED", reason: null });
    renderAt("/m/abc");
    expect(await screen.findByText("This Overhype was removed.")).toBeTruthy();
  });

  it("a malformed address says the link is missing characters", async () => {
    answer(404, { error: "Meme not found", code: "BAD_ADDRESS" });
    renderAt("/m/abc");
    expect(await screen.findByText(/link is missing some characters/)).toBeTruthy();
  });

  it("a load that failed offers Try again; nothing else does, and none shows server text", async () => {
    answer(500, { error: "kaboom in the database", code: "INTERNAL" });
    renderAt("/m/abc");
    expect(await screen.findByTestId("missing-retry")).toBeTruthy();
    expect(screen.queryByText(/kaboom/)).toBeNull();
    cleanup();
    answer(404, { error: "Meme not found" });
    renderAt("/m/abc");
    await screen.findByTestId("missing-item");
    expect(screen.queryByTestId("missing-retry")).toBeNull();
  });
});

// "Overhype me" ends at sharing (docs/plans/PLAN_ONE_BUILDER.md, PI-2): the page a save lands on opens its share window
// once, on its own read, and never for a private one, another viewer, or a visit that did not come from a save.
describe("MemePage — straight from a save", () => {
  const arrive = (body: object, state: unknown = { justSaved: true }) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...meme, ...body }))));
    window.history.replaceState(state, "", "/");
    renderAt("/m/abc");
  };
  beforeEach(() => { user = { id: "creator-9" }; });
  afterEach(() => { vi.unstubAllGlobals(); user = { id: "viewer-1" }; window.history.replaceState(null, "", "/"); });

  it("opens the share window for its maker, once: closed, reloaded or returned to, it stays shut", async () => {
    arrive({});
    expect((await screen.findByTestId("share")).dataset).toMatchObject({ slug: "abc" });
    expect(window.history.state).toBeNull();
    cleanup();
    renderAt("/m/abc");
    await screen.findByTestId("meme-share");
    expect(screen.queryByTestId("share")).toBeNull();
  });

  it.each([
    ["a private one", { isPublic: false }, { justSaved: true }],
    ["someone else's", { createdById: "other-1" }, { justSaved: true }],
    ["an ordinary visit", {}, null],
  ])("stays shut for %s", async (_what, body, state) => {
    arrive(body, state);
    await screen.findByTestId("meme-image");
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId("share")).toBeNull();
  });
});
