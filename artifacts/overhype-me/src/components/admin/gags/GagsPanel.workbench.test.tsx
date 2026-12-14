/**
 * The moderation workbench, "Gags and renders" (launch Phase 13, increment 2;
 * plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md):
 *  - each gag has one render window, male by default; switching the subject
 *    never draws;
 *  - "Save and draw" saves the edit first, then passes the first-draw gate,
 *    then draws exactly the chosen kind;
 *  - a gate refusal draws nothing and shows the refusal;
 *  - while ideas are pending or a fill runs, "Save and draw" is disabled with
 *    its reason;
 *  - a drawn version can be put back in the editor, which requests nothing;
 *  - versions are each drawn content once, newest first, and two compare with
 *    their differences marked;
 *  - Approved Renders shows each gag's approved examples, or says none is
 *    approved yet.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import {
  EMPTY_VISUAL_STRATEGY_OVERRIDE,
  type FactGagsView,
  type GagExample,
  type GagView,
  type RenderHistoryEntry,
  type RenderScenarioCard,
  type VisualPromptStrategyOverride,
} from "@workspace/api-zod";
import { GagsPanel } from "./GagsPanel";
import { diffWords, drawnVersions } from "./GagVersions";
import { ApprovedRenders } from "./ApprovedRenders";

const scene = (text: string): VisualPromptStrategyOverride => ({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: text });
const NONE = { male: null, female: null, pet: null };
const NO_ROLES = { live: null, approvedNext: null, working: null };
const ex = (attemptId: number): GagExample => ({ attemptId, imageUrl: `/img/${attemptId}`, outOfDate: null });
const card = (over: Partial<RenderScenarioCard> = {}): RenderScenarioCard => ({
  key: "i2i_male_default", label: "male", purpose: "", referenceIdentityType: null, required: true,
  status: "done", stale: false, latestAttemptId: 901, imageUrl: "/img/901", message: null, ...over,
});

function gag(over: Partial<GagView> = {}): GagView {
  return {
    id: 7, slot: 1, ordinal: 1, state: "new", availableToUsers: false, isDefault: false,
    approvedContent: null, approvedExamples: NONE, grandfathered: false, approvedAt: null,
    pendingContent: scene("{NAME} lifts the moon."), pendingExamples: NONE,
    draftRemoved: false, prefilledUntouched: false,
    roles: { male: { ...NO_ROLES, working: card() }, female: NO_ROLES, pet: NO_ROLES },
    descriptions: { published: null, draft: null },
    ...over,
  };
}
const view = (gags: GagView[]): FactGagsView => ({ factId: 5, isActive: false, review: { id: 3, stage: "gags" }, gags, maxGags: 3, draftReady: { ok: false, reason: null }, filling: false, fillFailed: false });

type Call = { url: string; method: string; body: unknown };
function stubFetch(initial: FactGagsView, history: RenderHistoryEntry[] = []) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: String(url), method, body });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    if (url === "/api/ai/tokenize-enrichment") {
      const entries = (body as { entries: { path: string; value: string }[] }).entries;
      return json({ results: entries.map((e) => ({ path: e.path, value: e.value, changed: false, usedLlm: false })) });
    }
    if (String(url).endsWith("/gags/cast")) return json({ cast: [], castExtraction: null, unboundSpeakers: [] });
    if (String(url).includes("/render-history/removed-gags")) return json({ gags: [] });
    if (String(url).includes("/render-history")) return json({ gagId: 7, entries: history, nextBefore: null });
    return json(initial);
  }));
  return calls;
}

// Unmount first, then clear: a card still mounted can store its draft after the clear, and the next
// test's card, for the same gag, would open on it (Issue #1871). Testing Library's own unmount runs
// after this hook, too late.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); });

const renders = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.url.endsWith("/renders"));

describe("the workbench's render window", () => {
  it("shows one window, male by default, and switching the subject draws nothing", async () => {
    const calls = stubFetch(view([gag()]));
    render(<GagsPanel factId={5} reviewId={3} rendersEnabled={false} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: null }} />);
    const window_ = await screen.findByTestId("gag-workbench-render");
    expect(within(window_).getAllByTestId("gag-render")).toHaveLength(1);
    expect((screen.getByTestId("gag-render-kind") as HTMLSelectElement).value).toBe("male");
    fireEvent.change(screen.getByTestId("gag-render-kind"), { target: { value: "pet" } });
    expect(within(window_).getByTestId("gag-render").getAttribute("data-kind")).toBe("pet");
    expect(within(window_).getByTestId("gag-render-status").textContent).toContain("Not drawn yet");
    expect(renders(calls)).toHaveLength(0);
  });

  it("'Save and draw' saves the edit, passes the gate, then draws only the chosen kind", async () => {
    const calls = stubFetch(view([gag()]));
    const order: string[] = [];
    const beforeDraw = vi.fn(async () => { order.push("gate"); return null; });
    render(<GagsPanel factId={5} reviewId={3} rendersEnabled={false} subjectNames={["Alex"]} workbench={{ beforeDraw, drawBlockedReason: null }} />);
    const textarea = await screen.findByTestId("visual-concept-textarea");
    fireEvent.change(textarea, { target: { value: "{NAME} lifts the sun." } });
    fireEvent.change(screen.getByTestId("gag-render-kind"), { target: { value: "female" } });
    expect(screen.getByTestId("gag-save-and-draw").textContent).toContain("Save and draw");
    fireEvent.click(screen.getByTestId("gag-save-and-draw"));
    await waitFor(() => expect(renders(calls)).toHaveLength(1));
    const save = calls.findIndex((c) => c.method === "PUT" && c.url.endsWith("/gags/7"));
    const draw = calls.findIndex((c) => c.method === "POST" && c.url.endsWith("/renders"));
    expect(save).toBeGreaterThan(-1);
    expect(save).toBeLessThan(draw);
    expect((calls[save]!.body as { content: VisualPromptStrategyOverride }).content.coreSceneOverride).toBe("{NAME} lifts the sun.");
    expect(beforeDraw).toHaveBeenCalledTimes(1);
    expect((calls[draw]!.body as { kinds: string[] }).kinds).toEqual(["female"]);
  });

  it("a gate refusal draws nothing and says why", async () => {
    const calls = stubFetch(view([gag()]));
    render(<GagsPanel factId={5} reviewId={3} rendersEnabled={false} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => "Gag ideas must finish first.", drawBlockedReason: null }} />);
    fireEvent.click(await screen.findByTestId("gag-save-and-draw"));
    expect(await screen.findByText("Gag ideas must finish first.")).toBeTruthy();
    expect(renders(calls)).toHaveLength(0);
  });

  it("is disabled with its reason while drawing is held", async () => {
    stubFetch(view([gag()]));
    render(<GagsPanel factId={5} reviewId={3} rendersEnabled={false} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: "Gag ideas are still being written; drawing waits for them." }} />);
    expect((await screen.findByTestId("gag-save-and-draw")).hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("gag-draw-blocked").textContent).toContain("Gag ideas are still being written");
  });
});

describe("drawn versions", () => {
  const entry = (attemptId: number, at: string, text: string, kind: "male" | "female" = "male", status: RenderHistoryEntry["status"] = "done"): RenderHistoryEntry => ({
    attemptId, kind, createdAt: at, drawnBy: { userId: null, name: null }, roles: [], status, error: status === "failed" ? "vendor failed" : null,
    imageUrl: status === "done" ? `/img/${attemptId}` : null, gag: scene(text), reference: { identityType: null, assetVersion: null },
    engine: { engineId: null, fallback: null }, prompt: { compiled: null, requests: [] },
    approval: null as never, cost: null as never,
  });

  it("lists each drawn content once, newest first, with its male render", () => {
    const v = drawnVersions([
      entry(1, "2026-12-01T00:00:00Z", "{NAME} lifts the moon."),
      entry(2, "2026-12-02T00:00:00Z", "{NAME} lifts the sun.", "female"),
      entry(3, "2026-12-02T01:00:00Z", "{NAME} lifts the sun."),
      entry(4, "2026-12-01T05:00:00Z", "{NAME} lifts the moon."),
    ]);
    expect(v.map((x) => x.content.coreSceneOverride)).toEqual(["{NAME} lifts the sun.", "{NAME} lifts the moon."]);
    expect(v[0]!.imageUrl).toBe("/img/3");
    expect(v[1]!.imageUrl).toBe("/img/4");
  });

  it("keeps a version's good picture when a newer attempt of it failed or is still drawing (PR #1545 round 1)", () => {
    const v = drawnVersions([
      entry(1, "2026-12-01T00:00:00Z", "{NAME} lifts the moon."),
      entry(2, "2026-12-02T00:00:00Z", "{NAME} lifts the moon.", "male", "failed"),
      entry(3, "2026-12-03T00:00:00Z", "{NAME} lifts the moon.", "male", "rendering"),
      entry(4, "2026-12-01T00:00:00Z", "{NAME} lifts the sun.", "female"),
      entry(5, "2026-12-02T00:00:00Z", "{NAME} lifts the sun.", "male", "failed"),
    ]);
    const byScene = new Map(v.map((x) => [x.content.coreSceneOverride, x.imageUrl]));
    expect(byScene.get("{NAME} lifts the moon.")).toBe("/img/1");
    expect(byScene.get("{NAME} lifts the sun."), "a finished female picture stands in when no male one finished").toBe("/img/4");
  });

  it("loads older versions past the first page when asked (PR #1545 round 1)", async () => {
    const pages: Record<string, unknown> = {
      first: { gagId: 7, entries: [entry(60, "2026-12-03T00:00:00Z", "{NAME} lifts the sun.")], nextBefore: "cursor-1" },
      older: { gagId: 7, entries: [entry(9, "2026-11-01T00:00:00Z", "{NAME} lifts the moon twice.")], nextBefore: null },
    };
    stubFetch(view([gag()]));
    const base = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/render-history?before=cursor-1")) return new Response(JSON.stringify(pages.older), { headers: { "Content-Type": "application/json" } });
      if (String(url).endsWith("/render-history")) return new Response(JSON.stringify(pages.first), { headers: { "Content-Type": "application/json" } });
      return (base as typeof fetch)(url, init);
    }));
    render(<GagsPanel factId={5} reviewId={3} rendersEnabled={false} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: null }} />);
    expect(await screen.findAllByTestId("gag-version")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("gag-versions-older"));
    await waitFor(() => expect(screen.getAllByTestId("gag-version")).toHaveLength(2));
    expect(screen.queryByTestId("gag-versions-older"), "no further page").toBeNull();
  });

  it("marks the words that differ between two scenes", () => {
    const d = diffWords("{NAME} lifts the moon.", "{NAME} lifts the sun.");
    expect(d.left.filter((t) => t.changed).map((t) => t.text)).toEqual(["moon"]);
    expect(d.right.filter((t) => t.changed).map((t) => t.text)).toEqual(["sun"]);
  });

  it("'Use this version' puts it in the editor and requests nothing", async () => {
    const calls = stubFetch(view([gag()]), [entry(1, "2026-12-01T00:00:00Z", "{NAME} lifts the moon twice.")]);
    render(<GagsPanel factId={5} reviewId={3} rendersEnabled={false} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: null }} />);
    fireEvent.click(await screen.findByTestId("gag-version-use"));
    expect((screen.getByTestId("visual-concept-textarea") as HTMLTextAreaElement).value).toBe("{NAME} lifts the moon twice.");
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("says when there is no earlier drawn version", async () => {
    stubFetch(view([gag()]));
    render(<GagsPanel factId={5} reviewId={3} rendersEnabled={false} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: null }} />);
    expect((await screen.findByTestId("gag-versions-empty")).textContent).toBe("No earlier drawn versions");
  });
});

describe("Approved Renders", () => {
  it("shows each gag's approved examples, the male one as the hero, and says when none is approved", async () => {
    stubFetch(view([
      gag({ id: 7, slot: 1, pendingExamples: { male: ex(11), female: null, pet: ex(13) } }),
      gag({ id: 8, slot: 2 }),
    ]));
    render(<ApprovedRenders factId={5} />);
    const gags = await screen.findAllByTestId("approved-gag");
    expect(within(gags[0]!).getAllByTestId("approved-example").map((e) => e.getAttribute("data-kind"))).toEqual(["male", "pet"]);
    expect(within(gags[0]!).getByText("Hero render (male)")).toBeTruthy();
    expect(within(gags[1]!).getByTestId("approved-gag-missing").textContent).toContain("No approved render yet");
  });
});
