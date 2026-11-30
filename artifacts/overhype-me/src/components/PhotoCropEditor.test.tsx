/**
 * The crop screen's guidance tells the truth about what is saved (#1215): the
 * saved photo is the whole square on the stage, dimmed corners included, and the
 * circle only shows how it looks as a round picture — so the words must never
 * say that the circle alone is what is saved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PhotoCropEditor } from "./PhotoCropEditor";

const WORDINGS = { self: { version: "v-self", text: "This photo shows me." }, friend: { version: "v-friend", text: "I have permission." } };
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    url === "/api/photo-confirmation" ? new Response(JSON.stringify(WORDINGS)) : new Response("{}", { status: 404 })));
});

// The zoom slider measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderEditor() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PhotoCropEditor
        file={new File(["x"], "photo.jpg", { type: "image/jpeg" })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onDecodeError={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("PhotoCropEditor photo confirmation (launch Phase 14, increment 5)", () => {
  it("shows the server's wording, and \"Use this photo\" stays off until it is ticked", async () => {
    renderEditor();
    expect(await screen.findByText("This photo shows me.")).toBeTruthy();
    const confirm = screen.getByTestId("photo-crop-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    const box = screen.getByTestId("photo-crop-confirmation-box") as HTMLInputElement;
    await waitFor(() => expect(box.disabled).toBe(false));
    fireEvent.click(box);
    expect(box.checked).toBe(true);
  });
});

describe("PhotoCropEditor guidance", () => {
  it("says the whole square is saved", () => {
    renderEditor();
    expect(screen.getByText(/the whole square is saved/i)).toBeTruthy();
  });

  it("never claims the circle alone is what is saved", () => {
    renderEditor();
    const text = screen.getByTestId("photo-crop-editor").textContent ?? "";
    expect(text).not.toMatch(/(in|inside) the circle is (your|what)/i);
    expect(text).not.toMatch(/square inside the circle/i);
  });
});
