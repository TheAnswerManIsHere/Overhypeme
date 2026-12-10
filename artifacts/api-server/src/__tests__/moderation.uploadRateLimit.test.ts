/**
 * Integration test for the upload rate limit. Talks to the real test DB
 * via @workspace/db. Each test bumps the shared `rate_limit_counters`
 * table with a unique user id so it does not interfere with parallel runs.
 *
 * The test asserts:
 *   - The 24h window is honored (count grows monotonically, never expires).
 *   - The free-tier and legendary-tier limits come from code (CODE_SETTINGS;
 *     Issue #1707) and are applied per the user's membershipTier.
 *   - Real admins are exempt (limit = MAX_SAFE_INTEGER).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { db } from "@workspace/db";
import { rateLimitCountersTable, adminConfigTable } from "@workspace/db/schema";
import { eq, like, sql } from "drizzle-orm";

import { checkUploadRateLimit, getDailyUploadLimit } from "../lib/moderation/uploadRateLimit.js";
import { bustConfigCache } from "../lib/adminConfig.js";
import { CODE_SETTINGS } from "../lib/codeSettings.js";

const TEST_USER_PREFIX = "tmurl-";

async function clean() {
  await db.delete(rateLimitCountersTable).where(like(rateLimitCountersTable.keyRaw, `%${TEST_USER_PREFIX}%`));
}

describe("moderation/uploadRateLimit", () => {
  before(async () => {
    bustConfigCache();
    await clean();
  });
  after(async () => {
    await clean();
  });

  describe("getDailyUploadLimit", () => {
    it("admins get an effectively unlimited cap", async () => {
      const limit = await getDailyUploadLimit("registered", true);
      assert.ok(limit > 1_000_000);
    });
    it("registered users get the registered cap", async () => {
      const limit = await getDailyUploadLimit("registered", false);
      assert.ok(limit > 0 && limit <= 100, `expected free cap, got ${limit}`);
    });
    it("legendary users get the legendary cap", async () => {
      const reg = await getDailyUploadLimit("registered", false);
      const leg = await getDailyUploadLimit("legendary", false);
      assert.ok(leg > reg, `legendary (${leg}) should be strictly higher than registered (${reg})`);
    });
  });

  describe("checkUploadRateLimit", () => {
    it("counts attempts and rejects past the limit in code", async () => {
      // The cap lives in code (Issue #1707), and a stored row no longer
      // changes it: one planted at 2 is ignored.
      await db
        .insert(adminConfigTable)
        .values({ key: "upload_rate_limit_registered_per_day", value: "2", label: "Upload rate limit (registered/day)" })
        .onConflictDoUpdate({ target: adminConfigTable.key, set: { value: "2" } });
      bustConfigCache();
      try {
        const userId = `${TEST_USER_PREFIX}${Date.now()}-${Math.random()}`;
        const results = [];
        for (let i = 0; i <= CODE_SETTINGS.uploadDailyLimitFree; i++) {
          results.push(await checkUploadRateLimit({ userId, membershipTier: "registered", isAdmin: false }));
        }
        assert.equal(results[0]!.limit, CODE_SETTINGS.uploadDailyLimitFree);
        assert.ok(results.slice(0, -1).every((r) => r.allowed), "every upload up to the cap is allowed");
        assert.equal(results.at(-1)!.allowed, false, "the one past the cap is refused");
      } finally {
        await db.delete(adminConfigTable).where(eq(adminConfigTable.key, "upload_rate_limit_registered_per_day"));
        bustConfigCache();
      }
    });
  });
});
