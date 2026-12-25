/**
 * Acceptance tests for docs/plans/PLAN_AWS_HOSTING.md (Issue #2386): the
 * deployment controller, run as its workflows run it, with this machine in
 * place of AWS and a stand-in in place of GitHub. LOCKED once merged: each
 * test maps to one plan item in .agents/acceptance/aws-hosting.json. What they
 * stand on is awsHostingKit.ts.
 */
import { expect, obligation, test } from "./fixture";
import {
  type Approval, Controller, JOURNEY_MS, REVIEWER, S3, cleanUp, commitId, databaseExists, dropAfterwards, gitHub, imagesFor, merge, pullRequest, seedAccounts, siteSettings, sqlOnDatabase, visitorJourney,
} from "./awsHostingKit";
import { makeAccount, makeFact } from "./walkRemovalsKit";

test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); cleanUp(); });

const answers = (url: string) => fetch(url).then((r) => r.ok, () => false);

test("a label makes a working test site, its removal leaves nothing, and a merge goes to staging", async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  await obligation("PI-1", async () => {
    const [labelled, merged] = [commitId(), commitId()];
    const images = imagesFor([labelled, merged]);
    const s3 = await S3.open();
    const controller = new Controller({ ...siteSettings(s3), HOSTING_IMAGE_REPOSITORY: images.repository });

    // A branch of someone else's repository gets none, whoever labels it.
    await controller.event("pull_request", pullRequest("labeled", 40, labelled, "someone-else/fork"));
    expect(controller.site("pr-40"), "no site for a fork").toBeNull();
    expect(images.running(labelled), "and nothing of it runs").toBe(0);

    await controller.event("pull_request", pullRequest("labeled", 41, labelled));
    const site = controller.site("pr-41")!;
    expect(site, "the label makes a site").not.toBeNull();
    dropAfterwards(site.database);
    expect(site).toMatchObject({ host: "pr-41.overhype.me", commit: labelled });
    expect(images.running(labelled), "from that pull request's image").toBeGreaterThan(0);
    const sql = sqlOnDatabase(site.database);
    seedAccounts(site.database);
    await visitorJourney(browser, { base: site.url }, makeFact(sql), makeAccount(sql, "free"));
    expect(site.prefix, "it keeps its pictures under a prefix of its own").not.toBe("");
    expect(s3.keys(site.bucket, site.prefix), "where the journey's pictures are").not.toHaveLength(0);

    await controller.event("pull_request", pullRequest("unlabeled", 41, labelled));
    expect(controller.site("pr-41"), "without the label there is no site").toBeNull();
    expect(await answers(site.url), "its address answers nobody").toBe(false);
    expect(images.running(labelled), "nothing of it runs").toBe(0);
    expect(databaseExists(site.database), "its database is gone").toBe(false);
    expect(s3.keys(site.bucket, site.prefix), "and so are its pictures").toEqual([]);

    await controller.event("push", merge(merged));
    const staging = controller.site("staging")!;
    expect(staging, "a merge goes to staging").not.toBeNull();
    dropAfterwards(staging.database);
    expect(staging).toMatchObject({ host: "staging.overhype.me", commit: merged });
    expect(images.running(merged), "from the merge's own image").toBeGreaterThan(0);
    expect(await answers(`${staging.url}/api/healthz`), "and it serves").toBe(true);
  });
});

test("production is released only on what its reviewer approved", async () => {
  await obligation("MNC-3", async () => {
    const [approved, other] = [commitId(), commitId()];
    const controller = new Controller({ HOSTING_PROVIDER: "record" });
    // Both have been on staging, so approval is all that tells them apart.
    for (const commit of [other, approved]) await controller.event("push", merge(commit));
    // Whoever asks may say they are the reviewer. It is GitHub that knows.
    const ask = async (run: number, commit: string, approvals: Approval[], ranOn = commit) =>
      controller.release(run, commit, { GITHUB_API_URL: await gitHub({ id: run, commit: ranOn, approvals }), GITHUB_TOKEN: "the-requester", GITHUB_ACTOR: REVIEWER, GITHUB_TRIGGERING_ACTOR: REVIEWER });
    const yes: Approval = { state: "approved", by: REVIEWER, environment: "production" };
    const refusals: Array<[string, Approval[], string?]> = [
      ["nobody has reviewed it", []],
      ["the reviewer refused it", [{ ...yes, state: "rejected" }]],
      ["someone else approved it", [{ ...yes, by: "the-requester" }]],
      ["staging was approved, not production", [{ ...yes, environment: "staging" }]],
      ["another commit was approved", [yes], other],
    ];
    for (const [i, [why, approvals, ranOn]] of refusals.entries()) {
      const r = await ask(100 + i, approved, approvals, ranOn);
      expect(r.status, `refused when ${why}: ${r.said}`).not.toBe(0);
      expect(r.said, `it says approval is missing when ${why}`).toMatch(/approv/i);
      expect(controller.site("production"), `nothing is released when ${why}`).toBeNull();
    }
    const r = await ask(200, approved, [yes]);
    expect(r.status, `released when the reviewer approved it: ${r.said}`).toBe(0);
    expect(controller.site("production"), "that commit is production").toMatchObject({ commit: approved });
  });
});
