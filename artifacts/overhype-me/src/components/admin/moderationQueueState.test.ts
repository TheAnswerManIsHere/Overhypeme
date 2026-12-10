/** deriveModerationQueueState — the §8 label table, as a pure unit test. */

import { describe, it, expect } from "vitest";
import { canOpenWizardStep, deriveModerationQueueState, stageToWizardStep } from "./moderationQueueState";

describe("deriveModerationQueueState — label table", () => {
  it("terminal statuses short-circuit regardless of stage", () => {
    expect(deriveModerationQueueState({ status: "approved", workflowStage: "approved" }))
      .toMatchObject({ label: "Approved", spinner: false, actionStep: null, tone: "resolved" });
    expect(deriveModerationQueueState({ status: "rejected", workflowStage: "rejected" }))
      .toMatchObject({ label: "Rejected", spinner: false, actionStep: null, tone: "resolved" });
  });

  it("triage → Needs triage (no spinner, triage step)", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "triage" }))
      .toMatchObject({ label: "Needs triage", spinner: false, actionStep: "triage" });
  });

  it("reading, run pending → Analyzing the fact… (spinner, reading step)", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "reading", readingStatus: "pending" }))
      .toMatchObject({ label: "Analyzing the fact…", spinner: true, actionStep: "reading", tone: "working" });
  });

  it("reading, run ok → Ready to check the analysis", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "reading", readingStatus: "ok" }))
      .toMatchObject({ label: "Ready to check the analysis", spinner: false, actionStep: "reading", tone: "ready" });
  });

  it("reading, run failed → The analysis failed (attention)", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "reading", readingStatus: "failed" }))
      .toMatchObject({ label: "The analysis failed", spinner: false, tone: "attention" });
  });

  it("reading, no run → Analysis not written yet (attention)", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "reading", readingStatus: null }))
      .toMatchObject({ label: "Analysis not written yet", actionStep: "reading", tone: "attention" });
  });

  it("gags, ideas pending → Writing gag ideas… (spinner, concept step)", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "gags", visualConceptStatus: "pending" }))
      .toMatchObject({ label: "Writing gag ideas…", spinner: true, actionStep: "concept", tone: "working" });
  });

  it("gags, ideas ok → Ready for gags", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "gags", visualConceptStatus: "ok" }))
      .toMatchObject({ label: "Ready for gags", spinner: false, actionStep: "concept", tone: "ready" });
  });

  it("gags, ideas failed → Gag ideas failed", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "gags", visualConceptStatus: "failed" }))
      .toMatchObject({ label: "Gag ideas failed", spinner: false, tone: "attention" });
  });

  it("gags with no ideas → Gag ideas not written", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "gags", visualConceptStatus: null }))
      .toMatchObject({ label: "Gag ideas not written", spinner: false, actionStep: "concept", tone: "attention" });
  });

  it("test_renders running → Rendering test images… (spinner, render step)", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "test_renders", renderReviewState: "running" }))
      .toMatchObject({ label: "Rendering test images…", spinner: true, actionStep: "concept", tone: "working" });
  });

  it("test_renders not_started (fresh force batch) also spins", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "test_renders", renderReviewState: "not_started" }))
      .toMatchObject({ label: "Rendering test images…", spinner: true, actionStep: "concept" });
  });

  it("test_renders ready → Renders ready — needs review", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "test_renders", renderReviewState: "ready" }))
      .toMatchObject({ label: "Renders ready — needs review", spinner: false, tone: "ready" });
  });

  it("test_renders needs_attention → Renders need attention", () => {
    expect(deriveModerationQueueState({ status: "pending", workflowStage: "test_renders", renderReviewState: "needs_attention" }))
      .toMatchObject({ label: "Renders need attention", spinner: false, tone: "attention" });
  });
});

describe("stageToWizardStep", () => {
  it("maps each step's stage to its wizard step, and terminal stages to none", () => {
    expect(stageToWizardStep("triage")).toBe("triage");
    expect(stageToWizardStep("reading")).toBe("reading");
    expect(stageToWizardStep("gags")).toBe("concept");
    expect(stageToWizardStep("test_renders")).toBe("concept");
    expect(stageToWizardStep("approved")).toBeNull();
    expect(stageToWizardStep("rejected")).toBeNull();
  });
});

describe("canOpenWizardStep — the step header opens the steps that have a screen", () => {
  const clean = { gagsUnsaved: false };
  const open = (stage: Parameters<typeof canOpenWizardStep>[1], opts = clean) =>
    (["triage", "reading", "concept", "render"] as const).filter((s) => canOpenWizardStep(s, stage, opts));

  it("opens exactly the steps the Back and Continue buttons reach, at each stage", () => {
    expect(open("triage")).toEqual(["triage"]);
    expect(open("reading")).toEqual(["triage", "reading"]);
    // Reading stays reachable once its note is approved (Issue #1764).
    expect(open("gags")).toEqual(["triage", "reading", "concept"]);
    expect(open("test_renders")).toEqual(["triage", "reading", "concept", "render"]);
  });

  it("keeps Approved Renders shut while a gag has unsaved edits", () => {
    expect(open("test_renders", { gagsUnsaved: true })).toEqual(["triage", "reading", "concept"]);
  });

  it("opens nothing on a resolved review", () => {
    expect(open("approved")).toEqual([]);
    expect(open("rejected")).toEqual([]);
  });
});
