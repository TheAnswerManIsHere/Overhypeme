/**
 * @purpose The Invites screen's Admit box (issue #1828; plan docs/plans/PLAN_SEED_ADMIT_EXISTING.md, *Testing Plan*): Admit posts the one address to its own endpoint, shows the invite number it answers with and re-reads the list, which then shows the joined row; each refusal reaches the screen in the server's plain words; a lost connection never says nothing changed; the list's date column reads "Sent or admitted".
 * @subsystem admin-console
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
import AdminInvites from "./invites";
import type { InviteRow } from "./invitesModel";

const joined: InviteRow = {
  id: 7, email: "old@test.local", status: "joined", sentAt: "2026-12-12T10:00:00Z", openedAt: null, joinedAt: "2026-12-12T10:00:00Z",
  joinedEmail: "old@test.local", joinedAccountDeleted: false, revokedAt: null, expiresAt: "2026-12-12T10:00:00Z",
};

let rows: InviteRow[];
let listReads: number;
let posts: Array<{ url: string; body: unknown }>;
let admitAnswer: () => Promise<Response>;
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  rows = [];
  listReads = 0;
  posts = [];
  admitAnswer = () => { rows = [joined]; return json({ admitted: true, inviteId: 7 }); };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "POST") {
      posts.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      if (url === "/api/admin/invites/admit") return admitAnswer();
      return json({ error: "no" }, 409);
    }
    if (url === "/api/admin/invites") { listReads++; return json({ invites: rows }); }
    return json({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function admit(address: string) {
  render(<AdminInvites />);
  fireEvent.change(await screen.findByTestId("invites-admit-address"), { target: { value: address } });
  fireEvent.click(screen.getByTestId("invites-admit-button"));
  return screen.findByTestId("invites-admit-note");
}

describe("Admit an existing account", () => {
  it("posts the one address to its own endpoint, shows the invite number and refreshes the list to the joined row", async () => {
    const note = await admit("  old@test.local ");
    expect(note.textContent).toBe("Admitted — invite #7");
    expect(posts).toEqual([{ url: "/api/admin/invites/admit", body: { address: "old@test.local" } }]);
    await waitFor(() => expect(listReads).toBe(2));
    expect((await screen.findByTestId("invites-list")).textContent).toContain("old@test.local");
    expect(screen.getByTestId("invites-list").textContent).toContain("Joined");
    expect(screen.getByTestId("invites-list").textContent).toContain("Sent or admitted");
  });

  it.each([
    ["no_account", 404, "No account uses this address. Send an invite instead."],
    ["ambiguous", 409, "More than one account uses this address. Find the right one in Admin → Users."],
    ["admin", 409, "This is an admin account. It doesn't need an invite."],
    ["already_in", 409, "This account already has an invite recorded."],
    ["leaving", 409, "This account is being deleted."],
    ["invalid", 400, "Not a valid email address."],
  ])("says %s in plain words and leaves the list alone", async (outcome, status, words) => {
    admitAnswer = () => json({ error: words, code: "X", outcome }, status);
    const note = await admit("someone@test.local");
    expect(note.textContent).toBe(words);
    expect(note.getAttribute("role")).toBe("alert");
    expect(listReads).toBe(1);
  });

  it("a lost connection says the outcome is unknown, never that nothing changed", async () => {
    admitAnswer = () => Promise.reject(new TypeError("Failed to fetch"));
    const note = await admit("someone@test.local");
    expect(note.textContent).toMatch(/don't know whether the account was admitted/);
    expect(note.textContent).not.toMatch(/nothing.*changed/i);
  });
});
