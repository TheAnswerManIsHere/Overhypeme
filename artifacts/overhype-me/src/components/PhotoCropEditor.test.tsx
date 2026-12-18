/**
 * The crop screen's guidance tells the truth about what is saved (#1215): the
 * saved photo is the whole square on the stage, dimmed corners included, and the
 * circle only shows how it looks as a round picture — so the words must never
 * say that the circle alone is what is saved.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PhotoCropEditor } from "./PhotoCropEditor";

// The zoom slider measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(() => cleanup());

function renderEditor() {
  render(
    <PhotoCropEditor
      file={new File(["x"], "photo.jpg", { type: "image/jpeg" })}
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
      onDecodeError={vi.fn()}
    />,
  );
}

describe("PhotoCropEditor guidance", () => {
  it("says the whole square is saved", () => {
    renderEditor();
    expect(screen.getByText(/the whole square is saved/i)).toBeTruthy();
  });

  it("names both uses of the square: Overhypes and memes (Issue #2002)", () => {
    renderEditor();
    expect(screen.getByText(/Overhypes and memes use the square/)).toBeTruthy();
  });

  it("never claims the circle alone is what is saved", () => {
    renderEditor();
    const text = screen.getByTestId("photo-crop-editor").textContent ?? "";
    expect(text).not.toMatch(/(in|inside) the circle is (your|what)/i);
    expect(text).not.toMatch(/square inside the circle/i);
  });
});

describe("PhotoCropEditor busy label (PLAN_PROFILE_PHOTO_CHECK.md)", () => {
  const props = { file: new File(["x"], "photo.jpg", { type: "image/jpeg" }), onConfirm: vi.fn(), onCancel: vi.fn(), onDecodeError: vi.fn() };
  it("says Uploading… while busy by default", () => {
    render(<PhotoCropEditor {...props} busy />);
    expect(screen.getByTestId("photo-crop-editor").textContent).toContain("Uploading…");
  });
  it("says what the parent asks while the photo is checked", () => {
    render(<PhotoCropEditor {...props} busy busyLabel="Checking your photo…" />);
    expect(screen.getByTestId("photo-crop-editor").textContent).toContain("Checking your photo…");
  });
});

describe("PhotoCropEditor after the photo check refused the photo (#1836)", () => {
  const props = { file: new File(["x"], "photo.jpg", { type: "image/jpeg" }), onConfirm: vi.fn(), onCancel: vi.fn(), onDecodeError: vi.fn() };

  it("offers a different photo instead of the same one, and hands back to the parent", () => {
    const onChooseAnother = vi.fn();
    const onConfirm = vi.fn();
    render(<PhotoCropEditor {...props} onConfirm={onConfirm} refused onChooseAnother={onChooseAnother} error="Sorry, we can't use this." />);
    const text = screen.getByTestId("photo-crop-editor").textContent ?? "";
    expect(text).toContain("Upload a different photo");
    expect(text).not.toContain("Use this photo");
    expect(screen.queryByTestId("photo-crop-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("photo-crop-choose-another"));
    expect(onChooseAnother).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("still offers Use this photo when nothing was refused", () => {
    render(<PhotoCropEditor {...props} error="The upload broke." onChooseAnother={vi.fn()} />);
    expect(screen.getByTestId("photo-crop-confirm").textContent).toContain("Use this photo");
    expect(screen.queryByTestId("photo-crop-choose-another")).toBeNull();
  });
});
