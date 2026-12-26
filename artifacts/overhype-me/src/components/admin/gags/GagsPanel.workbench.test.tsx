/**
 * Drawing and versions on the gags screen (launch Phase 13, increment 2; plans
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md and PLAN_FACT_GAG_WORKSPACE.md):
 *  - one picture at a time, male by default; picking another star never draws;
 *  - "Save and draw" saves the edit first, then passes the first-draw gate,
 *    then draws exactly the chosen kind;
 *  - a gate refusal draws nothing and shows the refusal;
 *  - while ideas are pending or a fill runs, drawing is held with its reason;
 *  - every render is in the versions, newest first; looking at an old one
 *    offers no approval, its words can be put back in the editor, which
 *    requests nothing, and any two compare with their differences marked;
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
    if (String(url).startsWith("/api/admin/reels/")) return json({ error: "Not found" }, 404); // the published site: no video gags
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

describe("drawing", () => {
  it("shows one picture, male by default, and picking another star draws nothing", async () => {
    const calls = stubFetch(view([gag()]));
    render(<GagsPanel factId={5} reviewId={3} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: null }} />);
    expect((await screen.findAllByTestId("gag-render")).map((r) => r.getAttribute("data-kind"))).toEqual(["male"]);
    fireEvent.click(screen.getAllByTestId("gag-kind")[2]!);
    expect(screen.getByTestId("gag-render").getAttribute("data-kind")).toBe("pet");
    expect(screen.getByTestId("gag-render-status").textContent).toContain("Not drawn yet");
    expect(renders(calls)).toHaveLength(0);
  });

  it("'Save and draw' saves the edit, passes the gate, then draws only the chosen kind", async () => {
    const calls = stubFetch(view([gag()]));
    const order: string[] = [];
    const beforeDraw = vi.fn(async () => { order.push("gate"); return null; });
    render(<GagsPanel factId={5} reviewId={3} subjectNames={["Alex"]} workbench={{ beforeDraw, drawBlockedReason: null }} />);
    const textarea = await screen.findByTestId("visual-concept-textarea");
    fireEvent.change(textarea, { target: { value: "{NAME} lifts the sun." } });
    fireEvent.click(screen.getAllByTestId("gag-kind")[1]!);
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
    render(<GagsPanel factId={5} reviewId={3} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => "Gag ideas must finish first.", drawBlockedReason: null }} />);
    fireEvent.click(await screen.findByTestId("gag-save-and-draw"));
    expect(await screen.findByText("Gag ideas must finish first.")).toBeTruthy();
    expect(renders(calls)).toHaveLength(0);
  });

  it("is disabled with its reason while drawing is held", async () => {
    stubFetch(view([gag()]));
    render(<GagsPanel factId={5} reviewId={3} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: "Gag ideas are still being written; drawing waits for them." }} />);
    expect((await screen.findByTestId("gag-save-and-draw")).hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("gag-draw-blocked").textContent).toContain("Gag ideas are still being written");
  });
});

describe("versions", () => {
  const entry = (attemptId: number, at: string, text: string, kind: "male" | "female" = "male", status: RenderHistoryEntry["status"] = "done"): RenderHistoryEntry => ({
    attemptId, kind, createdAt: at, drawnBy: { userId: null, name: null }, roles: [], status, error: status === "failed" ? "vendor failed" : null,
    imageUrl: status === "done" ? `/img/${attemptId}` : null, gag: scene(text), reference: { identityType: null, assetVersion: null },
    engine: { engineId: null, fallback: null }, prompt: { compiled: null, requests: [] },
    approval: null as never, cost: null as never,
  });

  it("lists every render, newest first; an old one on screen says so, offers no approval, and goes back", async () => {
    stubFetch(view([gag()]), [
      entry(901, "2026-12-03T00:00:00Z", "{NAME} lifts the moon."), entry(3, "2026-12-02T01:00:00Z", "{NAME} lifts the sun.", "female"), entry(2, "2026-12-01T00:00:00Z", "{NAME} lifts the sun.", "male", "failed"),
    ]);
    render(<GagsPanel factId={5} reviewId={3} subjectNames={["Alex"]} />);
    const shown = await screen.findAllByTestId("version");
    expect(shown.map((v) => [v.getAttribute("data-version"), v.getAttribute("aria-pressed")])).toEqual([["901", "true"], ["3", "false"], ["2", "false"]]);
    expect(screen.getByTestId("gag-approve-render")).toBeTruthy();
    fireEvent.click(shown[1]!);
    expect(screen.getByTestId("gag-showing").textContent).toMatch(/^An earlier render, female/);
    expect(screen.queryByTestId("gag-approve-render"), "looking at an old one never approves it").toBeNull();
    fireEvent.click(shown[2]!);
    expect(screen.getByTestId("gag-render").textContent).toContain("Failed: vendor failed");
    fireEvent.click(screen.getByText("Back to the current one"));
    expect(screen.getByTestId("gag-approve-render")).toBeTruthy();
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
    render(<GagsPanel factId={5} reviewId={3} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: null }} />);
    expect(await screen.findAllByTestId("version")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("gag-versions-older"));
    await waitFor(() => expect(screen.getAllByTestId("version")).toHaveLength(2));
    expect(screen.queryByTestId("gag-versions-older"), "no further page").toBeNull();
  });

  it("compares the newest with the one before, marks the words that differ, and lets either side be changed", async () => {
    stubFetch(view([gag()]), [entry(3, "2026-12-03T00:00:00Z", "{NAME} lifts the moon."), entry(2, "2026-12-02T00:00:00Z", "{NAME} lifts the sun."), entry(1, "2026-12-01T00:00:00Z", "{NAME} lifts the moon.")]);
    render(<GagsPanel factId={5} reviewId={3} subjectNames={["Alex"]} />);
    fireEvent.click(await screen.findByTestId("versions-compare"));
    const marks = (side: string) => [...screen.getByTestId(`compare-${side}`).querySelectorAll("mark")].map((m) => m.textContent);
    expect([marks("left"), marks("right")]).toEqual([["moon"], ["sun"]]);
    fireEvent.change(screen.getByRole("combobox", { name: "The version on the right" }), { target: { value: "1" } });
    expect([marks("left"), marks("right")]).toEqual([[], []]);
    expect(screen.getByTestId("compare-left").textContent).toContain("The same words.");
  });

  it("'Use these words' puts an old render's words in the editor and requests nothing", async () => {
    const calls = stubFetch(view([gag()]), [entry(1, "2026-12-01T00:00:00Z", "{NAME} lifts the moon twice.")]);
    render(<GagsPanel factId={5} reviewId={3} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: null }} />);
    fireEvent.click(await screen.findByTestId("version"));
    fireEvent.click(screen.getByTestId("gag-version-use"));
    expect((screen.getByTestId("visual-concept-textarea") as HTMLTextAreaElement).value).toBe("{NAME} lifts the moon twice.");
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("says when nothing has been drawn", async () => {
    stubFetch(view([gag()]));
    render(<GagsPanel factId={5} reviewId={3} subjectNames={["Alex"]} workbench={{ beforeDraw: async () => null, drawBlockedReason: null }} />);
    expect((await screen.findByTestId("versions-empty")).textContent).toBe("No renders of this gag yet.");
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
