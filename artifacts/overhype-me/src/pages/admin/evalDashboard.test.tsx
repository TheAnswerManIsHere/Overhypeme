/**
 * The Eval page (plan docs/plans/PLAN_EVAL_PAGE.md): two tabs kept in the URL;
 * the models wizard from fact search to Generate Images, with step gating,
 * the image count and cost and the over-50 warning; one Generate request with
 * a token, safely repeatable; the evaluations list's statuses, retries, Judge
 * results and Results, and its connection-lost state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";

vi.mock("@/components/admin/PromptRecipes", () => ({ PromptRecipes: () => <div data-testid="recipes-stub" /> }));
vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import EvalDashboard from "./evalDashboard";

type Json = Record<string, unknown>;
let posts: Array<{ url: string; body: Json }> = [];
let evaluations: Json[] = [];
let promptEvaluations: Json[] = [];
let listCalls: string[] = [];
let estimate: Json = { panels: 2, images: 4, totalBoundUsd: 1.23, typicalUsd: 0.41, preparationBoundUsd: 0.5, renderBoundUsd: 0.73, warning: false, refusal: null };
let listFails = false;
let recipeFamilies: Json[] = [];

const EVAL = (over: Json = {}): Json => ({
  id: 7, description: "GPT vs Nano", createdAt: new Date().toISOString(), finishedAt: null, status: "ready",
  images: 4, drawn: 4, inFlight: 0, failed: 0, lost: 0, skippedPanels: 0, judgeablePanels: 2, judgedPanels: 0, needsAction: [],
  engineFamilies: ["gpt-image-2-6", "nano-banana-2-1"], scenarioKeys: ["i2i_male_default"], lookStyleIds: ["none"], factCount: 2, round: 1, imageSize: "comparison",
  ...over,
});

function respond(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  posts = [];
  evaluations = [];
  promptEvaluations = [];
  listCalls = [];
  listFails = false;
  recipeFamilies = [];
  estimate = { panels: 2, images: 4, totalBoundUsd: 1.23, typicalUsd: 0.41, preparationBoundUsd: 0.5, renderBoundUsd: 0.73, warning: false, refusal: null };
  window.history.replaceState(null, "", "/admin/eval");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body ?? "{}")) as Json;
      posts.push({ url, body });
      if (url.endsWith("/evaluations/estimate")) return respond(estimate);
      if (url.endsWith("/evaluations")) return respond({ setId: 9, created: true }, 201);
      return respond({});
    }
    if (url.includes("/eligible-facts")) {
      const q = decodeURIComponent(url.split("q=")[1] ?? "");
      const facts = [{ id: 11, text: "{NAME} lifts a mountain" }, { id: 12, text: "{NAME} outruns light" }].filter((f) => f.text.includes(q));
      return respond({ facts, eligibleTotal: 2 });
    }
    if (url.includes("/comparison/evaluations")) {
      listCalls.push(url);
      if (listFails) return respond({}, 503);
      return respond({ evaluations: url.includes("kind=prompt") ? promptEvaluations : evaluations });
    }
    if (url.endsWith("/facts/11/gags")) {
      return respond({ gags: [
        { id: 501, slot: 1, isDefault: true, approvedContent: { coreSceneOverride: "{NAME} bench-presses a mountain.", bubbles: [], compositionGuidance: ["low angle"] }, pendingContent: null },
        { id: 502, slot: 2, isDefault: false, approvedContent: null, pendingContent: { coreSceneOverride: "{NAME} carries a mountain home; mom gasps.", bubbles: [{ type: "speech", entity: "mom", text: "Put it down!" }] } },
        { id: 503, slot: 3, isDefault: false, approvedContent: null, pendingContent: null },
      ] });
    }
    if (url.endsWith("/facts/12/gags")) {
      return respond({ gags: [{ id: 601, slot: 1, isDefault: true, approvedContent: { coreSceneOverride: "{NAME} outruns a photon.", bubbles: [] }, pendingContent: null }] });
    }
    if (url.endsWith("/look-styles")) return respond([{ id: "anime", label: "Anime" }]);
    if (url.endsWith("/prompt-recipes")) return respond({ families: recipeFamilies });
    return respond({}, 404);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const next = () => fireEvent.click(screen.getByTestId("wizard-next"));
/** Add fact 11 and wait for its default gag to be ticked: every evaluation draws the gags it is given (plan PLAN_GAG_DIRECT_RENDER.md, Q11: 1). */
const addFact11 = async () => {
  fireEvent.click(await screen.findByTestId("wizard-fact-11"));
  await waitFor(() => expect((screen.getByTestId("wizard-gag-501") as HTMLInputElement).checked).toBe(true));
};

describe("the Eval page", () => {
  it("opens on the tab its address names, wording editor and all", () => {
    window.history.replaceState(null, "", "/admin/eval?tab=prompts");
    render(<EvalDashboard />);
    expect(screen.getByTestId("eval-tab-prompts").getAttribute("aria-selected")).toBe("true");
    expect((screen.getByTestId("eval-wording-editor") as HTMLElement).hidden).toBe(false);
  });

  it("walks the prompts wizard: today's wording and the newest are ticked, today's is sent as null, and the new evaluation joins the list with its judging link", async () => {
    recipeFamilies = [{ family: "gpt-image-2-6", engines: [], liveVersionId: null, promotions: [], versions: [
      { id: 2, number: 2, note: "Lean wording", createdBy: null, createdAt: new Date().toISOString(), pieces: {} },
      { id: 1, number: 1, note: "First try", createdBy: null, createdAt: new Date().toISOString(), pieces: {} },
    ] }];
    window.history.replaceState(null, "", "/admin/eval?tab=prompts");
    render(<EvalDashboard />);
    await addFact11();
    next();
    await waitFor(() => expect((screen.getByTestId("wizard-version-0") as HTMLInputElement).checked).toBe(true));
    expect((screen.getByTestId("wizard-version-2") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId("wizard-version-1") as HTMLInputElement).checked).toBe(false);
    next(); next(); next();
    fireEvent.change(screen.getByTestId("wizard-description"), { target: { value: "Lean vs today" } });
    await waitFor(() => expect((screen.getByTestId("wizard-generate") as HTMLButtonElement).disabled).toBe(false));
    promptEvaluations = [EVAL({ id: 9, description: "Lean vs today" })]; // what the server lists once it is made
    fireEvent.click(screen.getByTestId("wizard-generate"));
    expect((await screen.findByTestId("evaluation-judge-9")).getAttribute("href")).toBe("/admin/eval/judge/9");
    const sent = posts.find((p) => p.url.endsWith("/comparison/evaluations"))!.body.selection as { kind: string; engineFamilies: string[]; recipeVersionIds: Array<number | null> };
    expect(sent.kind).toBe("prompt");
    expect(sent.engineFamilies).toEqual(["gpt-image-2-6"]);
    expect(new Set(sent.recipeVersionIds)).toEqual(new Set([null, 2]));
  });

  it("shows two tabs, kept in the URL, with the wording editor only under Evaluate Prompts", async () => {
    render(<EvalDashboard />);
    expect(screen.getByTestId("eval-tab-models").getAttribute("aria-selected")).toBe("true");
    expect((screen.getByTestId("eval-wording-editor") as HTMLElement).hidden).toBe(true);
    fireEvent.click(screen.getByTestId("eval-tab-prompts"));
    expect(window.location.search).toBe("?tab=prompts");
    expect((screen.getByTestId("eval-wording-editor") as HTMLElement).hidden).toBe(false);
    expect(screen.getByTestId("wizard-prompt")).toBeTruthy();
    // Kept mounted on the other tab, so unsaved wording survives a switch (PR #931's build report).
    fireEvent.click(screen.getByTestId("eval-tab-models"));
    expect((screen.getByTestId("eval-wording-editor") as HTMLElement).hidden).toBe(true);
  });

  it("walks the models wizard: search and add facts, tick engines, photo types and looks, see the count and cost, generate once", async () => {
    render(<EvalDashboard />);
    expect((screen.getByTestId("wizard-next") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId("wizard-fact-search"), { target: { value: "mountain" } });
    await addFact11();
    expect(screen.getByTestId("wizard-chosen-facts").textContent).toMatch(/#11/);
    expect(screen.getByTestId("wizard-fact-total").textContent).toMatch(/2 facts are ready/);
    next();
    // The new step takes focus at its step list, so Tab goes on into its choices (Issue #1596).
    expect(document.activeElement).toBe(screen.getByRole("list", { name: "Steps" }));
    expect((screen.getByTestId("wizard-next") as HTMLButtonElement).disabled).toBe(true); // no engine yet
    fireEvent.click(screen.getByTestId("wizard-engine-gpt-image-2-6"));
    fireEvent.click(screen.getByTestId("wizard-engine-nano-banana-2-1"));
    next();
    expect((screen.getByTestId("wizard-photo-i2i_male_default") as HTMLInputElement).checked).toBe(true);
    // Female is offered for the looks (Phase 7 §6) but not checked; non-binary is not offered.
    expect((screen.getByTestId("wizard-photo-i2i_female_default") as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByText(/Non-binary/)).toBeNull();
    next();
    fireEvent.click(await screen.findByTestId("wizard-look-anime"));
    next();
    fireEvent.change(screen.getByTestId("wizard-description"), { target: { value: "GPT vs Nano" } });
    expect((await screen.findByTestId("wizard-count")).textContent).toMatch(/1 gag × 2 engines × 1 photo type × 2 looks = 4 images, usually about \$0\.41, at most \$1\.23/);
    const est = posts.find((p) => p.url.endsWith("/estimate"))!;
    expect(est.body).toEqual({ kind: "engine", factIds: [11], engineFamilies: ["gpt-image-2-6", "nano-banana-2-1"], scenarioKeys: ["i2i_male_default"], lookStyleIds: ["none", "anime"], gagIds: [501] });
    fireEvent.click(screen.getByTestId("wizard-generate"));
    await waitFor(() => expect(posts.some((p) => p.url.endsWith("/comparison/evaluations"))).toBe(true));
    const gen = posts.find((p) => p.url.endsWith("/comparison/evaluations"))!;
    expect(gen.body.description).toBe("GPT vs Nano");
    expect(typeof gen.body.requestToken).toBe("string");
    expect(gen.body.selection).toEqual(est.body);
  });

  it("lets a models evaluation choose each fact's gags: the default ticked, a gag with no content left out, a second gag counted", async () => {
    render(<EvalDashboard />);
    await addFact11();
    expect(screen.queryByTestId("wizard-gag-503")).toBeNull(); // a gag with no content cannot be drawn
    expect(screen.getByTestId("wizard-gags-11").textContent).toMatch(/1 bubble/);
    expect(screen.getByTestId("wizard-gag-unapproved-502")).toBeTruthy();
    expect(screen.queryByTestId("wizard-gag-unapproved-501")).toBeNull();
    expect(screen.queryByTestId("wizard-gag-extras-501")).toBeNull(); // the retired extra-art-direction marker is gone
    fireEvent.click(screen.getByTestId("wizard-gag-501"));
    expect((screen.getByTestId("wizard-next") as HTMLButtonElement).disabled).toBe(true); // no gag left for fact 11
    fireEvent.click(screen.getByTestId("wizard-gag-501"));
    fireEvent.click(screen.getByTestId("wizard-gag-502"));
    next();
    fireEvent.click(screen.getByTestId("wizard-engine-gpt-image-2-6"));
    next(); next(); next();
    fireEvent.change(screen.getByTestId("wizard-description"), { target: { value: "Two gags" } });
    expect((await screen.findByTestId("wizard-count")).textContent).toMatch(/2 gags × 1 engine × 1 photo type × 1 look/);
    const est = posts.find((p) => p.url.endsWith("/estimate"))!;
    expect(est.body).toEqual({ kind: "engine", factIds: [11], engineFamilies: ["gpt-image-2-6"], scenarioKeys: ["i2i_male_default"], lookStyleIds: ["none"], gagIds: [501, 502] });
  });

  it("lists the finished planner-vs-direct comparisons and offers no way to make one (the planner was removed)", async () => {
    window.history.replaceState(null, "", "/admin/eval?tab=paths");
    render(<EvalDashboard />);
    expect(screen.getByTestId("eval-tab-paths").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("eval-panel-paths").textContent).toMatch(/No new ones are made/);
    expect(screen.queryByTestId("wizard-fact-search")).toBeNull(); // no wizard on this tab; the others render nothing while hidden
    fireEvent.click(screen.getByTestId("eval-tab-models"));
    expect(screen.getByTestId("wizard-fact-search")).toBeTruthy();
  });

  it("keeps every fact's default gag when several facts' gags arrive together, and a fact the admin changed keeps that choice", async () => {
    render(<EvalDashboard />);
    fireEvent.change(screen.getByTestId("wizard-fact-search"), { target: { value: "{NAME}" } });
    fireEvent.click(await screen.findByTestId("wizard-fact-11"));
    fireEvent.click(screen.getByTestId("wizard-fact-12"));
    await waitFor(() => {
      expect((screen.getByTestId("wizard-gag-501") as HTMLInputElement).checked).toBe(true);
      expect((screen.getByTestId("wizard-gag-601") as HTMLInputElement).checked).toBe(true);
    });
    expect((screen.getByTestId("wizard-next") as HTMLButtonElement).disabled).toBe(false);
    // Another gag in place of the default. Coming back to this step reads every fact's gags again, and the choice stays.
    fireEvent.click(screen.getByTestId("wizard-gag-502"));
    fireEvent.click(screen.getByTestId("wizard-gag-501"));
    next();
    expect(screen.queryByTestId("wizard-gags")).toBeNull();
    fireEvent.click(screen.getByTestId("wizard-back"));
    expect((await screen.findByTestId("wizard-gag-502") as HTMLInputElement).checked).toBe(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect((screen.getByTestId("wizard-gag-501") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId("wizard-gag-601") as HTMLInputElement).checked).toBe(true);
  });

  it("warns above fifty images", async () => {
    estimate = { ...estimate, images: 120, warning: true };
    render(<EvalDashboard />);
    await addFact11();
    next();
    fireEvent.click(screen.getByTestId("wizard-engine-muse-image"));
    next(); next(); next();
    expect((await screen.findByTestId("wizard-warning")).textContent).toMatch(/120 images/);
  });

  it("lists evaluations with Judge results, Results, and each failure's retry", async () => {
    evaluations = [
      EVAL({ id: 7, status: "ready" }),
      EVAL({ id: 8, description: "With a failure", status: "needs_action", needsAction: [
        { panelId: 3, cellId: null, action: "retry_scene", costs: true, boundUsd: 0.92, reason: "planner failed: down" },
        { panelId: 4, cellId: 40, action: "retry_storage", costs: false, boundUsd: null, reason: "storage failed" },
      ] }),
      EVAL({ id: 9, status: "finished", finishedAt: new Date().toISOString(), judgedPanels: 2 }),
    ];
    render(<EvalDashboard />);
    expect((await screen.findByTestId("evaluation-judge-7")).getAttribute("href")).toBe("/admin/eval/judge/7");
    expect(screen.getByTestId("evaluation-status-8").textContent).toMatch(/Needs action: 2 to retry/);
    expect(screen.getByTestId("evaluation-retry-retry_storage:40").textContent).toMatch(/Retry storage · free/);
    expect(screen.getByTestId("evaluation-retry-retry_scene:3").textContent).toMatch(/Retry scene · at most \$0\.92/);
    expect(screen.queryByTestId("evaluation-results-8")).toBeNull(); // nothing judged yet
    fireEvent.click(screen.getByTestId("evaluation-retry-retry_scene:3"));
    await waitFor(() => expect(posts.some((p) => p.url.endsWith("/panels/3/reprepare"))).toBe(true));
    expect(screen.getByTestId("evaluation-results-9").getAttribute("href")).toBe("/admin/eval/results?sets=9");
    expect(screen.queryByTestId("evaluation-judge-9")).toBeNull();
  });

  it("keeps each tab's draft across a tab switch and the browser's back button, and shows each tab only its own evaluations", async () => {
    evaluations = [EVAL({ id: 7, description: "A models evaluation" })];
    promptEvaluations = [EVAL({ id: 20, description: "A wording evaluation", engineFamilies: ["gpt-image-2-6"] })];
    render(<EvalDashboard />);
    await addFact11();
    next();
    expect(screen.getByTestId("wizard-engines")).toBeTruthy();
    expect(await screen.findByTestId("evaluation-7")).toBeTruthy();
    fireEvent.click(screen.getByTestId("eval-tab-prompts"));
    expect(screen.getByTestId("wizard-facts")).toBeTruthy(); // the prompts wizard starts at its own first step
    expect(await screen.findByTestId("evaluation-20")).toBeTruthy();
    expect(screen.queryByTestId("evaluation-7")).toBeNull();
    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.getByTestId("eval-tab-models").getAttribute("aria-selected")).toBe("true"));
    expect(screen.getByTestId("wizard-engines")).toBeTruthy(); // the models draft is where it was left
    fireEvent.click(screen.getByTestId("wizard-back"));
    expect(screen.getByTestId("wizard-chosen-facts").textContent).toMatch(/#11/);
    expect(screen.queryByTestId("evaluation-20")).toBeNull();
  });

  it("offers Resume generation for work never started, and a generating evaluation on the hidden tab keeps being polled", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    evaluations = [EVAL({ id: 7, status: "generating", drawn: 0, needsAction: [{ panelId: 0, cellId: null, action: "resume", costs: true, boundUsd: 1.5, reason: "2 scenes or pictures not started" }] })];
    render(<EvalDashboard />);
    const resume = await screen.findByTestId("evaluation-retry-resume:7");
    expect(resume.textContent).toMatch(/Resume generation · at most \$1\.50/);
    fireEvent.click(resume);
    await waitFor(() => expect(posts.some((p) => p.url.endsWith("/evaluations/7/resume"))).toBe(true));
    fireEvent.click(screen.getByTestId("eval-tab-prompts"));
    const before = listCalls.filter((u) => u.includes("kind=engine")).length;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
    expect(listCalls.filter((u) => u.includes("kind=engine")).length).toBeGreaterThan(before);
  });

  it("after an unanswered Generate, locks to what was sent: retry repeats it with the same token, changing choices takes a new one", async () => {
    let failGenerate = true;
    const base = (globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>);
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && url.endsWith("/comparison/evaluations") && failGenerate) {
        posts.push({ url, body: JSON.parse(String(init.body)) as Json });
        throw new Error("network down");
      }
      return base(url, init);
    }));
    render(<EvalDashboard />);
    await addFact11();
    next();
    fireEvent.click(screen.getByTestId("wizard-engine-gpt-image-2-6"));
    next(); next(); next();
    fireEvent.change(screen.getByTestId("wizard-description"), { target: { value: "First" } });
    await waitFor(() => expect(screen.getByTestId("wizard-count").textContent).toMatch(/= 4 images/));
    fireEvent.click(screen.getByTestId("wizard-generate"));
    expect((await screen.findByTestId("wizard-uncertain")).textContent).toMatch(/may or may not have started/);
    expect(screen.queryByTestId("wizard-back")).toBeNull(); // the choices cannot be edited under that token
    const first = posts.filter((p) => p.url.endsWith("/comparison/evaluations"))[0]!.body;
    failGenerate = false;
    fireEvent.click(screen.getByTestId("wizard-retry-same"));
    await waitFor(() => expect(posts.filter((p) => p.url.endsWith("/comparison/evaluations")).length).toBe(2));
    const retried = posts.filter((p) => p.url.endsWith("/comparison/evaluations"))[1]!.body;
    expect(retried).toEqual(first); // same token, same selection, same description
  });

  it("changing the choices after an unanswered Generate starts a new evaluation under a new token", async () => {
    const base = (globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>);
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && url.endsWith("/comparison/evaluations")) {
        posts.push({ url, body: JSON.parse(String(init.body)) as Json });
        if (calls++ === 0) return respond({ error: "boom" }, 502);
        return respond({ setId: 9, created: true }, 201);
      }
      return base(url, init);
    }));
    render(<EvalDashboard />);
    await addFact11();
    next();
    fireEvent.click(screen.getByTestId("wizard-engine-gpt-image-2-6"));
    next(); next(); next();
    fireEvent.change(screen.getByTestId("wizard-description"), { target: { value: "First" } });
    await waitFor(() => expect(screen.getByTestId("wizard-count").textContent).toMatch(/= 4 images/));
    fireEvent.click(screen.getByTestId("wizard-generate"));
    fireEvent.click(await screen.findByTestId("wizard-start-over"));
    fireEvent.change(screen.getByTestId("wizard-description"), { target: { value: "Second" } });
    fireEvent.click(screen.getByTestId("wizard-generate"));
    await waitFor(() => expect(posts.filter((p) => p.url.endsWith("/comparison/evaluations")).length).toBe(2));
    const [a, b] = posts.filter((p) => p.url.endsWith("/comparison/evaluations")).map((p) => p.body);
    expect(a!.requestToken).not.toBe(b!.requestToken);
    expect(b!.description).toBe("Second");
  });

  it("never lets an older list answer replace a newer one or stop polling", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const base = (globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>);
    const held: Array<() => void> = [];
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/comparison/evaluations?kind=engine")) {
        const k = n++;
        if (k === 0) return new Promise<Response>((res) => held.push(() => res(respond({ evaluations: [] })))); // the stale first load
        return respond({ evaluations: [EVAL({ status: "generating", drawn: 1 })] });
      }
      return base(url, init);
    }));
    render(<EvalDashboard />);
    // Generate Images refreshes the list; that later load lands first.
    await addFact11();
    next();
    fireEvent.click(screen.getByTestId("wizard-engine-gpt-image-2-6"));
    next(); next(); next();
    fireEvent.change(screen.getByTestId("wizard-description"), { target: { value: "Run" } });
    await waitFor(() => expect(screen.getByTestId("wizard-count").textContent).toMatch(/= 4 images/));
    fireEvent.click(screen.getByTestId("wizard-generate"));
    expect((await screen.findByTestId("evaluation-status-7")).textContent).toMatch(/Generating/);
    // The stale first answer (no evaluations) arrives late and is ignored.
    await act(async () => { held.forEach((h) => h()); });
    expect(screen.getByTestId("evaluation-status-7").textContent).toMatch(/Generating/);
    const before = n;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
    expect(n).toBeGreaterThan(before); // still polling
  });

  it("polls while generating and says the connection is lost rather than that the server stopped", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    evaluations = [EVAL({ status: "generating", drawn: 1 })];
    render(<EvalDashboard />);
    expect((await screen.findByTestId("evaluation-status-7")).textContent).toMatch(/Generating: 1 of 4/);
    listFails = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
    expect((await screen.findByTestId("evaluations-connection-lost")).textContent).toMatch(/Connection lost/);
    expect(screen.getByTestId("evaluation-status-7").textContent).toMatch(/Generating/); // last known status kept
    listFails = false;
    evaluations = [EVAL({ status: "ready" })];
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
    await waitFor(() => expect(screen.queryByTestId("evaluations-connection-lost")).toBeNull());
    expect(screen.getByTestId("evaluation-status-7").textContent).toMatch(/Ready to judge/);
  });
});
