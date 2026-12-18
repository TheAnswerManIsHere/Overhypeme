/**
 * Seed the two ordinary E2E accounts — one free, one paid — for browser and
 * API tests (Launch Phase 2, increment 2; #631), and their per-worker copies
 * (CI Phase 2a, Issue #1971: `workerCopies` in the definitions, the addresses
 * from `e2e-test-accounts.mjs`), each set up exactly as the original.
 *
 * - Both are ordinary local accounts with a verified email and a password,
 *   signed in through the real `/api/auth/local-login` entry point, never
 *   through the dev-admin backdoor.
 * - The paid account is paid the way a real comp is: an admin grant written by
 *   `applyAdminGrant` (entitlement row + history + derived-tier recompute),
 *   granted by the bootstrap admin. The tier is never set directly.
 * - The account definitions live in `e2e-test-accounts.json`, which the
 *   Playwright helper reads too, so the two cannot drift.
 *
 * Refuses any database not marked as a test database (`@workspace/db/test-database`)
 * and any production or deployment environment: these accounts carry a
 * password published in this repository.
 *
 * Idempotent: an existing account keeps its row and has its password and
 * verification restored; a duplicate grant is a no-op.
 *
 * Run: pnpm --filter @workspace/api-server exec tsx scripts/seed-e2e-test-accounts.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { testDatabaseRefusal } from "@workspace/db/test-database";

import { isProductionEnv } from "../src/lib/env";

const databaseRefusal = await testDatabaseRefusal(process.env);
const refusals = [
  ...(databaseRefusal ? [databaseRefusal] : []),
  ...(isProductionEnv() ? ["this is a production environment (NODE_ENV=production or REPLIT_DEPLOYMENT=1)"] : []),
];
if (refusals.length > 0) {
  console.error(`[seed-e2e-test-accounts] refusing to seed:\n${refusals.map((r) => `  - ${r}`).join("\n")}`);
  process.exit(1);
}

interface AccountDefinition {
  email: string;
  displayName: string;
  firstName: string;
  lastName: string;
  pronouns: string;
}

const definitions = JSON.parse(
  fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "e2e-test-accounts.json"), "utf8"),
) as {
  password: string;
  free: AccountDefinition;
  paid: AccountDefinition;
  workerCopies: { count: number };
  invitePool: { tokenSeed: string; size: number; firstName: string; lastName: string };
};
const { accountCopy } = (await import("./e2e-test-accounts.mjs")) as {
  accountCopy: (def: AccountDefinition, k: number) => AccountDefinition;
};
const copies = Array.from({ length: definitions.workerCopies.count }, (_, k) => k);

// Only after the refusals: these imports reach the database.
const bcrypt = (await import("bcryptjs")).default;
const { db, usersTable } = await import("@workspace/db");
const { and, eq, inArray, isNull } = await import("drizzle-orm");
const { ensureBootstrapAdmin } = await import("./lib/bootstrapAdmin");
const { authorizeAdminGrant } = await import("../src/lib/entitlementVerification");
const { applyAdminGrant } = await import("../src/lib/membershipSources");
const { recordLegalAcceptance } = await import("../src/lib/legalAcceptance");
const { seedInvitesTable } = await import("@workspace/db/schema");
const { randomUUID } = await import("node:crypto");
const { sha256Hex } = await import("../src/lib/signInIdentities");

const passwordHash = await bcrypt.hash(definitions.password, Number(process.env.BCRYPT_SALT_ROUNDS ?? 10));

async function upsertAccount(def: AccountDefinition): Promise<string> {
  const email = def.email.toLowerCase();
  const values = {
    passwordHash,
    displayName: def.displayName,
    firstName: def.firstName,
    lastName: def.lastName,
    pronouns: def.pronouns,
    emailVerifiedAt: new Date(),
    // Set up and adult (launch Phase 5): the journeys exercise an account that
    // can act and upload a photo. A first-time journey makes its own account.
    onboardingCompletedAt: new Date(),
    dateOfBirth: "1990-01-01",
    isActive: true,
    // The journeys buy in test mode, so each seeded buyer is an allowed
    // tester (Issue #1604). The bootstrap admin has it by the admin default.
    mayTestPurchase: true,
  };
  const [existing] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, email)).limit(1);
  if (existing) {
    await db.update(usersTable).set(values).where(eq(usersTable.id, existing.id));
    return existing.id;
  }
  const [created] = await db
    .insert(usersTable)
    .values({ ...values, email })
    .returning({ id: usersTable.id });
  return created.id;
}

const freeIds: string[] = [];
const paidIds: string[] = [];
for (const k of copies) {
  freeIds.push(await upsertAccount(accountCopy(definitions.free, k)));
  paidIds.push(await upsertAccount(accountCopy(definitions.paid, k)));
}
const admin = await ensureBootstrapAdmin();
// A test fixture, not a product default: the dev seed leaves the bootstrap
// admin's pronouns unset (bootstrapAdmin.ts), and since identity-flow Phase 2
// a set-up account missing pronouns is asked for them once, by a sheet that
// covers the page. The browser journeys sign in as this admin to test other
// things, so the E2E seed completes its identity the way that sheet would.
await db
  .update(usersTable)
  .set({ pronouns: "they/them" })
  .where(and(eq(usersTable.id, admin.id), isNull(usersTable.pronouns)));

// Each journey account has accepted the current Terms and Privacy page, as an
// account set up since launch Phase 14 has, so the verified-actor gate lets it
// act. Re-running adds nothing: an acceptance already held is skipped.
for (const id of [...freeIds, ...paidIds, admin.id]) {
  await recordLegalAcceptance(db, id);
}

// Launch Phase 18: every account joins by invite. Each seeded journey account
// holds a joined invite, as one that signed up through an invite does; the
// admin needs none. Re-running adds nothing for an account that holds one.
for (const id of [...freeIds, ...paidIds]) {
  const [held] = await db.select({ id: seedInvitesTable.id }).from(seedInvitesTable).where(eq(seedInvitesTable.joinedUserId, id)).limit(1);
  if (held) continue;
  const now = new Date();
  await db.insert(seedInvitesTable).values({
    email: null, tokenHash: sha256Hex(randomUUID()), status: "joined", sentAt: now, joinedAt: now, joinedUserId: id,
    expiresAt: new Date(now.getTime() + 30 * 86_400_000), blockToken: randomUUID().replace(/-/g, ""),
  });
}

// The journeys' invite pool (e2e-test-accounts.json, invitePool): live invites
// whose tokens the browser specs can derive, so a sign-up journey follows a
// real invite link. A token already present is left as it is, used or not.
{
  const { tokenSeed, size, firstName, lastName } = definitions.invitePool;
  const now = new Date();
  const rows = Array.from({ length: size }, (_, i) => ({
    email: `e2e-invite-${i}@example.test`,
    firstName,
    lastName,
    tokenHash: sha256Hex(sha256Hex(`${tokenSeed}${i}`)),
    // Opened, not sent: an opened invite still admits a sign-up, and the
    // admin menu's Invites count (live invites nobody has followed) stays
    // at zero, so the admin screens read as they do on a fresh database.
    status: "opened" as const,
    sentAt: now,
    openedAt: now,
    expiresAt: new Date(now.getTime() + 30 * 86_400_000),
    blockToken: randomUUID().replace(/-/g, ""),
  }));
  await db.insert(seedInvitesTable).values(rows).onConflictDoNothing();
}

let written = 0;
for (const paidId of paidIds) {
  const { created } = await applyAdminGrant(
    authorizeAdminGrant({
      userId: paidId,
      grantedByAdminId: admin.id,
      grantedByAdminLabel: admin.label,
      grantReason: "E2E paid test account (seeded by scripts/seed-e2e-test-accounts.ts)",
    }),
  );
  if (created) written++;
}

const tiers = await db
  .select({ email: usersTable.email, tier: usersTable.membershipTier })
  .from(usersTable)
  .where(inArray(usersTable.id, [...freeIds, ...paidIds]));

console.log(`seeded E2E accounts (${copies.length} cop${copies.length === 1 ? "y" : "ies"} of each; paid grants written ${written}, already active ${paidIds.length - written}):`);
for (const row of tiers) console.log(`  ${row.email} → ${row.tier}`);

process.exit(0);
