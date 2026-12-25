/**
 * The permission chokepoint.
 * ────────────────────────────────────────────────────────────────────────────
 * This module is the ONLY code permitted to read the Feature Permission Grid
 * (`ENTITLEMENT_GRID`, in code since launch Phase 13, increment 6). Everything else asks it a question about a
 * *principal*, never about a tier string.
 *
 * WHY THE TIER-KEYED LOOKUP IS PRIVATE. `hasFeature(tier, key)` used to be
 * exported and callable from route code. That is exactly how PR #402
 * reproduced: the Overhype builder mapped `admin → legendary` client-side and
 * offered a Private pill, while `createOverhypeRecord` resolved the same
 * entitlement from the tier column, found `registered`, and coerced the Overhype
 * public. Two surfaces, two vocabularies, no chokepoint. `hasFeature` is now
 * module-private and `scripts/check-permission-chokepoint.mjs` fails the build
 * if any file outside this one references it.
 *
 * UNION, NEVER OVERRIDE. A principal's feature set is
 *   features(their tier) ∪ (isAdmin ? features('admin') : ∅)
 * so an admin who also holds a paid Legendary entitlement never *loses* a
 * feature by being an admin.
 *
 * FAILS CLOSED. An unknown tier, an unknown feature key, or an error
 * denies. `can()` never throws into route code.
 *
 * WHAT IS NOT HERE. Operational privileges (admin console, user management,
 * moderation, config editing) are NOT grid features — they stay on
 * `requireRole('admin')` over `realUserRole`. That separation is what makes
 * admin lockout impossible by configuration: nothing that grants console
 * access lives in the grid.
 *
 * @purpose The permission chokepoint: the only module that reads the tier feature grid, resolving a principal's features as the union of its tier and admin rows; the can and requireFeature gates fail closed; the grid itself is a code constant; also the read-only matrix the Features page shows, and the code-derived grid revision.
 * @subsystem membership
 */

import { type Request, type Response, type NextFunction } from "express";
import crypto from "node:crypto";
import { db } from "@workspace/db";
import { featureFlagsTable } from "@workspace/db/schema";
import { logger } from "./logger";

// ── The feature vocabulary ───────────────────────────────────────────────────

/**
 * Every boolean product entitlement the grid governs.
 *
 * `engine_experiments` is deliberately absent: it has no grid rows and is
 * gated by a hardcoded admin-only predicate. Plan 3 replaces it wholesale, and
 * partially migrating it here is explicitly out of scope.
 *
 * `beta_overlay` is deliberately absent too: launch Phase 5 (0121) put its
 * rows in place, off for every tier, with nothing reading them until a beta
 * ships; migration 0222 retired them with the rest of the stored grid. Whoever
 * ships that beta adds it here and to `ENTITLEMENT_GRID`, and gates on
 * `can(principal, "beta_overlay")`.
 *
 * `overhype_upload_photo` is deliberately absent — a dead row no code ever read,
 * retired by this plan's migration. Its values encoded only the
 * registered-vs-unregistered distinction that authentication already enforces,
 * so photo-upload Overhype creation is an identity prerequisite, not an
 * entitlement. Every row in this grid should be a real dial.
 *
 * `overhype_ai_background` was kept here once, rightly: a row whose reader is dead
 * is not the same as a row whose capability is dead, and its capability (the
 * AI Background Picker's generate routes) was live. Launch Phase 4 then
 * deleted the capability itself — the picker with the legacy studio (removal
 * 1), the last route it gated with PuLID (removal 3) — so migration 0104
 * retired it beside `overhype_pulid_stylize`.
 *
 * `comment_captcha_bypass` went when the comment challenge did (David,
 * 2026-12-22): nobody signed in meets one, so there was nothing to bypass.
 */
export const FEATURE_KEYS = [
  "overhype_private_visibility",
  "overhype_rate_limit_high",
  "fact_submit_captcha_bypass",
  "fact_submit_rate_limit_bypass",
  "ads_free",
  // Leave "overhype.me" off an Overhype or an AI Image (Q41, decisions.md 2026-11-25; migration 0181).
  "remove_watermark",
  // Pick the five styled looks for an AI Image; a member's free picture may use any look (Q80: 3; Phase 17
  // plan 3, L1; migration 0237).
  "styled_looks",
  // Put the star in one of our outfits; a member's free picture may wear any (Issue #2281; migration 0252).
  "virtual_outfits",
  // Enlarge one of your own AI Images once for its full-screen view and download (Phase 17 plan 3, M1;
  // migration 0239).
  "max_it",
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

const FEATURE_KEY_SET: ReadonlySet<string> = new Set(FEATURE_KEYS);

export function isFeatureKey(value: string): value is FeatureKey {
  return FEATURE_KEY_SET.has(value);
}

/** The four columns the grid is keyed on. */
export const GRID_TIERS = ["unregistered", "registered", "legendary", "admin"] as const;
export type GridTier = (typeof GRID_TIERS)[number];

export function isGridTier(value: string): value is GridTier {
  return (GRID_TIERS as readonly string[]).includes(value);
}

// ── Shapes ───────────────────────────────────────────────────────────────────

/**
 * `limit` is always `null` in this plan — every feature here is boolean. The
 * shape is typed this way from the start because a boolean feature is the
 * degenerate case of a metered one, so Plan 2 extends a working shape instead
 * of migrating one, with no client-side breaking change when metered rows
 * arrive.
 */
export interface Entitlement {
  allowed: boolean;
  limit: number | null;
}

/**
 * Who is asking. A principal object rather than a bare tier string is the seam
 * Plan 2 (`isTester`) and any future impersonation work slot into.
 */
export interface Principal {
  tier: string;
  isAdmin: boolean;
}

export const ANONYMOUS_PRINCIPAL: Principal = { tier: "unregistered", isAdmin: false };

/** Server-internal. The wire format is a plain object — see `toWireEntitlements`. */
export type EntitlementMap = Map<FeatureKey, Entitlement>;

export interface ResolvedEntitlements {
  entitlements: EntitlementMap;
  gridRevision: number;
}

// ── Principal construction ───────────────────────────────────────────────────

/**
 * Builds the principal for a request. Used EVERYWHERE a principal is built,
 * including the snapshot persisted with queued work.
 *
 * This deliberately does NOT copy `req.user`'s two fields. `req.user.membershipTier`
 * is never toggle-aware: "view as user" flips `isAdmin` to `false` but leaves
 * `membershipTier` at the account's real paid tier (`authMiddleware.ts:122-140`).
 * A naive `{ tier: req.user.membershipTier, isAdmin: req.user.isAdmin }` would
 * give a legendary-holding admin in preview mode `{tier: "legendary", isAdmin: false}`
 * — which still resolves every Legendary feature, defeating the whole point of
 * the preview.
 *
 * `adminModeDisabled` is derived rather than re-read from the session: an
 * account is previewing exactly when it is a real admin whose effective admin
 * flag is off. Deriving it also keeps the mode admin-only by construction — a
 * non-admin session carrying a stale `adminModeDisabled` must not have its tier
 * silently dropped to `registered`.
 */
export function principalFromRequest(req: Request): Principal {
  if (!req.isAuthenticated()) return ANONYMOUS_PRINCIPAL;
  return principalFromUser(req.user);
}

export function principalFromUser(user: {
  membershipTier?: string | null;
  isAdmin?: boolean | null;
  isRealAdmin?: boolean | null;
}): Principal {
  const isRealAdmin = !!user.isRealAdmin;
  const isAdmin = !!user.isAdmin;
  const previewingAsUser = isRealAdmin && !isAdmin;
  return {
    tier: previewingAsUser ? "registered" : (user.membershipTier ?? "unregistered"),
    isAdmin,
  };
}

/**
 * Identifies a principal for cache-revalidation purposes. Changes whenever the
 * principal changes — a lapsing entitlement, an admin grant/revoke, a
 * view-as-user toggle, or a different account entirely — none of which move the
 * grid revision.
 */
export function principalFingerprint(principal: Principal, userId: string | null): string {
  return crypto
    .createHash("sha256")
    .update(`${userId ?? "anon"}\0${principal.tier}\0${principal.isAdmin ? "1" : "0"}`)
    .digest("hex")
    .slice(0, 32);
}

// ── The grid ─────────────────────────────────────────────────────────────────

/**
 * The Feature Permission Grid, in code (launch Phase 13, increment 6; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *The entitlement grid becomes a
 * code constant*). Each tier lists the features it grants; a feature it does
 * not list it denies. These are the cells production's
 * `tier_feature_permissions` held on 2026-12-07 (read-only, through the Replit
 * connector): paying members and admins have every feature, free members and
 * visitors none. Migration 0222 refuses to retire the table's rows if any
 * stored cell differs from this, so no grant changes on the move.
 *
 * A change is a code change and a deploy; the Features page shows the grid and
 * edits nothing.
 */
export const ENTITLEMENT_GRID: Readonly<Record<GridTier, readonly FeatureKey[]>> = {
  unregistered: [],
  registered: [],
  legendary: [...FEATURE_KEYS],
  admin: [...FEATURE_KEYS],
};

interface GridSnapshot {
  /** tier → featureKey → enabled */
  byTier: Map<string, Map<string, boolean>>;
  gridRevision: number;
}

/**
 * The grid's version, which clients poll to know their entitlements are
 * current: derived from the grid itself, so it changes only when a release
 * changes the grid. 31 bits of a SHA-256, a plain JSON integer.
 */
const GRID_REVISION = Number.parseInt(
  crypto
    .createHash("sha256")
    .update(JSON.stringify(GRID_TIERS.map((tier) => [tier, [...ENTITLEMENT_GRID[tier]].sort()])))
    .digest("hex")
    .slice(0, 8),
  16,
) & 0x7fffffff;

const SNAPSHOT: GridSnapshot = {
  byTier: new Map(
    GRID_TIERS.map((tier) => [tier, new Map(FEATURE_KEYS.map((key) => [key, ENTITLEMENT_GRID[tier].includes(key)]))]),
  ),
  gridRevision: GRID_REVISION,
};

/** The grid. Async so its callers did not move when it left the database. */
async function loadSnapshot(): Promise<GridSnapshot> {
  return SNAPSHOT;
}

/**
 * The tier-keyed lookup. PRIVATE ON PURPOSE — see the module header. Route code
 * asks `can(principal, key)`; nothing outside this module gets to pick a tier
 * string by hand.
 */
function hasFeature(snap: GridSnapshot, tier: string, featureKey: string): boolean {
  return snap.byTier.get(tier)?.get(featureKey) ?? false;
}

// ── Resolution ───────────────────────────────────────────────────────────────

/**
 * The full entitlement set for a principal, stamped with the revision it was
 * computed from.
 *
 * The map is TOTAL over `FEATURE_KEYS` regardless of what the database holds:
 * a key with no row resolves to `allowed: false`. That is what makes a missing
 * row deny rather than crash, and what lets the client render a complete lock
 * state without knowing which rows happen to exist.
 *
 * Throws on a database error. `can()` catches and denies; payload endpoints
 * surface it rather than serving an all-denied map as if it were the real
 * answer.
 */
export async function resolveEntitlements(principal: Principal): Promise<ResolvedEntitlements> {
  const snap = await loadSnapshot();

  const entitlements: EntitlementMap = new Map();
  for (const key of FEATURE_KEYS) {
    const ownTier = hasFeature(snap, principal.tier, key);
    const adminOverlay = principal.isAdmin ? hasFeature(snap, "admin", key) : false;
    entitlements.set(key, {
      // Union, never override: the admin overlay can only ADD.
      allowed: ownTier || adminOverlay,
      limit: null,
    });
  }

  return { entitlements, gridRevision: snap.gridRevision };
}

/**
 * The question every gate asks. Never throws — a database error, an unknown
 * key, or a missing row all deny.
 */
export async function can(principal: Principal, featureKey: string): Promise<boolean> {
  if (!isFeatureKey(featureKey)) {
    logger.warn({ featureKey }, "[featureAccess] unknown feature key — denying");
    return false;
  }
  try {
    const { entitlements } = await resolveEntitlements(principal);
    return entitlements.get(featureKey)?.allowed ?? false;
  } catch (err) {
    logger.error({ err, featureKey }, "[featureAccess] resolution failed — denying");
    return false;
  }
}

/**
 * Always `null` in this plan — every feature here is boolean. Plan 2 populates
 * it for metered rows. Present now so call sites and the wire format do not
 * change shape when it does.
 */
export async function limitFor(_principal: Principal, _featureKey: FeatureKey): Promise<number | null> {
  return null;
}

/** The wire format. `res.json()` serializes a native Map as `{}`. */
export function toWireEntitlements(entitlements: EntitlementMap): Record<string, Entitlement> {
  const out: Record<string, Entitlement> = {};
  for (const [key, value] of entitlements) out[key] = value;
  return out;
}

// ── The authorization snapshot for queued work ───────────────────────────────

/**
 * What authorized a piece of queued work, resolved at SUBMISSION time.
 *
 * Persisting only the principal would not be enough: calling `can()` again at
 * execution time resolves against whatever the grid says *then*, which is the
 * opposite of "authorized as of submission". So the resolved boolean DECISION
 * for each feature that job type gates travels with the job, and the background
 * path reads it rather than re-resolving.
 *
 * Accepted consequence, deliberately: a feature revoked while a job is in
 * flight still completes that one job.
 */
export interface AuthorizationSnapshot {
  tier: string;
  isAdmin: boolean;
  decisions: Record<string, boolean>;
  resolvedAt: string;
  /**
   * Only ever set by the backfill in migration 0099, for rows created before
   * this column existed. A live writer emitting this would be defeating the
   * column's purpose.
   */
  predatesPlan?: boolean;
}

export function buildAuthorizationSnapshot(
  principal: Principal,
  decisions: Record<string, boolean>,
): AuthorizationSnapshot {
  return {
    tier: principal.tier,
    isAdmin: principal.isAdmin,
    decisions,
    resolvedAt: new Date().toISOString(),
  };
}

/**
 * Reads one decision back out of a persisted snapshot. Fails closed: a row that
 * predates the column, a malformed snapshot, or a key the snapshot never
 * recorded all deny rather than falling back to a fresh resolution — falling
 * back is exactly the re-derivation this mechanism exists to prevent.
 */
export function decisionFromSnapshot(
  snapshot: unknown,
  featureKey: FeatureKey,
): boolean {
  if (typeof snapshot !== "object" || snapshot === null) return false;
  const decisions = (snapshot as AuthorizationSnapshot).decisions;
  if (typeof decisions !== "object" || decisions === null) return false;
  return decisions[featureKey] === true;
}

// ── Middleware ───────────────────────────────────────────────────────────────

export interface RequireFeatureOptions {
  /** Preserves each gate's existing client-facing error code. */
  errorCode?: string;
  message?: string;
  /** Set when the capability additionally requires being signed in. */
  requireAuth?: boolean;
}

/**
 * Express gate. The read gate and the write gate must be ONE expression
 * evaluated once — a control rendered from one check and validated by another
 * is precisely PR #402's shape.
 */
export function requireFeature(featureKey: FeatureKey, options: RequireFeatureOptions = {}) {
  const { errorCode = "feature_not_entitled", message, requireAuth = true } = options;

  return async function featureMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
    if (requireAuth && !req.isAuthenticated()) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const allowed = await can(principalFromRequest(req), featureKey);
    if (!allowed) {
      res.status(403).json({ error: errorCode, ...(message ? { message } : {}), feature: featureKey });
      return;
    }
    next();
  };
}

// ── The Features page ────────────────────────────────────────────────────────

/** The grid as the read-only Features page shows it: every feature's label, and every cell. */
export async function getAllTierFeatureMatrix(): Promise<{
  features: Array<{ key: string; displayName: string; description: string | null }>;
  permissions: Array<{ tier: string; featureKey: string; enabled: boolean }>;
}> {
  const labels = new Map(
    (await db.select().from(featureFlagsTable).orderBy(featureFlagsTable.key)).map((f) => [f.key, f]),
  );
  return {
    features: FEATURE_KEYS.map((key) => ({
      key,
      displayName: labels.get(key)?.displayName ?? key,
      description: labels.get(key)?.description ?? null,
    })),
    permissions: GRID_TIERS.flatMap((tier) =>
      FEATURE_KEYS.map((featureKey) => ({ tier, featureKey, enabled: ENTITLEMENT_GRID[tier].includes(featureKey) })),
    ),
  };
}

/** The current grid revision, without resolving anything. */
export async function getGridRevision(): Promise<number> {
  const snap = await loadSnapshot();
  return snap.gridRevision;
}
