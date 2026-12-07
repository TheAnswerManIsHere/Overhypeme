/**
 * The short settings page (launch Phase 13, increment 6; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Settings into code and the
 * hardening*): `GET /admin/config` lists exactly the incident levers with their
 * bounds in code; `PATCH /admin/config/:key` writes only a lever, inside its
 * bounds, and refuses everything that moved into code, every running-state
 * switch and the entitlement grid.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Express } from "express";
import request from "supertest";
import { db } from "@workspace/db";
import { adminConfigTable, usersTable } from "@workspace/db/schema";
import { eq, inArray, like } from "drizzle-orm";
import adminRouter from "../routes/admin.js";
import { bustConfigCache } from "../lib/adminConfig.js";
import { MOVED_SETTINGS, RETIRED_SETTING_KEYS, RUNNING_STATE_KEYS, SETTINGS_LEVERS } from "../lib/settingsRegistry.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const USER_PREFIX = "tlever-";
const NUMERIC_LEVERS = SETTINGS_LEVERS.filter((l) => l.dataType !== "boolean").map((l) => l.key);
let app: Express;
let saved: Array<{ key: string; value: string }> = [];

const stored = async (key: string) =>
  (await db.select({ value: adminConfigTable.value }).from(adminConfigTable).where(eq(adminConfigTable.key, key)))[0]?.value ?? null;

before(async () => {
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, membershipTier: "registered", isAdmin: true });
  app = buildTestApp({ kind: "authenticated", userId: id }, adminRouter);
  saved = await db.select({ key: adminConfigTable.key, value: adminConfigTable.value }).from(adminConfigTable)
    .where(inArray(adminConfigTable.key, NUMERIC_LEVERS));
});

after(async () => {
  await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, NUMERIC_LEVERS));
  for (const r of saved) await db.insert(adminConfigTable).values({ key: r.key, value: r.value, label: r.key });
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  bustConfigCache();
});

describe("GET /admin/config", () => {
  it("lists exactly the levers, in order, with the bounds written in code", async () => {
    const res = await request(app).get("/api/admin/config");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((r: { key: string }) => r.key), SETTINGS_LEVERS.map((l) => l.key));
    for (const [i, lever] of SETTINGS_LEVERS.entries()) {
      assert.equal(res.body[i].minValue, lever.min ?? null);
      assert.equal(res.body[i].maxValue, lever.max ?? null);
      assert.equal(res.body[i].dataType, lever.dataType);
    }
  });

  it("shows a lever whose row is absent at the value its reader falls back to", async () => {
    await db.delete(adminConfigTable).where(eq(adminConfigTable.key, "upload_rate_limit_registered_per_day"));
    bustConfigCache();
    const res = await request(app).get("/api/admin/config");
    const row = res.body.find((r: { key: string }) => r.key === "upload_rate_limit_registered_per_day");
    assert.equal(row.value, "20");
  });
});

describe("PATCH /admin/config/:key", () => {
  it("writes a lever inside its bounds, creating the row when it is absent", async () => {
    await db.delete(adminConfigTable).where(eq(adminConfigTable.key, "upload_rate_limit_legendary_per_day"));
    const res = await request(app).patch("/api/admin/config/upload_rate_limit_legendary_per_day").send({ value: "150" });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(await stored("upload_rate_limit_legendary_per_day"), "150");
  });

  it("refuses an out-of-bounds or non-canonical lever value with 400 and writes nothing", async () => {
    await request(app).patch("/api/admin/config/upload_rate_limit_registered_per_day").send({ value: "20" });
    for (const value of ["0", "1001", "1e3", "2.5", "", "x".repeat(200)]) {
      const res = await request(app).patch("/api/admin/config/upload_rate_limit_registered_per_day").send({ value });
      assert.equal(res.status, 400, `${JSON.stringify(value)} is refused`);
    }
    const res = await request(app).patch("/api/admin/config/budget_per_credit_ceiling_usd").send({ value: "100.5" });
    assert.equal(res.status, 400);
    assert.equal(await stored("upload_rate_limit_registered_per_day"), "20");
  });

  it("refuses every setting that moved into code or was retired, with 403", async () => {
    for (const key of [...Object.keys(MOVED_SETTINGS), ...RETIRED_SETTING_KEYS]) {
      const res = await request(app).patch(`/api/admin/config/${encodeURIComponent(key)}`).send({ value: "1" });
      assert.equal(res.status, 403, key);
    }
  });

  it("refuses every running-state switch, with 403", async () => {
    for (const key of RUNNING_STATE_KEYS) {
      const res = await request(app).patch(`/api/admin/config/${key}`).send({ value: "true" });
      assert.equal(res.status, 403, key);
    }
  });

  it("answers 404 for a key it has never heard of, and 400 for an oversized one", async () => {
    assert.equal((await request(app).patch("/api/admin/config/no_such_setting").send({ value: "1" })).status, 404);
    assert.equal((await request(app).patch(`/api/admin/config/${"k".repeat(101)}`).send({ value: "1" })).status, 400);
  });
});

describe("PATCH /admin/feature-flags", () => {
  it("refuses: the grid lives in code", async () => {
    const res = await request(app).patch("/api/admin/feature-flags").send({ tier: "registered", featureKey: "ads_free", enabled: true });
    assert.equal(res.status, 403);
  });
});
