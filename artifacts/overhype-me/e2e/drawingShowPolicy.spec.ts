/**
 * The drawing animations as the production build serves them (plan
 * docs/plans/PLAN_DRAWING_SHOW_LIVE.md). Under the site's real security policy
 * their code and music load, each one draws and is heard, and the lane then
 * fails on any violation the browser reported (assertNoCspReports.mjs). They
 * also cost nobody else anything: a first page load carries none of it.
 */
import { expect, test, type Page } from "@playwright/test";
import { APPROVED, Screen, changed, drawing } from "./acceptance/drawingShowKit";

const RECORDING_LIMIT = 600 * 1024;
/** What only the animations' code holds: they are the site's only WebGL. */
const SHADER = "#version 300 es";

/** Every script and recording the page is sent, by address. */
function watchFiles(page: Page): () => Promise<{ scripts: string[]; recordings: number[] }> {
  const seen: Array<Promise<{ script?: string; recording?: number }>> = [];
  page.on("response", (r) => {
    if (!r.ok()) return;
    if (/\.mp3$/.test(new URL(r.url()).pathname)) seen.push(r.body().then((b) => ({ recording: b.length }), () => ({})));
    else if (r.request().resourceType() === "script") seen.push(r.text().then((script) => ({ script }), () => ({})));
  });
  return async () => {
    const all = await Promise.all(seen);
    return { scripts: all.flatMap((f) => f.script ?? []), recordings: all.flatMap((f) => f.recording ?? []) };
  };
}

test("each animation draws and is heard from the production build, on small recordings", async ({ page }) => {
  test.setTimeout(240_000);
  const five = [0, 1, 2, 3, 4].map((ordinal) => drawing({ attemptId: 10 + ordinal, ordinal }));
  const s = await Screen.prepare(page, five);
  const files = watchFiles(page);
  const seen: string[] = [];
  for (const d of five) {
    await s.open(d);
    const name = await s.name();
    seen.push(name);
    const early = await s.shot();
    await s.run(700);
    expect(changed(early, await s.shot()), `${name} moves`).toBeGreaterThan(0.02);
    expect((await s.listen(1500)).rms, `${name} is heard`).toBeGreaterThan(0.001);
  }
  expect(seen.sort()).toEqual([...APPROVED].sort());
  const { scripts, recordings } = await files();
  expect(scripts.some((code) => code.includes(SHADER)), "the animations' code is recognisable").toBe(true);
  expect(recordings.length).toBeGreaterThanOrEqual(5);
  for (const bytes of recordings) expect(bytes).toBeLessThanOrEqual(RECORDING_LIMIT);
});

// The acceptance tests' own meter (Issue #2217): a busy machine can go seconds between two looks at it.
test("a tap is heard however long the machine stalls after it, and never counts towards the next listen", async ({ page }) => {
  test.setTimeout(240_000);
  const s = await Screen.prepare(page, [drawing({ ordinal: 0 })]);
  s.audioAnswer = "hold";
  await s.open();
  await s.listen(1200);
  const stall = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const quiet = (await s.listen(400, () => stall(1500))).rms;
  for (const ms of [0, 900, 2500]) {
    const heard = (await s.listen(400, async () => { await s.tap(0.5, 0.8); await stall(ms); })).rms;
    expect(heard, `a stall of ${ms} ms, against ${quiet} untouched`).toBeGreaterThan(quiet * 3);
    await s.listen(1500);
    expect((await s.listen(400, () => stall(1500))).rms, "the tap before").toBeLessThan(quiet * 2);
  }
});

test("a first page load carries none of the animations' code or music", async ({ page }) => {
  const files = watchFiles(page);
  await page.goto("/", { waitUntil: "networkidle" });
  const { scripts, recordings } = await files();
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((code) => code.includes(SHADER))).toHaveLength(0);
  expect(recordings).toHaveLength(0);
});
