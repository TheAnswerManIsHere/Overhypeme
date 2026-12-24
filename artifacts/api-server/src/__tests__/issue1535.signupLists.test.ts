/**
 * @purpose Issue #1535 (plan docs/plans/PLAN_SIGNUP_PER_LIST_CONSENT.md): sign-up answers each mailing list on its own. Proves, through the real app stack and the database, that mixed per-list answers survive draft save, reload and completion as each list's choice and `signup` record; that every box starts from the country default; that an older single-box draft or autosave answers every list and never erases a saved answer; that an old screen's completion, a missing, extra or non-boolean answer and a stale wording version are refused with nothing written and the draft kept; that a choice a complaint made first stands while the sign-up record is still complete; that the historical repair (migration 0216 and the application's copy) files each legacy answer per list, leaves unrecorded members and current choices alone, is a no-op on re-run, runs before the admin counts, and records nothing twice under concurrency; and that per-list sign-up counts ignore later changes.
 * @subsystem accounts-auth
 */
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { db } from "@workspace/db";
import { EMAIL_LIST_TOPICS, emailListChoiceHistoryTable, emailListChoicesTable, usersTable } from "@workspace/db/schema";
import { and, asc, eq, like, sql } from "drizzle-orm";
import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { requiredLegalVersions } from "../lib/legalAcceptance.js";
import { readChoices, repairSignupRecords, setChoice, suppressAddress } from "../lib/emailChoices.js";
import { readEmailCounts, type EmailCounts } from "../lib/emailCounts.js";
import { LIST_WORDING_VERSION } from "../routes/onboarding.js";
import emailChoicesRouter from "../routes/emailChoices.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const P = `t-i1535-${randomUUID().slice(0, 8)}-`;
const TOPICS = ["fact_of_the_day", "product_news"] as const;

function adultParts() {
  return { dobYear: String(new Date().getUTCFullYear() - 30), dobMonth: "1", dobDay: "1" };
}

const COMPLETE = (listChoices: unknown, extra: Record<string, unknown> = {}) => ({
  displayName: "Raena Franklin", pronouns: "she/her", ...adultParts(),
  listChoices, listWordingVersion: LIST_WORDING_VERSION,
  captchaToken: "dev-bypass", legalAcceptance: requiredLegalVersions(), ...extra,
});

async function newAccount(opts: { draft?: unknown } = {}): Promise<{ id: string; email: string }> {
  const id = `${P}${randomUUID()}`;
  const email = `${id}@test.local`;
  await db.insert(usersTable).values({ id, email, firstName: "Raena", emailVerifiedAt: new Date(), onboardingDraft: opts.draft ?? null });
  return { id, email };
}

/** An account the previous release onboarded: the single answer on the account, and whatever rows it wrote. */
async function legacyMember(method: "ticked" | "default_checked" | "declined" | null, rows: "both" | "none" = "both"): Promise<{ id: string; email: string }> {
  const id = `${P}${randomUUID()}`;
  const email = `${id}@test.local`;
  const at = new Date("2026-11-20T00:00:00Z");
  await db.insert(usersTable).values({
    id, email, emailVerifiedAt: at, dateOfBirth: "1990-01-01", onboardingCompletedAt: at,
    marketingConsentAt: method ? at : null, marketingConsentMethod: method, marketingConsentWordingVersion: method ? "marketing-2026-11-01" : null,
  });
  if (rows === "both") {
    // What the previous release's writeSignupChoices wrote: choices and method-less `signup` history.
    const on = method === "ticked" || method === "default_checked";
    await db.insert(emailListChoicesTable).values(TOPICS.map((topic) => ({ userId: id, topic, subscribed: on, source: "signup", changedAt: at })));
    await db.insert(emailListChoiceHistoryTable).values(TOPICS.map((topic) => ({ userId: id, topic, subscribed: on, source: "signup", wordingVersion: "marketing-2026-11-01", createdAt: at })));
  }
  return { id, email };
}

async function bearer(userId: string): Promise<string> {
  const data: SessionData = { user: { id: userId } as unknown as SessionData["user"], access_token: "t" };
  return createSession(data, userId);
}

async function signupRecords(userId: string) {
  const rows = await db.select().from(emailListChoiceHistoryTable)
    .where(and(eq(emailListChoiceHistoryTable.userId, userId), eq(emailListChoiceHistoryTable.source, "signup")))
    .orderBy(asc(emailListChoiceHistoryTable.topic));
  return rows.map((r) => ({ topic: r.topic, subscribed: r.subscribed, method: r.signupMethod, wording: r.wordingVersion }));
}

async function account(userId: string) {
  const [r] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
  return r!;
}

const migrationRepair = (() => {
  const sqlText = readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../lib/db/migrations/0216_signup_consent_per_list.sql"),
    "utf8",
  );
  return sqlText.slice(sqlText.indexOf("WITH filled AS"), sqlText.indexOf("-- End of the historical repair."));
})();

async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.id, `${P}%`));
}
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("issue1535.signupLists", () => {
before(cleanup);
after(cleanup);

describe("the one list registry", () => {
  it("the shared list copy Profile and set-up read names exactly the server's lists, in its order", () => {
    const copy = readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../overhype-me/src/lib/emailLists.ts"),
      "utf8",
    );
    const listed = [...copy.slice(copy.indexOf("EMAIL_LISTS")).matchAll(/topic: "([a-z_]+)"/g)].map((m) => m[1]);
    assert.deepEqual(listed, [...EMAIL_LIST_TOPICS]);
  });
});

describe("the set-up screen's lists", () => {
  it("mixed answers survive draft save, reload and completion, each list's own", async () => {
    const { id } = await newAccount();
    const sid = await bearer(id);
    const app = createApp();
    const put = await request(app).put("/api/users/me/onboarding/draft").set("authorization", `Bearer ${sid}`).set("cf-ipcountry", "US")
      .send({ pronouns: "she/her", listChoices: { fact_of_the_day: true, product_news: false } });
    assert.equal(put.status, 200);
    const got = await request(app).get("/api/auth/onboarding").set("authorization", `Bearer ${sid}`).set("cf-ipcountry", "US");
    assert.deepEqual(got.body.lists, [{ topic: "fact_of_the_day", checked: true }, { topic: "product_news", checked: false }], "the draft beats the US default");
    const done = await request(app).post("/api/users/me/onboarding").set("authorization", `Bearer ${sid}`).set("cf-ipcountry", "US")
      .send(COMPLETE({ fact_of_the_day: true, product_news: false }));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(await readChoices(db, id), { fact_of_the_day: true, product_news: false });
    assert.deepEqual(await signupRecords(id), [
      { topic: "fact_of_the_day", subscribed: true, method: "default_checked", wording: LIST_WORDING_VERSION },
      { topic: "product_news", subscribed: false, method: "declined", wording: LIST_WORDING_VERSION },
    ]);
    const a = await account(id);
    assert.equal(a.marketingConsentMethod, null, "the single-answer columns are not written");
    assert.equal(a.marketingConsentAt, null);
  });

  it("outside the US every box starts off, and a box ticked there is recorded as ticked", async () => {
    const { id } = await newAccount();
    const sid = await bearer(id);
    for (const country of ["GB", undefined]) {
      const req = request(createApp()).get("/api/auth/onboarding").set("authorization", `Bearer ${sid}`);
      const got = await (country ? req.set("cf-ipcountry", country) : req);
      assert.deepEqual(got.body.lists, [{ topic: "fact_of_the_day", checked: false }, { topic: "product_news", checked: false }], String(country));
    }
    await request(createApp()).post("/api/users/me/onboarding").set("authorization", `Bearer ${sid}`).set("cf-ipcountry", "GB")
      .send(COMPLETE({ fact_of_the_day: false, product_news: true }));
    assert.deepEqual((await signupRecords(id)).map((r) => r.method), ["declined", "ticked"]);
  });

  it("an older single-box draft opens with its answer on every list and completes under the current wording", async () => {
    const { id } = await newAccount({ draft: { pronouns: "she/her", marketingOptIn: false } });
    const sid = await bearer(id);
    const got = await request(createApp()).get("/api/auth/onboarding").set("authorization", `Bearer ${sid}`).set("cf-ipcountry", "US");
    assert.deepEqual(got.body.lists, [{ topic: "fact_of_the_day", checked: false }, { topic: "product_news", checked: false }]);
    assert.deepEqual(got.body.draft, { pronouns: "she/her", listChoices: { fact_of_the_day: false, product_news: false } });
    const done = await request(createApp()).post("/api/users/me/onboarding").set("authorization", `Bearer ${sid}`).set("cf-ipcountry", "US")
      .send(COMPLETE({ fact_of_the_day: false, product_news: false }));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.ok((await signupRecords(id)).every((r) => r.wording === LIST_WORDING_VERSION && r.method === "declined"));
  });

  it("an old tab never loses a saved decline: autosave, refused completion, then the new screen still declines", async () => {
    const { id } = await newAccount({ draft: { marketingOptIn: false } });
    const sid = await bearer(id);
    const app = createApp();
    // The old screen autosaves its single box beside another field.
    const autosave = await request(app).put("/api/users/me/onboarding/draft").set("authorization", `Bearer ${sid}`).set("cf-ipcountry", "US")
      .send({ displayName: "Raena", marketingOptIn: false });
    assert.equal(autosave.status, 200);
    // Its completion is refused, and nothing is recorded.
    const old = await request(app).post("/api/users/me/onboarding").set("authorization", `Bearer ${sid}`).set("cf-ipcountry", "US")
      .send({ displayName: "Raena Franklin", pronouns: "she/her", ...adultParts(), marketingOptIn: false, captchaToken: "dev-bypass", legalAcceptance: requiredLegalVersions() });
    assert.equal(old.status, 400);
    assert.equal(old.body.code, "ONBOARDING_RELOAD");
    assert.equal((await account(id)).onboardingCompletedAt, null);
    assert.equal((await signupRecords(id)).length, 0);
    // The reloaded screen starts every box declined, not from the US default.
    const got = await request(app).get("/api/auth/onboarding").set("authorization", `Bearer ${sid}`).set("cf-ipcountry", "US");
    assert.deepEqual(got.body.lists, [{ topic: "fact_of_the_day", checked: false }, { topic: "product_news", checked: false }]);
    assert.equal(got.body.draft.displayName, "Raena");
  });

  it("a missing, extra or non-boolean answer, or a stale wording version, is refused with nothing written and the draft kept", async () => {
    const cases: [string, Record<string, unknown>, string | null][] = [
      ["missing list", COMPLETE({ fact_of_the_day: true }), "listChoices"],
      ["extra list", COMPLETE({ fact_of_the_day: true, product_news: true, weekly_digest: true }), "listChoices"],
      ["non-boolean", COMPLETE({ fact_of_the_day: "yes", product_news: true }), "listChoices"],
      ["not a map", COMPLETE([true, true]), "listChoices"],
      ["stale wording", COMPLETE({ fact_of_the_day: true, product_news: true }, { listWordingVersion: "marketing-2026-11-01" }), null],
    ];
    for (const [name, body, field] of cases) {
      const { id } = await newAccount({ draft: { pronouns: "she/her" } });
      const res = await request(createApp()).post("/api/users/me/onboarding").set("authorization", `Bearer ${await bearer(id)}`).send(body);
      assert.equal(res.status, 400, name);
      if (field) assert.equal(res.body.field, field, name);
      else assert.equal(res.body.code, "ONBOARDING_RELOAD", name);
      const a = await account(id);
      assert.equal(a.onboardingCompletedAt, null, name);
      assert.deepEqual(a.onboardingDraft, { pronouns: "she/her" }, `${name}: the draft is kept`);
      assert.equal((await signupRecords(id)).length, 0, name);
    }
  });

  it("a complaint before completion keeps its off choice, and every list still gets its sign-up record", async () => {
    const { id, email } = await newAccount();
    await db.transaction(async (tx) => {
      await suppressAddress(tx, email.toLowerCase(), "complaint");
      for (const topic of TOPICS) await setChoice(tx, id, topic, false, "complaint");
    });
    const done = await request(createApp()).post("/api/users/me/onboarding").set("authorization", `Bearer ${await bearer(id)}`).set("cf-ipcountry", "GB")
      .send(COMPLETE({ fact_of_the_day: true, product_news: true }));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(await readChoices(db, id), { fact_of_the_day: false, product_news: false }, "the complaint's turn-off stands");
    assert.deepEqual(await signupRecords(id), [
      { topic: "fact_of_the_day", subscribed: true, method: "ticked", wording: LIST_WORDING_VERSION },
      { topic: "product_news", subscribed: true, method: "ticked", wording: LIST_WORDING_VERSION },
    ]);
  });
});

describe("the historical repair", () => {
  it("the migration's statement files each legacy answer per list, leaves the rest alone, and matches the application's", async () => {
    const filled = await legacyMember("ticked");
    // A complaint made the choice rows first, so the previous release wrote no sign-up history.
    const missing = await legacyMember("declined", "none");
    await db.insert(emailListChoicesTable).values(TOPICS.map((topic) => ({ userId: missing.id, topic, subscribed: false, source: "complaint" })));
    const unrecorded = await legacyMember(null);
    const agreed = [await legacyMember("ticked", "none"), await legacyMember("default_checked", "none")];

    await db.execute(sql.raw(migrationRepair));
    for (const m of agreed) assert.deepEqual((await signupRecords(m.id)).map((r) => r.subscribed), [true, true], "a box left ticked is a yes");
    assert.deepEqual((await signupRecords(filled.id)).map((r) => [r.method, r.subscribed]), [["ticked", true], ["ticked", true]]);
    assert.deepEqual(await signupRecords(missing.id), TOPICS.map((topic) => ({ topic, subscribed: false, method: "declined", wording: "marketing-2026-11-01" })));
    assert.deepEqual((await signupRecords(unrecorded.id)).map((r) => r.method), [null, null], "an unrecorded answer is never made a decline");
    const choices = await db.select().from(emailListChoicesTable).where(eq(emailListChoicesTable.userId, missing.id));
    assert.ok(choices.every((c) => c.source === "complaint" && !c.subscribed), "current choices are never touched");

    const before = await db.select({ n: sql<number>`count(*)::int` }).from(emailListChoiceHistoryTable).where(like(emailListChoiceHistoryTable.userId, `${P}%`));
    await db.execute(sql.raw(migrationRepair));
    for (const m of [filled, missing, unrecorded]) assert.deepEqual(await repairSignupRecords(db, m.id), { filled: 0, inserted: 0 }, "the application's copy finds nothing left");
    const afterRun = await db.select({ n: sql<number>`count(*)::int` }).from(emailListChoiceHistoryTable).where(like(emailListChoiceHistoryTable.userId, `${P}%`));
    assert.equal(afterRun[0]!.n, before[0]!.n, "a re-run writes nothing");
  });

  it("the application's copy does what the migration's does", async () => {
    const m = await legacyMember("default_checked", "none");
    assert.deepEqual(await repairSignupRecords(db, m.id), { filled: 0, inserted: 2 });
    const n = await legacyMember("ticked");
    assert.deepEqual(await repairSignupRecords(db, n.id), { filled: 2, inserted: 0 });
    assert.deepEqual((await signupRecords(m.id)).map((r) => [r.method, r.subscribed]), [["default_checked", true], ["default_checked", true]]);
  });

  it("concurrent repairs record one sign-up answer per list", async () => {
    const m = await legacyMember("ticked", "none");
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let started!: () => void;
    const inside = new Promise<void>((r) => { started = r; });
    const first = db.transaction(async (tx) => {
      await repairSignupRecords(tx, m.id);
      started();
      await held; // uncommitted while the second runs
    });
    await inside;
    const second = repairSignupRecords(db, m.id);
    await new Promise((r) => setTimeout(r, 200));
    release();
    await Promise.all([first, second]);
    assert.equal((await signupRecords(m.id)).length, 2);
  });

  it("a sign-up the previous release completed after the start-up repair is counted under its answer", async () => {
    const adminId = `${P}admin`;
    await db.insert(usersTable).values({ id: adminId, membershipTier: "registered", isAdmin: true });
    const app = buildTestApp({ kind: "authenticated", userId: adminId }, emailChoicesRouter);
    const was = (await request(app).get("/api/admin/email-counts")).body as EmailCounts;
    await legacyMember("ticked"); // both choice rows present, method-less history; no Profile save or batch after
    const now = (await request(app).get("/api/admin/email-counts")).body as EmailCounts;
    for (const topic of TOPICS) {
      assert.equal(now.signupAnswers[topic].ticked - was.signupAnswers[topic].ticked, 1, topic);
      assert.equal(now.signupAnswers[topic].none - was.signupAnswers[topic].none, 0, topic);
    }
  });
});

describe("the per-list sign-up counts", () => {
  it("count each list's own answer and ignore later changes", async () => {
    const was = await readEmailCounts();
    const { id } = await newAccount();
    await request(createApp()).post("/api/users/me/onboarding").set("authorization", `Bearer ${await bearer(id)}`).set("cf-ipcountry", "GB")
      .send(COMPLETE({ fact_of_the_day: true, product_news: false }));
    await db.transaction((tx) => setChoice(tx, id, "fact_of_the_day", false, "profile"));
    await db.transaction((tx) => setChoice(tx, id, "product_news", true, "profile"));
    const now = await readEmailCounts();
    assert.equal(now.signupAnswers.fact_of_the_day.ticked - was.signupAnswers.fact_of_the_day.ticked, 1);
    assert.equal(now.signupAnswers.fact_of_the_day.declined - was.signupAnswers.fact_of_the_day.declined, 0);
    assert.equal(now.signupAnswers.product_news.declined - was.signupAnswers.product_news.declined, 1);
    assert.equal(now.signupAnswers.product_news.ticked - was.signupAnswers.product_news.ticked, 0);
  });
});
});
