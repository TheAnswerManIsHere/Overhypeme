/**
 * The keyboard-focus foundation (Issue #1596, launch accessibility pass,
 * increment 1): where focus goes on a route change, how a window built
 * without the shared dialog holds focus, and how a clickable row answers the
 * keyboard. The behaviour in a real browser is e2e/a11yFoundation.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef, useState } from "react";
import { routeFocusTarget, mainHeading, dialogOpen } from "./routeFocus";
import { activateOnKey, containTab, useDialogFocus, useFocusWhenLost } from "./dialogFocus";

// jsdom lays nothing out; an element counts as visible here unless it says otherwise.
beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (this.closest("[data-hidden]") ? [] : [{}]) as unknown as DOMRectList;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

describe("where focus goes after a route change", () => {
  it("is the page's main heading, except at a Profile section or the credit pack, which keep their place", () => {
    expect(routeFocusTarget("/top-facts", "")).toEqual({ kind: "heading" });
    expect(routeFocusTarget("/profile", "#membership")).toEqual({ kind: "section", id: "membership" });
    expect(routeFocusTarget("/profile", "#not-a-section")).toEqual({ kind: "heading" });
    expect(routeFocusTarget("/pricing", "#credits")).toEqual({ kind: "section", id: "credits" });
    expect(routeFocusTarget("/pricing", "")).toEqual({ kind: "heading" });
  });

  it("finds the visible h1 in <main>, never one inside a dialog or a hidden one", () => {
    document.body.innerHTML = `
      <div role="dialog"><h1>Sheet</h1></div>
      <main><h1 data-hidden>Old</h1><h1 id="page">Page</h1></main>`;
    expect(mainHeading()?.id).toBe("page");
  });

  it("knows a dialog is showing only while one is visible", () => {
    document.body.innerHTML = `<div role="dialog" data-hidden></div>`;
    expect(dialogOpen()).toBe(false);
    document.body.innerHTML = `<div aria-modal="true"></div>`;
    expect(dialogOpen()).toBe(true);
  });
});

describe("a window built without the shared dialog", () => {
  function Window({ onEscape }: { onEscape?: () => void }) {
    const ref = useRef<HTMLDivElement>(null);
    useDialogFocus(ref, { onEscape });
    return (
      <div ref={ref} role="dialog">
        <button>First</button>
        <button>Last</button>
      </div>
    );
  }
  function Page({ onEscape }: { onEscape?: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        {open && <Window onEscape={() => { onEscape?.(); setOpen(false); }} />}
      </>
    );
  }

  it("takes focus when it opens, keeps Tab inside, closes on Escape and gives focus back", () => {
    const { getByText, queryByRole } = render(<Page />);
    const opener = getByText("Open");
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(getByText("First"));

    getByText("Last").focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(getByText("First"));
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(getByText("Last"));

    fireEvent.keyDown(document, { key: "Escape" });
    expect(queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("treats the panel itself as an edge when the window opens on it, and never ends at a control Tab skips", () => {
    document.body.innerHTML = `
      <div id="panel" role="dialog" tabindex="-1">
        <button id="first">First</button>
        <button id="last">Last</button>
        <a href="/x" id="skipped" tabindex="-1">Not a Tab stop</a>
      </div>`;
    const panel = document.getElementById("panel")!;
    panel.focus();
    const back = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, cancelable: true });
    expect(containTab(back, panel)).toBe(true);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe("last");

    panel.focus();
    containTab(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }), panel);
    expect(document.activeElement?.id).toBe("first");

    // From the last real Tab stop, Tab wraps; the tabindex="-1" link after it is not the edge.
    document.getElementById("last")!.focus();
    containTab(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }), panel);
    expect(document.activeElement?.id).toBe("first");
  });

  it("leaves Tab alone inside another window opened over it", () => {
    document.body.innerHTML = `
      <div id="mine" role="dialog"><button>Mine</button></div>
      <div role="dialog"><button id="other">Other</button></div>`;
    (document.getElementById("other") as HTMLElement).focus();
    const e = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    expect(containTab(e, document.getElementById("mine")!)).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });
});

describe("a clickable row that holds other controls", () => {
  it("answers Enter and Space on itself, and leaves keys on a control inside it alone", () => {
    const activate = vi.fn();
    const { getByTestId, getByText } = render(
      <div data-testid="row" tabIndex={0} onKeyDown={activateOnKey(activate)}>
        <button>Retry</button>
      </div>,
    );
    fireEvent.keyDown(getByTestId("row"), { key: "Enter" });
    fireEvent.keyDown(getByTestId("row"), { key: " " });
    expect(activate).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(getByText("Retry"), { key: "Enter" });
    fireEvent.keyDown(getByTestId("row"), { key: "a" });
    expect(activate).toHaveBeenCalledTimes(2);
  });
});

describe("a form replaced by its result", () => {
  function Result() {
    const ref = useRef<HTMLDivElement>(null);
    useFocusWhenLost(ref, true);
    return <div ref={ref} data-testid="result">Sent.</div>;
  }
  function Form() {
    const [sent, setSent] = useState(false);
    return (
      <>
        <button data-testid="elsewhere">Elsewhere</button>
        {sent ? <Result /> : <button data-testid="send" onClick={() => setSent(true)}>Send</button>}
      </>
    );
  }

  it("puts focus on the result when the control that had it is gone", () => {
    const { getByTestId } = render(<Form />);
    getByTestId("send").focus();
    fireEvent.click(getByTestId("send"));
    expect(document.activeElement).toBe(getByTestId("result"));
    // A reading position: focusable from script, not a Tab stop.
    expect(getByTestId("result").getAttribute("tabindex")).toBe("-1");
  });

  it("leaves focus alone when it is somewhere else", () => {
    const { getByTestId } = render(<Form />);
    getByTestId("elsewhere").focus();
    fireEvent.click(getByTestId("send"));
    expect(document.activeElement).toBe(getByTestId("elsewhere"));
  });
});
