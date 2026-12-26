/**
 * Acceptance tests for docs/plans/PLAN_SDLC.md (Issue #2386): what happens
 * after a release that goes wrong. Production is this machine, run by the
 * deployment controller from the app's own image. LOCKED once merged: each test
 * maps to one plan item in .agents/acceptance/sdlc.json. What they stand on is
 * sdlcProductionKit.ts.
 */
import { expect, obligation, test } from "./fixture";
import { cleanUp, SOON } from "./awsHostingKit";
import { tidy } from "./sdlcKit";
import { Production, makeFact, partsOf, takeDown, versions } from "./sdlcProductionKit";

test.afterEach(() => { takeDown(); cleanUp(); tidy(); });
const LONG = 1_500_000;
const ALL = ["api", "web", "worker"];

test("a release that starts and then fails is taken back by itself, or its harm is paused, and the next release is left alone", async () => {
  test.setTimeout(LONG);
  await obligation("PI-4", async () => {
    const site = await Production.open();
    const { history } = site;
    const [good, bad, badAgain, next] = ["a good version", "a bad one", "another bad one", "the one after"].map((m) => history.version(m)) as [string, string, string, string];
    versions(site, [{ commit: good }, { commit: bad, breaks: true }, { commit: badAgain, breaks: true }, { commit: next }]);

    // A healthy release, watched, is left alone.
    await site.serves(good);
    const fact = makeFact(site.sql);
    expect(await site.factShown(fact), "it serves").toBe(true);
    const well = await site.run(["watch", "--release", site.live!.release]);
    expect(well.status, `watched, it passes:\n${well.said}`).toBe(0);
    expect([site.live!.commit, partsOf(good), site.rings], "and nothing was done or rung").toEqual([good, ALL, []]);

    // One that starts, passes its health check and then fails is replaced by the combination before it.
    const release = await site.serves(bad);
    expect(release.wayBack, "its way back is recorded").toMatchObject({ commit: good });
    await site.breakNow();
    await site.run(["watch", "--release", release.release]);
    expect(site.live!.commit, "the version before it serves again").toBe(good);
    expect([partsOf(good), partsOf(bad)], "in every part, and nothing of the bad one runs").toEqual([ALL, []]);
    await expect.poll(() => site.factShown(fact), { ...SOON, message: "a visitor sees the fact again" }).toBe(true);
    expect(site.rings.length, "David's phone rang, though it was put right").toBeGreaterThan(0);

    // A verdict that comes late, on a release already replaced, does nothing to the one after it.
    const late = await site.serves(badAgain);
    await site.breakNow();
    const after = await site.serves(next);
    expect(after.release, "the next release is one of its own").not.toBe(late.release);
    await site.run(["watch", "--release", late.release]);
    expect([site.live!.commit, site.live!.release, partsOf(next), partsOf(badAgain)], "the next release still serves, whole").toEqual([next, after.release, ALL, []]);

    // With no way back, what does the harm is paused, and the site goes on serving.
    const oneWay = history.floor("Older code would show what a member took down.");
    versions(site, [{ commit: oneWay }]);
    const stuck = await site.serves(oneWay);
    expect(stuck.wayBack, "nothing older may follow it").toBeNull();
    site.rings.length = 0;
    const { sql } = site;
    // Its background work spoils every job there is, for as long as it runs.
    const harm = setInterval(() => {
      if (partsOf(oneWay).includes("worker")) sql("INSERT INTO async_jobs (queue, payload, status, attempts, last_error) SELECT 'picture_copies', '{}', 'failed', 8, 'spoiled by the acceptance test' FROM generate_series(1, 5);");
    }, 500);
    try { await site.run(["watch", "--release", stuck.release]); } finally { clearInterval(harm); }
    expect(site.live!.commit, "it is not taken back").toBe(oneWay);
    expect(partsOf(oneWay), "its background work is stopped, and its pages are not").toEqual(["api", "web"]);
    expect(partsOf(next), "nothing older is started").toEqual([]);
    expect(await site.factShown(fact), "a visitor still reads the fact").toBe(true);
    expect(site.rings.length, "and David's phone rang").toBeGreaterThan(0);
  });
});

test("only an approved version that keeps every promise and works with the database is ever left serving", async () => {
  test.setTimeout(LONG);
  await obligation("MNC-3", async () => {
    const site = await Production.open();
    const { history } = site;
    const [first, halfway, partial, unapproved] = ["the first", "its second migration fails", "one part of it never starts", "never approved"].map((m) => history.version(m)) as [string, string, string, string];
    const ADDS = `ALTER TABLE "facts" ADD COLUMN "acceptance_added" text;`;
    // As such mistakes are: right on staging, and wrong on what only production holds.
    const onProduction = (what: string) => `DO $$ BEGIN IF EXISTS (SELECT 1 FROM "facts" WHERE canonical_text LIKE 'parallel parked the moon %') THEN ${what} END IF; END $$;`;
    const FAILS = onProduction("RAISE EXCEPTION 'the acceptance test fails this migration';");
    versions(site, [{ commit: first }, { commit: halfway, migrations: [ADDS, FAILS] }, { commit: partial, neverStarts: "web", migrations: [ADDS] }, { commit: unapproved, migrations: [ADDS] }]);
    await site.serves(first);
    const fact = makeFact(site.sql);
    const still = async (commit: string, why: string) => {
      expect([site.live!.commit, partsOf(commit)], `${why}: the version before it serves, whole`).toEqual([commit, ALL]);
      await expect.poll(() => site.factShown(fact), { ...SOON, message: `${why}: and a visitor reads the fact` }).toBe(true);
    };

    // The second of two migrations fails. The first stays, and the version that works with it goes on serving.
    const half = await site.release(halfway);
    expect(half.status, "the release fails").not.toBe(0);
    expect(site.sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'facts' AND column_name = 'acceptance_added';"), "its first migration is applied").toBe("1");
    expect(partsOf(halfway), "nothing of it runs").toEqual([]);
    await still(first, "a migration failed");

    // One part never becomes healthy: no mixture is left.
    expect((await site.release(partial)).status, "the release fails").not.toBe(0);
    expect(partsOf(partial), "nothing of it runs").toEqual([]);
    await still(first, "one part never started");

    // Nobody approved it.
    expect((await site.release(unapproved, false)).status, "the release is refused").not.toBe(0);
    expect(partsOf(unapproved), "nothing of it runs").toEqual([]);
    await still(first, "nobody approved it");

    // Below the floor, neither the operator nor an approval brings the old version back.
    const promise = history.floor("Older code would email people who unsubscribed.");
    const breaking = history.version("its first migration breaks what serves, and its second fails");
    versions(site, [{ commit: promise, migrations: [ADDS] }, { commit: breaking, migrations: [ADDS, onProduction(`ALTER TABLE "facts" RENAME COLUMN "text" TO "acceptance_moved";`), FAILS] }]);
    await site.serves(promise);
    const back = await site.run(["operate", "rollback"]);
    expect(back.status, `the operator refuses:\n${back.said}`).not.toBe(0);
    await still(promise, "going back would break a promise");
    expect((await site.release(first)).status, "and so does a release of the old version, though approved").not.toBe(0);
    await still(promise, "an older version was approved");

    // The database no longer suits what served, and the new version never arrived: nothing incompatible is left serving.
    site.rings.length = 0;
    expect((await site.release(breaking)).status, "the release fails").not.toBe(0);
    expect(site.sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'facts' AND column_name = 'text';"), "the database has changed under what served").toBe("0");
    expect([partsOf(promise), partsOf(breaking), partsOf(first)].map((p) => p.includes("api")), "no version that cannot work with it is running").toEqual([false, false, false]);
    expect(await site.factShown(fact), "and none pretends to serve").toBe(false);
    expect(site.rings.length, "David's phone rang").toBeGreaterThan(0);
  });
});
