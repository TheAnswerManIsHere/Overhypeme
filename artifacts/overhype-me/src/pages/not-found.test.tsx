/**
 * @purpose Proves the not-found page (Phase 17, increment 2; F33): one of David's lines, inside the site's frame, with a way back to the facts and no developer wording.
 * @subsystem public-site
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import NotFound from "./not-found";
import { VOICE } from "@/lib/voiceLines";

vi.mock("@/components/layout/Layout", () => ({
  Layout: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div>,
}));

describe("the not-found page", () => {
  afterEach(cleanup);

  it("sits in the site's frame with one of David's lines and a way back", () => {
    render(<NotFound />);
    expect(screen.getByTestId("layout")).toBeTruthy();
    expect(VOICE.notFound.lines).toContain(screen.getByTestId("not-found-line").textContent);
    expect(screen.getByRole("link").getAttribute("href")).toBe("/");
    expect(screen.queryByText(/router/i)).toBeNull();
  });
});
