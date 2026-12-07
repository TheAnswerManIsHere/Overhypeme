/**
 * Gag ideas on an approved fact's sheet (plan
 * docs/plans/PLAN_FACT_SHEET_GAG_IDEAS.md, Testing Plan, frontend): the panel
 * polls only while ideas are being written; "Use as another gag" and
 * "Replace Gag N" send the whole idea to the gag routes with no review named,
 * reload the draft and publish nothing; "Use as another gag" is not offered
 * at three gags; using an idea waits for unsaved gag edits; an unsaved humor
 * note reports itself to the sheet's leave guard; a refusal is said in words.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import {
  EMPTY_VISUAL_STRATEGY_OVERRIDE,
  type FactGagsView,
  type GagView,
  type VisualConceptsResponse,
} from "@workspace/api-zod";
import { FactSheetGagIdeas } from "./FactSheetGagIdeas";

const FACT = 42;
const NONE = { male: null, female: null, pet: null };
const NO_ROLES = { live: null, approvedNext: null, working: null };

function gag(id: number, slot: number): GagView {
  return {
    id, slot, ordinal: slot, state: "approved", availableToUsers: true, isDefault: slot === 1,
    approvedContent: { ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: `{NAME} gag ${slot}.` },
    approvedExamples: NONE, grandfathered: false, approvedAt: "2026-11-01T00:00:00.000Z",
    pendingContent: null, pendingExamples: NONE, draftRemoved: false, prefilledUntouched: false,
    roles: { male: NO_ROLES, female: NO_ROLES, pet: NO_ROLES },
    descriptions: { published: null, draft: null },
  } as GagView;
}

const gagsView = (n: number): FactGagsView => ({
  factId: FACT, isActive: true, review: null, gags: Array.from({ length: n }, (_, i) => gag(i + 1, i + 1)), maxGags: 3,
  draftReady: { ok: false, reason: null }, filling: false, fillFailed: false,
} as FactGagsView);

const IDEAS: VisualConceptsResponse = {
  status: "ok",
  current: true,
  generatedAt: "2026-12-07T00:00:00.000Z",
  humorNote: { text: "The joke is who blinks first.", approvedBy: "a1", approvedAt: "2026-11-02T10:00:00Z" },
  candidates: [1, 2, 3].map((n) => ({ title: `Idea ${n}`, whyItWorks: "It lands.", sceneDescription: `{NAME} idea ${n}.`, tokenValid: true, bubbles: [] })),
} as VisualConceptsResponse;

type Call = { url: string; method: string; body: unknown };

function stubFetch(opts: { ideas?: VisualConceptsResponse | (() => VisualConceptsResponse); refuse?: { status: number; body: unknown }; after?: FactGagsView } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: String(url), method, body });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    if (String(url).endsWith("/gag-ideas")) {
      if (opts.refuse) return json(opts.refuse.body, opts.refuse.status);
      const ideas = typeof opts.ideas === "function" ? opts.ideas() : opts.ideas ?? IDEAS;
      return json(ideas, method === "POST" ? 202 : 200);
    }
    if (String(url).endsWith("/gags/cast")) return json({ cast: [], castExtraction: { promptVersion: "v2", extractedAt: "2026-12-07T00:00:00.000Z", sourceKey: "k" }, unboundSpeakers: [] });
    return json(opts.after ?? gagsView(2));
  }));
  return calls;
}

function mount(over: Partial<Parameters<typeof FactSheetGagIdeas>[0]> = {}) {
  const props = {
    factId: FACT,
    gagsView: gagsView(1),
    unsavedGags: [] as string[],
    onApplied: vi.fn(),
    onNoteSaved: vi.fn(),
    onNoteDirtyChange: vi.fn(),
    onSavingChange: vi.fn(),
    ...over,
  };
  render(<FactSheetGagIdeas {...props} />);
  return props;
}

const useButton = (label: string) => screen.getAllByTestId("candidate-use").find((b) => b.textContent === label);

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("FactSheetGagIdeas", () => {
  it("Use as another gag sends the whole idea to the gag routes with no review, reloads the draft, and publishes nothing", async () => {
    const calls = stubFetch();
    const props = mount();
    await screen.findByTestId("visual-concepts-cards");
    fireEvent.click(useButton("Use as another gag")!);
    await waitFor(() => expect(props.onApplied).toHaveBeenCalled());
    const create = calls.find((c) => c.method === "POST" && c.url === `/api/admin/facts/${FACT}/gags`)!;
    expect(create).toBeTruthy();
    const sent = create.body as { content: { coreSceneOverride: string }; reviewId?: number | null };
    expect(sent.content.coreSceneOverride).toBe("{NAME} idea 1.");
    expect(sent.reviewId ?? null).toBeNull();
    expect(props.onApplied).toHaveBeenCalledWith(gagsView(2));
    expect(calls.some((c) => /\/(publish|discard)$/.test(c.url))).toBe(false);
  });

  it("Replace Gag 1 saves the idea over that gag in the draft with no review", async () => {
    const calls = stubFetch();
    const props = mount();
    await screen.findByTestId("visual-concepts-cards");
    fireEvent.click(useButton("Replace Gag 1")!);
    await waitFor(() => expect(props.onApplied).toHaveBeenCalled());
    const save = calls.find((c) => c.method === "PUT" && c.url === `/api/admin/facts/${FACT}/gags/1`)!;
    expect((save.body as { content: { coreSceneOverride: string } }).content.coreSceneOverride).toBe("{NAME} idea 1.");
    expect((save.body as { reviewId?: number | null }).reviewId ?? null).toBeNull();
    expect(calls.some((c) => /\/(publish|discard)$/.test(c.url))).toBe(false);
  });

  it("does not offer another gag when the fact already has three", async () => {
    stubFetch();
    mount({ gagsView: gagsView(3) });
    await screen.findByTestId("visual-concepts-cards");
    expect(useButton("Use as another gag")).toBeUndefined();
    expect(useButton("Replace Gag 3")).toBeTruthy();
  });

  it("waits for unsaved gag edits before an idea can be used", async () => {
    stubFetch();
    mount({ unsavedGags: ["Gag 1"] });
    await screen.findByTestId("visual-concepts-cards");
    expect(screen.getByTestId("pick-blocked-note").textContent).toContain("Gag 1");
    for (const b of screen.getAllByTestId("candidate-use")) expect((b as HTMLButtonElement).disabled).toBe(true);
  });

  it("polls while ideas are being written and stops once they are", async () => {
    let n = 0;
    const calls = stubFetch({ ideas: () => (++n < 3 ? { ...IDEAS, status: "pending", candidates: [] } : IDEAS) });
    mount();
    await screen.findByTestId("visual-concepts-pending");
    await screen.findByTestId("visual-concepts-cards", {}, { timeout: 5000 });
    const reads = calls.filter((c) => c.url.endsWith("/gag-ideas")).length;
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(calls.filter((c) => c.url.endsWith("/gag-ideas")).length).toBe(reads);
  });

  it("a status the server reports as not started offers Generate and does not poll", async () => {
    const calls = stubFetch({ ideas: { ...IDEAS, status: null, candidates: [], current: false } as VisualConceptsResponse });
    mount();
    const button = await screen.findByTestId("visual-concepts-generate");
    expect((button as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(calls.filter((c) => c.url.endsWith("/gag-ideas"))).toHaveLength(1);
    fireEvent.click(screen.getByTestId("visual-concepts-generate"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/gag-ideas"))).toBe(true));
  });

  it("reports an unsaved humor note to the sheet's leave guard", async () => {
    stubFetch();
    const props = mount();
    fireEvent.click(await screen.findByTestId("humor-note-edit"));
    fireEvent.change(screen.getByTestId("humor-note-input"), { target: { value: "A new read of the joke." } });
    await waitFor(() => expect(props.onNoteDirtyChange).toHaveBeenLastCalledWith(true));
  });

  it("says why when the fact's ideas are refused here", async () => {
    stubFetch({ refuse: { status: 409, body: { error: "This fact is in moderation. Its gag ideas are written in its review.", code: "REVIEW_OPEN" } } });
    mount();
    expect((await screen.findByTestId("sheet-gag-ideas-refused")).textContent).toContain("in moderation");
  });
});
