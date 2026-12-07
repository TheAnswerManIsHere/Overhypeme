/**
 * @purpose A small in-memory stand-in for the Eval page's evaluation API, for browser specs that drive the models and prompts wizards without paid fal calls: one eligible fact with one default gag, an estimate, creating an evaluation, listing it, finishing it, the prompt recipes and the judging read. Shared by evalPage.spec.ts and the keyboard journeys.
 */
import type { Page, Route } from "@playwright/test";

export async function stubEvaluations(page: Page): Promise<{ generated: () => unknown[] }> {
  const generated: unknown[] = [];
  let finished = false;
  const evaluation = (id = 9, kind: "engine" | "prompt" = "engine") => ({
    id, description: "GPT vs Nano", createdAt: new Date().toISOString(), finishedAt: finished ? new Date().toISOString() : null,
    status: finished ? "finished" : "judging", images: 2, drawn: 2, inFlight: 0, failed: 0, lost: 0, skippedPanels: 0,
    judgeablePanels: 1, judgedPanels: 1, needsAction: [], engineFamilies: kind === "engine" ? ["gpt-image-2-6", "nano-banana-2-1"] : ["gpt-image-2-6"],
    scenarioKeys: ["i2i_male_default"], lookStyleIds: ["none"], factCount: 1, round: 1, imageSize: "comparison",
  });
  await page.route(/\/api\/admin\/comparison\/eligible-facts/, (route: Route) =>
    route.fulfill({ json: { facts: [{ id: 11, text: "Alex lifts a mountain before breakfast" }], eligibleTotal: 1 } }));
  // Every evaluation draws the gags it is given (plan PLAN_GAG_DIRECT_RENDER.md,
  // Q11: 1): the wizard loads each fact's gags and ticks its default.
  await page.route(/\/api\/admin\/facts\/11\/gags$/, (route: Route) =>
    route.fulfill({ json: { gags: [{ id: 501, slot: 1, ordinal: 1, isDefault: true, approvedContent: { coreSceneOverride: "{NAME} lifts a mountain before breakfast.", bubbles: [] }, pendingContent: null }] } }));
  await page.route(/\/api\/admin\/comparison\/evaluations\/estimate$/, (route: Route) =>
    route.fulfill({ json: { panels: 1, images: 2, totalBoundUsd: 0.6, typicalUsd: 0.25, preparationBoundUsd: 0.4, renderBoundUsd: 0.2, warning: false, refusal: null } }));
  await page.route(/\/api\/admin\/comparison\/evaluations\/9\/finish$/, (route: Route) => { finished = true; return route.fulfill({ json: { progress: evaluation() } }); });
  await page.route(/\/api\/admin\/comparison\/evaluations(\?.*)?$/, (route: Route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { selection: { kind: string } };
      generated.push(body);
      return route.fulfill({ status: 201, json: { setId: body.selection.kind === "prompt" ? 10 : 9, created: true } });
    }
    const kind = new URL(route.request().url()).searchParams.get("kind");
    const made = (k: string) => generated.some((g) => (g as { selection: { kind: string } }).selection.kind === k);
    return route.fulfill({ json: { evaluations: kind === "engine" ? (made("engine") ? [evaluation()] : []) : (made("prompt") ? [evaluation(10, "prompt")] : []) } });
  });
  // One engine with one saved wording version, so the wording step has a choice to make.
  await page.route(/\/api\/admin\/prompt-recipes$/, (route: Route) => route.fulfill({ json: {
    pieces: [],
    families: [{
      family: "gpt-image-2-6", engines: [], liveVersionId: null, promotions: [],
      versions: [{ id: 1, number: 1, note: "Lean wording", createdBy: null, createdAt: new Date().toISOString(), pieces: {} }],
    }],
  } }));
  await page.route(/\/api\/admin\/comparison\/sets\/9\/judging$/, (route: Route) => route.fulfill({ json: {
    set: { id: 9, label: "GPT vs Nano", round: 1, judgingEdition: 2 },
    progress: { panels: 1, judgeable: 1, judged: 1, skipped: 0, lost: 0 },
    panels: [],
  } }));
  return { generated: () => generated };
}
