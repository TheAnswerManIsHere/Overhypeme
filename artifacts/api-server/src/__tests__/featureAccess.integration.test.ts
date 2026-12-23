/**
 * Integration tests for lib/featureAccess.ts — the permission chokepoint.
 *
 * Since launch Phase 13, increment 6 the grid is a code constant
 * (`ENTITLEMENT_GRID`), so nothing here writes a cell: the union, monotonicity,
 * completeness and fail-closed properties are proven over the grid in code,
 * and `settingsRegistry.test.ts` and `migration0222.settingsIntoCode.test.ts`
 * prove it equals the grid production held.
 *
 * Covers plan tests 1 (union), 2 (own-tier monotonicity / the PR #402
 * regression), 3 (no orphans, no unreachable keys), 4 (fail-closed) and 10
 * (row-set completeness).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { db } from "@workspace/db";
import { featureFlagsTable, tierFeaturePermissionsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

import {
  FEATURE_KEYS,
  GRID_TIERS,
  ANONYMOUS_PRINCIPAL,
  can,
  getAllTierFeatureMatrix,
  getGridRevision,
  principalFromUser,
  principalFingerprint,
  resolveEntitlements,
  toWireEntitlements,
  ENTITLEMENT_GRID,
  type Principal,
} from "../lib/featureAccess.js";

const registered: Principal = { tier: "registered", isAdmin: false };
const legendary: Principal = { tier: "legendary", isAdmin: false };
/** An admin whose own stored tier is `registered` — the common real case. */
const registeredAdmin: Principal = { tier: "registered", isAdmin: true };
/** An admin who also holds a paid entitlement. */
const legendaryAdmin: Principal = { tier: "legendary", isAdmin: true };


// ── Test 1 — union semantics ─────────────────────────────────────────────────

describe("union semantics", () => {
  it("an admin resolves a superset of what their own tier alone resolves", async () => {
    for (const tier of ["unregistered", "registered", "legendary"] as const) {
      const plain = await resolveEntitlements({ tier, isAdmin: false });
      const asAdmin = await resolveEntitlements({ tier, isAdmin: true });

      for (const key of FEATURE_KEYS) {
        const plainAllowed = plain.entitlements.get(key)!.allowed;
        const adminAllowed = asAdmin.entitlements.get(key)!.allowed;
        assert.ok(
          !plainAllowed || adminAllowed,
          `${tier}/${key}: admin overlay removed an entitlement the tier already had`,
        );
      }
    }
  });

  it("the admin overlay ADDS rather than replaces", async () => {
    // `meme_private_visibility` is off for registered and on for admin, so a
    // registered admin gets it purely from the overlay.
    assert.equal(await can(registered, "meme_private_visibility"), false);
    assert.equal(await can(registeredAdmin, "meme_private_visibility"), true);
  });
});

// ── Test 2 — the PR #402 regression, generalised ─────────────────────────────

describe("own-tier monotonicity (PR #402)", () => {
  it("being an admin never makes an account worse off, for any key or tier", async () => {
    for (const tier of GRID_TIERS) {
      for (const key of FEATURE_KEYS) {
        const withoutAdmin = await can({ tier, isAdmin: false }, key);
        const withAdmin = await can({ tier, isAdmin: true }, key);
        assert.ok(
          !withoutAdmin || withAdmin,
          `${tier}/${key}: adding the admin overlay revoked an entitlement`,
        );
      }
    }
  });

  it("PR #402 itself: an admin may set a meme private", async () => {
    // The named regression case. The builder offered admins a Private pill and
    // the save path resolved `meme_private_visibility` from the tier column,
    // found `registered`, and coerced the meme public.
    assert.equal(await can(registeredAdmin, "meme_private_visibility"), true);
  });
});

// ── Test 3 — reachability and orphans ────────────────────────────────────────

describe("grid completeness", () => {
  it("every key the resolver consults exists in the grid with a complete four-row set", async () => {
    const { permissions } = await getAllTierFeatureMatrix();
    for (const key of FEATURE_KEYS) {
      const tiers = new Set(
        permissions.filter((p) => p.featureKey === key).map((p) => p.tier),
      );
      for (const tier of GRID_TIERS) {
        assert.ok(tiers.has(tier), `${key} is missing its ${tier} row`);
      }
    }
  });

  it("no grid key is unreachable — every feature except the declared exception is consulted", async () => {
    // This is the test that would have caught `meme_upload_photo`, and it now
    // fails if a future migration reintroduces an unread row.
    const features = await db.select({ key: featureFlagsTable.key }).from(featureFlagsTable);
    const consulted = new Set<string>(FEATURE_KEYS);
    // `engine_experiments` is the Plan-3-owned exception; `beta_overlay` is
    // launch Phase 5's dormant row, read by nothing until a beta ships (0121).
    // `comment_captcha_bypass` left the code with the comment challenge (W32, Issue #1566); its label row is
    // retired by the walk's next migration (W24), which removes this exception with it.
    const declaredExceptions = new Set(["engine_experiments", "beta_overlay", "comment_captcha_bypass"]);

    for (const feature of features) {
      if (declaredExceptions.has(feature.key)) continue;
      assert.ok(
        consulted.has(feature.key),
        `${feature.key} is in the grid but no code reads it — either wire it up or retire it`,
      );
    }
  });

  it("meme_upload_photo and its tier rows are gone", async () => {
    // Retired because no code read it AND no user action corresponded to it —
    // its values encoded only the registered-vs-unregistered distinction that
    // authentication already enforces. Re-deleting is a no-op; a second
    // invocation of the backfill is exercised under "migration observability".
    const flags = await db
      .select({ key: featureFlagsTable.key })
      .from(featureFlagsTable)
      .where(eq(featureFlagsTable.key, "meme_upload_photo"));
    assert.equal(flags.length, 0, "meme_upload_photo should have been retired");

    const perms = await db
      .select({ tier: tierFeaturePermissionsTable.tier })
      .from(tierFeaturePermissionsTable)
      .where(eq(tierFeaturePermissionsTable.featureKey, "meme_upload_photo"));
    assert.equal(perms.length, 0, "meme_upload_photo tier rows should have been retired");
  });

  it("meme_pulid_stylize and meme_ai_background are retired with PuLID", async () => {
    // A dead reader is not a dead capability, which is why meme_ai_background
    // once survived meme_upload_photo's retirement. Launch Phase 4 deleted the
    // capability itself (removals 1 and 3), so both rows go (migration 0104).
    for (const key of ["meme_pulid_stylize", "meme_ai_background"]) {
      const flags = await db
        .select({ key: featureFlagsTable.key })
        .from(featureFlagsTable)
        .where(eq(featureFlagsTable.key, key));
      assert.equal(flags.length, 0, `${key} should have been retired`);
      assert.ok(
        !(FEATURE_KEYS as readonly string[]).includes(key),
        `and the resolver must not consult ${key}`,
      );
    }
  });
});

// ── Test 4 — fail-closed ─────────────────────────────────────────────────────

describe("fails closed", () => {
  it("an unknown feature key denies", async () => {
    assert.equal(await can(legendaryAdmin, "no_such_feature"), false);
  });

  it("an unknown tier denies every feature rather than throwing", async () => {
    const { entitlements } = await resolveEntitlements({ tier: "no_such_tier", isAdmin: false });
    for (const key of FEATURE_KEYS) {
      assert.ok(entitlements.has(key), `${key} missing from a resolved map`);
      assert.equal(entitlements.get(key)!.allowed, false, `${key} is denied`);
    }
  });

  it("anonymous callers resolve the unregistered row-set, not a crash", async () => {
    const { entitlements } = await resolveEntitlements(ANONYMOUS_PRINCIPAL);
    assert.equal(entitlements.size, FEATURE_KEYS.length);
    for (const key of FEATURE_KEYS) {
      assert.equal(entitlements.get(key)!.allowed, false, `${key} should be denied to anonymous`);
    }
  });
});

// ── Principal normalization ──────────────────────────────────────────────────

describe("principal normalization", () => {
  it("view-as-user normalizes to registered, not to the account's own paid tier", async () => {
    // A legendary-holding admin in preview mode. `membershipTier` is NOT
    // toggle-aware, so the naive read would leave them on `legendary` and every
    // Legendary feature would still resolve.
    const previewing = principalFromUser({
      membershipTier: "legendary",
      isAdmin: false,
      isRealAdmin: true,
    });
    assert.deepEqual(previewing, { tier: "registered", isAdmin: false });
    assert.equal(await can(previewing, "meme_private_visibility"), false);
  });

  it("an admin not previewing keeps their own tier and the overlay", async () => {
    const normal = principalFromUser({
      membershipTier: "legendary",
      isAdmin: true,
      isRealAdmin: true,
    });
    assert.deepEqual(normal, { tier: "legendary", isAdmin: true });
  });

  it("a non-admin is never dropped to registered by a stale preview flag", async () => {
    const plainLegendary = principalFromUser({
      membershipTier: "legendary",
      isAdmin: false,
      isRealAdmin: false,
    });
    assert.deepEqual(plainLegendary, { tier: "legendary", isAdmin: false });
  });

  it("the fingerprint moves when the principal moves, and only then", () => {
    const a = principalFingerprint({ tier: "registered", isAdmin: false }, "u1");
    assert.equal(a, principalFingerprint({ tier: "registered", isAdmin: false }, "u1"));
    assert.notEqual(a, principalFingerprint({ tier: "legendary", isAdmin: false }, "u1"));
    assert.notEqual(a, principalFingerprint({ tier: "registered", isAdmin: true }, "u1"));
    assert.notEqual(a, principalFingerprint({ tier: "registered", isAdmin: false }, "u2"));
    assert.notEqual(a, principalFingerprint({ tier: "registered", isAdmin: false }, null));
  });
});

// ── The grid lives in code ───────────────────────────────────────────────────

describe("the grid in code", () => {
  it("grants paying members and admins every feature, and free members and visitors none (production, 2026-12-07)", async () => {
    assert.deepEqual(ENTITLEMENT_GRID.unregistered, []);
    assert.deepEqual(ENTITLEMENT_GRID.registered, []);
    assert.deepEqual([...ENTITLEMENT_GRID.legendary].sort(), [...FEATURE_KEYS].sort());
    assert.deepEqual([...ENTITLEMENT_GRID.admin].sort(), [...FEATURE_KEYS].sort());
    for (const key of FEATURE_KEYS) {
      assert.equal(await can(legendary, key), true, `legendary/${key}`);
      assert.equal(await can(registered, key), false, `registered/${key}`);
      assert.equal(await can(registeredAdmin, key), true, `a registered admin gets ${key} from the overlay`);
    }
  });

  it("the Features page shows the grid in code, labelled from feature_flags", async () => {
    const { features, permissions } = await getAllTierFeatureMatrix();
    assert.deepEqual(features.map((f) => f.key), [...FEATURE_KEYS]);
    assert.equal(permissions.length, GRID_TIERS.length * FEATURE_KEYS.length);
    for (const p of permissions) {
      assert.equal(p.enabled, (ENTITLEMENT_GRID as Record<string, readonly string[]>)[p.tier]!.includes(p.featureKey));
    }
  });

  it("the revision is stable for the life of a release", async () => {
    assert.equal(await getGridRevision(), await getGridRevision());
    assert.equal((await resolveEntitlements(legendary)).gridRevision, await getGridRevision());
  });
});

describe("wire format", () => {
  it("serializes to a plain object — a native Map would go out as {}", async () => {
    const { entitlements } = await resolveEntitlements(legendary);
    const wire = toWireEntitlements(entitlements);
    assert.equal(JSON.stringify(new Map([["a", 1]])), "{}", "premise: Maps serialize to {}");
    const parsed = JSON.parse(JSON.stringify(wire)) as Record<string, { allowed: boolean; limit: number | null }>;
    for (const key of FEATURE_KEYS) {
      assert.ok(key in parsed, `${key} missing from the wire payload`);
      assert.equal(typeof parsed[key]!.allowed, "boolean");
      assert.equal(parsed[key]!.limit, null, "every feature in this plan is boolean");
    }
  });
});
