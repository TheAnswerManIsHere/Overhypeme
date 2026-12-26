/**
 * Video gags on the gags screen (prototype, Issue #2235; plans
 * PLAN_REEL_PROMPT_BUILDER.md and PLAN_FACT_GAG_WORKSPACE.md, *Done when*):
 * what the screen itself holds. Words are saved as they are typed, and a failed
 * or clashing save keeps them; an answer from the AI goes to the gag that asked
 * and never over newer typing; a double press or a lost reply buys one take;
 * an older take's words come back for nothing; and the old Reels address leads
 * to the fact.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { compileReel, emptyReelDirection, reelPriceUsd, type ReelAskView, type ReelDirection, type ReelGagView, type ReelTakeView } from "@workspace/api-zod/reelDirection";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

import AdminReels from "@/pages/admin/reels";
import { GagsPanel } from "../gags/GagsPanel";

const DRAFT: ReelDirection = {
  ...emptyReelDirection(), setup: { place: "a drafted park", time: "dawn", weather: "clear", look: "warm", others: "a dog" },
  beats: [1, 2, 3].map((n) => ({ happens: `drafted ${n}`, characters: [{ who: "The dog", does: "digs in", says: "", voice: "" }], camera: `move ${n}`, cut: false, pace: "steady" as const })),
};
const OUTFITS = [{ id: "ringmaster", label: "Ringmaster", group: "Stage Stars", fits: "person", lettering: false, imagePath: "/images/outfits/ringmaster.webp" }];
const LONG = { timeout: 4000 };
const at = (place: string): ReelDirection => ({ ...DRAFT, setup: { ...DRAFT.setup, place } });
const video = (id: number, over: Partial<ReelGagView> = {}): ReelGagView => ({ id, star: "male", direction: emptyReelDirection(), version: 1, chosenTakeId: null, finish: null, removed: false, takes: 0, latest: null, ...over });
/** The database hands a direction's parts back in an order of its own. */
const reordered = (v: unknown): unknown => (Array.isArray(v) ? v.map(reordered) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reordered(x)])) : v);

let gags: ReelGagView[];
let takes: ReelTakeView[];
let asks: Map<string, ReelAskView>;
let sent: Array<{ method: string; path: string; body: Record<string, unknown> }>;
let onAsk: (body: Record<string, unknown>) => ReelAskView;
/** Answers tried before the pretend server's own, once each. */
let next: Array<(method: string, path: string) => Response | Error | null>;
const of = (method: string, path: string) => sent.filter((s) => s.method === method && s.path.startsWith(path));

beforeEach(() => {
  localStorage.clear();
  gags = [video(1), video(2, { direction: at("the second gag's park") })];
  takes = []; asks = new Map(); sent = []; next = [];
  onAsk = (b) => (b["kind"] === "read" ? { state: "done", reading: { pictures: "A park at dawn.", unclear: ["Who barks."] } } : { state: "done", direction: DRAFT });
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const full = String(url), method = init?.method ?? "GET";
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (full.includes("/render-history")) return json({ gags: [], entries: [], nextBefore: null });
    if (!full.startsWith("/api/admin/reels")) return json({ factId: 7, isActive: true, review: null, gags: [], maxGags: 3, draftReady: { ok: true, reason: null }, filling: false, fillFailed: false });
    const path = full.replace("/api/admin/reels", "");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (method !== "GET") sent.push({ method, path, body });
    for (const [i, n] of next.entries()) {
      const answer = n(method, path);
      if (answer) { next.splice(i, 1); if (answer instanceof Error) throw answer; return answer; }
    }
    return server(method, path, body, json);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function server(method: string, path: string, body: Record<string, unknown>, json: (v: unknown, status?: number) => Response): Response {
  if (path === "/options") return json({ outfits: OUTFITS });
  if (path.startsWith("/place")) return json({ path: "/admin/moderation?review=9" });
  if (path.startsWith("/gags?")) return json({ gags: reordered(gags), template: "{NAME} waits." });
  if (path === "/gags") { gags.push(video(gags.length + 1)); return json({ gag: gags.at(-1) }, 201); }
  const gag = gags.find((g) => path === `/gags/${g.id}`);
  if (gag && method === "PUT") {
    if (body["version"] !== gag.version) return json({ error: "This video gag was changed in another window.", gag: reordered(gag) }, 409);
    Object.assign(gag, { star: body["star"], direction: body["direction"], version: gag.version + 1 });
    return json({ gag: reordered(gag) });
  }
  if (gag) { Object.assign(gag, body); return json({ gag: reordered(gag) }); }
  if (path === "/asks") { asks.set(String(body["key"]), onAsk(body)); return json({ state: "working" }, 202); }
  if (path.startsWith("/asks/")) return json(asks.get(path.slice(6)));
  if (path.startsWith("/takes?")) return json({ takes: takes.filter((t) => t.gagId === Number(path.split("=")[1])) });
  const had = takes.find((t) => (t as ReelTakeView & { key?: unknown }).key === body["key"]);
  if (had) return json({ take: had }, 202);
  const direction = body["direction"] as ReelDirection;
  const take = { key: body["key"], id: takes.length + 1, gagId: Number(body["gagId"]), star: "male" as const, direction, prompt: compileReel(direction, "male", null).prompt, seconds: direction.seconds, priceUsd: reelPriceUsd(direction.seconds), status: "done" as const, error: null, hasVideo: true, createdAt: new Date().toISOString() };
  takes = [take, ...takes];
  return json({ take }, 202);
}

const panel = () => <GagsPanel factId={7} reviewId={null} subjectNames={[]} />;
/** The fact's gags, with Video 1 on screen. */
async function open() {
  const r = render(panel());
  fireEvent.click((await screen.findAllByTestId("gag-pick"))[0]!);
  await waitFor(() => expect(screen.getAllByTestId("reel-gag")).toHaveLength(2));
  return r;
}
const card = (n = 1) => within(screen.getAllByTestId("reel-gag")[n - 1]!);
const value = (id: string, n = 1) => (card(n).getByTestId(id) as HTMLTextAreaElement).value;
const type = (id: string, v: string, n = 1) => fireEvent.change(card(n).getByTestId(id), { target: { value: v } });
const press = (id: string, n = 1) => fireEvent.click(card(n).getByTestId(id));
const go = (n: number) => fireEvent.click(screen.getAllByTestId("gag-pick")[n - 1]!);
const listed = (n: number) => screen.getAllByTestId("gag-pick-state")[n - 1]!.textContent;
const drafted = async () => { press("reel-draft"); await waitFor(() => expect(value("reel-place")).toBe("a drafted park"), LONG); };
const renderable = () => waitFor(() => expect((card().getByTestId("reel-render-button") as HTMLButtonElement).disabled).toBe(false));

it("runs from an empty gag to two takes compared, chooses one, and brings the older one's words back for nothing", async () => {
  await open();
  expect(listed(1)).toBe("Empty");
  await drafted();
  expect(card().getByTestId("reel-prompt-text").textContent).toContain("a drafted park");

  press("reel-read");
  const reading = await card().findByTestId("reel-reading", {}, LONG);
  expect(reading.textContent).toContain("A park at dawn.");
  expect(reading.textContent).not.toContain("Out of date");
  type("reel-camera-2", "Races round STAR.");
  expect(card().getByTestId("reel-reading").textContent).toContain("Out of date");

  const button = card().getByTestId("reel-render-button");
  expect(button.textContent).toContain("Render 12 s · $0.48");
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(card().getAllByTestId("version")).toHaveLength(1));
  expect(of("POST", "/takes"), "a double press is one take").toHaveLength(1);
  press("reel-choose");
  await waitFor(() => expect(listed(1)).toBe("✓ Clip chosen"));

  fireEvent.change(card().getByTestId("reel-seconds"), { target: { value: "20" } });
  fireEvent.click(within(card().getByTestId("reel-beat-2")).getByRole("button", { name: "Linger" }));
  const spans = [1, 2, 3].map((n) => Number(/About ([\d.]+)/.exec(card().getByTestId(`reel-beat-seconds-${n}`).textContent!)![1]));
  expect(spans.reduce((a, b) => a + b, 0)).toBe(20);
  expect(card().getByTestId("reel-stale")).toBeTruthy();
  await renderable();
  expect(card().getByTestId("reel-render-button").textContent).toContain("20 s · $0.80");
  press("reel-render-button");
  await waitFor(() => expect(card().getAllByTestId("version")).toHaveLength(2));
  expect(card().getByTestId("reel-showing").textContent, "the new take is on screen").toMatch(/^Take 2 /);
  expect(gags[0]!.chosenTakeId, "and it does not replace the chosen one").toBe(1);
  expect(card().queryByTestId("reel-stale")).toBeNull();

  press("versions-compare");
  expect(screen.getByTestId("compare-left").textContent).toMatch(/pace.*linger.*Length.*20 seconds/s);
  fireEvent.click(within(screen.getByTestId("compare")).getByRole("button", { name: "Close" }));

  type("reel-place", "somewhere else");
  fireEvent.click(card().getAllByTestId("version")[1]!);
  press("reel-use-words");
  expect(value("reel-place")).toBe("a drafted park");
  expect(card().getByTestId("reel-render-button").textContent).toContain("12 s");
  press("reel-undo");
  expect(value("reel-place")).toBe("somewhere else");
  expect(of("POST", "/takes")).toHaveLength(2);
}, 20_000);

describe("the AI's answers", () => {
  const camera = (b: Record<string, unknown>): ReelAskView => {
    const d = structuredClone(b["direction"] as ReelDirection);
    d.beats[0]!.camera = "a new move";
    d.setup.place = "a place nobody asked for";
    return { state: "done", direction: d };
  };

  it("a new suggestion changes its own part, on the gag that asked, and keeps what was typed while it was thinking", async () => {
    await open();
    await drafted();
    onAsk = camera;
    press("reel-suggest-beat1.camera");
    type("reel-happens-2", "typed meanwhile");
    go(2);
    expect(listed(1)).toBe("Thinking…");
    await waitFor(() => expect(value("reel-camera-1")).toBe("a new move"), LONG);
    expect([value("reel-happens-2"), value("reel-place")]).toEqual(["typed meanwhile", "a drafted park"]);
    expect(value("reel-camera-1", 2), "the gag on screen did not ask").toBe("move 1");
  });

  it("one that arrives after its own part was changed is offered, never put over it", async () => {
    await open();
    await drafted();
    onAsk = camera;
    press("reel-suggest-beat1.camera");
    type("reel-camera-1", "my own move");
    const offer = await card().findByTestId("reel-late", {}, LONG);
    expect(value("reel-camera-1")).toBe("my own move");
    fireEvent.click(within(offer).getByText("Use it anyway"));
    expect(value("reel-camera-1")).toBe("a new move");
  });

  it("says what went wrong and asks nothing again by itself", async () => {
    await open();
    onAsk = () => ({ state: "failed", error: "The AI did not answer." });
    press("reel-draft");
    expect(await screen.findByText("The AI did not answer.", {}, LONG)).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(of("POST", "/asks")).toHaveLength(1);
  });
});

it("a render whose reply was lost is looked for under the same key, even after a look at another gag", async () => {
  await open();
  await drafted();
  // The request arrives twice and neither answer comes back.
  next = [1, 2].map(() => (m: string, p: string) => (m === "POST" && p === "/takes" ? new TypeError("lost") : null));
  press("reel-render-button");
  expect(await screen.findByText(/we don't know whether this render started/)).toBeTruthy();
  go(2);
  go(1);
  press("reel-render-button");
  await waitFor(() => expect(card().getAllByTestId("version")).toHaveLength(1));
  expect(new Set(of("POST", "/takes").map((s) => s.body["key"])).size).toBe(1);
  await renderable();
  press("reel-render-button");
  await waitFor(() => expect(card().getAllByTestId("version")).toHaveLength(2));
});

describe("saving", () => {
  it("saves what was typed a moment later, and what was typed last when the screen closes", async () => {
    const { unmount } = await open();
    type("reel-place", "a car park");
    await waitFor(() => expect(gags[0]!.direction.setup.place).toBe("a car park"), LONG);
    await waitFor(() => expect(card().getByTestId("reel-saved").textContent).toBe("Saved"));
    type("reel-place", "a rooftop");
    unmount();
    await waitFor(() => expect(gags[0]!.direction.setup.place).toBe("a rooftop"));
    expect(of("PUT", "/gags/2"), "a gag nobody touched is not saved").toEqual([]);
  });

  it("a save that fails keeps the words, says so, and goes through when asked again", async () => {
    await open();
    next = [(m) => (m === "PUT" ? new TypeError("offline") : null)];
    type("reel-place", "a car park");
    const failed = await card().findByTestId("reel-save-failed", {}, LONG);
    expect([value("reel-place"), listed(1)]).toEqual(["a car park", "Not saved: see why"]);
    fireEvent.click(within(failed).getByText("Save again"));
    await waitFor(() => expect(gags[0]!.direction.setup.place).toBe("a car park"));
    await waitFor(() => expect(card().queryByTestId("reel-save-failed")).toBeNull());
  });

  it("never writes over another window's newer words: he keeps his or takes theirs", async () => {
    await open();
    Object.assign(gags[0]!, { version: 5, direction: at("the other window") });
    type("reel-place", "mine");
    await card().findByTestId("reel-clash", {}, LONG);
    type("reel-place", "mine, and more of it");
    await act(async () => { await new Promise((r) => setTimeout(r, 1000)); });
    expect([gags[0]!.direction.setup.place, value("reel-place")], "typing on does not settle it").toEqual(["the other window", "mine, and more of it"]);
    fireEvent.click(within(card().getByTestId("reel-clash")).getByText("Keep mine"));
    await waitFor(() => expect(gags[0]!.direction.setup.place).toBe("mine, and more of it"));
    Object.assign(gags[0]!, { version: 9, direction: at("the other window") });
    type("reel-place", "mine again");
    fireEvent.click(within(await card().findByTestId("reel-clash", {}, LONG)).getByText("Use the other window's"));
    expect(value("reel-place")).toBe("the other window");
    expect(gags[0]!.version).toBe(9);
  });

  it("offers back what this browser kept from the old page, on the first video gag, and never applies it by itself", async () => {
    localStorage.setItem("reel-direction:7", JSON.stringify({ star: "female", direction: at("kept in this browser") }));
    const { unmount } = await open();
    expect([screen.getAllByTestId("reel-leftover").length, value("reel-place")]).toEqual([1, ""]);
    // Closing without answering loses nothing.
    unmount();
    await open();
    fireEvent.click(within(card().getByTestId("reel-leftover")).getByText("Use them"));
    expect(value("reel-place")).toBe("kept in this browser");
    await waitFor(() => expect(gags[0]).toMatchObject({ star: "female", direction: { setup: { place: "kept in this browser" } } }), LONG);
    expect(localStorage.length).toBe(0);
  });

  it("words an earlier closing could not save are offered back, and closing again without an answer keeps them", async () => {
    localStorage.setItem("reel-gag:1", JSON.stringify({ star: "male", direction: at("never saved") }));
    for (const _ of [1, 2]) {
      const { unmount } = await open();
      expect(card().getByTestId("reel-leftover")).toBeTruthy();
      expect(value("reel-place")).toBe("");
      unmount();
    }
  });

  it("the same words in the database's own order are not a difference", async () => {
    localStorage.setItem("reel-gag:2", JSON.stringify({ star: "male", direction: at("the second gag's park") }));
    await open();
    expect(screen.queryByTestId("reel-leftover")).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 1000)); });
    expect(of("PUT", "/gags")).toEqual([]);
  });
});

it("a picked outfit replaces the words, and goes when the star is a pet", async () => {
  await open();
  type("reel-outfit-words", "a red tracksuit");
  expect(card().getByTestId("reel-prompt-text").textContent).toContain("a red tracksuit");
  press("reel-outfit-ringmaster");
  expect(card().getByTestId("reel-prompt-text").textContent).toContain("@Image2 shows a costume");
  fireEvent.click(card().getByRole("button", { name: "Example pet" }));
  expect(card().queryByTestId("reel-outfit-picked")).toBeNull();
  expect(card().getByTestId("reel-prompt-text").textContent).toContain("a red tracksuit");
});

it("adds a third video gag and offers no fourth; a removed one is brought back from Removed gags", async () => {
  await open();
  fireEvent.click(screen.getByTestId("reel-gag-add"));
  await waitFor(() => expect(screen.getAllByTestId("reel-gag")).toHaveLength(3));
  expect(screen.getAllByTestId("reel-gag")[2]!.hidden, "the new one is on screen").toBe(false);
  expect(screen.queryByTestId("reel-gag-add")).toBeNull();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(card(3).getByRole("button", { name: "Remove Video 3" }));
  await waitFor(() => expect(screen.getAllByTestId("reel-gag")).toHaveLength(2));
  fireEvent.click(screen.getByTestId("removed-gags-open"));
  fireEvent.click(within(screen.getByTestId("reel-gag-removed")).getByText("Bring it back"));
  await waitFor(() => expect(screen.getAllByTestId("reel-gag")).toHaveLength(3));
});

it("the old Reels address leads to the fact's own screen, and a bare one to Facts", async () => {
  for (const [from, to] of [["/admin/reels?fact=7", "/admin/moderation?review=9"], ["/admin/reels", "/admin/facts"]] as const) {
    window.history.replaceState(null, "", from);
    render(<AdminReels />);
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe(to));
    cleanup();
  }
  window.history.replaceState(null, "", "/");
});
