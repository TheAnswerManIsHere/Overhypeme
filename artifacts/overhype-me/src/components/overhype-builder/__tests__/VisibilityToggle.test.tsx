import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { VisibilityToggle } from "../parts/VisibilityToggle";

/**
 * Regression coverage for the dropped privacy control (the toggle existed only
 * in the retired single-file builder, so every Overhype saved through the shipped
 * builders was public).
 *
 * The load-bearing property is the tier lock: privacy is Legendary-level and
 * `createOverhypeRecord` rejects an explicit `isPublic: false` from anyone below it
 * with a 403, so a lower tier must never be able to *select* Private —
 * otherwise the UI offers a choice the save would refuse.
 */
describe("VisibilityToggle", () => {
  it("defaults to public and lets a legendary viewer switch to private", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <VisibilityToggle isPublic onChange={onChange} canSetPrivate onRequestUpgrade={() => {}} />,
    );

    expect(screen.getByTestId("overhype-visibility-public").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(screen.getByTestId("overhype-visibility-private"));
    expect(onChange).toHaveBeenCalledWith(false);

    rerender(
      <VisibilityToggle
        isPublic={false}
        onChange={onChange}
        canSetPrivate
        onRequestUpgrade={() => {}}
      />,
    );
    expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/only you/i)).toBeTruthy();
  });

  it("switches back to public", () => {
    const onChange = vi.fn();
    render(
      <VisibilityToggle
        isPublic={false}
        onChange={onChange}
        canSetPrivate
        onRequestUpgrade={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId("overhype-visibility-public"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("locks private for a registered viewer: upsells instead of selecting", () => {
    const onChange = vi.fn();
    const onRequestUpgrade = vi.fn();
    render(
      <VisibilityToggle
        isPublic
        onChange={onChange}
        canSetPrivate={false}
        onRequestUpgrade={onRequestUpgrade}
      />,
    );

    const privateBtn = screen.getByTestId("overhype-visibility-private");
    expect(privateBtn.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("LEGENDARY")).toBeTruthy();

    fireEvent.click(privateBtn);
    expect(onRequestUpgrade).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("never reports private for a locked tier, even if handed isPublic=false", () => {
    // Defence in depth: a stale draft or a caller bug must not render a
    // "Private" state — the server would now reject an unentitled caller's
    // explicit request with a 403 rather than silently flipping it back to
    // public, but this component still must not display private as active
    // for a tier its own tier-only lock treats as unentitled.
    render(
      <VisibilityToggle
        isPublic={false}
        onChange={() => {}}
        canSetPrivate={false}
        onRequestUpgrade={() => {}}
      />,
    );
    expect(screen.getByTestId("overhype-visibility-private").getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText(/only you/i)).toBeNull();
    // #432: Public reads as the choice in force, so the control never shows
    // neither pill pressed — the save that follows goes public.
    expect(screen.getByTestId("overhype-visibility-public").getAttribute("aria-pressed")).toBe("true");
  });

  it("stored: a saved private item shows as private whatever the entitlement, and Private does nothing; Public still publishes (PR #1349 round 2)", () => {
    const onChange = vi.fn();
    const onRequestUpgrade = vi.fn();
    render(
      <VisibilityToggle isPublic={false} stored onChange={onChange} canSetPrivate={false} onRequestUpgrade={onRequestUpgrade} />,
    );
    const privateBtn = screen.getByTestId("overhype-visibility-private");
    expect(privateBtn.getAttribute("aria-pressed")).toBe("true");
    expect(privateBtn.getAttribute("aria-disabled")).toBe("false");
    expect(screen.getByText(/only you/i)).toBeTruthy();
    fireEvent.click(privateBtn);
    expect(onRequestUpgrade).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("overhype-visibility-public"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("stored: a saved public item keeps the lock for an unentitled owner", () => {
    const onRequestUpgrade = vi.fn();
    render(<VisibilityToggle isPublic stored onChange={() => {}} canSetPrivate={false} onRequestUpgrade={onRequestUpgrade} />);
    fireEvent.click(screen.getByTestId("overhype-visibility-private"));
    expect(onRequestUpgrade).toHaveBeenCalledTimes(1);
  });

  it("renders the locked Private pill with the opacity-60 dimming class when canSetPrivate is false", () => {
    const { rerender } = render(
      <VisibilityToggle isPublic onChange={() => {}} canSetPrivate={false} onRequestUpgrade={() => {}} />,
    );
    expect(screen.getByTestId("overhype-visibility-private").classList.contains("opacity-60")).toBe(true);
    // The dimming is the lock, not a constant: an entitled viewer's pill is not dimmed.
    rerender(
      <VisibilityToggle isPublic onChange={() => {}} canSetPrivate onRequestUpgrade={() => {}} />,
    );
    expect(screen.getByTestId("overhype-visibility-private").classList.contains("opacity-60")).toBe(false);
  });
});
