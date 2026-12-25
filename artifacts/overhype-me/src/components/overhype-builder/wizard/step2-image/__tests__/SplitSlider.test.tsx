/**
 * The split slider under a mouse: a press on its track lands the split between the nearest two words, and the number
 * beside it says so. (Its keys are `OverhypeBuilderWizard.test.tsx`'s.)
 */
import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SplitSlider } from "../sliders/SplitSlider";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

it("a press on the track commits the nearest split, and the number follows", () => {
  const onChange = vi.fn();
  const { container } = render(<SplitSlider factText="Firearms carry {NAME} for protection." value={3} onChange={onChange} />);
  const root = container.querySelector<HTMLElement>('[data-orientation="horizontal"]')!;
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 20, right: 300, bottom: 20, x: 0, y: 0, toJSON: () => ({}) });
  root.setPointerCapture = () => undefined;
  root.hasPointerCapture = () => true;
  root.releasePointerCapture = () => undefined;
  // Four splits, one to four, across 300 px: 110 is nearest the second.
  fireEvent.pointerDown(root, { clientX: 110, button: 0, pointerId: 1, pointerType: "mouse" });
  fireEvent.pointerUp(root, { clientX: 110, button: 0, pointerId: 1, pointerType: "mouse" });
  expect(onChange).toHaveBeenLastCalledWith(2);
  expect(screen.getByText("2 / 5")).toBeTruthy();
});
