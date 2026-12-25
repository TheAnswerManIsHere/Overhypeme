/**
 * The routes removed before launch stay removed, most of them by Phase 4 (plan
 * docs/plans/PLAN_PHASE4_CUT_AND_PRUNE.md): the legacy studio, PuLID, video,
 * merch, gradient templates, stock pictures, route statistics and the orphans.
 *
 * "Removed" means no handler answers, even for an admin. A plain 404 cannot show
 * that: a restored `/api/overhypes/any-slug/zazzle-export` would answer 404 for an
 * Overhype it cannot find. So this reads Express's own "Cannot GET" answer, which
 * only an address with no handler gets. Two of the addresses are also a possible
 * Overhype link (`/api/overhypes/templates`, `/api/overhypes/stock-photo`): for those,
 * removed means the Overhype page looks for an Overhype by that name.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { externalLinksTable, factsTable, lookStylesTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";

type Method = "get" | "post" | "put" | "patch" | "delete";
const RETIRED: Record<string, Array<[Method, string]>> = {
  "the legacy studio": [
    ["get", "/api/overhypes/ai/1/image?gender=male&imageIndex=0"],
    ["delete", "/api/overhypes/ai/1/image?gender=male&imageIndex=0"],
    ["get", "/api/overhypes/ai/1/prompts"],
    ["post", "/api/overhypes/ai/1/regenerate-scene-prompts"],
    ["post", "/api/overhypes/ai/1/analyze-source"],
    ["post", "/api/overhypes/ai/1/generate-v2"],
    ["get", "/api/overhypes/ai/renders/job-1"],
  ],
  PuLID: [
    ["post", "/api/overhypes/pulid-jobs"],
    ["get", "/api/overhypes/pulid-jobs/job-1"],
    ["post", "/api/overhypes/pulid-jobs/job-1/proceed-with-no-face-fallback"],
    ["delete", "/api/overhypes/pulid-jobs/job-1"],
    ["post", "/api/overhypes/ai/1/generate"],
  ],
  video: [
    ["post", "/api/videos/generate"],
    ["post", "/api/videos/generate-prompt"],
    ["get", "/api/videos/1"],
    ["get", "/api/video/1"],
    ["get", "/api/engines?kind=video"],
    ["get", "/api/motion-presets"],
    ["get", "/api/video-styles"],
    ["get", "/api/video-styles/cinematic/preview-gif"],
    ["get", "/api/hero-examples"],
    ["post", "/api/overhypes/video-jobs"],
    ["get", "/api/overhypes/video-jobs/1"],
    ["post", "/api/overhypes/video-jobs/1/proceed"],
    ["delete", "/api/overhypes/video-jobs/1"],
    ["get", "/api/overhypes/video-jobs/_meta/default-engine"],
    ["get", "/api/admin/video-styles"],
    ["post", "/api/admin/video-styles"],
    ["patch", "/api/admin/video-styles/cinematic"],
    ["post", "/api/admin/video-styles/cinematic/preview-gif"],
  ],
  merch: [
    ["post", "/api/overhypes/any-slug/zazzle-export"],
    ["get", "/api/overhypes/any-slug/zazzle-redirect?source=overhype-page"],
    ["get", "/api/overhypes/any-slug/zazzle-redirect-raw"],
    ["get", "/api/affiliate/zazzle-url"],
    ["post", "/api/affiliate/click"],
    ["get", "/api/affiliate/stats"],
  ],
  templates: [
    ["get", "/api/overhypes/templates"],
    ["get", "/api/overhypes/templates/action/preview?aspectRatio=square"],
  ],
  "stock pictures": [
    ["get", "/api/overhypes/stock-photo?gender=person"],
    ["get", "/api/facts/1/pexels-images?gender=neutral"],
    ["get", "/api/facts/1/image-preference"],
    ["put", "/api/facts/1/image-preference"],
    ["get", "/api/facts/1/ai-overhype-preference"],
    ["put", "/api/facts/1/ai-overhype-preference"],
    ["get", "/api/admin/facts/1/pexels-images"],
    ["get", "/api/admin/reviews/1/pexels-images"],
    ["post", "/api/admin/facts/1/refresh-images"],
    ["post", "/api/admin/facts/backfill-images"],
    ["post", "/api/admin/backfill-pexels"],
  ],
  "route statistics": [
    ["get", "/api/route-stats?n=3"],
    ["post", "/api/route-stats"],
    ["get", "/api/admin/route-stats"],
  ],
  orphans: [
    ["get", "/api/facts/1/links"],
    ["delete", "/api/facts/1/links/1"],
    ["get", "/api/admin/resource-governance"],
  ],
  "the review page's old actions": [
    ["post", "/api/admin/reviews/1/enrich"],
    ["patch", "/api/admin/reviews/1/staging-enrichment"],
    ["post", "/api/admin/reviews/1/withdraw"],
    ["post", "/api/admin/reviews/1/approve-variant"],
  ],
  "the admin's old fact, taxonomy and account tools": [
    ["patch", "/api/admin/facts/1"],
    ["get", "/api/admin/facts/1/text-edit-history"],
    ["post", "/api/admin/facts/1/variants"],
    ["delete", "/api/admin/facts/variants/1"],
    ["post", "/api/admin/facts/import"],
    ["post", "/api/admin/facts/import-csv"],
    ["patch", "/api/admin/facts/1/enrichment"],
    ["get", "/api/admin/facts/1/enrichment-resolved"],
    ["put", "/api/admin/facts/1/enrichment-overrides"],
    ["delete", "/api/admin/facts/1/enrichment-overrides"],
    ["get", "/api/admin/facts/1/enrichment-overrides/history"],
    ["get", "/api/admin/facts/1/enrichment-versions"],
    ["post", "/api/admin/facts/backfill-enrichment"],
    ["post", "/api/admin/users"],
    ["post", "/api/admin/users/1/data-delete"],
  ],
};

const adminId = `t_retired_${randomUUID()}`;
const app = createApp();
let sid: string;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("retiredRoutes", () => {
before(async () => {
  await db.insert(usersTable).values({
    id: adminId, email: `${adminId}@test.local`, isAdmin: true, membershipTier: "legendary",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  await acceptCurrentLegal(adminId);
  sid = await createSession({ user: { id: adminId, membershipTier: "legendary" } as unknown as SessionData["user"], access_token: "test-token", isAdmin: true }, adminId);
});
after(async () => { await db.delete(usersTable).where(eq(usersTable.id, adminId)); });

const OVERHYPE_LINKS = ["/api/overhypes/templates", "/api/overhypes/stock-photo?gender=person"];

/** What answered: nothing of ours, or a handler's status. */
async function answer(method: Method, url: string): Promise<string> {
  const call = request(app)[method](url).set("Authorization", `Bearer ${sid}`);
  const res = await (method === "get" ? call : call.send({}));
  if (OVERHYPE_LINKS.includes(url) && res.status === 404 && res.body.error === "Overhype not found") return "no handler";
  return res.status === 404 && res.text.includes(`Cannot ${method.toUpperCase()} ${url.split("?")[0]}`) ? "no handler" : `a handler answered ${res.status}`;
}

describe("routes retired before launch", () => {
  it("tells a handler's own 404 from an address nothing answers", async () => {
    assert.equal(await answer("get", "/api/overhypes/no-such-overhype"), "a handler answered 404");
    assert.equal(await answer("get", "/api/no-such-route"), "no handler");
  });

  for (const [what, routes] of Object.entries(RETIRED)) {
    it(`nothing answers for ${what}, even to an admin`, async () => {
      const answered: string[] = [];
      for (const [method, url] of routes) {
        const a = await answer(method, url);
        if (a !== "no handler") answered.push(`${method.toUpperCase()} ${url}: ${a}`);
      }
      assert.deepEqual(answered, []);
    });
  }
});

describe("what the removals left standing", () => {
  const looks = [`${adminId}_on`, `${adminId}_off`];
  let factId = 0;
  after(async () => {
    await db.delete(lookStylesTable).where(inArray(lookStylesTable.id, looks));
    await db.delete(factsTable).where(eq(factsTable.id, factId));
  });

  it("a fact's page still carries its links", async () => {
    factId = (await insertLiveFact({ text: "{NAME} out-pruned the orphans.", submittedById: adminId, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag())).id;
    await db.insert(externalLinksTable).values({ factId, url: "https://example.com/kept", addedById: adminId });
    const res = await request(app).get(`/api/facts/${factId}`);
    assert.equal(res.status, 200);
    assert.deepEqual((res.body.links as Array<{ url: string }>).map((l) => l.url), ["https://example.com/kept"]);
  });

  it("the looks list has the active looks, without the prompt words only the server may see", async () => {
    await db.insert(lookStylesTable).values(looks.map((id, i) => ({ id, label: "Test look", promptSuffix: "secret suffix", sortOrder: 9999, isActive: i === 0 })));
    const res = await request(app).get("/api/look-styles");
    assert.equal(res.status, 200);
    const mine = (res.body as Array<Record<string, unknown>>).filter((s) => looks.includes(String(s.id)));
    assert.deepEqual(mine.map((s) => s.id), [looks[0]]);
    assert.equal(mine[0]!.label, "Test look");
    assert.doesNotMatch(JSON.stringify(mine), /secret suffix/);
  });
});
});
