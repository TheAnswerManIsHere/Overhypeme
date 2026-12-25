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
      <UnifiedUpgradeModal open={false} onClose={() => {}} context="private-overhype" />,
    );
    expect(screen.queryByTestId("unified-upgrade-modal")).toBeNull();
  });

  it("renders the private-overhype headline when context=private-overhype", () => {
    render(<UnifiedUpgradeModal open onClose={() => {}} context="private-overhype" />);
    expect(screen.getByText(/go legendary to keep your overhypes private/i)).toBeTruthy();
  });

  it("renders the private-ai-image headline when context=private-ai-image", () => {
    render(<UnifiedUpgradeModal open onClose={() => {}} context="private-ai-image" />);
    expect(screen.getByText(/go legendary to make your ai images private again/i)).toBeTruthy();
  });

  it("sells only perks Legendary has: no AI-overhype promise since PuLID's removal (launch Phase 4, removal 3)", () => {
    render(<UnifiedUpgradeModal open onClose={() => {}} context="private-overhype" />);
    const text = screen.getByTestId("unified-upgrade-modal").textContent ?? "";
    // No word boundaries: the list's lines run together in the text, "AI Images200 Overhypes a day".
    expect(text).not.toMatch(/AI (meme|Overhype)|stylize|face in the (meme|Overhype)|generation budget/i);
  });

  it("sells the pricing page's Legendary list in every context, no ads and the daily limit included (#1483; Q46)", () => {
    for (const context of Object.keys(UPGRADE_OFFERS) as UpgradeModalContext[]) {
      const { unmount } = render(<UnifiedUpgradeModal open onClose={() => {}} context={context} />);
      const text = screen.getByTestId("unified-upgrade-modal").textContent ?? "";
      for (const perk of [LEGENDARY_CREDITS_PERK, ...LEGENDARY_PERKS]) expect(text).toContain(perk);
      expect(text).toContain("No ads");
      expect(text).toContain("200 Overhypes a day");
      expect(text).not.toMatch(/fact of the day/i);
      unmount();
    }
  });

  // The upsell-matches rule (F14, F47, F48): the headline and the first perk name what is being made and unlocked.
  it.each<[UpgradeModalContext, RegExp, RegExp]>([
    ["private-overhype", /keep your Overhypes private/i, /^Private Overhypes/],
    ["private-ai-image", /make your AI Images private again/i, /^Private Overhypes, .* AI Images made private again/],
    ["watermark-overhype", /Overhypes without the watermark/i, /^No Overhype\.me watermark on your Overhypes and AI Images/],
    ["watermark-ai-image", /AI Images without the watermark/i, /^No Overhype\.me watermark on your Overhypes and AI Images/],
    ["overhype-limit", /save more Overhypes today/i, /^Save up to 200 Overhypes a day$/],
    ["upload-limit", /upload more photos today/i, /^Upload up to 200 photos a day$/],
  ])("%s: the headline and the first perk name what is unlocked", (context, headline, lead) => {
    render(<UnifiedUpgradeModal open onClose={() => {}} context={context} />);
    expect(screen.getByRole("heading").textContent).toMatch(headline);
    expect(screen.getByTestId("unified-upgrade-unlock").textContent?.replace(/^★/, "")).toMatch(lead);
    expect(screen.getByTestId("unified-upgrade-cta")).toBeTruthy();
  });

  it("no offer calls anything an Overhype (David, 2026-12-24)", () => {
    for (const context of Object.keys(UPGRADE_OFFERS) as UpgradeModalContext[]) {
      expect([UPGRADE_OFFERS[context].headline, ...offerPerkLines(context)].join("\n")).not.toMatch(/meme/i);
    }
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
        context="private-overhype"
        headline="Custom headline"
      />,
    );
    expect(screen.getByText("Custom headline")).toBeTruthy();
  });

  it("CTA navigates to /pricing (MBFO-5 will replace with embedded checkout)", () => {
    render(
      <UnifiedUpgradeModal open onClose={() => {}} context="private-overhype" />,
    );
    fireEvent.click(screen.getByTestId("unified-upgrade-cta"));
    expect(goSpy, "carrying the page the offer was on").toHaveBeenCalledWith("/pricing?from=%2F");
  });

  it("'Not now' invokes onClose", () => {
    const onClose = vi.fn();
    render(
      <UnifiedUpgradeModal open onClose={onClose} context="private-overhype" />,
    );
    fireEvent.click(screen.getByRole("button", { name: /not now/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
