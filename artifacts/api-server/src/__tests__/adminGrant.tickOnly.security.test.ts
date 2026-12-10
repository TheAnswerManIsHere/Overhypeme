/**
 * Launch Phase 18, increment 1 (Q38: 1): the stored `is_admin` tick is the one
 * admin grant. An account holding the formerly coded bootstrap address, even
 * verified, and an account named in `ADMIN_USER_IDS` are not admins by any of
 * the checks: the request answer (`loadRequestUserRow` + `requestUserOf`), the
 * row answer (`isRealAdminRow`, and support viewing's `isAdministrator`), and
 * the SQL answer (`isRealAdminSql`) the admin-population counts read. A ticked
 * account is an admin by every one.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { and, eq, like } from "drizzle-orm";

import { DEV_ADMIN_EMAIL } from "../lib/auth.js";
import { isRealAdminRow, isRealAdminSql } from "../lib/adminIdentity.js";
import { isAdministrator } from "../lib/supportViewing.js";
import { loadRequestUserRow, requestUserOf } from "../lib/authUser.js";

const PREFIX = "tadmintick-";

async function account(values: { email?: string; isAdmin?: boolean }): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: values.email ?? `${id}@test.local`, isAdmin: values.isAdmin ?? false, isActive: true, emailVerifiedAt: new Date() });
  return id;
}

async function isAdminEverywhere(id: string): Promise<{ request: boolean; row: boolean; support: boolean; sql: boolean }> {
  const loaded = await loadRequestUserRow(id);
  assert.ok(loaded, "the account loads");
  const [row] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  const [counted] = await db.select({ id: usersTable.id }).from(usersTable).where(and(eq(usersTable.id, id), isRealAdminSql()));
  return {
    request: !!requestUserOf(loaded, {}).isRealAdmin,
    row: isRealAdminRow(row!),
    support: isAdministrator(row!),
    sql: !!counted,
  };
}

const NONE = { request: false, row: false, support: false, sql: false };
const ALL = { request: true, row: true, support: true, sql: true };

describe("the admin tick is the one admin grant (Q38: 1)", () => {
  after(async () => { await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)); });

  it("a verified, unticked account holding the former bootstrap address is not an admin by any check", async () => {
    // The address is unique; free it for this test (the fixture that needs it recreates it).
    await db.delete(usersTable).where(eq(usersTable.email, DEV_ADMIN_EMAIL));
    const id = await account({ email: DEV_ADMIN_EMAIL });
    assert.deepEqual(await isAdminEverywhere(id), NONE);
  });

  it("an unticked account named in ADMIN_USER_IDS is not an admin by any check", async () => {
    const id = await account({});
    const prior = process.env["ADMIN_USER_IDS"];
    process.env["ADMIN_USER_IDS"] = id;
    try {
      assert.deepEqual(await isAdminEverywhere(id), NONE);
    } finally {
      if (prior === undefined) delete process.env["ADMIN_USER_IDS"]; else process.env["ADMIN_USER_IDS"] = prior;
    }
  });

  it("a ticked account is an admin by every check", async () => {
    const id = await account({ isAdmin: true });
    assert.deepEqual(await isAdminEverywhere(id), ALL);
  });
});
