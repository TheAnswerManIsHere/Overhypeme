import { ipFromRequest } from "../lib/transientRenderLog";
import { statusAnswer } from "../lib/itemStatus";
import { Router, type IRouter, type Request, type Response } from "express";
import { buildFactSummaries } from "../lib/factSummaries";
import { legendaryMarkOf, publicHandleOf } from "../lib/contentVisibility";
import { factPublic } from "../lib/reports/restrictions";
import { availableGags, exampleImagePath } from "../lib/gags/resolver";
import { profilePictureUrl } from "../lib/profilePicture";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { logActivity } from "../lib/activity";
import { db } from "@workspace/db";
import {
  factsTable, hashtagsTable, factHashtagsTable,
  commentsTable, externalLinksTable, usersTable,
  pendingReviewsTable,
} from "@workspace/db/schema";
import { getViewerReactions, reactionFields, ownsItem } from "../lib/reactions";
import { isRanked, numbered, openingTab, publicFactWithRank, tabCatalogue, tabOrder, type FactSort, type RankedSort } from "../lib/factTabs";
import { stripeStorage } from "../lib/stripeStorage";
import { commentVisible } from "../lib/comments/visibility";
import { postComment, deleteComment } from "../lib/comments/lifecycle";
import { can, principalFromRequest } from "../lib/featureAccess";
import { verifyCaptcha } from "../lib/captcha";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { eq, sql, desc, asc, ilike, and, inArray } from "drizzle-orm";
import {
  ListFactsQueryParams, GetFactParams,
  ListCommentsParams, ListCommentsQueryParams, AddCommentParams, AddCommentBody,
  GetFactHeroPicturesQueryParams,
} from "@workspace/api-zod";
import { factMatches } from "../lib/textMatch";
import { heroPictures } from "../lib/heroPictures";
import { loadFaceMasks } from "../lib/exampleFaceMasks";

const router: IRouter = Router();

/** Tags one fact list may require together: more than Home's filter offers. */
const MAX_TAGS = 10;

// GET /facts
router.get("/facts", async (req: Request, res: Response) => {
  const parsed = ListFactsQueryParams.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "Invalid query params" }); return; }
  const { search, hashtag, sort, seed, limit, offset } = parsed.data;
  // Discover without its seed would be an unseeded shuffle, which pages
  // through nothing reliably: refused, never guessed (plan, Security).
  if (sort === "discover" && seed == null) { res.status(400).json({ error: "Invalid query params" }); return; }
  const conds = [];

  // Hot Now lists only facts with heat; every other tab, the whole public catalogue.
  conds.push(tabCatalogue(sort));
  // Every word of the search, in the fact's words or its tags, literally (lib/textMatch.ts).
  const matches = factMatches(search);
  if (matches) conds.push(matches);

  // Opt-in: only templated facts (text contains {NAME}/{OBJ}/… tokens). Real
  // facts — whether user-submitted OR Replit-generated — are tokenized
  // templates, so this keeps both while excluding hand-typed test stubs like
  // "Alex pushes the limit" (literal name, no tokens). Used by the admin
  // engine workbench's fact picker. Read straight from the query so we don't
  // widen the shared zod schema.
  if (req.query["templatedOnly"] === "true") {
    conds.push(ilike(factsTable.text, "%{%"));
  }

  // One tag, or several separated by commas: the facts carrying every one of
  // them, so a page and its total describe Home's whole tag filter (launch
  // Phase 6, increment 6).
  const tags = [...new Set((hashtag ?? "").split(",").map((t) => t.trim()).filter(Boolean))].slice(0, MAX_TAGS);
  if (tags.length) {
    const found = await db.select({ id: hashtagsTable.id }).from(hashtagsTable).where(inArray(hashtagsTable.name, tags));
    if (found.length < tags.length) { res.json({ facts: [], total: 0 }); return; }
    conds.push(inArray(
      factsTable.id,
      db.select({ factId: factHashtagsTable.factId }).from(factHashtagsTable)
        .where(inArray(factHashtagsTable.hashtagId, found.map((h) => h.id)))
        .groupBy(factHashtagsTable.factId)
        .having(sql`count(distinct ${factHashtagsTable.hashtagId}) = ${tags.length}`),
    ));
  }

  const where = and(...conds);

  // The Facts page's tabs (Issue #1616): Hot Now (`trending`), G.O.A.T
  // (`top`), Freshly Minted (`newest`) and Discover, each ordered by
  // lib/factTabs.ts. Hot Now and G.O.A.T read their page and each fact's number
  // in the unfiltered catalogue in one statement, ordered by that number, so the
  // numbers never depend on this response and describe one state (Issue #1646).
  const n = isRanked(sort) ? numbered(sort) : null;
  const [[{ count }], rows] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(factsTable).where(where),
    n
      ? db.select({ fact: factsTable, rank: n.rank }).from(factsTable).innerJoin(n, eq(n.id, factsTable.id))
        .where(where).orderBy(asc(n.rank)).limit(limit).offset(offset)
      : db.select({ fact: factsTable }).from(factsTable).where(where)
        .orderBy(...tabOrder(sort as Exclude<FactSort, RankedSort>, seed)).limit(limit).offset(offset),
  ]);
  const ranks = new Map(rows.map((r) => [r.fact.id, "rank" in r ? Number(r.rank) : undefined]));
  const summaries = await buildFactSummaries(rows.map((r) => r.fact), req.user?.id);
  res.json({ facts: n ? summaries.map((s) => ({ ...s, rank: ranks.get(s.id) })) : summaries, total: count });
});

// GET /facts/opening-tab — where the bare Facts address goes: Hot Now once
// ten public facts have heat, G.O.A.T until then (Issue #1616, Q7: 1).
router.get("/facts/opening-tab", async (_req: Request, res: Response) => {
  res.json(await openingTab());
});

// GET /facts/:factId — below the fixed /facts/* paths.

// GET /facts/hero-pictures — the picture each fact's phone card shows (Issue
// #1673; plan PLAN_FACTS_HERO_HARDENING.md): the member's own Overhype of
// themselves, else the gag example, else none, with its shape. Registered
// before `/facts/:factId`, which would read the path as an id.
router.get("/facts/hero-pictures", async (req: Request, res: Response) => {
  const q = GetFactHeroPicturesQueryParams.safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: "ids: one to fifty fact ids, comma-separated" }); return; }
  const ids = [...new Set(q.data.ids.split(",").map(Number))];
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ pictures: await heroPictures(ids, req.user?.id ?? null) });
});

router.get("/facts/:factId", async (req: Request, res: Response) => {
  const parsed = GetFactParams.safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: "Invalid params", code: "BAD_ADDRESS" }); return; }
  // The public fact and its G.O.A.T number, read together (Issue #1646).
  const found = await publicFactWithRank(parsed.data.factId);
  if (!found) {
    // Why the address stopped working, for a fact that was public (Phase 17, increment 2); else as never existed.
    const status = await statusAnswer("fact", String(parsed.data.factId));
    if (status) { res.status(410).json({ error: "Fact not available", ...status }); return; }
    res.status(404).json({ error: "Fact not found" });
    return;
  }
  const { fact, rank } = found;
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
  // Each carries where a moderator placed its face cut-out (Issue #1733).
  const faceMasks = await loadFaceMasks(offered.flatMap((g) => g.examples.male == null ? [] : [g.examples.male]));
  const overhypeExamples = offered.flatMap((g) => g.examples.male == null ? []
    : [{ gagId: g.gagId, description: g.description, imageUrl: exampleImagePath(g.examples.male), faceMask: faceMasks.get(g.examples.male) ?? null }]);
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
      ip: ipFromRequest(req),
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
    : [desc(commentsTable.reactionPeople), desc(commentsTable.createdAt)];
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
  const aMap = new Map<string, { displayName: string | null; avatarUrl: string | null; handle: string | null; legendary: boolean }>();
  if (authorIds.length) {
    // Same projection as the submitter map (lib/factSummaries.ts).
    const users = await db.select({
      id: usersTable.id,
      displayName: usersTable.displayName,
      profileImageUrl: usersTable.profileImageUrl,
      handle: publicHandleOf(),
      legendary: legendaryMarkOf(),
    })
      .from(usersTable).where(and(inArray(usersTable.id, authorIds), eq(usersTable.isActive, true)));
    for (const u of users) {
      aMap.set(u.id, { displayName: u.displayName, avatarUrl: profilePictureUrl(u.profileImageUrl), handle: u.handle, legendary: u.legendary });
    }
  }

  const viewerReactions = await getViewerReactions(viewerId, "comment", rows.map((c) => c.id));

  const toItem = (c: typeof rows[number], waiting: boolean) => ({
    id: c.id, factId: c.factId, text: c.text,
    authorId: c.authorId ?? null,
    // A comment whose author deleted their account stays, credited to a former member.
    authorName: c.authorId ? (aMap.get(c.authorId)?.displayName ?? null) : c.authorDeletedAt ? "Former member" : null,
    authorImage: c.authorId ? (aMap.get(c.authorId)?.avatarUrl ?? null) : null,
    authorHandle: c.authorId ? (aMap.get(c.authorId)?.handle ?? null) : null,
    authorLegendary: c.authorId ? (aMap.get(c.authorId)?.legendary ?? false) : false,
    createdAt: c.createdAt.toISOString(),
    ...reactionFields(c.reactionCounts, viewerReactions.get(c.id), ownsItem(c.authorId, viewerId)),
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
    // The author's own comment: counts only (F53).
    ...reactionFields({}, null, true),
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

export default router;
