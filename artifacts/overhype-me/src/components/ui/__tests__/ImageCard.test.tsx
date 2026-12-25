// Phase 17, increment 4 (Issue #875): the one content thumbnail. The picture
// is drawn whole; a tap does what its surface says (its page, or
// the site's own modal — never a new tab); the owner's menu holds Share,
// Download, private/public, Details and Delete; a photo's holds Delete alone;
// a long press opens the menu; Delete asks through the one confirmation.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { ImageCard } from "../ImageCard";
import { deleteConfirmCopy } from "@/lib/deleteConfirm";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const menuLabels = () => screen.getAllByRole("menuitem").map((m) => m.textContent?.trim());

describe("ImageCard: the look", () => {
  it("draws the picture whole, never cropped, and shows Private and Made with AI when asked", () => {
    render(<ImageCard src="/x.jpg" alt="Overhype" href="/o/x" noun="Overhype" isPrivate madeWithAi />);
    const img = screen.getByTestId("tile-picture");
    expect(img.className).toContain("object-contain");
    expect(img.className).not.toContain("object-cover");
    expect(screen.getByTestId("tile-private").textContent).toContain("Private");
    // A label, never one of the tile's buttons (W22, Issue #1566).
    expect(screen.getByTestId("tile-private").closest("button")).toBeNull();
    expect(screen.getByTestId("made-with-ai").textContent).toContain("Made with AI");
  });

  it("shows neither label when the item is public and not an AI picture", () => {
    render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" />);
    expect(screen.queryByTestId("tile-private")).toBeNull();
    expect(screen.queryByTestId("made-with-ai")).toBeNull();
  });
});

describe("ImageCard: what a tap does", () => {
  it("with a page, the picture is a link to it", () => {
    render(<ImageCard src="/x.jpg" alt="Overhype" href="/o/x" />);
    expect(screen.getByRole("link").getAttribute("href")).toBe("/o/x");
  });

  it("without one, a tap opens the picture whole in the site's modal, never a new tab", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<ImageCard src="/x.jpg" alt="Your photo" noun="photo" modalTitle="Your photo" />);
    fireEvent.click(screen.getByRole("button", { name: "Open this photo large" }));
    const modal = screen.getByTestId("tile-modal");
    expect(modal.textContent).toContain("Your photo");
    expect(modal.querySelector("img")!.className).toContain("object-contain");
    expect(screen.getByTestId("tile-modal-close")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });
});

describe("ImageCard: screen-size copies (Issue #2017)", () => {
  it("a stored photo's tile draws its tile copy; opening it large shows the full picture", () => {
    const src = "/api/storage/objects/uploads/p.jpg";
    render(<ImageCard src={src} alt="Your photo" noun="photo" modalTitle="Your photo" />);
    expect(screen.getByTestId("tile-picture").getAttribute("src")).toBe(`${src}?size=tile`);
    fireEvent.click(screen.getByRole("button", { name: "Open this photo large" }));
    expect(screen.getByTestId("tile-modal").querySelector("img")!.getAttribute("src")).toBe(src);
  });

  it("an Overhype's and an AI Image's tile draws its tile copy (Phase 2)", () => {
    const { unmount } = render(<ImageCard src="/api/overhypes/abc/image" alt="Overhype" href="/o/abc" noun="Overhype" />);
    expect(screen.getByTestId("tile-picture").getAttribute("src")).toBe("/api/overhypes/abc/image?size=tile");
    unmount();
    render(<ImageCard src="/api/ai-images/xyz/image" alt="AI Image" href="/i/xyz" noun="AI Image" />);
    expect(screen.getByTestId("tile-picture").getAttribute("src")).toBe("/api/ai-images/xyz/image?size=tile");
  });
});

describe("ImageCard: the menu", () => {
  const owner = (canMakePrivate: boolean, isPublic = true) => ({
    onShare: vi.fn(), onDownload: vi.fn(), onDetails: vi.fn(), onDelete: vi.fn(),
    visibility: { isPublic, canMakePrivate, onChange: vi.fn(), onUpgrade: vi.fn() },
  });

  it("an owner's holds Share, Download, Make private, Details and Delete, in that order; nothing opens full resolution or copies a link", () => {
    const o = owner(true);
    render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" deleteKind="overhype" {...o} />);
    fireEvent.click(screen.getByLabelText("More for this Overhype"));
    expect(menuLabels()).toEqual(["Share", "Download", "Make private", "Details", "Delete"]);
    expect(screen.queryByText(/full resolution/i)).toBeNull();
    expect(screen.queryByText(/copy link/i)).toBeNull();
  });

  it("Make private for a member who may not offers Legendary instead of changing it", () => {
    const o = owner(false);
    render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" deleteKind="overhype" {...o} />);
    fireEvent.click(screen.getByLabelText("More for this Overhype"));
    fireEvent.click(screen.getByTestId("tile-menu-make-private"));
    expect(o.visibility.onUpgrade).toHaveBeenCalledTimes(1);
    expect(o.visibility.onChange).not.toHaveBeenCalled();
  });

  it("a private item offers Make public", () => {
    const o = owner(false, false);
    render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" deleteKind="overhype" {...o} />);
    fireEvent.click(screen.getByLabelText("More for this Overhype"));
    fireEvent.click(screen.getByTestId("tile-menu-make-public"));
    expect(o.visibility.onChange).toHaveBeenCalledWith(true);
  });

  it("the visible Share on the tile shares, without opening the page", () => {
    const o = owner(true);
    render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" deleteKind="overhype" {...o} />);
    fireEvent.click(screen.getByLabelText("Share this Overhype"));
    expect(o.onShare).toHaveBeenCalledTimes(1);
  });

  it("a photo's menu is Delete alone: no Share, no Download, no link", () => {
    render(<ImageCard src="/x.jpg" noun="photo" onDelete={vi.fn()} deleteKind="photo" />);
    expect(screen.queryByLabelText("Share this photo")).toBeNull();
    fireEvent.click(screen.getByLabelText("More for this photo"));
    expect(menuLabels().filter((l) => l !== "Cancel")).toEqual(["Delete"]);
    expect(screen.queryByTestId("tile-menu-share")).toBeNull();
    expect(screen.queryByTestId("tile-menu-download")).toBeNull();
    expect(screen.getByTestId("tile-menu-delete")).toBeTruthy();
  });

  it("a tile with nothing to manage has no menu", () => {
    render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" />);
    expect(screen.queryByTestId("tile-menu")).toBeNull();
  });

  it("a long press on the picture opens the menu, and the tap it ends in does not open the page", () => {
    vi.useFakeTimers();
    const o = owner(true);
    render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" deleteKind="overhype" {...o} />);
    const link = screen.getByRole("link");
    fireEvent.touchStart(link);
    act(() => { vi.advanceTimersByTime(600); });
    expect(screen.getByLabelText("More for this Overhype").getAttribute("aria-expanded")).toBe("true");
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
  });

  // Issue #1882: on an iPhone, Safari's own link menu (preview, Open in New
  // Tab, Save to Photos) opened on top of ours. A tile with a menu turns
  // Safari's long-press menu off on the picture, so ours opens alone; a tile
  // with none keeps Safari's.
  it("a tile with a menu turns off the phone browser's own long-press menu; one without keeps it", () => {
    const o = owner(true);
    const { unmount } = render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" deleteKind="overhype" {...o} />);
    expect(screen.getByRole("link").className).toContain("[-webkit-touch-callout:none]");
    expect(screen.getByRole("link").className).toContain("select-none");
    unmount();
    render(<ImageCard src="/x.jpg" alt="Your photo" noun="photo" onDelete={() => Promise.resolve()} deleteKind="photo" />);
    expect(screen.getByRole("button", { name: "Open this photo large" }).className).toContain("[-webkit-touch-callout:none]");
  });

  it("a tile with no menu leaves the phone browser's own long-press menu alone", () => {
    render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" />);
    expect(screen.getByRole("link").className).not.toContain("touch-callout");
  });

  it("a short tap opens no menu", () => {
    vi.useFakeTimers();
    const o = owner(true);
    render(<ImageCard src="/x.jpg" href="/o/x" noun="Overhype" deleteKind="overhype" {...o} />);
    fireEvent.touchStart(screen.getByRole("link"));
    act(() => { vi.advanceTimersByTime(150); });
    fireEvent.touchEnd(screen.getByRole("link"));
    act(() => { vi.advanceTimersByTime(600); });
    expect(screen.getByLabelText("More for this Overhype").getAttribute("aria-expanded")).toBe("false");
  });
});

describe("ImageCard: the one delete confirmation", () => {
  it("Delete asks in a dialog with the kind's words; Cancel deletes nothing; Delete deletes", async () => {
    const onDelete = vi.fn(() => Promise.resolve());
    render(<ImageCard src="/x.jpg" href="/i/x" noun="AI Image" onDelete={onDelete} deleteKind="ai_image" />);
    fireEvent.click(screen.getByLabelText("More for this AI Image"));
    fireEvent.click(screen.getByTestId("tile-menu-delete"));
    const dialog = screen.getByTestId("delete-confirm");
    expect(dialog.textContent).toContain("Delete this AI Image?");
    expect(dialog.textContent).toContain("Recently deleted");
    expect(dialog.textContent).toContain("30 days");
    expect(dialog.textContent).toContain("Its Hypium is not returned.");
    fireEvent.click(screen.getByTestId("delete-confirm-cancel"));
    expect(onDelete).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId("delete-confirm")).toBeNull());

    fireEvent.click(screen.getByLabelText("More for this AI Image"));
    fireEvent.click(screen.getByTestId("tile-menu-delete"));
    fireEvent.click(screen.getByTestId("delete-confirm-delete"));
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId("delete-confirm")).toBeNull());
  });

  it("a failed delete keeps the dialog open, so Cancel or another try is one tap", async () => {
    const onDelete = vi.fn(() => Promise.reject(new Error("x")));
    render(<ImageCard src="/x.jpg" noun="photo" onDelete={onDelete} deleteKind="photo" />);
    fireEvent.click(screen.getByLabelText("More for this photo"));
    fireEvent.click(screen.getByTestId("tile-menu-delete"));
    fireEvent.click(screen.getByTestId("delete-confirm-delete"));
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("delete-confirm")).toBeTruthy();
    expect(screen.getByTestId("delete-confirm-cancel")).toBeTruthy();
  });
});

describe("deleteConfirmCopy", () => {
  it("names the thing, promises the window, and adds only what is true of the kind", () => {
    const overhype = deleteConfirmCopy("overhype");
    expect(overhype.title).toBe("Delete this Overhype?");
    expect(deleteConfirmCopy("overhype", { noun: "Overhype" }).title).toBe("Delete this Overhype?");
    expect(overhype.restore).toBe("You can restore it from Recently deleted in your Library for 30 days.");
    expect(overhype.extra.join(" ")).toMatch(/up to a day/);
    expect(overhype.extra.join(" ")).not.toMatch(/\bHy\b|Hypium/);
    expect(deleteConfirmCopy("ai_image").extra).toContain("Its Hypium is not returned.");
    expect(deleteConfirmCopy("photo").extra.join(" ")).not.toMatch(/\bHy\b|Hypium|up to a day|leaves Overhype/);
    expect(deleteConfirmCopy("photo", { windowDays: 14 }).restore).toContain("14 days");
  });
});
