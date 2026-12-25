/**
 * The moderation page as a whole: the queue and one fact's review window, from
 * Triage to Approved Renders. What each step's own parts do is their own tests
 * (ReadingStep, VisualConceptCandidates, GagsPanel, moderation/keyboard); this
 * file holds what the page does with them: which step shows, what is sent and
 * when, what a key does to the open fact, and where a late answer goes.
 *
 * The server is a small stateful stub. What the real one stores is
 * routes.reviews, readingStep and visualConceptJobs in the API's tests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, type FactGagsView, type GagView, type RenderScenarioCard } from "@workspace/api-zod";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
// Its own tests hold the editor (it draws on a canvas); the page only hears that a placement was saved.
vi.mock("@/components/facts/example-mask/FaceMaskEditor", () => ({
  FaceMaskEditor: ({ attemptId, onSaved }: { attemptId: number; onSaved?: () => void }) => <button onClick={onSaved}>Save cut-out {attemptId}</button>,
  FaceMaskDisclosure: () => null,
}));

import AdminModeration from "./moderation";

const CREATED = "2026-12-03T00:00:00.000Z";
const FACT_ID = 9462;
type Row = Record<string, unknown> & { id: number; submittedText: string; workflowStage: string };
const row = (id: number, submittedText: string, over: Record<string, unknown> = {}): Row => ({
  id, submittedText, status: "pending", workflowStage: "triage", stagingFactId: null, stagingFact: null, reason: null, adminNote: null,
  createdAt: CREATED, reviewedAt: null, submitter: null, approvedFactId: null, hashtags: ["legend"], rendersRunning: false,
  renderReviewState: null, readingStatus: null, duplicate: { state: "distinct" }, ...over,
});

const example = (attemptId: number) => ({ attemptId, imageUrl: `/img/${attemptId}` });
const tile = (key: RenderScenarioCard["key"], attemptId: number): RenderScenarioCard => ({
  key, label: key, purpose: "", referenceIdentityType: null, required: true, status: "done", stale: false, latestAttemptId: attemptId, imageUrl: null, message: null,
});
function gag(id: number): GagView {
  const picks = { male: example(id * 10 + 1), female: example(id * 10 + 2), pet: example(id * 10 + 3) };
  return {
    id, slot: id, ordinal: id, state: "new", availableToUsers: false, isDefault: false, approvedContent: null,
    approvedExamples: { male: null, female: null, pet: null }, grandfathered: false, approvedAt: null,
    pendingContent: { ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: `{NAME} outlifts a forklift, take ${id}.` },
    pendingExamples: picks, draftRemoved: false, prefilledUntouched: false,
    roles: {
      male: { live: null, approvedNext: picks.male, working: tile("i2i_male_default", id * 10 + 1) },
      female: { live: null, approvedNext: picks.female, working: tile("i2i_female_default", id * 10 + 2) },
      pet: { live: null, approvedNext: picks.pet, working: tile("i2i_nonhuman_animal", id * 10 + 3) },
    },
  } as GagView;
}

const DRAFT = "Normally people watch sharks; here the sharks hold a week for Alex.";
const run = (id: number, status: "ok" | "pending", draftNote: string | null) => ({
  id, status, research: null, draftNote, error: null, createdAt: CREATED, completedAt: status === "ok" ? CREATED : null,
});
const candidate = (title: string) => ({ title, whyItWorks: "It does.", sceneDescription: `{NAME} ${title}.`, tokenValid: true, bubbles: [] });

/** Everything the page sent, and the stub's own state, which a test may change as the server would. */
let sent: { method: string; path: string; body: unknown }[];
let rows: Row[];
/** Reviews not on the page the list shows, found by their number. */
let elsewhere: Row[];
let total: number;
let detail: Record<string, unknown>;
let gags: FactGagsView;
/** Answers for a path's POST or PUT, tried before the defaults. */
let answers: Record<string, () => Response | Promise<Response>>;
const posted = (end: string) => sent.filter((c) => c.path.endsWith(end)).map((c) => c.body);

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollTo = vi.fn() as never;
  sent = []; answers = {}; elsewhere = []; total = 0; detail = {};
  rows = [row(9711, "Alex taught the moon to blink"), row(9712, "Alex once out-waited a glacier"), row(9713, "Alex once taught thunder to whisper")];
  gags = { factId: FACT_ID, isActive: false, review: null, gags: [gag(1), gag(2)], maxGags: 3, draftReady: { ok: true, reason: null }, filling: false, fillFailed: false } as FactGagsView;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url).split("?")[0]!;
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    if (method !== "GET") sent.push({ method, path, body });
    const answer = Object.entries(answers).find(([end]) => method !== "GET" && path.endsWith(end));
    if (answer) return answer[1]();
    if (path === "/api/admin/reviews" && String(url).includes("q=%23")) return Response.json({ reviews: elsewhere, total: elsewhere.length, page: 1, limit: 100 });
    if (path === "/api/admin/reviews") return Response.json({ reviews: rows, total: total || rows.length, page: 1, limit: total ? rows.length : 20 });
    const review = /\/api\/admin\/reviews\/(\d+)$/.exec(path);
    if (review) return Response.json({ ...[...rows, ...elsewhere].find((r) => r.id === Number(review[1])), visualConcepts: { status: "ok", candidates: [], current: true, generatedAt: CREATED }, ...detail });
    if (path.endsWith("/render-history/removed-gags")) return Response.json({ gags: [] });
    if (path.endsWith("/render-history")) return Response.json({ gagId: 1, entries: [], nextBefore: null });
    if (path.startsWith("/api/admin/reels/")) return Response.json({ error: "Not found" }, { status: 404 }); // the published site
    if (path.includes("/gags")) return Response.json(gags);
    return Response.json({ success: true });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.localStorage.clear(); window.history.replaceState(null, "", "/"); });

/** Lets answers land and any timer due within `ms` fire. */
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = async (key: string, init: KeyboardEventInit = {}) => { fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init }); await settle(); };
const click = async (el: HTMLElement) => { fireEvent.click(el); await settle(); };
const byId = (id: string) => screen.getByTestId(id);
const noId = (id: string) => expect(screen.queryByTestId(id), id).toBeNull();
const disabled = (id: string) => (byId(id) as HTMLButtonElement).disabled;
/** The open review, by its window's heading, or null. */
const openReview = () => screen.queryByRole("heading", { name: /^Review #\d+$/ })?.textContent?.replace("Review #", "") ?? null;
async function openQueue() { render(<AdminModeration />); await settle(); }

/** One fact past triage, at `stage`, and its window open. */
async function openAt(stage: "reading" | "gags" | "test_renders", more: Record<string, unknown> = {}) {
  rows = [row(9461, "Alex outlifts a forklift", { workflowStage: stage, stagingFactId: FACT_ID, stagingFact: { id: FACT_ID, isActive: false, visualConceptStatus: "ok" } })];
  detail = more;
  await openQueue();
  await click(screen.getByText('"Alex outlifts a forklift"'));
}
const moveTo = (stage: string) => { rows[0] = { ...rows[0]!, workflowStage: stage }; };

describe("the address", () => {
  it("names the open review and its gag, opens it again from the address alone, and says when it is gone", async () => {
    await openAt("test_renders");
    await click(screen.getAllByTestId("gag-pick")[1]!);
    expect(window.location.search).toBe("?review=9461&gag=p2");
    cleanup();
    elsewhere = rows;
    rows = [];
    await openQueue();
    expect(openReview()).toBe("9461");
    expect(screen.getAllByTestId("gag-pick")[1]!.getAttribute("aria-current")).toBe("true");
    await click(screen.getByRole("button", { name: "Close" }));
    expect([openReview(), window.location.search]).toEqual([null, ""]);
    window.history.replaceState(null, "", "/?review=77");
    await settle();
    expect(screen.getByText("Review #77 is gone.")).toBeTruthy();
  });
});

describe("moving through the queue", () => {
  it("k and j open the next and previous fact, the buttons do the same, and neither leaves the page", async () => {
    total = 40; // more pages follow this one
    await openQueue();
    await press("k");
    expect(openReview()).toBe("9711");
    expect([disabled("review-previous"), disabled("review-next")]).toEqual([true, false]);
    await press("j");
    expect(openReview(), "j on the first moves nothing").toBe("9711");
    await click(byId("review-next"));
    expect(openReview()).toBe("9712");
    await press("k");
    expect(openReview()).toBe("9713");
    expect([disabled("review-previous"), disabled("review-next")]).toEqual([false, true]);
    await press("k");
    expect(openReview(), "k on the last moves nothing").toBe("9713");
    await click(byId("review-previous"));
    await press("j");
    expect(openReview()).toBe("9711");
  });

  it("keys typed in the note do nothing to the fact", async () => {
    await openQueue();
    await press("k");
    await click(byId("approval-note-open"));
    screen.getByPlaceholderText(/personal message/i).focus();
    for (const key of ["a", "2", "2", "k"]) await press(key);
    expect(openReview()).toBe("9711");
    noId("reject-armed");
    expect(sent).toEqual([]);
  });
});

describe("deciding by key", () => {
  it("a reject key waits for a second, deliberate press; Esc cancels it", async () => {
    await openQueue();
    await press("k");
    await press("2");
    await press("2", { repeat: true }); // held down
    expect(byId("reject-armed").textContent).toContain("Press 2 again to reject as spam");
    expect(sent, "one press, held or not, rejects nothing").toEqual([]);
    await press("Escape");
    noId("reject-armed");
    expect(openReview(), "Esc cancels the reject, not the window").toBe("9711");
    await press("4");
    await press("4");
    expect(sent).toEqual([{ method: "POST", path: "/api/admin/reviews/9711/reject", body: { rejectionReason: "lame" } }]);
    expect(openReview(), "a decision closes its window").toBeNull();
  });

  it("a accepts the open fact", async () => {
    await openQueue();
    await press("j");
    expect(openReview()).toBe("9713");
    await press("a");
    expect(sent.map((c) => c.path)).toEqual(["/api/admin/reviews/9713/provisional-approve"]);
    expect(openReview()).toBeNull();
  });

  it("the shortcut sheet cancels a waiting reject, and no key acts behind it", async () => {
    await openQueue();
    await press("k");
    await press("2");
    await press("?");
    expect(byId("shortcut-sheet")).toBeTruthy();
    for (const key of ["a", "2", "4", "4", "k", "p"]) await press(key);
    expect(openReview()).toBe("9711");
    expect(sent).toEqual([]);
    await press("Escape");
    noId("shortcut-sheet");
    noId("reject-armed");
    await press("2");
    expect(byId("reject-armed"), "the keys work again, and ask again").toBeTruthy();
    await press("?");
    noId("reject-armed");
    await press("?");
    noId("shortcut-sheet");
  });
});

describe("a decision still saving when the next fact is opened", () => {
  let answer!: (r: Response) => void;
  async function acceptThenMoveOn() {
    answers["/9711/provisional-approve"] = () => new Promise((r) => { answer = r; });
    await openQueue();
    await press("k");
    await press("a");
    await click(byId("review-next"));
    await click(byId("approval-note-open"));
    fireEvent.change(screen.getByPlaceholderText(/personal message/i), { target: { value: "Half-written" } });
  }

  it("never closes that fact or its note", async () => {
    await acceptThenMoveOn();
    answer(Response.json({ success: true }));
    await settle();
    expect(openReview()).toBe("9712");
    expect((screen.getByPlaceholderText(/personal message/i) as HTMLTextAreaElement).value).toBe("Half-written");
  });

  it("reports its failure on the queue, naming the fact, which can be reopened; the line stays until dismissed (#1564)", async () => {
    await acceptThenMoveOn();
    noId("lost-failure");
    answer(Response.json({ error: "This review was already decided." }, { status: 409 }));
    await settle();
    expect(byId("lost-failure").textContent).toContain("Accept didn't save for Review #9711");
    expect(byId("lost-failure").textContent).toContain("This review was already decided.");
    expect(openReview()).toBe("9712");
    expect(within(screen.getByRole("dialog")).queryByText("This review was already decided.")).toBeNull();
    await click(within(byId("lost-failure")).getByText("Open it"));
    expect(openReview()).toBe("9711");
    await click(within(byId("lost-failure")).getByText("Dismiss"));
    noId("lost-failure");
  });

  it("a failure while its own window is open shows there, not on the queue", async () => {
    answers["/provisional-approve"] = () => Response.json({ error: "This review was already decided." }, { status: 409 });
    await openQueue();
    await press("k");
    await press("a");
    expect(within(screen.getByRole("dialog")).getByText("This review was already decided.")).toBeTruthy();
    noId("lost-failure");
  });
});

describe("Analysis, the first pass", () => {
  it("opens on it, waits live for the run, approves the note as edited, and moves to the gags", async () => {
    await openAt("reading", { reading: { latest: run(77, "pending", null), approved: null } });
    expect(byId("reading-pending")).toBeTruthy();
    detail = { reading: { latest: run(77, "ok", DRAFT), approved: null } };
    await settle(1_200);
    expect((byId("reading-note") as HTMLTextAreaElement).value).toBe(DRAFT);
    fireEvent.change(byId("reading-note"), { target: { value: "The sharks are the audience." } });
    answers["/approve-reading"] = () => { moveTo("gags"); return Response.json({ success: true, workflowStage: "gags" }); };
    await click(byId("approve-reading"));
    expect(posted("/approve-reading")).toEqual([{ text: "The sharks are the audience.", readingId: 77 }]);
    expect(byId("step-tab-concept").getAttribute("aria-current")).toBe("step");
    expect(byId("gags-panel")).toBeTruthy();
  });

  it("Reject past triage deletes gags, so it asks first, and only the yes rejects", async () => {
    await openAt("reading", { reading: { latest: run(77, "ok", DRAFT), approved: null } });
    await click(byId("reject-open"));
    expect(byId("reject-confirm").textContent).toContain("Its gags are deleted");
    await click(screen.getByRole("button", { name: "Keep it" }));
    noId("reject-confirm");
    await click(byId("reject-open"));
    await click(byId("reject-confirm-yes"));
    expect(sent, "nothing is sent without a reason").toEqual([]);
    fireEvent.change(byId("reject-reason"), { target: { value: "visual" } });
    expect(sent, "nothing sent before the yes").toEqual([]);
    await click(byId("reject-confirm-yes"));
    expect(posted("/reject")).toEqual([{ rejectionReason: "visual" }]);
  });

  it("a note typed while rejecting never goes out with an approval, and one written for it does", async () => {
    await openQueue();
    await press("k");
    await click(byId("reject-open"));
    fireEvent.change(screen.getByPlaceholderText(/personal message/i), { target: { value: "Not for us." } });
    await click(screen.getByRole("button", { name: "Keep it" }));
    await press("a");
    expect(posted("/provisional-approve")).toEqual([{}]);
    await press("k");
    await click(byId("approval-note-open"));
    fireEvent.change(screen.getByPlaceholderText(/personal message/i), { target: { value: "Love it." } });
    screen.getByPlaceholderText(/personal message/i).blur();
    await press("a");
    expect(posted("/provisional-approve").at(-1)).toEqual({ adminNote: "Love it." });
  });
});

describe("Analysis past its first pass (#1764)", () => {
  const approved = { text: "The forklift loses, and knows it.", readingId: 77, approvedBy: "a1", approvedAt: CREATED };
  const first = { latest: run(77, "ok", DRAFT), approved, lastOk: run(77, "ok", DRAFT) };
  const rerun = { latest: run(78, "ok", "The forklift feels outclassed."), approved, lastOk: run(78, "ok", "The forklift feels outclassed.") };

  it.each(["gags", "test_renders"] as const)("at %s: the header and the Continue buttons reach it, and the gags stay as they were", async (stage) => {
    await openAt(stage, { reading: first });
    await click(byId("step-tab-reading"));
    expect(byId("reading-approved-note").textContent).toContain(approved.text);
    expect(byId("step-tab-reading").getAttribute("aria-current")).toBe("step");
    await click(byId("step-tab-triage"));
    noId("reading-revisit");
    await click(byId("continue-reading"));
    expect(byId("reading-revisit")).toBeTruthy();
    await click(byId("continue-gags"));
    expect(byId("step-tab-concept").getAttribute("aria-current")).toBe("step");
    await click(screen.getAllByTestId("gag-pick")[1]!);
    await click(byId("step-tab-reading"));
    expect(byId("reading-revisit")).toBeTruthy();
    await click(byId("step-tab-concept"));
    expect(screen.getAllByTestId("gag-pick")[1]!.getAttribute("aria-current")).toBe("true");
  });

  it("a re-run lands live and adopts nothing; Use this note sends the shown text with its reading, and the note follows", async () => {
    await openAt("test_renders", { reading: first });
    await click(byId("step-tab-reading"));
    answers["/reading/retry"] = () => { detail = { reading: { ...first, latest: run(78, "pending", null) } }; return Response.json({}, { status: 202 }); };
    await click(byId("reading-run-again"));
    expect(byId("reading-pending")).toBeTruthy();
    await click(byId("continue-gags")); // it goes on without this step on screen
    detail = { reading: rerun };
    await settle(1_200);
    await click(byId("step-tab-reading"));
    expect((byId("reading-new-note") as HTMLTextAreaElement).value).toBe("The forklift feels outclassed.");
    expect(byId("reading-approved-note").textContent).toContain(approved.text);
    expect(posted("/humor-note")).toEqual([]);

    fireEvent.change(byId("reading-new-note"), { target: { value: "It asks Alex for a spot." } });
    answers["/humor-note"] = () => {
      detail = { reading: { ...rerun, approved: { ...approved, text: "It asks Alex for a spot.", readingId: 78 } } };
      return Response.json({});
    };
    await click(byId("use-reading-note"));
    expect(posted("/humor-note")).toEqual([{ text: "It asks Alex for a spot.", readingId: 78 }]);
    expect(byId("reading-approved-note").textContent).toContain("It asks Alex for a spot.");
    expect(byId("step-tab-reading").getAttribute("aria-current"), "the review stays here").toBe("step");
  });

  it("shows the server's refusal of a replaced reading", async () => {
    await openAt("test_renders", { reading: rerun });
    await click(byId("step-tab-reading"));
    answers["/humor-note"] = () => Response.json({ error: "A newer reading replaced the one on your screen." }, { status: 409 });
    await click(byId("use-reading-note"));
    expect(byId("reading-use-error").textContent).toContain("A newer reading replaced the one on your screen");
  });
});

describe("the gag ideas", () => {
  it("Regenerate shows drafting, then the new ideas, live; a note being typed survives it and saves only on Save note", async () => {
    const ideas = (status: string, ...titles: string[]) => ({ visualConcepts: { status, candidates: titles.map(candidate), current: status === "ok", generatedAt: CREATED, humorNote: null as unknown } });
    await openAt("gags", ideas("ok", "Slams it"));
    await click(byId("humor-note-write"));
    fireEvent.change(byId("humor-note-input"), { target: { value: "The door is the victim." } });
    answers["/visual-concepts/regenerate"] = () => { detail = ideas("pending"); return Response.json({}, { status: 202 }); };
    await click(byId("visual-concepts-generate"));
    expect(byId("visual-concepts-pending")).toBeTruthy();
    expect(screen.getAllByTestId("gag-card"), "the gags stay open to work on meanwhile").toHaveLength(2);
    detail = ideas("ok", "Spins it shut");
    await settle(1_200);
    expect(byId("candidate-title").textContent).toContain("Spins it shut");
    expect((byId("humor-note-input") as HTMLTextAreaElement).value).toBe("The door is the victim.");
    expect(posted("/humor-note")).toEqual([]);
    answers["/humor-note"] = () => {
      const next = ideas("ok", "Spins it shut");
      next.visualConcepts.humorNote = { text: "The door is the victim.", approvedBy: "admin", approvedAt: CREATED };
      detail = next;
      return Response.json({});
    };
    await click(byId("humor-note-save"));
    expect(posted("/humor-note")).toEqual([{ text: "The door is the victim." }]);
    expect(byId("humor-note-approved").textContent).toContain("The door is the victim.");
  });
});

describe("Gags", () => {
  it("shows the ideas over the gag's words; the first draw passes the gate, then draws, and the page says so", async () => {
    await openAt("gags");
    const card = within(screen.getAllByTestId("gag-card")[0]!);
    expect(card.getByTestId("visual-concepts").compareDocumentPosition(card.getByTestId("visual-concept-card")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    noId("continue-approved-renders");
    await click(card.getAllByTestId("gag-kind")[1]!);
    expect(sent, "choosing who to draw draws nothing").toEqual([]);
    answers["/approve-visual-concept"] = () => { moveTo("test_renders"); return Response.json({ success: true, workflowStage: "test_renders" }); };
    await click(card.getByTestId("gag-save-and-draw"));
    expect(sent.map((c) => c.path.split("/").pop())).toEqual(["approve-visual-concept", "renders"]);
    expect(posted("/renders")).toEqual([expect.objectContaining({ kinds: ["female"] })]);
    expect(byId("continue-approved-renders")).toBeTruthy();
  });

  it("an unsaved gag edit keeps Approved Renders shut, by button and by header, and names the gag", async () => {
    await openAt("test_renders");
    expect(disabled("continue-approved-renders")).toBe(false);
    const card = within(screen.getAllByTestId("gag-card")[0]!);
    fireEvent.change(card.getByTestId("visual-concept-textarea"), { target: { value: "{NAME} outlifts two forklifts." } });
    await settle();
    expect(disabled("continue-approved-renders")).toBe(true);
    expect(byId("step-tab-render").tagName).toBe("DIV");
    expect(byId("workbench-unsaved").textContent).toContain("Gag 1");
    await click(card.getByTestId("gag-undo"));
    expect(disabled("continue-approved-renders")).toBe(false);
    await click(byId("step-tab-render"));
    expect(screen.getAllByTestId("approved-gag")).toHaveLength(2);
  });
});

describe("Approved Renders", () => {
  it("publishes with the final hashtags as edited, and goes back to the gags", async () => {
    await openAt("test_renders");
    await click(byId("continue-approved-renders"));
    expect(screen.getAllByTestId("approved-example")).toHaveLength(6);
    await click(byId("step-tab-concept"));
    await click(byId("continue-approved-renders"));
    const tag = within(byId("final-hashtags-section")).getByRole("textbox");
    fireEvent.change(tag, { target: { value: "forklift" } });
    fireEvent.keyDown(tag, { key: "Enter" });
    await click(byId("approve-for-production"));
    expect(posted("/approve-for-production")).toEqual([{ hashtags: ["legend", "forklift"] }]);
  });

  it("is locked, saying why in the server's words, until a saved cut-out makes the fact ready (#1733)", async () => {
    gags.draftReady = { ok: false, reason: "Gag 1 needs its face cut-out placed on the male render." };
    await openAt("test_renders");
    await click(byId("continue-approved-renders"));
    expect(disabled("approve-for-production")).toBe(true);
    expect(screen.getByText("Approve is locked: Gag 1 needs its face cut-out placed on the male render.")).toBeTruthy();
    gags = { ...gags, draftReady: { ok: true, reason: null } };
    await click(screen.getByText("Save cut-out 11"));
    expect(disabled("approve-for-production")).toBe(false);
    expect(screen.queryByText(/Approve is locked/)).toBeNull();
  });
});
