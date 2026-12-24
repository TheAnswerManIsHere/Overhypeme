/**
 * @purpose Manage billing in the refusal a second membership checkout gets (launch Phase 10, section D): it asks for the Stripe billing portal and opens it in this tab, and says so when it cannot be opened.
 * @subsystem membership
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AlreadyMember } from "./AlreadyMember";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ""; });

describe("AlreadyMember", () => {
  it("Manage billing opens the portal it was given, in this tab", async () => {
    const popup = vi.fn();
    vi.stubGlobal("open", popup);
    // An address within this page: the test page cannot leave for another site.
    const ask = vi.fn(async () => new Response(JSON.stringify({ url: "#billing-portal" }), { status: 200 }));
    vi.stubGlobal("fetch", ask);
    render(<AlreadyMember />);
    expect(screen.getByRole("status").textContent).toContain("You already have a membership.");
    fireEvent.click(screen.getByRole("button", { name: "Manage billing" }));
    await waitFor(() => expect(window.location.hash).toBe("#billing-portal"));
    expect(ask).toHaveBeenCalledWith("/api/stripe/portal", expect.objectContaining({ method: "POST" }));
    expect(popup).not.toHaveBeenCalled();
  });

  it("a portal that cannot be opened says so, and can be asked for again", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "boom" }), { status: 500 })));
    render(<AlreadyMember />);
    fireEvent.click(screen.getByRole("button", { name: "Manage billing" }));
    expect((await screen.findByRole("alert")).textContent).not.toBe("");
    expect((screen.getByRole("button", { name: "Manage billing" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
