import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { UPGRADE_OFFERS, UnifiedUpgradeModal, offerPerkLines, upgradeNavigation, type UpgradeModalContext } from "./UnifiedUpgradeModal";
import { LEGENDARY_CREDITS_PERK, LEGENDARY_PERKS } from "@/components/pricing/legendaryPerks";

describe("UnifiedUpgradeModal", () => {
  let goSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    goSpy = vi.spyOn(upgradeNavigation, "go").mockImplementation(() => {});
  });

  afterEach(() => {
    goSpy.mockRestore();
  });

  it("does not render content when closed", () => {
    render(
      <UnifiedUpgradeModal open={false} onClose={() => {}} context="private-meme" />,
    );
    expect(screen.queryByTestId("unified-upgrade-modal")).toBeNull();
  });

  it("renders the private-meme headline when context=private-meme", () => {
    render(<UnifiedUpgradeModal open onClose={() => {}} context="private-meme" />);
    expect(screen.getByText(/go legendary to keep memes private/i)).toBeTruthy();
  });

  it("renders the private-overhype headline when context=private-overhype, naming no meme", () => {
    render(<UnifiedUpgradeModal open onClose={() => {}} context="private-overhype" />);
    expect(screen.getByText(/go legendary to keep overhypes private/i)).toBeTruthy();
    expect(screen.queryByText(/keep memes private/i)).toBeNull();
  });

  it("sells only perks Legendary has: no AI-meme promise since PuLID's removal (launch Phase 4, removal 3)", () => {
    render(<UnifiedUpgradeModal open onClose={() => {}} context="private-meme" />);
    const text = screen.getByTestId("unified-upgrade-modal").textContent ?? "";
    // No word boundaries: the list's lines run together in the text, "AI memes200 memes a day".
    expect(text).not.toMatch(/AI meme|stylize|face in the meme|generation budget/i);
  });

  it("sells the pricing page's Legendary list in every context, no ads and the meme limit included (#1483; Q46)", () => {
    for (const context of Object.keys(UPGRADE_OFFERS) as UpgradeModalContext[]) {
      const { unmount } = render(<UnifiedUpgradeModal open onClose={() => {}} context={context} />);
      const text = screen.getByTestId("unified-upgrade-modal").textContent ?? "";
      for (const perk of [LEGENDARY_CREDITS_PERK, ...LEGENDARY_PERKS]) expect(text).toContain(perk);
      expect(text).toContain("No ads");
      expect(text).toContain("200 memes a day");
      expect(text).not.toMatch(/fact of the day/i);
      unmount();
    }
  });

  // The upsell-matches rule (F14, F47, F48): the headline and the first perk name what is being made and unlocked.
  it.each<[UpgradeModalContext, RegExp, RegExp]>([
    ["private-meme", /keep memes private/i, /^Private memes and Overhypes/],
    ["private-overhype", /keep Overhypes private/i, /^Private memes and Overhypes/],
    ["watermark-meme", /memes without the watermark/i, /^No Overhype\.me watermark on your memes and Overhypes/],
    ["watermark-overhype", /Overhypes without the watermark/i, /^No Overhype\.me watermark on your memes and Overhypes/],
    ["meme-limit", /save more memes today/i, /^Save up to 200 memes a day$/],
    ["upload-limit", /upload more photos today/i, /^Upload up to 200 photos a day$/],
  ])("%s: the headline and the first perk name what is unlocked", (context, headline, lead) => {
    render(<UnifiedUpgradeModal open onClose={() => {}} context={context} />);
    expect(screen.getByRole("heading").textContent).toMatch(headline);
    expect(screen.getByTestId("unified-upgrade-unlock").textContent?.replace(/^★/, "")).toMatch(lead);
    expect(screen.getByTestId("unified-upgrade-cta")).toBeTruthy();
  });

  it("an Overhype's offer never names a meme in its headline, a meme's never an Overhype (F14)", () => {
    expect(UPGRADE_OFFERS["private-overhype"].headline).not.toMatch(/meme/i);
    expect(UPGRADE_OFFERS["watermark-overhype"].headline).not.toMatch(/meme/i);
    expect(UPGRADE_OFFERS["private-meme"].headline).not.toMatch(/overhype/i);
    expect(UPGRADE_OFFERS["watermark-meme"].headline).not.toMatch(/overhype/i);
  });

  it("states each perk once", () => {
    for (const context of Object.keys(UPGRADE_OFFERS) as UpgradeModalContext[]) {
      const lines = offerPerkLines(context);
      expect(new Set(lines).size).toBe(lines.length);
    }
  });

  it("respects the headline override", () => {
    render(
      <UnifiedUpgradeModal
        open
        onClose={() => {}}
        context="private-meme"
        headline="Custom headline"
      />,
    );
    expect(screen.getByText("Custom headline")).toBeTruthy();
  });

  it("CTA navigates to /pricing (MBFO-5 will replace with embedded checkout)", () => {
    render(
      <UnifiedUpgradeModal open onClose={() => {}} context="private-meme" />,
    );
    fireEvent.click(screen.getByTestId("unified-upgrade-cta"));
    expect(goSpy, "carrying the page the offer was on").toHaveBeenCalledWith("/pricing?from=%2F");
  });

  it("'Not now' invokes onClose", () => {
    const onClose = vi.fn();
    render(
      <UnifiedUpgradeModal open onClose={onClose} context="private-meme" />,
    );
    fireEvent.click(screen.getByRole("button", { name: /not now/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
