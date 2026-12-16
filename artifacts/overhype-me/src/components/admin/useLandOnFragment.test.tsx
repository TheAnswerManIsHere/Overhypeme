/**
 * The dashboard's links land on a section of an admin screen (#1957): the
 * section may render long after the screen opens, the landing happens once,
 * and it never pulls an admin who has already started reading.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { useRef, type ReactNode } from "react";
import { useLandOnFragment } from "./useFragmentScroll";

function Shell({ path, skip, children }: { path: string; skip?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLandOnFragment(path, ref, skip);
  return <div ref={ref} data-testid="scope">{children}</div>;
}

let scrolled: string[];
beforeEach(() => {
  scrolled = [];
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) { scrolled.push(this.id); });
});
afterEach(() => { window.history.replaceState(null, "", "/"); });

const flush = () => act(async () => { await Promise.resolve(); });

describe("useLandOnFragment", () => {
  it("lands on a section that renders only after a later read, however late", async () => {
    window.history.replaceState(null, "", "/admin/operations#incidents");
    const { rerender } = render(<Shell path="/admin/operations"><p>Reading…</p></Shell>);
    await flush();
    expect(scrolled).toEqual([]);
    // A failed first read, then a retry much later, renders the section.
    rerender(<Shell path="/admin/operations"><section id="incidents">Recent incidents</section></Shell>);
    await flush();
    expect(scrolled).toEqual(["incidents"]);
    // A later refresh re-renders it; the admin is not pulled back.
    rerender(<Shell path="/admin/operations"><section id="incidents">Recent incidents (refreshed)</section><p>more</p></Shell>);
    await flush();
    expect(scrolled).toEqual(["incidents"]);
  });

  it("does not move the page once the admin has started scrolling", async () => {
    window.history.replaceState(null, "", "/admin/operations#incidents");
    const { rerender, getByTestId } = render(<Shell path="/admin/operations"><p>Reading…</p></Shell>);
    await flush();
    getByTestId("scope").dispatchEvent(new Event("wheel"));
    rerender(<Shell path="/admin/operations"><section id="incidents">Recent incidents</section></Shell>);
    await flush();
    expect(scrolled).toEqual([]);
  });

  it("leaves a screen opened without a fragment alone, and stands down where skipped", async () => {
    window.history.replaceState(null, "", "/admin/operations");
    render(<Shell path="/admin/operations"><section id="incidents">x</section></Shell>);
    await flush();
    window.history.replaceState(null, "", "/admin/help/x#incidents");
    render(<Shell path="/admin/help/x" skip><section id="incidents">x</section></Shell>);
    await flush();
    expect(scrolled).toEqual([]);
  });
});
