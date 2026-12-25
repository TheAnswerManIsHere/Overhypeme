/**
 * AI Images, Phase 2 (plan docs/plans/PLAN_PHASE7_OVERHYPES.md, Q24: 2, Issue
 * #1348): the Privacy page's "Overhype" rename is an editorial version. David:
 * "no re-acknowledgment. We're not live."
 *
 *   - an account that accepted the substantive version the rename follows
 *     stays eligible, with no acceptance row written for it;
 *   - a new acceptance records the version the page shows;
 *   - an acceptance of a version before that still does not count, so a
 *     later substantive version asks again.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

import { db } from "@workspace/db";
import { legalAcceptancesTable, usersTable } from "@workspace/db/schema";
import { CURRENT_LEGAL_VERSIONS } from "@workspace/db/legal-versions";
import { acceptedLegalVersions, legalAcceptedExpr, recordLegalAcceptance } from "../lib/legalAcceptance.js";

const RUN = randomUUID().slice(0, 6);
const ids: string[] = [];

async function account(privacy: string | null): Promise<string> {
  const id = `t-ole-${RUN}-${ids.length}`;
  ids.push(id);
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date() });
  await db.insert(legalAcceptancesTable).values({ userId: id, document: "terms", version: CURRENT_LEGAL_VERSIONS.terms, acceptedAt: new Date() });
  if (privacy) await db.insert(legalAcceptancesTable).values({ userId: id, document: "privacy", version: privacy, acceptedAt: new Date() });
  return id;
}
const accepted = async (id: string) =>
  (await db.select({ ok: legalAcceptedExpr() }).from(usersTable).where(eq(usersTable.id, id)))[0]!.ok;
const rows = (id: string) => db.select().from(legalAcceptancesTable).where(eq(legalAcceptancesTable.userId, id));

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("phase7.aiImages.legalEditorial", () => {
after(async () => {
  await db.delete(legalAcceptancesTable).where(inArray(legalAcceptancesTable.userId, ids));
  await db.delete(usersTable).where(inArray(usersTable.id, ids));
});

describe("an editorial legal version asks nobody again (Q24: 2)", () => {
  it("the Privacy page's current version is editorial, after the substantive 2026-11-20.3", () => {
    // Two editorial versions now follow it: the Overhype rename (Q24: 2) and the
    // friend's-photo wording (PLAN_OVERHYPE_WHO.md, Q32: 2, no re-acceptance before seed).
    assert.equal(CURRENT_LEGAL_VERSIONS.privacy, "2026-12-25.3", "a finished AI Image sent to OpenAI for where its heads and bubbles are (PLAN_ONE_BUILDER.md, increment 7), a friend's new photo that may back an Overhype too (increment 6), the two names (PLAN_OVERHYPE_RENAME.md, increment 3), the AI spending records row (PLAN_AI_SPEND_ALERT.md, increment 1), an uploaded photo sent to fal.ai to enlarge it, in the fal row, the models paragraph and the \"Max it\" retention row (PLAN_PHASE17_MEME_MAXIT.md D10, step 3), the larger Overhype in the \"Max it\" retention row (PLAN_PHASE17_MEME_MAXIT.md, step 2), the invitee's name beside the invited address (#1600), the fal row and the upscalers for \"Max it\" (Phase 17 plan 3, M11), the OpenAI row and the Library (#1933, Phase 2), the Hypium pack line (Phase 17 plan 2, increment 1), the checkout page's Stripe paragraph (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2), the seen list (Issue #1616, increment 3), the Fact of the Day line, the kept-suppression row (launch Phase 12), the reports and copyright rows (launch Phase 9), the old-handles row (launch Phase 6), the friend's-photo protections (PLAN_FRIEND_PHOTO_PROTECTIONS.md, increments 2, 3 and 4), the invite addresses (launch Phase 13, increment 4) and the per-list email choices (Issue #1535) are editorial too");
    assert.deepEqual(acceptedLegalVersions().privacy, ["2026-11-20.3", "2026-11-28", "2026-11-28.2", "2026-11-30", "2026-12-02", "2026-12-03", "2026-12-03.1", "2026-12-03.2", "2026-12-03.3", "2026-12-03.4", "2026-12-04", "2026-12-05", "2026-12-05.2", "2026-12-05.3", "2026-12-05.4", "2026-12-15.1", "2026-12-15.2", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-18.2", "2026-12-18.3", "2026-12-22", "2026-12-25", "2026-12-25.2", "2026-12-25.3"]);
    assert.deepEqual(acceptedLegalVersions().terms, ["2026-11-18", "2026-11-28", "2026-11-30", "2026-11-30.2", "2026-12-03", "2026-12-03.2", "2026-12-03.3", "2026-12-05", "2026-12-15", "2026-12-16", "2026-12-25", "2026-12-25.2"], "a friend's new photo that may back an Overhype too (PLAN_ONE_BUILDER.md, increment 6), the two names (PLAN_OVERHYPE_RENAME.md, increment 3), the Terms' §13 wording (#1933, Phase 2), the Terms' Hypium line (Phase 17 plan 2, increment 1), friend's-photo versions, the credits line (launch Phase 7, increment 5), Someone Else's United States limit and its protections, and the report and copyright lines (launch Phase 9, increment 3) are editorial too (PLAN_OVERHYPE_WHO.md, PLAN_OVERHYPE_WHO_2.md, PLAN_PHASE7_IMAGE_OFFERING.md, PLAN_FRIEND_PHOTO_PROTECTIONS.md)");
  });

  it("an account that accepted 2026-11-20.3 stays accepted, and no row is written for it", async () => {
    const id = await account("2026-11-20.3");
    assert.equal(await accepted(id), true);
    assert.deepEqual((await rows(id)).map((r) => `${r.document}@${r.version}`).sort(), [`privacy@2026-11-20.3`, `terms@${CURRENT_LEGAL_VERSIONS.terms}`]);
  });

  it("a new acceptance records the version the page shows", async () => {
    const id = await account(null);
    assert.equal(await accepted(id), false);
    await recordLegalAcceptance(db, id);
    assert.ok((await rows(id)).some((r) => r.document === "privacy" && r.version === CURRENT_LEGAL_VERSIONS.privacy));
    assert.equal(await accepted(id), true);
  });

  it("an acceptance of an older substantive version does not count", async () => {
    const id = await account("2026-11-20.2");
    assert.equal(await accepted(id), false);
  });
});
});
