/**
 * Launch Phase 12, increment 4 — bounces, complaints and the invite block
 * (plan docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Bounces, complaints and
 * blocks*; Testing Plan: Webhook, Delivery gate, Token lifetime; Issue #1500).
 * Through the real application stack where a request is involved, and the
 * real email worker for delivery.
 */
import { describe, it, before, beforeEach, afterEach, after, mock } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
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
  emailSuppressionsTable,
  emailWebhookEventsTable,
  usersTable,
} from "@workspace/db/schema";
import { and, asc, eq, like, sql } from "drizzle-orm";

import { asyncJobsTick, registerJobHandler } from "../lib/asyncJobs.js";
import { EMAIL_RECOVERY_PROTOCOL, _resetResendAuthDisabledForTests, buildShareInviteEmail, emailJobHandler, sendEmail } from "../lib/email.js";
import type { EmailKind } from "../lib/emailKinds.js";
import {
  backfillListChoices,
  issueInviteToken,
  issueMemberListToken,
  readChoices,
  resolveMemberListToken,
  suppressAddress,
} from "../lib/emailChoices.js";
import { suppressionReasonOf } from "../lib/emailWebhook.js";
import { inviteBlockUrl } from "../lib/emailLinks.js";
import { cloudflareRedirectExpression, EXCEPTED_PATHS } from "../lib/geography.js";
import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const USER_PREFIX = "p12_supp_";
const QUEUE_PREFIX = "test_p12_supp_";
const STRANGER_PREFIX = "p12-supp-stranger-";
const WEBHOOK = "/api/email/resend-webhook";

// A Svix signing secret, as Resend issues one: "whsec_" and a base64 key.
const KEY = randomBytes(24);
const SECRET = `whsec_${KEY.toString("base64")}`;
const savedSecret = process.env.RESEND_WEBHOOK_SECRET;

let sent: { to: string; subject: string }[] = [];
let queue = "";

async function member(): Promise<{ id: string; email: string }> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  const email = `${id}@test.local`;
  await db.insert(usersTable).values({
    id,
    email,
    emailVerifiedAt: new Date(),
    dateOfBirth: "1990-01-01",
    onboardingCompletedAt: new Date("2026-11-01T00:00:00Z"),
    marketingConsentAt: new Date("2026-11-01T00:00:00Z"),
    marketingConsentMethod: "ticked",
    marketingConsentWordingVersion: "v-test",
  });
  await acceptCurrentLegal(id);
  await joinBySeedInvite(id);
  await backfillListChoices(db, id);
  return { id, email };
}

async function sessionFor(userId: string): Promise<string> {
  const data: SessionData = { user: { id: userId } as unknown as SessionData["user"], access_token: "t" };
  return createSession(data, userId);
}

const stranger = () => `${STRANGER_PREFIX}${randomUUID()}@test.local`;

async function suppressions(address: string): Promise<string[]> {
  const rows = await db.select({ reason: emailSuppressionsTable.reason }).from(emailSuppressionsTable)
    .where(eq(emailSuppressionsTable.addressNormalized, address.toLowerCase())).orderBy(asc(emailSuppressionsTable.id));
  return rows.map((r) => r.reason);
}

async function history(userId: string) {
  return db.select().from(emailListChoiceHistoryTable).where(eq(emailListChoiceHistoryTable.userId, userId)).orderBy(asc(emailListChoiceHistoryTable.id));
}

/** A delivery signed as Resend signs one (Svix: HMAC-SHA256 over "id.timestamp.body"). */
function signed(event: unknown, opts: { id?: string; key?: Buffer; timestamp?: number } = {}) {
  const id = opts.id ?? `msg_${randomUUID()}`;
  const timestamp = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  const body = JSON.stringify(event);
  const sig = createHmac("sha256", opts.key ?? KEY).update(`${id}.${timestamp}.${body}`).digest("base64");
  return { id, body, headers: { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${sig}`, "content-type": "application/json" } };
}

function post(delivery: ReturnType<typeof signed>) {
  return request(createApp()).post(WEBHOOK).set(delivery.headers).send(delivery.body);
}

const bounced = (to: string, type = "Permanent") => ({
  type: "email.bounced",
  created_at: new Date().toISOString(),
  data: { email_id: randomUUID(), from: "legends@overhype.me", to: [to], subject: "s", created_at: new Date().toISOString(), bounce: { type, subType: "General", message: "x" } },
});
const complained = (to: string) => ({
  type: "email.complained",
  created_at: new Date().toISOString(),
  data: { email_id: randomUUID(), from: "legends@overhype.me", to: [to], subject: "s", created_at: new Date().toISOString() },
});

async function enqueue(to: string, kind: EmailKind, memberId?: string): Promise<number> {
  const subject = `subject ${randomUUID()}`;
  await sendEmail({ to, kind, ...(memberId ? { memberId } : {}), subject, text: "body" }, db);
  const [row] = await db.select({ id: asyncJobsTable.id }).from(asyncJobsTable)
    .where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'subject' = ${subject}`).limit(1);
  await db.update(asyncJobsTable).set({ queue, nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(asyncJobsTable.id, row!.id));
  return row!.id;
}

async function resultOf(id: number) {
  const [row] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, id));
  return { status: row!.status, result: row!.result };
}

async function cleanup(): Promise<void> {
  await db.delete(emailSuppressionsTable).where(sql`${emailSuppressionsTable.addressNormalized} LIKE ${USER_PREFIX + "%"} OR ${emailSuppressionsTable.addressNormalized} LIKE ${STRANGER_PREFIX + "%"}`);
  await db.delete(emailAddressTokensTable).where(like(emailAddressTokensTable.addressNormalized, `${STRANGER_PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  await db.delete(asyncJobsTable).where(like(asyncJobsTable.queue, `${QUEUE_PREFIX}%`));
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("suppressed addresses", () => {
  before(async () => { await cleanup(); process.env.RESEND_WEBHOOK_SECRET = SECRET; });
  after(async () => {
    await cleanup();
    if (savedSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET; else process.env.RESEND_WEBHOOK_SECRET = savedSecret;
  });

  describe("the Resend webhook", () => {
    it("a permanent bounce suppresses the address and turns the member's lists off, once however often it is redelivered", async () => {
      const m = await member();
      const delivery = signed(bounced(m.email.toUpperCase()));
      const first = await post(delivery);
      assert.equal(first.status, 200, JSON.stringify(first.body));
      assert.equal(first.body.outcome, "suppressed");
      assert.deepEqual(await suppressions(m.email), ["hard_bounce"]);
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: false, product_news: false });
      const changes = (await history(m.id)).filter((h) => h.source === "hard_bounce");
      assert.equal(changes.length, 2, "one history row per list turned off");

      const replay = await post(delivery);
      assert.equal(replay.status, 200);
      assert.equal(replay.body.outcome, "already_processed");
      assert.equal((await history(m.id)).filter((h) => h.source === "hard_bounce").length, 2, "a redelivery writes nothing");
      assert.equal((await db.select().from(emailWebhookEventsTable).where(eq(emailWebhookEventsTable.eventId, delivery.id))).length, 1);
    });

    it("a spam complaint suppresses the address as a complaint and turns the lists off with that source", async () => {
      const m = await member();
      assert.equal((await post(signed(complained(m.email)))).status, 200);
      assert.deepEqual(await suppressions(m.email), ["complaint"]);
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: false, product_news: false });
      assert.ok((await history(m.id)).some((h) => h.source === "complaint"));
    });

    it("a transient or undetermined bounce changes nothing; an address with no account is still suppressed", async () => {
      const m = await member();
      assert.equal((await post(signed(bounced(m.email, "Transient")))).body.outcome, "ignored");
      assert.equal((await post(signed(bounced(m.email, "Undetermined")))).body.outcome, "ignored");
      assert.deepEqual(await suppressions(m.email), []);
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: true, product_news: true });
      const s = stranger();
      assert.equal((await post(signed(complained(s)))).status, 200);
      assert.deepEqual(await suppressions(s), ["complaint"]);
    });

    it("a delivery that does not verify writes nothing: a wrong key, a stale timestamp, no signature", async () => {
      const m = await member();
      const wrongKey = signed(complained(m.email), { key: randomBytes(24) });
      assert.equal((await post(wrongKey)).status, 400);
      const stale = signed(complained(m.email), { timestamp: Math.floor(Date.now() / 1000) - 3600 });
      assert.equal((await post(stale)).status, 400);
      const unsigned = await request(createApp()).post(WEBHOOK).set("content-type", "application/json").send(JSON.stringify(complained(m.email)));
      assert.equal(unsigned.status, 400);
      assert.deepEqual(await suppressions(m.email), []);
      assert.equal((await db.select().from(emailWebhookEventsTable).where(eq(emailWebhookEventsTable.eventId, wrongKey.id))).length, 0);
    });

    it("with no secret configured, a delivery is refused for Resend to retry, and nothing is written", async () => {
      const m = await member();
      delete process.env.RESEND_WEBHOOK_SECRET;
      try {
        assert.equal((await post(signed(complained(m.email)))).status, 503);
      } finally {
        process.env.RESEND_WEBHOOK_SECRET = SECRET;
      }
      assert.deepEqual(await suppressions(m.email), []);
    });

    it("only a complaint or a permanent bounce means anything", () => {
      assert.equal(suppressionReasonOf({ type: "email.delivered" }), null);
      assert.equal(suppressionReasonOf({ type: "email.bounced", data: { bounce: { type: "permanent" } } }), "hard_bounce");
      assert.equal(suppressionReasonOf({ type: "email.bounced", data: {} }), null);
    });
  });

  describe("the delivery gate, for suppressed addresses", () => {
    beforeEach(() => {
      queue = `${QUEUE_PREFIX}${randomUUID().slice(0, 8)}`;
      sent = [];
      _resetResendAuthDisabledForTests();
      mock.method(Resend.prototype, "post", async (_path: string, entity: Record<string, unknown>) => {
        sent.push({ to: String(entity["to"]), subject: String(entity["subject"]) });
        return { data: { id: `re_${randomUUID().slice(0, 8)}` }, error: null, headers: null };
      });
      registerJobHandler(queue, emailJobHandler, { executionLimitMs: 5 * 60_000, recoveryProtocol: EMAIL_RECOVERY_PROTOCOL, fastReclaim: true, retriesRecover: true });
    });
    afterEach(() => mock.restoreAll());
    const tick = () => asyncJobsTick(db, new Date(), { queues: [queue] });

    it("list and invite mail to a bounced or complained address is skipped; account mail still goes", async () => {
      const complainer = await member();
      const bouncer = await member();
      // Suppressed after the emails were queued, with the choices still on: the gate reads the suppression at send time.
      const ids = {
        fotd: await enqueue(complainer.email, "fact_of_the_day", complainer.id),
        news: await enqueue(bouncer.email, "product_news", bouncer.id),
        invite: await enqueue(bouncer.email, "share_invite"),
        reset: await enqueue(complainer.email, "password_reset", complainer.id),
        verify: await enqueue(bouncer.email, "email_verification", bouncer.id),
      };
      await db.transaction(async (tx) => {
        await suppressAddress(tx, complainer.email, "complaint");
        await suppressAddress(tx, bouncer.email, "hard_bounce");
      });
      await tick(); await tick();
      for (const id of [ids.fotd, ids.news, ids.invite]) assert.deepEqual(await resultOf(id), { status: "done", result: { skipped: true, reason: "recipient_suppressed" } });
      assert.deepEqual(sent.map((s) => s.to).sort(), [bouncer.email, complainer.email].sort(), "only the two account emails are sent");
    });

    it("an invite block withholds invites only: list mail to the same address still goes", async () => {
      const m = await member();
      await db.transaction((tx) => suppressAddress(tx, m.email, "invite_block"));
      const invite = await enqueue(m.email, "share_invite");
      const fotd = await enqueue(m.email, "fact_of_the_day", m.id);
      await tick(); await tick();
      assert.deepEqual(await resultOf(invite), { status: "done", result: { skipped: true, reason: "recipient_suppressed" } });
      assert.deepEqual(sent.map((s) => s.to), [m.email]);
      assert.equal((await resultOf(fotd)).status, "done");
    });
  });

  describe("turning a list back on while the address is blocked", () => {
    it("Profile refuses with the reason, says it on read, and still lets a list be turned off", async () => {
      const m = await member();
      await db.transaction((tx) => suppressAddress(tx, m.email, "complaint"));
      const app = createApp();
      const auth = `Bearer ${await sessionFor(m.id)}`;
      const read = await request(app).get("/api/users/me/email-choices").set("authorization", auth);
      assert.equal(read.body.blocked.reason, "complaint");
      assert.match(read.body.blocked.message, /spam report/);
      const off = await request(app).put("/api/users/me/email-choices").set("authorization", auth).send({ topic: "product_news", subscribed: false });
      assert.equal(off.status, 200, JSON.stringify(off.body));
      const on = await request(app).put("/api/users/me/email-choices").set("authorization", auth).send({ topic: "product_news", subscribed: true });
      assert.equal(on.status, 409);
      assert.equal(on.body.blocked.reason, "complaint");
      assert.equal((await readChoices(db, m.id)).product_news, false);
    });

    it("the unsubscribe page's Undo is refused the same way, and changes nothing", async () => {
      const m = await member();
      const token = (await issueMemberListToken(db, m.id, m.email))!;
      const app = createApp();
      assert.equal((await request(app).post("/api/email/unsubscribe").send({ token, topic: "fact_of_the_day", subscribed: false })).status, 200);
      await db.transaction((tx) => suppressAddress(tx, m.email, "hard_bounce"));
      const undo = await request(app).post("/api/email/unsubscribe").send({ token, topic: "fact_of_the_day", subscribed: true });
      assert.equal(undo.status, 409);
      assert.deepEqual(undo.body, { error: "blocked", reason: "hard_bounce" });
      assert.equal((await readChoices(db, m.id)).fact_of_the_day, false);
    });

    it("lock order: while a report holds the address, an Undo waits without holding the choice rows, then is refused (PR #1506 round 1)", async () => {
      const m = await member();
      const token = (await issueMemberListToken(db, m.id, m.email))!;
      const app = createApp();
      assert.equal((await request(app).post("/api/email/unsubscribe").send({ token, topic: "fact_of_the_day", subscribed: false })).status, 200);
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      let rowsFree: boolean | null = null;
      const report = db.transaction(async (tx) => {
        await suppressAddress(tx, m.email, "complaint");
        await gate;
        // The Undo is waiting by now. If it held the choice rows, this would fail at once.
        try {
          await tx.execute(sql`SELECT 1 FROM email_list_choices WHERE user_id = ${m.id} FOR UPDATE NOWAIT`);
          rowsFree = true;
        } catch {
          rowsFree = false;
          throw new Error("the Undo held the choice rows");
        }
      });
      await new Promise((r) => setTimeout(r, 100));
      const undo = request(app).post("/api/email/unsubscribe").send({ token, topic: "fact_of_the_day", subscribed: true }).then((res) => res);
      await new Promise((r) => setTimeout(r, 300));
      release();
      await report;
      const res = await undo;
      assert.equal(rowsFree, true);
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal((await readChoices(db, m.id)).fact_of_the_day, false);
    });

    it("a bounce is on the old address: after the member changes to a working one, the lists can be turned on", async () => {
      const m = await member();
      await db.transaction((tx) => suppressAddress(tx, m.email, "hard_bounce"));
      await db.update(usersTable).set({ email: `new_${m.email}` }).where(eq(usersTable.id, m.id));
      const on = await request(createApp()).put("/api/users/me/email-choices").set("authorization", `Bearer ${await sessionFor(m.id)}`).send({ topic: "product_news", subscribed: true });
      assert.equal(on.status, 200, JSON.stringify(on.body));
      assert.equal(on.body.blocked, null);
    });
  });

  describe("the invite block", () => {
    it("each address has one invite token, reused; it blocks and unblocks invites and nothing else", async () => {
      const m = await member();
      const token = await issueInviteToken(db, m.email.toUpperCase());
      assert.equal(await issueInviteToken(db, m.email), token, "the same token for the same address");
      assert.equal(await resolveMemberListToken(db, token), null, "never a member's list token");
      const app = createApp();
      const read = await request(app).post("/api/email/unsubscribe/invites").send({ token });
      assert.deepEqual(read.body, { address: m.email, blocked: false });
      const block = await request(app).post("/api/email/unsubscribe/invites").send({ token, blocked: true });
      assert.deepEqual(block.body, { address: m.email, blocked: true });
      assert.deepEqual(await suppressions(m.email), ["invite_block"]);
      assert.deepEqual(await readChoices(db, m.id), { fact_of_the_day: true, product_news: true }, "a member's list choices are untouched");
      assert.equal((await request(app).post("/api/email/unsubscribe").send({ token })).status, 404, "the list endpoint does not take an invite token");
      const unblock = await request(app).post("/api/email/unsubscribe/invites").send({ token, blocked: false });
      assert.deepEqual(unblock.body, { address: m.email, blocked: false });
      assert.deepEqual(await suppressions(m.email), []);
      await db.delete(emailAddressTokensTable).where(eq(emailAddressTokensTable.token, token));
    });

    it("refuses a member's list token, an unknown one and a malformed body", async () => {
      const m = await member();
      const listToken = (await issueMemberListToken(db, m.id, m.email))!;
      const app = createApp();
      assert.equal((await request(app).post("/api/email/unsubscribe/invites").send({ token: listToken, blocked: true })).status, 404);
      assert.equal((await request(app).post("/api/email/unsubscribe/invites").send({ token: "x".repeat(32) })).status, 404);
      assert.equal((await request(app).post("/api/email/unsubscribe/invites").send({ token: listToken, blocked: "yes" })).status, 400);
      assert.deepEqual(await suppressions(m.email), []);
    });

    it("every share invite carries the block link, in its HTML and text", () => {
      const url = inviteBlockUrl("https://overhype.me", "T".repeat(32));
      assert.equal(url, `https://overhype.me/stop-invites#t=${"T".repeat(32)}`);
      for (const kind of ["page", "overhype", "ai_image"] as const) {
        const e = buildShareInviteEmail("Alex", "https://overhype.me/facts/1", "Sam", kind, url);
        assert.ok(e.html!.includes(`href="${url}"`), kind);
        assert.ok(e.html!.includes("Don&#39;t send me these"), kind);
        assert.ok(e.text.includes(`Don't send me these: ${url}`), kind);
      }
    });

    it("the page is excepted from the geography rule, exactly, and loads nothing but its endpoint; reports from any place still arrive", () => {
      assert.ok(EXCEPTED_PATHS.includes("/stop-invites"));
      assert.ok(EXCEPTED_PATHS.includes(WEBHOOK));
      assert.ok(cloudflareRedirectExpression().includes(`and http.request.uri.path ne "/stop-invites"`));
      const page = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../overhype-me/public/stop-invites.html"), "utf8");
      assert.ok(!/<script[^>]+src=/i.test(page), "no external script");
      assert.ok(!/<link[^>]+rel=["']?stylesheet/i.test(page), "no external style");
      assert.deepEqual([...page.matchAll(/fetch\(([^,]+),/g)].map((x) => x[1]!.trim()), ["ENDPOINT"]);
      assert.ok(page.includes('var ENDPOINT = "/api/email/unsubscribe/invites";'));
      assert.ok(page.includes('credentials: "omit"'));
    });
  });

  after(async () => {
    // Backstop: the webhook test's stranger addresses and any token rows left by a failure.
    await db.delete(emailAddressTokensTable).where(and(eq(emailAddressTokensTable.kind, "invite"), like(emailAddressTokensTable.addressNormalized, `${USER_PREFIX}%`)));
  });
});
