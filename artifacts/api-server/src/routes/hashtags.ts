/**
 * @purpose The hashtag list behind the home page's Trending Topics: hashtags ordered by the summed decayed heat of their live facts (lib/heat.ts), fact count breaking ties, optionally filtered by name.
 * @subsystem community
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { ListHashtagsQueryParams } from "@workspace/api-zod";
import { trendingHashtags } from "../lib/heat";

const router: IRouter = Router();

router.get("/hashtags", async (req: Request, res: Response) => {
  const parsed = ListHashtagsQueryParams.safeParse(req.query);
  const limit = parsed.success ? (parsed.data.limit ?? 50) : 50;
  const search = parsed.success ? parsed.data.search : undefined;
  res.json({ hashtags: await trendingHashtags(limit, search) });
});

export default router;
