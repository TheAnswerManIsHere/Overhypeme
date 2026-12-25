/**
 * @purpose The member sheet's Content and safety tab (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 4): a live item shows its picture from the address the server gave and nothing else does — every held, deleted or friend item is a line in words, linking to the report that holds it; a failed picture attempt says what happened to its credit and links to its trace; reports, strikes, quarantine records and cases link to the pages that own them; the counts are shown; and a failed read says so with Retry.
 * @subsystem legal-safety
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ContentTab } from "./ContentTab";
import type { AdminMember, ContentItem, MemberContent } from "./memberSheetView";

const member = { id: "u-1", email: "tess@test.local", displayName: "Tess", suspendedAt: null, suspendedReason: null, deletionPending: false } as unknown as AdminMember;
const page = <T,>(rows: T[], total = rows.length) => ({ rows, total, offset: 0, limit: 25 });
const item = (over: Partial<ContentItem>): ContentItem => ({
  key: "1", state: "live", createdAt: "2026-12-01T00:00:00Z", deletedAt: null, imageUrl: null, slug: null, isPublic: true, note: null, reportId: null, ...over,
});

const CONTENT: MemberContent = {
  pictures: page([
    item({ key: "10", imageUrl: "/api/admin/users/u-1/content/image?kind=ai_image&key=10", slug: "abc123def456" }),
    item({ key: "11", state: "restricted", reportId: 77 }),
    item({ key: "12", state: "deleted", deletedAt: "2026-12-03T00:00:00Z" }),
  ]),
  uploads: page([item({ key: "/objects/uploads/f.jpg", state: "friend", isPublic: null, note: "friend" })]),
  overhypes: page([item({ key: "5", state: "quarantined" })]),
  attempts: page([{ id: 42, status: "failed", reason: "The picture couldn't be drawn.", errorCode: "engine_error", credit: "spent", createdAt: "2026-12-04T00:00:00Z", updatedAt: "2026-12-04T00:00:00Z" }]),
  reportsAbout: page([{ id: 9, category: "spam", targetKind: "overhype", status: "closed", resolution: "upheld", createdAt: "2026-12-02T00:00:00Z", closedAt: "2026-12-03T00:00:00Z" }]),
  reportsBy: page([]),
  strikes: page([{ id: 1, reportId: 9, struckAt: "2026-12-03T00:00:00Z", voidedAt: null, voidReason: null }]),
  quarantines: page([{ id: 3, source: "arachnid", classification: "csam", contentOrigin: "user_upload", createdAt: "2026-12-01T00:00:00Z", deletedAt: null, caseId: 8 }]),
  cases: page([{ id: 8, status: "pending", createdAt: "2026-12-01T00:00:00Z", finishedAt: null }]),
  counts: { submissionsPending: 2, submissionsRejected: 1, facts: 4, comments: 7, reactions: 30, shares: 5, someonePermissions: 1 },
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function mount(content: () => Response) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/content")) return content();
    if (url.endsWith("/someone-else")) return json({ restricted: null, lastRestored: null });
    return json({}, 404);
  }));
  render(<ContentTab member={member} onMember={() => {}} onDirty={() => {}} onDeleted={() => {}} />);
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Content and safety", () => {
  it("shows a picture only where the server gave an address, and every other item as a line in words", async () => {
    mount(() => json(CONTENT));
    const pictures = await screen.findByTestId("member-pictures");
    const imgs = pictures.querySelectorAll("img");
    expect([...imgs].map((i) => i.getAttribute("src"))).toEqual(["/api/admin/users/u-1/content/image?kind=ai_image&key=10&size=thumb"]);
    expect(within(pictures).getByText("Its page").closest("a")?.getAttribute("href")).toBe("/i/abc123def456");
    expect(within(pictures).getByText(/Hidden by a report/)).toBeTruthy();
    expect(within(pictures).getByText("Report #77").closest("a")?.getAttribute("href")).toBe("/admin/reports?report=77");
    expect(within(pictures).getByText(/^Deleted/)).toBeTruthy();
    expect(within(screen.getByTestId("member-uploads")).getByText(/A friend's photo/)).toBeTruthy();
    const overhypes = screen.getByTestId("member-overhypes");
    expect(overhypes.querySelectorAll("img")).toHaveLength(0);
    expect(within(overhypes).getByText(/Quarantined/)).toBeTruthy();
    expect(within(overhypes).getByText("Safety").closest("a")?.getAttribute("href")).toBe("/admin/safety");
  });

  it("says what happened to a failed attempt's Hy and links to its trace", async () => {
    mount(() => json(CONTENT));
    const attempts = await screen.findByTestId("member-attempts");
    expect(within(attempts).getByText("Failed")).toBeTruthy();
    expect(within(attempts).getByText("Hypium spent and not returned.")).toBeTruthy();
    const trace = within(attempts).getByText("Trace").closest("a")?.getAttribute("href");
    expect(trace).toBe(`/admin/trace?q=${encodeURIComponent("/api/admin/eval/attempts/42/image")}`);
  });

  it("links each safety record to the page that owns it, and shows the counts", async () => {
    mount(() => json(CONTENT));
    expect(within(await screen.findByTestId("member-reports-about")).getByText("Report #9").closest("a")?.getAttribute("href")).toBe("/admin/reports?report=9");
    expect(within(screen.getByTestId("member-reports-by")).getByText("No reports made while signed in.")).toBeTruthy();
    expect(within(screen.getByTestId("member-strikes")).getByText("In force")).toBeTruthy();
    expect(within(screen.getByTestId("member-quarantines")).getByText("Case #8").closest("a")?.getAttribute("href")).toBe("/admin/safety?case=8");
    expect(within(screen.getByTestId("member-cases")).getByText("waiting to be filed")).toBeTruthy();
    const counts = screen.getByTestId("member-content-counts");
    expect(within(counts).getByText("30")).toBeTruthy();
    expect(within(counts).getByText("Someone Else permissions")).toBeTruthy();
  });

  it("a failed read says so and retries", async () => {
    let fail = true;
    mount(() => (fail ? json({ error: "no" }, 500) : json(CONTENT)));
    const retry = (await screen.findAllByText("Retry"))[0]!;
    fail = false;
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByTestId("member-pictures")).toBeTruthy());
  });
});
