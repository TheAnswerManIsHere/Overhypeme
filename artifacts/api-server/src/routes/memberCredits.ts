/**
 * @purpose A member's own credit statement for the Profile page's Credits card (Issue #1461, plan PLAN_MEMBER_CREDIT_HISTORY.md): the session's account only, no parameter names an account, and only member-safe fields leave the server.
 * @subsystem membership
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { MAX_QUERY_LENGTH, MEMBER_CREDIT_PAGE, memberCreditStatementSchema } from "@workspace/api-zod";
import { memberCreditStatement } from "../lib/credits/statement";
import { setNoStore } from "../lib/cacheHeaders";

const router: IRouter = Router();

/** How many of the newest lines to return; no ceiling, so Show more always reaches the oldest (scope C5). */
const query = z.object({
  limit: z.coerce.number().int().positive().default(MEMBER_CREDIT_PAGE),
  // The shared filter (plan PLAN_SEARCH_AND_FILTER.md §3): lines kept by the words the card shows.
  q: z.string().max(MAX_QUERY_LENGTH).optional(),
}).strict();

router.get("/me/credits", async (req: Request, res: Response) => {
  setNoStore(res);
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const parsed = query.safeParse(req.query);
  if (!parsed.success) { res.status(400).json({ error: "limit must be a positive whole number, and a filter at most 100 characters" }); return; }
  // Parsed through the strict schema so nothing beyond the member-safe fields can be sent.
  res.json(memberCreditStatementSchema.parse(await memberCreditStatement(req.user.id, parsed.data.limit, undefined, undefined, parsed.data.q)));
});

export default router;
