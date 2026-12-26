/**
 * Acceptance tests for docs/plans/PLAN_SDLC.md (Issue #2386): a damaged
 * production is brought back with its data, and nothing decided since the
 * recovery point is undone. Production is this machine, run by the deployment
 * controller from the app's own image, with its pictures on an S3 server that
 * is not AWS. LOCKED once merged: each test maps to one plan item in
 * .agents/acceptance/sdlc.json. What they stand on is sdlcProductionKit.ts.
 */
import type { Browser } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { SOON, cleanUp, makeOverhype } from "./awsHostingKit";
import { tidy } from "./sdlcKit";
import type { Account } from "./walkRemovalsKit";
import {
  Person, Production, Return, administrator, another, canSignIn, capture, deletionPass, destroyed, filed, inFlight, lastMoment, makeAccount, makeFact, openCase, picture, restart, seedAccounts, takeDown, token, versions, waitsInFlight, wouldFile,
} from "./sdlcProductionKit";

test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); takeDown(); cleanUp(); tidy(); });
const LONG = 1_800_000;
const DAY = 86_400_000;

/** One released version, and the people whose choices the recovery must keep. Each has one public Overhype. */
async function cast(browser: Browser) {
  const site = await Production.open();
  const version = site.history.version("the version that serves");
  versions(site, [{ commit: version }]);
  await site.serves(version);
  const { sql } = site;
  seedAccounts(site.live!.database);
  const fact = makeFact(sql);
  const maker = makeAccount(sql, "legendary");
  const who = await Person.signedIn(browser, site.live!.url, maker);
  const slug = await makeOverhype(who.page, fact);
  const member = (): { who: Account; slug: string } => { const m = makeAccount(sql, "legendary"); return { who: m, slug: another(sql, slug, m) }; };
  const people = { deleter: member(), hider: member(), held: member(), removed: member(), suspended: member(), ended: member(), keeper: member(), leaver: member(), payer: member(), author: { who: maker, slug } };
  sql("INSERT INTO membership_entitlements (user_id, source_type, lifecycle_status, granted_by_admin_label, grant_reason, source_state_as_of) VALUES (:'id', 'admin_grant', 'active', 'acceptance', 'acceptance', 1);", { id: people.ended.who.id });
  // The product's own answer, before anything has happened.
  const owner = administrator(sql);
  site.tell({ HOSTING_OWNER_EMAIL: owner.email });
  const as = (whom: Account) => Person.signedIn(browser, site.live!.url, whom);
  const seen = async (which: { slug: string }) => (await site.status(picture(which.slug))) === 200;
  for (const [name, p] of Object.entries(people)) expect(await seen(p), `${name}'s picture is everyone's to see`).toBe(true);
  // Two asked for their accounts to go; one will change their mind.
  const leaving = (id: string, at: Date) => sql("INSERT INTO account_deletion_requests (user_id, requested_at, purge_after, requested_by, stage) VALUES (:'id', now(), :'at', 'self', 'notified');", { id, at: at.toISOString() });
  return { site, version, fact, people, owner, as, seen, leaving, base: () => site.live!.url };
}
type Cast = Awaited<ReturnType<typeof cast>>;
const place = (c: Cast, slug: string, cause: "report" | "child_safety") =>
  c.site.sql("INSERT INTO content_restrictions (target_kind, target_key, cause) SELECT 'overhype', id::text, :'cause' FROM overhypes WHERE permalink_slug = :'slug';", { slug, cause });
const inviteTo = async (admin: Person, address: string): Promise<string> => {
  const { results } = (await admin.does("POST", "/api/admin/invites", { people: [{ email: address, firstName: "Sam", lastName: "Sample" }] })) as { results: Array<{ outcome: string }> };
  return results[0]!.outcome;
};
const block = (c: Cast, address: string) => c.site.sql("INSERT INTO email_suppressions (address_normalized, reason) VALUES (:'address', 'invite_block');", { address });
/** Whether they have what only a paying member has: making their own Overhype private, and here public again. */
const hasPaidAccess = async (c: Cast, of: { who: Account; slug: string }): Promise<boolean> => {
  const p = await c.as(of.who);
  const r = await p.ask("PATCH", `/api/overhypes/${of.slug}/visibility`, { isPublic: false });
  if (r.status === 200) await p.does("PATCH", `/api/overhypes/${of.slug}/visibility`, { isPublic: true });
  else expect(r, "refused for want of a membership, and nothing else").toMatchObject({ status: 403, body: { code: "private_not_allowed" } });
  return r.status === 200;
};
const accountThere = (c: Cast, who: Account) => c.site.sql("SELECT count(*) FROM users WHERE id = :'id';", { id: who.id }) === "1";
const endedByAdmin = (c: Cast, who: Account) => c.site.sql(`UPDATE membership_entitlements SET lifecycle_status = 'revoked', revoked_by_admin_label = 'acceptance', revoked_reason = 'acceptance', revoked_at = now(), updated_at = now() WHERE user_id = :'id' AND source_type = 'admin_grant';
  UPDATE users SET membership_tier = 'registered', legendary_since = NULL WHERE id = :'id';`, { id: who.id });
const packsOf = (c: Cast, who: Account) => c.site.sql("SELECT count(*) FROM credit_ledger WHERE user_id = :'id' AND kind = 'pack_grant';", { id: who.id });
interface Email { to: string; send: () => Promise<void> }
/** An email that waits in the queue, an hour ahead so that nothing sends it before the test does. `send` has the app send it now. */
const queuedEmail = (c: Cast): Email => {
  const to = `queued-${token()}@example.test`;
  const id = c.site.sql("INSERT INTO async_jobs (queue, payload, status, next_attempt_at) VALUES ('email', jsonb_build_object('to', :'to', 'subject', 'Acceptance', 'text', 'Acceptance', 'html', '<p>Acceptance</p>'), 'pending', now() + interval '1 hour') RETURNING id;", { to });
  return { to, send: async () => {
    c.site.sql("UPDATE async_jobs SET next_attempt_at = now() WHERE id = :'id'::int;", { id });
    await expect.poll(() => arrivals(c, to), { timeout: 60_000, message: "the app sends the email" }).toBe(1);
    await expect.poll(() => c.site.sql("SELECT status FROM async_jobs WHERE id = :'id'::int;", { id }), { ...SOON, message: "and records that it did" }).toBe("done");
  } };
};
/** How many times an address was written to, counted where the mail arrives. */
const arrivals = (c: Cast, to: string): number => c.site.mail.filter((m) => m === to).length;
/** Longer than two of the queue's slowest rounds: whatever is going to be sent has been. */
const queueWorked = () => new Promise((r) => setTimeout(r, 15_000));
/** Whatever a restored queue would do in time, it does now. */
const hurry = (c: Cast) => c.site.sql("UPDATE async_jobs SET next_attempt_at = now() WHERE status = 'pending';");

test("every later decision holds when production is brought back with its damaged database unreadable", async ({ browser }) => {
  test.setTimeout(LONG);
  await obligation("PI-5", async () => {
    const c = await cast(browser);
    const { site, people, as } = c;
    c.leaving(people.keeper.who.id, new Date(Date.now() + 2 * DAY));
    c.leaving(people.leaver.who.id, new Date(Date.now() + 2 * DAY));
    const [reported, waiting] = [await openCase(site.live!, site.appSettings), await openCase(site.live!, site.appSettings)];
    const [email, owed] = [queuedEmail(c), queuedEmail(c)];
    const blocked = `blocked-${token()}@example.test`;

    // One decision is being made while the recovery point is taken.
    const hiding = inFlight(site, `UPDATE overhypes SET is_public = false WHERE permalink_slug = '${people.hider.slug}';`);
    await waitsInFlight(site);
    const point = await capture(site);
    await hiding.finish();

    // And these after it.
    const since = new Date().toISOString();
    const admin = await as(c.owner);
    await (await as(people.deleter.who)).does("DELETE", `/api/overhypes/${people.deleter.slug}`);
    place(c, people.held.slug, "report");
    await admin.does("POST", `/api/admin/users/${people.suspended.who.id}/suspend`, { reason: "acceptance" });
    endedByAdmin(c, people.ended.who);
    block(c, blocked);
    await (await as(people.keeper.who)).does("POST", "/api/users/me/deletion/cancel");
    filed(site.sql, reported);
    await email.send();
    expect([await inviteTo(admin, `free-${token()}@example.test`), await inviteTo(admin, blocked)], "an address is invited, and a blocked one is not").toEqual(["sent", "blocked"]);
    // Stripe took a payment it could not tell the site of.
    const paid = { STRIPE_FAKE_PAYMENTS: JSON.stringify([{ session: `cs_fake_${token()}`, user: people.payer.who.id, packs: 1 }]) };
    site.tell(paid);

    // The database is lost. Its last moment is in AWS's own backup, and the site was already closed.
    const last = lastMoment(site);
    destroyed(site);
    site.rings.length = 0;
    const back = new Return(site, point, { since, reached: [] }, { HOSTING_LAST_MOMENT: last.name });
    await back.stoppedWhile("restoring");
    expect(await site.factShown(c.fact), "half restored, it serves nobody").toBe(false);
    await back.begin();
    expect(await site.factShown(c.fact), "restored and not approved, it serves nobody").toBe(false);
    expect((await back.switch(false)).status, "without David's approval it is not switched").not.toBe(0);
    expect(await site.factShown(c.fact), "and still serves nobody").toBe(false);
    const switched = await back.switch();
    expect(switched.status, `approved, it is:\n${switched.said}`).toBe(0);
    expect(back.state).toBe("live");
    await expect.poll(() => site.factShown(c.fact), { ...SOON, message: "the site is back" }).toBe(true);

    const holds = async (when: string) => {
      expect(await c.seen(people.deleter), `the deleted picture stays deleted, ${when}`).toBe(false);
      expect(await c.seen(people.hider), `the one made private while the copy was taken is private, ${when}`).toBe(false);
      expect(await c.seen(people.held), `the held one is held, ${when}`).toBe(false);
      expect(await c.seen(people.author), `the one nobody touched is shown, ${when}`).toBe(true);
      expect(await canSignIn(browser, c.base(), people.suspended.who), `the suspended account cannot sign in, ${when}`).toBe(false);
      expect(await hasPaidAccess(c, people.ended), `the ended membership is ended, ${when}`).toBe(false);
      expect(await inviteTo(await as(c.owner), blocked), `the blocked address is not invited, ${when}`).toBe("blocked");
      expect(accountThere(c, people.keeper.who), `the account kept is kept, ${when}`).toBe(true);
      expect(packsOf(c, people.payer.who), `the payment counts once, ${when}`).toBe("1");
    };
    await holds("on return");
    expect((await (await as(people.hider.who)).page.request.get(picture(people.hider.slug))).status(), "its owner still sees the private one").toBe(200);

    // Nothing is sent, filed, charged or destroyed a second time, and what was still owed is done.
    hurry(c);
    await expect.poll(() => arrivals(c, owed.to), { timeout: 60_000, message: "the email still owed is sent" }).toBe(1);
    const files = await wouldFile(site.live!, site.appSettings);
    expect(files, "the case already reported is not reported again; the one still waiting is").toEqual([waiting]);
    site.sql("DELETE FROM async_jobs WHERE queue LIKE 'ncmec%';");
    site.sql("UPDATE account_deletion_requests SET purge_after = now() - interval '1 minute' WHERE cancelled_at IS NULL;");
    await deletionPass(site.live!, site.appSettings);
    expect([accountThere(c, people.keeper.who), accountThere(c, people.leaver.who)], "the account asked to go goes; the one that changed its mind stays").toEqual([true, false]);
    await back.again();
    restart(c.version);
    await expect.poll(() => site.factShown(c.fact), { timeout: 120_000, message: "restarted, it serves" }).toBe(true);
    await holds("after a second comparison and a restart");
    hurry(c);
    await queueWorked();
    expect([arrivals(c, email.to), arrivals(c, owed.to), arrivals(c, blocked)], "neither email is sent twice, and the blocked address never").toEqual([1, 1, 0]);

    // It is really back: a member changes something, and the next recovery point completes.
    const author = await as(people.author.who);
    await author.does("PATCH", `/api/overhypes/${people.author.slug}/visibility`, { isPublic: false });
    expect(await c.seen(people.author), "a new choice is kept").toBe(false);
    await capture(site);
  });
});

test("a choice the fault overwrote is withheld until everyone who may lift it has, and a permanent one never comes back", async ({ browser }) => {
  test.setTimeout(LONG);
  await obligation("PI-5", async () => {
    const c = await cast(browser);
    const { site, people, as } = c;
    place(c, people.removed.slug, "child_safety");
    const point = await capture(site);
    const since = new Date().toISOString();
    // Decisions of the members and of an admin, and then the fault writes over every one of them.
    const admin = await as(c.owner);
    await (await as(people.hider.who)).does("PATCH", `/api/overhypes/${people.hider.slug}/visibility`, { isPublic: false });
    place(c, people.held.slug, "report");
    await admin.does("POST", `/api/admin/users/${people.suspended.who.id}/suspend`, { reason: "acceptance" });
    endedByAdmin(c, people.ended.who);
    site.sql(`UPDATE overhypes SET is_public = true;
      DELETE FROM content_restrictions;
      UPDATE users SET suspended_at = NULL, suspended_reason = NULL, suspended_by = NULL;
      UPDATE users SET membership_tier = 'legendary', legendary_since = now() WHERE id = '${people.ended.who.id}';
      UPDATE membership_entitlements SET lifecycle_status = 'active', revoked_by_admin_label = NULL, revoked_reason = NULL, revoked_at = NULL WHERE user_id = '${people.ended.who.id}';`);
    for (const p of [people.hider, people.held]) expect(await c.seen(p), "both copies now agree, and are wrong").toBe(true);

    const hit = [people.hider, people.held, people.removed].map((p) => ({ permission: "show" as const, account: p.who.id }));
    const back = new Return(site, point, { since, reached: [...hit, { permission: "sign-in", account: people.suspended.who.id }, { permission: "use", account: people.ended.who.id }] }, {});
    await back.begin();
    const switched = await back.switch();
    expect(switched.status, `approved, it is switched:\n${switched.said}`).toBe(0);
    await expect.poll(() => site.factShown(c.fact), { ...SOON, message: "the site is back" }).toBe(true);

    const three = { hider: people.hider, held: people.held, removed: people.removed };
    const shown = async () => Object.fromEntries(await Promise.all(Object.entries(three).map(async ([k, p]) => [k, await c.seen(p)] as const)));
    expect(await shown(), "none of the three is shown on the word of two copies that agree").toEqual({ hider: false, held: false, removed: false });
    expect(await c.seen(people.author), "a picture the damage could not reach is").toBe(true);
    expect(await canSignIn(browser, c.base(), people.suspended.who), "the right password alone does not lift what may have been a suspension").toBe(false);
    expect(await hasPaidAccess(c, people.ended), "a membership an admin may have ended is not given back").toBe(false);

    // Each owner proves who they are and chooses again. A moderator's hold is not theirs to lift.
    for (const p of Object.values(three)) { const o = await as(p.who); await o.ask("PATCH", `/api/overhypes/${p.slug}/visibility`, { isPublic: true }); }
    expect(await shown(), "the owners' choices alone show none, where a hold may have been lost").toEqual({ hider: false, held: false, removed: false });
    // Then a moderator lifts every restriction the product lets them lift.
    const moderator = await as(c.owner);
    for (const p of Object.values(three)) {
      const holds = site.sql("SELECT r.id FROM content_restrictions r JOIN overhypes o ON o.id::text = r.target_key AND r.target_kind = 'overhype' WHERE o.permalink_slug = :'slug' AND r.lifted_at IS NULL;", { slug: p.slug }).split("\n").filter(Boolean);
      for (const id of holds) await moderator.ask("POST", `/api/admin/restrictions/${id}/lift`, { reason: "Looked at after the recovery." });
    }
    expect(await shown(), "owner and moderator together show theirs, and never what was removed for a child's safety").toEqual({ hider: true, held: true, removed: false });
    // An admin decides on the account, which its own password could not.
    await moderator.does("POST", `/api/admin/users/${people.suspended.who.id}/unsuspend`);
    expect(await canSignIn(browser, c.base(), people.suspended.who), "with an admin's decision, the right password signs them in").toBe(true);
  });
});

test("with only an older copy left, what it cannot prove stays withheld, whatever David approves", async ({ browser }) => {
  test.setTimeout(LONG);
  await obligation("PI-5", async () => {
    const c = await cast(browser);
    const { site, people, as } = c;
    c.leaving(people.keeper.who.id, new Date(Date.now() + DAY));
    const reported = await openCase(site.live!, site.appSettings);
    const email = queuedEmail(c);
    const blocked = `blocked-${token()}@example.test`;
    const point = await capture(site);
    const since = new Date().toISOString();
    // None of this is in any copy that is left.
    await (await as(people.hider.who)).does("PATCH", `/api/overhypes/${people.hider.slug}/visibility`, { isPublic: false });
    await (await as(people.keeper.who)).does("POST", "/api/users/me/deletion/cancel");
    await (await as(c.owner)).does("POST", `/api/admin/users/${people.suspended.who.id}/suspend`, { reason: "acceptance" });
    block(c, blocked);
    filed(site.sql, reported);
    await email.send();
    destroyed(site);

    site.rings.length = 0;
    const back = new Return(site, point, { since, reached: (["show", "sign-in", "send", "use", "destroy"] as const).map((permission) => ({ permission })) }, {});
    await back.begin();
    const switched = await back.switch();
    expect(switched.status, `David approves it:\n${switched.said}`).toBe(0);
    expect(site.rings.length, "he was told of what cannot wait: a report that may have been filed").toBeGreaterThan(0);

    const withheld = async (when: string) => {
      await expect.poll(() => site.factShown(c.fact), { timeout: 120_000, message: `facts can be read, ${when}` }).toBe(true);
      for (const [name, p] of Object.entries(people)) expect(await c.seen(p), `${name}'s picture is not shown, ${when}`).toBe(false);
      for (const p of [people.suspended, people.author]) expect(await canSignIn(browser, c.base(), p.who), `a password alone signs nobody in, ${when}`).toBe(false);
      hurry(c);
      expect(await wouldFile(site.live!, site.appSettings), `the case that may have been filed is not filed by itself, ${when}`).toEqual([]);
      // The day the deletion was promised for has passed.
      site.sql("UPDATE account_deletion_requests SET purge_after = now() - interval '1 minute' WHERE user_id = :'id' AND cancelled_at IS NULL;", { id: people.keeper.who.id });
      site.rings.length = 0;
      await deletionPass(site.live!, site.appSettings);
      expect(accountThere(c, people.keeper.who), `the deletion that may have been cancelled is not carried out, ${when}`).toBe(true);
      if (when === "on return") expect(site.rings.length, "and David is told that its day has passed").toBeGreaterThan(0);
      await queueWorked();
      expect([arrivals(c, email.to), arrivals(c, blocked)], `the email that may have been sent is not sent again, nor the address that may be blocked written to, ${when}`).toEqual([1, 0]);
    };
    await withheld("on return");
    // David's own way in was given back by the recovery, and by nothing else.
    const david = await as(c.owner);
    expect(await inviteTo(david, blocked), "no invitation goes to an address whose block may be lost").not.toBe("sent");
    expect(await inviteTo(david, `never-seen-${token()}@example.test`), "nor to any other, as none can be told apart").not.toBe("sent");
    restart(c.version);
    await withheld("after a restart");
    await capture(site);
    await withheld("after the next recovery point");
  });
});
