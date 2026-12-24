/**
 * @purpose Focus on navigation (Issue #1596): a change of page puts focus on the new page's main heading, waiting for a page that loads late and for an open window to close, never on the first load and never away from what the reader or the page has focused since; an arrival at the credit pack or a Profile section puts it in that section instead, on a first load, from the same page and each time again. That the page's own link and the app's one mount reach this in a browser is `e2e/a11yFoundation.spec.ts`'s.
 * @subsystem frontend-shell
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { useRouteFocus } from "./routeFocus";

// jsdom lays nothing out; an element counts as visible here unless it says otherwise.
beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (this.closest("[data-hidden]") ? [] : [{}]) as unknown as DOMRectList;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState(null, "", "/"); });

function App({ at, children }: { at: string; children?: ReactNode }) {
  useRouteFocus(at);
  return <><a href="/fresh" id="link">Fresh</a><main>{children}</main></>;
}
/** Long enough for a change on the page to be seen and focus moved, a frame later. */
const settled = () => act(() => new Promise((r) => setTimeout(r, 60)));
const focused = () => document.activeElement?.id || document.activeElement?.tagName.toLowerCase();

/** Goes to `path` as a link in the app does: the address changes, then the page is drawn. */
async function go(path: string, page: ReactNode, rerender: (ui: ReactNode) => void) {
  act(() => {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  rerender(<App at={path.split("#")[0]!}>{page}</App>);
  await settled();
}

describe("after a link to another page", () => {
  async function onHot() {
    const { rerender } = render(<App at="/hot"><h1 id="hot">Hot</h1></App>);
    await settled();
    expect(focused(), "a first load leaves focus alone").toBe("body");
    document.getElementById("link")!.focus();
    return rerender;
  }

  it("focus is on the new page's heading", async () => {
    await go("/fresh", <h1 id="fresh">Fresh</h1>, await onHot());
    expect(focused()).toBe("fresh");
  });

  it("it waits for a page that loads late, and for a window to close", async () => {
    const rerender = await onHot();
    await go("/fresh", <p>Loading</p>, rerender);
    expect(focused()).toBe("link");
    rerender(<App at="/fresh"><h1 id="fresh">Fresh</h1><div role="dialog" /></App>);
    await settled();
    expect(focused()).toBe("link");
    rerender(<App at="/fresh"><h1 id="fresh">Fresh</h1></App>);
    await settled();
    expect(focused()).toBe("fresh");
  });

  it("it is not taken from a field the page has focused itself", async () => {
    const rerender = await onHot();
    await go("/fresh", <p>Loading</p>, rerender);
    rerender(<App at="/fresh"><input id="search" ref={(el) => el?.focus()} /><h1 id="fresh">Fresh</h1></App>);
    await settled();
    expect(focused()).toBe("search");
  });
});

describe("arriving at a section", () => {
  it.each([
    ["the credit pack", "/pricing", "credits"],
    ["a Profile section", "/profile", "membership"],
  ])("%s takes focus, from another page, from the same one, and again", async (_what, path, id) => {
    const page = <><h1 id="title">Title</h1><section id={id} /></>;
    const { rerender } = render(<App at="/hot"><h1 id="hot">Hot</h1></App>);
    await go(`${path}#${id}`, page, rerender);
    expect(focused()).toBe(id);
    for (let again = 0; again < 2; again++) {
      document.getElementById("link")!.focus();
      await go(`${path}#${id}`, page, rerender);
      expect(focused()).toBe(id);
    }
  });

  it("a first load at the section's address does too", async () => {
    window.history.replaceState(null, "", "/pricing#credits");
    render(<App at="/pricing"><h1 id="title">Title</h1><section id="credits" /></App>);
    await settled();
    expect(focused()).toBe("credits");
  });
});
