/**
 * Acceptance tests for docs/plans/PLAN_AWS_HOSTING.md (Issue #2386): one
 * image, its roles, and a release's schema change. LOCKED once merged: each
 * test maps to one plan item in .agents/acceptance/aws-hosting.json. What they
 * stand on is awsHostingKit.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, obligation, test } from "./fixture";
import {
  JOURNEY_MS, REPO, SOON, Site, answers, cleanUp, databaseOneMigrationBehind, folderStorage, freePort, fullLedger, ledgerOf, makeOverhype, member, prepared, start, visitor, visitorJourney,
} from "./awsHostingKit";

test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); cleanUp(); });

test("a visitor opens a fact, signs in and makes an Overhype on the built image", async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  const { db, fact, who } = prepared("free");
  const storage = folderStorage();
  await obligation("MNC-1", async () => {
    const site = await Site.open(db, storage);
    const worker = site.startWorker();
    await visitorJourney(browser, site, fact, who);
    expect(worker.running, `the worker is still up:\n${worker.logs()}`).toBe(true);
  });
});

test("one image is every role, told apart by its settings and its start argument alone", async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  const { db, fact, who } = prepared();
  const storage = folderStorage();
  await obligation("MNC-5", async () => {
    // It says what it lacks, and does not start without it.
    for (const [lacks, settings] of [["APP_ENVIRONMENT", { DATABASE_URL: db.url }], ["DATABASE_URL", { APP_ENVIRONMENT: "preview" }], ["APP_ENVIRONMENT", { APP_ENVIRONMENT: "prod", DATABASE_URL: db.url }]] as const) {
      const refused = start("api", { ...settings, PORT: String(await freePort()) });
      expect(await refused.ended(60_000), `api does not start with ${JSON.stringify(Object.keys(settings))}`).not.toBe(0);
      expect(refused.logs(), "it says which setting").toContain(lacks);
    }

    const site = await Site.open(db, storage);
    const page = await member(browser, site, who);
    const slug = await makeOverhype(page, fact);
    // The screen-size copies are the part of an Overhype the queue makes. Without them, a request for one queues them.
    db.sql("DELETE FROM picture_copies");
    const copies = () => Number(db.sql("SELECT count(*) FROM picture_copies"));
    const waiting = () => Number(db.sql("SELECT count(*) FROM async_jobs WHERE queue = 'picture_copies' AND status = 'pending'"));
    const small = `/api/overhypes/${slug}/image?size=thumb`;
    const full = await (await page.request.get(`/api/overhypes/${slug}/image`)).body();
    expect((await (await page.request.get(small)).body()).equals(full), "until its copy is made, the whole picture is served").toBe(true);
    await expect.poll(waiting, { ...SOON, message: "the work is in PostgreSQL's queue" }).toBeGreaterThan(0);
    // Longer than the queue is ever left between looks: `api` does none of it.
    await page.waitForTimeout(15_000);
    expect(copies(), "api renders nothing from the queue").toBe(0);
    expect(waiting(), "the work still waits").toBeGreaterThan(0);

    site.startWorker();
    await expect.poll(copies, { timeout: 90_000, message: "the worker renders it" }).toBeGreaterThan(0);
    await expect.poll(async () => (await (await page.request.get(small)).body()).length, { ...SOON, message: "and api serves what the worker rendered" }).toBeLessThan(full.length);
  });
});

test("a release's schema change is made by migrate, and api will not serve before it", async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  const db = databaseOneMigrationBehind();
  const storage = folderStorage();
  const before = ledgerOf(db);
  expect(before, "one migration is pending").toEqual(fullLedger().slice(0, -1));
  await obligation("PI-2", async () => {
    const port = await freePort();
    const early = start("api", { APP_ENVIRONMENT: "preview", DATABASE_URL: db.url, PORT: String(port), STRIPE_BACKEND: "fake-double", AI_BACKEND: "recorded-double", ...storage.settings }, storage.mounts);
    expect(await early.ended(), "api, started first, refuses").not.toBe(0);
    expect(early.logs(), "it says the schema is why").toMatch(/schema|migration/i);
    expect(ledgerOf(db), "and changed nothing").toEqual(before);

    // Site.open runs migrate, then api and web.
    const site = await Site.open(db, storage);
    expect(ledgerOf(db), "migrate made the change").toEqual(fullLedger());
    const page = await visitor(browser, site.base);
    await page.goto("/");
    await expect(page.locator("header:visible, nav:visible").first(), "and the product serves").toBeVisible(SOON);
    expect((await page.request.get("/api/facts")).status()).toBe(200);
  });
});

test("the required checks and the review gate are still defined", async () => {
  await obligation("MNC-4", async () => {
    const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");
    const build = read(".github/workflows/build.yml");
    expect(build, "they run on every pull request to main").toMatch(/^on:\n(?:.*\n)*? {2}pull_request:/m);
    const jobs = build.slice(build.search(/^jobs:$/m)).split(/^ {2}(?=[\w-]+:$)/m).slice(1);
    for (const check of ["Build", "Test", "Frontend Test", "E2E Smoke"]) {
      const defined = jobs.filter((j) => j.match(/^ {4}name: (.*)$/m)?.[1]?.replace(/^(["'])(.*)\1$/, "$2") === check);
      expect(defined, `one job reports ${check}`).toHaveLength(1);
      expect(defined[0], `${check} runs steps`).toMatch(/^ {4}steps:$/m);
      expect(defined[0], `${check} can fail`).not.toMatch(/^ {4}continue-on-error: *true/m);
    }
    expect(read("scripts/review-gate.mjs"), "the gate reports under its required name").toMatch(/^(?:export )?const CONTEXT = "Review gate";$/m);
    expect(read(".github/workflows/review-gate.yml"), "a workflow runs it").toContain("review-gate.mjs");
  });
});
