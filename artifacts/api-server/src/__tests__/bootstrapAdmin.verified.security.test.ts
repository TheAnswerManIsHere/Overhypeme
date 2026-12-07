/**
 * The coded bootstrap address grants admin only to an account whose email is
 * verified. An unverified account holding it — anyone can register an address
 * they do not own — is not an admin by any of the three checks: the request
 * answer (`loadRequestUserRow` + `requestUserOf`), the row answer
 * (`isRealAdminRow`, and support viewing's `isAdministrator`), and the SQL
 * answer (`isRealAdminSql`) the admin-population counts read.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { and, eq, like } from "drizzle-orm";

import { BOOTSTRAP_ADMIN_EMAIL } from "../lib/auth.js";
import { isRealAdminRow, isRealAdminSql } from "../lib/adminIdentity.js";
import { isAdministrator } from "../lib/supportViewing.js";
import { loadRequestUserRow, requestUserOf } from "../lib/authUser.js";

const PREFIX = "tbootverify-";

async function holderOfBootstrap(verifiedAt: Date | null): Promise<string> {
  // The address is unique; free it for this test (and restore nothing: the
  // fixture that needs it recreates it).
  await db.delete(usersTable).where(eq(usersTable.email, BOOTSTRAP_ADMIN_EMAIL));
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: BOOTSTRAP_ADMIN_EMAIL, isAdmin: false, isActive: true, emailVerifiedAt: verifiedAt });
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

describe("the bootstrap address grants admin only once verified", () => {
  after(async () => { await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)); });

  it("an unverified account holding the address is not an admin by any check", async () => {
    const id = await holderOfBootstrap(null);
    assert.deepEqual(await isAdminEverywhere(id), { request: false, row: false, support: false, sql: false });
  });

  it("the address in another letter case, unverified, is not an admin either", async () => {
    const id = await holderOfBootstrap(null);
    await db.update(usersTable).set({ email: BOOTSTRAP_ADMIN_EMAIL.toUpperCase() }).where(eq(usersTable.id, id));
    assert.deepEqual(await isAdminEverywhere(id), { request: false, row: false, support: false, sql: false });
  });

  it("a verified account holding the address is an admin by every check", async () => {
    const id = await holderOfBootstrap(new Date());
    assert.deepEqual(await isAdminEverywhere(id), { request: true, row: true, support: true, sql: true });
  });
});
