// Launch Phase 11, increment 4 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md):
// the Costs page's AI pause — running with today's uncovered spending against its
// warning and pause figures, the stop behind a confirmation, paused with its reason and the
// resume, and the pause figure.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { AiPausePanel, PAUSE_POLL_MS, pauseSentence, type PauseStatus } from "./costsPause";

const RUNNING: PauseStatus = {
  state: { paused: false, reason: null, since: null, rearmDay: null, rearmUsd: null },
  levelUsd: 100,
  warningUsd: 25,
  day: "2026-12-02",
  unpaidTodayUsd: 3.5,
  thresholdTodayUsd: 100,
  enforcement: { enforcing: "running", confirmedAt: "2026-12-02T10:00:00Z" },
};
const TRIPPED: PauseStatus = {
  ...RUNNING,
  state: { paused: true, reason: "tripwire", since: "2026-12-02T11:00:00Z", rearmDay: null, rearmUsd: null },
  unpaidTodayUsd: 101,
  enforcement: { enforcing: "paused", confirmedAt: "2026-12-02T11:00:00Z" },
};

let calls: Array<{ url: string; method: string; body?: unknown }> = [];
function stub(get: PauseStatus, after: (url: string, method: string) => [number, unknown]) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const [status, json] = method === "GET" ? [200, get] : after(url, method);
    return new Response(JSON.stringify(json), { status });
  }));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the AI pause panel", () => {
  it("running: today's unpaid spending against the threshold; the stop asks first, then posts", async () => {
    stub(RUNNING, () => [200, { ...RUNNING, state: { ...RUNNING.state, paused: true, reason: "stop", since: "2026-12-02T12:00:00Z" } }]);
    render(<AiPausePanel />);
    const running = await screen.findByTestId("costs-pause-running");
    expect(running.textContent).toContain("$3.50");
    expect(running.textContent, "the ring, then the pause").toMatch(/Past \$25\.00 your phone rings once and AI keeps running\..*Past \$100\.00 AI pauses for everyone/);
    fireEvent.click(screen.getByText("Stop paid AI work…"));
    expect(calls.filter((c) => c.method === "POST"), "nothing posted before the confirmation").toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Stop paid AI work" }));
    await screen.findByTestId("costs-pause-paused");
    expect(calls.find((c) => c.method === "POST")?.url).toBe("/api/admin/costs/pause/stop");
    expect(screen.getByTestId("costs-pause-paused").textContent).toContain("stopped");
  });

  it("paused by the tripwire: says why, what members see, the re-arm figure, and resumes", async () => {
    stub(TRIPPED, () => [200, { ...RUNNING, thresholdTodayUsd: 201, unpaidTodayUsd: 101 }]);
    render(<AiPausePanel />);
    const paused = await screen.findByTestId("costs-pause-paused");
    expect(paused.textContent).toContain("paused by the daily limit");
    expect(paused.textContent).toContain("read-only with the maintenance banner");
    expect(paused.textContent, "re-arms at today's uncovered spending plus one full figure").toContain("$201.00");
    fireEvent.click(screen.getByRole("button", { name: "Resume paid AI work" }));
    await screen.findByTestId("costs-pause-running");
    expect(calls.find((c) => c.method === "POST")?.url).toBe("/api/admin/costs/pause/resume");
    expect(screen.getByTestId("costs-pause-running").textContent).toContain("higher than the one below because AI was resumed today");
  });

  it("a tripwire pause names the figures it tripped on, not today's, after midnight UTC (#1567)", async () => {
    const crossed: PauseStatus = {
      ...TRIPPED,
      day: "2026-12-04",
      unpaidTodayUsd: 0,
      thresholdTodayUsd: 25,
      state: { ...TRIPPED.state, since: "2026-12-03T23:52:43Z", trip: { day: "2026-12-03", unpaidUsd: 0.56, thresholdUsd: 0.12 } },
    };
    expect(pauseSentence(crossed)).toContain("2026-12-03's (UTC) uncovered AI spending reached $0.56, past $0.12.");
    expect(pauseSentence(crossed)).not.toContain("$0.00");
    const sameDay: PauseStatus = { ...crossed, day: "2026-12-03" };
    expect(pauseSentence(sameDay)).toContain("today's uncovered AI spending reached $0.56, past $0.12.");
    const legacy: PauseStatus = { ...crossed, state: { ...crossed.state, trip: undefined } };
    expect(pauseSentence(legacy)).toContain("that day's uncovered AI spending passed its figure.");
    expect(pauseSentence(legacy)).not.toContain("$0.00");
  });

  it("the level: refuses an amount out of range, saves a valid one", async () => {
    stub(RUNNING, () => [200, { ...RUNNING, levelUsd: 0.01, thresholdTodayUsd: 0.01 }]);
    render(<AiPausePanel />);
    await screen.findByTestId("costs-pause-running");
    const input = screen.getByRole("textbox");
    const save = () => screen.getByRole("button", { name: "Save pause figure" }) as HTMLButtonElement;
    fireEvent.change(input, { target: { value: "0" } });
    expect(save().disabled).toBe(true);
    expect(screen.getByText("From $0.01 to $100,000.")).toBeTruthy();
    fireEvent.change(input, { target: { value: "0.01" } });
    fireEvent.click(save());
    await screen.findByRole("status");
    const put = calls.find((c) => c.method === "PUT");
    expect(put).toMatchObject({ url: "/api/admin/costs/pause/level", body: { levelUsd: 0.01 } });
  });

  it("a refused change shows the server's words and keeps the state", async () => {
    stub(TRIPPED, () => [500, { error: "The resume could not be saved." }]);
    render(<AiPausePanel />);
    await screen.findByTestId("costs-pause-paused");
    fireEvent.click(screen.getByRole("button", { name: "Resume paid AI work" }));
    await waitFor(() => expect(screen.getByText("The resume could not be saved.")).toBeTruthy());
    expect(screen.getByTestId("costs-pause-paused")).toBeTruthy();
  });

  it("a pause that happens while the page is open shows on the next read, and a level being typed is kept", async () => {
    let current: PauseStatus = RUNNING;
    calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" });
      return new Response(JSON.stringify(current), { status: 200 });
    }));
    render(<AiPausePanel />);
    await screen.findByTestId("costs-pause-running");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "40" } });
    // The tripwire trips elsewhere; the page is looked at again.
    current = TRIPPED;
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await screen.findByTestId("costs-pause-paused");
    expect(screen.getByRole("button", { name: "Resume paid AI work" })).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLInputElement).value, "the edit in progress is kept").toBe("40");
    expect(calls.filter((c) => c.method === "GET").length).toBeGreaterThanOrEqual(2);
  });

  it("the panel re-reads the pause on its own while open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let current: PauseStatus = RUNNING;
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(current), { status: 200 })));
      render(<AiPausePanel />);
      await screen.findByTestId("costs-pause-running");
      current = TRIPPED;
      await vi.advanceTimersByTimeAsync(PAUSE_POLL_MS);
      await screen.findByTestId("costs-pause-paused");
      expect((screen.getByRole("textbox") as HTMLInputElement).value, "an untouched field follows the server").toBe("100");
    } finally {
      vi.useRealTimers();
    }
  });

  it("an unconfirmed state is shown as refusing", async () => {
    stub({ ...RUNNING, enforcement: { enforcing: "unconfirmed", confirmedAt: null } }, () => [200, RUNNING]);
    render(<AiPausePanel />);
    expect(await screen.findByText(/could not confirm the pause state/)).toBeTruthy();
  });
});
