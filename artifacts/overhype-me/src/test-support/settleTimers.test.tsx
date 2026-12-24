import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { settleTimers } from "./settleTimers";

/** Closes a dialog as Testing Library's own clean-up does, and says whether its last event has been sent. */
function closeDialog() {
  render(
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Closing</DialogTitle>
      </DialogContent>
    </Dialog>,
  );
  const sent = vi.fn();
  screen.getByRole("dialog").addEventListener("focusScope.autoFocusOnUnmount", sent);
  cleanup();
  return sent;
}

describe("the shared timer settling (#2201)", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("outlasts the event a closing dialog sends from a timer", async () => {
    const sent = closeDialog();
    expect(sent).not.toHaveBeenCalled();
    await settleTimers();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("settles real timers when the file ends with fake ones on", async () => {
    const sent = closeDialog();
    vi.useFakeTimers();
    await settleTimers();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("runs at the end of every test file", () => {
    // Read, not imported: the config loads esbuild, which refuses to run under jsdom.
    const config = readFileSync(path.resolve(import.meta.dirname, "../../vitest.config.ts"), "utf8");
    expect(config).toContain('setupFiles: ["./src/test-support/settleTimers.ts"]');
  });
});
