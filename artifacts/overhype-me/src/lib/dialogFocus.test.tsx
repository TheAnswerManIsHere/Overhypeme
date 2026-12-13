/** A window's Tab stops and an inline reveal's focus (Issue #1618, increment 2b): lib/dialogFocus.ts. jsdom lays nothing out, so every element is given a box. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { containTab, focusableIn, useRevealFocus } from "./dialogFocus";

beforeAll(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(() => [{}] as unknown as DOMRectList);
});
afterAll(() => vi.restoreAllMocks());
afterEach(cleanup);

describe("a window's Tab stops", () => {
  it("leave out a disabled control even when it carries a tabindex", () => {
    document.body.innerHTML = `
      <div role="dialog" id="w">
        <button disabled tabindex="0" id="previous">Previous</button>
        <button id="close">Close</button>
        <button disabled tabindex="0" id="save">Save</button>
      </div>`;
    const w = document.getElementById("w")!;
    expect(focusableIn(w).map((el) => el.id)).toEqual(["close"]);
  });

  it("Tab from the window itself reaches its first enabled control", () => {
    document.body.innerHTML = `
      <div role="dialog" id="w" tabindex="-1">
        <button disabled tabindex="0">Previous</button>
        <button id="close">Close</button>
      </div>`;
    const w = document.getElementById("w")!;
    w.focus();
    const e = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    expect(containTab(e, w)).toBe(true);
    expect(document.activeElement?.id).toBe("close");
  });
});

function Reveal() {
  const [open, setOpen] = useState(false);
  const { panel, opener } = useRevealFocus<HTMLDivElement>(open);
  if (!open) return <button ref={opener} onClick={() => setOpen(true)}>Dismiss</button>;
  return (
    <div ref={panel}>
      <input aria-label="Note" />
      <button onClick={() => setOpen(false)}>Cancel</button>
    </div>
  );
}

describe("an inline reveal", () => {
  it("moves focus into what it reveals, and back to its button when that closes", () => {
    const { getByRole } = render(<Reveal />);
    const dismiss = getByRole("button", { name: "Dismiss" });
    dismiss.focus();
    // The browser drops focus to the body when the focused button is removed; jsdom does too.
    act(() => { fireEvent.click(dismiss); });
    expect(document.activeElement).toBe(getByRole("textbox", { name: "Note" }));
    const cancel = getByRole("button", { name: "Cancel" });
    cancel.focus();
    act(() => { fireEvent.click(cancel); });
    expect(document.activeElement).toBe(getByRole("button", { name: "Dismiss" }));
  });

  it("leaves focus the reader has put elsewhere", () => {
    const { getByRole } = render(<><Reveal /><button>Elsewhere</button></>);
    const elsewhere = getByRole("button", { name: "Elsewhere" });
    act(() => { fireEvent.click(getByRole("button", { name: "Dismiss" })); });
    elsewhere.focus();
    act(() => { fireEvent.click(getByRole("button", { name: "Cancel" })); });
    expect(document.activeElement).toBe(elsewhere);
  });
});
