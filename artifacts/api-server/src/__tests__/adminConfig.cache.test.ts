/**
 * The settings cache (launch Phase 13, increment 6; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *The settings cache*): it reads
 * once per expiry, and a load that began before a save is never stored.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { adminConfigTable } from "@workspace/db/schema";
import { bustConfigCache, getConfigString } from "../lib/adminConfig.js";

const KEY = "stripe_check_removal_brake";

describe("the settings cache", () => {
  // The sharded runner clones structure only, so the lever's row is seeded here.
  before(async () => {
    await db.insert(adminConfigTable).values({ key: KEY, value: "5", label: KEY })
      .onConflictDoUpdate({ target: adminConfigTable.key, set: { value: "5" } });
    bustConfigCache();
  });

  after(async () => {
    await db.update(adminConfigTable).set({ value: "5" }).where(eq(adminConfigTable.key, KEY));
    bustConfigCache();
  });

  it("serves concurrent misses from one query", async () => {
    bustConfigCache();
    const original = pool.query.bind(pool);
    let selects = 0;
    // Count the queries that reach the pool while ten readers miss together.
    (pool as unknown as { query: typeof pool.query }).query = ((...args: Parameters<typeof pool.query>) => {
      const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string })?.text ?? "";
      if (/from "admin_config"/i.test(text)) selects++;
      return original(...args);
    }) as typeof pool.query;
    try {
      await Promise.all(Array.from({ length: 10 }, () => getConfigString(KEY, "x")));
    } finally {
      (pool as unknown as { query: typeof pool.query }).query = original;
    }
    assert.equal(selects, 1);
  });

  it("never stores a load that began before a save: the next read sees the saved value", async () => {
    await db.update(adminConfigTable).set({ value: "5" }).where(eq(adminConfigTable.key, KEY));
    bustConfigCache();
    // A reader's load reads the old rows, then is held until after a save
    // lands and busts — the stale-fill race, made deterministic.
    const original = pool.query.bind(pool);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let held = false;
    (pool as unknown as { query: typeof pool.query }).query = ((...args: Parameters<typeof pool.query>) => {
      const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string })?.text ?? "";
      const result = original(...args);
      if (!held && /from "admin_config"/i.test(text)) {
        held = true;
        return (result as unknown as Promise<unknown>).then(async (rows) => { await gate; return rows; });
      }
      return result;
    }) as typeof pool.query;
    let racing: Promise<string>;
    try {
      racing = getConfigString(KEY, "x");
      await new Promise((r) => setTimeout(r, 50));
      await db.update(adminConfigTable).set({ value: "21" }).where(eq(adminConfigTable.key, KEY));
      bustConfigCache();
    } finally {
      (pool as unknown as { query: typeof pool.query }).query = original;
      release();
    }
    assert.ok(held, "the load was held across the save");
    assert.equal(await racing, "5", "the racing reader saw the rows it read");
    assert.equal(await getConfigString(KEY, "x"), "21", "the older load was not stored");
  });

  it("a setting with no row reads as the caller's default", async () => {
    assert.equal(await getConfigString("no_such_setting", "the default"), "the default");
  });

  it("a failed load is not cached: the next read queries again", async () => {
    bustConfigCache();
    const original = pool.query.bind(pool);
    let failed = false;
    // Only the settings read fails: this file shares its process with others.
    (pool as unknown as { query: typeof pool.query }).query = ((...args: Parameters<typeof pool.query>) => {
      const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string })?.text ?? "";
      if (!failed && /from "admin_config"/i.test(text)) {
        failed = true;
        return Promise.reject(new Error("transient"));
      }
      return original(...args);
    }) as typeof pool.query;
    try {
      assert.equal(await getConfigString(KEY, "fallback"), "fallback");
    } finally {
      (pool as unknown as { query: typeof pool.query }).query = original;
    }
    assert.notEqual(await getConfigString(KEY, "fallback"), "fallback");
  });
});
