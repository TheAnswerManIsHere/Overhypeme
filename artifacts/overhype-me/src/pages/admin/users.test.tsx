/**
 * @purpose Admin → Users as a support desk (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 1): the page lists nobody until a search is typed and has no Add User; a result opens the member sheet with its eight tabs (increment 3 added Email and support, and History), and `?member=&tab=` opens it directly; a switch saves at once with one PATCH and, refused, returns to the stored position and says why (the test-purchase switch keeps its admin-default wording, Issue #1604); an administrator's notification switch saves that setting alone; a form's Save is enabled only while it differs from what was stored, and leaving with a typed change asks first; a slow answer for one member never lands in another's sheet.
 * @subsystem accounts-auth
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "admin-me" } }) }));

import AdminUsers from "./users";

const tess = {
  id: "u-1", email: "tester@test.local", displayName: "Tess Tester", profileImageUrl: null, isAdmin: true, isActive: true,
  suspendedAt: null, suspendedReason: null, handle: "tess", membershipTier: "registered", pronouns: null as string | null, stripeCustomerId: null,
  emailVerifiedAt: "2026-12-01T00:00:00Z", onboardingCompletedAt: "2026-12-01T00:00:00Z", dateOfBirth: "1990-01-01",
  ageRefusedAt: null, monthlyGenerationLimitOverrideUsd: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  mayTestPurchase: true, mayTestPurchaseIsDefault: true, hasPassword: true, deletionPending: false,
};
const bea = { ...tess, id: "u-2", email: "bea@test.local", displayName: "Bea Other", handle: "bea", isAdmin: false, mayTestPurchase: false, emailVerifiedAt: null as string | null };
const byId: Record<string, typeof bea> = { "u-1": tess, "u-2": bea };

let patches: Array<{ url: string; body: Record<string, unknown> }>;
let patchReply: (url: string, body: Record<string, unknown>) => Promise<Response>;
let searches: string[];
let administrators: unknown[];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  patches = [];
  searches = [];
  administrators = [];
  window.history.replaceState(null, "", "/admin/users");
  patchReply = async (url, body) => json({ success: true, user: { ...byId[url.split("/").pop()!]!, ...body, mayTestPurchaseIsDefault: !("mayTestPurchase" in body) } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url.startsWith("/api/admin/users?")) {
      const q = new URLSearchParams(url.split("?")[1]).get("search") ?? "";
      searches.push(q);
      const users = q ? [tess, bea].filter((u) => `${u.displayName} ${u.email}`.toLowerCase().includes(q.toLowerCase())) : [];
      return json({ users, total: users.length, offset: 0, limit: 25 });
    }
    if (url === "/api/admin/account-deletions") return json({ requests: [] });
    if (url === "/api/admin/administrators") return json({ administrators });
    const member = url.match(/^\/api\/admin\/users\/(u-\d)$/)?.[1];
    if (member && method === "GET") return json({ user: byId[member] });
    if (member && method === "PATCH") {
      const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
      patches.push({ url, body });
      return patchReply(url, body);
    }
    if (/\/credits(\?|$)/.test(url)) return json({ balance: 3, entries: [], total: 0 });
    return json({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function search(text: string) {
  fireEvent.change(screen.getByTestId("member-search"), { target: { value: text } });
  await screen.findByTestId("member-search-count", {}, { timeout: 2000 });
}

async function openMember(name: string, tab?: string) {
  render(<AdminUsers />);
  await search(name.split(" ")[0]!);
  fireEvent.click(screen.getByText(name));
  await screen.findByTestId("member-sheet-name");
  if (tab) fireEvent.click(screen.getByTestId(`member-tab-${tab}`));
}

describe("Admin → Users: the page", () => {
  it("lists nobody until a search is typed, focuses the box, and offers no Add User", async () => {
    render(<AdminUsers />);
    expect(screen.getByTestId("member-search-prompt")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId("member-search"));
    expect(screen.queryByText(/add user/i)).toBeNull();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Find a member", "Account deletions", "Administrators"]);
    expect(screen.queryAllByTestId("member-result")).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 350));
    expect(searches, "a blank box asks the server for nobody").toEqual([]);
    await search("bea");
    expect(screen.getAllByTestId("member-result")).toHaveLength(1);
    expect(screen.getByTestId("member-search-count").textContent).toBe("Showing 1 of 1");
    expect(window.location.search).toBe("?search=bea");
  });

  it("each result carries its tier's icon and no other", async () => {
    vi.mocked(fetch).mockImplementation(async (url) => (String(url).startsWith("/api/admin/users?")
      ? json({ users: [tess, { ...bea, membershipTier: "legendary" }], total: 2, offset: 0, limit: 25 }) : json({ requests: [], administrators: [] })));
    render(<AdminUsers />);
    await search("e");
    const icons = screen.getAllByTestId("member-result").map((r) => ["Legendary", "Registered"].filter((t) => within(r).queryByLabelText(t)));
    expect(icons).toEqual([["Registered"], ["Legendary"]]);
  });

  it("says when nothing matches", async () => {
    render(<AdminUsers />);
    fireEvent.change(screen.getByTestId("member-search"), { target: { value: "zzz" } });
    expect(await screen.findByTestId("member-search-empty", {}, { timeout: 2000 })).toBeTruthy();
  });

  it("?member=&tab= opens the sheet on that tab", async () => {
    window.history.replaceState(null, "", "/admin/users?member=u-2&tab=signin");
    render(<AdminUsers />);
    await screen.findByTestId("member-sheet-name");
    expect(screen.getByTestId("member-tab-signin").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("member-verify-email")).toBeTruthy();
  });

  it("the sheet has the eight tabs, and an Overview flag jumps to the tab that owns it", async () => {
    await openMember("Bea Other");
    const tabs = within(screen.getByRole("tablist", { name: "Member" })).getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(["Overview", "Billing", "Hypium", "Account", "Sign-in", "Email and support", "Content and safety", "History"]);
    fireEvent.click(screen.getByTestId("member-flag-unverified"));
    expect(screen.getByTestId("member-tab-signin").getAttribute("aria-selected")).toBe("true");
  });
});

describe("Admin → Users: switches save at once", () => {
  it("the test-purchase switch shows the admin default, and saves an explicit choice with one PATCH", async () => {
    await openMember("Tess Tester", "billing");
    const control = await screen.findByTestId("admin-user-may-test-purchase");
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("(admin default)")).toBeTruthy();
    expect(screen.getByText(/Has no effect in live mode\./)).toBeTruthy();
    fireEvent.click(control);
    await waitFor(() => expect(screen.getByTestId("admin-user-may-test-purchase-status").textContent).toContain("Saved"));
    expect(screen.getByTestId("admin-user-may-test-purchase").getAttribute("aria-checked")).toBe("false");
    expect(patches.map((p) => p.body)).toEqual([{ mayTestPurchase: false }]);
    expect(screen.queryByText("(admin default)")).toBeNull();
  });

  it("a refused switch returns to the stored position and says why", async () => {
    patchReply = async () => json({ error: "You can't remove the last administrator." }, 409);
    await openMember("Tess Tester", "account");
    fireEvent.click(screen.getByTestId("member-admin-access"));
    await waitFor(() => expect(screen.getByText("You can't remove the last administrator.")).toBeTruthy());
    expect(screen.getByTestId("member-admin-access").getAttribute("aria-checked")).toBe("true");
  });
});

describe("Admin → Users: typed forms", () => {
  it("Save is greyed out until something differs, and again once it is saved", async () => {
    await openMember("Tess Tester", "account");
    const save = () => screen.getByTestId("admin-user-save") as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@test.local" } });
    expect(save().disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "not an address" } });
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "tester@test.local" } });
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@test.local" } });
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByTestId("admin-user-save-status").textContent).toContain("Saved"));
    expect(patches.map((p) => p.body.email)).toEqual(["new@test.local"]);
    expect(save().disabled).toBe(true);
  });

  it("leaving a tab with a typed change asks first", async () => {
    await openMember("Tess Tester", "account");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@test.local" } });
    fireEvent.click(screen.getByTestId("member-tab-billing"));
    expect(screen.getByTestId("member-leave-confirm").textContent).toContain("The account details has changes");
    fireEvent.click(screen.getByTestId("member-leave-cancel"));
    expect(screen.getByTestId("member-tab-account").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByTestId("member-tab-billing"));
    fireEvent.click(screen.getByTestId("member-leave-confirm-button"));
    expect(screen.getByTestId("member-tab-billing").getAttribute("aria-selected")).toBe("true");
  });
});

describe("Admin → Users: Escape answers only the window in front (PR #1632, review round 1)", () => {
  const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

  it("Escape on the delete confirmation closes only it, and mid-deletion closes nothing", async () => {
    let release!: (r: Response) => void;
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url: string | URL | Request, init?: RequestInit) =>
      (init?.method === "DELETE" ? new Promise<Response>((r) => { release = r; }) : base(url as string, init)));
    await openMember("Bea Other", "content");
    fireEvent.click(screen.getByTestId("member-delete"));
    expect(screen.getByRole("dialog", { name: "Delete member" })).toBeTruthy();
    escape();
    expect(screen.queryByRole("dialog", { name: "Delete member" })).toBeNull();
    expect(screen.getByTestId("member-sheet")).toBeTruthy();

    fireEvent.click(screen.getByTestId("member-delete"));
    fireEvent.click(screen.getByTestId("member-delete-confirm"));
    expect(await screen.findByText("Deleting Member…")).toBeTruthy();
    escape();
    expect(screen.getByText("Deleting Member…")).toBeTruthy();
    expect(screen.getByTestId("member-sheet")).toBeTruthy();
    release(json({ error: "Deletion failed" }, 500));
    expect(await screen.findByText("Deletion Failed")).toBeTruthy();
    expect(screen.getByTestId("member-sheet")).toBeTruthy();
  });

  it("with nothing over the sheet, Escape closes it, and asks first over a typed change", async () => {
    await openMember("Tess Tester", "account");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@test.local" } });
    escape();
    expect(screen.getByTestId("member-leave-confirm")).toBeTruthy();
    escape();
    expect(screen.queryByTestId("member-leave-confirm")).toBeNull();
    expect(screen.getByTestId("member-sheet")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "tester@test.local" } });
    escape();
    await waitFor(() => expect(screen.queryByTestId("member-sheet")).toBeNull());
  });
});

describe("Admin → Users: Undo and a saved change are never overtaken (PR #1632, review round 3)", () => {
  it("Undo discards typed custom pronouns too, so a later edit saves only that edit", async () => {
    byId["u-1"] = { ...tess, pronouns: "xe|xem|xyr|xyrs|xemself|s" };
    try {
      await openMember("Tess Tester", "account");
      const subj = () => screen.getByPlaceholderText("xe, fae, ey…") as HTMLInputElement;
      const obj = () => screen.getByPlaceholderText("xem, faer, em…") as HTMLInputElement;
      fireEvent.change(subj(), { target: { value: "fae" } });
      expect(subj().value).toBe("fae");
      fireEvent.click(screen.getByText("Undo changes"));
      expect(subj().value).toBe("xe");
      expect((screen.getByTestId("admin-user-save") as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(obj(), { target: { value: "faer" } });
      fireEvent.click(screen.getByTestId("admin-user-save"));
      await waitFor(() => expect(patches).toHaveLength(1));
      expect(patches[0]!.body.pronouns).toBe("xe|faer|xyr|xyrs|xemself|s");
    } finally {
      byId["u-1"] = tess;
    }
  });

  it("a slow opening read never puts the old member back beside Saved", async () => {
    let releaseRead!: () => void;
    const base = vi.mocked(fetch).getMockImplementation()!;
    let held = false;
    vi.mocked(fetch).mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
      if (url === "/api/admin/users/u-1" && (init?.method ?? "GET") === "GET" && !held) {
        held = true;
        const stale = await base(url as string, init);
        return new Promise<Response>((r) => { releaseRead = () => r(stale); });
      }
      return base(url as string, init);
    });
    render(<AdminUsers />);
    await search("tess");
    fireEvent.click(screen.getByText("Tess Tester"));
    await screen.findByTestId("member-sheet-name");
    fireEvent.click(screen.getByTestId("member-tab-billing"));
    fireEvent.click(await screen.findByTestId("admin-user-may-test-purchase"));
    await waitFor(() => expect(screen.getByTestId("admin-user-may-test-purchase-status").textContent).toContain("Saved"));
    releaseRead();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId("admin-user-may-test-purchase").getAttribute("aria-checked")).toBe("false");
  });
});

describe("Admin → Users: the administrators", () => {
  it("a notification switch saves that one setting for that administrator, and shows it", async () => {
    administrators = [{ ...tess, adminNotifications: true, disputeNotifications: false }];
    render(<AdminUsers />);
    fireEvent.click(screen.getByTestId("users-tab-administrators"));
    const disputes = await screen.findByTestId("admin-notify-disputeNotifications");
    expect(disputes.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(disputes);
    await waitFor(() => expect(disputes.getAttribute("aria-checked")).toBe("true"));
    expect(patches).toEqual([{ url: "/api/admin/users/u-1", body: { disputeNotifications: true } }]);
  });
});

describe("Admin → Users: a slow result never lands on another member (PR #1608, review round 1)", () => {
  it("Tess's late answer updates her row, and Bea's sheet stays Bea's", async () => {
    let release!: (r: Response) => void;
    patchReply = (url, body) => (url.endsWith("u-1") ? new Promise<Response>((r) => { release = r; }) : Promise.resolve(json({ success: true, user: { ...bea, ...body } })));
    render(<AdminUsers />);
    await search("test");
    fireEvent.click(screen.getByText("Tess Tester"));
    await screen.findByTestId("member-sheet-name");
    fireEvent.click(screen.getByTestId("member-tab-billing"));
    fireEvent.click(await screen.findByTestId("admin-user-may-test-purchase"));
    await waitFor(() => expect(patches).toHaveLength(1));
    fireEvent.click(screen.getByLabelText("Close the member"));
    await search("bea");
    fireEvent.click(screen.getByText("Bea Other"));
    await waitFor(() => expect(screen.getByTestId("member-sheet-name").textContent).toBe("Bea Other"));
    release(json({ success: true, user: { ...tess, mayTestPurchase: false, mayTestPurchaseIsDefault: false } }));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId("member-sheet-name").textContent).toBe("Bea Other");
    fireEvent.click(screen.getByTestId("member-tab-account"));
    expect(screen.getByDisplayValue("bea@test.local")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "bea2@test.local" } });
    fireEvent.click(screen.getByTestId("admin-user-save"));
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]!.url).toBe("/api/admin/users/u-2");
  });
});

describe("Admin → Users: suspending a member (launch Phase 5, increment 6a)", () => {
  const suspendButton = () => within(screen.getByTestId("member-suspension")).getByRole("button", { name: "Suspend" }) as HTMLButtonElement;

  /** The server's part: what was posted, and the member it then answers with. */
  function suspensions() {
    const posted: Array<{ path: string; body: unknown }> = [];
    let stored = { ...bea } as Record<string, unknown>;
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url).match(/^\/api\/admin\/users\/u-2(?:\/(suspend|unsuspend))?$/);
      if (path?.[1] && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { reason?: string };
        posted.push({ path: path[1], body });
        stored = { ...stored, suspendedAt: path[1] === "suspend" ? "2026-12-02T00:00:00Z" : null, suspendedReason: body.reason ?? null };
        return json({ notice: { status: "queued" } });
      }
      if (path && !path[1] && (init?.method ?? "GET") === "GET") return json({ user: stored });
      return base(url as string, init);
    });
    return posted;
  }

  it("asks why, shows admins the reason and marks the result; unsuspending clears both", async () => {
    const posted = suspensions();
    await openMember("Bea Other", "content");
    fireEvent.click(suspendButton());
    expect(suspendButton().disabled, "a suspension needs a reason").toBe(true);
    fireEvent.change(document.querySelector("#suspend-reason")!, { target: { value: "spam comments" } });
    fireEvent.change(document.querySelector("#suspend-member-note")!, { target: { value: "Please stop." } });
    fireEvent.click(suspendButton());
    expect(await screen.findByText("Reason (admins only): spam comments")).toBeTruthy();
    const result = screen.getByTestId("member-result");
    expect(await within(result).findByText("Suspended")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unsuspend" }));
    expect(await screen.findByText("Not suspended.")).toBeTruthy();
    await waitFor(() => expect(within(result).queryByText("Suspended")).toBeNull());
    expect(posted).toEqual([{ path: "suspend", body: { reason: "spam comments", memberNote: "Please stop." } }, { path: "unsuspend", body: {} }]);
  });

  it("a note typed for one member and left is gone when a sheet is opened again (Issue #1110)", async () => {
    suspensions();
    await openMember("Bea Other", "content");
    fireEvent.click(suspendButton());
    fireEvent.change(document.querySelector("#suspend-member-note")!, { target: { value: "a note for someone else" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the member" }));
    fireEvent.click(screen.getByTestId("member-leave-confirm-button"));
    fireEvent.click(screen.getByText("Bea Other"));
    fireEvent.click(await screen.findByTestId("member-tab-content"));
    fireEvent.click(suspendButton());
    expect((document.querySelector("#suspend-member-note") as HTMLTextAreaElement).value).toBe("");
    expect((document.querySelector("#suspend-reason") as HTMLInputElement).value).toBe("");
  });

  it("the delete confirmation says it overrides a member's own request, and closing it gives focus back to its button", async () => {
    await openMember("Bea Other", "content");
    const button = screen.getByTestId("member-delete");
    for (const close of [() => fireEvent.click(screen.getByRole("button", { name: "Cancel" })), () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })]) {
      button.focus();
      fireEvent.click(button);
      expect(screen.getByRole("dialog", { name: "Delete member" }).textContent).toContain("this overrides that request");
      close();
      expect(screen.queryByRole("dialog", { name: "Delete member" })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(button));
    }
  });
});
