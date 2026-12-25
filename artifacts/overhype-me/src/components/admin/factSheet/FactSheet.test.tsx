/**
 * The fact sheet (plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, items 19–20;
 * Issue #1018, increment 3.1): its four tabs, the Overview's groups with the
 * hashtags as the only edit there, the Humor Note's at-once save, the
 * read-only gags, and Deactivate kept from the old editor; and increment 3.2:
 * the gag tabs editing the draft, Publish changes and Discard changes,
 * Deactivate and Reactivate, the unsaved-changes guard, and the hashtags'
 * save surviving a tab round-trip.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { buildPlaceholderFactEnrichment } from "@workspace/api-zod";
import { useState, type ComponentProps } from "react";
import { FactSheet as SheetAt, FACT_SHEET_TABS, type FactSheetTab } from "./FactSheet";
import type { FactSheetView } from "./factSheetView";

// The gag ideas panel has its own tests (FactSheetGagIdeas.test.tsx); here it
// stands in only to report an idea save in flight, which the sheet must wait for.
vi.mock("./FactSheetGagIdeas", () => ({
  FactSheetGagIdeas: ({ onSavingChange }: { onSavingChange: (saving: boolean) => void }) => (
    <div data-testid="sheet-gag-ideas">
      <button data-testid="stub-idea-saving" onClick={() => onSavingChange(true)}>saving</button>
      <button data-testid="stub-idea-saved" onClick={() => onSavingChange(false)}>saved</button>
    </div>
  ),
}));

/** The Facts page keeps the open tab in the address; here a state stands in for it. */
function FactSheet({ initialTab = "overview", ...rest }: Omit<ComponentProps<typeof SheetAt>, "tab" | "onTab"> & { initialTab?: FactSheetTab }) {
  const [tab, setTab] = useState<FactSheetTab>(initialTab);
  return <SheetAt {...rest} tab={tab} onTab={setTab} />;
}

const SHEET: FactSheetView = {
  id: 42,
  text: "{NAME} once out-stared the sun.",
  canonicalText: "Alex once out-stared the sun.",
  isActive: true,
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-02T10:00:00Z",
  splitTokenIndex: null,
  submittedById: "u1",
  submittedByName: "Alex Submitter",
  approvedAt: "2026-11-03T10:00:00Z",
  approvalSource: "moderator",
  approvedByName: "Raena Admin",
  upvotes: 12,
  downvotes: 2,
  score: 10,
  wilsonScore: 0.71,
  commentCount: 3,
  shareCount: 4,
  enrichmentStatus: "ok",
  suggestedHashtags: ["sun"],
  hasEmbedding: true,
  attention: ["example_missing", "not_a_reason_this_build_knows"],
  hasUnpublishedChanges: false,
  reviewId: 9,
  hashtags: ["staring", "sun"],
  usage: { overhypes: 5, aiPictures: 1, comments: 3 },
  pictures: [
    { gagId: 1, slot: 1, ordinal: 1, approvedKinds: ["male"], missingKinds: ["female", "pet"] },
    { gagId: 2, slot: 2, ordinal: 2, approvedKinds: ["male", "female", "pet"], missingKinds: [] },
  ],
  reading: {
    latest: {
      id: 5, status: "ok", draftNote: "draft",
      research: { references: [{ phrase: "out-stared", meaning: "won a staring contest", pictureImplication: "eyes locked", sources: [] }] },
      error: null, createdAt: "2026-11-01T10:00:00Z", completedAt: "2026-11-01T10:01:00Z",
    },
    approved: { text: "The joke is who blinks first.", readingId: 5, approvedBy: "a1", approvedAt: "2026-11-02T10:00:00Z" },
    approvedByName: "Raena Admin",
  },
} as FactSheetView;

interface Call { url: string; method: string; body: unknown }

/** A gags view for the stub: no gags, a draft that is ready unless said otherwise. */
function gagsView(extra: Record<string, unknown> = {}) {
  return { factId: 42, isActive: true, review: null, gags: [], maxGags: 3, draftReady: { ok: true, reason: null }, filling: false, fillFailed: false, ...extra };
}

function stub(sheet: FactSheetView = SHEET, opts: { gags?: unknown; refuse?: Record<string, string>; sheetAfterAction?: FactSheetView; history?: unknown[] } = {}) {
  let acted = false;
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: String(url), method, body });
    const u = String(url);
    let json: unknown = {};
    if (u.startsWith("/api/admin/reels/")) return new Response("{}", { status: 404 }); // the published site
    const action = u.match(/\/api\/admin\/facts\/42\/(publish|discard|deactivate|reactivate)$/)?.[1];
    if (action && opts.refuse?.[action]) return new Response(JSON.stringify({ error: opts.refuse[action] }), { status: 409 });
    if (action) acted = true;
    if (u.endsWith("/sheet")) json = acted && opts.sheetAfterAction ? opts.sheetAfterAction : sheet;
    else if (u.endsWith("/hashtags")) json = { hashtags: [...(body as { hashtags: string[] }).hashtags].sort() };
    else if (u.endsWith("/humor-note")) json = { humorNote: { text: (body as { text: string }).text, approvedAt: "2026-11-24T10:00:00Z" } };
    else if (u.endsWith("/taxonomy-runs")) json = { runs: [] };
    else if (u.endsWith("/history")) json = { history: opts.history ?? [], limit: 500 };
    else if (u.endsWith("/gags")) json = opts.gags ?? gagsView();
    else if (u.match(/\/api\/admin\/facts\/42$/) && method === "GET") json = { id: 42, enrichment: buildPlaceholderFactEnrichment(), enrichmentStatus: "ok" };
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function open(onChanged = vi.fn(), onClose = vi.fn()) {
  render(<FactSheet factId={42} onClose={onClose} onChanged={onChanged} />);
  return { onChanged, onClose };
}

describe("FactSheet", () => {
  it("shows the four tabs, the wording, the status and the known reasons", async () => {
    stub();
    open();
    expect((await screen.findByTestId("sheet-wording")).textContent).toContain(SHEET.text);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(FACT_SHEET_TABS.map((t) => t.label));
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Overview", "Analysis and taxonomy", "Gags", "History"]);
    expect((screen.getByTestId("sheet-status")).textContent).toContain("Live");
    const header = screen.getByTestId("fact-sheet").querySelector("header")!;
    expect(header.textContent).toContain("Example missing");
    expect(header.textContent).not.toContain("not_a_reason");
  });

  it("Overview: the five groups, read-only but for the hashtags", async () => {
    stub();
    open();
    await screen.findByTestId("sheet-group-identity");
    for (const g of ["identity", "scoring", "usage", "pictures", "hashtags"]) expect(screen.getByTestId(`sheet-group-${g}`)).toBeTruthy();
    const identity = screen.getByTestId("sheet-group-identity");
    expect((identity).textContent).toContain("Alex Submitter");
    expect((identity).textContent).toContain("Raena Admin");
    expect((identity).textContent).toContain("#9");
    expect((screen.getByTestId("sheet-group-usage")).textContent).toContain("5");
    expect((screen.getByTestId("sheet-pictures-gag-1")).textContent).toContain("no female and pet example published");
    expect((screen.getByTestId("sheet-pictures-gag-2")).textContent).toContain("all three examples published");
    // The only inputs on the Overview are the hashtag editor's.
    for (const g of ["identity", "scoring", "usage", "pictures"]) {
      expect(screen.getByTestId(`sheet-group-${g}`).querySelectorAll("input, textarea, select")).toHaveLength(0);
    }
    expect(within(screen.getByTestId("sheet-group-hashtags")).getAllByRole("textbox").length).toBeGreaterThan(0);
  });

  it("a legacy approval says so", async () => {
    stub({ ...SHEET, approvalSource: "legacy", approvedByName: null });
    open();
    expect((await screen.findByTestId("sheet-group-identity")).textContent).toContain("Legacy");
  });

  it("removing a hashtag saves at once, and leaves the list alone (it shows no hashtags)", async () => {
    const calls = stub();
    const { onChanged } = open();
    const group = await screen.findByTestId("sheet-group-hashtags");
    fireEvent.click(within(group).getByRole("button", { name: /remove staring/i }));
    await waitFor(() => expect((screen.getByTestId("sheet-hashtags-status")).textContent).toContain("Saved"));
    const put = calls.find((c) => c.method === "PUT" && c.url.endsWith("/hashtags"));
    expect(put?.body).toEqual({ hashtags: ["sun"] });
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("removing the last hashtag is not sent", async () => {
    const calls = stub({ ...SHEET, hashtags: ["sun"] });
    open();
    const group = await screen.findByTestId("sheet-group-hashtags");
    fireEvent.click(within(group).getByRole("button", { name: /remove sun/i }));
    expect((screen.getByTestId("sheet-hashtags-status")).textContent).toContain("at least one hashtag");
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  // PR #1217 round 1 (Codex 4684437653): saves are held so they overlap.
  /** A fetch stub that holds every PUT until released, answering the list it was sent. */
  function holdPuts() {
    const held: { body: { hashtags?: string[]; text?: string }; release: () => void }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        const body = JSON.parse(String(init!.body)) as { hashtags?: string[]; text?: string };
        await new Promise<void>((resolve) => held.push({ body, release: resolve }));
        const json = u.endsWith("/hashtags") ? { hashtags: [...body.hashtags!].sort() } : { humorNote: { text: body.text, approvedAt: "2026-11-24T10:00:00Z" } };
        return new Response(JSON.stringify(json), { status: 200 });
      }
      const json = u.endsWith("/sheet") ? SHEET : u.endsWith("/taxonomy-runs") ? { runs: [] } : { id: 42, enrichment: buildPlaceholderFactEnrichment(), enrichmentStatus: "ok" };
      return new Response(JSON.stringify(json), { status: 200 });
    }));
    return held;
  }

  function addTag(group: HTMLElement, tag: string) {
    fireEvent.change(within(group).getByPlaceholderText("Add hashtag…"), { target: { value: tag } });
    fireEvent.click(within(group).getByRole("button", { name: "Add" }));
  }

  const shown = (group: HTMLElement) => within(group).queryAllByRole("button", { name: /^Remove / }).map((b) => b.getAttribute("aria-label")!.slice(7));

  it("quick hashtag edits: one save at a time, the latest list sent last, no chosen tag lost on screen", async () => {
    const held = holdPuts();
    open();
    const group = await screen.findByTestId("sheet-group-hashtags");
    addTag(group, "one");
    addTag(group, "two");
    addTag(group, "three");
    await waitFor(() => expect(held).toHaveLength(1));
    expect(held[0]!.body.hashtags).toEqual(["staring", "sun", "one"]);
    expect(shown(group)).toEqual(["staring", "sun", "one", "two", "three"]);
    expect(screen.getByTestId("sheet-hashtags-status").textContent).toContain("Saving");

    held[0]!.release();
    await waitFor(() => expect(held).toHaveLength(2));
    // The first answer did not replace the newer choice, and only the latest list is sent next.
    expect(shown(group)).toEqual(["staring", "sun", "one", "two", "three"]);
    expect(held[1]!.body.hashtags).toEqual(["staring", "sun", "one", "two", "three"]);
    expect(screen.getByTestId("sheet-hashtags-status").textContent).not.toContain("Saved");

    held[1]!.release();
    await waitFor(() => expect(screen.getByTestId("sheet-hashtags-status").textContent).toContain("Saved"));
    expect(held).toHaveLength(2);
    expect([...shown(group)].sort()).toEqual(["one", "staring", "sun", "three", "two"]);
  });

  it("removing the last hashtag while a save is in flight keeps its warning", async () => {
    const held = holdPuts();
    open();
    const group = await screen.findByTestId("sheet-group-hashtags");
    fireEvent.click(within(group).getByRole("button", { name: "Remove staring" }));
    await waitFor(() => expect(held).toHaveLength(1));
    fireEvent.click(within(group).getByRole("button", { name: "Remove sun" }));
    expect(screen.getByTestId("sheet-hashtags-status").textContent).toContain("at least one hashtag");
    held[0]!.release();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("sheet-hashtags-status").textContent).toContain("at least one hashtag");
    expect(shown(group)).toEqual([]);
    expect(held).toHaveLength(1);
  });

  it("text typed while a note save is in flight is kept, and is not called saved", async () => {
    const held = holdPuts();
    open();
    await screen.findByTestId("sheet-wording");
    fireEvent.click(screen.getByTestId("sheet-tab-reading"));
    const note = screen.getByRole("textbox", { name: "Humor note" }) as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: "First." } });
    fireEvent.click(screen.getByTestId("sheet-save-note"));
    await waitFor(() => expect(held).toHaveLength(1));
    fireEvent.change(note, { target: { value: "First. And more." } });
    held[0]!.release();
    await waitFor(() => expect(screen.getByTestId("sheet-humor-note").textContent).not.toContain("Saving…"));
    expect(note.value).toBe("First. And more.");
    expect(screen.getByTestId("sheet-humor-note").textContent).not.toContain("Saved");
    expect((screen.getByTestId("sheet-save-note") as HTMLButtonElement).disabled).toBe(false);
  });

  it("Reading and taxonomy: the note saves at once; the research and the taxonomy are shown", async () => {
    const calls = stub();
    open();
    await screen.findByTestId("sheet-wording");
    fireEvent.click(screen.getByTestId("sheet-tab-reading"));
    const note = screen.getByRole("textbox", { name: "Humor note" });
    expect((note as HTMLTextAreaElement).value).toBe("The joke is who blinks first.");
    expect((screen.getByTestId("sheet-save-note") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("sheet-humor-note").textContent).toContain("the published gags stay as they are");
    expect((screen.getByTestId("reading-research")).textContent).toContain("out-stared");
    expect(await screen.findByTestId("fact-taxonomy-panel")).toBeTruthy();

    fireEvent.change(note, { target: { value: "The joke is the sun blinks." } });
    fireEvent.click(screen.getByTestId("sheet-save-note"));
    await waitFor(() => expect((screen.getByTestId("sheet-humor-note")).textContent).toContain("Saved"));
    expect(calls.find((c) => c.url.endsWith("/humor-note"))?.body).toEqual({ text: "The joke is the sun blinks." });
  });

  it("the Gags tab says members still see the published gags, and typing in it outlives a look at another tab without a question", async () => {
    stub({ ...SHEET, hasUnpublishedChanges: true }, { gags: gagsView({ gags: [] }) });
    const { onClose } = open();
    await screen.findByTestId("sheet-wording");
    fireEvent.click(screen.getByTestId("sheet-tab-gags"));
    fireEvent.click(await screen.findByTestId("gag-add"));
    fireEvent.change(screen.getByTestId("visual-concept-textarea"), { target: { value: "{NAME} waits." } });
    fireEvent.click(screen.getByTestId("sheet-tab-overview"));
    expect(screen.queryByTestId("sheet-leave-confirm")).toBeNull();
    fireEvent.click(screen.getByTestId("sheet-tab-gags"));
    expect((screen.getByTestId("visual-concept-textarea") as HTMLTextAreaElement).value).toBe("{NAME} waits.");
    fireEvent.click(screen.getByRole("button", { name: "Close the fact sheet" }));
    expect(screen.getByTestId("sheet-leave-confirm").textContent).toContain("The new gag has changes that aren't saved");
    expect(onClose).not.toHaveBeenCalled();
    window.localStorage.clear();
  });

  it("Deactivate asks first, then deactivates and reloads", async () => {
    const calls = stub(SHEET, { sheetAfterAction: { ...SHEET, isActive: false } });
    const { onChanged } = open();
    fireEvent.click(await screen.findByTestId("deactivate-fact-button"));
    const asks = screen.getByTestId("sheet-deactivate-confirm").textContent;
    expect(asks).toContain("unpublished changes");
    expect(asks).toContain("It can be reactivated later.");
    fireEvent.click(screen.getByTestId("deactivate-fact-confirm"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/admin/facts/42/deactivate"))).toBe(true);
    await waitFor(() => expect(screen.getByTestId("sheet-status").textContent).toContain("Deactivated"));
    expect(screen.queryByTestId("deactivate-fact-button")).toBeNull();
  });

  it("a deactivated fact offers Reactivate, not Deactivate", async () => {
    const calls = stub({ ...SHEET, isActive: false });
    const { onChanged } = open();
    expect((await screen.findByTestId("sheet-status")).textContent).toContain("Deactivated");
    expect(screen.queryByTestId("deactivate-fact-button")).toBeNull();
    fireEvent.click(screen.getByTestId("reactivate-fact-button"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/admin/facts/42/reactivate"))).toBe(true);
    expect(screen.getByTestId("sheet-action-done").textContent).toContain("live again");
  });

  it("a refused Reactivate says why and changes nothing on screen", async () => {
    stub({ ...SHEET, isActive: false }, { refuse: { reactivate: "Visual gag 1 needs pet render approved." } });
    const { onChanged } = open();
    fireEvent.click(await screen.findByTestId("reactivate-fact-button"));
    expect((await screen.findByTestId("sheet-action-error")).textContent).toContain("Visual gag 1 needs pet render approved.");
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("no unpublished changes: no chip, no Publish or Discard", async () => {
    stub();
    open();
    await screen.findByTestId("sheet-footer");
    expect(screen.queryByTestId("sheet-unpublished")).toBeNull();
    expect(screen.queryByTestId("publish-changes-button")).toBeNull();
  });

  it("unpublished changes: the chip, then Publish changes publishes and reloads", async () => {
    const calls = stub({ ...SHEET, hasUnpublishedChanges: true });
    const { onChanged } = open();
    expect((await screen.findByTestId("sheet-unpublished")).textContent).toContain("Unpublished changes");
    fireEvent.click(screen.getByTestId("publish-changes-button"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/admin/facts/42/publish"))).toBe(true);
    expect(screen.getByTestId("sheet-action-done").textContent).toContain("Published");
  });

  it("an idea being saved into the draft holds Publish, Discard and an open confirm until it lands", async () => {
    const removed = {
      id: 7, slot: 1, ordinal: 1, state: "approved", availableToUsers: true, isDefault: true,
      approvedContent: null, approvedExamples: { male: null, female: null, pet: null }, grandfathered: false, approvedAt: null,
      pendingContent: null, pendingExamples: { male: null, female: null, pet: null }, draftRemoved: true, prefilledUntouched: false,
      roles: { male: { live: null, approvedNext: null, working: null }, female: { live: null, approvedNext: null, working: null }, pet: { live: null, approvedNext: null, working: null } },
    };
    stub({ ...SHEET, hasUnpublishedChanges: true }, { gags: gagsView({ gags: [removed] }) });
    open();
    await screen.findByTestId("sheet-unpublished");
    fireEvent.click(screen.getByTestId("sheet-tab-gags"));
    const disabled = (id: string) => (screen.getByTestId(id) as HTMLButtonElement).disabled;
    await waitFor(() => expect(disabled("publish-changes-button")).toBe(false));
    fireEvent.click(await screen.findByTestId("stub-idea-saving"));
    expect(disabled("publish-changes-button")).toBe(true);
    expect(disabled("discard-changes-button")).toBe(true);
    fireEvent.click(screen.getByTestId("stub-idea-saved"));
    expect(disabled("publish-changes-button")).toBe(false);
    // A confirm already open when the save starts waits for it too.
    fireEvent.click(screen.getByTestId("discard-changes-button"));
    fireEvent.click(screen.getByTestId("stub-idea-saving"));
    expect(disabled("discard-changes-confirm")).toBe(true);
    fireEvent.click(screen.getByTestId("stub-idea-saved"));
    expect(disabled("discard-changes-confirm")).toBe(false);
  });

  it("Discard changes asks first, then discards", async () => {
    const calls = stub({ ...SHEET, hasUnpublishedChanges: true });
    open();
    fireEvent.click(await screen.findByTestId("discard-changes-button"));
    expect(calls.some((c) => c.url.endsWith("/discard"))).toBe(false);
    fireEvent.click(screen.getByTestId("discard-changes-confirm"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/admin/facts/42/discard"))).toBe(true));
  });

  it("tells the list once when a gag change makes the draft differ, and never on a plain open and close", async () => {
    const changed = {
      id: 7, slot: 1, ordinal: 1, state: "pending", availableToUsers: true, isDefault: true,
      approvedContent: null, approvedExamples: { male: null, female: null, pet: null }, grandfathered: false, approvedAt: null,
      pendingContent: null, pendingExamples: { male: null, female: null, pet: null }, draftRemoved: true, prefilledUntouched: false,
      roles: { male: { live: null, approvedNext: null, working: null }, female: { live: null, approvedNext: null, working: null }, pet: { live: null, approvedNext: null, working: null } },
    };
    stub(SHEET, { gags: gagsView({ gags: [changed], draftReady: { ok: false, reason: "Visual gag 1 needs male render approved." } }) });
    const { onChanged, onClose } = open();
    await screen.findByTestId("sheet-wording");
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("sheet-tab-gags"));
    await screen.findByTestId("sheet-unpublished");
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("sheet-tab-overview"));
    fireEvent.click(screen.getByRole("button", { name: "Close the fact sheet" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("a plain open and close does not tell the list anything", async () => {
    stub();
    const { onChanged, onClose } = open();
    await screen.findByTestId("sheet-wording");
    fireEvent.click(screen.getByTestId("sheet-tab-gags"));
    await screen.findByTestId("gags-panel");
    fireEvent.click(screen.getByRole("button", { name: "Close the fact sheet" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("Publish tells the list once, not again when the sheet reloads", async () => {
    stub({ ...SHEET, hasUnpublishedChanges: true }, { sheetAfterAction: SHEET });
    const { onChanged } = open();
    fireEvent.click(await screen.findByTestId("publish-changes-button"));
    await waitFor(() => expect(screen.getByTestId("sheet-action-done").textContent).toContain("Published"));
    await new Promise((r) => setTimeout(r, 30));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("a draft that isn't ready: Publish is held and the reason shown", async () => {
    const pending = {
      id: 7, slot: 1, ordinal: 1, state: "pending", availableToUsers: true, isDefault: true,
      approvedContent: null, approvedExamples: { male: null, female: null, pet: null }, grandfathered: false, approvedAt: null,
      pendingContent: null, pendingExamples: { male: null, female: null, pet: null }, draftRemoved: true, prefilledUntouched: false,
      roles: { male: { live: null, approvedNext: null, working: null }, female: { live: null, approvedNext: null, working: null }, pet: { live: null, approvedNext: null, working: null } },
    };
    stub(SHEET, { gags: gagsView({ gags: [pending], draftReady: { ok: false, reason: "A fact needs at least one visual gag before it can go live." } }) });
    open();
    await screen.findByTestId("sheet-wording");
    fireEvent.click(screen.getByTestId("sheet-tab-gags"));
    expect((await screen.findByTestId("sheet-publish-blocked")).textContent).toContain("at least one visual gag");
    expect((screen.getByTestId("publish-changes-button") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("sheet-unpublished")).toBeTruthy();
  });

  it("an unsaved Humor Note asks before a tab switch, Escape or Close", async () => {
    stub();
    const { onClose } = open();
    await screen.findByTestId("sheet-wording");
    fireEvent.click(screen.getByTestId("sheet-tab-reading"));
    fireEvent.change(screen.getByRole("textbox", { name: "Humor note" }), { target: { value: "A new reading." } });

    fireEvent.click(screen.getByTestId("sheet-tab-overview"));
    expect(screen.getByTestId("sheet-leave-confirm").textContent).toContain("The Humor Note has changes that aren't saved");
    expect(screen.getByTestId("sheet-tab-reading").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByTestId("sheet-leave-cancel"));
    expect((screen.getByRole("textbox", { name: "Humor note" }) as HTMLTextAreaElement).value).toBe("A new reading.");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("sheet-leave-confirm")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" }); // Escape on the question keeps editing
    expect(screen.queryByTestId("sheet-leave-confirm")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close the fact sheet" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("sheet-leave-confirm-button"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Plan 3D (Issue #1018, increment 3.3): next and previous through the list's filtered set.
  it("next and previous step through the set on the open tab, and ask first about unsaved work", async () => {
    stub();
    const onStep = vi.fn();
    render(<FactSheet factId={42} onClose={vi.fn()} onChanged={vi.fn()} step={{ index: 0, total: 3, onStep }} />);
    await screen.findByTestId("sheet-wording");
    expect(screen.getByTestId("sheet-step-position").textContent).toBe("1 of 3");
    expect((screen.getByTestId("sheet-step-prev") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("sheet-tab-history"));
    fireEvent.click(screen.getByTestId("sheet-step-next"));
    expect(onStep).toHaveBeenCalledWith(1, "history");

    fireEvent.click(screen.getByTestId("sheet-tab-reading"));
    fireEvent.change(screen.getByRole("textbox", { name: "Humor note" }), { target: { value: "Unsaved." } });
    fireEvent.click(screen.getByTestId("sheet-step-next"));
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("sheet-leave-confirm")).toBeTruthy();
    fireEvent.click(screen.getByTestId("sheet-leave-confirm-button"));
    expect(onStep).toHaveBeenLastCalledWith(1, "reading");
  });

  it("no step buttons when the sheet is not opened from a set", async () => {
    stub();
    open();
    await screen.findByTestId("sheet-wording");
    expect(screen.queryByTestId("sheet-step")).toBeNull();
  });

  it("a hashtag save in flight survives a tab round-trip", async () => {
    const held = holdPuts();
    open();
    let group = await screen.findByTestId("sheet-group-hashtags");
    addTag(group, "one");
    await waitFor(() => expect(held).toHaveLength(1));
    fireEvent.click(screen.getByTestId("sheet-tab-reading"));
    fireEvent.click(screen.getByTestId("sheet-tab-overview"));
    group = await screen.findByTestId("sheet-group-hashtags");
    expect(shown(group)).toEqual(["staring", "sun", "one"]);
    expect(screen.getByTestId("sheet-hashtags-status").textContent).toContain("Saving");
    addTag(group, "two");
    held[0]!.release();
    await waitFor(() => expect(held).toHaveLength(2));
    expect(held[1]!.body.hashtags).toEqual(["staring", "sun", "one", "two"]);
    held[1]!.release();
    await waitFor(() => expect(screen.getByTestId("sheet-hashtags-status").textContent).toContain("Saved"));
  });

  it("History: every recorded action, newest first, in words, with who and the review", async () => {
    const calls = stub(SHEET, {
      history: [
        { id: 3, action: "publish", reviewId: null, actorId: "a1", actorName: "Raena Admin", detail: { published: 1, removed: 0, unchanged: 1 }, createdAt: "2026-11-24T12:00:00Z" },
        { id: 2, action: "hashtags_save", reviewId: null, actorId: null, actorName: null, detail: { added: ["sun"], removed: ["moon"] }, createdAt: "2026-11-23T12:00:00Z" },
        { id: 1, action: "duplicate_check", reviewId: 9, actorId: null, actorName: null, detail: { outcome: "distinct" }, createdAt: "2026-11-01T12:00:00Z" },
        { id: 0, action: "an_action_from_a_later_build", reviewId: null, actorId: "a1", actorName: "Raena Admin", detail: {}, createdAt: "2026-10-01T12:00:00Z" },
      ],
    });
    open();
    await screen.findByTestId("sheet-wording");
    fireEvent.click(screen.getByTestId("sheet-tab-history"));
    const entries = await screen.findAllByTestId("sheet-history-entry");
    expect(entries.map((e) => e.querySelector("span")!.textContent)).toEqual(["Changes published", "Hashtags changed", "Duplicate check", "an_action_from_a_later_build"]);
    expect(entries[0]!.textContent).toContain("1 gag published");
    expect(entries[0]!.textContent).toContain("Raena Admin");
    expect(entries[1]!.textContent).toContain("added #sun; removed #moon");
    expect(entries[1]!.textContent).toContain("No admin on record");
    expect(entries[1]!.textContent).not.toContain("system");
    expect(entries[2]!.textContent).toContain("No admin on record");
    expect(entries[2]!.textContent).toContain("review #9");
    expect(calls.some((c) => c.url.endsWith("/api/admin/facts/42/history"))).toBe(true);
  });

  // Issue #1284: each line names its gag and picture, and a click opens the full record.
  it("History lines name their gag and picture, and a click opens the record in full, bubbles included", async () => {
    const LONG_SCENE = `{NAME} ${"stacks the clouds into a tower and waits for applause from the sky. ".repeat(4)}`.trim();
    stub(SHEET, {
      history: [
        { id: 12, action: "gag_render_approval", reviewId: 6809, actorId: "a1", actorName: "Raena Admin", detail: { gagId: 5, attemptId: 77 }, gag: { ordinal: 2 }, picture: "pet", createdAt: "2026-11-24T12:00:02Z" },
        { id: 11, action: "gag_renders_requested", reviewId: null, actorId: "a1", actorName: "Raena Admin", detail: { gagId: 5, kinds: ["female", "pet"], redraw: false }, gag: { ordinal: 2 }, picture: null, createdAt: "2026-11-24T12:00:01Z" },
        {
          id: 10, action: "gag_save", reviewId: null, actorId: "a1", actorName: "Raena Admin", gag: { ordinal: 1 }, picture: null, createdAt: "2026-11-24T12:00:00Z",
          detail: { gagId: 4, content: { coreSceneOverride: LONG_SCENE, bubbles: [{ type: "speech", entity: "the bartender", text: "That's my umbrella." }, { type: "thought", entity: "subject", text: "Nailed it." }] } },
        },
        { id: 9, action: "deactivate", reviewId: null, actorId: "a1", actorName: "Raena Admin", detail: {}, createdAt: "2026-11-23T12:00:00Z" },
      ],
    });
    open();
    await screen.findByTestId("sheet-wording");
    fireEvent.click(screen.getByTestId("sheet-tab-history"));
    const entries = await screen.findAllByTestId("sheet-history-entry");
    expect(entries.map((e) => e.querySelector("[data-testid=sheet-history-subject]")?.textContent ?? null))
      .toEqual(["· Gag 2 · pet picture", "· Gag 2", "· Gag 1", null]);
    expect(screen.queryByTestId("sheet-history-detail")).toBeNull();

    const saved = entries[2]!.querySelector("button")!;
    expect(saved.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(saved);
    expect(saved.getAttribute("aria-expanded")).toBe("true");
    const detail = screen.getByTestId("sheet-history-detail");
    expect(detail.textContent).toContain(LONG_SCENE);
    expect(detail.textContent).toContain("Speech bubble (the bartender): “That's my umbrella.”");
    expect(detail.textContent).toContain("Thought bubble (subject): “Nailed it.”");
    expect(detail.textContent).toContain("Gag 1");

    // Opening another line closes the first; a click on an open line closes it.
    fireEvent.click(entries[0]!.querySelector("button")!);
    expect(screen.getAllByTestId("sheet-history-detail")).toHaveLength(1);
    expect(screen.getByTestId("sheet-history-detail").textContent).toContain("Gag 2 · pet picture");
    fireEvent.click(entries[0]!.querySelector("button")!);
    expect(screen.queryByTestId("sheet-history-detail")).toBeNull();

    // A record about no gag opens too, with what it stores.
    fireEvent.click(entries[3]!.querySelector("button")!);
    expect(screen.getByTestId("sheet-history-detail").textContent).toContain("record #9");
  });

  it("History with nothing recorded says so", async () => {
    stub();
    open();
    await screen.findByTestId("sheet-wording");
    fireEvent.click(screen.getByTestId("sheet-tab-history"));
    expect((await screen.findByTestId("sheet-history-empty")).textContent).toContain("No admin actions");
  });

  it("a deactivated fact with nothing attached can be deleted, after its number is typed back", async () => {
    const calls = stub({ ...SHEET, isActive: false, commentCount: 0, usage: { overhypes: 0, aiPictures: 0, comments: 0 } });
    const { onChanged, onClose } = open();
    fireEvent.click(await screen.findByTestId("delete-fact-button"));
    const confirm = screen.getByTestId("delete-fact-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("delete-fact-typed"), { target: { value: "41" } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("delete-fact-typed"), { target: { value: "42" } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onChanged).toHaveBeenCalled();
    expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/api/admin/facts/42"))).toBe(true);
  });

  it("delete is held, with the reason, while members' content is attached; a live fact offers none", async () => {
    stub({ ...SHEET, isActive: false });
    open();
    expect(((await screen.findByTestId("delete-fact-button")) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("sheet-delete-held").textContent).toBe("Members have 5 Overhypes, 1 AI Image and 3 comments on it, so it can't be deleted.");
  });

  it("a comment not yet approved holds the delete: the sheet counts every comment, as the server does", async () => {
    stub({ ...SHEET, isActive: false, commentCount: 0, usage: { overhypes: 0, aiPictures: 0, comments: 1 } });
    open();
    expect(((await screen.findByTestId("delete-fact-button")) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("sheet-delete-held").textContent).toBe("Members have 1 comment on it, so it can't be deleted.");
    const usage = screen.getByTestId("sheet-group-usage").textContent ?? "";
    expect(usage).toContain("Approved comments");
    expect(usage).toContain("All comments, any status");
  });

  it("a live fact offers no permanent delete", async () => {
    stub();
    open();
    await screen.findByTestId("deactivate-fact-button");
    expect(screen.queryByTestId("delete-fact-button")).toBeNull();
  });

  it("a fact that is not approved says it isn't on the Facts page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Fact not found" }), { status: 404 })));
    open();
    expect((await screen.findByRole("alert")).textContent).toContain("never approved");
  });

  it("Escape and the close button close it", async () => {
    stub();
    const { onClose } = open();
    await screen.findByTestId("sheet-wording");
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close the fact sheet" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  /**
   * "Example stale" and the Gags view's out-of-date line come from one check
   * (Issue #1368): when a gag's official pictures change, the sheet re-reads
   * its badge and tells the list, even while "Unpublished changes" stays true,
   * and only the latest re-read lands.
   */
  describe("the badge follows the official pictures (Issue #1368)", () => {
    const ex = (attemptId: number) => ({ attemptId, imageUrl: null, outOfDate: null });
    const NO = { live: null, approvedNext: null, working: null };
    /** One approved gag with a draft change: live male #1 and female #2, and the draft's picks for each kind. */
    function picks(next: { male?: number; female?: number }) {
      const scene = { version: 1, requiredVisualDetails: [], forbiddenVisualDetails: [], roleBindings: [], bubbles: [], compositionGuidance: [], styleAgnosticPromptAdditions: [], negativePromptAdditions: [], coreSceneOverride: "{NAME} stares." };
      return gagsView({
        gags: [{
          id: 1, slot: 1, ordinal: 1, state: "approved_with_change", availableToUsers: true, isDefault: true,
          approvedContent: scene, approvedExamples: { male: ex(1), female: ex(2), pet: null }, grandfathered: false, approvedAt: "2026-11-01T00:00:00Z",
          pendingContent: scene, pendingExamples: { male: ex(next.male ?? 1), female: ex(next.female ?? 2), pet: null },
          draftRemoved: false, prefilledUntouched: false, descriptions: { published: null, draft: null },
          roles: {
            male: { ...NO, live: ex(1), approvedNext: next.male ? ex(next.male) : null },
            female: { ...NO, live: ex(2), approvedNext: next.female ? ex(next.female) : null },
            pet: NO,
          },
        }],
      });
    }
    const stale: FactSheetView = { ...SHEET, attention: ["example_stale"], hasUnpublishedChanges: true };
    const clear: FactSheetView = { ...SHEET, attention: [], hasUnpublishedChanges: true };
    const header = () => screen.getByTestId("fact-sheet").querySelector("header")!.textContent ?? "";

    /** Each /gags read answers the next view; each /sheet read the next sheet, held until released when asked. */
    function sequence(views: unknown[], sheets: FactSheetView[], hold: Set<number> = new Set()) {
      let v = 0; let sh = 0;
      const held: Array<() => void> = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        const u = String(url);
        const reply = (json: unknown) => new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
        if (u.endsWith("/sheet")) {
          const n = sh++;
          const body = sheets[Math.min(n, sheets.length - 1)]!;
          if (hold.has(n)) return new Promise<Response>((res) => held.push(() => res(reply(body))));
          return reply(body);
        }
        if (u.endsWith("/gags")) return reply(views[Math.min(v++, views.length - 1)]);
        return reply({});
      }));
      return { release: () => held.splice(0).forEach((r) => r()) };
    }
    /** Leave the Gags tab and come back: the screen reads the gags again. */
    async function reopenGags() {
      fireEvent.click(screen.getByTestId("sheet-tab-overview"));
      fireEvent.click(screen.getByTestId("sheet-tab-gags"));
      await screen.findAllByTestId("gag-card");
    }

    it("keeps the badge after the first replacement, clears it after the last, and brings it back when a replacement goes", async () => {
      sequence([picks({}), picks({ male: 7 }), picks({ male: 7, female: 8 }), picks({ male: 7 })], [stale, stale, clear, stale]);
      const { onChanged } = open();
      await screen.findByTestId("sheet-wording");
      expect(header()).toContain("Example stale");
      fireEvent.click(screen.getByTestId("sheet-tab-gags"));
      await screen.findAllByTestId("gag-card");
      expect(onChanged).not.toHaveBeenCalled(); // The first view is the baseline.

      await reopenGags();
      await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
      expect(header()).toContain("Example stale");

      await reopenGags();
      await waitFor(() => expect(header()).not.toContain("Example stale"));
      expect(onChanged).toHaveBeenCalledTimes(2);

      await reopenGags();
      await waitFor(() => expect(header()).toContain("Example stale"));
      expect(onChanged).toHaveBeenCalledTimes(3);
    });

    it("an earlier re-read landing last does not put back a badge a later one cleared", async () => {
      // Sheet reads: 0 the open, 1 after the first change (held), 2 after the second.
      const s = sequence([picks({}), picks({ male: 7 }), picks({ male: 7, female: 8 })], [stale, stale, clear], new Set([1]));
      open();
      await screen.findByTestId("sheet-wording");
      fireEvent.click(screen.getByTestId("sheet-tab-gags"));
      await screen.findAllByTestId("gag-card");
      await reopenGags();
      await reopenGags();
      await waitFor(() => expect(header()).not.toContain("Example stale"));
      s.release();
      await new Promise((r) => setTimeout(r, 20));
      expect(header()).not.toContain("Example stale");
    });
  });
});
