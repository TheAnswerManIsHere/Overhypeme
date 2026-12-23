/**
 * @purpose Proves the one pronoun picker says which choice is made, names every custom box, always shows the set it was given, and never lets its own half-filled edit be overwritten by its own echo.
 * @subsystem token-rendering
 */
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { PronounEditor } from "./PronounEditor";

let give: (value: string) => void;
let held = "";
function Holder({ start }: { start: string }) {
  const [value, setValue] = useState(start);
  give = setValue;
  held = value;
  return <PronounEditor value={value} onChange={setValue} />;
}
const chosen = () => screen.getAllByRole("button", { pressed: true }).map((b) => b.textContent);
const box = (name: RegExp) => screen.getByRole("textbox", { name }) as HTMLInputElement;

describe("PronounEditor", () => {
  it("marks the one choice made", () => {
    render(<Holder start="he/him" />);
    expect(chosen()).toEqual(["he/him"]);
    fireEvent.click(screen.getByRole("button", { name: "they/them" }));
    expect(chosen()).toEqual(["they/them"]);
  });

  it("names every custom box, and keeps a half-filled set as it is typed", () => {
    render(<Holder start="he/him" />);
    fireEvent.click(screen.getByRole("button", { name: "custom…" }));
    fireEvent.change(box(/^subject/i), { target: { value: "xe" } });
    fireEvent.change(box(/^object/i), { target: { value: "xem" } });
    fireEvent.change(box(/^possessive adj/i), { target: { value: "xyr" } });
    fireEvent.change(box(/^possessive pro/i), { target: { value: "xyrs" } });
    fireEvent.change(box(/^reflexive/i), { target: { value: "xem" } });
    expect(box(/^subject/i).value).toBe("xe");
    expect(held).toBe("xe|xem|xyr|xyrs|xem|s");
    expect(chosen()).toContain("custom…");
  });

  it("shows a custom set that arrives from outside, over a preset or another set", () => {
    render(<Holder start="he/him" />);
    act(() => give("xe|xem|xyr|xyrs|xemself|s"));
    expect(box(/^subject/i).value).toBe("xe");
    act(() => give("ey|em|eir|eirs|emself|p"));
    expect([box(/^subject/i).value, box(/^reflexive/i).value]).toEqual(["ey", "emself"]);
    act(() => give("she/her"));
    expect(chosen()).toEqual(["she/her"]);
    expect(screen.queryByRole("textbox")).toBeNull();
    // The same set again is shown again.
    act(() => give("ey|em|eir|eirs|emself|p"));
    expect(box(/^subject/i).value).toBe("ey");
  });
});
