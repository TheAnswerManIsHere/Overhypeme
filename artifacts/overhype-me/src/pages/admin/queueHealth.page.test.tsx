/**
 * The Queue Health page (queueHealth.tsx), whose whole job is to say when
 * background work is stuck: every lane and queue the server names is shown
 * with its own state in words, a state it could not read never looks healthy,
 * and it keeps asking. What the counts and verdicts mean is
 * the API's queueHealth.test.ts; that the page reads a real server is
 * e2e/adminQueueHealth.spec.ts. The photo and picture-copy sections are in
 * queueHealth.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

import AdminQueueHealth from "./queueHealth";

const lane = (name: string, over: Record<string, unknown> = {}) => ({
  lane: name, intervalMs: 2_000, staleThresholdMs: 60_000, liveInstanceCount: 1, lastScheduledAt: null, lastScheduledAgeSeconds: 2,
  lastTickCompletedAt: null, inFlightCount: 0, stalled: false, ...over,
});
const queue = (name: string, over: Record<string, unknown> = {}) => ({
  queue: name, lane: "bulk", pending: 0, recovering: 0, processing: 0, done: 0, failed: 0, skipped: 0, abandonedNoRetry: 0, done24h: 0, failed24h: 0, oldestPendingAgeSeconds: null, ...over,
});
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 24, 12, 0, seconds)).toISOString();
const clock = (ts: string) => new Date(ts).toLocaleTimeString();
const health = (over: Record<string, unknown> = {}) => ({ ts: at(0), lanes: [lane("fast"), lane("bulk")], queues: [queue("email")], ...over });

let answer: () => Response | Promise<Response>;
let jobs: Record<string, unknown>[];
let asked: string[];
beforeEach(() => {
  vi.useFakeTimers();
  asked = []; jobs = [];
  answer = () => Response.json(health());
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(url);
    return url.includes("/jobs") ? Response.json({ rows: jobs }) : answer();
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function open() { const r = render(<AdminQueueHealth />); await settle(); return r; }
const DOWN = () => Response.json({ error: "Service Unavailable" }, { status: 503 });
const section = (name: string) => screen.getByRole("heading", { name }).closest("section")!;
const cards = () => [...section("Worker lanes").querySelectorAll(".bg-card")].map((c) => c.textContent);
/** Each queue's row: its name, then its counts. */
const rows = () => [...section("Queues").querySelectorAll("button[aria-expanded]")].map((b) => [...b.querySelectorAll("span")].map((s) => s.textContent));

describe("Queue Health: lanes and queues", () => {
  it("gives each lane a card with its own verdict and detail, and says above them that all are scheduled", async () => {
    answer = () => Response.json(health({ lanes: [lane("fast"), lane("render", { liveInstanceCount: 2, lastScheduledAgeSeconds: 61, inFlightCount: 3 })] }));
    await open();
    expect(cards()).toEqual([
      "fastScheduling1 live instance · last fire 2s ago · 0 in flight",
      "renderScheduling2 live instances · last fire 1m ago · 3 in flight",
    ]);
    expect(screen.getAllByText("Scheduling")[0]!.className).toContain("text-green-600");
    const summary = screen.getByText(`All lanes are being scheduled. Last checked ${clock(at(0))}.`);
    expect(summary.compareDocumentPosition(screen.getByText("fast")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names a stalled lane in words, on its card and above", async () => {
    answer = () => Response.json(health({ lanes: [lane("fast"), lane("bulk", { stalled: true })] }));
    await open();
    expect(cards()).toEqual([expect.stringMatching(/^fastScheduling/), expect.stringMatching(/^bulkNot scheduling/)]);
    expect(section("Worker lanes").textContent).toContain("1 lane not being scheduled by any live worker: bulk. Queued work in it is not moving.");
    expect(screen.queryByText(/All lanes are being scheduled/)).toBeNull();
  });

  it("lists every queue the server names, one that has never run included, with a count only where it applies", async () => {
    answer = () => Response.json(health({ queues: [
      queue("email"),
      queue("enrichment", { pending: 1, processing: 2, done: 3, failed: 4, skipped: 5, abandonedNoRetry: 6, oldestPendingAgeSeconds: 125, done24h: 7, failed24h: 8 }),
    ] }));
    await open();
    expect(rows()).toEqual([
      ["email", "0 queued · 0 working · 0 done · 0 failed · 24h: 0 done / 0 failed"],
      ["enrichment", "1 queued · 2 working · 3 done · 4 failed · 5 skipped · 6 no more retries · oldest 2m · 24h: 7 done / 8 failed"],
    ]);
  });

  it("opens a queue to its jobs, each state a word, and closes it again", async () => {
    const job = (id: number, displayStatus: string, over: Record<string, unknown> = {}) => ({ id, queue: "email", status: displayStatus, displayStatus, skipReason: null, attempts: 1, effectiveMaxAttempts: 3, lastError: null, nextAttemptAt: at(0), createdAt: at(0), updatedAt: at(0), ...over });
    jobs = [
      job(1, "pending", { attempts: 0 }), job(2, "processing"), job(3, "done"), job(4, "failed", { attempts: 2, lastError: "upstream timed out" }),
      job(5, "skipped", { skipReason: "fact inactive" }), job(6, "abandoned_no_retry", { attempts: 3, lastError: "content policy refusal" }),
    ];
    await open();
    const row = screen.getByRole("button", { name: /email/ });
    fireEvent.click(row);
    await settle();
    expect(row.getAttribute("aria-expanded")).toBe("true");
    const panel = row.nextElementSibling!;
    expect([...panel.children].map((c) => c.textContent)).toEqual([
      "#1Queued0/3", "#2Working1/3", "#3Done1/3", "#4Failed2/3upstream timed out", "#5Skipped(fact inactive)1/3", "#6Failed — no more retries3/3content policy refusal",
    ]);
    expect([...panel.children].map((c) => !!c.querySelector(".animate-spin"))).toEqual([false, true, false, false, false, false]);
    fireEvent.click(row);
    await settle();
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("#4")).toBeNull();
  });

  it("says how many deleted picture files are still being removed, and when none are (Issue #1304)", async () => {
    answer = () => Response.json(health({ storedFileDeletions: { outstanding: 3, failing: 1, oldestQueuedAt: at(0) } }));
    await open();
    const words = () => screen.getByTestId("stored-file-deletions").textContent;
    expect(words()).toContain("3 picture files are still being removed; 1 failed at least once and is retried every hour. The oldest has waited since");
    answer = () => Response.json(health({ storedFileDeletions: { outstanding: 0, failing: 0, oldestQueuedAt: null } }));
    await settle(5_000);
    expect(words()).toContain("Every deleted picture's file has been removed.");
  });
});

describe("Queue Health: when the server does not answer", () => {
  it("shows placeholders first, then a failure in words that never reads as healthy, with a Retry that works", async () => {
    let land!: (r: Response) => void;
    answer = () => new Promise((r) => { land = r; });
    const { container } = await open();
    expect(container.querySelectorAll('[aria-busy="true"] > *')).toHaveLength(5);
    land(DOWN());
    await settle();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.getByText("Could not load queue health").parentElement!.className).toContain("text-destructive");
    expect(container.textContent).toContain("This is not the same as the queues being healthy — we were unable to ask.");
    expect(container.textContent).not.toMatch(/Scheduling|All lanes|No queue has pending|Worker lanes/);
    answer = () => Response.json(health());
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await settle();
    expect(cards()).toHaveLength(2);
  });

  it("asks again every 5 seconds; a failed ask keeps the numbers and says they are old; the next answer clears that", async () => {
    await open();
    answer = () => Response.json(health({ ts: at(5) }));
    await settle(4_900);
    expect(asked, "not before 5 seconds").toHaveLength(1);
    await settle(100);
    expect(screen.getByText(`All lanes are being scheduled. Last checked ${clock(at(5))}.`)).toBeTruthy();

    answer = DOWN;
    await settle(5_000);
    const banner = screen.getByText(/the last refresh failed/);
    expect(banner.textContent).toBe(`Showing data from ${clock(at(5))} — the last refresh failed and we are still retrying. These numbers are not current.`);
    expect(banner.parentElement!.className).toContain("bg-amber-500/10");
    expect(cards()).toHaveLength(2);
    expect(rows()).toHaveLength(1);

    await settle(5_000);
    expect(asked, "it keeps asking while the server is down").toHaveLength(4);
    answer = () => Response.json(health({ ts: at(20) }));
    await settle(5_000);
    expect(screen.queryByText(/the last refresh failed/)).toBeNull();
    expect(within(section("Worker lanes")).getByText(new RegExp(clock(at(20))))).toBeTruthy();
  });
});
