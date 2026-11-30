/**
 * The "Already have an account?" step says what each choice does (#1396).
 *
 * @purpose Proves the step tells a returning member which button adds this Google or Apple account to their existing account and a new person which one starts a new account, naming both buttons as labelled; and that the sign-in screen behind "Sign in and connect it" lists the usual ways in and says what happens once they sign in — for either provider; and that the step's explainer shows only while its two buttons show, coming back with "Back" (#1400).
 * @subsystem accounts-auth
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("wouter", () => ({
  Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/PausedWhenReadOnly", () => ({ PausedWhenReadOnly: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import SignInConnect from "./SignInConnect";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function pendingFor(provider: "google" | "apple") {
  fetchMock.mockResolvedValue(new Response(JSON.stringify({
    provider,
    email: "alex@example.com",
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    signedIn: null,
  }), { status: 200, headers: { "content-type": "application/json" } }));
}

/** The text of an element, whitespace collapsed, so assertions read as the screen does. */
function textOf(el: Element): string {
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

describe("SignInConnect — the step says what each choice does (#1396)", () => {
  for (const [provider, name, other] of [["google", "Google", "Apple"], ["apple", "Apple", "Google"]] as const) {
    it(`names both buttons and what each does, for ${name}`, async () => {
      pendingFor(provider);
      render(<SignInConnect />);
      const step = await screen.findByTestId("sign-in-connect-explainer");
      expect(textOf(step)).toBe(
        `Already have an Overhype.me account? Choose Sign in and connect it to add this ${name} account to it, so either one signs you in. ` +
        `New to Overhype.me? Choose Create a new account to start a new account with this ${name} account.`,
      );
      // The copy names the buttons exactly as they are labelled.
      expect(textOf(screen.getByTestId("sign-in-connect-existing")).toLowerCase()).toBe("sign in and connect it");
      expect(textOf(screen.getByTestId("sign-in-connect-create")).toLowerCase()).toBe("create a new account");
    });

    it(`lists the usual ways in and what happens next, for ${name}`, async () => {
      pendingFor(provider);
      render(<SignInConnect />);
      fireEvent.click(await screen.findByTestId("sign-in-connect-existing"));
      await waitFor(() => expect(screen.getByTestId("sign-in-connect-choose")).toBeTruthy());
      expect(textOf(screen.getByTestId("sign-in-connect-choose-explainer"))).toBe(
        `Sign in to your Overhype.me account the way you usually do: with your email and password, with another ${name} account, or with ${other}. ` +
        `Once you're signed in, we'll connect this ${name} account to that same account.`,
      );
    });

    it(`shows the step's explainer only while its two buttons show, for ${name} (#1400)`, async () => {
      pendingFor(provider);
      render(<SignInConnect />);
      fireEvent.click(await screen.findByTestId("sign-in-connect-existing"));
      await waitFor(() => expect(screen.getByTestId("sign-in-connect-choose")).toBeTruthy());
      // The sign-in screen keeps its own line, not the step's line about buttons it no longer has.
      expect(screen.queryByTestId("sign-in-connect-explainer")).toBeNull();
      expect(screen.queryByTestId("sign-in-connect-existing")).toBeNull();
      expect(screen.getByTestId("sign-in-connect-choose-explainer")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await waitFor(() => expect(screen.getByTestId("sign-in-connect-explainer")).toBeTruthy());
      expect(screen.getByTestId("sign-in-connect-existing")).toBeTruthy();
      expect(screen.queryByTestId("sign-in-connect-choose-explainer")).toBeNull();
    });
  }
});
