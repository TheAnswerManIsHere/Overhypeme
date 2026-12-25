// Phase 17, plan 3, increment 3 (M10): "Max it" on its owner's Overhype page. Whether a picture can be
// maxed is the server's rule; these show the page says what it said in each state, the confirmation says
// there is no way back and offers the current download first, a resend keeps its request id, and a
// member without Legendary gets the lock with the offer naming it.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UPGRADE_OFFERS, offerPerkLines } from "@/components/upgrade/UnifiedUpgradeModal";
import { LEGENDARY_PERK, LEGENDARY_PERKS } from "@/components/pricing/legendaryPerks";

const { startMaxIt, toast } = vi.hoisted(() => ({ startMaxIt: vi.fn(), toast: vi.fn() }));
vi.mock("../pictureApi", async (orig) => {
  const actual = await orig<typeof import("../pictureApi")>();
  return { ...actual, startMaxIt: (...args: unknown[]) => startMaxIt(...args) };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }), toast }));

import { OverhypeMaxIt, maxItLocked, maxItUnavailableLine } from "../OverhypeMaxIt";
import { MaxItRefusedError, type OverhypeMaxIt as MaxIt } from "../pictureApi";

const RENEWS = "2027-01-14T00:00:00.000Z";
const allowance = { per: "month" as const, limit: 20, used: 3, renewsAt: RENEWS };
const idle: MaxIt = { run: "none", failure: null, available: true, reason: null, entitled: true, allowance };

function renderMaxIt(maxIt: MaxIt, onDownloadCurrent = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><OverhypeMaxIt slug="abc123" maxIt={maxIt} onDownloadCurrent={onDownloadCurrent} /></QueryClientProvider>);
  return { onDownloadCurrent };
}

beforeEach(() => { startMaxIt.mockReset(); toast.mockReset(); });

describe("the words when Max it can't start", () => {
  it("names when the allowance renews", () => {
    expect(maxItUnavailableLine("over_limit", RENEWS, allowance)).toMatch(/^You've maxed 20 AI Images this month\. You can max more on .+\.$/);
  });
  it("says a paused one is for a moment, and an Overhype whose fact is off can't be maxed", () => {
    expect(maxItUnavailableLine("ai_paused", null, allowance)).toContain("paused");
    expect(maxItUnavailableLine("ai_account_stopped", null, allowance)).toContain("paused until tomorrow");
    expect(maxItUnavailableLine("ai_account_off", null, allowance)).toContain("turned off for your account");
    expect(maxItUnavailableLine("not_available", null, allowance)).toContain("fact is off the site");
  });
});

describe("the Max it control", () => {
  it("confirms first: no way back, for everyone who can see it, with the current download offered", () => {
    const { onDownloadCurrent } = renderMaxIt(idle);
    expect(screen.getByTestId("overhype-max-it-allowance").textContent).toBe("17 of 20 left this month.");
    fireEvent.click(screen.getByTestId("overhype-max-it-open"));
    const dialog = screen.getByTestId("overhype-max-it-confirm");
    expect(dialog.textContent).toContain("for everyone who can see it");
    expect(dialog.textContent).toContain("no way back");
    expect(dialog.textContent).toContain("The page itself looks the same");
    fireEvent.click(screen.getByTestId("overhype-max-it-download-current"));
    expect(onDownloadCurrent).toHaveBeenCalledOnce();
    expect(startMaxIt).not.toHaveBeenCalled();
  });

  it("starts the run on confirmation, and a resend after an unknown outcome keeps the same request id", async () => {
    startMaxIt.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({ id: 7, state: "queued" });
    renderMaxIt(idle);
    fireEvent.click(screen.getByTestId("overhype-max-it-open"));
    fireEvent.click(screen.getByTestId("overhype-max-it-confirm-button"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "We couldn't confirm that Max it started" })));
    fireEvent.click(screen.getByTestId("overhype-max-it-confirm-button"));
    await waitFor(() => expect(startMaxIt).toHaveBeenCalledTimes(2));
    expect(startMaxIt.mock.calls[0]![1]).toBe(startMaxIt.mock.calls[1]![1]);
  });

  it("a refusal closes the confirmation with its words", async () => {
    startMaxIt.mockRejectedValueOnce(new MaxItRefusedError("over_limit", RENEWS));
    renderMaxIt(idle);
    fireEvent.click(screen.getByTestId("overhype-max-it-open"));
    fireEvent.click(screen.getByTestId("overhype-max-it-confirm-button"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "This AI Image can't be maxed now" })));
    expect(screen.queryByTestId("overhype-max-it-confirm")).toBeNull();
  });

  it("shows Maxing… while it runs, with no button", () => {
    renderMaxIt({ ...idle, run: "running", available: false });
    expect(screen.getByTestId("overhype-max-it-running").textContent).toContain("Maxing…");
    expect(screen.queryByTestId("overhype-max-it-open")).toBeNull();
  });

  it("says it is maxed once done", () => {
    renderMaxIt({ ...idle, run: "done", available: false });
    expect(screen.getByTestId("overhype-max-it-done").textContent).toContain("Maxed");
  });

  it("a failed run says so in member words and offers to try again", () => {
    renderMaxIt({ ...idle, run: "failed", failure: "The upscaler wouldn't enlarge this picture." });
    expect(screen.getByTestId("overhype-max-it-failed").textContent).toContain("you can try again");
    expect(screen.getByTestId("overhype-max-it-open").textContent).toContain("Try Max it again");
  });

  it("after a failure on a picture that only the override can max, the override is the try-again button", () => {
    renderMaxIt({ ...idle, run: "failed", failure: "Something went wrong while maxing this picture.", available: false, reason: "not_needed", canOverride: true });
    expect(screen.queryByTestId("overhype-max-it-open")).toBeNull();
    expect(screen.getByTestId("overhype-max-it-anyway").textContent!.trim()).toBe("Try maxing it anyway again");
    expect(screen.getByTestId("overhype-max-it-failed").textContent).toContain("you can try again");
  });

  // #1995, then the UAT of PR #1980: the button stays, greyed with its LEGENDARY badge, and a tap opens the
  // Legendary offer for Max it, as the Private pill's does. Its "?" sits beside it.
  it("a member without Legendary sees Max it greyed out, and a tap opens the Legendary offer for Max it", async () => {
    const locked = { ...idle, entitled: false, available: false, reason: "not_entitled", allowance: null } as const;
    renderMaxIt(locked);
    const button = screen.getByTestId("overhype-max-it-locked") as HTMLButtonElement;
    expect(screen.getByTestId("help-tip").getAttribute("data-passage")).toBe("overhypes#what-is-max-it");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.textContent).toContain("Max it");
    expect(button.textContent).toContain("LEGENDARY");
    fireEvent.click(button);
    expect(await screen.findByText("Go Legendary to max your AI Images.")).toBeTruthy();
    expect(screen.queryByTestId("overhype-max-it-confirm")).toBeNull();
    expect(maxItLocked(locked)).toBe(true);
    expect(maxItLocked({ ...locked, run: "done" })).toBe(false);
    expect(maxItLocked(idle)).toBe(false);
    expect(UPGRADE_OFFERS["max-it-overhype"].headline).toBe("Go Legendary to max your AI Images.");
    expect(offerPerkLines("max-it-overhype")[0]).toBe(LEGENDARY_PERK.maxIt);
    expect(LEGENDARY_PERKS).toContain(LEGENDARY_PERK.maxIt);
  });
});
