/**
 * The handle field (launch Phase 6, increment 5; plan, Admin/User UX Impact,
 * "Onboarding"): the format rule when broken, without asking the server;
 * "taken" and "reserved" said distinctly; available once the server agrees.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { HandleField, useHandleStatus } from "./HandleField";

function Harness({ value }: { value: string }) {
  const status = useHandleStatus(value, "mine", true);
  return <HandleField id="h" value={value} onChange={() => undefined} status={status} />;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the handle field", () => {
  it("states the format rule for a broken handle and asks the server nothing", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(<Harness value="_bad" />);
    expect(screen.getByTestId("h-status").textContent).toMatch(/3–20 lowercase letters/);
    expect(screen.getByTestId("h-status").dataset.state).toBe("refused");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("says reserved without asking, and taken or available as the server says", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
      url.includes("handle=taken1") ? { available: false, reason: "taken", message: "That handle is taken." } : { available: true, handle: "free1" },
    ))));
    const { rerender } = render(<Harness value="admin" />);
    expect(screen.getByTestId("h-status").textContent).toBe("That handle is reserved.");
    rerender(<Harness value="taken1" />);
    await waitFor(() => expect(screen.getByTestId("h-status").textContent).toBe("That handle is taken."));
    rerender(<Harness value="free1" />);
    await waitFor(() => expect(screen.getByTestId("h-status").dataset.state).toBe("available"));
    rerender(<Harness value="mine" />);
    expect(screen.getByTestId("h-status").textContent).toBe("This is your handle.");
  });
});
