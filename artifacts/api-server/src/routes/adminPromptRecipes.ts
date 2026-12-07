/**
 * The prompt tuner's recipe routes (part 2; plan
 * `docs/plans/PLAN_PROMPT_TUNER.md`, *Proposed Design* A and D). Admin only.
 *
 *   GET  /api/admin/prompt-recipes                    every piece (its label, when it appears, slots, baseline) and every image engine family with its versions, live version and promotions
 *   POST /api/admin/prompt-recipes/:family/versions   save a new version (never edits one); refused when the wording is malformed or does not fit the prompt budget
 *   POST /api/admin/prompt-recipes/:family/promote    make a version (or, with null, the baseline) live; a changed policy line needs confirmPolicy
 *   POST /api/admin/prompt-recipes/:family/preview    compile a fact's latest drawn gag (frozen on its render attempt) with candidate wording, with no model call
 *
 * Saving or previewing changes nothing live. A promotion changes the wording
 * renders on that family's engines use from then on, never which engine.
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@workspace/db";
import { imagePromptAttemptsTable } from "@workspace/db/schema";
import { promptRecipePreviewSchema, promptRecipePromoteSchema, promptRecipeSaveSchema } from "@workspace/api-zod";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { requireAdmin } from "./admin";
import { z } from "zod";
import { bounded, int, text } from "../lib/adminInputBounds";
import { RECIPE_PIECE_KEYS } from "../lib/imagePrompt/recipe";
import { RECIPE_PIECES, recipeProblems } from "../lib/imagePrompt/recipe";
import { draftRecipe, listRecipeFamilies, promoteRecipe, RecipeRefused, saveRecipeVersion } from "../lib/imagePrompt/recipeStore";
import { recipeBudgetProblems } from "../lib/imagePrompt/promptBudget";
import { markRecipe, segmentsOf } from "../lib/imagePrompt/recipeHighlight";
import { recompileStoredAttempt } from "../lib/imagePromptJobs";

const router: IRouter = Router();

// Input bounds (Phase 13, increment 6): size, type and allowed keys only; the handlers keep the semantic checks.
// Piece wording is capped at the 4000 the shared schema already allows; a note at its 500.
const familyParams = z.strictObject({ family: text(64) });
const piecesBound = z.strictObject(Object.fromEntries(RECIPE_PIECE_KEYS.map((k) => [k, text(4000).optional()])));
const versionIdBound = int(1, 2_147_483_647).nullable();

/** How many of a fact's newest compiled attempts the preview tries before it refuses. */
const PREVIEW_CANDIDATES = 20;

const familyParam = (req: Request): string | null => {
  const f = String(req.params["family"] ?? "");
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(f) ? f : null;
};

function refused(res: Response, err: unknown): boolean {
  if (!(err instanceof RecipeRefused)) return false;
  res.status(409).json({ error: "recipe_refused", refusal: err.message, ...err.details });
  return true;
}

router.get("/admin/prompt-recipes", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  res.json({
    pieces: RECIPE_PIECES.map((p) => ({ key: p.key, label: p.label, group: p.group, when: p.when, slots: p.slots, policy: "policy" in p && !!p.policy, baseline: p.text })),
    families: await listRecipeFamilies(),
  });
});

router.post("/admin/prompt-recipes/:family/versions", requireAdmin, bounded({ params: familyParams, body: z.strictObject({ pieces: piecesBound.optional(), note: text(500).optional(), basedOnVersionId: versionIdBound.optional() }) }), async (req: AuthenticatedRequest, res: Response) => {
  const family = familyParam(req);
  if (!family) { res.status(400).json({ error: "Invalid family" }); return; }
  const parsed = promptRecipeSaveSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: "Invalid body", details: parsed.error.flatten() }); return; }
  try {
    res.status(201).json({ version: await saveRecipeVersion({ family, ...parsed.data, userId: req.user.id }) });
  } catch (err) {
    if (!refused(res, err)) throw err;
  }
});

router.post("/admin/prompt-recipes/:family/promote", requireAdmin, bounded({ params: familyParams, body: z.strictObject({ versionId: versionIdBound.optional(), confirmPolicy: z.boolean().optional() }) }), async (req: AuthenticatedRequest, res: Response) => {
  const family = familyParam(req);
  if (!family) { res.status(400).json({ error: "Invalid family" }); return; }
  const parsed = promptRecipePromoteSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: "Invalid body", details: parsed.error.flatten() }); return; }
  try {
    res.json({ promotion: await promoteRecipe({ family, ...parsed.data, userId: req.user.id }) });
  } catch (err) {
    if (!refused(res, err)) throw err;
  }
});

router.post("/admin/prompt-recipes/:family/preview", requireAdmin, bounded({
  params: familyParams,
  body: z.strictObject({
    pieces: piecesBound.optional(),
    basedOnVersionId: versionIdBound.optional(),
    factId: int(1, 2_147_483_647).optional(),
    subjectRenderMode: z.enum(["human_identity_i2i", "nonhuman_subject_i2i", "t2i_fallback"]).optional(),
  }),
}), async (req: Request, res: Response) => {
  const family = familyParam(req);
  if (!family) { res.status(400).json({ error: "Invalid family" }); return; }
  const parsed = promptRecipePreviewSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: "Invalid body", details: parsed.error.flatten() }); return; }
  const { pieces, factId, subjectRenderMode } = parsed.data;
  const { draft: recipe } = await draftRecipe(family, parsed.data.basedOnVersionId, pieces);
  // The newest attempt for this fact and photo type that was compiled (a
  // direct attempt stores only its compiled prompt; a planned one before the
  // switch stored both) and whose own frozen gag still compiles directly. An
  // older planned attempt frozen before casts were read cannot, and is passed
  // over rather than drawn with today's gag, which would preview a picture
  // nobody asked for.
  const candidates = await db.select().from(imagePromptAttemptsTable)
    .where(and(eq(imagePromptAttemptsTable.factId, factId), eq(imagePromptAttemptsTable.subjectRenderMode, subjectRenderMode), isNotNull(imagePromptAttemptsTable.compiledPrompt)))
    .orderBy(desc(imagePromptAttemptsTable.id)).limit(PREVIEW_CANDIDATES);
  const problems = [...recipeProblems(pieces), ...recipeBudgetProblems(recipe)];
  if (candidates.length === 0) {
    res.status(404).json({ error: "no_stored_render", refusal: "this fact has no drawn picture for that photo type yet; a moderation render of one of its gags makes one", problems });
    return;
  }
  let attempt: (typeof candidates)[number] | undefined;
  let compiled: Awaited<ReturnType<typeof recompileStoredAttempt>> = null;
  for (const candidate of candidates) {
    compiled = await recompileStoredAttempt(candidate, recipe);
    if (compiled) { attempt = candidate; break; }
  }
  if (!attempt || !compiled) {
    res.status(409).json({ error: "render_unusable", refusal: "this fact's recent pictures were drawn before its gags' casts were read, so their gags cannot be compiled again; a moderation render of one of its gags makes one that can", problems });
    return;
  }
  // The same gag compiled with marked wording, read back into wording and the
  // fact's own text so the editor can highlight what the recipe contributes.
  const marked = await recompileStoredAttempt(attempt, markRecipe(recipe));
  const markedById = new Map((marked?.promptBreakdown ?? []).map((s) => [s.id, s.text]));
  res.json({
    attemptId: attempt.id,
    prompt: compiled.prompt,
    length: compiled.prompt.length,
    sections: (compiled.promptBreakdown ?? []).filter((s) => s.status !== "empty").map((s) => {
      const segs = segmentsOf(markedById.get(s.id) ?? "");
      return { id: s.id, label: s.label, status: s.status, text: s.text, segments: segs.map((g) => g.text).join("") === s.text ? segs : [{ text: s.text, piece: null }] };
    }),
    overflowBy: compiled.diagnostics?.requiredBudgetOverflow?.overBy ?? 0,
    problems,
  });
});

export default router;
