/**
 * The Reels page (prototype, Issue #2235; plan PLAN_REEL_PROMPT_BUILDER.md,
 * *Done when*): what the page itself holds. A read-back goes out of date on an
 * edit, a suggestion lands over what was typed meanwhile, times and price
 * follow the length, a double press sends one take, and starting from an older
 * take brings its parts back.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { compileReel, emptyReelDirection, reelPriceUsd, type ReelAskView, type ReelDirection, type ReelTakeView } from "@workspace/api-zod/reelDirection";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

import AdminReels from "./reels";

const FACT = { id: 7, text: "Alex moves the Earth.", template: "{NAME} moves the Earth.", isActive: false };
const DRAFT: ReelDirection = {
  ...emptyReelDirection(), setup: { place: "a drafted park", time: "dawn", weather: "clear", look: "warm", others: "a dog" },
  beats: [1, 2, 3].map((n) => ({ happens: `drafted ${n}`, characters: [{ who: "The dog", does: "digs in", says: "", voice: "" }], camera: `move ${n}`, cut: false, pace: "steady" as const })),
};
const OUTFITS = [{ id: "ringmaster", label: "Ringmaster", group: "Stage Stars", fits: "person", lettering: false, imagePath: "/images/outfits/ringmaster.webp" }];

let takes: ReelTakeView[];
let asks: Map<string, ReelAskView>;
let posts: Array<{ path: string; body: Record<string, unknown> }>;
let onAsk: (body: Record<string, unknown>) => ReelAskView;

beforeEach(() => {
  localStorage.clear();
  takes = []; asks = new Map(); posts = [];
  onAsk = (b) => (b["kind"] === "read" ? { state: "done", reading: { pictures: "A park at dawn.", unclear: ["Who barks."] } } : { state: "done", direction: DRAFT });
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace("/api/admin/reels", "");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (init?.method && init.method !== "GET") posts.push({ path, body });
    if (path === "/options") return json({ outfits: OUTFITS });
    if (path.startsWith("/facts")) return json({ facts: [FACT] });
    if (path === "/asks") { asks.set(String(body["key"]), onAsk(body)); return json({ state: "working" }, 202); }
    if (path.startsWith("/asks/")) return json(asks.get(path.slice(6)));
    if (path.startsWith("/takes?")) return json({ takes });
    if (path === "/takes") {
      const direction = body["direction"] as ReelDirection;
      const take: ReelTakeView = { id: takes.length + 1, factId: 7, star: "male", direction, prompt: compileReel(direction, "male", null).prompt, seconds: direction.seconds, priceUsd: reelPriceUsd(direction.seconds), status: "done", error: null, hasVideo: true, score: null, notes: "", createdAt: new Date().toISOString() };
      takes = [take, ...takes];
      return json({ take }, 202);
    }
    const id = Number(/^\/takes\/(\d+)$/.exec(path)?.[1]);
    takes = takes.map((t) => (t.id === id ? { ...t, ...body } : t));
    return json({ take: takes.find((t) => t.id === id) });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function open() {
  const { hook, searchHook } = memoryLocation({ path: "/admin/reels" });
  render(<Router hook={hook} searchHook={searchHook}><AdminReels /></Router>);
  fireEvent.click(await screen.findByTestId("reel-fact"));
  await screen.findByTestId("reel-draft");
}
const value = (id: string) => (screen.getByTestId(id) as HTMLTextAreaElement).value;
const type = (id: string, v: string) => fireEvent.change(screen.getByTestId(id), { target: { value: v } });
const drafted = async () => { fireEvent.click(screen.getByTestId("reel-draft")); await waitFor(() => expect(value("reel-place")).toBe("a drafted park"), { timeout: 4000 }); };

it("runs from a fact to two takes compared, and starts again from the older one", async () => {
  await open();
  await drafted();
  expect(screen.getByTestId("reel-prompt-text").textContent).toContain("a drafted park");

  fireEvent.click(screen.getByTestId("reel-read"));
  const reading = await screen.findByTestId("reel-reading", {}, { timeout: 4000 });
  expect(reading.textContent).toContain("A park at dawn.");
  expect(reading.textContent).not.toContain("Out of date");
  type("reel-camera-2", "Races round STAR.");
  expect(screen.getByTestId("reel-reading").textContent).toContain("Out of date");

  const button = screen.getByTestId("reel-render-button");
  expect(button.textContent).toContain("12 seconds for $0.48");
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(screen.getAllByTestId("reel-take")).toHaveLength(1));
  expect(posts.filter((p) => p.path === "/takes")).toHaveLength(1);

  fireEvent.change(screen.getByTestId("reel-seconds"), { target: { value: "20" } });
  fireEvent.click(within(screen.getByTestId("reel-beat-2")).getByRole("button", { name: "Linger" }));
  const spans = [1, 2, 3].map((n) => Number(/About ([\d.]+)/.exec(screen.getByTestId(`reel-beat-seconds-${n}`).textContent!)![1]));
  expect(spans.reduce((a, b) => a + b, 0)).toBe(20);
  expect(screen.getByTestId("reel-render-button").textContent).toContain("20 seconds for $0.80");
  await waitFor(() => expect((screen.getByTestId("reel-render-button") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByTestId("reel-render-button"));
  await waitFor(() => expect(screen.getAllByTestId("reel-take")).toHaveLength(2));

  const [newest, older] = screen.getAllByTestId("reel-take");
  expect(within(newest!).getByTestId("reel-take-changes").textContent).toMatch(/pace: linger.*Length: 20 seconds/s);
  fireEvent.click(within(newest!).getByRole("button", { name: "5 out of 5" }));
  await waitFor(() => expect(within(screen.getAllByTestId("reel-take")[0]!).getByRole("button", { name: "5 out of 5" }).getAttribute("aria-pressed")).toBe("true"));
  const notes = within(older!).getByLabelText("Notes");
  fireEvent.change(notes, { target: { value: "too short" } });
  fireEvent.blur(notes);
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/takes/1", body: { notes: "too short" } }));

  type("reel-place", "somewhere else");
  fireEvent.click(within(older!).getByRole("button", { name: "Start from this take" }));
  expect(value("reel-place")).toBe("a drafted park");
  expect(screen.getByTestId("reel-render-button").textContent).toContain("12 seconds");
  expect(takes.find((t) => t.id === 1)!.direction.setup.place).toBe("a drafted park");
}, 20_000);

it("a new suggestion changes its own part and keeps what was typed while it was thinking", async () => {
  await open();
  await drafted();
  onAsk = (b) => {
    const d = structuredClone(b["direction"] as ReelDirection);
    d.beats[0]!.camera = "a new move";
    d.setup.place = "a place nobody asked for";
    return { state: "done", direction: d };
  };
  fireEvent.click(screen.getByTestId("reel-suggest-beat1.camera"));
  type("reel-happens-2", "typed meanwhile");
  await waitFor(() => expect(value("reel-camera-1")).toBe("a new move"), { timeout: 4000 });
  expect(value("reel-happens-2")).toBe("typed meanwhile");
  expect(value("reel-place")).toBe("a drafted park");
});

it("says what went wrong and asks nothing again by itself", async () => {
  await open();
  onAsk = () => ({ state: "failed", error: "The AI did not answer." });
  fireEvent.click(screen.getByTestId("reel-draft"));
  expect(await screen.findByText("The AI did not answer.", {}, { timeout: 4000 })).toBeTruthy();
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  expect(posts.filter((p) => p.path === "/asks")).toHaveLength(1);
});

it("a picked outfit replaces the words, and goes when the star is a pet", async () => {
  await open();
  type("reel-outfit-words", "a red tracksuit");
  expect(screen.getByTestId("reel-prompt-text").textContent).toContain("a red tracksuit");
  fireEvent.click(screen.getByTestId("reel-outfit-ringmaster"));
  expect(screen.getByTestId("reel-prompt-text").textContent).toContain("@Image2 shows a costume");
  fireEvent.click(within(screen.getByTestId("reel-star")).getByRole("button", { name: "Example pet" }));
  expect(screen.queryByTestId("reel-outfit-picked")).toBeNull();
  expect(screen.getByTestId("reel-prompt-text").textContent).toContain("a red tracksuit");
});
