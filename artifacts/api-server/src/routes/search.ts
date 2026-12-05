/**
 * @purpose Global search over HTTP (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §4 and Security, increment 4): `GET /search?q=&type=&limit=&offset=`, one read for the nav's suggestions and the results page. Unauthenticated, under the global limiter, never cached at the edge; the query is bounded at 100 characters, the type is one of five, and a page is small. It never writes search history: that is the submit's own write (`POST /users/me/search-history`).
 * @subsystem public-site
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { setNoStore } from "../lib/cacheHeaders";
import { MAX_SEARCH_LIMIT, SEARCH_TYPES, globalSearch, isSearchType } from "../lib/globalSearch";
import { parseFilterParam } from "../lib/textMatch";

const router: IRouter = Router();

/** Rows per type when every type is asked for (the results page's groups and the suggestions). */
const DEFAULT_GROUP_LIMIT = 5;
/** Rows per page when one type is asked for (a group's "see all"). */
const DEFAULT_TYPE_LIMIT = 24;

/** The longest offset accepted: nine digits, far past any catalogue, so a type pages to its end. */
const MAX_OFFSET = 999_999_999;

/** A whole number in [min, max] from a query value, the fallback when absent, or null when it is anything else. */
function intParam(raw: unknown, min: number, max: number, fallback: number): number | null {
  if (raw === undefined) return fallback;
  if (typeof raw !== "string" || !/^\d{1,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

router.get("/search", async (req: Request, res: Response) => {
  setNoStore(res);
  // The query is required, and bounded as every list filter's is; a blank one finds nothing.
  const parsed = req.query["q"] === undefined ? null : parseFilterParam(req.query["q"]);
  if (!parsed?.ok) { res.status(400).json({ error: "Invalid query" }); return; }
  const q = parsed.q?.trim() ?? "";
  const type = req.query["type"];
  if (type !== undefined && !isSearchType(type)) { res.status(400).json({ error: "Invalid type" }); return; }
  const limit = intParam(req.query["limit"], 1, MAX_SEARCH_LIMIT, type ? DEFAULT_TYPE_LIMIT : DEFAULT_GROUP_LIMIT);
  const offset = intParam(req.query["offset"], 0, MAX_OFFSET, 0);
  if (limit === null || offset === null) { res.status(400).json({ error: "Invalid page" }); return; }
  const groups = await globalSearch(q, {
    types: type ? [type] : SEARCH_TYPES,
    limit, offset, viewerId: req.user?.id,
  });
  res.json({ q, groups });
});

export default router;
