/**
 * The Overhype and AI Image share dialog, on the one set of share options
 * (launch Phase 6, increment 2): the eight ways, the share sheet only where
 * the browser has one, the record written at hand-off for a member and never
 * for a signed-out visitor, the record never in the share's way, and every
 * browser API called inside the tap (#854).
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";

// vi.mock factories are hoisted above all imports, so any spies they
// reference must be created via vi.hoisted (which is also hoisted).
const { toastSpy, trackSpy } = vi.hoisted(() => ({
  toastSpy: vi.fn(),
  trackSpy: vi.fn(),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastSpy }),
}));
vi.mock("@/lib/analytics", () => ({
  track: trackSpy,
}));
let signedIn = true;
vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({ isAuthenticated: signedIn }),
}));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OverhypeShareModal } from "@/components/share/OverhypeShareModal";

// ── Test fixtures ─────────────────────────────────────────────────────────
const SLUG = "abc123";
const FALLBACK = "https://example.test/o/abc123";
/** The link a share hands out: the permalink with the share marker (launch Phase 13, increment 1). */
const SHARED = `${FALLBACK}?s=1`;

// ── navigator mocking helpers ─────────────────────────────────────────────
function withWebShare(impl: (data: ShareData) => Promise<void>) {
  Object.defineProperty(navigator, "share", { value: impl, configurable: true, writable: true });
}
function withoutWebShare() {
  // jsdom doesn't ship navigator.share; the property is non-optional in TS
  // lib.dom but missing at runtime. Setting to undefined matches what the
  // runtime check (`typeof navigator.share === "function"`) expects.
  Object.defineProperty(navigator, "share", { value: undefined, configurable: true, writable: true });
}

let originalClipboard: Clipboard | undefined;
function withClipboard(impl: (text: string) => Promise<void>) {
  originalClipboard = navigator.clipboard;
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: impl },
    configurable: true,
    writable: true,
  });
}
function restoreClipboard() {
  if (originalClipboard !== undefined) {
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
      writable: true,
    });
  }
}

// ── fetch mock ────────────────────────────────────────────────────────────
let fetchSpy: ReturnType<typeof vi.fn>;
const PUBLIC_ITEM = { isPublic: true, imageUrl: `/api/overhypes/${SLUG}/image` };
let item: () => unknown = () => PUBLIC_ITEM;
function mockFetch(handler: (url: string, init?: RequestInit) => unknown) {
  fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    // The item itself, read afresh each time the window opens.
    const asked = /^\/api\/(overhypes|ai-images)\/[^/]+$/.test(url);
    const result = asked ? item() : await handler(url, init);
    if (result instanceof Response) return result;
    return new Response(JSON.stringify(result ?? {}), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchSpy);
}

beforeEach(() => {
  toastSpy.mockReset();
  trackSpy.mockReset();
  signedIn = true;
  item = () => PUBLIC_ITEM;
});

const POPUP = "width=600,height=480,noopener,noreferrer";
function intentBodies(): Array<{ kind: string; id: string; platform: string }> {
  return fetchSpy.mock.calls
    .filter(([u]) => u === "/api/share-intents")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  withoutWebShare();
  restoreClipboard();
});

// ── Helpers ───────────────────────────────────────────────────────────────
async function renderOpen(props: Partial<React.ComponentProps<typeof OverhypeShareModal>> = {}) {
  const onClose = vi.fn();
  const utils = render(
    <OverhypeShareModal
      open
      onClose={onClose}
      slug={SLUG}
      fallbackPermalink={FALLBACK}
      {...props}
    />,
    { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> },
  );
  // The Web-Share-support probe and the open-time share-copy fetch run in
  // effects — let both settle before assertions.
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { ...utils, onClose };
}

// ── Tests ─────────────────────────────────────────────────────────────────

/** What is offered, in the order it is drawn; the email box counts as one. */
const offered = () => [...screen.getByTestId("share-options").querySelectorAll("[data-testid^=share-modal-]")].map((el) => el.getAttribute("data-testid")!.replace("share-modal-", ""));
const COMPUTER = ["copy-link", "twitter", "whatsapp", "facebook", "linkedin", "telegram", "email", "download"];

describe("OverhypeShareModal — the ways to share", () => {
  it("a computer whose browser has a share sheet gets the list, then More options", async () => {
    withWebShare(async () => undefined);
    mockFetch(() => ({}));
    await renderOpen();
    expect(offered()).toEqual([...COMPUTER, "more"]);
  });

  it("one whose browser has none gets the list alone", async () => {
    withoutWebShare();
    mockFetch(() => ({}));
    await renderOpen();
    expect(offered()).toEqual(COMPUTER);
  });
});

describe("OverhypeShareModal — whether it may still be shared", () => {
  it("while that is asked, the window is on its first choice, which does nothing yet; never in the email box, which brings up a phone's keyboard", async () => {
    const shareSpy = vi.fn(async () => undefined);
    withWebShare(shareSpy);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)");
    mockFetch(() => ({}));
    item = () => new Promise(() => undefined);
    await renderOpen();
    const first = screen.getByTestId("share-modal-web-share");
    expect(document.activeElement).toBe(first);
    fireEvent.click(first);
    expect(shareSpy).not.toHaveBeenCalled();
  });

  it("an item that has gone says so and closes", async () => {
    mockFetch(() => ({}));
    item = () => new Response("{}", { status: 410 });
    const { onClose } = await renderOpen();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect((toastSpy.mock.calls[0]?.[0] as { title?: string }).title).toBe("This Overhype isn't here any more");
  });

  it("a check that fails offers nothing to share until it is tried again", async () => {
    mockFetch(() => ({}));
    item = () => new Response("", { status: 503 });
    const { onClose } = await renderOpen();
    expect(screen.queryByTestId("share-options")).toBeNull();
    item = () => PUBLIC_ITEM;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByTestId("share-modal-copy-link").getAttribute("aria-disabled")).toBe("false"));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("OverhypeShareModal — each site's window, and its record", () => {
  const SITES: Array<[string, RegExp]> = [
    ["facebook", /^https:\/\/www\.facebook\.com\/sharer\/sharer\.php\?u=/],
    ["whatsapp", /^https:\/\/wa\.me\/\?text=/],
    ["telegram", /^https:\/\/t\.me\/share\/url\?url=/],
    ["linkedin", /^https:\/\/www\.linkedin\.com\/sharing\/share-offsite\/\?url=/],
  ];
  for (const [site, address] of SITES) {
    it(`${site} opens in the tap with the permalink, and a member's share is recorded`, async () => {
      const openSpy = vi.fn();
      vi.stubGlobal("open", openSpy);
      mockFetch(() => ({}));
      await renderOpen();
      fireEvent.click(screen.getByTestId(`share-modal-${site}`));
      expect(openSpy).toHaveBeenCalledTimes(1);
      const [url, target, features] = openSpy.mock.calls[0]!;
      expect(String(url)).toMatch(address);
      expect(String(url)).toContain(encodeURIComponent(FALLBACK));
      expect([target, features]).toEqual(["_blank", POPUP]);
      expect(intentBodies()).toEqual([{ kind: "overhype", id: SLUG, platform: site }]);
      expect(trackSpy).toHaveBeenCalledWith("share", { platform: site });
    });
  }

  it("records nothing for a signed-out visitor, who may still share (Q9, Q13)", async () => {
    signedIn = false;
    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    mockFetch(() => ({}));
    await renderOpen({ kind: "ai_image" });
    fireEvent.click(screen.getByTestId("share-modal-whatsapp"));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(intentBodies()).toEqual([]);
  });

  it("names an AI Image as an AI Image", async () => {
    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    mockFetch(() => ({}));
    await renderOpen({ kind: "ai_image" });
    fireEvent.click(screen.getByTestId("share-modal-telegram"));
    expect(intentBodies()).toEqual([{ kind: "ai_image", id: SLUG, platform: "telegram" }]);
  });
});

describe("OverhypeShareModal — email goes through the invite route", () => {
  it("sends the permalink with no recipient name, and records the share once it is accepted", async () => {
    mockFetch((url) => (url === "/api/share/invite" ? { success: true } : {}));
    await renderOpen();
    fireEvent.change(screen.getByLabelText(/their email address/i), { target: { value: "pat@example.com" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /send overhype/i }));
    });
    await waitFor(() => expect(intentBodies()).toEqual([{ kind: "overhype", id: SLUG, platform: "email" }]));
    const [, init] = fetchSpy.mock.calls.find(([u]) => u === "/api/share/invite")!;
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ recipientEmail: "pat@example.com", shareUrl: SHARED });
  });

  it("records nothing when the invite is refused", async () => {
    mockFetch((url) => (url === "/api/share/invite" ? new Response(JSON.stringify({ error: "no" }), { status: 400 }) : {}));
    await renderOpen();
    fireEvent.change(screen.getByLabelText(/their email address/i), { target: { value: "pat@example.com" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /send overhype/i }));
    });
    await waitFor(() => expect(toastSpy).toHaveBeenCalled());
    expect(intentBodies()).toEqual([]);
  });
});

describe("OverhypeShareModal — Web Share button", () => {
  it("invokes navigator.share with server-provided copy and logs intent", async () => {
    const shareSpy = vi.fn(async () => undefined);
    withWebShare(shareSpy);
    mockFetch((url) => {
      if (url.includes("/api/share-copy/")) {
        return { platform: "web_share", url: FALLBACK, title: "Raena on overhype.me", text: "did a thing" };
      }
      return {}; // intent-log POST
    });

    const { onClose } = await renderOpen();
    await act(async () => {
      fireEvent.click(screen.getByTestId("share-modal-more"));
    });
    await waitFor(() => expect(shareSpy).toHaveBeenCalled());

    expect(shareSpy).toHaveBeenCalledWith({
      title: "Raena on overhype.me",
      text: "did a thing",
      url: SHARED,
    });
    expect(trackSpy).toHaveBeenCalledWith("share", { platform: "web_share" });
    expect(onClose).toHaveBeenCalled();
    // The intent POST is fire-and-forget; assert one was issued, naming the Overhype.
    expect(intentBodies()).toEqual([{ kind: "overhype", id: SLUG, platform: "web_share" }]);
  });

  it.each([["dismisses the share sheet", "AbortError"], ["taps again while a sheet is still open", "InvalidStateError"]])("is silent when the user %s", async (_what, name) => {
    const abort = Object.assign(new Error("not shared"), { name });
    withWebShare(async () => { throw abort; });
    mockFetch(() => ({}));

    await renderOpen();
    await act(async () => {
      fireEvent.click(screen.getByTestId("share-modal-more"));
    });
    await waitFor(() => expect(toastSpy).not.toHaveBeenCalled());
    expect(intentBodies()).toEqual([]);
  });

  it("falls back to a generic toast on non-Abort errors", async () => {
    withWebShare(async () => { throw new Error("permission denied"); });
    mockFetch(() => ({}));

    await renderOpen();
    await act(async () => {
      fireEvent.click(screen.getByTestId("share-modal-more"));
    });
    await waitFor(() => expect(toastSpy).toHaveBeenCalled());
    const payload = toastSpy.mock.calls[0]?.[0] as { variant?: string };
    expect(payload?.variant).toBe("destructive");
  });
});

describe("OverhypeShareModal — Twitter button", () => {
  it("opens the server-built intent URL in a new tab and logs intent", async () => {
    withWebShare(async () => undefined);
    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);

    const intentUrl = `https://twitter.com/intent/tweet?text=hi&url=${encodeURIComponent(FALLBACK)}&hashtags=overhype`;
    mockFetch((url) => {
      if (url.includes("/api/share-copy/")) {
        return { platform: "twitter", url: FALLBACK, text: "hi", hashtags: ["ai_image"], intentUrl };
      }
      return {};
    });

    await renderOpen();
    await act(async () => {
      fireEvent.click(screen.getByTestId("share-modal-twitter"));
    });
    await waitFor(() => expect(openSpy).toHaveBeenCalled());

    expect(openSpy).toHaveBeenCalledWith(intentUrl, "_blank", POPUP);
    expect(trackSpy).toHaveBeenCalledWith("share", { platform: "twitter" });
    expect(intentBodies()).toEqual([{ kind: "overhype", id: SLUG, platform: "twitter" }]);
  });

  it("falls back to a minimal Twitter intent URL when the server fetch fails", async () => {
    withWebShare(async () => undefined);
    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);

    mockFetch((url) => {
      if (url.includes("/api/share-copy/")) {
        return new Response("server error", { status: 500 });
      }
      return {};
    });

    await renderOpen();
    await act(async () => {
      fireEvent.click(screen.getByTestId("share-modal-twitter"));
    });
    await waitFor(() => expect(openSpy).toHaveBeenCalled());

    const calledUrl = openSpy.mock.calls[0]?.[0] as string;
    expect(calledUrl).toContain("https://twitter.com/intent/tweet");
    expect(calledUrl).toContain(encodeURIComponent(FALLBACK));
  });
});

describe("OverhypeShareModal — Copy Link button", () => {
  it("writes the permalink to clipboard and shows a toast", async () => {
    withWebShare(async () => undefined);
    const writeSpy = vi.fn(async () => undefined);
    withClipboard(writeSpy);
    mockFetch((url) => {
      if (url.includes("/api/share-copy/")) {
        return { platform: "copy_link", url: FALLBACK };
      }
      return {};
    });

    await renderOpen();
    await act(async () => {
      fireEvent.click(screen.getByTestId("share-modal-copy-link"));
    });
    await waitFor(() => expect(writeSpy).toHaveBeenCalledWith(SHARED));

    expect(toastSpy).toHaveBeenCalled();
    const payload = toastSpy.mock.calls[0]?.[0] as { title?: string };
    expect(payload?.title).toMatch(/copied/i);
    expect(trackSpy).toHaveBeenCalledWith("share", { platform: "copy_link" });
    expect(intentBodies()).toEqual([{ kind: "overhype", id: SLUG, platform: "copy_link" }]);
  });

  it("records nothing when the copy fails", async () => {
    withClipboard(async () => { throw new Error("denied"); });
    mockFetch(() => ({}));
    await renderOpen();
    await act(async () => {
      fireEvent.click(screen.getByTestId("share-modal-copy-link"));
    });
    await waitFor(() => expect(toastSpy).toHaveBeenCalled());
    expect(intentBodies()).toEqual([]);
  });

  it("without the Clipboard API, a copy the browser refuses says so and records nothing (PR #1846 round 1)", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true, writable: true });
    const exec = vi.fn(() => false);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true, writable: true });
    mockFetch(() => ({}));
    await renderOpen();
    await act(async () => {
      fireEvent.click(screen.getByTestId("share-modal-copy-link"));
    });
    expect(exec).toHaveBeenCalledWith("copy");
    await waitFor(() => expect(toastSpy).toHaveBeenCalled());
    expect((toastSpy.mock.calls[0]?.[0] as { title?: string }).title).toMatch(/Couldn't copy/);
    expect(intentBodies()).toEqual([]);
  });
});

describe("OverhypeShareModal — fire-and-forget intent logging", () => {
  it("does NOT block the share action when /api/share-intents fails", async () => {
    const shareSpy = vi.fn(async () => undefined);
    withWebShare(shareSpy);
    mockFetch((url) => {
      if (url === "/api/share-intents") {
        return new Response("server down", { status: 500 });
      }
      if (url.includes("/api/share-copy/")) {
        return { platform: "web_share", url: FALLBACK, title: "x", text: "y" };
      }
      return {};
    });

    const { onClose } = await renderOpen();
    await act(async () => {
      fireEvent.click(screen.getByTestId("share-modal-more"));
    });
    // The Web Share invocation must still happen and the modal must still close.
    await waitFor(() => expect(shareSpy).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
  });
});

// ── #854: the browser API is called inside the tap ────────────────────────
// Browsers allow share, window.open and the clipboard only during a tap's user
// activation. These tests model a browser that enforces it strictly: the call
// must happen synchronously inside the click, before any await, and a copy
// request still in flight must not delay it.
describe("OverhypeShareModal — calls the browser API inside the tap (#854)", () => {
  function neverResolvingCopy() {
    mockFetch((url) => (url.includes("/api/share-copy/") ? new Promise(() => {}) : {}));
  }

  it("Share calls navigator.share synchronously in the tap, with the copy loaded when the sheet opened", async () => {
    const shareSpy = vi.fn(async () => undefined);
    withWebShare(shareSpy);
    mockFetch((url) =>
      url.includes("/api/share-copy/") && url.endsWith("/web_share")
        ? { platform: "web_share", url: FALLBACK, title: "Raena on overhype.me", text: "did a thing" }
        : {},
    );
    await renderOpen();
    const fetchesBefore = fetchSpy.mock.calls.filter(([u]) => String(u).includes("/api/share-copy/")).length;
    fireEvent.click(screen.getByTestId("share-modal-more"));
    expect(shareSpy).toHaveBeenCalledWith({ title: "Raena on overhype.me", text: "did a thing", url: SHARED });
    const fetchesAfter = fetchSpy.mock.calls.filter(([u]) => String(u).includes("/api/share-copy/")).length;
    expect(fetchesAfter).toBe(fetchesBefore);
  });

  it("Share still opens at once with the fallback copy while the copy request is slow", async () => {
    const shareSpy = vi.fn(async () => undefined);
    withWebShare(shareSpy);
    neverResolvingCopy();
    await renderOpen();
    fireEvent.click(screen.getByTestId("share-modal-more"));
    expect(shareSpy).toHaveBeenCalledWith({ title: "overhype.me", text: "Where legends are made up.", url: SHARED });
  });

  it("Twitter / X opens its window synchronously in the tap while the copy request is slow", async () => {
    withWebShare(async () => undefined);
    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    neverResolvingCopy();
    await renderOpen();
    fireEvent.click(screen.getByTestId("share-modal-twitter"));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(String(openSpy.mock.calls[0]?.[0])).toContain(encodeURIComponent(FALLBACK));
  });

  it("Copy Link writes to the clipboard synchronously in the tap while the copy request is slow", async () => {
    withWebShare(async () => undefined);
    const writeSpy = vi.fn(async () => undefined);
    withClipboard(writeSpy);
    neverResolvingCopy();
    await renderOpen();
    fireEvent.click(screen.getByTestId("share-modal-copy-link"));
    expect(writeSpy).toHaveBeenCalledWith(SHARED);
  });
});
