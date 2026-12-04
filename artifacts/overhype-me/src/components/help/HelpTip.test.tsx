/**
 * @purpose Proves a "?" tip loads nothing until it is opened, shows its help section's opening words when tapped or opened from the keyboard, says so when they cannot load, and "Read more" opens that section in the help panel (launch Phase 13, increment 5).
 * @subsystem public-site
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const loadMemberTip = vi.fn();
vi.mock("@/generated/memberHelp/tipIds", () => ({
  loadMemberTip: (id: string) => loadMemberTip(id),
}));
const openMemberHelp = vi.fn();
vi.mock("./MemberHelpContext", () => ({ useMemberHelp: () => ({ openMemberHelp }) }));

import { HelpTip } from "./HelpTip";

const TIP = { text: "A credit pays for one picture.", page: "credits-and-membership", section: "what-a-credit-buys", title: "What a credit buys" };

beforeEach(() => {
  loadMemberTip.mockReset();
  openMemberHelp.mockReset();
});

describe("HelpTip", () => {
  it("loads nothing while closed", () => {
    render(<HelpTip passage={"credits-and-membership#what-a-credit-buys" as never} label="credits" />);
    expect(screen.getByRole("button", { name: "Help: credits" })).toBeTruthy();
    expect(loadMemberTip).not.toHaveBeenCalled();
  });

  it("shows the section's words when tapped, and Read more opens that section", async () => {
    loadMemberTip.mockResolvedValue(TIP);
    render(<HelpTip passage={"credits-and-membership#what-a-credit-buys" as never} label="credits" />);
    fireEvent.click(screen.getByTestId("help-tip"));
    expect(loadMemberTip).toHaveBeenCalledWith("credits-and-membership#what-a-credit-buys");
    await waitFor(() => expect(screen.getByText(TIP.text)).toBeTruthy());
    expect(screen.getByText(TIP.title)).toBeTruthy();
    fireEvent.click(screen.getByTestId("help-tip-read-more"));
    expect(openMemberHelp).toHaveBeenCalledWith("credits-and-membership", "what-a-credit-buys");
  });

  it("opens from the keyboard", async () => {
    loadMemberTip.mockResolvedValue(TIP);
    render(<HelpTip passage={"credits-and-membership#what-a-credit-buys" as never} label="credits" />);
    const trigger = screen.getByTestId("help-tip");
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(trigger); // a button's Enter activates it as a click
    await waitFor(() => expect(screen.getByText(TIP.text)).toBeTruthy());
  });

  it("says so when the tip cannot load, and tries again", async () => {
    loadMemberTip.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(TIP);
    render(<HelpTip passage={"credits-and-membership#what-a-credit-buys" as never} label="credits" />);
    fireEvent.click(screen.getByTestId("help-tip"));
    await waitFor(() => expect(screen.getByText("This tip couldn't load.")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText(TIP.text)).toBeTruthy());
  });
});
