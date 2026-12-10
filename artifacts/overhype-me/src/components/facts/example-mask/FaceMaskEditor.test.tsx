/**
 * The moderator's face cut-out editor (Issue #1733; plan PLAN_EXAMPLE_MASK_HARDENING.md): a saved placement past the picture's edge loads exactly as saved; a handle drawn moved in from the edge does not jump when it is first dragged; a save or a clear tells the page so it re-reads whether the fact may go live; the label's colour (Issue #1780) is a change of its own, sent with the save and shown again on reopen, while a placement with no colour opens with nothing to save.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FaceMaskEditor } from "./FaceMaskEditor";

const FRAME = { width: 400, height: 600 };
/** Saved with the oval's corner at the picture's right edge: its grip is drawn moved in. */
const saved = { oval: { x: 0.8, y: 0.3, w: 0.2, h: 0.3 }, label: { x: 0.1, y: 0.8, w: 0.5, h: 0.08 }, bend: null, rotation: 45, tip: null };

let fetchMock: ReturnType<typeof vi.fn>;
/** What the server holds: the GET answers it, a PUT replaces it. */
let stored: unknown;
beforeEach(() => {
  stored = saved;
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") stored = JSON.parse(String(init.body));
    const body = init?.method === "DELETE" ? null : stored;
    return { ok: true, status: 200, json: async () => ({ faceMask: body }) } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => null);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({ ...FRAME, x: 0, y: 0, top: 0, left: 0, right: FRAME.width, bottom: FRAME.height, toJSON: () => undefined }) as DOMRect);
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: () => Promise.resolve([]) } });
  // The picture: decoded at once, 1000 × 1500.
  vi.stubGlobal("Image", function FakeImage() { return { decode: () => Promise.resolve(), naturalWidth: 1000, naturalHeight: 1500, src: "" }; });
  Object.assign(HTMLElement.prototype, { setPointerCapture: () => undefined, hasPointerCapture: () => false, releasePointerCapture: () => undefined });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function mount(onSaved = vi.fn()) {
  render(<FaceMaskEditor attemptId={9007199254740991} imageUrl="/hero.png" onSaved={onSaved} />);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return onSaved;
}
const pos = (id: string) => { const s = (screen.getByTestId(id) as HTMLElement).style; return { left: s.left, top: s.top }; };

describe("the editor, hardened", () => {
  it("loads a saved placement past the edge exactly as saved", async () => {
    await mount();
    expect(pos("face-mask-oval")).toEqual({ left: "80%", top: "30%" });
    expect(screen.getByTestId("face-mask-oval").getAttribute("data-rotation")).toBe("45");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/example-face-masks/9007199254740991");
  });

  it("keeps every handle's touch target in the frame, and a moved-in handle does not jump when grabbed", async () => {
    await mount();
    for (const id of ["face-mask-oval-ne", "face-mask-oval-se", "face-mask-tip", "face-mask-bend", "face-mask-rotate"]) {
      const { left, top } = pos(id);
      const x = (parseFloat(left) / 100) * FRAME.width, y = (parseFloat(top) / 100) * FRAME.height;
      expect(x).toBeGreaterThanOrEqual(22 - 1e-6);
      expect(x).toBeLessThanOrEqual(FRAME.width - 22 + 1e-6);
      expect(y).toBeGreaterThanOrEqual(22 - 1e-6);
      expect(y).toBeLessThanOrEqual(FRAME.height - 22 + 1e-6);
    }
    // Grab the turned oval's corner where it is drawn and move the pointer nowhere: nothing changes.
    const grip = screen.getByTestId("face-mask-oval-ne");
    const { left, top } = pos("face-mask-oval-ne");
    const at = { clientX: (parseFloat(left) / 100) * FRAME.width, clientY: (parseFloat(top) / 100) * FRAME.height, pointerId: 1 };
    const before = { ...pos("face-mask-oval"), w: (screen.getByTestId("face-mask-oval") as HTMLElement).style.width };
    fireEvent.pointerDown(grip, at);
    fireEvent.pointerMove(grip.parentElement!, at);
    fireEvent.pointerUp(grip.parentElement!, at);
    const after = { ...pos("face-mask-oval"), w: (screen.getByTestId("face-mask-oval") as HTMLElement).style.width };
    expect(parseFloat(after.left)).toBeCloseTo(parseFloat(before.left), 3);
    expect(parseFloat(after.top)).toBeCloseTo(parseFloat(before.top), 3);
    expect(parseFloat(after.w)).toBeCloseTo(parseFloat(before.w), 3);
  });

  it("tells the page after a save and after a clear", async () => {
    const onSaved = await mount();
    fireEvent.click(screen.getByTestId("face-mask-straighten"));
    await act(async () => { fireEvent.click(screen.getByTestId("face-mask-save")); await new Promise((r) => setTimeout(r, 0)); });
    expect(onSaved).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByTestId("face-mask-clear")); await new Promise((r) => setTimeout(r, 0)); });
    expect(onSaved).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("face-mask-status").textContent).toContain("before it next goes live");
  });
});

describe("the label's colour (Issue #1780)", () => {
  const save = async () => act(async () => { fireEvent.click(screen.getByTestId("face-mask-save")); await new Promise((r) => setTimeout(r, 0)); });
  const puts = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PUT").map(([, init]) => JSON.parse(String((init as RequestInit).body)));

  it("opens a placement saved with no colour as white, with nothing to save", async () => {
    await mount();
    expect(screen.getByTestId("face-mask-color-white").getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByTestId("face-mask-color-input") as HTMLInputElement).value).toBe("#ffffff");
    expect((screen.getByTestId("face-mask-save") as HTMLButtonElement).disabled).toBe(true);
  });

  it("counts a colour-only change, sends it with the save, and shows it again on reopen", async () => {
    await mount();
    fireEvent.click(screen.getByTestId("face-mask-color-black"));
    expect((screen.getByTestId("face-mask-save") as HTMLButtonElement).disabled).toBe(false);
    await save();
    expect(puts()).toEqual([{ ...saved, labelColor: "#000000" }]);
    cleanup();
    await mount();
    expect(screen.getByTestId("face-mask-color-black").getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByTestId("face-mask-save") as HTMLButtonElement).disabled).toBe(true);
  });

  it("takes any colour from the picker, and picking white again leaves nothing to save", async () => {
    await mount();
    fireEvent.change(screen.getByTestId("face-mask-color-input"), { target: { value: "#3366cc" } });
    expect((screen.getByTestId("face-mask-color-input") as HTMLInputElement).value).toBe("#3366cc");
    expect((screen.getByTestId("face-mask-save") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("face-mask-color-white"));
    expect((screen.getByTestId("face-mask-save") as HTMLButtonElement).disabled).toBe(true);
  });
});
