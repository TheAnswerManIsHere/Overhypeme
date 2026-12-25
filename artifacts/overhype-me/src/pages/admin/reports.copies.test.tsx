/**
 * @purpose Admin → Reports, Issue #1635: a link with `?report=N` opens that one report whatever its status; each known copy shows when it was found and whether it is hidden; a hidden copy has its own lift, which posts that copy's restriction and refreshes the row; a copy child safety governs shows no lift.
 * @subsystem community
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import AdminReports from "./reports";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const REPORT = {
  id: 42, reference: "R-16", targetKind: "photo", targetKey: "/objects/uploads/a.jpg", existed: true, preview: null,
  category: "about_me", intimate: true, intake: "legal", details: null, form: null, reporter: { name: "A Person", email: null },
  status: "closed", createdAt: "2026-12-01T10:00:00Z", deadlineAt: null, assessed: false, resolution: "upheld", resolutionNote: null,
  closedAt: "2026-12-02T10:00:00Z", quarantineId: null, restrictions: [], preservation: "kept", addressDismissed: 0, itemReports: 1,
  ownerReports: 1, ownerId: null, ownerStrikes: null,
};

function copies(liftedLate: boolean) {
  return [
    { kind: "photo", key: "/objects/uploads/b.jpg", why: "exact", found: "after_decision", foundAt: "2026-12-03T09:00:00Z", restriction: { id: 7, active: true }, childSafety: false, ref: { slug: null, owner: { id: "u-b", label: "@bee" } } },
    { kind: "photo", key: "/objects/uploads/c.jpg", why: "exact", found: "after_decision", foundAt: "2026-12-04T09:00:00Z", restriction: { id: 8, active: !liftedLate }, childSafety: false, ref: { slug: null, owner: { id: "u-c", label: "@cee" } } },
    { kind: "overhype", key: "9", why: "embeds", found: "receipt", foundAt: null, restriction: { id: 9, active: true }, childSafety: true, ref: { slug: null, owner: { id: "u-b", label: "@bee" } } },
    { kind: "overhype", key: "10", why: "embeds", found: "before_decision", foundAt: null, restriction: null, childSafety: false, ref: { slug: "overhypeslug10", owner: null } },
  ];
}

function stub() {
  let lifted = false;
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/admin/reports?report=42") return { ok: true, status: 200, json: async () => ({ reports: [{ ...REPORT, copies: copies(lifted) }] }) } as Response;
    if (url === "/api/admin/restrictions/8/lift" && init?.method === "POST") { lifted = true; return { ok: true, status: 200, json: async () => ({}) } as Response; }
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function renderAt(path: string) {
  const { hook, searchHook } = memoryLocation({ path });
  return render(<Router hook={hook} searchHook={searchHook}><AdminReports /></Router>);
}

describe("a report's known copies", () => {
  it("opens the one closed report the link names, with each copy's state and its own lift; lifting refreshes the row", async () => {
    const fetchMock = stub();
    renderAt("/admin/reports?report=42");
    const rows = await screen.findAllByTestId("known-copy");
    expect(rows).toHaveLength(4);
    // Two photo copies found the same way read differently: each names its owner and time (Codex, PR #1661 round 1).
    expect(rows[0]!.textContent).toMatch(/@bee/);
    expect(rows[1]!.textContent).toMatch(/@cee/);
    expect(rows[0]!.textContent).not.toEqual(rows[1]!.textContent);
    expect(rows[1]!.textContent).toMatch(/uploaded after you upheld it, hidden on arrival · hidden/);
    expect(within(rows[1]!).getByTestId("lift-copy-8-open")).toBeTruthy();
    expect(rows[2]!.textContent).toMatch(/child safety governs it/);
    expect(within(rows[2]!).queryByRole("button", { name: /Lift this copy/ })).toBeNull();
    expect(within(rows[2]!).queryByRole("link", { name: /Overhype/ })).toBeNull();
    expect(within(rows[3]!).getByRole("link", { name: "Overhype" }).getAttribute("href")).toBe("/o/overhypeslug10");

    fireEvent.click(screen.getByTestId("lift-copy-8-open"));
    fireEvent.click(screen.getByTestId("lift-copy-8-confirm"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/restrictions/8/lift", expect.objectContaining({ method: "POST" })));
    await waitFor(() => expect(screen.getAllByTestId("known-copy")[1]!.textContent).toMatch(/· lifted/));
    expect(screen.queryByTestId("lift-copy-8-open")).toBeNull();
  });
});
