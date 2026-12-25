// "Max it" for Overhypes, step 3 (PLAN_PHASE17_MEME_MAXIT.md D8, D9; Testing Plan "Who sees what"): whether an
// Overhype can be maxed is the server's rule; these show the Overhype page says what it said in each state. Anyone but
// the owner, and an owner without Legendary, sees the button greyed, and a tap opens the Legendary offer (a
// viewer who already has Legendary reads one line instead: they max only their own Overhypes); the owner gets the
// confirmation naming what changes, "not needed" with "Max it anyway", the work in progress, "Maxed", and a
// failed redraw that tries again free. The AI Image page's own control carries the size words too (Q108: 1).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { startOverhypeMaxIt, startMaxIt, toast } = vi.hoisted(() => ({ startOverhypeMaxIt: vi.fn(), startMaxIt: vi.fn(), toast: vi.fn() }));
vi.mock("../pictureApi", async (orig) => {
  const actual = await orig<typeof import("../pictureApi")>();
  return { ...actual, startOverhypeMaxIt: (...a: unknown[]) => startOverhypeMaxIt(...a), startMaxIt: (...a: unknown[]) => startMaxIt(...a) };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }), toast }));

import { OverhypeMaxItControl, overhypeMaxItLocked, type OverhypeMaxIt } from "../OverhypeMaxIt";
import { AiImageMaxIt, maxItUnavailableLine } from "../AiImageMaxIt";
import type { AiImageMaxIt as MaxIt } from "../pictureApi";

const allowance = { per: "month" as const, limit: 20, used: 3, renewsAt: "2027-01-14T00:00:00.000Z" };
const idle: OverhypeMaxIt = { maxed: false, mine: true, state: "idle", sourceKind: "photo", failure: null, available: true, reason: null, canOverride: false, entitled: true, allowance };
const theirs: OverhypeMaxIt = { maxed: false, mine: false, state: null, sourceKind: null, failure: null, available: false, reason: null, canOverride: false, entitled: false, allowance: null };

function renderControl(maxIt: OverhypeMaxIt, viewerLegendary = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><OverhypeMaxItControl slug="m1" maxIt={maxIt} viewerLegendary={viewerLegendary} onDownloadCurrent={vi.fn()} /></QueryClientProvider>);
}

beforeEach(() => { startOverhypeMaxIt.mockReset(); startMaxIt.mockReset(); toast.mockReset(); });

describe("who sees what (D9)", () => {
  it("anyone but the owner sees it greyed with no box below, and a tap opens the Legendary offer (W12, Issue #1566)", () => {
    renderControl(theirs, false);
    expect(screen.getByTestId("overhype-max-it-locked").getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByTestId("overhype-max-it").textContent).not.toMatch(/Go Legendary|only your own/);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByTestId("overhype-max-it-locked"));
    expect(screen.getByRole("dialog").textContent).toContain("Go Legendary to max your Overhypes.");
    expect(screen.queryByTestId("overhype-max-it-allowance")).toBeNull();
  });

  it("a Legendary member on someone else's Overhype reads one line, and a tap offers nothing to buy", () => {
    renderControl(theirs, true);
    expect(screen.getByTestId("overhype-max-it-not-yours").textContent).toBe("You can max only your own Overhypes.");
    fireEvent.click(screen.getByTestId("overhype-max-it-locked"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("an owner without Legendary is locked; a maxed Overhype is never locked, for anyone", () => {
    expect(overhypeMaxItLocked({ ...idle, entitled: false, available: false, reason: "not_entitled" })).toBe(true);
    expect(overhypeMaxItLocked({ ...theirs, maxed: true })).toBe(false);
    // An owner without Legendary is locked whatever a run is doing (D9).
    expect(overhypeMaxItLocked({ ...idle, entitled: false, state: "working", available: false, reason: "not_entitled" })).toBe(true);
    renderControl({ ...theirs, maxed: true });
    expect(screen.getByTestId("overhype-max-it-done").textContent).toContain("Maxed");
    expect(screen.queryByTestId("overhype-max-it-not-yours")).toBeNull();
  });
});

describe("the owner's Max it (D8)", () => {
  it("confirms first: what is maxed, every Overhype from it, one place, no way back", async () => {
    startOverhypeMaxIt.mockResolvedValueOnce(undefined);
    renderControl(idle);
    expect(screen.getByTestId("overhype-max-it-allowance").textContent).toBe("17 of 20 left this month.");
    fireEvent.click(screen.getByTestId("overhype-max-it-open"));
    const dialog = screen.getByTestId("overhype-max-it-confirm").textContent!;
    expect(dialog).toContain("the photo this Overhype was made from");
    expect(dialog).toContain("your other Overhypes from that photo");
    expect(dialog).not.toMatch(/face|except/);
    expect(dialog).toContain("no way back");
    expect(dialog).toContain("This uses 1 of your 20 this month.");
    fireEvent.click(screen.getByTestId("overhype-max-it-confirm-button"));
    await waitFor(() => expect(startOverhypeMaxIt).toHaveBeenCalledWith("m1", expect.any(String), false));
  });

  it("an Overhype of an AI Image says it maxes the AI Image itself", () => {
    renderControl({ ...idle, sourceKind: "ai_image" });
    fireEvent.click(screen.getByTestId("overhype-max-it-open"));
    expect(screen.getByTestId("overhype-max-it-confirm").textContent).toContain("which maxes that AI Image itself");
  });

  it("after a failure, \"try again\" sits on the button that can start: the override where only it can, never a greyed one", () => {
    const failed: OverhypeMaxIt = { ...idle, state: "source_failed", failure: "Something went wrong while maxing this picture." };
    renderControl({ ...failed, available: false, reason: "not_needed", canOverride: true });
    expect(screen.getByTestId("overhype-max-it-open").textContent!.trim()).toBe("Max it");
    expect(screen.getByTestId("overhype-max-it-open").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("overhype-max-it-anyway").textContent!.trim()).toBe("Try maxing it anyway again");
    expect(screen.getByTestId("overhype-max-it-failed").textContent).toContain("you can try again");
    cleanup();
    renderControl(failed);
    expect(screen.getByTestId("overhype-max-it-open").textContent!.trim()).toBe("Try Max it again");
    cleanup();
    renderControl({ ...failed, available: false, reason: "not_needed_final" });
    expect(screen.getByTestId("overhype-max-it-open").textContent!.trim()).toBe("Max it");
    expect(screen.getByTestId("overhype-max-it-failed").textContent).toBe("Something went wrong while maxing this picture. Nothing was changed.");
  });

  it("not needed: the notice and \"Max it anyway\", which presses with the override", async () => {
    startOverhypeMaxIt.mockResolvedValueOnce(undefined);
    renderControl({ ...idle, available: false, reason: "not_needed", canOverride: true });
    expect(screen.getByTestId("overhype-max-it-unavailable").textContent).toContain("isn't needed");
    expect((screen.getByTestId("overhype-max-it-open") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("overhype-max-it-anyway"));
    fireEvent.click(screen.getByTestId("overhype-max-it-confirm-button"));
    await waitFor(() => expect(startOverhypeMaxIt).toHaveBeenCalledWith("m1", expect.any(String), true));
  });

  it("too small and made before Max it for Overhypes: greyed, with their words, and no override", () => {
    renderControl({ ...idle, available: false, reason: "too_small" });
    expect(screen.getByTestId("overhype-max-it-unavailable").textContent).toBe("This picture is too small to max.");
    expect(screen.queryByTestId("overhype-max-it-anyway")).toBeNull();
    expect(maxItUnavailableLine("before_max_it", null, allowance, "overhype")).toBe("This Overhype was made before Max it, so it can't be maxed.");
  });

  it("an Overhype its picture could not make larger: greyed, saying so, with no override (Q1: 1)", () => {
    renderControl({ ...idle, available: false, reason: "already_largest" });
    expect(screen.getByTestId("overhype-max-it-unavailable").textContent).toBe("This Overhype is already as large as its picture allows.");
    expect((screen.getByTestId("overhype-max-it-open") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("overhype-max-it-anyway")).toBeNull();
    expect(screen.queryByTestId("overhype-max-it-allowance")).toBeNull();
  });

  it("shows the work in progress: the source being maxed, then the larger Overhype being prepared", () => {
    renderControl({ ...idle, state: "working", available: false });
    expect(screen.getByTestId("overhype-max-it-working").textContent).toContain("Maxing its photo");
  });

  it("\"Maxed — preparing your larger Overhype\" until the larger file is published", () => {
    renderControl({ ...idle, state: "preparing", available: false });
    expect(screen.getByTestId("overhype-max-it-preparing").textContent).toContain("Maxed — preparing your larger Overhype");
  });

  it("a redraw that failed after its free retries offers Try again, free", async () => {
    startOverhypeMaxIt.mockResolvedValueOnce(undefined);
    renderControl({ ...idle, state: "redraw_failed", available: true });
    expect(screen.getByTestId("overhype-max-it-redraw-failed").textContent).toContain("Trying again is free");
    fireEvent.click(screen.getByTestId("overhype-max-it-redraw-retry"));
    await waitFor(() => expect(startOverhypeMaxIt).toHaveBeenCalledOnce());
  });
});

describe("the AI Image page's own Max it carries the size rule (Q108: 1)", () => {
  const aiImageIdle: MaxIt = { run: "none", failure: null, available: false, reason: "not_needed", canOverride: true, entitled: true, allowance };
  it("\"not needed\" with \"Max it anyway\", which presses with the override", async () => {
    startMaxIt.mockResolvedValueOnce({ id: 1, state: "queued" });
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><AiImageMaxIt slug="o1" maxIt={aiImageIdle} onDownloadCurrent={vi.fn()} /></QueryClientProvider>);
    expect(screen.getByTestId("ai-image-max-it-unavailable").textContent).toContain("isn't needed");
    fireEvent.click(screen.getByTestId("ai-image-max-it-anyway"));
    expect(screen.getByTestId("ai-image-max-it-confirm").textContent).toContain("already large");
    fireEvent.click(screen.getByTestId("ai-image-max-it-confirm-button"));
    await waitFor(() => expect(startMaxIt).toHaveBeenCalledWith("o1", expect.any(String), true));
  });
  it("no override at 24 MP or more, and too small has its words", () => {
    expect(maxItUnavailableLine("not_needed_final", null, allowance)).toBe("This picture is already large, so maxing it isn't needed.");
    expect(maxItUnavailableLine("too_small", null, allowance)).toBe("This picture is too small to max.");
  });
});
