/**
 * Acceptance tests for "A child-safety handoff carries both versions of a maxed
 * picture" (docs/plans/PLAN_CHILD_SAFETY_BOTH_VERSIONS.md, Issue #2029). LOCKED
 * once merged: each test maps to one plan item in
 * .agents/acceptance/child-safety-both-versions.json.
 *
 * They run on the acceptance launcher's serve mode (the `acceptance-spend`
 * job), alone and in order: the daily jobs work over the whole database, and
 * one test holds a table. Synthetic coloured squares only; nothing here can
 * reach a real reporting service (childSafetyKit.ts).
 */
import { freshStart, giveHypium, makeAiImage, maxIt, member } from "./aiSpendKit";
import { obligation, test } from "./fixture";
import { csrfToken } from "../helpers/testAccounts";
import {
  admin, breakReads, caseOf, casesAbout, confirmMinor, dailyDeletion, dailyRecovery, earlierCase, evidenceFiles, expect, fileAutomatically,
  fileByHand, fileLines, fingerprint, handOver, hold, keptCopies, keptUntilPassed, lose, max, overhype, openCase, openReport, aiImage, photo,
  pressConfirm, recipient, reportMinor, shownToAnyone, sql, withCasesHeld, withReportRowsRefused, type Picture, type Recipient,
} from "./childSafetyKit";
import { makeAccount } from "./walkRemovalsKit";

test.describe.configure({ timeout: 120_000 });

let to: Recipient;
test.beforeAll(async () => { to = await recipient(); });
test.afterAll(async () => { await to.close(); });

const MAXED = "File 1: Maxed version";
const PAGE = "File 2: Page version";

/** The recipient is handed each numbered file of a case, at an address of its own, and gets exactly these bytes. */
async function expectHandedOver(caseId: string, prints: string[]): Promise<void> {
  for (const [i, print] of prints.entries()) {
    const at = to.address();
    const run = await handOver(to, caseId, at, i + 1);
    expect(run.delivered, `file ${i + 1} is delivered: ${run.said}`).toBe(true);
    expect(to.received(at), `file ${i + 1}'s own bytes arrive`).toEqual([print]);
  }
}

test("a maxed Overhype confirmed as a child-safety matter makes one case holding the maxed picture and the page picture", async ({ browser }) => {
  // Drawn and maxed on the site, by a member, with scripted answers and AI running whatever an earlier spec left.
  await freshStart(browser);
  const owner = makeAccount(sql, "legendary");
  giveHypium(owner.email, "given", 1);
  const theirs = await member(browser, owner.email);
  await makeAiImage(theirs);
  const link = new URL(theirs.url()).pathname;
  await maxIt(theirs);
  const row = () => sql(
    `SELECT a.id || '|' || a.marked_path || '|' || a.storage_path || '|' || e.enlarged_marked_path FROM user_ai_images a JOIN picture_enlargements e ON e.image_id = a.id AND e.state = 'done' WHERE a.permalink_slug = :'s';`,
    { s: link.slice(3) });
  await expect.poll(row, { message: "Max it finishes", timeout: 40_000 }).not.toBe("");
  const [key, page, original, maxed] = row().split("|") as [string, string, string, string];
  const picture: Picture = { kind: "ai_image", owner, key, link, page, original, maxed };
  const prints = [fingerprint(maxed), fingerprint(page)];
  expect(prints[0], "the two versions are different pictures").not.toBe(prints[1]);

  const reportId = await reportMinor(browser, picture);
  const david = await admin(browser);
  const caseId = await confirmMinor(david, reportId);
  await obligation("PI-1", async () => {
    expect(casesAbout(picture), "one case").toHaveLength(1);
    for (const print of prints) expect(keptCopies(print), "each version is kept once").toBe(1);
    const card = await openCase(david, caseId);
    await expect(fileLines(card)).toHaveCount(2);
    await expect(fileLines(card).nth(0)).toContainText(MAXED);
    await expect(fileLines(card).nth(1)).toContainText(PAGE);
    await expectHandedOver(caseId, prints);
  });
});

test("a meme with a larger version confirmed as a child-safety matter makes one case holding both", async ({ browser }) => {
  const picture = overhype({ maxed: true });
  const prints = [fingerprint(picture.maxed!), fingerprint(picture.page)];
  const reportId = await reportMinor(browser, picture);
  const david = await admin(browser);
  const caseId = await confirmMinor(david, reportId);
  await obligation("PI-1", async () => {
    expect(casesAbout(picture), "one case").toHaveLength(1);
    const card = await openCase(david, caseId);
    await expect(fileLines(card)).toHaveCount(2);
    await expect(fileLines(card).nth(0)).toContainText(MAXED);
    await expect(fileLines(card).nth(1)).toContainText(PAGE);
    await expectHandedOver(caseId, prints);
  });
});

test("the Safety screen names the versions a case holds in words, with no picture, link or storage address", async ({ browser }) => {
  const picture = aiImage({ maxed: true });
  const reportId = await reportMinor(browser, picture);
  const david = await admin(browser);
  const caseId = await confirmMinor(david, reportId);
  await obligation("PI-2", async () => {
    const answer = david.waitForResponse((r) => new URL(r.url()).pathname === "/api/admin/safety");
    const card = await openCase(david, caseId);
    await expect(fileLines(card)).toHaveText([new RegExp(`^${MAXED}`), new RegExp(`^${PAGE}`)]);
    await expect(card.locator("img, a, video, iframe")).toHaveCount(0);
    const sent = await (await answer).text();
    for (const secret of ["/objects/", "restricted/", "member-pictures", fingerprint(picture.page), fingerprint(picture.maxed!)]) {
      expect(sent, `the screen is never sent "${secret}"`).not.toContain(secret);
    }
  });
});

test("each file of a case is handed over on its own, to its own address, with its own outcome", async ({ browser }) => {
  const picture = aiImage({ maxed: true });
  const prints = [fingerprint(picture.maxed!), fingerprint(picture.page)];
  const reportId = await reportMinor(browser, picture);
  const caseId = await confirmMinor(await admin(browser), reportId);
  await obligation("PI-3", async () => {
    const [first, second] = [to.address(), to.address()];
    expect((await handOver(to, caseId, first)).delivered, "a two-file case is not sent until a file is named").toBe(false);
    expect(to.received(first), "nothing left").toEqual([]);

    expect((await handOver(to, caseId, first, 1)).delivered).toBe(true);
    expect((await handOver(to, caseId, first, 2)).delivered, "an address used for the other file is refused").toBe(false);
    expect(to.received(first), "so nothing is overwritten").toEqual([prints[0]]);

    to.refuseNext();
    expect((await handOver(to, caseId, second, 2)).delivered, "the recipient refused it").toBe(false);
    expect((await handOver(to, caseId, second, 2)).delivered, "that file alone is sent again").toBe(true);
    expect(to.received(second)).toEqual([prints[1]]);
    expect(to.received(first), "the delivered file was not sent again").toEqual([prints[0]]);

    const outcomes = sql(
      `SELECT string_agg(after_state->>'outcome', ',' ORDER BY id) FROM ncmec_safety_audit_log WHERE report_id = :'c'::bigint AND action = 'evidence_transferred';`, { c: caseId });
    expect(outcomes, "each attempt has its own recorded outcome").toBe("delivered,refused,delivered");
    const recorded = sql(`SELECT count(DISTINCT after_state->>'sha256') FROM ncmec_safety_audit_log WHERE report_id = :'c'::bigint AND after_state->>'outcome' = 'delivered';`, { c: caseId });
    expect(recorded, "and each file its own fingerprint").toBe("2");
    expect(sql(`SELECT count(*) FROM ncmec_safety_audit_log WHERE report_id = :'c'::bigint AND after_state::text LIKE '%/upload/%';`, { c: caseId }), "never the address").toBe("0");
  });
});

test("a case is deleted only when every file is, and a hold placed in between keeps what remains", async ({ browser }) => {
  const picture = aiImage({ maxed: true });
  const prints = [fingerprint(picture.maxed!), fingerprint(picture.page)] as const;
  const reportId = await reportMinor(browser, picture);
  const david = await admin(browser);
  const caseId = await confirmMinor(david, reportId);
  await fileByHand(david, caseId);
  keptUntilPassed(caseId);
  dailyDeletion(prints[1]);
  await obligation("PI-3", async () => {
    expect(keptCopies(prints[0]), "the first file is deleted").toBe(0);
    expect(keptCopies(prints[1]), "storage kept the second").toBe(1);
    let card = await openCase(david, caseId);
    await expect(card.getByText(/^Evidence deleted/), "so the case is not called deleted").toHaveCount(0);
    await expect(fileLines(card).nth(0)).toContainText(/deleted/i);
    await expect(fileLines(card).nth(1)).not.toContainText(/deleted/i);
    await expect(card, "a failure is told without a storage address").not.toContainText(/objects|restricted/);

    await hold(card, true);
    dailyDeletion();
    expect(keptCopies(prints[1]), "a hold keeps the file that remains").toBe(1);

    card = await openCase(david, caseId);
    await hold(card, false);
    dailyDeletion();
    expect(keptCopies(prints[1]), "released, it is deleted").toBe(0);
    card = await openCase(david, caseId);
    await expect(card.getByText(/^Evidence deleted/)).toBeVisible();
  });
});

test("a case whose report row could not be written is recovered whole, once, to be filed by hand", async ({ browser }) => {
  const picture = aiImage({ maxed: true });
  const prints = [fingerprint(picture.maxed!), fingerprint(picture.page)];
  const reportId = await reportMinor(browser, picture);
  const david = await admin(browser);
  await withReportRowsRefused(async () => {
    const card = await openReport(david, reportId);
    await pressConfirm(card);
    await expect(card.getByText(/^Closed .*child_safety/), "the hand-off still completes").toBeVisible({ timeout: 20_000 });
  });
  expect(caseOf(reportId), "no report row yet").toBe("");
  dailyRecovery();
  dailyRecovery();
  await obligation("PI-3", async () => {
    const caseId = caseOf(reportId);
    expect(caseId, "one report row").toMatch(/^\d+$/);
    const card = await openCase(david, caseId);
    await expect(card.getByText(/^In manual handling — /)).toBeVisible();
    await expect(fileLines(card)).toHaveCount(2);
    await expectHandedOver(caseId, prints);
  });
});

test("a version that cannot be read just now stops the handoff, and trying again carries both", async ({ browser }) => {
  const picture = aiImage({ maxed: true });
  const prints = [fingerprint(picture.maxed!), fingerprint(picture.page)];
  const reportId = await reportMinor(browser, picture);
  const david = await admin(browser);
  const before = evidenceFiles().length;
  const mend = breakReads(picture.page);
  try {
    const card = await openReport(david, reportId);
    await pressConfirm(card);
    await obligation("PI-4", async () => {
      await expect(card.getByRole("alert"), "the handoff says it did not complete").toContainText(/did not complete/i, { timeout: 20_000 });
      expect(casesAbout(picture), "no half case").toHaveLength(0);
      expect(evidenceFiles().length, "and no file left behind").toBe(before);
      await expect((await openReport(david, reportId)).getByText(/Awaiting hand-off/)).toBeVisible();
      expect(await shownToAnyone(browser, picture), "the item stays hidden").toBe(false);
    });
  } finally {
    mend();
  }
  await obligation("PI-4", async () => {
    const caseId = await confirmMinor(david, reportId);
    await expect(fileLines(await openCase(david, caseId))).toHaveCount(2);
    await expectHandedOver(caseId, prints);
  });
});

test("a version gone for good is named, and the other one is still handed over", async ({ browser }) => {
  const david = await admin(browser);
  // Each version in turn. The page version is gone only with the picture's own original, which may stand in for it.
  for (const gone of ["page", "maxed"] as const) {
    const picture = aiImage({ maxed: true });
    const kept = fingerprint(gone === "page" ? picture.maxed! : picture.page);
    const reportId = await reportMinor(browser, picture);
    for (const file of gone === "page" ? [picture.page, picture.original!] : [picture.maxed!]) lose(file);
    await obligation("PI-4", async () => {
      const caseId = await confirmMinor(david, reportId);
      const lines = fileLines(await openCase(david, caseId));
      await expect(lines).toHaveCount(2);
      const [missing, held] = gone === "page" ? [2, 1] : [1, 2];
      await expect(lines.nth(missing - 1), `the ${gone} version is named as gone`).toContainText(/gone for good/i);
      await expect(lines.nth(held - 1)).not.toContainText(/gone/i);
      const at = to.address();
      expect((await handOver(to, caseId, at, missing)).delivered, "there is nothing to send for the one that is gone").toBe(false);
      expect((await handOver(to, caseId, at, held)).delivered).toBe(true);
      expect(to.received(at)).toEqual([kept]);
    });
  }
});

test("a later report joins the item's case and adds the version it lacks, after filing too", async ({ browser }) => {
  const picture = aiImage();
  const page = fingerprint(picture.page);
  const david = await admin(browser);
  // Reported before it was maxed, then again after.
  const first = await reportMinor(browser, picture);
  max(picture);
  const maxed = fingerprint(picture.maxed!);
  const second = await reportMinor(browser, picture);
  const caseId = await confirmMinor(david, first);
  expect(keptCopies(maxed), "the first report never showed the larger one").toBe(0);
  await fileByHand(david, caseId);
  expect(await confirmMinor(david, second), "the second report joins the same case").toBe(caseId);
  await obligation("PI-5", async () => {
    expect(casesAbout(picture), "still one case").toHaveLength(1);
    await david.goto("/admin/safety");
    const heading = david.getByTestId(`safety-case-${caseId}`).getByRole("button", { name: new RegExp(`^Case ${caseId}\\b`) });
    await expect(heading, "a filed case says so without being opened").toContainText(/added after/i);
    const lines = fileLines(await openCase(david, caseId));
    await expect(lines).toHaveCount(2);
    await expect(lines.nth(0)).toContainText("File 1: Page version");
    await expect(lines.nth(1)).toContainText("File 2: Maxed version");
    await expect(lines.nth(1)).toContainText(/after the case was filed/i);
    await expectHandedOver(caseId, [page, maxed]);
  });
});

test("a later report adds the missing version to a case made before this change, and never a second copy of what it holds", async ({ browser }) => {
  // Its report predates recorded versions, so nothing says which version its one file is.
  const picture = aiImage({ maxed: true });
  const earlier = earlierCase(picture);
  const maxed = fingerprint(picture.maxed!);
  const reportId = await reportMinor(browser, picture);
  const david = await admin(browser);
  expect(await confirmMinor(david, reportId), "it joins the earlier case").toBe(earlier.caseId);
  await obligation("PI-5", async () => {
    expect(keptCopies(maxed), "the maxed version is added").toBe(1);
    expect(keptCopies(earlier.print), "the page version is not kept twice").toBe(1);
    await expect(fileLines(await openCase(david, earlier.caseId))).toHaveCount(2);
    await expectHandedOver(earlier.caseId, [earlier.print, maxed]);
  });
});

test("an Overhype never maxed, a plain meme and a photo each still make a one-file case", async ({ browser }) => {
  const david = await admin(browser);
  for (const picture of [aiImage(), overhype(), photo()]) {
    const print = fingerprint(picture.page);
    const before = evidenceFiles().length;
    const caseId = await confirmMinor(david, await reportMinor(browser, picture));
    await obligation("MNC-1", async () => {
      expect(evidenceFiles().length - before, `one file for the ${picture.kind}`).toBe(1);
      expect(keptCopies(print)).toBe(1);
      const at = to.address();
      expect((await handOver(to, caseId, at)).delivered, "it is handed over without naming a file").toBe(true);
      expect(to.received(at)).toEqual([print]);
    });
  }
});

test("a case made before this change is filed, handed over, held and deleted as it always was", async ({ browser }) => {
  const earlier = earlierCase(aiImage());
  const david = await admin(browser);
  await obligation("MNC-2", async () => {
    await expect((await openCase(david, earlier.caseId)).getByText(/^In manual handling — /)).toBeVisible();
    const at = to.address();
    expect((await handOver(to, earlier.caseId, at)).delivered).toBe(true);
    expect(to.received(at)).toEqual([earlier.print]);
    await fileByHand(david, earlier.caseId);
    keptUntilPassed(earlier.caseId);
    await hold(await openCase(david, earlier.caseId), true);
    dailyDeletion();
    expect(keptCopies(earlier.print), "held").toBe(1);
    await hold(await openCase(david, earlier.caseId), false);
    dailyDeletion();
    expect(keptCopies(earlier.print), "released, deleted").toBe(0);
    await expect((await openCase(david, earlier.caseId)).getByText(/^Evidence deleted/)).toBeVisible();
  });
});

test("two reports on one picture confirmed at the same moment make one case", async ({ browser }) => {
  const picture = aiImage({ maxed: true });
  const reports = [await reportMinor(browser, picture), await reportMinor(browser, picture)];
  const screens = [await admin(browser), await admin(browser)];
  const cards = [await openReport(screens[0]!, reports[0]!), await openReport(screens[1]!, reports[1]!)];
  // Both confirmations are under way, and neither has made a case, before either may.
  await withCasesHeld(async (waiting) => {
    await Promise.all(cards.map((card) => pressConfirm(card)));
    await expect.poll(waiting, { message: "both confirmations are waiting" }).toBeGreaterThanOrEqual(2);
  });
  for (const card of cards) await expect(card.getByText(/^Closed .*child_safety/)).toBeVisible({ timeout: 20_000 });
  await obligation("MNC-3", async () => {
    expect(casesAbout(picture), "one item, one case").toHaveLength(1);
    expect(caseOf(reports[1]!), "both reports name it").toBe(caseOf(reports[0]!));
  });
});

test("evidence cannot be opened in the app, and the one view to assess is spent once", async ({ browser }) => {
  const picture = aiImage({ maxed: true });
  const reportId = await reportMinor(browser, picture);
  const david = await admin(browser);
  await obligation("MNC-4", async () => {
    const card = await openReport(david, reportId);
    await card.getByTestId("assess-open").click();
    await card.getByTestId("assess-confirm").click();
    await expect(card.getByTestId("assessed-versions").getByRole("img"), "both versions, once").toHaveCount(2);
    const again = await openReport(david, reportId);
    await expect(again.getByText("Already viewed once.")).toBeVisible();
    await expect(again.getByTestId("assess-open")).toHaveCount(0);
    // Nor from a page opened before it was spent.
    const second = await david.request.post(`/api/admin/reports/${reportId}/assess`, { headers: { "X-CSRF-Token": await csrfToken(david) } });
    expect(second.status(), "a second view is refused").toBe(409);
    expect(await second.text(), "and shows nothing").not.toContain("data:image");
    expect(sql("SELECT count(*) || ' by ' || bool_and(u.is_admin) FROM admin_actions a JOIN users u ON u.id = a.actor_id WHERE a.action = 'report_assess_view' AND a.detail->>'reportId' = :'r';", { r: reportId }), "the one view is in the audit, with the admin who took it").toBe("1 by true");

    const caseId = await confirmMinor(david, reportId);
    const kept = sql("SELECT q.evidence_object_path FROM quarantined_overhypes q JOIN ncmec_reports n ON n.quarantine_id = q.id WHERE n.id = :'c'::bigint;", { c: caseId });
    for (const address of [`/api/storage${kept}`, `/api/storage/public-objects/${kept.replace(/^\/objects\//, "")}`, `/api/admin/reports/${reportId}/image`]) {
      const res = await david.request.get(address);
      expect(/^image\//.test(res.headers()["content-type"] ?? "") && res.ok(), "no address opens it, for an admin either").toBe(false);
    }
    const open = await openCase(david, caseId);
    await expect(open.locator("img, a[href]")).toHaveCount(0);
  });
});

test("a case from a member's report is only ever filed by hand, and a known-material match still files automatically with its one file", async ({ browser }) => {
  const picture = aiImage({ maxed: true });
  const caseId = await confirmMinor(await admin(browser), await reportMinor(browser, picture));
  const match = earlierCase(null);
  await obligation("MNC-5", async () => {
    expect(fileAutomatically(caseId), "nothing is sent").toEqual({ files: [], status: "pending" });
    expect(fileAutomatically(match.caseId), "its one file is sent").toEqual({ files: [match.print], status: "submitted" });
    const david = await admin(browser);
    const card = await openCase(david, caseId);
    await expect(card.getByText(/^In manual handling — /)).toBeVisible();
    const back = card.getByText("Resume automatic filing", { exact: true }).first().locator("..");
    await back.getByRole("textbox").fill("an acceptance test asks for it");
    await back.getByRole("button", { name: "Resume automatic filing" }).click();
    await expect(back.getByRole("alert"), "it cannot be handed to automatic filing").toContainText(/filed by hand/i);
  });
});
