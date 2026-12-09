/**
 * FactExamples — the fact page's "See it drawn" block (launch Phase 7,
 * increment 3): the invitation depends on whether the visitor is signed in,
 * each link opens the Overhype page on its gag, and a fact with no examples
 * renders nothing.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { FactExamples } from "./FactExamples";

const examples = [
  { gagId: 9, description: "{NAME} juggles comets.", imageUrl: "/api/member-pictures/examples/41/image" },
  { gagId: 10, description: null, imageUrl: "/api/member-pictures/examples/42/image" },
];

describe("FactExamples", () => {
  it("invites a signed-out visitor to sign up, reads the description in their name, and links each to its gag", () => {
    render(<FactExamples factId={7} examples={examples} signedIn={false} name="Sam" pronouns="she/her" />);
    expect(screen.getByTestId("fact-examples-invite").textContent).toMatch(/sign up free/i);
    expect(screen.getByTestId("fact-example-description").textContent).toBe("Sam juggles comets.");
    const links = screen.getAllByTestId("fact-example-make");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/facts/7/overhype?gag=9", "/facts/7/overhype?gag=10"]);
    expect(links[0]!.textContent).toMatch(/sign up for a free one/i);
    // No example carries an action of its own; the only buttons are the
    // prototype's cut-out switch, below the examples (Issue #1733).
    for (const fig of screen.getAllByTestId("fact-example")) expect(fig.querySelectorAll("button")).toHaveLength(0);
  });

  it("says Make yours to a signed-in member", () => {
    render(<FactExamples factId={7} examples={examples} signedIn name="Sam" />);
    expect(screen.getAllByTestId("fact-example-make")[0]!.textContent).toMatch(/make yours/i);
  });

  it("renders nothing for a fact with no examples", () => {
    const { container } = render(<FactExamples factId={7} examples={[]} signedIn={false} name="Sam" />);
    expect(container.innerHTML).toBe("");
  });
});
