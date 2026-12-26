import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OverhypeBuilderWizard } from "../OverhypeBuilderWizard";
import { finishDraft, openDraft, saveDraft } from "@/lib/makingDrafts";
import { takingAlong } from "@/components/making/photoStart";
import type { OverhypeDraft } from "../state/wizardStorage";
import type { ViewerContext } from "../../types";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "user-1" }, isLoading: false }) }));
const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics", async (original) => ({ ...(await original<object>()), track }));

// Under CI load the image builder's first render can land past
// testing-library's 1 s default. 5 s gives plenty of headroom without being
// a real blocker if something is genuinely broken.
const S2 = { timeout: 5000 };

// jsdom decodes no image: every photo here reads as one that meets the minimum size.
vi.mock("@/lib/photo-size", async (orig) => ({ ...(await orig<typeof import("@/lib/photo-size")>()), readPhotoSize: async () => ({ width: 900, height: 900 }) }));
// What the preview draws is on a canvas, so what it was given is read here.
const { shown } = vi.hoisted(() => ({ shown: { props: null as null | { name: string; pronouns: string; aspectRatio: string } } }));
vi.mock("../step2-image/LockedPreview", async (original) => {
  const real = await original<typeof import("../step2-image/LockedPreview")>();
  return { ...real, LockedPreview: (props: React.ComponentProps<typeof real.LockedPreview>) => { shown.props = props; return <real.LockedPreview {...props} />; } };
});
// Radix's sliders measure their thumbs, which jsdom cannot.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
if (!URL.createObjectURL) URL.createObjectURL = () => "blob:photo";
if (!URL.revokeObjectURL) URL.revokeObjectURL = () => undefined;

const VIEWER: ViewerContext = {
  tier: "registered",
  userId: "user-1",
  name: "Alex",
  pronouns: "they/them",
};

// The AI choice's price is read through the query layer.
function withQueryClient({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
}

function renderWizard(
  overrides: Partial<React.ComponentProps<typeof OverhypeBuilderWizard>> = {},
) {
  const onComplete = vi.fn();
  const onCancel = vi.fn();
  const onSignedOut = vi.fn();
  const utils = render(
    <OverhypeBuilderWizard
      factId="fact-42"
      factText="{NAME} can teach a fish to fly."
      viewerContext={VIEWER}
      onComplete={onComplete}
      onCancel={onCancel}
      onSignedOut={onSignedOut}
      drawable
      {...overrides}
    />,
    { wrapper: withQueryClient },
  );
  return { ...utils, onComplete, onCancel, onSignedOut };
}

const REX = { aiImageId: 7, imageUrl: "/pic/7", aspectRatio: "portrait", caption: { name: "Rex", pronouns: "he/him" }, boxes: null } as const;

/** A fact whose words change with the pronouns, so the builder asks for a friend's. */
const PRONOUN_FACT = "{NAME} does not sleep. {Subj} {waits|wait}.";

const PHOTO: OverhypeDraft["source"] = { kind: "self-upload", image: { kind: "library", objectPath: "/objects/uploads/777.jpg" } };
const keepDraft = (draft: OverhypeDraft, factId = "fact-42", userId = "user-1") => saveDraft("overhype", userId, factId, null, draft);
/** The draft as kept; empty when nothing is. */
const storedDraft = (factId = "fact-42"): OverhypeDraft => openDraft<OverhypeDraft>("overhype", "user-1", factId)?.data ?? {};

describe("OverhypeBuilderWizard", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    Element.prototype.scrollIntoView = () => undefined; // jsdom does not scroll.
  });

  // Video was cut in launch Phase 4, and with it the Step 1 choice between an
  // image and a video Overhype: the wizard now opens straight on the image builder.
  it("opens directly on the image builder, with no artifact-type step", async () => {
    renderWizard();
    expect(await screen.findByRole("heading", { name: /build your overhype/i }, S2)).toBeTruthy();
    expect(screen.getByTestId("making-foot")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /what kind of (meme|overhype)/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^video$/i })).toBeNull();
    expect(screen.queryByLabelText("Back")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  // PLAN_ONE_BUILDER.md, PI-30.
  it("starts with the photo, with no choice of source, and says why only where AI has nothing to draw", async () => {
    renderWizard();
    expect(await screen.findByRole("button", { name: "Upload new" }, S2)).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /AI Image|own photo/i })).toBeNull();
    expect(screen.queryByTestId("photo-only")).toBeNull();
    cleanup();
    renderWizard({ drawable: false });
    expect((await screen.findByTestId("photo-only", undefined, S2)).textContent).toContain("AI can't draw it");
  });

  it("close button invokes onCancel", () => {
    const { onCancel } = renderWizard();
    fireEvent.click(screen.getByLabelText("Close Overhype builder"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  // PI-17 and PI-18: what the picture settled is not asked again, and the screen is about the words.
  it("on an AI Image asks for no picture, person or layout, and has the text controls open and Advanced options closed", async () => {
    renderWizard({ picture: REX });
    expect(await screen.findByRole("heading", { name: "Adjust the text" }, S2)).toBeTruthy();
    expect(screen.getAllByRole("slider").length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByRole("button", { name: /adjust the text/i })).toBeNull();
    expect(screen.getByRole("button", { name: /advanced options/i }).getAttribute("aria-expanded")).toBe("false");
    for (const asked of ["caption-who-me", "overhype-layout", "aspect-square"]) expect(screen.queryByTestId(asked), asked).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload new" })).toBeNull();
  });

  // PLAN_ONE_BUILDER.md, increment 7: the words wait for the picture they are placed on, and never for ever.
  it("says so when an AI Image whose words are to be placed cannot be loaded, and asks for it again", async () => {
    const asked: HTMLImageElement[] = [];
    const RealImage = globalThis.Image;
    globalThis.Image = class extends RealImage { constructor() { super(); asked.push(this); } };
    const pictures = () => asked.filter((i) => i.src.includes("ai-picture/7/"));
    try {
      renderWizard({ picture: { ...REX, boxes: [{ kind: "star", x: 0.1, y: 0.1, w: 0.5, h: 0.3 }] } });
      await waitFor(() => expect(pictures()).toHaveLength(1), S2);
      expect((screen.getByRole("button", { name: /make my overhype/i }) as HTMLButtonElement).disabled).toBe(true);
      act(() => { pictures()[0]!.onerror?.(new Event("error")); });
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }, S2));
      await waitFor(() => expect(pictures()).toHaveLength(2), S2);
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    } finally {
      globalThis.Image = RealImage;
    }
  });

  it("opens on neither another fact's draft nor another account's, and an untouched builder keeps nothing", async () => {
    keepDraft({ source: PHOTO, aspectRatio: "square" }, "fact-A");
    keepDraft({ source: PHOTO, aspectRatio: "square" }, "fact-B", "user-2");
    renderWizard({ factId: "fact-B" });
    await screen.findByRole("heading", { name: /build your overhype/i }, S2);
    expect(screen.getByTestId("aspect-landscape").getAttribute("aria-checked")).toBe("true");
    expect(storedDraft("fact-B")).toEqual({});
    expect(storedDraft("fact-A").source).toEqual(PHOTO);
  });

  it("another tab's Overhype is left as it is, opened, opened again and changed; the change is an Overhype of this tab's own", async () => {
    const id = keepDraft({ source: PHOTO, aspectRatio: "square" });
    const key = Object.keys(localStorage).find((k) => k.endsWith(id!))!;
    const first = localStorage.getItem(key);
    sessionStorage.clear(); // A tab that was never on it.
    for (const time of ["opened", "opened again"]) {
      const { unmount } = renderWizard();
      await waitFor(() => expect(screen.getByTestId("aspect-square").getAttribute("aria-checked"), time).toBe("true"), S2);
      expect(localStorage.getItem(key), time).toBe(first);
      unmount();
    }
    renderWizard();
    fireEvent.click(await screen.findByTestId("aspect-portrait", {}, S2));
    await waitFor(() => expect(storedDraft()).toMatchObject({ aspectRatio: "portrait", source: PHOTO }), S2);
    expect(localStorage.getItem(key)).toBe(first);
  });

  it("a photo just uploaded is shown in Upload new when the builder comes back, with Replace", async () => {
    keepDraft({ source: { kind: "self-upload", image: { kind: "fresh", objectPath: "/objects/uploads/new.jpg" } }, photoTab: "upload" });
    renderWizard();
    expect((await screen.findByTestId("upload-zone-photo", {}, S2)).getAttribute("src")).toContain("new.jpg");
    expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
  });

  // PI-4, MNC-1: leaving while a photo is still uploading.
  describe("a photo still uploading when the page is left", () => {
    let answer: () => void;
    let answerWith: string;
    const leaveMidUpload = async (uploads: unknown[] = []) => {
      vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).includes("/upload-overhype")
        ? new Promise((ok) => { const objectPath = answerWith; answer = () => ok(new Response(JSON.stringify({ objectPath, width: 900, height: 900, isLowRes: false, fileSizeBytes: 1 }))); })
        : Promise.resolve(new Response(JSON.stringify({ uploads, pictures: [], images: [], nextCursor: null }))))));
      const { unmount, container } = renderWizard();
      fireEvent.click(await screen.findByTestId("aspect-square", {}, S2));
      fireEvent.click(screen.getByRole("button", { name: "Upload new" }));
      fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "f.jpg", { type: "image/jpeg" })] } });
      await waitFor(() => expect(answer).toBeTypeOf("function"), S2);
      unmount();
    };
    const late = { kind: "self-upload", image: { kind: "fresh", objectPath: "/objects/uploads/late.jpg" } };
    beforeEach(() => { answer = undefined as never; answerWith = "/objects/uploads/late.jpg"; });
    afterEach(() => vi.unstubAllGlobals());

    it("is in the Overhype when it arrives while they are away", async () => {
      await leaveMidUpload();
      answer();
      await waitFor(() => expect(storedDraft()).toMatchObject({ source: late, aspectRatio: "square" }), S2);
    });

    // Codex, PR #2245, round 2: the photo chosen last is the one kept, whichever upload ends last.
    it("gives way to another dropped by one who came back, though it ends last", async () => {
      await leaveMidUpload();
      const first = answer;
      const { container, unmount } = renderWizard();
      await screen.findByText("Uploading…", {}, S2);
      answerWith = "/objects/uploads/second.jpg";
      answer = undefined as never;
      fireEvent.drop(container.querySelector('[data-spot="photo"]')!, { dataTransfer: { files: [new File(["y"], "g.jpg", { type: "image/jpeg" })] } });
      await waitFor(() => expect(answer).toBeTypeOf("function"), S2);
      for (const end of [answer, first]) { end(); await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); }
      unmount();
      expect(storedDraft().source).toEqual({ kind: "self-upload", image: { kind: "fresh", objectPath: "/objects/uploads/second.jpg" } });
    });

    it("gives way to a stored photo chosen since", async () => {
      await leaveMidUpload([{ objectPath: "/objects/uploads/kept.jpg", width: 900, height: 900, isLowRes: false, createdAt: "2026-12-01T00:00:00Z" }]);
      const { container, unmount } = renderWizard();
      await screen.findByText("Uploading…", {}, S2);
      fireEvent.click(screen.getByRole("button", { name: "My photos" }));
      await waitFor(() => expect(container.querySelector('button > img[src*="kept"]')).toBeTruthy(), S2);
      fireEvent.click(container.querySelector('button > img[src*="kept"]')!.parentElement!);
      answer();
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      unmount();
      expect(storedDraft().source).toEqual({ kind: "self-upload", image: { kind: "library", objectPath: "/objects/uploads/kept.jpg" } });
    });

    it("shows as uploading to one who comes back first, and becomes the photo", async () => {
      await leaveMidUpload();
      renderWizard();
      expect(await screen.findByText("Uploading…", {}, S2)).toBeTruthy();
      answer();
      await waitFor(() => expect(storedDraft().source).toEqual(late), S2);
      expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
    });
  });

  // PR #2327, round 6: a photo still arriving is the photo work's, never the AI Image's.
  it("a photo still uploading when they go to an AI Image arrives as their photo, and the AI Image keeps its own", async () => {
    let answer: (() => void) | undefined;
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (String(url).includes("/upload-overhype")) return new Promise((ok) => { answer = () => ok(new Response(JSON.stringify({ objectPath: "/objects/uploads/late.jpg", width: 900, height: 900, isLowRes: false, fileSizeBytes: 1 }))); });
      return Promise.resolve(new Response(JSON.stringify({ uploads: [], pictures: [], images: [], nextCursor: null })));
    }));
    try {
      const photo = renderWizard();
      fireEvent.click(await screen.findByRole("button", { name: "Upload new" }, S2));
      fireEvent.change(photo.container.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "f.jpg", { type: "image/jpeg" })] } });
      await waitFor(() => expect(answer).toBeTypeOf("function"), S2);
      photo.unmount();
      renderWizard({ picture: REX });
      await waitFor(() => expect(storedDraft("fact-42@7").source).toMatchObject({ kind: "ai-picture", aiImageId: 7 }), S2);
      answer!();
      await waitFor(() => expect(storedDraft().source).toMatchObject({ image: { objectPath: "/objects/uploads/late.jpg" } }), S2);
      expect(storedDraft("fact-42@7").source).toMatchObject({ kind: "ai-picture", aiImageId: 7 });
    } finally { vi.unstubAllGlobals(); }
  });

  it("comes back with every choice: shape, a friend not yet named, no watermark, Private and the open picker tab", async () => {
    const legendary = { ...VIEWER, tier: "legendary" as const, entitlements: { overhype_private_visibility: { allowed: true, limit: null }, remove_watermark: { allowed: true, limit: null } } };
    const first = renderWizard({ viewerContext: legendary, factText: PRONOUN_FACT });
    await screen.findByRole("heading", { name: /build your overhype/i }, S2);
    fireEvent.click(screen.getByTestId("aspect-square"));
    fireEvent.click(screen.getByTestId("caption-who-someone"));
    fireEvent.change(screen.getByTestId("caption-someone-pronouns"), { target: { value: "she/her" } });
    fireEvent.click(screen.getByTestId("watermark-checkbox-input"));
    fireEvent.click(screen.getByTestId("overhype-visibility-private"));
    fireEvent.click(screen.getByRole("button", { name: "Upload new" }));
    first.unmount();
    renderWizard({ viewerContext: legendary, factText: PRONOUN_FACT });
    await screen.findByRole("heading", { name: /build your overhype/i }, S2);
    expect(screen.getByTestId("aspect-square").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("caption-who-someone").getAttribute("aria-checked")).toBe("true");
    expect((screen.getByTestId("caption-someone-name") as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("caption-someone-pronouns") as HTMLSelectElement).value).toBe("she/her");
    expect((screen.getByTestId("watermark-checkbox-input") as HTMLInputElement).checked).toBe(false);
    expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Upload new" }).className).toContain("bg-background");
  });

  // Regression: the image builder shipped with no privacy control at all, so every Overhype
  // built here saved public no matter what the creator wanted — and there is
  // no way to change an Overhype's visibility after the fact.
  describe("visibility control on the image builder", () => {
    // The privacy lock is now the SERVER's resolved entitlement, not a tier the
    // client derived — that derivation is what PR #402 broke. So the fixture
    // supplies the entitlement the way the real payload does.
    async function openImageStep(tier: ViewerContext["tier"], canSetPrivate = tier === "legendary") {
      renderWizard({
        viewerContext: {
          ...VIEWER,
          tier,
          entitlements: { overhype_private_visibility: { allowed: canSetPrivate, limit: null } },
        },
      });
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);
    }

    it("lets a legendary creator choose private before saving", async () => {
      await openImageStep("legendary");
      const priv = screen.getByTestId("overhype-visibility-private");
      expect(priv.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(priv);
      expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("true");
    });

    it("shows a registered creator the upsell instead of letting them pick private", async () => {
      await openImageStep("registered");
      fireEvent.click(screen.getByTestId("overhype-visibility-private"));
      expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("false");
      expect(await screen.findByText(/go legendary to keep your overhypes private/i)).toBeTruthy();
    });

  });

  // The save leg of the visibility control: what the builder POSTs to
  // /api/overhypes for each choice, and where the browser lands afterwards.
  describe("saving from the image builder with a photo already chosen", () => {
    const PERMALINK = "/o/saved-overhype-77";
    let overhypeBodies: Array<Record<string, unknown>>;
    let uploads: Array<Record<string, unknown>>;

    beforeEach(() => {
      overhypeBodies = [];
      uploads = [];
      track.mockClear();
      window.history.pushState({}, "", "/");
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          let body: unknown = {};
          if (url.endsWith("/api/overhypes") && init?.method === "POST") {
            overhypeBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
            body = { overhypeId: 77, permalinkUrl: "/o/saved-overhype-77" };
          } else if (url.includes("/api/users/me/uploads")) {
            body = { uploads, uploadCount: uploads.length, maxUploads: 5, displayLimit: 5 };          } else if (url === "/api/member-pictures") {
            body = { pictures: [], credits: 0 };
          }
          return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) } as Response);
        }),
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      window.history.pushState({}, "", "/");
    });

    /** Seed the builder draft the way a returning creator's session holds it:
     *  image Overhype, an uploaded photo picked, name and pronouns filled in. */
    function openStep2WithPhoto(tier: ViewerContext["tier"], canSetPrivate: boolean, factText?: string) {
      keepDraft({ source: PHOTO });
      return renderWizard({
        ...(factText ? { factText } : {}),
        viewerContext: {
          ...VIEWER,
          tier,
          entitlements: { overhype_private_visibility: { allowed: canSetPrivate, limit: null } },
        },
      });
    }

    // PI-17: the member's own name is never on somebody else's picture, whatever the draft or the account says.
    it.each([
      ["who it was drawn as", { name: "Rex", pronouns: "he/him" }, "Rex", "he/him"],
      ["they/them where no pronouns were recorded", { name: "Rex", pronouns: null }, "Rex", "they/them"],
      ["the name without what a caption cannot carry", { name: "Rex \u{1F43E}", pronouns: "he/him" }, "Rex", "he/him"],
      ["the member, when it recorded nobody", null, "Alex", "they/them"],
      ["the member, when nothing of the name is left", { name: "\u{1F43E}", pronouns: "he/him" }, "Alex", "they/them"],
    ])("an AI Image is saved in its own shape, about %s, as the preview showed it", async (_what, caption, name, pronouns) => {
      keepDraft({ source: { kind: "ai-picture", aiImageId: 7, imageUrl: "/pic/7" }, aspectRatio: "square", captionWho: "someone", friendName: "Samantha", friendPronouns: "she/her" });
      renderWizard({ picture: { ...REX, caption }, factText: PRONOUN_FACT });
      const make = await screen.findByRole("button", { name: "Make my Overhype" }, S2) as HTMLButtonElement;
      await waitFor(() => expect(make.disabled).toBe(false), S2);
      expect(shown.props).toMatchObject({ name, pronouns, aspectRatio: "portrait" });
      fireEvent.click(make);
      await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
      expect(overhypeBodies[0]).toMatchObject({ imageSource: { type: "ai_picture", aiImageId: 7 }, aspectRatio: "portrait", name, pronouns });
    });

    it("an AI Image that has gone says so to its page, and saves nothing over the work on it", async () => {
      const plain = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (init?.method === "HEAD" ? { ok: false, status: 404 } as Response : plain(url, init))));
      saveDraft("overhype", "user-1", "fact-42@7", null, { source: { kind: "ai-picture", aiImageId: 7, imageUrl: "/pic/7" }, splitIndex: 2 });
      const onPictureGone = vi.fn();
      renderWizard({ picture: REX, onPictureGone });
      await waitFor(() => expect(onPictureGone).toHaveBeenCalled(), S2);
      expect(storedDraft("fact-42@7")).toMatchObject({ source: { aiImageId: 7 }, splitIndex: 2 });
    });

    // #724: the create request carries the visitor's name and pronouns, so it
    // goes only from a signed-in session; a selected photo is not proof of it.
    it("a selected-photo draft restored on a signed-out load sends nothing, and asks for sign-in", async () => {
      const { onSignedOut } = openStep2WithPhoto("unregistered", false);
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);
      const make = screen.getByRole("button", { name: "Make my Overhype" }) as HTMLButtonElement;
      expect(make.disabled).toBe(false);
      fireEvent.click(make);
      await waitFor(() => expect(onSignedOut).toHaveBeenCalled(), S2);
      expect(overhypeBodies).toHaveLength(0);
    });

    it("a builder whose session ends while it is open sends nothing on save", async () => {
      const { onSignedOut, rerender } = openStep2WithPhoto("registered", false);
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);
      rerender(
        <OverhypeBuilderWizard
          factId="fact-42"
          factText="{NAME} can teach a fish to fly."
          viewerContext={{ ...VIEWER, tier: "unregistered" }}
          onComplete={vi.fn()}
          onCancel={vi.fn()}
          onSignedOut={onSignedOut}
          drawable
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));
      await waitFor(() => expect(onSignedOut).toHaveBeenCalled(), S2);
      expect(overhypeBodies).toHaveLength(0);
    });

    it("saving with Private picked in the builder sends isPublic false and hands back the returned permalink", async () => {
      const { onComplete } = openStep2WithPhoto("legendary", true);
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);

      fireEvent.click(screen.getByTestId("overhype-visibility-private"));
      expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));

      await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
      expect(overhypeBodies[0]!.isPublic).toBe(false);
      await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1), S2);
      expect(onComplete).toHaveBeenCalledWith({ kind: "saved", overhypeId: "", permalinkUrl: PERMALINK });
      expect(track.mock.calls, "a made Overhype is counted once, with nothing about it").toEqual([["overhype_made"]]);
    });

    // #432: a private choice the account can no longer make (the entitlement
    // was revoked while the builder was open) must not leave a save the
    // server refuses. The control shows Public, and the save sends Public.
    it("a Private choice made before the entitlement was revoked shows Public and saves public", async () => {
      const { rerender, onComplete } = openStep2WithPhoto("legendary", true);
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);
      fireEvent.click(screen.getByTestId("overhype-visibility-private"));
      expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("true");

      rerender(
        <OverhypeBuilderWizard
          factId="fact-42"
          factText="{NAME} can teach a fish to fly."
          viewerContext={{ ...VIEWER, tier: "registered", entitlements: { overhype_private_visibility: { allowed: false, limit: null } } }}
          onComplete={onComplete}
          onCancel={vi.fn()}
          onSignedOut={vi.fn()}
          drawable
        />,
      );
      expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("false");
      expect(screen.getByTestId("overhype-visibility-public").getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));

      await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
      expect(overhypeBodies[0]!.isPublic).toBe(true);
      await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1), S2);
    });

    it("saving with the control left on Public posts isPublic true to /api/overhypes and hands back the returned permalink", async () => {
      const { onComplete } = openStep2WithPhoto("registered", false);
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);

      expect(screen.getByTestId("overhype-visibility-public").getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));

      await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
      expect(overhypeBodies[0]!.isPublic).toBe(true);
      await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1), S2);
      expect(onComplete).toHaveBeenCalledWith({ kind: "saved", overhypeId: "", permalinkUrl: PERMALINK });
    });

    it("saves the shape and the split on screen", async () => {
      openStep2WithPhoto("registered", false, "Firearms carry {NAME} for protection.");
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);
      fireEvent.click(screen.getByTestId("aspect-square"));
      fireEvent.click(screen.getByTestId("adjust-text-trigger"));
      const split = screen.getByRole("slider", { name: "Split position" });
      fireEvent.keyDown(split, { key: "Home" });
      fireEvent.keyDown(split, { key: "ArrowRight" });
      fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));
      await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
      expect(overhypeBodies[0]).toMatchObject({ aspectRatio: "square", textOptions: { topText: "Firearms carry", bottomText: "{NAME} for protection." } });
    });

    // Phase 17, increment 5: each offer is named for what is being made, and for the limit met.
    it("the watermark's lock offers Overhypes without it, and a save refused at the daily limit offers more Overhypes today", async () => {
      openStep2WithPhoto("registered", false);
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);
      fireEvent.click(screen.getByTestId("watermark-upgrade"));
      expect(within(await screen.findByTestId("unified-upgrade-modal")).getByRole("heading").textContent).toMatch(/Overhypes without the watermark/);
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      await waitFor(() => expect(screen.queryByTestId("unified-upgrade-modal")).toBeNull(), S2);

      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "daily_cap_reached", code: "daily_cap_reached", limit: 30 }), { status: 429 })));
      fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));
      const offer = await screen.findByTestId("limit-offer-overhype-limit", {}, S2);
      expect(offer.textContent).toContain("200 Overhypes a day");
      fireEvent.click(within(offer).getByTestId("limit-offer-cta"));
      expect(within(await screen.findByTestId("unified-upgrade-modal")).getByRole("heading").textContent).toMatch(/save more Overhypes today/);
    });

    // Launch Phase 6, increment 3 (Q15: "just like with the AI Image"): the
    // caption's name is the account's by default, or someone else's.
    describe("whose name the caption carries", () => {
      it("a signed-in builder opens on Me, and saves the account's name and pronouns", async () => {
        openStep2WithPhoto("registered", false);
        await screen.findByRole("heading", { name: /build your overhype/i }, S2);
        expect(screen.getByTestId("caption-who-me").getAttribute("aria-checked")).toBe("true");
        expect(screen.queryByTestId("caption-someone")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));
        await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
        expect(overhypeBodies[0]).toMatchObject({ name: "Alex", pronouns: "they/them" });
      });

      it("Someone Else asks for their name before the Overhype can be made, then saves that name and pronouns", async () => {
        openStep2WithPhoto("registered", false, PRONOUN_FACT);
        await screen.findByRole("heading", { name: /build your overhype/i }, S2);
        fireEvent.click(screen.getByTestId("caption-who-someone"));
        const make = screen.getByRole("button", { name: "Make my Overhype" }) as HTMLButtonElement;
        expect(make.disabled).toBe(true);
        expect(screen.getByTestId("caption-someone-needed").textContent).toMatch(/give their name/i);
        fireEvent.change(screen.getByTestId("caption-someone-name"), { target: { value: "Sam" } });
        fireEvent.change(screen.getByTestId("caption-someone-pronouns"), { target: { value: "she/her" } });
        expect(make.disabled).toBe(false);
        await waitFor(() => expect(storedDraft()).toMatchObject({ captionWho: "someone", friendName: "Sam", friendPronouns: "she/her" }), S2);
        fireEvent.click(make);
        await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
        expect(overhypeBodies[0]).toMatchObject({ name: "Sam", pronouns: "she/her" });
        // Only the Overhype carries it: no request touches the account.
        const calls = (fetch as unknown as { mock: { calls: Array<[RequestInfo | URL, RequestInit?]> } }).mock.calls;
        expect(calls.filter(([u, i]) => /\/api\/(users\/me|auth)/.test(String(u)) && i?.method && i.method !== "GET")).toEqual([]);
      });

      it("switching back to Me restores the account's name, and Someone Else keeps what was typed", async () => {
        openStep2WithPhoto("registered", false);
        await screen.findByRole("heading", { name: /build your overhype/i }, S2);
        fireEvent.click(screen.getByTestId("caption-who-someone"));
        fireEvent.change(screen.getByTestId("caption-someone-name"), { target: { value: "Sam" } });
        fireEvent.click(screen.getByTestId("caption-who-me"));
        await waitFor(() => expect(storedDraft().captionWho).toBe("me"), S2);
        fireEvent.click(screen.getByTestId("caption-who-someone"));
        expect((screen.getByTestId("caption-someone-name") as HTMLInputElement).value).toBe("Sam");
      });

      it("a draft whose caption names someone else reopens on Someone Else with that name; pronouns it carries are kept and saved though the fact never asks for them", async () => {
        keepDraft({ source: PHOTO, captionWho: "someone", friendName: "Sam", friendPronouns: "she/her" });
        renderWizard({ viewerContext: { ...VIEWER, tier: "registered" } });
        await screen.findByRole("heading", { name: /build your overhype/i }, S2);
        expect(screen.getByTestId("caption-who-someone").getAttribute("aria-checked")).toBe("true");
        expect((screen.getByTestId("caption-someone-name") as HTMLInputElement).value).toBe("Sam");
        expect(screen.queryByTestId("caption-someone-pronouns")).toBeNull();
        expect(storedDraft().friendPronouns).toBe("she/her");
        fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));
        await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
        expect(overhypeBodies[0]).toMatchObject({ name: "Sam", pronouns: "she/her" });
      });

      it("a signed-out builder offers no choice", async () => {
        renderWizard({ viewerContext: { ...VIEWER, tier: "unregistered" } });
        await screen.findByRole("heading", { name: /build your overhype/i }, S2);
        expect(screen.queryByTestId("caption-who")).toBeNull();
      });
    });

    it("closing the upgrade modal leaves Public selected and the in-progress Overhype intact, and saving it then sends Public", async () => {
      const { onComplete } = openStep2WithPhoto("registered", false);
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);

      fireEvent.click(screen.getByTestId("overhype-visibility-private"));
      expect(await screen.findByTestId("unified-upgrade-modal")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      await waitFor(() => expect(screen.queryByTestId("unified-upgrade-modal")).toBeNull(), S2);

      // Public is still the selection; Private never took.
      expect(screen.getByTestId("overhype-visibility-public").getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("false");
      // The Overhype in progress is intact: still in the builder, photo still chosen
      // (Make my Overhype enabled), and its draft is still held.
      expect(screen.getByRole("heading", { name: /build your overhype/i })).toBeTruthy();
      expect((screen.getByRole("button", { name: "Make my Overhype" }) as HTMLButtonElement).disabled).toBe(false);
      const draft = storedDraft();
      expect(draft.source).toEqual({ kind: "self-upload", image: { kind: "library", objectPath: "/objects/uploads/777.jpg" } });
      expect(draft.captionWho).toBe("me");
      expect(draft.isPublic).toBe(true);
      expect(onComplete).not.toHaveBeenCalled();
      expect(overhypeBodies).toHaveLength(0);

      // Saving that same draft after the upsell is dismissed still sends Public.
      fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));
      await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
      expect(overhypeBodies[0]!.isPublic).toBe(true);
      await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1), S2);
    });

    it("built with no draft: the library's first photo auto-picked, saved as an upload, public, handing back the permalink", async () => {
      uploads = [{
        objectPath: "/objects/uploads/555.jpg",
        width: 1200,
        height: 800,
        isLowRes: false,
        fileSizeBytes: 1000,
        createdAt: "2026-01-01T00:00:00Z",
        transform: null,
        sourceObjectPath: null,
        factId: null,
        transformParamsHash: null,
        isProfile: false,
      }];
      const { onComplete } = renderWizard({
        viewerContext: {
          ...VIEWER,
          entitlements: { overhype_private_visibility: { allowed: false, limit: null } },
        },
      });
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);
      // The picker's own pick can be made at once, and is not unfinished work by itself.
      await waitFor(() => expect((screen.getByRole("button", { name: "Make my Overhype" }) as HTMLButtonElement).disabled).toBe(false), S2);
      expect(storedDraft()).toEqual({});

      fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));
      await waitFor(() => expect(overhypeBodies).toHaveLength(1), S2);
      expect(overhypeBodies[0]!.imageSource).toEqual({ type: "upload", uploadKey: "/objects/uploads/555.jpg" });
      expect(overhypeBodies[0]!.isPublic).toBe(true);
      await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1), S2);
      expect(onComplete).toHaveBeenCalledWith({ kind: "saved", overhypeId: "", permalinkUrl: PERMALINK });
    });

    it("an Overhype changed while it is being saved keeps the changes; the one it was opened from goes only if it is as it was sent", async () => {
      for (const theirs of ["own", "another tab's", "another tab's, changed since"]) {
        localStorage.clear(); sessionStorage.clear(); overhypeBodies = [];
        window.history.pushState({}, "", "/");
        let answer!: () => void;
        const plain = fetch;
        const id = keepDraft({ source: PHOTO })!;
        if (theirs !== "own") sessionStorage.clear();
        vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { if (init?.method === "POST") await new Promise<void>((done) => { answer = done; }); return plain(url, init); }));
        const { unmount, onComplete } = renderWizard({ viewerContext: VIEWER });
        const button = await screen.findByRole("button", { name: "Make my Overhype" }, S2) as HTMLButtonElement;
        await waitFor(() => expect(button.disabled).toBe(false), S2);
        fireEvent.click(button);
        await waitFor(() => expect(answer).toBeTruthy(), S2);
        if (theirs.endsWith("since")) saveDraft("overhype", "user-1", "fact-42", id, { source: PHOTO, aspectRatio: "portrait" });
        else fireEvent.click(screen.getByTestId("aspect-square"));
        await waitFor(() => expect(storedDraft().aspectRatio, theirs).toBe(theirs.endsWith("since") ? "portrait" : "square"), S2);
        await act(async () => answer());
        await waitFor(() => expect(onComplete, theirs).toHaveBeenCalledTimes(1), S2);
        const left = Object.entries(localStorage).filter(([k]) => k.startsWith("overhype.making.draft")).map(([, v]) => JSON.parse(v as string).data.aspectRatio);
        expect(left, theirs).toEqual([theirs.endsWith("since") ? "portrait" : "square"]);
        unmount();
        vi.stubGlobal("fetch", plain);
      }
    });

    it("a background that has gone is asked for on every visit, and none is picked", async () => {
      uploads = [{ objectPath: "/objects/uploads/555.jpg", width: 1200, height: 800, isLowRes: false, fileSizeBytes: 1000, createdAt: "2026-01-01T00:00:00Z", transform: null, sourceObjectPath: null, factId: null, transformParamsHash: null, isProfile: false }];
      const plain = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (init?.method === "HEAD" ? { ok: false, status: 404 } as Response : plain(url, init))));
      keepDraft({ source: PHOTO, aspectRatio: "square" });
      for (const visit of ["first", "second"]) {
        const { unmount } = renderWizard({ viewerContext: VIEWER });
        await waitFor(() => expect(storedDraft(), visit).toMatchObject({ sourceGone: true, aspectRatio: "square" }), S2);
        await waitFor(() => expect(document.querySelector('img[src*="555.jpg"]')).toBeTruthy(), S2);
        await new Promise((done) => setTimeout(done, 100));
        expect(storedDraft().source, visit).toBeUndefined();
        expect((screen.getByRole("button", { name: "Make my Overhype" }) as HTMLButtonElement).disabled).toBe(true);
        unmount();
      }
      renderWizard({ viewerContext: VIEWER });
      fireEvent.click((await waitFor(() => document.querySelector('img[src*="555.jpg"]')!.closest("button")!, S2)));
      await waitFor(() => expect(storedDraft().source).toMatchObject({ image: { objectPath: "/objects/uploads/555.jpg" } }), S2);
    });

    // PI-28: the drawing form's photo is asked for again when it can no longer be used, whether that is seen on arrival or at the save.
    it.each(["gone on arrival", "refused at the save"])("a photo brought from the drawing form, %s: asked for again, none picked, the person and layout kept", async (when) => {
      uploads = [{ objectPath: "/objects/uploads/555.jpg", width: 1200, height: 800, isLowRes: false, fileSizeBytes: 1000, createdAt: "2026-01-01T00:00:00Z", transform: null, sourceObjectPath: null, factId: null, transformParamsHash: null, isProfile: false }];
      const plain = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "HEAD" && when === "gone on arrival") return { ok: false, status: 404 } as Response;
        if (url.endsWith("/api/overhypes") && init?.method === "POST") return new Response(JSON.stringify({ error: "friend_photo_closed", code: "friend_photo_closed" }), { status: 410 });
        return plain(url, init);
      }));
      window.history.replaceState(takingAlong("user-1", "fact-42", { source: { kind: "self-upload", image: { kind: "fresh", objectPath: "/objects/uploads/friend.jpg" } }, photoTab: "library", aspectRatio: "square", captionWho: "someone", friendName: "Sam", friendPronouns: "she/her" }), "", "/");
      const { onComplete } = renderWizard({ viewerContext: VIEWER });
      const make = () => screen.getByRole("button", { name: "Make my Overhype" }) as HTMLButtonElement;
      if (when === "refused at the save") {
        await waitFor(() => expect(make().disabled).toBe(false), S2);
        fireEvent.click(make());
        await screen.findByText(/That photo of them has been deleted/, undefined, S2);
      }
      await waitFor(() => expect(document.querySelector('img[src*="555.jpg"]')).toBeTruthy(), S2);
      await waitFor(() => expect(storedDraft()).toMatchObject({ sourceGone: true, aspectRatio: "square", captionWho: "someone", friendName: "Sam", friendPronouns: "she/her" }), S2);
      await new Promise((done) => setTimeout(done, 100));
      expect(storedDraft().source).toBeUndefined();
      expect(make().disabled).toBe(true);
      expect(onComplete).not.toHaveBeenCalled();
    });

    it("a save refused for its photo leaves alone the photo chosen since, which the next save uses", async () => {
      uploads = [{ objectPath: "/objects/uploads/555.jpg", width: 1200, height: 800, isLowRes: false, fileSizeBytes: 1000, createdAt: "2026-01-01T00:00:00Z", transform: null, sourceObjectPath: null, factId: null, transformParamsHash: null, isProfile: false }];
      const plain = fetch;
      const sent: string[] = [];
      let refuse = () => {};
      vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        if (!url.endsWith("/api/overhypes") || init?.method !== "POST") return plain(url, init);
        sent.push(String(init.body));
        if (sent.length > 1) return plain(url, init);
        await new Promise<void>((done) => { refuse = done; });
        return new Response(JSON.stringify({ error: "friend_photo_closed", code: "friend_photo_closed" }), { status: 410 });
      }));
      window.history.replaceState(takingAlong("user-1", "fact-42", { source: { kind: "self-upload", image: { kind: "fresh", objectPath: "/objects/uploads/friend.jpg" } }, photoTab: "library", aspectRatio: "square", captionWho: "someone", friendName: "Sam", friendPronouns: "she/her" }), "", "/");
      const { onComplete } = renderWizard({ viewerContext: VIEWER });
      const make = () => screen.getByRole("button", { name: "Make my Overhype" }) as HTMLButtonElement;
      await waitFor(() => expect(make().disabled).toBe(false), S2);
      fireEvent.click(make());
      await waitFor(() => expect(sent).toHaveLength(1), S2);
      fireEvent.click(await waitFor(() => document.querySelector('img[src*="555.jpg"]')!.closest("button")!, S2));
      await waitFor(() => expect(storedDraft().source).toMatchObject({ image: { objectPath: "/objects/uploads/555.jpg" } }), S2);
      await act(async () => refuse());
      await screen.findByText(/the photo you had before can't be used/, undefined, S2);
      expect(storedDraft()).toMatchObject({ source: { image: { objectPath: "/objects/uploads/555.jpg" } }, friendName: "Sam" });
      expect(storedDraft().sourceGone).toBeFalsy();
      await waitFor(() => expect(make().disabled).toBe(false), S2);
      fireEvent.click(make());
      await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1), S2);
      expect(sent[1]).toContain("555.jpg");
      expect(sent[1]).not.toContain("friend.jpg");
    });

    it("a made Overhype does not come back, and another unfinished on the same fact does", async () => {
      const other = keepDraft({ source: PHOTO, aspectRatio: "portrait" });
      window.sessionStorage.clear();
      const { onComplete } = openStep2WithPhoto("registered", false);
      await screen.findByRole("heading", { name: /build your overhype/i }, S2);
      fireEvent.click(screen.getByRole("button", { name: "Make my Overhype" }));
      await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1), S2);
      expect(storedDraft().aspectRatio).toBe("portrait");
      finishDraft("overhype", "user-1", "fact-42", other);
      expect(storedDraft()).toEqual({});
    });
  });
});
