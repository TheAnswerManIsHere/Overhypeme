/**
 * @purpose The Invites screen's Admit box (issue #1828; plan docs/plans/PLAN_SEED_ADMIT_EXISTING.md, *Testing Plan*): Admit posts the one address to its own endpoint, shows the invite number it answers with and re-reads the list, which then shows the joined row; each refusal reaches the screen in the server's plain words; a lost connection never says nothing changed, on Admit, Send, Resend and Revoke alike (#2292); the list's date column reads "Sent or admitted". Sending (#1600): one person from three fields or a pasted list, unreadable lines shown before sending and kept, people not sent kept in the box with the name rule's words; the Name column; an unnamed invite's Resend asks for the names.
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
  id: 7, email: "old@test.local", firstName: null, lastName: null, status: "joined", sentAt: "2026-12-12T10:00:00Z", openedAt: null, joinedAt: "2026-12-12T10:00:00Z",
  joinedEmail: "old@test.local", joinedAccountDeleted: false, revokedAt: null, expiresAt: "2026-12-12T10:00:00Z",
};

let rows: InviteRow[];
let listReads: number;
let posts: Array<{ url: string; body: unknown }>;
let admitAnswer: () => Promise<Response>;
let sendAnswer: (body: { people: Array<{ email: string }> }) => Promise<Response>;
let resendAnswer: () => Promise<Response>;
/** The connection drops once the request has gone: the server may have done the work. */
let answerLost: boolean;
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  rows = [];
  answerLost = false;
  listReads = 0;
  posts = [];
  admitAnswer = () => { rows = [joined]; return json({ admitted: true, inviteId: 7 }); };
  sendAnswer = (body) => json({ results: body.people.map((p) => ({ address: p.email, outcome: "sent" })) });
  resendAnswer = () => json({ ok: true });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "POST") {
      posts.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      if (answerLost) throw new TypeError("Failed to fetch");
      if (url === "/api/admin/invites/admit") return admitAnswer();
      if (url === "/api/admin/invites") return sendAnswer(posts[posts.length - 1]!.body as { people: Array<{ email: string }> });
      if (url.endsWith("/resend")) return resendAnswer();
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

const sent: InviteRow = { ...joined, id: 9, email: "sam@test.local", firstName: "Sam", lastName: "Lee", status: "sent", joinedAt: null, joinedEmail: null };

describe("Send invites (#1600)", () => {
  it("sends one person from the three fields and clears them", async () => {
    render(<AdminInvites />);
    fireEvent.change(await screen.findByTestId("invites-first-name"), { target: { value: " Sam " } });
    fireEvent.change(screen.getByTestId("invites-last-name"), { target: { value: "Lee" } });
    expect(screen.getByTestId("invites-send-button")).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByTestId("invites-email"), { target: { value: "sam@test.local" } });
    fireEvent.click(screen.getByTestId("invites-send-button"));
    expect((await screen.findByTestId("invites-results")).textContent).toContain("1 of 1 person sent an invite.");
    expect(posts).toEqual([{ url: "/api/admin/invites", body: { people: [{ firstName: "Sam", lastName: "Lee", email: "sam@test.local" }] } }]);
    expect((screen.getByTestId("invites-first-name") as HTMLInputElement).value).toBe("");
  });

  it("shows an unreadable line before sending, sends the rest, and keeps what wasn't sent in the box", async () => {
    sendAnswer = () => json({ results: [
      { address: "sam@test.local", outcome: "sent" },
      { address: "kim@test.local", outcome: "invalid_name", error: "Last name: use letters" },
    ] });
    render(<AdminInvites />);
    fireEvent.change(await screen.findByTestId("invites-people"), {
      target: { value: "Sam, Lee, sam@test.local\nKim\t9\tkim@test.local\njust@test.local" },
    });
    expect(screen.getByTestId("invites-unreadable").textContent).toContain("just@test.local");
    expect(screen.getByTestId("invites-send-button").textContent).toBe("Send 2 invites");
    fireEvent.click(screen.getByTestId("invites-send-button"));
    const results = await screen.findByTestId("invites-results");
    expect(results.textContent).toContain("Needs a first and last name, nothing sent: Last name: use letters");
    expect(posts[0]!.body).toEqual({ people: [
      { firstName: "Sam", lastName: "Lee", email: "sam@test.local" },
      { firstName: "Kim", lastName: "9", email: "kim@test.local" },
    ] });
    expect((screen.getByTestId("invites-people") as HTMLTextAreaElement).value).toBe("just@test.local\nKim\t9\tkim@test.local");
  });

  it("offers three fields for one person, a list for many, and every invite below", async () => {
    render(<AdminInvites />);
    expect(await screen.findByRole("heading", { name: "Every invite" })).toBeTruthy();
    for (const name of ["First name", "Last name", "Email", /^Or a list of up to \d+ people/]) expect(screen.getByRole("textbox", { name })).toBeTruthy();
  });

  it("shows each invite's name in the list", async () => {
    rows = [sent, { ...joined, firstName: null, lastName: null }];
    render(<AdminInvites />);
    const list = await screen.findByTestId("invites-list");
    await waitFor(() => expect(list.textContent).toContain("Sam Lee"));
  });

  it("an invite without names asks for them before Resend, and sends them", async () => {
    rows = [{ ...sent, firstName: null, lastName: null }];
    render(<AdminInvites />);
    await waitFor(() => expect(screen.getAllByText("Resend").length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText("Resend")[0]!);
    expect(posts).toEqual([]);
    const ask = (await screen.findAllByTestId("invites-resend-names"))[0]!;
    fireEvent.change(ask.querySelector('input[aria-label="First name"]')!, { target: { value: "Sam" } });
    fireEvent.change(ask.querySelector('input[aria-label="Last name"]')!, { target: { value: "Lee" } });
    fireEvent.click(ask.querySelector("button")!);
    await waitFor(() => expect(posts).toEqual([{ url: "/api/admin/invites/9/resend", body: { firstName: "Sam", lastName: "Lee" } }]));
  });
});

describe("a connection lost after pressing Send, Resend or Revoke (Issue #2292)", () => {
  const press = async (name: string) => fireEvent.click((await screen.findAllByRole("button", { name }))[0]!);

  it.each([
    ["Send", async () => {
      fireEvent.change(await screen.findByTestId("invites-people"), { target: { value: "Kim, Lee, kim@test.local" } });
      fireEvent.click(screen.getByTestId("invites-send-button"));
    }, /don't know whether the invites were sent/],
    ["Resend", () => press("Resend"), /don't know whether the invite was sent again/],
    ["Revoke", async () => { await press("Revoke"); await press("Confirm revoke"); }, /don't know whether the invite was revoked/],
  ])("%s says the outcome is unknown and to refresh, never that nothing changed", async (_what, act, words) => {
    rows = [sent];
    answerLost = true;
    render(<AdminInvites />);
    await act();
    const said = (await screen.findByText(/connection failed/)).textContent!;
    expect(said).toMatch(words);
    expect(said).toMatch(/Refresh the list below/);
    expect(said).not.toMatch(/nothing/i);
  });
});
