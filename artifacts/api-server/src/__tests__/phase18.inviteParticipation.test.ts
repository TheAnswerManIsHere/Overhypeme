/**
 * @purpose Proves the participation side of the invite gate (launch Phase 18, increment 1; plan PLAN_PHASE18_SEED.md, *Testing Plan*): an account eligible in every other way that came in without an invite reads as `uninvited` and is refused a contribution with INVITE_REQUIRED, while it still reads as itself; an account that joined by invite and an admin with the tick and no invite are unaffected; and an existing session is refused at its next write, because eligibility is computed per request from the row. The route-by-route inventory is phase5.verifiedActorGate.test.ts's.
 * @subsystem accounts-auth
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { db } from "@workspace/db";
import { seedInvitesTable, usersTable } from "@workspace/db/schema";
import { inArray, like } from "drizzle-orm";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const PREFIX = "t-p18part-";

async function account(opts: { invited?: boolean; isAdmin?: boolean } = {}): Promise<{ id: string; sid: string }> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, isActive: true, isAdmin: opts.isAdmin ?? false,
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  await acceptCurrentLegal(id);
  if (opts.invited) await joinBySeedInvite(id);
  const data: SessionData = { user: { id } as unknown as SessionData["user"], access_token: "t" };
  return { id, sid: await createSession(data, id) };
}

const write = (sid: string) => request(createApp()).patch("/api/users/me").set("authorization", `Bearer ${sid}`).send({ pronouns: "they/them" });
const me = (sid: string) => request(createApp()).get("/api/auth/user").set("authorization", `Bearer ${sid}`);

describe("participation follows the invite the account joined with (launch Phase 18)", () => {
  after(async () => {
    const ids = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${PREFIX}%`))).map((r) => r.id);
    if (ids.length) {
      await db.delete(seedInvitesTable).where(inArray(seedInvitesTable.joinedUserId, ids));
      await db.delete(usersTable).where(inArray(usersTable.id, ids));
    }
  });

  it("an account in without an invite reads as itself, marked uninvited, and is refused a contribution with INVITE_REQUIRED", async () => {
    const { id, sid } = await account();
    const read = await me(sid);
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.equal(read.body.user.id, id, "it reads as itself");
    assert.equal(read.body.user.eligibility, "uninvited");
    const refused = await write(sid);
    assert.equal(refused.status, 403);
    assert.equal(refused.body.code, "INVITE_REQUIRED");
    assert.doesNotMatch(refused.body.error, /wrong|violat|ban/i, "the refusal never says the account did anything wrong");
  });

  it("an account that joined by invite is eligible and its write reaches the handler", async () => {
    const { sid } = await account({ invited: true });
    assert.equal((await me(sid)).body.user.eligibility, "eligible");
    const res = await write(sid);
    assert.notEqual(res.body?.code, "INVITE_REQUIRED", JSON.stringify(res.body));
  });

  it("an admin with the tick and no invite is exempt", async () => {
    const { sid } = await account({ isAdmin: true });
    assert.equal((await me(sid)).body.user.eligibility, "eligible");
    assert.notEqual((await write(sid)).body?.code, "INVITE_REQUIRED");
  });

  it("an existing session is refused at its next write once the account holds no invite, and admitted once it does", async () => {
    const { id, sid } = await account();
    assert.equal((await write(sid)).body.code, "INVITE_REQUIRED", "the session made before any invite is refused");
    await joinBySeedInvite(id);
    assert.notEqual((await write(sid)).body?.code, "INVITE_REQUIRED", "eligibility is read per request, so the same session is admitted");
  });
});
