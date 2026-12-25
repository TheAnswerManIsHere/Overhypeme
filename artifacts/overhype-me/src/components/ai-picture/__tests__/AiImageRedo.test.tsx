// Phase 17, plan 2, increment 3 (C7 and D): the owner's monthly redo on an
// AI Image's page, and the way to report a broken picture. Whether a picture
// can be returned is the server's rule; these show the page says what it said,
// keeps one request id across a retry, and never claims a return that failed.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ImageCard } from "@/components/ui/ImageCard";
import { messageFrom } from "@/pages/Support";
import { redoStatusLine } from "@/components/SubscriptionPanel";

const { returnAiImageForRedo, toast } = vi.hoisted(() => ({ returnAiImageForRedo: vi.fn(), toast: vi.fn() }));
vi.mock("../pictureApi", async (orig) => {
  const actual = await orig<typeof import("../pictureApi")>();
  return { ...actual, returnAiImageForRedo: (...args: unknown[]) => returnAiImageForRedo(...args) };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }), toast }));

import { AiImageRedo, redoLocked, redoUnavailableLine, brokenPictureHref, REDO_ALREADY_RECORDED, REDO_UNCONFIRMED } from "../AiImageRedo";
import { RedoRefusedError } from "../pictureApi";

const NEXT = "2027-01-14T00:00:00.000Z";
const eligible = { eligible: true, reason: null, legendary: true, available: true, nextAt: NEXT } as const;

function renderRedo(redo: Parameters<typeof AiImageRedo>[0]["redo"], openOnLoad = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AiImageRedo slug="abc123" redo={redo} openOnLoad={openOnLoad} /></QueryClientProvider>);
}

beforeEach(() => { returnAiImageForRedo.mockReset(); toast.mockReset(); });

describe("the words when a redo can't be used", () => {
  it("names the date of the next one when this month's is used", () => {
    expect(redoUnavailableLine("used", NEXT)).toMatch(/^You've used this month's redo\. Your next one arrives on .+\.$/);
  });
  it("explains a picture made before this membership month", () => {
    expect(redoUnavailableLine("before_month", NEXT)).toContain("made before your current membership month");
  });
  it("offers Legendary to a member who isn't", () => {
    expect(redoUnavailableLine("not_legendary", null)).toContain("Legendary members can return one AI Image each membership month");
  });
  it("says nothing for a reason the page answers otherwise", () => {
    expect(redoUnavailableLine("suspended", null)).toBeNull();
    expect(redoUnavailableLine(null, null)).toBeNull();
  });
});

describe("the redo control", () => {
  it("offers Return for 1 Hy when eligible, and the confirmation says the picture stays", () => {
    renderRedo(eligible);
    fireEvent.click(screen.getByTestId("ai-image-redo-open"));
    const dialog = screen.getByTestId("ai-image-redo-confirm");
    expect(dialog.textContent).toContain("Your AI Image stays");
    expect(dialog.textContent).toContain("its links keep working");
    expect(dialog.textContent).toContain("Your next one arrives on");
  });

  it("opens the confirmation on arrival from the Library tile", () => {
    renderRedo(eligible, true);
    expect(screen.getByTestId("ai-image-redo-confirm")).toBeTruthy();
  });

  it("shows the one line, and no button, when the server says it can't be used", () => {
    renderRedo({ eligible: false, reason: "used", legendary: true, available: false, nextAt: NEXT });
    expect(screen.queryByTestId("ai-image-redo-open")).toBeNull();
    expect(screen.getByTestId("ai-image-redo-unavailable").textContent).toContain("You've used this month's redo");
  });

  // #1995, then the UAT of PR #1980: the button stays, greyed with its LEGENDARY badge, and a tap opens the
  // Legendary offer for Return, as the Private pill's does. Its "?" sits beside it.
  it("a member who isn't Legendary sees Return greyed out, and a tap opens the Legendary offer for Return", async () => {
    const locked = { eligible: false, reason: "not_legendary", legendary: false, available: false, nextAt: null } as const;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><AiImageRedo slug="abc123" redo={locked} /></QueryClientProvider>);
    const button = screen.getByTestId("ai-image-redo-locked") as HTMLButtonElement;
    expect(screen.getByTestId("help-tip").getAttribute("data-passage")).toBe("ai-images#can-i-return-an-ai-image-im-not-happy-with");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.textContent).toContain("LEGENDARY");
    fireEvent.click(button);
    expect(await screen.findByText("Go Legendary to return an AI Image you're not happy with.")).toBeTruthy();
    expect(screen.queryByTestId("ai-image-redo-confirm")).toBeNull();
    expect(screen.queryByTestId("ai-image-redo-unavailable")).toBeNull();
    expect(redoLocked(locked)).toBe(true);
    expect(redoLocked({ ...locked, reason: "used", legendary: true })).toBe(false);
  });

  it("a return whose answer was lost never claims what happened, and the retry carries the same request id and shows the original success", async () => {
    returnAiImageForRedo.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({ applied: false, balance: 3, nextAt: NEXT });
    renderRedo(eligible);
    fireEvent.click(screen.getByTestId("ai-image-redo-open"));
    fireEvent.click(screen.getByTestId("ai-image-redo-confirm-button"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: REDO_UNCONFIRMED.title, description: REDO_UNCONFIRMED.description })));
    const said = JSON.stringify(toast.mock.calls[0]);
    expect(said).not.toMatch(/nothing was|no Hy was|didn't go through|wasn't added/i);
    expect(screen.getByTestId("ai-image-redo-confirm")).toBeTruthy();
    fireEvent.click(screen.getByTestId("ai-image-redo-confirm-button"));
    await waitFor(() => expect(returnAiImageForRedo).toHaveBeenCalledTimes(2));
    const [first, second] = returnAiImageForRedo.mock.calls;
    expect(first![0]).toBe("abc123");
    expect(first![1]).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(second![1]).toBe(first![1]);
    await waitFor(() => expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "1 Hy back", description: REDO_ALREADY_RECORDED })));
  });

  it("a refusal shows the server's reason", async () => {
    returnAiImageForRedo.mockRejectedValueOnce(new RedoRefusedError("used", NEXT));
    renderRedo(eligible);
    fireEvent.click(screen.getByTestId("ai-image-redo-open"));
    fireEvent.click(screen.getByTestId("ai-image-redo-confirm-button"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("You've used this month's redo") })));
  });
});

describe("Something wrong with this picture?", () => {
  it("opens the contact form about a bug, with this AI Image's link, and the form fills it in", () => {
    renderRedo(undefined);
    const href = screen.getByTestId("ai-image-broken-picture").getAttribute("href")!;
    expect(href).toBe(brokenPictureHref("abc123"));
    const search = href.slice(href.indexOf("?"));
    expect(new URLSearchParams(search).get("category")).toBe("bug");
    expect(messageFrom(search)).toBe(`About my AI Image: ${window.location.origin}/i/abc123\n\nWhat's wrong with the picture: `);
  });

  it("the form fills in nothing for a link that isn't one of this site's AI Images", () => {
    expect(messageFrom("?link=https://evil.example/i/abc")).toBe("");
    expect(messageFrom(`?link=${encodeURIComponent(`${window.location.origin}/m/abc`)}`)).toBe("");
    expect(messageFrom("")).toBe("");
  });
});

describe("the Library tile and the Profile", () => {
  it("the tile's menu offers Return for 1 Hy only when asked to", () => {
    const { unmount } = render(<ImageCard src="/x.png" href="/i/x" noun="AI Image" onDownload={vi.fn()} onRedo={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("More for this AI Image"));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent?.trim())).toContain("Return for 1 Hy");
    unmount();
    render(<ImageCard src="/x.png" href="/i/x" noun="AI Image" onDownload={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("More for this AI Image"));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent?.trim())).not.toContain("Return for 1 Hy");
  });

  it("the Profile says whether this month's redo is available and when the next arrives", () => {
    expect(redoStatusLine({ available: true, nextAt: NEXT })).toMatch(/^This month's redo is available.* It renews on .+\.$/);
    expect(redoStatusLine({ available: false, nextAt: NEXT })).toMatch(/^You've used this month's redo\. Your next one arrives on .+\.$/);
  });
});
