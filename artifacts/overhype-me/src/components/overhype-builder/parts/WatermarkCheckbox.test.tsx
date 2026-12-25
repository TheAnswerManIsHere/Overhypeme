/** Phase 17, increment 5 (F11): a locked watermark box has a button that opens the offer; an unlocked one has none. */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { WatermarkCheckbox } from "./WatermarkCheckbox";

describe("WatermarkCheckbox", () => {
  it("locked: ticked, disabled, and LEGENDARY asks for the offer", () => {
    const onRequestUpgrade = vi.fn();
    render(<WatermarkCheckbox checked={false} onChange={() => {}} canRemove={false} onRequestUpgrade={onRequestUpgrade} />);
    const box = screen.getByTestId("watermark-checkbox-input") as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /go legendary to remove the watermark/i }));
    expect(onRequestUpgrade).toHaveBeenCalledTimes(1);
  });

  it("unlocked: no offer", () => {
    render(<WatermarkCheckbox checked onChange={() => {}} canRemove onRequestUpgrade={() => {}} />);
    expect(screen.queryByTestId("watermark-upgrade")).toBeNull();
  });
});
