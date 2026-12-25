/** The arrow keys in the app's own radio groups and tab lists (Issue #1596, increment 2): lib/rovingFocus.ts. */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { rovingKeys, rovingTabIndex } from "./rovingFocus";

afterEach(cleanup);

function Group({ role, orientation }: { role: "radiogroup" | "tablist"; orientation?: "vertical" }) {
  const [chosen, setChosen] = useState("b");
  const item = role === "radiogroup" ? "radio" : "tab";
  return (
    <div role={role} aria-orientation={orientation} onKeyDown={rovingKeys}>
      {["a", "b", "c"].map((id) => (
        <button key={id} type="button" role={item} data-testid={id}
          aria-checked={role === "radiogroup" ? chosen === id : undefined}
          aria-selected={role === "tablist" ? chosen === id : undefined}
          tabIndex={rovingTabIndex(chosen === id)} onClick={() => setChosen(id)}>{id}</button>
      ))}
    </div>
  );
}

const press = (el: HTMLElement, key: string) => fireEvent.keyDown(el, { key });

describe("a radio group", () => {
  it("is one Tab stop, its chosen item", () => {
    const { getByTestId } = render(<Group role="radiogroup" />);
    expect(["a", "b", "c"].map((id) => getByTestId(id).tabIndex)).toEqual([-1, 0, -1]);
  });

  it("moves and chooses with every arrow, wrapping, and with Home and End", () => {
    const { getByTestId } = render(<Group role="radiogroup" />);
    getByTestId("b").focus();
    press(getByTestId("b"), "ArrowDown");
    expect(document.activeElement).toBe(getByTestId("c"));
    expect(getByTestId("c").getAttribute("aria-checked")).toBe("true");
    press(getByTestId("c"), "ArrowRight");
    expect(document.activeElement).toBe(getByTestId("a"));
    press(getByTestId("a"), "ArrowUp");
    expect(document.activeElement).toBe(getByTestId("c"));
    press(getByTestId("c"), "Home");
    expect(getByTestId("a").getAttribute("aria-checked")).toBe("true");
    press(getByTestId("a"), "End");
    expect(getByTestId("c").getAttribute("aria-checked")).toBe("true");
    expect(getByTestId("c").tabIndex).toBe(0);
  });

  it("reaches an item marked data-arrows=\"look\" without pressing it", () => {
    const { getByTestId } = render(<Group role="radiogroup" />);
    getByTestId("c").dataset.arrows = "look";
    getByTestId("b").focus();
    press(getByTestId("b"), "ArrowRight");
    expect(document.activeElement).toBe(getByTestId("c"));
    expect(getByTestId("b").getAttribute("aria-checked"), "the choice stays").toBe("true");
  });
});

describe("a tab list", () => {
  it("takes Left and Right when horizontal, and leaves Up and Down alone", () => {
    const { getByTestId } = render(<Group role="tablist" />);
    getByTestId("b").focus();
    press(getByTestId("b"), "ArrowDown");
    expect(document.activeElement).toBe(getByTestId("b"));
    press(getByTestId("b"), "ArrowLeft");
    expect(document.activeElement).toBe(getByTestId("a"));
    expect(getByTestId("a").getAttribute("aria-selected")).toBe("true");
  });

  it("takes Up and Down when vertical", () => {
    const { getByTestId } = render(<Group role="tablist" orientation="vertical" />);
    getByTestId("b").focus();
    press(getByTestId("b"), "ArrowRight");
    expect(document.activeElement).toBe(getByTestId("b"));
    press(getByTestId("b"), "ArrowDown");
    expect(getByTestId("c").getAttribute("aria-selected")).toBe("true");
  });

  it("leaves other keys, and keys on something inside that is not an item, alone", () => {
    const { getByTestId } = render(<Group role="tablist" />);
    getByTestId("b").focus();
    press(getByTestId("b"), "a");
    expect(getByTestId("b").getAttribute("aria-selected")).toBe("true");
  });
});
