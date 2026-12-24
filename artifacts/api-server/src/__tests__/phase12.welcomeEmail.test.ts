/**
 * Launch Phase 12, increment 3 — the welcome email (plan
 * docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Welcome email*; Testing Plan,
 * "Welcome: one per completed onboarding, none on rollback, none on a second
 * completion attempt"; Issue #1493). Through the real onboarding route and its
 * transaction; the welcome's queue row is written under the test key so it can
 * be counted, never delivered.
 */
process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

import { describe, it, before, after, afterEach } from "node:test";
import { LIST_WORDING_VERSION } from "../routes/onboarding.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { db } from "@workspace/db";
import { asyncJobsTable, creditLedgerTable, usersTable } from "@workspace/db/schema";
import { and, eq, like, sql } from "drizzle-orm";
import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { requiredLegalVersions } from "../lib/legalAcceptance.js";
import { SUSPENSION_PERMITTED_KINDS, type EmailJobPayload } from "../lib/email.js";
import { emailClassOf } from "../lib/emailKinds.js";
import { __setWelcomeTestSeams, buildWelcomeEmail } from "../lib/welcomeEmail.js";
import { nextPictureIsFree } from "../lib/credits/ledger.js";

const USER_PREFIX = "t-p12wel-";
const COMPLETE = (opts: { marketingOptIn?: boolean; displayName?: string } = {}) => {
  const d = new Date();
  return {
    displayName: opts.displayName ?? "Raena Franklin",
    pronouns: "she/her",
    dobYear: String(d.getUTCFullYear() - 30), dobMonth: "1", dobDay: "1",
    listChoices: { fact_of_the_day: opts.marketingOptIn ?? true, product_news: opts.marketingOptIn ?? true },
    listWordingVersion: LIST_WORDING_VERSION,
    captchaToken: "dev-bypass",
    legalAcceptance: requiredLegalVersions(),
  };
};

async function newMember(): Promise<{ id: string; email: string }> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  const email = `${id}@test.local`;
  await db.insert(usersTable).values({ id, email, firstName: "Raena", emailVerifiedAt: new Date() });
  return { id, email };
}

async function bearer(userId: string): Promise<string> {
  const data: SessionData = { user: { id: userId } as unknown as SessionData["user"], access_token: "t" };
  return createSession(data, userId);
}

async function welcomes(email: string): Promise<EmailJobPayload[]> {
  const rows = await db.select({ payload: asyncJobsTable.payload }).from(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' = ${email}`, sql`${asyncJobsTable.payload}->>'kind' = 'welcome'`));
  return rows.map((r) => r.payload as EmailJobPayload);
}

async function complete(userId: string, body = COMPLETE()) {
  return request(createApp()).post("/api/users/me/onboarding").set("authorization", `Bearer ${await bearer(userId)}`).send(body);
}

async function cleanup(): Promise<void> {
  await db.delete(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' LIKE ${USER_PREFIX + "%"}`));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

let restore: () => void = () => {};
// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("the welcome email", () => {
  before(async () => {
    await cleanup();
    restore = __setWelcomeTestSeams({ insertUnderTestKey: true });
  });
  afterEach(() => { __setWelcomeTestSeams({ afterQueued: null }); });
  after(async () => {
    restore();
    await cleanup();
  });

  describe("the welcome email, queued at onboarding completion", () => {
    it("completing onboarding queues exactly one welcome, in the member's name, as account mail with tagged links", async () => {
      const m = await newMember();
      const res = await complete(m.id);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const rows = await welcomes(m.email);
      assert.equal(rows.length, 1);
      const message = rows[0]!.delivery!.message!;
      assert.equal(message.subject, "You're in, Raena Franklin. Here's what you can do.");
      assert.ok(message.html.includes("Raena Franklin, welcome to Overhype.me."));
      assert.ok(message.text.includes("utm_source=email&utm_medium=email&utm_campaign=welcome"), "first-party links carry the campaign tags");
      assert.ok(message.text.includes("/profile?utm_source=email&utm_medium=email&utm_campaign=welcome#email"), "the preferences link, tagged");
      assert.ok(!rows[0]!.memberId, "account mail is not bound to a list choice");
      assert.deepEqual(emailClassOf("welcome"), { class: "account" });
    });

    it("a second completion attempt queues no second welcome", async () => {
      const m = await newMember();
      assert.equal((await complete(m.id)).status, 200);
      await complete(m.id);
      assert.equal((await welcomes(m.email)).length, 1);
    });

    it("a member who declined marketing email still gets the welcome (Q4: 1)", async () => {
      const m = await newMember();
      assert.equal((await complete(m.id, COMPLETE({ marketingOptIn: false }))).status, 200);
      assert.equal((await welcomes(m.email)).length, 1);
    });

    it("a completion that rolls back leaves no welcome and no completed onboarding", async () => {
      const m = await newMember();
      __setWelcomeTestSeams({ afterQueued: async () => { throw new Error("the completion fails after the welcome was queued"); } });
      const res = await complete(m.id);
      assert.ok(res.status >= 500, `expected a failure, got ${res.status}`);
      assert.equal((await welcomes(m.email)).length, 0, "the welcome rolled back with the completion");
      const [u] = await db.select({ done: usersTable.onboardingCompletedAt }).from(usersTable).where(eq(usersTable.id, m.id));
      assert.equal(u!.done, null);
      // The retry, once the fault is gone, completes and welcomes once.
      __setWelcomeTestSeams({ afterQueued: null });
      assert.equal((await complete(m.id)).status, 200);
      assert.equal((await welcomes(m.email)).length, 1);
    });

    it("is not on the list of kinds a suspended account still receives: the existing rule holds it back", () => {
      assert.equal(SUSPENSION_PERMITTED_KINDS.has("welcome"), false);
    });
  });

  describe("the welcome's words", () => {
    it("says the first picture is free exactly when the member's next picture is free", async () => {
      const m = await newMember();
      const free = await nextPictureIsFree(m.id);
      const grants = await db.select().from(creditLedgerTable).where(and(eq(creditLedgerTable.userId, m.id), eq(creditLedgerTable.kind, "free_grant")));
      assert.equal(free, grants.length > 0, "the answer follows the ledger");
      assert.equal(free, true, "a newly verified member holds the free credit (granted by trigger, migration 0173)");
      assert.equal((await complete(m.id)).status, 200);
      const text = (await welcomes(m.email))[0]!.delivery!.message!.text;
      assert.equal(text.includes("2. Make a picture — your first one is free."), free);
      assert.equal(text.includes("2. Make a picture.\n"), !free);
    });

    it("follows the agreed draft, and reads 'Make a picture' without the free clause when the picture is not free", () => {
      const withFree = buildWelcomeEmail("Raena", { freePicture: true, siteBaseUrl: "https://overhype.me" });
      assert.equal(withFree.text, [
        "Raena, welcome to Overhype.me.",
        "",
        "Every fact here can star anyone. Three things to try:",
        "",
        "1. Put a friend's name on a fact and send it to them. That's the whole idea.",
        "2. Make a picture — your first one is free.",
        "3. Write your own fact and see if it makes the cut.",
        "",
        "Find a fact: https://overhype.me/",
        "",
        "You're getting this because you just created an Overhype.me account.",
        "Choose which emails you get: https://overhype.me/profile#email",
      ].join("\n"));
      const without = buildWelcomeEmail("Raena", { freePicture: false, siteBaseUrl: "https://overhype.me" });
      assert.ok(without.text.includes("2. Make a picture.\n"));
      assert.ok(!without.text.includes("free"));
      assert.ok(without.html.includes("Find a fact"));
    });

    it("escapes the name in the HTML and keeps the subject to one line", () => {
      const { subject, html } = buildWelcomeEmail(`<img src=x onerror=alert(1)>\nBob & "Al"`, { freePicture: true, siteBaseUrl: "https://overhype.me" });
      assert.ok(!html.includes("<img src=x"));
      assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt; Bob &amp; &quot;Al&quot;, welcome to Overhype.me."));
      assert.ok(!subject.includes("\n"));
    });
  });
});
