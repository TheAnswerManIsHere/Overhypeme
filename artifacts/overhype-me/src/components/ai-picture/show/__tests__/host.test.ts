// What the host does around a running animation (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md):
// time spent out of sight is not a slow frame, and a star that is gone lets go of its electricity.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const zap = vi.fn();
const frame = vi.fn();
vi.mock("../sound", () => ({ startSound: () => ({ port: null, needsTap: false, unlock() {}, update() {}, zap, setHidden() {}, finish() {}, dispose() {} }) }));
vi.mock("../roster", async (real) => ({
  ...(await real<typeof import("../roster")>()),
  loadShow: () => Promise.resolve({ init() {}, resize() {}, setPicture() {}, setQuality() {}, frame, dispose() {} }),
}));
import { mountShow, type ShowHost } from "../host";

let step: (now: number) => void;
let host: ShowHost;
let now = 0;
beforeEach(async () => {
  now = 1000;
  vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => { step = cb; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  zap.mockReset(); frame.mockReset();
  host = mountShow(document.createElement("div"), {
    name: "star", figure: "human", still: false, muted: false,
    moment: (mono) => ({ bar: 0.2, elapsedMs: mono, longWait: false, sinceDoneMs: null }),
    onWink() {}, onWaiting() {},
  });
  await new Promise((r) => setTimeout(r, 0));
});
afterEach(() => { host.dispose(); vi.unstubAllGlobals(); });
const run = (seconds: number, frames: number) => { for (let i = 0; i < frames; i++) step((now += seconds * 1000)); };

it("does not count time out of sight as a slow frame, where the browser stops frames altogether", () => {
  run(1 / 60, 5);
  now += 30_000;
  document.dispatchEvent(new Event("visibilitychange"));
  run(1 / 60, 1);
  expect(frame.mock.lastCall![0].dt).toBeCloseTo(1 / 60, 3);
});

it("lets go of the electricity when the animation falls back to the still image", () => {
  run(1 / 60, 5);
  expect(zap).not.toHaveBeenCalled();
  frame.mockImplementation(() => { throw new Error("lost"); });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  run(1 / 60, 2);
  expect(zap).toHaveBeenLastCalledWith(false);
});
