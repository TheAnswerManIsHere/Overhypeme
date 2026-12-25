/**
 * @purpose The admin Credits panel (launch Phase 7, increment 1): it shows the balance and the ledger, asks for a note before an adjustment, and keeps the same adjustment id across a retry so the server applies it once.
 * @subsystem membership
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UserCredits } from "./UserCredits";

afterEach(() => vi.unstubAllGlobals());

const ENTRIES = [
  { id: 3, kind: "deficit_repay", credits: -1, note: null, actorLabel: null, createdAt: "2026-11-26T10:00:00.000Z" },
  { id: 4, kind: "pack_grant", credits: 10, note: null, actorLabel: null, createdAt: "2026-11-26T09:00:00.000Z" },
  { id: 2, kind: "admin_grant", credits: 3, note: "Support goodwill", actorLabel: "Admin Tester", createdAt: "2026-11-25T10:00:00.000Z" },
  { id: 1, kind: "free_grant", credits: 1, note: null, actorLabel: null, createdAt: "2026-11-24T10:00:00.000Z" },
  { id: 6, kind: "picture_return", credits: 1, note: null, actorLabel: null, createdAt: "2026-11-23T11:00:00.000Z" },
  { id: 5, kind: "picture_spend", credits: -1, note: null, actorLabel: null, createdAt: "2026-11-23T10:00:00.000Z" },
];

function stub(postResponses: Array<{ status: number; body: unknown }>) {
  const posts: Array<{ credits: number; note: string; requestId: string }> = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    if (!url.startsWith("/api/admin/users/u1/credits")) throw new Error(`unexpected ${url}`);
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      const next = postResponses.shift()!;
      return { ok: next.status < 400, status: next.status, json: async () => next.body } as Response;
    }
    return { ok: true, status: 200, json: async () => ({ balance: 4, entries: ENTRIES }) } as Response;
  });
  vi.stubGlobal("fetch", fn);
  return posts;
}

describe("UserCredits", () => {
  it("pages the whole ledger with Show more, each entry once, and says how many of how many it shows (PLAN_ADMIN_USERS_SUPPORT.md increment 2)", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(url);
      const offset = Number(new URL(url, "http://x").searchParams.get("offset") ?? "0");
      const page = offset === 0 ? ENTRIES.slice(0, 4) : ENTRIES.slice(4);
      return { ok: true, status: 200, json: async () => ({ balance: 4, entries: page, total: ENTRIES.length }) } as Response;
    }));
    render(<UserCredits userId="u1" />);
    expect((await screen.findByTestId("admin-user-credits-count")).textContent).toBe("Showing 4 of 6");
    fireEvent.click(screen.getByTestId("admin-user-credits-more"));
    await waitFor(() => expect(screen.getByTestId("admin-user-credits-count").textContent).toBe("Showing 6 of 6"));
    expect(screen.queryByTestId("admin-user-credits-more")).toBeNull();
    expect(urls).toEqual(["/api/admin/users/u1/credits?offset=0", "/api/admin/users/u1/credits?offset=4"]);
  });

  it("shows the balance and each ledger entry with who made it and why", async () => {
    stub([]);
    render(<UserCredits userId="u1" />);
    expect((await screen.findByTestId("admin-user-credits-balance")).textContent).toBe("4");
    expect(screen.getByText("Overhype.me support added Hypium to your account")).toBeTruthy();
    expect(screen.getByText("by Admin Tester")).toBeTruthy();
    expect(screen.getByText(/Support goodwill/)).toBeTruthy();
    expect(screen.getByText("Free Hypium for verifying your account")).toBeTruthy();
  });

  it("names every kind of change in words, never as a ledger code (Issue #1461; AI Image wording, #1491)", async () => {
    stub([]);
    render(<UserCredits userId="u1" />);
    await screen.findByTestId("admin-user-credits-balance");
    expect(screen.getByText("You bought 1 Hypium pack")).toBeTruthy();
    expect(screen.getByText("Used to pay off a balance that had gone below zero")).toBeTruthy();
    // An AI Image's two kinds read "AI Image", never "Picture" (#1491); a spend alone is never called a generation.
    expect(screen.getByText("You spent 1 Hy on an AI Image")).toBeTruthy();
    expect(screen.getByText("Your AI Image couldn't be made, so we returned the 1 Hy it cost")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/pack_grant|deficit_repay|admin_grant|free_grant|picture_spend|picture_return|Picture/);
  });

  it("needs a whole number and a note; a failed save is retried with the same adjustment id", async () => {
    const posts = stub([
      { status: 500, body: { error: "The adjustment could not be saved." } },
      { status: 200, body: { applied: true, balance: 6 } },
    ]);
    render(<UserCredits userId="u1" />);
    await screen.findByTestId("admin-user-credits-balance");
    const button = screen.getByRole("button", { name: /Adjust Hypium/ });
    fireEvent.change(screen.getByLabelText("Hypium to add or remove"), { target: { value: "2" } });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Why this adjustment is made"), { target: { value: "Goodwill" } });
    expect((button as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(button);
    expect(await screen.findByText("The adjustment could not be saved.")).toBeTruthy();
    fireEvent.click(button);
    expect(await screen.findByText("Saved. The balance is now 6.")).toBeTruthy();
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[0]).toEqual({ credits: 2, note: "Goodwill", requestId: posts[1]!.requestId });
  });
});
