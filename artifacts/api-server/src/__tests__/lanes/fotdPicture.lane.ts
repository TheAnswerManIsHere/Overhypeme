/**
 * @purpose The Fact of the Day picture's `scripted` UAT lane (Issue #1817; plan docs/plans/PLAN_FOTD_PICTURE.md, Testing Plan): the queued email's own HTML, served from one origin, opened in Chromium with no site session while the picture route answers from another, and each branch's image loading (own public Overhype, cut-out example, placeholder). Screenshots are kept. Not in CI (its name is not *.test.ts): run on demand with
 *   LANE_SHOTS=<dir> bash scripts/run-test.sh src/__tests__/lanes/fotdPicture.lane.ts
 * from artifacts/api-server; Chromium from E2E_CHROMIUM_PATH, else /opt/pw-browsers/chromium.
 * @subsystem public-site
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";

import { db } from "@workspace/db";
import { asyncJobsTable, factsTable, usersTable } from "@workspace/db/schema";
import { eq, inArray, sql } from "drizzle-orm";

const { queueFactOfTheDay } = await import("../../jobs/factOfTheDay.js");
const { ME, app, cleanup, fact, member, overhype, restoreStorage, useStorageDouble } = await import("../helpers/fotdPictureFixtures.js");

const SHOTS = process.env["LANE_SHOTS"] || fs.mkdtempSync(path.join(os.tmpdir(), "fotd-lane-"));

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

describe("lane: the queued Fact of the Day email, opened cross-origin with no session", () => {
  before(async () => { useStorageDouble(); await cleanup(); });
  after(async () => { await cleanup(); restoreStorage(); });

  it("loads the picture for each of the three branches", async () => {
    const api = http.createServer(app());
    const apiOrigin = `http://127.0.0.1:${await listen(api)}`;

    const [a, b] = [await member(), await member()];
    const withExample = await fact();
    const bare = await fact({ example: false });
    await overhype(a, withExample.factId, ME);
    const users = await db.select({ id: usersTable.id, email: usersTable.email, displayName: usersTable.displayName, pronouns: usersTable.pronouns }).from(usersTable).where(inArray(usersTable.id, [a, b]));

    // Each branch's email, as the daily batch queues it (rolled back after reading).
    const htmls: Record<string, string> = {};
    for (const [label, factId, who] of [["own", withExample.factId, a], ["cutout", withExample.factId, b], ["placeholder", bare.factId, b]] as const) {
      const [row] = await db.select({ id: factsTable.id, text: factsTable.text }).from(factsTable).where(eq(factsTable.id, factId));
      const to = users.find((u) => u.id === who)!.email;
      await db.transaction(async (tx) => {
        await queueFactOfTheDay(tx, row!, users.filter((u) => u.id === who) as never, { insertUnderTestKey: true });
        const [q] = await tx.select({ payload: asyncJobsTable.payload }).from(asyncJobsTable)
          .where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'kind' = 'fact_of_the_day' AND ${asyncJobsTable.payload}->>'to' = ${to}`);
        htmls[label] = String((q!.payload as { html: string }).html);
        throw Object.assign(new Error("rollback"), { rollback: true });
      }).catch((e: { rollback?: boolean }) => { if (!e.rollback) throw e; });
    }

    // The mail page on a different origin (localhost vs 127.0.0.1); the queued picture address re-pointed at this run's API.
    const pages = http.createServer((req, res) => {
      const html = (htmls[(req.url ?? "/").slice(1)] ?? "").replace(/https?:\/\/[^"]+?(\/api\/facts\/\d+\/email-picture)/g, `${apiOrigin}$1`);
      res.writeHead(200, { "content-type": "text/html" });
      res.end(html);
    });
    const pageOrigin = `http://localhost:${await listen(pages)}`;

    const { chromium } = createRequire(new URL("../../../../overhype-me/package.json", import.meta.url))("@playwright/test");
    const browser = await chromium.launch({ executablePath: process.env["E2E_CHROMIUM_PATH"] || "/opt/pw-browsers/chromium" });
    try {
      const page = await (await browser.newContext({ viewport: { width: 640, height: 1100 } })).newPage();
      // The fixtures' sizes tell the branches apart: the Overhype 600×900, the example 800×1200, the placeholder 1200×800.
      const expected = { own: [600, 900], cutout: [800, 1200], placeholder: [1200, 800] } as const;
      for (const label of ["own", "cutout", "placeholder"] as const) {
        const failed: string[] = [];
        page.removeAllListeners("requestfailed");
        page.on("requestfailed", (r: { url(): string }) => failed.push(r.url()));
        await page.goto(`${pageOrigin}/${label}`, { waitUntil: "networkidle" });
        // Runs in the page (a string, since this project's types have no DOM).
        const img: { src: string; w: number; h: number; href: string } = await page.evaluate(`(() => {
          const i = document.querySelector('img[src*="email-picture"]');
          return { src: i.src, w: i.naturalWidth, h: i.naturalHeight, href: i.closest("a").href };
        })()`);
        await page.screenshot({ path: path.join(SHOTS, `lane-${label}.png`), fullPage: true });
        assert.notEqual(new URL(img.src).origin, pageOrigin, "the picture comes from another origin");
        assert.deepEqual([img.w, img.h], [...expected[label]], `${label}: ${img.src}`);
        assert.match(new URL(img.href).pathname, /^\/facts\/\d+$/, "the picture links to the fact page");
        assert.deepEqual(failed, [], label);
      }
    } finally {
      await browser.close();
      pages.close();
      api.close();
    }
  });
});
