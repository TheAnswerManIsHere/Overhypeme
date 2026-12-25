/**
 * @purpose An Overhype is a file from the moment it is saved (launch Phase 5, plan S16): the server renders the recipe once with the Overhype renderer and stores the JPEG at `overhypeKey(slug)`, so the Overhype no longer depends on its source photo; this module renders a recipe, bakes one Overhype, and backfills every recipe Overhype saved before baking existed.
 * @subsystem studio
 */
import { db } from "@workspace/db";
import { factsTable, overhypesTable, usersTable, type Overhype } from "@workspace/db/schema";
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import type { z } from "zod";
import type { OverhypeAspectRatio } from "@workspace/api-zod";

import { liveContent } from "./contentVisibility";
import { logger } from "./logger";
import { errorCode } from "./mediaBackup/preserve";
import { drawnCaption, generateOverhypeBuffer } from "./overhypeGenerator";
import { isAiDrawnSource, resolveBackground, resolveStoredOverhypeCaption, storedOverhypeCaption } from "./overhypeComposite";
import { ObjectStorageService } from "./objectStorage";
import { overhypeKey } from "./storageKeys";
import { storedOverhypePath } from "./pictureCopies/overhypeFile";
import { backgroundPathOf, finishOverhype, overhypeSnapshot } from "./provenance/overhype";
import { SYSTEM_ACTOR, type ProvenanceActor } from "./provenance/records";
import type { ImageSourceSchema } from "./validators/overhypeBuilder";
import { aiPictureObjectPath } from "./uploadOwnership";

type StoredImageSource = z.infer<typeof ImageSourceSchema>;

/** What a recipe render needs: the fact, the identity the caption is personalised with, and the stored recipe. */
export interface OverhypeRecipe {
  fact: { text: string | null; canonicalText: string | null } | undefined;
  /** The identity in the caption; undefined renders the fact canonically. */
  creator: { displayName: string | null; pronouns: string | null } | undefined;
  textOptions: unknown;
  imageSource: StoredImageSource;
  aspectRatio: OverhypeAspectRatio | null;
  framingTransform: { offsetX: number; offsetY: number } | null | undefined;
  /** Draw "overhype.me" (default true); false only from a save that checked `remove_watermark` (Q41). */
  watermark?: boolean;
}

/** An `ai_picture` recipe's picture: the stored Overhype already passed its ownership check when it was saved. */
async function recipeAiPicturePath(recipe: OverhypeRecipe): Promise<string | null> {
  return recipe.imageSource.type === "ai_picture" ? aiPictureObjectPath(recipe.imageSource.aiImageId) : null;
}

/** Renders a recipe to the JPEG the Overhype is, resolving its photo through the composer's source table. Throws when the photo cannot be read. */
export async function renderOverhypeRecipe(recipe: OverhypeRecipe, watermarkId?: number): Promise<Buffer> {
  const { factText, textOptions } = resolveStoredOverhypeCaption(recipe.fact, recipe.creator, recipe.textOptions);
  return generateOverhypeBuffer(
    await resolveBackground(recipe.imageSource, { aiPictureObjectPath: await recipeAiPicturePath(recipe) }),
    factText,
    textOptions,
    recipe.aspectRatio ?? "landscape",
    recipe.framingTransform ?? undefined,
    storedOverhypeCaption(recipe.fact, recipe.creator, recipe.textOptions),
    watermarkId,
    { watermark: recipe.watermark !== false, madeWithAi: isAiDrawnSource(recipe.imageSource) },
  );
}

/**
 * Renders a recipe as a traced Overhype (lib/provenance/overhype.ts): watermarked with its record id, stamped, and
 * recorded before it is returned. A bake's record names where its file is stored; a live render reuses its earlier
 * record when it draws the same bytes, since it is served on every view of an unbaked Overhype.
 */
export async function renderTracedOverhype(
  recipe: OverhypeRecipe,
  trace: { kind: "overhype_bake" | "overhype_live"; actor: ProvenanceActor | Promise<ProvenanceActor>; slug: string; factId: number | null; overhypeCreatorId?: string | null },
): Promise<Buffer> {
  const { factText, textOptions } = resolveStoredOverhypeCaption(recipe.fact, recipe.creator, recipe.textOptions);
  const finished = await finishOverhype(
    {
      kind: trace.kind,
      actor: trace.actor,
      factId: trace.factId,
      overhypeSlug: trace.slug,
      objectPath: trace.kind === "overhype_bake" ? `/objects/${overhypeKey(trace.slug, "jpg")}` : null,
      // An identity Overhype's profile photo is not part of a stored recipe, so it names no background.
      backgroundObjectPath: backgroundPathOf(recipe.imageSource, null, await recipeAiPicturePath(recipe)),
      snapshot: {
        ...overhypeSnapshot({
          drawn: drawnCaption(factText, textOptions, storedOverhypeCaption(recipe.fact, recipe.creator, recipe.textOptions)),
          factTemplate: recipe.fact?.text ?? recipe.fact?.canonicalText,
          textOptions,
          identity: recipe.creator ? { name: recipe.creator.displayName, pronouns: recipe.creator.pronouns } : null,
          imageSource: recipe.imageSource,
          aspectRatio: recipe.aspectRatio,
          framingTransform: recipe.framingTransform,
        }),
        overhypeCreatorId: trace.overhypeCreatorId ?? null,
      },
      reuseIdentical: trace.kind === "overhype_live",
    },
    (id) => renderOverhypeRecipe(recipe, id),
  );
  return finished.bytes;
}

/** A stored Overhype row, rendered as it reads today and traced as unattended work. */
async function renderTracedStoredOverhype(overhype: Overhype, kind: "overhype_bake" | "overhype_live"): Promise<Buffer> {
  return renderTracedOverhype(await recipeOf(overhype), {
    kind, actor: SYSTEM_ACTOR, slug: overhype.permalinkSlug, factId: overhype.factId, overhypeCreatorId: overhype.createdById,
  });
}

/** Stores an Overhype's JPEG. A file already there is the Overhype's file (write-once storage refuses a second), so it counts as stored. */
export async function storeOverhypeFile(slug: string, bytes: Buffer, storage = new ObjectStorageService()): Promise<void> {
  try {
    await storage.uploadObjectBuffer({ subPath: overhypeKey(slug, "jpg"), buffer: bytes, contentType: "image/jpeg" });
  } catch (err) {
    if (errorCode(err) === 412) return;
    throw err;
  }
}

/** The recipe of a stored Overhype row, personalised with its creator as they are now (what the live render drew). */
async function recipeOf(overhype: Overhype): Promise<OverhypeRecipe> {
  const [fact, creator] = await Promise.all([
    db
      .select({ text: factsTable.text, canonicalText: factsTable.canonicalText })
      .from(factsTable)
      .where(eq(factsTable.id, overhype.factId))
      .limit(1)
      .then((rows) => rows[0]),
    overhype.createdById
      ? db
          .select({ displayName: usersTable.displayName, pronouns: usersTable.pronouns })
          .from(usersTable)
          .where(and(eq(usersTable.id, overhype.createdById), eq(usersTable.isActive, true)))
          .limit(1)
          .then((rows) => rows[0])
      : Promise.resolve(undefined),
  ]);
  return {
    fact,
    creator,
    textOptions: overhype.textOptions,
    imageSource: overhype.imageSource as StoredImageSource,
    aspectRatio: (overhype.aspectRatio as OverhypeAspectRatio | null) ?? null,
    framingTransform: overhype.framingTransform as OverhypeRecipe["framingTransform"],
  };
}

/** Renders a stored recipe Overhype as it reads today, without storing it: the fallback for an Overhype not yet baked. Traced as a live render. */
export async function renderStoredOverhype(overhype: Overhype): Promise<Buffer> {
  return renderTracedStoredOverhype(overhype, "overhype_live");
}

const BACKFILL_BATCH = 50;

export interface BackfillCounts {
  selected: number;
  baked: number;
  failed: number;
}

/**
 * Bakes every recipe Overhype saved before baking existed (S16): a row with a
 * recipe, no `baked_at`, not deleted and not quarantined. Idempotent: a baked
 * row is never selected again, and a file already stored counts as baked.
 * An Overhype whose source photo is gone is counted as failed and left for the
 * next run; it keeps serving through the live render until then, as before.
 */
/** `ids` restricts the run to those rows; tests use it, since every file in a shard shares one database. */
export async function backfillOverhypeBakes(opts: { ids?: number[] } = {}): Promise<BackfillCounts> {
  const counts: BackfillCounts = { selected: 0, baked: 0, failed: 0 };
  const storage = new ObjectStorageService();
  let afterId = 0;
  for (;;) {
    const rows = await db
      .select()
      .from(overhypesTable)
      .where(
        and(
          isNotNull(overhypesTable.imageSource),
          isNull(overhypesTable.bakedAt),
          liveContent(overhypesTable),
          ne(overhypesTable.status, "quarantined"),
          // Paging by id keeps a row that failed from being selected again in this run.
          gt(overhypesTable.id, afterId),
          opts.ids ? inArray(overhypesTable.id, opts.ids) : undefined,
        ),
      )
      .orderBy(asc(overhypesTable.id))
      .limit(BACKFILL_BATCH);
    if (rows.length === 0) break;
    for (const overhype of rows) {
      afterId = overhype.id;
      counts.selected++;
      try {
        // A file already stored (another instance, or a run that stopped before
        // setting baked_at) is the Overhype's file: record it without re-rendering.
        // One stored before the rename is under its old key (`overhypeObjectPaths`), and stays there.
        const stored = await storedOverhypePath({ slug: overhype.permalinkSlug, bakedAt: null, filePath: null, imageSource: null });
        if (!stored) await storeOverhypeFile(overhype.permalinkSlug, await renderTracedStoredOverhype(overhype, "overhype_bake"), storage);
        await db
          .update(overhypesTable)
          .set({ bakedAt: new Date(), filePath: stored ?? `/objects/${overhypeKey(overhype.permalinkSlug, "jpg")}` })
          .where(and(eq(overhypesTable.id, overhype.id), isNull(overhypesTable.bakedAt)));
        counts.baked++;
      } catch (err) {
        counts.failed++;
        logger.warn({ err, slug: overhype.permalinkSlug }, "[overhype-bake] could not bake a recipe Overhype; it keeps the live render");
      }
    }
  }
  return counts;
}

