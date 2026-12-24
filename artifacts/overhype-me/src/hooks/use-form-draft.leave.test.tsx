// Leaving a form that keeps its work (docs/plans/PLAN_UPGRADE_RETURN.md, increment 3): saved at once, straight after the last key, and never by a server-backed form.
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { leaveWithWork, onCantSave } from "@/lib/leavingWork";
import { useFormDraft } from "./use-form-draft";

const store = () => ({ load: vi.fn(() => null as { value: string; savedAt: number } | null), save: vi.fn((_v: string): number => 1), clear: vi.fn() });
type P = { value: string; ready?: boolean; enabled?: boolean };
const open = (adapter: ReturnType<typeof store>, start: P, keepOnLeave = true) => {
  const onRestore = vi.fn();
  return { onRestore, ...renderHook((p: P) => useFormDraft<string>({ adapter, isEmpty: (v) => v === "", keepOnLeave, onRestore, ...p }), { initialProps: start }) };
};
const settled = () => act(async () => { await Promise.resolve(); });

describe("leaving", () => {
  it.each(["unmount", "pagehide", "Pricing"] as const)("saves the last key at once by %s", async (way) => {
    const s = store(); const h = open(s, { value: "" });
    await settled();
    h.rerender({ value: "typed" });
    expect(s.save).not.toHaveBeenCalled();
    if (way === "unmount") h.unmount();
    else if (way === "pagehide") window.dispatchEvent(new Event("pagehide"));
    else leaveWithWork(() => undefined);
    expect(s.save).toHaveBeenCalledExactlyOnceWith("typed");
  });

  it("saves words typed and left before the page has drawn again, when nothing was kept before (Issue #2224)", () => {
    const s = store(); const h = open(s, { value: "" });
    h.rerender({ value: "typed" });
    h.unmount();
    expect(s.save).toHaveBeenCalledExactlyOnceWith("typed");
  });

  it("leaves what was kept before as it is when the form is left before showing it", () => {
    const s = store(); s.load.mockReturnValue({ value: "kept", savedAt: 1 });
    const h = open(s, { value: "" });
    h.unmount();
    expect(s.save).not.toHaveBeenCalled();
    expect(s.clear).not.toHaveBeenCalled();
  });

  it("asks before Pricing when the store refuses", async () => {
    const s = store(); s.save.mockImplementation(() => { throw new Error("full"); });
    const h = open(s, { value: "" }); const ask = vi.fn(); const go = vi.fn(); const quiet = onCantSave(ask);
    await settled();
    h.rerender({ value: "typed" });
    leaveWithWork(go);
    expect(go).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledOnce();
    quiet();
  });

  it("saves nothing once sent, before the account is known, or for a form that does not keep its work", async () => {
    for (const [p, keep] of [[{ enabled: false }, true], [{ ready: false }, true], [{}, false]] as const) {
      const s = store(); const h = open(s, { value: "", ...p }, keep);
      await settled();
      h.rerender({ value: "typed", ...p });
      h.unmount();
      expect(s.save, JSON.stringify(p)).not.toHaveBeenCalled();
    }
  });

  it("restores only once the account is known", async () => {
    const s = store(); s.load.mockReturnValue({ value: "kept", savedAt: 1 });
    const h = open(s, { value: "", ready: false });
    await settled();
    expect(s.load).not.toHaveBeenCalled();
    h.rerender({ value: "", ready: true });
    await waitFor(() => expect(h.onRestore).toHaveBeenCalledWith("kept", 1));
  });
});
