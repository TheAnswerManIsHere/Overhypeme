/**
 * Acceptance tests for the AI spending alerts, the one-account stop and the
 * site pause (docs/plans/PLAN_AI_SPEND_ALERT.md, Issue #2071). LOCKED once
 * merged: each test maps to one plan item in .agents/acceptance/ai-spend-alert.json.
 *
 * Members spend by using the product, and the product's own accounting is what
 * is read (./aiSpendKit.ts). A day is the UTC day; each test starts on a new one.
 */
import { type Browser, type Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import {
  FACT_ID, SOON, admin, alerts, chooseNewPhoto, chooseRefusedPhoto, costsPanel, free, freshStart, giveHypium, hypium, legendary, makeAiImage, maxIt, member, nextDay,
  resumeAi, ringsOnce, setAi, setReadOnlySwitch, spendEarlierHypium, spendOnAPhotoCheck, sql, startDrawing, staysQuiet, stopAi, tryMaxIt, uploadPhoto, userId,
} from "./aiSpendKit";
import { csrfToken } from "../helpers/testAccounts";

const MAINTENANCE = "Overhype.me is undergoing maintenance. Real men get pedicures. Keep browsing but the site is read-only until we're done waiting for our toes to dry.";
const STOPPED = "Your account has used an unusual amount of AI today, so new AI work is paused until tomorrow. Your Hypium is untouched.";
const TURNED_OFF = "AI work is turned off for your account. Contact support if you think that's a mistake.";

test.beforeEach(async ({ browser }) => {
  test.setTimeout(150_000);
  await freshStart(browser);
});

/** The maintenance banner as the public sees it. */
const banner = (page: Page) => page.getByTestId("read-only-notice");
/** A control grayed out by maintenance, found by its words. */
const grayedOut = (page: Page, words: string | RegExp) => page.getByTestId("read-only-paused").filter({ hasText: words });

/** This member's daily stop, set by David on their member sheet; "" clears it. */
async function setDailyStop(browser: Browser, email: string, usd: string): Promise<void> {
  const david = await admin(browser);
  await david.goto(`/admin/users?member=${userId(email)}&tab=billing`);
  const field = david.getByLabel("Daily AI stop (USD)");
  await field.fill(usd, SOON);
  await david.getByTestId("member-limit-save").click(SOON);
  await expect(david.getByTestId("member-limit-save")).toBeDisabled(SOON);
  await david.context().close();
}

// ── The per-Hypium block is gone ─────────────────────────────────────

test("old spending far past the per-Hypium allowance refuses no photo check, Overhype, safety check or Max it", async ({ browser }) => {
  const email = legendary(0);
  giveHypium(email, "given", 1);
  sql(`INSERT INTO user_generation_costs (user_id, job_type, endpoint_id, unit_price_at_creation, billing_units, computed_cost_usd, pricing_fetched_at, created_at)
       SELECT id, 'image', 'retired-engine', 50, 1, 50, now(), now() - interval '60 days' FROM users WHERE email = :'email';`, { email });
  try {
    const page = await member(browser, email);
    await obligation("PI-1", async () => {
      await makeAiImage(page); // its photo's check, the drawing and the finished picture's safety check
      await maxIt(page);
      await expect(page.getByTestId("ai-image-max-it-done")).toBeVisible(SOON);
    });
  } finally {
    sql("DELETE FROM user_generation_costs WHERE endpoint_id = 'retired-engine';");
  }
});

// ── The whole site: a warning, then a pause ──────────────────────────

test("past $25 in a day the phone rings once and AI keeps running", async ({ browser }) => {
  const spender = await member(browser, free(0));
  const other = await member(browser, free(1));
  await spendOnAPhotoCheck(spender, 24);
  await staysQuiet(spender, "ai_spend_site_warning");
  await obligation("PI-2", async () => {
    await spendOnAPhotoCheck(other, 4);
    await ringsOnce(other, "ai_spend_site_warning");
    expect(alerts("ai_tripwire"), "AI is not paused").toHaveLength(0);
    // Somebody who has spent nothing still gets their check.
    await spendOnAPhotoCheck(await member(browser, free(2)), 0.002);
    // The next day warns again, for its own spending.
    nextDay();
    await spendOnAPhotoCheck(await member(browser, legendary(1)), 26);
    await expect.poll(() => alerts("ai_spend_site_warning").length, SOON).toBe(2);
  });
});

test("past $100 in a day AI pauses for everyone, at a figure the Costs page shows and changes", async ({ browser }) => {
  const david = await admin(browser);
  await obligation("PI-3", async () => {
    const panel = await costsPanel(david);
    await expect(panel).toContainText("$25.00", SOON);
    await expect(panel).toContainText("$100.00", SOON);

    await spendOnAPhotoCheck(await member(browser, free(0)), 60);
    await staysQuiet(david, "ai_tripwire");
    await expect(await costsPanel(david)).toContainText("Paid AI work: running");
    await spendOnAPhotoCheck(await member(browser, free(1)), 41);
    await ringsOnce(david, "ai_tripwire");
    await expect(await costsPanel(david)).toContainText("Paid AI work: paused");

    // A new figure applies: resumed on a new day, $30 now pauses it.
    await resumeAi(david);
    nextDay();
    const again = await costsPanel(david);
    await again.getByRole("textbox").last().fill("30");
    await again.getByRole("button", { name: /^Save/ }).last().click();
    await expect(again).toContainText("$30.00", SOON);
    await spendOnAPhotoCheck(await member(browser, free(2)), 31);
    await expect.poll(() => alerts("ai_tripwire").length, SOON).toBe(2);
  });
});

test("a failed picture whose bought Hypium came back counts as uncovered spending, once", async ({ browser }) => {
  const email = free(0);
  spendEarlierHypium(email);
  giveHypium(email, "bought", 1);
  const page = await member(browser, email);
  await chooseNewPhoto(page);
  setAi({ usd: { draw: 30 }, refusePictures: true });
  await startDrawing(page);
  await expect.poll(() => hypium(page), { message: "the Hypium comes back", ...SOON }).toBe(1);
  await expect.poll(() => sql("SELECT count(*) FROM credit_ledger c JOIN users u ON u.id = c.user_id WHERE u.email = :'email' AND c.kind = 'picture_return' AND c.created_at > now() - interval '1 minute';", { email }), SOON).toBe("1");
  await obligation("PI-4", async () => {
    await ringsOnce(page, "ai_spend_site_warning");
    await expect(await costsPanel(await admin(browser))).toContainText(/\$30\.0\d/, SOON);
  });
});

test("a delivered picture drawn on bought Hypium never counts as uncovered spending", async ({ browser }) => {
  const email = free(0);
  spendEarlierHypium(email);
  giveHypium(email, "bought", 1);
  const page = await member(browser, email);
  setAi({ usd: { draw: 150 } });
  await makeAiImage(page);
  await obligation("MNC-2", async () => {
    await staysQuiet(page, "ai_spend_site_warning", "ai_spend_account_warning", "ai_spend_account_stop", "ai_tripwire");
    const panel = await costsPanel(await admin(browser));
    await expect(panel).toContainText("Paid AI work: running");
    await expect(panel).toContainText(/\$0\.0\d/); // its checks alone
  });
});

// ── Maintenance while AI is paused for everyone ──────────────────────

/** What a member finds while AI is paused for everyone, however it was paused. */
async function siteIsInMaintenance(browser: Browser, email: string): Promise<void> {
  const page = await member(browser, email);
  await page.goto(`/facts/${FACT_ID}`);
  await expect(banner(page)).toHaveText(MAINTENANCE, SOON);
  // Browsing works: the fact is there to read.
  await expect(page.getByText(/Time waits for no one/).first()).toBeVisible();
  // Making an Overhype does not, and says why.
  const make = grayedOut(page, /overhype me/i).first();
  await expect(make).toBeVisible();
  await make.hover();
  await expect(page.getByTestId("read-only-explanation")).toHaveText(MAINTENANCE);
  // Nor does submitting a fact or adding a photo.
  await page.goto("/library");
  await expect(banner(page)).toBeVisible();
  await expect(grayedOut(page, /submit a fact/i).first()).toBeVisible();
  expect((await uploadPhoto(page)).body["code"], "a new photo is refused as maintenance").toBe("READ_ONLY_MODE");
  await page.context().close();
}

test("while AI is paused for everyone the site is in maintenance, and resuming ends it", async ({ browser }) => {
  // An Overhype from before the pause, so Max it has something to press.
  const email = legendary(0);
  giveHypium(email, "given", 1);
  const owner = await member(browser, email);
  await makeAiImage(owner);
  const david = await admin(browser);

  await spendOnAPhotoCheck(await member(browser, free(0)), 101);
  await obligation("PI-10", async () => {
    await ringsOnce(david, "ai_tripwire");
    await siteIsInMaintenance(browser, free(1));
    await owner.reload();
    await expect(grayedOut(owner, /max it/i).first()).toBeVisible(SOON);

    await resumeAi(david);
    await owner.reload();
    await expect(owner.getByTestId("ai-image-max-it-open")).toBeEnabled(SOON);
    await expect(banner(owner)).toHaveCount(0);
    expect((await uploadPhoto(owner)).status, "a new photo is taken again").toBe(200);

    // Stopping AI by hand looks the same to members.
    await stopAi(david);
    await siteIsInMaintenance(browser, free(2));
    await resumeAi(david);
  });
});

test("stopping and resuming AI by hand controls it, and a resumed day pauses only after another full figure", async ({ browser }) => {
  const david = await admin(browser);
  const page = await member(browser, free(0));
  await obligation("MNC-1", async () => {
    await stopAi(david);
    expect((await uploadPhoto(page)).status, "a photo needing a safety check is refused while stopped").toBe(503);
    // Maintenance refuses that photo too. The admin's writing helper stays open in it, so only the stop itself can refuse this.
    const helper = await david.request.post("/api/ai/tokenize-enrichment", {
      headers: { "X-CSRF-Token": await csrfToken(david) },
      data: { entries: [{ path: "coreSceneOverride", kind: "prose", value: "David lifts his truck with one hand." }], subjectContext: { names: ["David"] } },
    });
    expect({ status: helper.status(), body: await helper.json() }, "the stop itself refuses AI work").toMatchObject({ status: 503, body: { code: "AI_PAUSED" } });
    await resumeAi(david);
    await spendOnAPhotoCheck(page, 0.002);

    await spendOnAPhotoCheck(await member(browser, free(1)), 101);
    await ringsOnce(david, "ai_tripwire");
    await resumeAi(david);
    const level = await costsPanel(david);
    const figure = Number(await level.getByRole("textbox").last().inputValue());
    // Most of another figure leaves it running; the rest of it pauses again.
    await spendOnAPhotoCheck(await member(browser, free(2)), figure - 1);
    await david.waitForTimeout(6_000);
    expect(alerts("ai_tripwire")).toHaveLength(1);
    await spendOnAPhotoCheck(await member(browser, free(3)), 2);
    await expect.poll(() => alerts("ai_tripwire").length, SOON).toBe(2);
  });
});

test("read-only mode an admin switched on outlasts an AI pause and its resume", async ({ browser }) => {
  const david = await admin(browser);
  const page = await member(browser, free(0));
  await obligation("MNC-9", async () => {
    await setReadOnlySwitch(david, true);
    await page.goto(`/facts/${FACT_ID}`);
    await expect(banner(page)).toHaveText(MAINTENANCE, SOON);
    await stopAi(david);
    await resumeAi(david);
    await page.reload();
    await expect(banner(page)).toHaveText(MAINTENANCE, SOON);
    // What the mode allows is unchanged: signing in, reading, sharing; what it refuses, too.
    await expect(page.getByText(/Time waits for no one/).first()).toBeVisible();
    await expect(grayedOut(page, /post comment/i).first()).toBeVisible();
    const share = await page.request.post(`/api/facts/${FACT_ID}/share`, { headers: { "X-CSRF-Token": await csrfToken(page) }, data: {} });
    expect(share.status(), "sharing is not refused as maintenance").not.toBe(503);

    await setReadOnlySwitch(david, false);
    await page.reload();
    await expect(page.getByTestId("fact-overhype-me")).toBeEnabled(SOON);
    await expect(banner(page)).toHaveCount(0);
  });
});

// ── What the change leaves alone ─────────────────────────────────────

test("an Overhype still costs one Hypium, and a member's costs are recorded and kept 13 months", async ({ browser }) => {
  const email = legendary(0);
  giveHypium(email, "given", 2);
  const page = await member(browser, email);
  const before = await hypium(page);
  const id = userId(email);
  // The look at where its heads and bubbles are (PLAN_ONE_BUILDER.md, increment 7) is a row of its own, counted apart.
  const looks = () => Number(sql("SELECT count(*) FROM user_generation_costs WHERE user_id = :'id' AND job_reference_id LIKE 'look:%';", { id }));
  const costs = () => Number(sql("SELECT count(*) FROM user_generation_costs WHERE user_id = :'id';", { id })) - looks();
  const had = costs();
  const looked = looks();
  await obligation("MNC-6", async () => {
    await makeAiImage(page);
    expect(await hypium(page)).toBe(before - 1);
    await expect.poll(costs, { message: "the check, the drawing and its safety check are recorded", ...SOON }).toBe(had + 3);
    await expect.poll(looks, { message: "and so is the one look at the finished picture", ...SOON }).toBe(looked + 1);
    await maxIt(page);
    await expect(page.getByTestId("ai-image-max-it-done")).toBeVisible(SOON);
    expect(await hypium(page), "Max it costs no Hypium").toBe(before - 1);

    sql(`INSERT INTO user_generation_costs (user_id, job_type, endpoint_id, unit_price_at_creation, billing_units, computed_cost_usd, pricing_fetched_at, created_at)
         VALUES (:'id', 'image', 'twelve-months', 1, 1, 0.01, now(), now() - interval '12 months'), (:'id', 'image', 'fourteen-months', 1, 1, 0.01, now(), now() - interval '14 months');`, { id });
    const run = await page.request.post("/api/jobs/data-retention", { headers: { Authorization: "Bearer acceptance", "X-Cron-Secret": "acceptance", "X-CSRF-Token": await csrfToken(page) } });
    expect(run.ok(), `the retention job runs: ${run.status()}`).toBe(true);
    await expect.poll(() => sql("SELECT string_agg(endpoint_id, ',') FROM user_generation_costs WHERE endpoint_id LIKE '%-months';"), SOON).toBe("twelve-months");
  });
});

// ── One account: a warning, then a stop ──────────────────────────────

test("each account that reaches $5 in a day rings once, on its own, whatever its override", async ({ browser }) => {
  const [a, b, lower] = [free(0), free(1), free(2)];
  sql("UPDATE users SET monthly_generation_limit_override_usd = 3 WHERE email = :'email';", { email: lower });
  await spendOnAPhotoCheck(await member(browser, a), 4.9);
  const page = await member(browser, b);
  await staysQuiet(page, "ai_spend_account_warning");
  await obligation("PI-5", async () => {
    // Exactly $5: the check, and the upload's own safety check at no cost.
    setAi({ usd: { photoCheck: 5, safetyCheck: 0 } });
    expect((await uploadPhoto(page)).status).toBe(200);
    await ringsOnce(page, "ai_spend_account_warning", userId(b));
    await spendOnAPhotoCheck(await member(browser, a), 0.2);
    await spendOnAPhotoCheck(await member(browser, lower), 5.5);
    await ringsOnce(page, "ai_spend_account_warning", userId(a));
    await ringsOnce(page, "ai_spend_account_warning", userId(lower));
    // Three separate incidents, so one never hides another, and none names a person.
    const rung = alerts("ai_spend_account_warning");
    expect(new Set(rung.map((x) => x.fingerprint.join("|"))).size).toBe(3);
    expect(JSON.stringify(rung)).not.toContain("@");
  });
});

test("at $10 in a day one account's new AI work stops until the next day, and nobody else's", async ({ browser }) => {
  const email = legendary(0);
  giveHypium(email, "given", 2);
  const page = await member(browser, email);
  await makeAiImage(page);
  const aiImage = page.url();
  const had = await hypium(page);
  await spendOnAPhotoCheck(page, 10.5);
  await obligation("PI-6", async () => {
    await ringsOnce(page, "ai_spend_account_stop", userId(email));
    // Every way this member can start AI work, in the agreed words.
    await tryMaxIt(page);
    await expect(page.getByText(STOPPED).first()).toBeVisible(SOON);
    await chooseNewPhoto(page);
    await expect(page.getByText(STOPPED).first()).toBeVisible(SOON);
    const helper = await page.request.post("/api/ai/tokenize-fact", { headers: { "X-CSRF-Token": await csrfToken(page) }, data: { text: "David once counted to infinity. Twice. The second time he did it backwards to check his work." } });
    expect(helper.status(), "a writing helper is refused too").toBe(503);
    expect(await hypium(page), "no Hypium was taken").toBe(had);

    // Somebody else carries on.
    giveHypium(legendary(1), "given", 1);
    await makeAiImage(await member(browser, legendary(1)));

    // The next day it works again.
    nextDay();
    await page.goto(aiImage);
    await maxIt(page);
    await expect(page.getByTestId("ai-image-max-it-done")).toBeVisible(SOON);
  });
});

test("the Costs page lists today's accounts at $5 or more, with a link to each member's sheet", async ({ browser }) => {
  const [stopped, warned, quiet] = [free(0), free(1), free(2)];
  await spendOnAPhotoCheck(await member(browser, stopped), 12);
  await spendOnAPhotoCheck(await member(browser, warned), 6);
  await spendOnAPhotoCheck(await member(browser, quiet), 1);
  const david = await admin(browser);
  await obligation("PI-7", async () => {
    await david.goto("/admin/costs");
    const list = david.getByTestId("costs-accounts-today");
    const row = (email: string) => list.getByTestId(`costs-account-${userId(email)}`);
    await expect(row(stopped)).toContainText(/\$12\.0\d/, SOON);
    await expect(row(stopped)).toContainText("$10.00");
    await expect(row(stopped)).toContainText(/stopped/i);
    await expect(row(warned)).toContainText(/\$6\.0\d/);
    await expect(row(warned)).not.toContainText(/stopped/i);
    await expect(row(quiet)).toHaveCount(0);
    await row(stopped).getByRole("link").click();
    await expect(david).toHaveURL(new RegExp(`member=${userId(stopped)}`));
    await expect(david.getByText(stopped).first()).toBeVisible(SOON);

    nextDay();
    await david.goto("/admin/costs");
    await expect(david.getByTestId("costs-accounts-today")).toContainText("No account has reached $5 today", SOON);
  });
});

test("the member sheet sets that account's own daily stop, and 0 turns its AI work off", async ({ browser }) => {
  const email = legendary(0);
  const page = await member(browser, email);
  await obligation("PI-8", async () => {
    await setDailyStop(browser, email, "2");
    await spendOnAPhotoCheck(page, 2.1);
    await chooseNewPhoto(page);
    await expect(page.getByText(STOPPED).first()).toBeVisible(SOON);

    nextDay();
    await setDailyStop(browser, email, "0");
    await chooseNewPhoto(page);
    await expect(page.getByText(TURNED_OFF).first()).toBeVisible(SOON);
    await expect(page.getByText(STOPPED)).toHaveCount(0);

    // Blank is the usual $10: $6 leaves it working.
    await setDailyStop(browser, email, "");
    await spendOnAPhotoCheck(page, 6);
    await spendOnAPhotoCheck(page, 0.002);
  });
});

test("when spending cannot be worked out, members' AI work goes ahead", async ({ browser }) => {
  const email = legendary(0);
  giveHypium(email, "given", 1);
  const page = await member(browser, email);
  // What each account spent cannot be read: the old gate's table, and the plan's (Account AI costs).
  const tables = ["user_generation_costs", "ai_account_costs"];
  const rename = (from: string, to: string) => sql(`ALTER TABLE IF EXISTS ${from} RENAME TO ${to};`);
  for (const t of tables) rename(t, `${t}_away`);
  try {
    await obligation("PI-9", async () => {
      await makeAiImage(page);
      await maxIt(page);
      await expect(page.getByTestId("ai-image-max-it-done")).toBeVisible(SOON);
    });
  } finally {
    for (const t of tables) rename(`${t}_away`, t);
  }
});

test("a refused picture takes no Hypium, and one being drawn when its account is stopped gives it back", async ({ browser }) => {
  const email = free(0);
  spendEarlierHypium(email);
  giveHypium(email, "given", 1);
  const page = await member(browser, email);
  const david = await admin(browser);
  await chooseNewPhoto(page);
  await expect(page.getByTestId("ai-picture-confirm")).toBeEnabled(SOON);

  await obligation("MNC-3", async () => {
    // Refused at the door by the site's stop.
    await stopAi(david);
    // The page may already know, and offer nothing to press.
    await page.getByTestId("ai-picture-confirm").click({ timeout: 3_000 }).catch(() => undefined);
    await page.waitForTimeout(3_000);
    expect(await hypium(page)).toBe(1);
    await resumeAi(david);

    // Taken, then stopped while the engine draws: the finished picture cannot be checked, so it ends.
    // This photo's own check runs first, at its usual price: the dear one is the next photo's.
    await chooseNewPhoto(page);
    await expect(page.getByTestId("ai-picture-confirm")).toBeEnabled(SOON);
    setAi({ drawMs: 9_000, usd: { photoCheck: 10.5 } });
    await startDrawing(page);
    await expect.poll(() => hypium(page), SOON).toBe(0);
    expect((await uploadPhoto(page)).status).toBe(200);
    await expect.poll(() => hypium(page), { message: "the Hypium comes back", timeout: 30_000 }).toBe(1);
    await expect(page.getByTestId("ai-picture-continue")).toHaveCount(0);
  });
});

test("a safety check that cannot run lets nothing through", async ({ browser }) => {
  const email = legendary(3); // left with a picture still waiting for its check
  giveHypium(email, "given", 1);
  const page = await member(browser, email);
  await chooseNewPhoto(page);
  await expect(page.getByTestId("ai-picture-confirm")).toBeEnabled(SOON);
  await obligation("MNC-4", async () => {
    setAi({ safetyCheckFails: true });
    expect((await uploadPhoto(page)).status, "the photo is refused").toBe(503);
    await startDrawing(page);
    await page.waitForTimeout(12_000);
    await expect(page.getByTestId("ai-picture-continue"), "the finished picture is withheld").toHaveCount(0);
    expect(sql("SELECT count(*) FROM user_ai_images i JOIN users u ON u.id = i.user_id WHERE u.email = :'email' AND i.created_at > now() - interval '30 seconds';", { email })).toBe("0");
  });
});

test("three pictures at once, 20 photos a day and 20 Max its a month still hold", async ({ browser }) => {
  const email = legendary(2);
  giveHypium(email, "given", 5);
  const page = await member(browser, email);
  await makeAiImage(page);
  await obligation("MNC-5", async () => {
    await expect(page.getByTestId("ai-image-max-it")).toContainText(/20/);
    // Three drawing at once; the fourth is refused, in its own words.
    const sent = page.waitForRequest((r) => r.method() === "POST" && /\/member-pictures$/.test(r.url()));
    setAi({ drawMs: 20_000 });
    await chooseNewPhoto(page);
    await startDrawing(page);
    const command = (await sent).postDataJSON() as Record<string, unknown>;
    const again = async () => page.request.post(`/api/facts/${FACT_ID}/member-pictures`, { headers: { "X-CSRF-Token": await csrfToken(page) }, data: { ...command, requestId: crypto.randomUUID() } }).then(async (r) => ({ status: r.status(), text: await r.text() }));
    expect((await again()).status).toBe(202);
    expect((await again()).status).toBe(202);
    const fourth = await again();
    expect(fourth.status).toBeGreaterThanOrEqual(400);
    expect(fourth.text).toContain("You already have 3 pictures drawing");

    // The daily photo limit for a free account.
    const freePage = await member(browser, free(3));
    let refused = 0;
    for (let i = 0; i < 21 && !refused; i++) {
      const up = await uploadPhoto(freePage);
      if (up.status !== 200) refused = up.status;
    }
    expect(refused, "the 21st photo of the day at the latest").toBe(429);
  });
});

test("an admin's own account has no warning, no stop and no place on the list", async ({ browser }) => {
  const david = await admin(browser);
  await david.goto("/");
  await obligation("MNC-5", async () => {
    await spendOnAPhotoCheck(david, 12);
    await staysQuiet(david, "ai_spend_account_warning", "ai_spend_account_stop");
    await spendOnAPhotoCheck(david, 0.002);
    await david.goto(`/admin/users?member=${userId(free(0))}&tab=billing`);
    await expect(david.getByTestId("member-lifetime-grant").or(david.getByTestId("member-lifetime-revoke")).first(), "the sheet's other billing controls are there").toBeVisible(SOON);
  });
});

/** Leaves this member `left` of the 20 Max its their first one counts among. The rest are finished ones that outlived their pictures, which still count. */
async function maxesLeft(page: Page, email: string, left: number): Promise<void> {
  sql(`INSERT INTO picture_enlargements (image_id, user_id, request_id, state, period_ref, factor, enlarged_path, enlarged_marked_path, finished_at)
       SELECT (SELECT max(id) FROM user_ai_images WHERE user_id = :'id'), user_id, gen_random_uuid(), 'failed', period_ref, factor, enlarged_path, enlarged_marked_path, now()
         FROM (SELECT * FROM picture_enlargements WHERE user_id = :'id' ORDER BY id LIMIT 1) one,
              generate_series(1, 20 - :left - (SELECT count(*)::int FROM picture_enlargements WHERE user_id = :'id'));
       UPDATE picture_enlargements SET state = 'done', image_id = NULL WHERE user_id = :'id';`, { id: userId(email), left: String(left) });
  await page.reload();
}

test("a member's 20 Max its a month are counted down in front of them, the 20th is taken and a 21st is refused", async ({ browser }) => {
  const email = legendary(1);
  giveHypium(email, "given", 1);
  const page = await member(browser, email);
  await makeAiImage(page);
  await obligation("MNC-5", async () => {
    await expect(page.getByTestId("ai-image-max-it-allowance")).toHaveText("20 of 20 left this month.", SOON);
    await maxIt(page);
    await expect(page.getByTestId("ai-image-max-it-done")).toBeVisible(SOON);
    await maxesLeft(page, email, 1);
    await expect(page.getByTestId("ai-image-max-it-allowance")).toHaveText("1 of 20 left this month.", SOON);
    // The twentieth is taken, and then there are none.
    await maxIt(page);
    await expect(page.getByTestId("ai-image-max-it-done"), "the 20th").toBeVisible(SOON);
    await maxesLeft(page, email, 0);
    await expect(page.getByTestId("ai-image-max-it-unavailable")).toContainText("You've maxed 20 AI Images this month.", SOON);
    await expect(page.getByTestId("ai-image-max-it-open")).toHaveCount(0);
    const past = await page.request.post(`/api/ai-images/${page.url().split("/").pop()}/max`, { headers: { "X-CSRF-Token": await csrfToken(page) }, data: { requestId: crypto.randomUUID() } });
    expect(past.ok(), "a 21st is refused").toBe(false);
    // Until their next membership month: the day of the month they joined on, not tomorrow and not next week.
    const nextMonth = sql(`SELECT to_char(min(starts), 'YYYY-MM-DD"T"HH24:MI:SS".000Z"') FROM users, generate_series(1, 1200) k,
      LATERAL (SELECT date_trunc('day', legendary_since AT TIME ZONE 'utc') + make_interval(months => k) AS starts) m WHERE id = :'id' AND starts > now() AT TIME ZONE 'utc';`, { id: userId(email) });
    expect(await past.json()).toMatchObject({ reason: "over_limit", renewsAt: nextMonth });

    // The next membership month: the 20 taken are the last month's, and this month's can be used.
    sql(`UPDATE users SET legendary_since = legendary_since - interval '1 month' WHERE id = :'id';
         UPDATE picture_enlargements SET period_ref = (SELECT to_char(legendary_since AT TIME ZONE 'utc', '"month:"YYYY-MM-DD"T"HH24:MI:SS.MS"Z:0"') FROM users WHERE id = :'id') WHERE user_id = :'id';`, { id: userId(email) });
    await page.reload();
    await expect(page.getByTestId("ai-image-max-it-allowance")).toHaveText("20 of 20 left this month.", SOON);
    await maxIt(page);
    await expect(page.getByTestId("ai-image-max-it-done"), "the new month's first").toBeVisible(SOON);
  });
});

test("20 photos a day are taken from a free account and 200 from a Legendary one, and not one more", async ({ browser }) => {
  const [freeEmail, legendaryEmail] = [free(3), legendary(1)];
  const [freePage, page] = [await member(browser, freeEmail), await member(browser, legendaryEmail)];
  await obligation("MNC-5", async () => {
    // Each account's day starts with this test's first photo, so its refusal must say a day from now, less the few minutes spent here.
    for (const email of [freeEmail, legendaryEmail]) sql("DELETE FROM rate_limit_counters WHERE key_raw LIKE 'rl|upload-photo-daily|%|uid:' || :'id' || '|%';", { id: userId(email) });
    const refusedForTheDay = async (from: Page, limit: number, said: string) => {
      const refused = await uploadPhoto(from);
      expect(refused, said).toMatchObject({ status: 429, body: { limit } });
      const hours = Number(refused.body["retryAfterSeconds"]) / 3600;
      expect(hours, "photos are taken again a day after the first").toBeGreaterThan(23.5);
      expect(hours).toBeLessThanOrEqual(24);
    };
    // One after another from none, as the server itself counts them.
    for (let i = 1; i <= 20; i++) expect((await uploadPhoto(freePage)).status, `photo ${i} of a free account's day`).toBe(200);
    await refusedForTheDay(freePage, 20, "and not a 21st");
    // Too many to send for a Legendary account, so its count is brought to 199.
    expect((await uploadPhoto(page)).status).toBe(200);
    expect(sql("UPDATE rate_limit_counters SET count = 199 WHERE key_raw LIKE 'rl|upload-photo-daily|%|uid:' || :'id' || '|%' RETURNING count;", { id: userId(legendaryEmail) })).toBe("199");
    expect((await uploadPhoto(page)).status, "the 200th photo").toBe(200);
    await refusedForTheDay(page, 200, "and not the 201st");
    // Once each day is over, photos are taken again.
    for (const [from, email] of [[freePage, freeEmail], [page, legendaryEmail]] as const) {
      sql("UPDATE rate_limit_counters SET expires_at = now() - interval '1 second' WHERE key_raw LIKE 'rl|upload-photo-daily|%|uid:' || :'id' || '|%';", { id: userId(email) });
      for (const n of [1, 2]) expect((await uploadPhoto(from)).status, `photo ${n} of the next day`).toBe(200);
    }
  });
});

/** The billing controls beside the daily stop, each used and put back. "End this record" needs a Stripe account, which this stack has none of. */
async function otherBillingControlsWork(david: Page, id: string): Promise<void> {
  const open = () => david.goto(`/admin/users?member=${id}&tab=billing`);
  await open();
  for (const [press, now, said] of [["grant", "revoke", "Legendary for Life granted."], ["revoke", "grant", "Legendary for Life revoked."]] as const) {
    await david.getByTestId(`member-lifetime-${press}`).click(SOON);
    await expect(david.getByTestId("member-lifetime-confirm"), "a reason is asked").toBeDisabled();
    await david.getByTestId("member-lifetime-reason").fill("an acceptance test asks for it");
    await david.getByTestId("member-lifetime-confirm").click();
    await expect(david.getByTestId("member-lifetime-status")).toContainText(said, SOON);
    await open();
    await expect(david.getByTestId(`member-lifetime-${now}`), `after a ${press}, kept`).toBeVisible(SOON);
  }
  const testPurchases = david.getByTestId("admin-user-may-test-purchase");
  await expect(testPurchases).toBeVisible(SOON);
  const was = await testPurchases.isChecked();
  for (const next of [!was, was]) {
    const saved = david.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes(id));
    await testPurchases.click();
    expect((await saved).ok(), "the switch saves").toBe(true);
    await open();
    await expect(testPurchases, "and is kept").toBeChecked({ checked: next, ...SOON });
  }
  const recheck = david.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(`/${id}/stripe-recheck`));
  await david.getByTestId("member-stripe-recheck-start").click(SOON);
  expect((await recheck).status(), "the re-check against Stripe starts").toBe(202);
  // It runs to its end. With no Stripe account declared on this stack, that end is to say so and put nothing right.
  await expect(david.getByTestId("member-stripe-recheck-state")).toContainText("Finished", { timeout: 30_000 });
  await expect(david.getByText(/Not everything could be read, so nothing was put right: .*Stripe account/)).toBeVisible(SOON);
}

test("the member sheet's other billing controls each still work, and an admin's own spending is on no list", async ({ browser }) => {
  const david = await admin(browser);
  await david.goto("/");
  await obligation("MNC-5", async () => {
    await spendOnAPhotoCheck(david, 12);
    await david.goto("/admin/costs");
    await expect(david.getByTestId("costs-accounts-today")).toContainText("No account has reached $5 today", SOON);
    await otherBillingControlsWork(david, userId(free(3)));
  });
});

test("a suspended account and an uninvited one are still refused, each in its own words", async ({ browser }) => {
  const [suspended, uninvited] = [free(1), free(2)];
  const a = await member(browser, suspended);
  const b = await member(browser, uninvited);
  const invites = "SELECT count(*) FROM seed_invites s JOIN users u ON u.id = s.joined_user_id WHERE u.email = :'email';";
  expect(Number(sql(invites, { email: uninvited })), "the account was invited until now").toBeGreaterThan(0);
  const kept = sql("SELECT string_agg(s.id::text, ',') FROM seed_invites s JOIN users u ON u.id = s.joined_user_id WHERE u.email = :'email';", { email: uninvited });
  const id = userId(uninvited);
  await obligation("MNC-7", async () => {
    sql("UPDATE users SET suspended_at = now() WHERE email = :'email';", { email: suspended });
    expect(await uploadPhoto(a)).toMatchObject({ status: 403, body: { code: "ACCOUNT_SUSPENDED", error: "This account is suspended." } });
    // And as each of them meets it, on the page where a photo is chosen.
    await a.goto(`/facts/${FACT_ID}/ai-image`);
    await expect(a.getByRole("heading", { name: "This account is suspended" })).toBeVisible(SOON);
    await expect(a.getByRole("button", { name: "Upload new" })).toHaveCount(0);
    sql(`UPDATE seed_invites SET joined_user_id = NULL WHERE id::text = ANY (string_to_array(:'kept', ','));`, { kept });
    try {
      expect(await uploadPhoto(b)).toMatchObject({ status: 403, body: { code: "INVITE_REQUIRED", error: expect.stringContaining("invite-only") } });
      await chooseRefusedPhoto(b);
      // Read in the notice itself: for a moment the page also holds a copy of its words for screen readers.
      await expect(b.getByLabel("Notifications (F8)").getByText("Overhype.me is invite-only for now", { exact: true })).toBeVisible(SOON);
      await expect(b.getByRole("heading", { name: "This account is suspended" })).toHaveCount(0);
    } finally {
      sql(`UPDATE seed_invites SET joined_user_id = :'id' WHERE id::text = ANY (string_to_array(:'kept', ','));`, { kept, id });
    }
  });
});

test("while its account is stopped, a resent picture or Max it command still returns its earlier answer", async ({ browser }) => {
  const email = legendary(0);
  giveHypium(email, "given", 2);
  const page = await member(browser, email);
  const posted = (path: RegExp) => page.waitForRequest((r) => r.method() === "POST" && path.test(r.url()));
  const drew = posted(/\/member-pictures$/);
  await makeAiImage(page);
  const picture = await drew;
  const maxed = posted(/\/max$/);
  await maxIt(page);
  const enlargement = await maxed;
  await expect(page.getByTestId("ai-image-max-it-done")).toBeVisible(SOON);
  const first = (await (await picture.response())!.json()) as { picture: { attemptId: number } };
  const had = await hypium(page);

  await obligation("MNC-8", async () => {
    await spendOnAPhotoCheck(page, 10.5);
    const headers = { "X-CSRF-Token": await csrfToken(page) };
    const picturesAgain = await page.request.post(picture.url(), { headers, data: picture.postDataJSON() });
    expect(picturesAgain.status()).toBe(200);
    expect(((await picturesAgain.json()) as { picture: { attemptId: number } }).picture.attemptId).toBe(first.picture.attemptId);
    const maxAgain = await page.request.post(enlargement.url(), { headers, data: enlargement.postDataJSON() });
    expect(maxAgain.ok(), `Max it again: ${maxAgain.status()} ${await maxAgain.text()}`).toBe(true);
    expect(await hypium(page)).toBe(had);
  });
});

test("one account's stop never puts the site, or that member, in maintenance", async ({ browser }) => {
  const page = await member(browser, legendary(0));
  await spendOnAPhotoCheck(page, 10.5);
  await obligation("MNC-10", async () => {
    await chooseNewPhoto(page);
    await expect(page.getByText(STOPPED).first()).toBeVisible(SOON);
    for (const p of [page, await member(browser, free(0))]) {
      await p.goto(`/facts/${FACT_ID}`);
      await expect(p.getByTestId("fact-overhype-me")).toBeEnabled(SOON);
      await expect(banner(p)).toHaveCount(0);
    }
    // The stopped member still does everything that needs no AI.
    const like = await page.request.post(`/api/facts/${FACT_ID}/share`, { headers: { "X-CSRF-Token": await csrfToken(page) }, data: {} });
    expect(like.status()).toBeLessThan(400);
  });
});
