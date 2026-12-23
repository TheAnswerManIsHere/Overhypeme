/**
 * The handle as a Profile save unit (PR #1584 round 4): typing it back while a
 * change is in flight is newer than that change, so leaving asks first.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LEAVE_STAY, UnsavedChangesGuard } from "@/lib/unsavedChanges";
import { HandleCard } from "./HandleCard";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "user-1" }, isLoading: false }) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup() {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("/api/users/me/handle") && init?.method === "PUT") {
      await held;
      return new Response(JSON.stringify({ error: "Refused by the test." }), { status: 409 });
    }
    if (String(url).includes("/api/users/me/handle")) {
      return new Response(JSON.stringify({ handle: "mine", changesLeft: 2, nextChangeAt: null }));
    }
    return new Response(JSON.stringify({ available: true, handle: "newone" }));
  }));
  window.history.replaceState(null, "", "/profile");
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <UnsavedChangesGuard><HandleCard /></UnsavedChangesGuard>
    </QueryClientProvider>,
  );
  return { release };
}

describe("HandleCard as a save unit", () => {
  it("typing the handle back while its change is in flight still asks before leaving", async () => {
    const { release } = setup();
    const field = await screen.findByDisplayValue("mine");
    fireEvent.change(field, { target: { value: "newone" } });
    const button = screen.getByTestId("profile-handle-save");
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    fireEvent.change(field, { target: { value: "mine" } });

    act(() => { window.history.pushState(null, "", "/library"); });
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByText(LEAVE_STAY)).toBeTruthy();
    fireEvent.click(screen.getByText(LEAVE_STAY));

    // Refused: the field holds the handle as it is, so nothing is unsaved.
    await act(async () => { release(); });
    await waitFor(() => expect(screen.getByTestId("profile-handle-save").textContent).toBe("Change handle"));
    act(() => { window.history.pushState(null, "", "/library"); });
    expect(window.location.pathname).toBe("/library");
  });
});
