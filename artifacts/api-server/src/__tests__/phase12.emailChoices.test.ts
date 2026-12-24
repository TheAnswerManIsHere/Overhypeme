/**
 * Launch Phase 12, increment 1 — choices and unsubscribe (plan
 * docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Testing Plan*). Against the test
 * database, with delivery driven through the real Resend client and
 * `Resend.prototype.post` stubbed, so "sent" means a request would have left
 * this process. The email handler runs under a private queue name, so a tick
 * claims only this file's rows.
 */
import { describe, it, before, beforeEach, afterEach, after, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

import request from "supertest";
import { Resend } from "resend";
import { db } from "@workspace/db";
import {
  asyncJobsTable,
  emailAddressTokensTable,
  emailListChoiceHistoryTable,
  emailListChoicesTable,
  usersTable,
} from "@workspace/db/schema";
import { and, asc, eq, like, sql } from "drizzle-orm";

import { asyncJobsTick, registerJobHandler } from "../lib/asyncJobs.js";
import {
  EMAIL_RECOVERY_PROTOCOL,
  _resetResendAuthDisabledForTests,
  emailJobHandler,
  sendEmail,
  type EmailJobPayload,
} from "../lib/email.js";
import { EMAIL_KINDS, emailClassOf, type EmailKind } from "../lib/emailKinds.js";
import {
  backfillListChoices,
  issueMemberListToken,
  readChoices,
  resolveMemberListToken,
  retireLegacyListMail,
  retireMemberListTokensOnAddressChange,
  setChoice,
  writeSignupChoices,
} from "../lib/emailChoices.js";
import { listUnsubscribeParts, tagEmailLinks, tagLink } from "../lib/emailLinks.js";
import { cloudflareRedirectExpression, EXCEPTED_PATHS } from "../lib/geography.js";
import { createApp } from "../app.js";
import { createSession, SESSION_COOKIE, type SessionData } from "../lib/auth.js";
import { __resetReadOnlyForTests, __setReadOnlyReaderForTests } from "../lib/readOnlyMode.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";
import adminRouter from "../routes/admin.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const USER_PREFIX = "p12_choice_";
const QUEUE_PREFIX = "test_p12_choices_";
const SITE = "https://overhype.me";

let sent: { to: string; subject: string; headers: Record<string, string> | undefined }[] = [];
let queue = "";

async function member(opts: {
  method?: "default_checked" | "ticked" | "declined" | null;
  onboarded?: boolean;
  suspended?: boolean;
  termsAccepted?: boolean;
} = {}): Promise<{ id: string; email: string }> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  const email = `${id}@test.local`;
  const onboarded = opts.onboarded ?? true;
  await db.insert(usersTable).values({
    id,
    email,
    emailVerifiedAt: new Date(),
    dateOfBirth: "1990-01-01",
    onboardingCompletedAt: onboarded ? new Date("2026-11-01T00:00:00Z") : null,
    marketingConsentAt: opts.method ? new Date("2026-11-01T00:00:00Z") : null,
    marketingConsentMethod: opts.method ?? null,
    marketingConsentWordingVersion: opts.method ? "v-test" : null,
    suspendedAt: opts.suspended ? new Date() : null,
  });
  if (onboarded && opts.termsAccepted !== false) { await acceptCurrentLegal(id); await joinBySeedInvite(id); }
  return { id, email };
}

async function sessionFor(userId: string): Promise<string> {
  const data: SessionData = { user: { id: userId } as unknown as SessionData["user"], access_token: "t" };
  return createSession(data, userId);
}

async function history(userId: string) {
  return db.select().from(emailListChoiceHistoryTable).where(eq(emailListChoiceHistoryTable.userId, userId)).orderBy(asc(emailListChoiceHistoryTable.id));
}

async function getJob(id: number) {
  const [row] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, id)).limit(1);
  assert.ok(row, `expected job ${id}`);
  return row;
}

/** A row as this release enqueues it, through `sendEmail`, moved to this file's queue. */
async function enqueue(to: string, kind: EmailKind, memberId?: string): Promise<number> {
  const subject = `subject ${randomUUID()}`;
  await sendEmail({ to, kind, ...(memberId ? { memberId } : {}), subject, text: "body" }, db);
  const [row] = await db.select({ id: asyncJobsTable.id }).from(asyncJobsTable)
    .where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'subject' = ${subject}`).limit(1);
  await db.update(asyncJobsTable).set({ queue, nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(asyncJobsTable.id, row!.id));
  return row!.id;
}

const tick = () => asyncJobsTick(db, new Date(), { queues: [queue] });

async function assertSkipped(id: number, reason: string): Promise<void> {
  const row = await getJob(id);
  assert.equal(row.status, "done", `${reason}: finished, not failed or retried`);
  assert.deepEqual(row.result, { skipped: true, reason });
}

async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  await db.delete(asyncJobsTable).where(like(asyncJobsTable.queue, `${QUEUE_PREFIX}%`));
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("email choices", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase12.emailChoices", () => {
  before(cleanup);
  after(cleanup);

  describe("every email has a class", () => {
    it("every kind a sender writes is in the registry, and the source has no other", () => {
      const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
      // The compiler enforces this (sendEmail's kind is typed to the registry);
      // this reads the plan's inventory back so a rename shows up here too.
      for (const kind of ["fact_of_the_day", "share_invite", "password_reset", "admin_ncmec_alert", "welcome"] as const) {
        if (kind === "welcome") continue; // increment 3
        assert.ok(kind in EMAIL_KINDS, kind);
      }
      assert.ok(readFileSync(path.join(src, "lib/email.ts"), "utf8").includes("kind: EmailKind;"), "sendEmail's kind is required and typed");
    });

    it("list kinds name their topic; a kind this release does not know is account mail", () => {
      assert.deepEqual(emailClassOf("fact_of_the_day"), { class: "list", topic: "fact_of_the_day" });
      assert.deepEqual(emailClassOf("product_news"), { class: "list", topic: "product_news" });
      assert.deepEqual(emailClassOf("share_invite"), { class: "invite" });
      assert.deepEqual(emailClassOf("password_reset"), { class: "account" });
      assert.deepEqual(emailClassOf(null), { class: "account" });
      assert.deepEqual(emailClassOf("a_kind_from_the_future"), { class: "account" });
    });
  });

  describe("the backfill from the sign-up answer", () => {
    it("follows the row-state matrix, writes history only for rows it inserts, and a re-run changes nothing", async () => {
      const ticked = await member({ method: "ticked" });
      const preTicked = await member({ method: "default_checked" });
      const declined = await member({ method: "declined" });
      const unknown = await member({ method: null });
      const notOnboarded = await member({ onboarded: false, method: null });
      const existing = await member({ method: "ticked" });
      await db.transaction((tx) => setChoice(tx, existing.id, "fact_of_the_day", false, "profile"));

      await backfillListChoices();
      assert.deepEqual(await readChoices(db, ticked.id), { fact_of_the_day: true, product_news: true });
      assert.deepEqual(await readChoices(db, preTicked.id), { fact_of_the_day: true, product_news: true });
      assert.deepEqual(await readChoices(db, declined.id), { fact_of_the_day: false, product_news: false });
      assert.deepEqual(await readChoices(db, unknown.id), { fact_of_the_day: false, product_news: false });
      assert.equal((await db.select().from(emailListChoicesTable).where(eq(emailListChoicesTable.userId, unknown.id))).length, 2, "two off rows, not absence");
      assert.equal((await db.select().from(emailListChoicesTable).where(eq(emailListChoicesTable.userId, notOnboarded.id))).length, 0);
      assert.deepEqual(await readChoices(db, existing.id), { fact_of_the_day: false, product_news: true }, "an existing row is kept");

      const h = await history(ticked.id);
      assert.equal(h.length, 2);
      assert.ok(h.every((r) => r.source === "signup" && r.wordingVersion === "v-test" && r.createdAt.toISOString() === "2026-11-01T00:00:00.000Z"));

      const before = await db.select({ n: sql<number>`count(*)::int` }).from(emailListChoiceHistoryTable).where(like(emailListChoiceHistoryTable.userId, `${USER_PREFIX}%`));
      assert.equal(await backfillListChoices(), 0, "a re-run inserts nothing");
      const afterRun = await db.select({ n: sql<number>`count(*)::int` }).from(emailListChoiceHistoryTable).where(like(emailListChoiceHistoryTable.userId, `${USER_PREFIX}%`));
      assert.equal(afterRun[0]!.n, before[0]!.n, "and writes no history");
    });

    it("onboarding writes both choices and their history from the answer, in its transaction", async () => {
      const m = await member({ onboarded: false });
      await db.transaction((tx) => writeSignupChoices(tx, m.id, { fact_of_the_day: "declined", product_news: "declined" }, new Date("2026-12-01T00:00:00Z"), "v2"));
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: false, product_news: false });
      const h = await history(m.id);
      assert.deepEqual(h.map((r) => [r.topic, r.subscribed, r.source, r.wordingVersion]).sort(), [
        ["fact_of_the_day", false, "signup", "v2"],
        ["product_news", false, "signup", "v2"],
      ]);
      await db.transaction((tx) => writeSignupChoices(tx, m.id, { fact_of_the_day: "ticked", product_news: "ticked" }, new Date(), "v3"));
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: false, product_news: false }, "a second write changes nothing");
      assert.equal((await history(m.id)).length, 2);
    });

    it("the onboarding route writes the choices beside the consent record", () => {
      const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../routes/onboarding.ts"), "utf8");
      const completion = src.slice(src.indexOf("await db.transaction(async (tx) => {"));
      assert.match(completion, /writeSignupChoices\(tx, userId, answers, now, LIST_WORDING_VERSION\)/);
    });
  });

  describe("the delivery gate", () => {
    beforeEach(() => {
      queue = `${QUEUE_PREFIX}${randomUUID().slice(0, 8)}`;
      sent = [];
      _resetResendAuthDisabledForTests();
      mock.method(Resend.prototype, "post", async (_path: string, entity: Record<string, unknown>) => {
        sent.push({ to: String(entity["to"]), subject: String(entity["subject"]), headers: entity["headers"] as Record<string, string> | undefined });
        return { data: { id: `re_${randomUUID().slice(0, 8)}` }, error: null, headers: null };
      });
      registerJobHandler(queue, emailJobHandler, { executionLimitMs: 5 * 60_000, recoveryProtocol: EMAIL_RECOVERY_PROTOCOL, fastReclaim: true, retriesRecover: true });
    });
    afterEach(() => mock.restoreAll());

    it("a list email goes while its member's choice is on, with its unsubscribe headers", async () => {
      const m = await member({ method: "ticked" });
      await backfillListChoices(db, m.id);
      const token = (await issueMemberListToken(db, m.id, m.email))!;
      const parts = listUnsubscribeParts(SITE, token, "fact_of_the_day");
      await sendEmail({ to: m.email, kind: "fact_of_the_day", memberId: m.id, headers: parts.headers, subject: `s ${randomUUID()}`, text: "body" }, db);
      await db.update(asyncJobsTable).set({ queue, nextAttemptAt: new Date(Date.now() - 1000) })
        .where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'memberId' = ${m.id}`);
      await tick();
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.headers?.["List-Unsubscribe"], `<${parts.oneClickUrl}>`);
      assert.equal(sent[0]!.headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    });

    it("off, absent, and an unbound list job are held back; account mail goes in every one of those states", async () => {
      const off = await member({ method: "declined" });
      await backfillListChoices(db, off.id);
      const absent = await member({ onboarded: false });
      const ids = {
        off: await enqueue(off.email, "fact_of_the_day", off.id),
        offNews: await enqueue(off.email, "product_news", off.id),
        absent: await enqueue(absent.email, "fact_of_the_day", absent.id),
        unbound: await enqueue(off.email, "fact_of_the_day"),
        accountOff: await enqueue(off.email, "password_reset", off.id),
        accountAbsent: await enqueue(absent.email, "review_result"),
      };
      await tick(); await tick();
      await assertSkipped(ids.off, "recipient_unsubscribed");
      await assertSkipped(ids.offNews, "recipient_unsubscribed");
      await assertSkipped(ids.absent, "recipient_unsubscribed");
      await assertSkipped(ids.unbound, "legacy_list_mail_retired");
      assert.deepEqual(sent.map((s) => s.to).sort(), [absent.email, off.email].sort(), "only the two account emails are sent");
    });

    it("a choice turned off between enqueue and send stops the send, and an admin Retry does not get round it", async () => {
      const m = await member({ method: "ticked" });
      await backfillListChoices(db, m.id);
      const id = await enqueue(m.email, "fact_of_the_day", m.id);
      await db.transaction((tx) => setChoice(tx, m.id, "fact_of_the_day", false, "unsubscribe_link"));
      await tick();
      assert.equal(sent.length, 0);
      await assertSkipped(id, "recipient_unsubscribed");

      const adminId = `${USER_PREFIX}admin_${randomUUID().slice(0, 8)}`;
      await db.insert(usersTable).values({ id: adminId, membershipTier: "registered", isAdmin: true });
      const app = buildTestApp({ kind: "authenticated", userId: adminId }, adminRouter);
      await db.update(asyncJobsTable).set({ queue: "email", status: "failed" }).where(eq(asyncJobsTable.id, id));
      assert.equal((await request(app).post(`/api/admin/email-queue/${id}/retry`)).status, 200);
      await db.update(asyncJobsTable).set({ queue, nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(asyncJobsTable.id, id));
      await tick();
      assert.equal(sent.length, 0, "the retried email is not sent");
      await assertSkipped(id, "recipient_unsubscribed");
    });

    it("a list job queued for the member's previous address is held back", async () => {
      const m = await member({ method: "ticked" });
      await backfillListChoices(db, m.id);
      const id = await enqueue(m.email, "fact_of_the_day", m.id);
      await db.update(usersTable).set({ email: `moved_${m.email}` }).where(eq(usersTable.id, m.id));
      await tick();
      assert.equal(sent.length, 0);
      await assertSkipped(id, "recipient_address_changed");
    });

    it("the suspension rule still comes first for a suspended member's list mail", async () => {
      const m = await member({ method: "ticked", suspended: true });
      await backfillListChoices(db, m.id);
      const id = await enqueue(m.email, "fact_of_the_day", m.id);
      await tick();
      assert.equal(sent.length, 0);
      assert.deepEqual((await getJob(id)).result, { skipped: true, reason: "recipient_suspended" });
    });
  });

  describe("the cutover", () => {
    it("retires never-attempted list mail an earlier release queued, and nothing else", async () => {
      const q = `${QUEUE_PREFIX}cut_${randomUUID().slice(0, 6)}`;
      const insert = async (payload: Record<string, unknown>, extra: Partial<typeof asyncJobsTable.$inferInsert> = {}) => {
        const [r] = await db.insert(asyncJobsTable).values({ queue: "email", payload, ...extra }).returning({ id: asyncJobsTable.id });
        return r!.id;
      };
      const legacy = await insert({ to: "a@x.test", subject: "s", text: "t", kind: "fact_of_the_day" });
      const attempted = await insert({ to: "b@x.test", subject: "s", text: "t", kind: "fact_of_the_day", delivery: { v: 1, nonce: "n", state: "possibly_sent" } }, { status: "recovering", attempts: 1 });
      const bound = await insert({ to: "c@x.test", subject: "s", text: "t", kind: "fact_of_the_day", memberId: "someone" });
      const account = await insert({ to: "d@x.test", subject: "s", text: "t", kind: "password_reset" });
      try {
        const retired = await retireLegacyListMail();
        assert.ok(retired >= 1);
        assert.deepEqual((await getJob(legacy)).result, { skipped: true, reason: "legacy_list_mail_retired" });
        assert.equal((await getJob(legacy)).status, "done");
        for (const id of [attempted, bound, account]) assert.equal((await getJob(id)).result, null, `job ${id} untouched`);
        assert.equal((await getJob(attempted)).status, "recovering", "a possibly-sent job is left to the never-twice protocol");
        assert.equal(await retireLegacyListMail(), 0, "a re-run retires nothing more");
      } finally {
        for (const id of [legacy, attempted, bound, account]) await db.update(asyncJobsTable).set({ queue: q }).where(eq(asyncJobsTable.id, id));
      }
    });
  });

  describe("the unsubscribe credential", () => {
    it("is one token per member and address, reused; ends when the address changes or another account takes it", async () => {
      const m = await member({ method: "ticked" });
      const t1 = await issueMemberListToken(db, m.id, m.email);
      assert.equal(await issueMemberListToken(db, m.id, m.email.toUpperCase()), t1, "reused, keyed by the normal form");
      assert.deepEqual(await resolveMemberListToken(db, t1), { userId: m.id, email: m.email });

      // The member moves away: the old link speaks for no one.
      await db.update(usersTable).set({ email: `away_${m.email}` }).where(eq(usersTable.id, m.id));
      assert.equal(await resolveMemberListToken(db, t1), null);

      // Another account takes the old address: still no one, and its own token is new.
      const other = await member({ method: "ticked" });
      await db.update(usersTable).set({ email: m.email }).where(eq(usersTable.id, other.id));
      assert.equal(await resolveMemberListToken(db, t1), null);
      const t2 = await issueMemberListToken(db, other.id, m.email);
      assert.notEqual(t2, t1);
      assert.deepEqual(await resolveMemberListToken(db, t2), { userId: other.id, email: m.email });
      assert.equal(await resolveMemberListToken(db, t1), null);
    });

    it("an invite token never resolves to a member's list choices", async () => {
      const m = await member({ method: "ticked" });
      const token = "I".repeat(32);
      await db.insert(emailAddressTokensTable).values({ token, kind: "invite", addressNormalized: m.email });
      try {
        assert.equal(await resolveMemberListToken(db, token), null);
      } finally {
        await db.delete(emailAddressTokensTable).where(eq(emailAddressTokensTable.token, token));
      }
    });
  });

  describe("unsubscribing through the real application stack", () => {
    afterEach(() => { __setReadOnlyReaderForTests(null); __resetReadOnlyForTests(); });

    async function subscribed(opts: Parameters<typeof member>[0] = {}) {
      const m = await member({ method: "ticked", ...opts });
      await backfillListChoices(db, m.id);
      return { ...m, token: (await issueMemberListToken(db, m.id, m.email))! };
    }

    it("signed out: GET changes nothing; POST turns off exactly the named topic; Undo restores; each change writes one history row", async () => {
      const m = await subscribed();
      const app = createApp();
      const get = await request(app).get(`/api/email/unsubscribe?token=${m.token}&topic=fact_of_the_day`);
      assert.notEqual(get.status, 200);
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: true, product_news: true }, "a GET changes nothing");

      const off = await request(app).post("/api/email/unsubscribe").send({ token: m.token, topic: "fact_of_the_day", subscribed: false });
      assert.equal(off.status, 200, JSON.stringify(off.body));
      assert.deepEqual(off.body.choices, { fact_of_the_day: false, product_news: true });
      const again = await request(app).post("/api/email/unsubscribe").send({ token: m.token, topic: "fact_of_the_day", subscribed: false });
      assert.deepEqual(again.body, off.body, "a repeat answers exactly like the first");

      const undo = await request(app).post("/api/email/unsubscribe").send({ token: m.token, topic: "fact_of_the_day", subscribed: true });
      assert.deepEqual(undo.body.choices, { fact_of_the_day: true, product_news: true });
      const changes = (await history(m.id)).filter((h) => h.source !== "signup");
      assert.deepEqual(changes.map((h) => [h.topic, h.subscribed, h.source]), [
        ["fact_of_the_day", false, "unsubscribe_link"],
        ["fact_of_the_day", true, "unsubscribe_link"],
      ]);

      const read = await request(app).post("/api/email/unsubscribe").send({ token: m.token });
      assert.deepEqual(read.body.choices, { fact_of_the_day: true, product_news: true }, "a token alone only reads");
    });

    it("an unknown, malformed and retired token answer identically", async () => {
      const m = await subscribed();
      await db.update(usersTable).set({ email: `gone_${m.email}` }).where(eq(usersTable.id, m.id));
      const app = createApp();
      const answers = [];
      for (const token of [m.token, "x".repeat(32), "not a token", undefined]) {
        const r = await request(app).post("/api/email/unsubscribe").send({ token, topic: "fact_of_the_day", subscribed: false });
        answers.push([r.status, r.body]);
      }
      for (const a of answers) assert.deepEqual(a, [404, { error: "invalid_link" }]);
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: true, product_news: true });
    });

    it("works for a member held at the Terms step, a suspended member with a session cookie, and in read-only mode", async () => {
      const held = await subscribed({ termsAccepted: false });
      const suspended = await subscribed({ suspended: true });
      const app = createApp();
      const heldRes = await request(app).post("/api/email/unsubscribe")
        .set("Cookie", `${SESSION_COOKIE}=${await sessionFor(held.id)}`)
        .send({ token: held.token, topic: "fact_of_the_day", subscribed: false });
      assert.equal(heldRes.status, 200, JSON.stringify(heldRes.body));
      const suspendedRes = await request(app).post("/api/email/unsubscribe")
        .set("Cookie", `${SESSION_COOKIE}=${await sessionFor(suspended.id)}`)
        .set("origin", "https://elsewhere.example")
        .send({ token: suspended.token, topic: "product_news", subscribed: false });
      assert.equal(suspendedRes.status, 200, "no CSRF header, a foreign origin and a suspended session do not matter");
      assert.deepEqual(suspendedRes.body.choices, { fact_of_the_day: true, product_news: false });

      const paused = await subscribed();
      __resetReadOnlyForTests({ on: true, updatedAt: Date.now(), confirmedAt: Date.now() });
      __setReadOnlyReaderForTests(async () => ({ on: true, updatedAt: Date.now(), confirmedAt: Date.now() }));
      const pausedRes = await request(createApp()).post("/api/email/unsubscribe").send({ token: paused.token, topic: "fact_of_the_day", subscribed: false });
      assert.equal(pausedRes.status, 200, JSON.stringify(pausedRes.body));
      const oneClick = await request(createApp()).post(`/api/email/unsubscribe/one-click?token=${paused.token}&topic=product_news`)
        .type("form").send("List-Unsubscribe=One-Click");
      assert.equal(oneClick.status, 200);
      assert.deepEqual(await readChoices(db, paused.id), { fact_of_the_day: false, product_news: false });
    });

    // Plan PLAN_1471_UNSUBSCRIBE_PAGE.md: "Unsubscribe from all", its Oops, and the address.
    it("the bulk form sets exactly the named topics in one request, answers what it replaced, and writes one history row per real change", async () => {
      const m = await subscribed();
      const app = createApp();
      // Arrival turned Fact of the Day off; then "Unsubscribe from all".
      await request(app).post("/api/email/unsubscribe").send({ token: m.token, topic: "fact_of_the_day", subscribed: false });
      const all = await request(app).post("/api/email/unsubscribe").send({ token: m.token, choices: { fact_of_the_day: false, product_news: false } });
      assert.equal(all.status, 200, JSON.stringify(all.body));
      assert.deepEqual(all.body, {
        choices: { fact_of_the_day: false, product_news: false },
        address: m.email,
        previous: { fact_of_the_day: false, product_news: true },
      });
      // Its Oops restores exactly what it replaced, and no other list.
      const oops = await request(app).post("/api/email/unsubscribe").send({ token: m.token, choices: all.body.previous });
      assert.deepEqual(oops.body.choices, { fact_of_the_day: false, product_news: true });
      assert.deepEqual(oops.body.previous, { fact_of_the_day: false, product_news: false });
      // One topic named: only that one moves.
      const one = await request(app).post("/api/email/unsubscribe").send({ token: m.token, choices: { fact_of_the_day: true } });
      assert.deepEqual(one.body.choices, { fact_of_the_day: true, product_news: true });
      const changes = (await history(m.id)).filter((h) => h.source !== "signup");
      assert.deepEqual(changes.map((h) => [h.topic, h.subscribed, h.source]), [
        ["fact_of_the_day", false, "unsubscribe_link"],
        ["product_news", false, "unsubscribe_link"], // fact_of_the_day was already off: no row
        ["product_news", true, "unsubscribe_link"], // fact_of_the_day stayed off: no row
        ["fact_of_the_day", true, "unsubscribe_link"],
      ]);
      // The other shapes answer the address too, and no `previous`.
      const read = await request(app).post("/api/email/unsubscribe").send({ token: m.token });
      assert.deepEqual(read.body, { choices: { fact_of_the_day: true, product_news: true }, address: m.email });
    });

    it("the bulk form is all-or-none: a failure on its second topic leaves the first unchanged, with no history", async () => {
      const m = await subscribed();
      const fn = `p12_fail_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      await db.execute(sql.raw(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.user_id = '${m.id}' AND NEW.topic = 'product_news' THEN RAISE EXCEPTION 'forced'; END IF; RETURN NEW; END $$`));
      await db.execute(sql.raw(`CREATE TRIGGER ${fn} BEFORE INSERT ON email_list_choice_history FOR EACH ROW EXECUTE FUNCTION ${fn}()`));
      try {
        const r = await request(createApp()).post("/api/email/unsubscribe").send({ token: m.token, choices: { fact_of_the_day: false, product_news: false } });
        assert.equal(r.status, 500);
        assert.deepEqual(r.body, { error: "try_again" }, "a failure carries no address and no choices");
      } finally {
        await db.execute(sql.raw(`DROP TRIGGER ${fn} ON email_list_choice_history`));
        await db.execute(sql.raw(`DROP FUNCTION ${fn}()`));
      }
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: true, product_news: true });
      assert.deepEqual((await history(m.id)).filter((h) => h.source !== "signup"), []);
    });

    it("the bulk form's `previous` is the state it replaced, under lock: a competing choice write that commits mid-request is in it", async () => {
      const m = await subscribed();
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      let holding!: () => void;
      const isHolding = new Promise<void>((r) => { holding = r; });
      // Profile turns Product news off, held open on its row lock.
      const profile = db.transaction(async (tx) => {
        await setChoice(tx, m.id, "product_news", false, "profile");
        holding();
        await gate;
      });
      await isHolding;
      const bulk = request(createApp()).post("/api/email/unsubscribe").send({ token: m.token, choices: { fact_of_the_day: false } }).then((r) => r);
      await new Promise((r) => setTimeout(r, 300));
      release();
      await profile;
      const r = await bulk;
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(r.body.previous, { fact_of_the_day: true, product_news: false }, "the bulk request waited and read the committed write");
      assert.deepEqual(r.body.choices, { fact_of_the_day: false, product_news: false });
    });

    it("the bulk form holds the token rule: with the member's row locked by an address change, it waits, then speaks for no one and changes nothing", async () => {
      const m = await subscribed();
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      let locked!: () => void;
      const isLocked = new Promise<void>((r) => { locked = r; });
      const change = db.transaction(async (tx) => {
        await tx.update(usersTable).set({ email: `moved_${m.email}` }).where(eq(usersTable.id, m.id));
        await retireMemberListTokensOnAddressChange(tx, m.id, m.email, `moved_${m.email}`);
        locked();
        await gate;
      });
      await isLocked;
      const bulk = request(createApp()).post("/api/email/unsubscribe").send({ token: m.token, choices: { fact_of_the_day: false, product_news: false } }).then((r) => r);
      await new Promise((r) => setTimeout(r, 300));
      release();
      await change;
      const r = await bulk;
      assert.deepEqual([r.status, r.body], [404, { error: "invalid_link" }]);
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: true, product_news: true });
    });

    it("malformed bulk bodies are refused before any work, and no failure answer carries an address", async () => {
      const m = await subscribed();
      const app = createApp();
      for (const choices of [{}, { nope: false }, { fact_of_the_day: "no" }, [], null, "all", { fact_of_the_day: false, product_news: false, extra: false }]) {
        const r = await request(app).post("/api/email/unsubscribe").send({ token: m.token, choices });
        assert.deepEqual([r.status, r.body], [400, { error: "invalid_request" }], JSON.stringify(choices));
      }
      const mixed = await request(app).post("/api/email/unsubscribe").send({ token: m.token, topic: "fact_of_the_day", subscribed: false, choices: { product_news: false } });
      assert.deepEqual([mixed.status, mixed.body], [400, { error: "invalid_request" }], "the shapes do not mix");
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: true, product_news: true });
      // An invite token, an unknown one and a retired one: the same answer, no address.
      const invite = "J".repeat(32);
      await db.insert(emailAddressTokensTable).values({ token: invite, kind: "invite", addressNormalized: m.email });
      try {
        for (const token of [invite, "y".repeat(32)]) {
          const r = await request(app).post("/api/email/unsubscribe").send({ token, choices: { fact_of_the_day: false } });
          assert.deepEqual([r.status, r.body], [404, { error: "invalid_link" }]);
        }
      } finally {
        await db.delete(emailAddressTokensTable).where(eq(emailAddressTokensTable.token, invite));
      }
    });

    it("a mail client's one-click POST (RFC 8058) turns off the named topic, and answers the same for an unknown token", async () => {
      const m = await subscribed();
      const app = createApp();
      const parts = listUnsubscribeParts("http://127.0.0.1", m.token, "fact_of_the_day");
      const url = new URL(parts.oneClickUrl);
      const r = await request(app).post(`${url.pathname}${url.search}`).type("form").send("List-Unsubscribe=One-Click");
      assert.equal(r.status, 200);
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: false, product_news: true });
      assert.equal((await history(m.id)).at(-1)?.source, "mail_client_one_click");
      const unknown = await request(app).post(`/api/email/unsubscribe/one-click?token=${"z".repeat(32)}&topic=fact_of_the_day`).type("form").send("List-Unsubscribe=One-Click");
      assert.equal(unknown.status, 200);
      assert.equal(unknown.text, r.text);
    });
  });

  describe("Profile → Email", () => {
    it("reads and changes only the signed-in member's own choices", async () => {
      const m = await member({ method: "declined" });
      const other = await member({ method: "ticked" });
      await backfillListChoices(db, other.id);
      const app = createApp();
      const auth = `Bearer ${await sessionFor(m.id)}`;
      const read = await request(app).get("/api/users/me/email-choices").set("authorization", auth);
      assert.equal(read.status, 200);
      assert.deepEqual(read.body.choices, { fact_of_the_day: false, product_news: false }, "rows backfilled before the read");
      const on = await request(app).put("/api/users/me/email-choices").set("authorization", auth).send({ topic: "product_news", subscribed: true });
      assert.equal(on.status, 200, JSON.stringify(on.body));
      assert.deepEqual(on.body.choices, { fact_of_the_day: false, product_news: true });
      assert.equal((await history(m.id)).at(-1)?.source, "profile");
      assert.deepEqual(await readChoices(db, other.id), { fact_of_the_day: true, product_news: true }, "nobody else's choices change");
      assert.equal((await request(app).put("/api/users/me/email-choices").set("authorization", auth).send({ topic: "nope", subscribed: true })).status, 400);
      assert.equal((await request(app).get("/api/users/me/email-choices")).status, 401);
    });
  });

  describe("attribution", () => {
    it("tags first-party links and keeps their path, query, tokens and fragment", () => {
      assert.equal(tagLink(`${SITE}/facts/7`, "fact_of_the_day"), `${SITE}/facts/7?utm_source=email&utm_medium=email&utm_campaign=fact_of_the_day`);
      assert.equal(
        tagLink(`${SITE}/reset-password?token=abc`, "password_reset"),
        `${SITE}/reset-password?token=abc&utm_source=email&utm_medium=email&utm_campaign=password_reset`,
        "the credential is kept and never becomes a campaign value",
      );
      assert.equal(tagLink(`${SITE}/unsubscribe#t=tok&topic=x`, "fact_of_the_day"), `${SITE}/unsubscribe?utm_source=email&utm_medium=email&utm_campaign=fact_of_the_day#t=tok&topic=x`);
      assert.equal(tagLink(`${SITE}/api/email/unsubscribe/one-click?token=t`, "fact_of_the_day"), `${SITE}/api/email/unsubscribe/one-click?token=t`, "an API link is left alone");
      assert.equal(tagLink(`${SITE}/x?utm_source=other`, "k"), `${SITE}/x?utm_source=other`, "an already-tagged link is left alone");
    });

    it("tags every first-party link in HTML and text, and nothing else", () => {
      const html = `<a href="${SITE}/a">x</a> <p>${SITE}/b?q=1</p> <a href="https://overhype.me.evil.example/c">e</a> <a href="https://other.example/d">o</a>`;
      const out = tagEmailLinks(html, "review_result", SITE);
      assert.ok(out.includes(`href="${SITE}/a?utm_source=email&utm_medium=email&utm_campaign=review_result"`));
      assert.ok(out.includes(`${SITE}/b?q=1&utm_source=email&utm_medium=email&utm_campaign=review_result</p>`));
      assert.ok(out.includes(`https://overhype.me.evil.example/c"`), "a look-alike host is not first-party");
      assert.ok(out.includes(`https://other.example/d"`));
    });

    it("sendEmail freezes the tagged message, HTML and text alike", async () => {
      const to = `tag_${randomUUID().slice(0, 8)}@example.test`;
      const site = (await import("../lib/siteUrl.js")).getSiteBaseUrl();
      await sendEmail({ to, kind: "share_invite", subject: "s", text: `Open ${site}/facts/1`, html: `<a href="${site}/facts/1">open</a>` }, db);
      const [row] = await db.select().from(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' = ${to}`));
      try {
        const p = row!.payload as EmailJobPayload;
        const tagged = `${site}/facts/1?utm_source=email&utm_medium=email&utm_campaign=share_invite`;
        assert.equal(p.delivery?.message?.text, `Open ${tagged}`);
        assert.equal(p.delivery?.message?.html, `<a href="${tagged}">open</a>`);
      } finally {
        await db.delete(asyncJobsTable).where(eq(asyncJobsTable.id, row!.id));
      }
    });
  });

  describe("geography", () => {
    it("the Cloudflare rule excepts the explanation page, the unsubscribe page and its endpoints", () => {
      const expr = cloudflareRedirectExpression();
      for (const p of ["/unavailable", "/unsubscribe", "/api/email/unsubscribe"]) assert.ok(EXCEPTED_PATHS.includes(p), p);
      assert.ok(expr.includes(`and not starts_with(http.request.uri.path, "/unavailable")`));
      assert.ok(expr.includes(`and http.request.uri.path ne "/unsubscribe"`), "the page exactly, nothing else that begins with it");
      assert.ok(expr.includes(`and not starts_with(http.request.uri.path, "/api/email/unsubscribe")`));
    });

    it("the standalone page's only request is the token endpoint, and it loads nothing else", () => {
      const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../overhype-me/public/unsubscribe.html"), "utf8");
      assert.ok(!/<script[^>]+src=/i.test(page), "no external script");
      assert.ok(!/<link[^>]+rel=["']?stylesheet/i.test(page), "no external style");
      const fetches = [...page.matchAll(/fetch\(([^,]+),/g)].map((m) => m[1]!.trim());
      assert.deepEqual(fetches, ["ENDPOINT"]);
      assert.ok(page.includes('var ENDPOINT = "/api/email/unsubscribe";'));
      assert.ok(page.includes('credentials: "omit"'), "session cookies are not sent");
    });
  });

  describe("Fact of the Day recipients (increment 2: everyone whose choice is on)", () => {
    it("are the active, onboarded members whose choice is on, whatever their tier, backfilled first", async () => {
      const { choiceOnRecipients } = await import("../jobs/factOfTheDay.js");
      const registeredOn = await member({ method: "ticked" });
      const legendaryOn = await member({ method: "default_checked" });
      const legendaryDeclined = await member({ method: "declined" });
      const turnedOff = await member({ method: "ticked" });
      const notOnboarded = await member({ method: "ticked", onboarded: false });
      const inactive = await member({ method: "ticked" });
      for (const m of [legendaryOn, legendaryDeclined]) {
        await db.update(usersTable).set({ membershipTier: "legendary", isActive: true, membershipValidUntil: null }).where(eq(usersTable.id, m.id));
      }
      await db.update(usersTable).set({ isActive: false }).where(eq(usersTable.id, inactive.id));
      await backfillListChoices(db, turnedOff.id);
      await db.transaction((tx) => setChoice(tx, turnedOff.id, "fact_of_the_day", false, "profile"));
      const ids = (await db.transaction((tx) => choiceOnRecipients(tx))).map((r) => r.id).filter((id) => id.startsWith(USER_PREFIX));
      assert.ok(ids.includes(registeredOn.id), "a consenting member who is not Legendary, with no rows until the batch's backfill");
      assert.ok(ids.includes(legendaryOn.id), "a consenting Legendary member");
      assert.ok(!ids.includes(legendaryDeclined.id), "a Legendary member who declined stops receiving it");
      assert.ok(!ids.includes(turnedOff.id), "a member who turned it off");
      assert.ok(!ids.includes(notOnboarded.id), "a member who has not finished onboarding");
      assert.ok(!ids.includes(inactive.id), "an inactive account");
    });

    it("each email is bound to its member, carries the unsubscribe headers, and its footer links preferences and unsubscribe", async () => {
      const { runDailyFactOfTheDay } = await import("../jobs/factOfTheDay.js");
      const m = await member({ method: "ticked" });
      const now = new Date("2031-01-02T09:00:05Z");
      try {
        const out = await runDailyFactOfTheDay({
          now,
          fact: async () => ({ id: 42, text: "{NAME} once out-stared the sun." }),
          recipients: async () => [{ id: m.id, email: m.email, displayName: null, pronouns: null }],
          insertUnderTestKey: true,
        });
        assert.equal(out.outcome, "sent");
        const [row] = await db.select().from(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' = ${m.email}`));
        const p = row!.payload as EmailJobPayload;
        assert.equal(p.memberId, m.id);
        const [tokenRow] = await db.select().from(emailAddressTokensTable).where(eq(emailAddressTokensTable.userId, m.id));
        const message = p.delivery!.message!;
        assert.match(message.headers!["List-Unsubscribe"]!, new RegExp(`/api/email/unsubscribe/one-click\\?token=${tokenRow!.token}&topic=fact_of_the_day>$`));
        assert.equal(message.headers!["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
        assert.ok(message.html.includes(`#t=${tokenRow!.token}&amp;topic=fact_of_the_day`) || message.html.includes(`#t=${tokenRow!.token}&topic=fact_of_the_day`), "the footer's unsubscribe link");
        assert.ok(message.text.includes("/profile?utm_source=email&utm_medium=email&utm_campaign=fact_of_the_day#email"), "the preferences link, tagged");
        assert.ok(message.text.includes(`/facts/42?share=1&utm_source=email&utm_medium=email&utm_campaign=fact_of_the_day`), "Send this to a friend, tagged");
        assert.ok(message.text.includes(`/facts/42/overhype?who=someone&utm_source=email&utm_medium=email&utm_campaign=fact_of_the_day`), "Overhype It, tagged");
        assert.ok(message.html.includes(`/facts/42?share=1&amp;utm_source=email`) || message.html.includes(`/facts/42?share=1&utm_source=email`), "the HTML button, tagged");
        assert.ok(!message.html.includes("Legendary member"), "no longer tells them it comes with membership");
        await db.delete(asyncJobsTable).where(eq(asyncJobsTable.id, row!.id));
      } finally {
        const { workerLaneHeartbeatsTable } = await import("@workspace/db/schema");
        const { TASK_INSTANCE_ID, taskLane } = await import("../lib/recurringTasks.js");
        const { factOfTheDaySendsTable } = await import("@workspace/db/schema");
        await db.delete(factOfTheDaySendsTable).where(eq(factOfTheDaySendsTable.sendDay, "2031-01-01"));
        await db.delete(workerLaneHeartbeatsTable).where(and(
          eq(workerLaneHeartbeatsTable.instanceId, TASK_INSTANCE_ID),
          eq(workerLaneHeartbeatsTable.lane, taskLane("fact_of_the_day")),
        ));
      }
    });
  });

  describe("an address change ends the old links for good (PR #1453 round 1)", () => {
    const ADMIN = `${USER_PREFIX}admin_${randomUUID().slice(0, 8)}`;
    before(async () => { await db.insert(usersTable).values({ id: ADMIN, membershipTier: "registered", isAdmin: true }); });

    async function linkWorks(token: string): Promise<boolean> {
      const r = await request(createApp()).post("/api/email/unsubscribe").send({ token });
      return r.status === 200;
    }

    /** Confirm an email change the way the member does: the link in the change email. */
    async function confirmChange(userId: string, newEmail: string): Promise<void> {
      const { emailVerificationTokensTable } = await import("@workspace/db/schema");
      const { createHash } = await import("node:crypto");
      const raw = randomUUID().replace(/-/g, "");
      await db.update(usersTable).set({ pendingEmail: newEmail }).where(eq(usersTable.id, userId));
      await db.insert(emailVerificationTokensTable).values({
        userId, tokenHash: createHash("sha256").update(raw).digest("hex"),
        expiresAt: new Date(Date.now() + 3_600_000), pendingEmail: newEmail,
      });
      const res = await request(createApp()).get("/api/auth/verify-email").query({ token: raw });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }

    async function adminEdit(userId: string, body: Record<string, unknown>): Promise<void> {
      const app = buildTestApp({ kind: "authenticated", userId: ADMIN }, adminRouter);
      const res = await request(app).patch(`/api/admin/users/${userId}`).send(body);
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }

    it("A → B → A by confirming email changes: the first link never works again; a fresh one does", async () => {
      const m = await member({ method: "ticked" });
      const old = (await issueMemberListToken(db, m.id, m.email))!;
      assert.equal(await linkWorks(old), true);
      const elsewhere = `b_${m.email}`;
      await confirmChange(m.id, elsewhere);
      assert.equal(await linkWorks(old), false);
      await confirmChange(m.id, m.email);
      assert.equal(await linkWorks(old), false, "returning to the address does not revive it");
      const fresh = (await issueMemberListToken(db, m.id, m.email))!;
      assert.notEqual(fresh, old);
      assert.equal(await linkWorks(fresh), true);
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: false, product_news: false }, "ending a link changes no choice (none were written for this member)");
    });

    it("A → B → A by an admin's edit, and clearing the address, end the link; a save that keeps the address does not", async () => {
      const m = await member({ method: "ticked" });
      const old = (await issueMemberListToken(db, m.id, m.email))!;
      await adminEdit(m.id, { displayName: "Same Address", email: m.email.toUpperCase() });
      assert.equal(await linkWorks(old), true, "an unchanged address (case aside) keeps the link");
      await adminEdit(m.id, { email: `b_${m.email}` });
      await adminEdit(m.id, { email: m.email });
      assert.equal(await linkWorks(old), false);

      const fresh = (await issueMemberListToken(db, m.id, m.email))!;
      await adminEdit(m.id, { email: "" });
      assert.equal(await linkWorks(fresh), false, "clearing the address ends it too");
    });

    it("a token is not issued for an address the member has already left", async () => {
      const m = await member({ method: "ticked" });
      await db.update(usersTable).set({ email: `moved_${m.email}` }).where(eq(usersTable.id, m.id));
      assert.equal(await issueMemberListToken(db, m.id, m.email), null);
    });

    it("an unsubscribe already authorised finishes before an address change can commit", async () => {
      const m = await member({ method: "ticked" });
      await backfillListChoices(db, m.id);
      const token = (await issueMemberListToken(db, m.id, m.email))!;
      const order: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      let authorised!: () => void;
      const isAuthorised = new Promise<void>((r) => { authorised = r; });
      // The endpoint's own sequence, held open between its authority and its change.
      const unsubscribe = db.transaction(async (tx) => {
        const who = await resolveMemberListToken(tx, token, true);
        assert.ok(who, "the link still speaks for the member");
        authorised();
        await gate;
        await setChoice(tx, who.userId, "fact_of_the_day", false, "unsubscribe_link");
        order.push("unsubscribe committed");
      });
      await isAuthorised;
      const change = db.transaction(async (tx) => {
        await tx.update(usersTable).set({ email: `later_${m.email}` }).where(eq(usersTable.id, m.id));
        await retireMemberListTokensOnAddressChange(tx, m.id, m.email, `later_${m.email}`);
      }).then(() => order.push("address changed"));
      await new Promise((r) => setTimeout(r, 300));
      release();
      await Promise.all([unsubscribe, change]);
      assert.deepEqual(order, ["unsubscribe committed", "address changed"], "the address change waited for the authorised request");
      assert.equal((await readChoices(db, m.id)).fact_of_the_day, false, "the authorised request's change landed");
      assert.equal(await resolveMemberListToken(db, token, true), null, "and once the change committed, the link speaks for no one");
    });
  });
  });
});
