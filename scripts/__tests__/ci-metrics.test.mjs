import { test } from "node:test";
import assert from "node:assert/strict";
import { pct, billableMinutes, runTiming, summarize } from "../ci-metrics.mjs";

test("nearest-rank percentiles", () => {
  assert.equal(pct([5, 1, 3, 2, 4], 50), 3);
  assert.equal(pct([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
  assert.equal(pct([7], 100), 7);
  assert.equal(pct([], 50), null);
});

test("each job bills whole minutes, rounded up; unstarted jobs bill nothing", () => {
  const j = (a, b) => ({ started_at: `2026-12-17T00:${a}Z`, completed_at: `2026-12-17T00:${b}Z` });
  assert.equal(billableMinutes([j("00:00", "00:01"), j("00:00", "01:00"), j("00:00", "02:30")]), 1 + 1 + 3);
  assert.equal(billableMinutes([{ started_at: null, completed_at: null }, j("00:00", "00:00")]), 0);
});

test("wall clock runs from the run's creation to its last job; queue to its first", () => {
  const run = { created_at: "2026-12-17T00:00:00Z" };
  const jobs = [
    { started_at: "2026-12-17T00:00:30Z", completed_at: "2026-12-17T00:03:00Z" },
    { started_at: "2026-12-17T00:01:00Z", completed_at: "2026-12-17T00:06:00Z" },
  ];
  assert.deepEqual(runTiming(run, jobs), { wallMin: 6, queueMin: 0.5 });
  assert.equal(runTiming(run, [{ started_at: null, completed_at: null }]), null);
});

test("the summary labels the cost a forecast and keeps superseded runs apart", () => {
  const line = summarize({
    days: 7,
    prBuilds: [{ wallMin: 10, queueMin: 1 }],
    mainBuilds: 3,
    superseded: 2,
    minutesByWorkflow: { Build: 7000 },
  });
  assert.match(line, /2 superseded or cancelled/);
  assert.match(line, /forecast once private ≈ \$162\/month/); // 30000 min × $0.006 − $18
});
