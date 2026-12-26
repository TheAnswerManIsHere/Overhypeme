/**
 * @purpose The dev admin shortcut's cookie stays in step with its Bearer token, through the real app: an admin request answered by the token gives the browser that session's cookie when its own is missing or a member's, after which a cookie-only request (all an <img> can make) is answered as the admin. Never in production or with the shortcut off, never for a member's token, a stale token or a matching cookie, and never on a read a signing-in page makes. The same holds on the member reads that hand out a member's own private pictures (Issue #2078), the Facts page's among them.
 * @subsystem accounts-auth
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, SESSION_COOKIE, type SessionData } from "../lib/auth.js";

const ENV_KEYS = ["ENABLE_DEV_ADMIN_LOGIN", "APP_ENVIRONMENT", "NODE_ENV", "REPLIT_DEPLOYMENT"] as const;
const ADMIN = `tdac-${randomUUID()}`;
const MEMBER = `tdac-${randomUUID()}`;
// The member picture route: 404 for an admin (no such item), 401 or 403 for anyone else.
const PICTURE = `/api/admin/users/${MEMBER}/content/image?kind=ai_image&key=1`;
const TAB = `/api/admin/users/${MEMBER}/content`;

let adminSid: string;
let memberSid: string;
let savedEnv: Record<string, string | undefined>;

const sessionFor = (id: string) => createSession({ user: { id } as unknown as SessionData["user"], access_token: "" }, id);
const cookieSet = (res: request.Response): string | undefined =>
  ((res.headers["set-cookie"] as unknown as string[] | undefined) ?? []).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
function get(path: string, a: { bearer?: string; cookie?: string }) {
  const r = request(createApp()).get(path);
  if (a.bearer) r.set("Authorization", `Bearer ${a.bearer}`);
  if (a.cookie) r.set("Cookie", `${SESSION_COOKIE}=${a.cookie}`);
  return r;
}

describe("the dev admin shortcut's cookie follows its token", () => {
  before(async () => {
    const common = { emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" };
    await db.insert(usersTable).values([
      { id: ADMIN, email: `${ADMIN}@test.local`, isAdmin: true, ...common },
      { id: MEMBER, email: `${MEMBER}@test.local`, ...common },
    ] as (typeof usersTable.$inferInsert)[]);
    adminSid = await sessionFor(ADMIN);
    memberSid = await sessionFor(MEMBER);
  });
  after(async () => { await db.delete(usersTable).where(inArray(usersTable.id, [ADMIN, MEMBER])); });
  beforeEach(() => {
    savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    process.env.ENABLE_DEV_ADMIN_LOGIN = "true";
    delete process.env.APP_ENVIRONMENT;
    delete process.env.NODE_ENV;
    delete process.env.REPLIT_DEPLOYMENT;
  });
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  for (const [name, cookie] of [["missing", () => undefined], ["a member's", () => memberSid]] as const) {
    it(`with the cookie ${name}, the tab's read restores it and its pictures are answered as the admin`, async () => {
      const before = await get(PICTURE, { cookie: cookie() });
      assert.ok([401, 403].includes(before.status), `refused first: ${before.status}`);

      const tab = await get(TAB, { bearer: adminSid, cookie: cookie() });
      assert.equal(tab.status, 200, tab.text);
      const set = cookieSet(tab);
      assert.ok(set, "the answer sets the session cookie");
      for (const attribute of ["HttpOnly", "Secure", "SameSite=None", "Path=/"]) assert.ok(set.includes(attribute), attribute);

      const restored = set.slice(`${SESSION_COOKIE}=`.length).split(";")[0]!;
      const picture = await get(PICTURE, { cookie: restored });
      assert.equal(picture.status, 404, "past the admin gate, as an <img> would be");
    });
  }

  it("sets nothing when the cookie already matches, for a member's token, or for a stale token beside a good cookie", async () => {
    assert.equal(cookieSet(await get(TAB, { bearer: adminSid, cookie: adminSid })), undefined);
    const member = await get(TAB, { bearer: memberSid });
    assert.ok([401, 403].includes(member.status));
    assert.equal(cookieSet(member), undefined);
    const stale = await get(TAB, { bearer: "no-such-session", cookie: adminSid });
    assert.equal(stale.status, 200);
    assert.equal(cookieSet(stale), undefined);
  });

  // Issue #2078: the Facts page named the administrator's own AI Image, and its picture was refused.
  for (const path of [
    "/api/facts/hero-pictures?ids=1",
    "/api/member-pictures",
    "/api/users/me/ai-images?imageType=member_picture",
    "/api/users/me/overhypes",
    "/api/users/me/uploads",
    "/api/users/me/liked",
    "/api/users/me/recently-deleted",
    "/api/ai-images/no-such-slug",
    "/api/overhypes/no-such-slug",
  ]) {
    it(`a member page's read restores it too: ${path}`, async () => {
      for (const cookie of [undefined, memberSid]) {
        const res = await get(path, { bearer: adminSid, cookie });
        assert.ok(cookieSet(res)?.startsWith(`${SESSION_COOKIE}=${adminSid};`), `${cookie ? "a member's" : "no"} cookie: ${res.status}`);
      }
      assert.equal(cookieSet(await get(path, { bearer: adminSid, cookie: adminSid })), undefined, "already matching");
      assert.equal(cookieSet(await get(path, { bearer: memberSid })), undefined, "a member's token");
    });
  }

  it("after the Facts page's read, the administrator's own picture route answers its picture tag as them", async () => {
    const picture = "/api/overhypes/ai-user/image?storagePath=%2Fobjects%2Fnone.png&size=screen";
    assert.equal((await get(picture, {})).status, 401, "refused as signed out before");
    const sid = cookieSet(await get("/api/facts/hero-pictures?ids=1", { bearer: adminSid }))?.slice(`${SESSION_COOKIE}=`.length).split(";")[0];
    assert.equal((await get(picture, { cookie: sid })).status, 403, "past the sign-in check: this made-up file is nobody's");
  });

  it("sets nothing on the reads a signing-in page makes, so a new sign-in's cookie is never replaced by its own page", async () => {
    for (const path of ["/api/auth/user", "/api/auth/email-status", "/api/users/me"]) {
      const res = await get(path, { bearer: adminSid, cookie: memberSid });
      assert.equal(res.status, 200, path);
      assert.equal(cookieSet(res), undefined, path);
    }
  });

  it("sets nothing with the shortcut off, or in production even with its flag on", async () => {
    const off: Array<Partial<Record<(typeof ENV_KEYS)[number], string>>> = [{ ENABLE_DEV_ADMIN_LOGIN: "false" }, { APP_ENVIRONMENT: "production" }, { APP_ENVIRONMENT: "staging" }, { APP_ENVIRONMENT: "preview" }, { REPLIT_DEPLOYMENT: "1" }];
    for (const env of off) {
      const app = createApp();
      const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
      Object.assign(process.env, env);
      try {
        const res = await request(app).get(TAB).set("Authorization", `Bearer ${adminSid}`);
        assert.equal(res.status, 200, JSON.stringify(env));
        assert.equal(cookieSet(res), undefined, JSON.stringify(env));
        const facts = await request(app).get("/api/facts/hero-pictures?ids=1").set("Authorization", `Bearer ${adminSid}`);
        assert.equal(facts.status, 200, JSON.stringify(env));
        assert.equal(cookieSet(facts), undefined, JSON.stringify(env));
      } finally {
        for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      }
    }
  });
});
