import { Router, type IRouter, type Request, type Response } from "express";
import { factPublic } from "../lib/reports/restrictions";
import { availableGags, exampleImagePath } from "../lib/gags/resolver";
import { profilePictureUrl } from "../lib/profilePicture";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { logActivity } from "../lib/activity";
import { db } from "@workspace/db";
import {
  factsTable, hashtagsTable, factHashtagsTable,
  commentsTable, externalLinksTable, usersTable,
  pendingReviewsTable, userFactPreferencesTable,
  reactionsTable,
} from "@workspace/db/schema";
import { setFactRating, getViewerFactRatings, toggleHeart, getViewerReactionTargetIds, HeartTargetGone } from "../lib/reactions";
import { stripeStorage } from "../lib/stripeStorage";
import { commentVisible } from "../lib/comments/visibility";
import { postComment, deleteComment } from "../lib/comments/lifecycle";
import { logger } from "../lib/logger";
import { can, principalFromRequest } from "../lib/featureAccess";
import { verifyCaptcha } from "../lib/captcha";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { eq, sql, desc, asc, ilike, and, inArray, isNull, not, like, or } from "drizzle-orm";
import {
  ListFactsQueryParams, GetFactParams,
  RateFactParams, RateFactBody,
  ListCommentsParams, ListCommentsQueryParams, AddCommentParams, AddCommentBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

async function buildFactSummaries(facts: (typeof factsTable.$inferSelect)[], userId?: string) {
  if (!facts.length) return [];
  const ids = facts.map((f) => f.id);

  const fhRows = await db.select({ factId: factHashtagsTable.factId, name: hashtagsTable.name })
    .from(factHashtagsTable).innerJoin(hashtagsTable, eq(factHashtagsTable.hashtagId, hashtagsTable.id))
    .where(inArray(factHashtagsTable.factId, ids));
  const hMap = new Map<number, string[]>();
  for (const r of fhRows) { if (!hMap.has(r.factId)) hMap.set(r.factId, []); hMap.get(r.factId)!.push(r.name); }

  const rMap = userId ? await getViewerFactRatings(userId, ids) : new Map<number, string>();

  const sIds = [...new Set(facts.filter((f) => f.submittedById).map((f) => f.submittedById!))];
  const sMap = new Map<string, { displayName: string | null; avatarUrl: string | null }>();
  if (sIds.length) {
    // A member's picture is their uploaded profile photo, or none (lib/profilePicture.ts).
    const rows = await db.select({
      id: usersTable.id,
      displayName: usersTable.displayName,
      profileImageUrl: usersTable.profileImageUrl,
    })
      .from(usersTable).where(and(inArray(usersTable.id, sIds), eq(usersTable.isActive, true)));
    for (const r of rows) {
      sMap.set(r.id, { displayName: r.displayName, avatarUrl: profilePictureUrl(r.profileImageUrl) });
    }
  }

  return facts.map((f) => ({
    id: f.id, text: f.text, upvotes: f.upvotes, downvotes: f.downvotes, score: f.score, wilsonScore: f.wilsonScore,
    commentCount: f.commentCount, shareCount: f.shareCount, hashtags: hMap.get(f.id) ?? [],
    submittedBy: f.submittedById ? (sMap.get(f.submittedById)?.displayName ?? null) : null,
    submittedByImage: f.submittedById ? (sMap.get(f.submittedById)?.avatarUrl ?? null) : null,
    userRating: userId ? (rMap.get(f.id) ?? null) : null,
    createdAt: f.createdAt.toISOString(),
    updatedAt: f.updatedAt.toISOString(),
  }));
}

// GET /facts
router.get("/facts", async (req: Request, res: Response) => {
  const parsed = ListFactsQueryParams.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Invalid query params" }); return; }
  const { search, hashtag, sort, limit, offset } = parsed.data;
  const conds = [];

  conds.push(factPublic());
  if (search) conds.push(ilike(factsTable.text, `%${search}%`));

  // Opt-in: only templated facts (text contains {NAME}/{OBJ}/… tokens). Real
  // facts — whether user-submitted OR Replit-generated — are tokenized
  // templates, so this keeps both while excluding hand-typed test stubs like
  // "Alex pushes the limit" (literal name, no tokens). Used by the admin
  // engine workbench's fact picker. Read straight from the query so we don't
  // widen the shared zod schema.
  if (req.query["templatedOnly"] === "true") {
    conds.push(ilike(factsTable.text, "%{%"));
  }

  if (hashtag) {
    const [ht] = await db.select({ id: hashtagsTable.id }).from(hashtagsTable).where(eq(hashtagsTable.name, hashtag)).limit(1);
    if (!ht) { res.json({ facts: [], total: 0 }); return; }
    const fIds = (await db.select({ factId: factHashtagsTable.factId }).from(factHashtagsTable).where(eq(factHashtagsTable.hashtagId, ht.id))).map((r) => r.factId);
    if (!fIds.length) { res.json({ facts: [], total: 0 }); return; }
    conds.push(inArray(factsTable.id, fIds));
  }

  const where = and(...conds);
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(factsTable).where(where);
  const order = sort === "newest" ? desc(factsTable.createdAt) : sort === "trending" ? desc(factsTable.commentCount) : desc(factsTable.wilsonScore);
  const rows = await db.select().from(factsTable).where(where).orderBy(order).limit(limit).offset(offset);
  res.json({ facts: await buildFactSummaries(rows, req.user?.id), total: count });
});

// GET /facts/hero — weighted-random pick from the top ~50 Wilson-ranked facts.
//
// This powers the home page hero billboard.  We sample probability-proportional
// to wilsonScore (with a tiny epsilon floor) so quality stays gated while
// variety stays high.  Callers may pass `exclude=1,2,3` to suppress recently-
// seen facts (anonymous visitors track their own short list client-side); for
// authenticated callers we additionally exclude anything already shown via
// `last_seen_as_hero_at`.  After picking we record the seen-as-hero timestamp
// for the auth user so the de-dup persists across visits.
router.get("/facts/hero", async (req: AuthenticatedRequest, res: Response) => {
  const POOL_SIZE = 50;

  const excludeRaw = String(req.query["exclude"] ?? "");
  const excludeIds = excludeRaw
    .split(",")
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0)
    .slice(0, 100);

  // For logged-in users, also exclude anything we've already shown as hero.
  if (req.isAuthenticated()) {
    const seenRows = await db
      .select({ factId: userFactPreferencesTable.factId })
      .from(userFactPreferencesTable)
      .where(
        and(
          eq(userFactPreferencesTable.userId, req.user.id),
          sql`${userFactPreferencesTable.lastSeenAsHeroAt} IS NOT NULL`,
        ),
      );
    for (const r of seenRows) excludeIds.push(r.factId);
  }

  // Exclude facts submitted by test users (id LIKE 't%') so that a running
  // test suite never surfaces synthetic facts in the live dev hero feed.
  const baseConds = [
    factPublic(),
    or(isNull(factsTable.submittedById), not(like(factsTable.submittedById, "t%"))),
  ];

  // First pass: top pool minus exclusions.
  const conds = [...baseConds];
  if (excludeIds.length > 0) {
    conds.push(sql`${factsTable.id} NOT IN (${sql.join(excludeIds.map((id) => sql`${id}`), sql`, `)})`);
  }

  let pool = await db
    .select()
    .from(factsTable)
    .where(and(...conds))
    .orderBy(desc(factsTable.wilsonScore))
    .limit(POOL_SIZE);

  // If exclusions wiped the pool clean, retry without exclusions so the user
  // always sees *something*.  This shouldn't happen unless the database is
  // very small.
  if (pool.length === 0) {
    pool = await db
      .select()
      .from(factsTable)
      .where(and(...baseConds))
      .orderBy(desc(factsTable.wilsonScore))
      .limit(POOL_SIZE);
  }

  if (pool.length === 0) {
    res.status(404).json({ error: "No facts available" });
    return;
  }

  // Weighted random pick: probability proportional to wilsonScore (epsilon
  // floor so brand-new facts at score 0 are still occasionally selectable).
  const epsilon = 0.001;
  const weights = pool.map((f) => Math.max(f.wilsonScore, 0) + epsilon);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  let pickIdx = 0;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r <= 0) { pickIdx = i; break; }
  }
  const pick = pool[pickIdx];

  // Record seen-as-hero for auth users.  Best-effort: don't block the response
  // on the write. An account that cannot act yet gets the same read and no
  // write (launch Phase 5, plan S21: a public read keeps its read).
  if (req.isAuthenticated() && req.user.eligibility === "eligible") {
    void db
      .insert(userFactPreferencesTable)
      .values({ userId: req.user.id, factId: pick.id, lastSeenAsHeroAt: new Date() })
      .onConflictDoUpdate({
        target: [userFactPreferencesTable.userId, userFactPreferencesTable.factId],
        set: { lastSeenAsHeroAt: new Date(), updatedAt: new Date() },
      })
      .catch((err: unknown) => logger.error({ err }, "Failed to record hero pick"));
  }

  const [summary] = await buildFactSummaries([pick], req.user?.id);
  res.json({ fact: summary, poolSize: pool.length });
});

// GET /facts/:factId
router.get("/facts/:factId", async (req: Request, res: Response) => {
  const parsed = GetFactParams.safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: "Invalid params" }); return; }
  const [fact] = await db.select().from(factsTable).where(and(eq(factsTable.id, parsed.data.factId), factPublic())).limit(1);
  if (!fact) { res.status(404).json({ error: "Fact not found" }); return; }
  const [{ rank }] = await db.select({ rank: sql<number>`(count(*) + 1)::int` }).from(factsTable).where(and(sql`${factsTable.wilsonScore} > ${fact.wilsonScore}`, factPublic()));
  const [summary] = await buildFactSummaries([fact], req.user?.id);

  // Whether "Overhype me" leads anywhere: the same offered-gag rule the
  // picture options use, public so a signed-out visitor sees the button too
  // (plan PLAN_PHASE7_OVERHYPES.md §5, C6). Account data stays on the options route.
  const [linkRows, offered] = await Promise.all([
    db.select().from(externalLinksTable).where(eq(externalLinksTable.factId, fact.id)).orderBy(desc(externalLinksTable.createdAt)),
    availableGags(fact.id),
  ]);
  const links = await Promise.all(linkRows.map(async (l) => {
    let addedBy = null;
    if (l.addedById) {
      const [u] = await db.select({ displayName: usersTable.displayName }).from(usersTable).where(and(eq(usersTable.id, l.addedById), eq(usersTable.isActive, true))).limit(1);
      addedBy = u?.displayName ?? null;
    }
    return { id: l.id, factId: l.factId, url: l.url, title: l.title ?? null, platform: l.platform ?? null, addedBy, addedById: l.addedById ?? null, createdAt: l.createdAt.toISOString() };
  }));
  // What each offered gag looks like, shown to anyone on the fact page (Launch
  // Phase 7, increment 3). Only the male example: the one every gag has, and
  // the one the Overhype page shows (plan PLAN_PHASE7_OVERHYPES.md §3, §6).
  const overhypeExamples = offered.flatMap((g) => g.examples.male == null ? []
    : [{ gagId: g.gagId, description: g.description, imageUrl: exampleImagePath(g.examples.male) }]);
  res.json({ ...summary, rank, links, canOverhype: offered.length > 0, overhypeExamples });
});

// GET /facts/:factId/related?limit=N
// Tag-overlap-based "more facts you'll like" rail. Wilson score is the
// tiebreak. Falls back to top-Wilson facts when the source has no
// hashtags or candidates run out (so the rail is never empty for non-
// trivial dbs). Excludes the source fact.
router.get("/facts/:factId/related", async (req: Request, res: Response) => {
  const factId = parseInt((req.params["factId"] ?? "") as string, 10);
  if (!Number.isFinite(factId) || factId <= 0) {
    res.status(400).json({ error: "Invalid factId" });
    return;
  }
  const rawLimit = parseInt(String(req.query["limit"] ?? ""), 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 24) : 6;

  const [source] = await db
    .select({ id: factsTable.id })
    .from(factsTable)
    .where(and(eq(factsTable.id, factId), factPublic()))
    .limit(1);
  if (!source) { res.status(404).json({ error: "Fact not found" }); return; }

  const excludeIds = new Set([source.id]);

  // Source fact's hashtags via the join table.
  const sourceTagRows = await db
    .select({ hashtagId: factHashtagsTable.hashtagId })
    .from(factHashtagsTable)
    .where(eq(factHashtagsTable.factId, factId));
  const sourceTagIds = sourceTagRows.map((r) => r.hashtagId);

  type Candidate = typeof factsTable.$inferSelect;
  const picks: Candidate[] = [];
  const pickedIds = new Set<number>();

  if (sourceTagIds.length > 0) {
    // Score candidates by overlap count, tie-break by Wilson desc.
    const overlapRows = await db
      .select({
        factId: factHashtagsTable.factId,
        overlap: sql<number>`count(*)::int`.as("overlap"),
      })
      .from(factHashtagsTable)
      .where(and(
        inArray(factHashtagsTable.hashtagId, sourceTagIds),
        sql`${factHashtagsTable.factId} NOT IN (${sql.join([...excludeIds].map((id) => sql`${id}`), sql`, `)})`,
      ))
      .groupBy(factHashtagsTable.factId);

    if (overlapRows.length > 0) {
      const overlapMap = new Map<number, number>();
      for (const r of overlapRows) overlapMap.set(r.factId, r.overlap);
      const candidateIds = [...overlapMap.keys()];

      const candidateRows = await db
        .select()
        .from(factsTable)
        .where(and(factPublic(), inArray(factsTable.id, candidateIds)));

      candidateRows.sort((a, b) => {
        const oa = overlapMap.get(a.id) ?? 0;
        const ob = overlapMap.get(b.id) ?? 0;
        if (ob !== oa) return ob - oa;
        return b.wilsonScore - a.wilsonScore;
      });

      for (const c of candidateRows) {
        if (picks.length >= limit) break;
        picks.push(c);
        pickedIds.add(c.id);
      }
    }
  }

  // Pad with top-Wilson facts if we didn't fill the limit.
  if (picks.length < limit) {
    const fillerExclude = new Set([...excludeIds, ...pickedIds]);
    const fillerConds = [factPublic()];
    if (fillerExclude.size > 0) {
      fillerConds.push(sql`${factsTable.id} NOT IN (${sql.join([...fillerExclude].map((id) => sql`${id}`), sql`, `)})`);
    }
    const fillerRows = await db
      .select()
      .from(factsTable)
      .where(and(...fillerConds))
      .orderBy(desc(factsTable.wilsonScore))
      .limit(limit - picks.length);
    for (const f of fillerRows) picks.push(f);
  }

  res.json({ facts: await buildFactSummaries(picks, req.user?.id) });
});

// POST /facts/:factId/share — increment the fact's shareCount and return the
// new value. Used by the client when a user opens the native share sheet
// or copies the link from any of the share affordances. Rate-limited per IP
// (with per-user override when authenticated) so a malicious client cannot
// spam-bump the counter; the limit is intentionally generous because a
// single user clicking "share" several times in a row is normal.
router.post("/facts/:factId/share", async (req: AuthenticatedRequest, res: Response) => {
  const factId = parseInt((req.params["factId"] ?? "") as string, 10);
  if (!Number.isFinite(factId) || factId <= 0) {
    res.status(400).json({ error: "Invalid factId" });
    return;
  }

  const rateLimit = await checkSharedRateLimit(
    {
      endpoint: "facts.share",
      ip: req.ip ?? null,
      userId: req.user?.id ?? null,
    },
    { limit: 30, windowMs: 60_000 },
  );
  if (!rateLimit.allowed) {
    res.status(429).json({ error: "Too many requests" });
    return;
  }

  const [updated] = await db
    .update(factsTable)
    .set({ shareCount: sql`${factsTable.shareCount} + 1` })
    .where(and(eq(factsTable.id, factId), factPublic()))
    .returning({ shareCount: factsTable.shareCount });

  if (!updated) {
    res.status(404).json({ error: "Fact not found" });
    return;
  }

  res.json({ shareCount: updated.shareCount });
});

// POST /facts — admin-only direct insert; regular users submit via POST /facts/submit-review
// NOTE: `POST /facts` (admin direct-create) was REMOVED in the Phase 2
// fact-lifecycle closure. Admin direct-create bypassed moderation (it inserted an
// active, enrichment-less fact) — the exact anti-state Phase 2 closes. Every fact
// now enters through the moderation funnel (manual submit / bulk import,
// all via createTriageReview → triage → enrich → activate). There is deliberately
// no route here.

// POST /facts/:factId/rating
router.post("/facts/:factId/rating", async (req: AuthenticatedRequest, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const paramsParsed = RateFactParams.safeParse(req.params);
  const bodyParsed = RateFactBody.safeParse(req.body);
  if (!paramsParsed.success || !bodyParsed.success) { res.status(400).json({ error: "Invalid input" }); return; }

  const factId = paramsParsed.data.factId;
  const userId = req.user.id;
  const { rating } = bodyParsed.data;

  const [factExists] = await db.select({ id: factsTable.id }).from(factsTable).where(and(eq(factsTable.id, factId), factPublic())).limit(1);
  if (!factExists) { res.status(404).json({ error: "Fact not found" }); return; }

  const result = await setFactRating(userId, factId, rating);
  res.json(result);
});

/** Per-account comment limits: [counter, how many, in how long]. */
const COMMENT_LIMITS: ReadonlyArray<readonly [string, number, number]> = [
  ["comments-10m", 5, 10 * 60_000],
  ["comments-24h", 30, 24 * 60 * 60_000],
];

// GET /facts/:factId/comments
router.get("/facts/:factId/comments", async (req: Request, res: Response) => {
  const paramsParsed = ListCommentsParams.safeParse(req.params);
  const queryParsed = ListCommentsQueryParams.safeParse(req.query);
  if (!paramsParsed.success) { res.status(400).json({ error: "Invalid params" }); return; }
  const factId = paramsParsed.data.factId;
  const limit = queryParsed.success ? (queryParsed.data.limit ?? 20) : 20;
  const offset = queryParsed.success ? (queryParsed.data.offset ?? 0) : 0;
  const rawSort = req.query["sort"] as string | undefined;
  const sort: "top" | "new" = rawSort === "new" ? "new" : "top";

  const orderBy = sort === "new"
    ? [desc(commentsTable.createdAt)]
    : [desc(commentsTable.heartCount), desc(commentsTable.createdAt)];
  const viewerId = (req as AuthenticatedRequest).isAuthenticated?.() ? (req as AuthenticatedRequest).user.id : undefined;

  // The viewer's own comments still waiting for review are shown to them, and
  // only to them, marked as waiting (first page only; never counted in total).
  const [[{ count }], rows, ownWaiting] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(commentsTable)
      .where(and(eq(commentsTable.factId, factId), commentVisible())),
    db.select().from(commentsTable)
      .where(and(eq(commentsTable.factId, factId), commentVisible()))
      .orderBy(...orderBy).limit(limit).offset(offset),
    viewerId && offset === 0
      ? db.select().from(commentsTable)
        .where(and(eq(commentsTable.factId, factId), eq(commentsTable.authorId, viewerId), eq(commentsTable.status, "pending")))
        .orderBy(desc(commentsTable.createdAt)).limit(10)
      : Promise.resolve([] as (typeof commentsTable.$inferSelect)[]),
  ]);

  const authorIds = [...new Set([...rows, ...ownWaiting].filter((r) => r.authorId).map((r) => r.authorId!))];
  const aMap = new Map<string, { displayName: string | null; avatarUrl: string | null }>();
  if (authorIds.length) {
    // Same projection as the submitter map above.
    const users = await db.select({
      id: usersTable.id,
      displayName: usersTable.displayName,
      profileImageUrl: usersTable.profileImageUrl,
    })
      .from(usersTable).where(and(inArray(usersTable.id, authorIds), eq(usersTable.isActive, true)));
    for (const u of users) {
      aMap.set(u.id, { displayName: u.displayName, avatarUrl: profilePictureUrl(u.profileImageUrl) });
    }
  }

  const heartedIds = viewerId
    ? await getViewerReactionTargetIds(viewerId, "comment", "heart", rows.map((c) => c.id))
    : new Set<number>();

  const toItem = (c: typeof rows[number], waiting: boolean) => ({
    id: c.id, factId: c.factId, text: c.text,
    authorId: c.authorId ?? null,
    // A comment whose author deleted their account stays, credited to a former member.
    authorName: c.authorId ? (aMap.get(c.authorId)?.displayName ?? null) : c.authorDeletedAt ? "Former member" : null,
    authorImage: c.authorId ? (aMap.get(c.authorId)?.avatarUrl ?? null) : null,
    createdAt: c.createdAt.toISOString(),
    heartCount: c.heartCount ?? 0,
    viewerHasHearted: heartedIds.has(c.id),
    ...(waiting ? { pending: true, holdReason: c.holdReason ?? null } : {}),
  });
  const comments = [...ownWaiting.map((c) => toItem(c, true)), ...rows.map((c) => toItem(c, false))];
  res.json({ comments, total: count });
});

// POST /facts/:factId/comments
router.post("/facts/:factId/comments", async (req: AuthenticatedRequest, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const paramsParsed = AddCommentParams.safeParse(req.params);
  const bodyParsed = AddCommentBody.safeParse(req.body);
  if (!paramsParsed.success || !bodyParsed.success) { res.status(400).json({ error: "Invalid input" }); return; }
  const factId = paramsParsed.data.factId;
  const { text, captchaToken } = bodyParsed.data;

  const [factExists] = await db.select({ id: factsTable.id }).from(factsTable).where(and(eq(factsTable.id, factId), factPublic())).limit(1);
  if (!factExists) { res.status(404).json({ error: "Fact not found" }); return; }

  // ONE expression, one source of truth. This site used to OR a direct
  // tier/admin comparison together with a grid lookup — "the direct check is
  // authoritative; the table entry is a secondary check" — which is two rules
  // for one capability and exactly the shape this plan exists to remove. The
  // admin half is not a short-circuit in front of the grid; it is the grid's
  // admin row, unioned in by the resolver.
  //
  // This gate deliberately honours "view as user": an admin previewing as a
  // registered user gets the registered experience, captcha included.
  const captchaBypass = await can(principalFromRequest(req), "comment_captcha_bypass");

  if (!captchaBypass) {
    if (!captchaToken || !(await verifyCaptcha(captchaToken))) {
      res.status(400).json({ error: "CAPTCHA verification failed" });
      return;
    }
  }

  // At most 5 comments in 10 minutes and 30 a day per account; admins exempt
  // (plan, Settled Decisions). Counted per attempt, before anything is written.
  if (!req.user.isAdmin) {
    for (const [endpoint, limit, windowMs] of COMMENT_LIMITS) {
      const rl = await checkSharedRateLimit({ endpoint, userId: req.user.id, ip: "any" }, { limit, windowMs });
      if (!rl.allowed) {
        const retryAfterSeconds = Math.max(1, Math.ceil((rl.resetAt - Date.now()) / 1000));
        res.setHeader("Retry-After", String(retryAfterSeconds));
        res.status(429).json({ error: "You're commenting faster than we allow.", retryAfterSeconds });
        return;
      }
    }
  }

  const comment = await postComment({ factId, authorId: req.user.id, text, isAdmin: !!req.user.isAdmin });
  const published = comment.status === "approved";

  void logActivity({
    userId: req.user.id,
    actionType: "comment_posted",
    message: published ? "Your comment was posted." : "Your comment was submitted and is waiting for review.",
    metadata: { commentId: comment.id, factId },
  });

  res.status(201).json({
    id: comment.id, factId: comment.factId, text: comment.text, status: published ? "published" : "held",
    authorId: req.user.id, authorName: req.user.displayName ?? null,
    // The third picture projection: the echo of the comment just created.
    authorImage: profilePictureUrl(req.user.profileImageUrl),
    createdAt: comment.createdAt.toISOString(),
    heartCount: 0,
    viewerHasHearted: false,
    pending: !published,
    holdReason: comment.holdReason,
  });
});

// DELETE /comments/:id — a member deletes their own comment, for everyone; not reversible
router.delete("/comments/:id", async (req: AuthenticatedRequest, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const commentId = parseInt(String(req.params["id"] ?? ""), 10);
  if (isNaN(commentId)) { res.status(400).json({ error: "Invalid id" }); return; }
  const result = await deleteComment(commentId, { authorId: req.user.id });
  // Someone else's comment answers exactly like a missing one.
  if (!result.ok) { res.status(404).json({ error: "Comment not found" }); return; }
  res.status(204).end();
});

// POST /comments/:id/heart — toggle heart reaction on a comment
router.post("/comments/:id/heart", async (req: AuthenticatedRequest, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const commentId = parseInt(String(req.params["id"] ?? ""), 10);
  if (isNaN(commentId)) { res.status(400).json({ error: "Invalid id" }); return; }

  const [exists] = await db.select({ id: commentsTable.id })
    .from(commentsTable)
    .where(and(eq(commentsTable.id, commentId), commentVisible()))
    .limit(1);
  if (!exists) { res.status(404).json({ error: "Comment not found" }); return; }

  try {
    res.json(await toggleHeart(req.user.id, "comment", commentId));
  } catch (err) {
    // Deleted between the check and the lock: the same answer as a missing one.
    if (err instanceof HeartTargetGone) { res.status(404).json({ error: "Comment not found" }); return; }
    throw err;
  }
});

export default router;
