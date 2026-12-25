/**
 * @purpose The Fact of the Day email's picture (Issue #1817; plan docs/plans/PLAN_FOTD_PICTURE.md): at queue time, each recipient's newest public, live picture of themselves for the day's fact (Q3: 1); at serving time, for anyone and with no session, that picture while it is still public, else the fact's first offered example with the face cut-out drawn on by the site's own drawing code, else a placeholder. The email carries an address naming a candidate; what is served is decided on every request.
 * @subsystem public-site
 */
import path from "node:path";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db, imagePromptAttemptsTable, imageProvenanceTable, userAiImagesTable } from "@workspace/db";
import { exampleFaceMaskSchema } from "@workspace/api-zod";
import { drawCutout, LABEL_FONT_FAMILY, type CutoutContext, type CutoutMask } from "@workspace/api-zod/faceCutout";
import { publiclyListable } from "./overhypeVisibility";
import { showsTheirMaker } from "./heroPictures";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
import { loadAiImage } from "./aiImages";
import { offeredExamplePictures } from "./gags/resolver";
import { loadFaceMasks } from "./exampleFaceMasks";
import { ObjectNotFoundError, ObjectStorageService } from "./objectStorage";
import { logger } from "./logger";
import { finishAndStore, SYSTEM_ACTOR, type ProvenanceActor } from "./provenance/records";
import { loadBackgroundImage } from "./overhypeGenerator";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** The widest picture the email is sent: sharp on a phone at two device pixels, light to download. */
export const EMAIL_PICTURE_MAX_WIDTH = 1200;

/** The placeholder's size: the shape of a landscape card. */
const PLACEHOLDER_SIZE = { w: 1200, h: 800 } as const;

/** The picture's address in the email: the fact, and the recipient's own public picture when they had one at queue time. */
export function factOfTheDayPictureUrl(siteBaseUrl: string, factId: number, aiImageSlug: string | null): string {
  const origin = siteBaseUrl.replace(/\/+$/, "");
  const base = `${origin}/api/facts/${factId}/email-picture`;
  return aiImageSlug ? `${base}?ai-image=${encodeURIComponent(aiImageSlug)}` : base;
}

/**
 * Queue time: for each recipient, their newest public, live, unrestricted
 * member picture of this fact that shows them (Q3: 1, David 2026-12-10: a
 * newer private one never hides an older public one). One read for the whole
 * batch, inside its transaction; no image is read or drawn.
 */
const QUEUE_READ_CHUNK = 5000;

export async function publicOwnPictureSlugs(tx: Tx, factId: number, userIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (userIds.length === 0) return out;
  const a = imagePromptAttemptsTable;
  // Chunked so a large batch stays far under Postgres's bind-parameter limit.
  for (let i = 0; i < userIds.length; i += QUEUE_READ_CHUNK) {
    const rows = await tx
      .selectDistinctOn([a.userId], { userId: a.userId, slug: userAiImagesTable.permalinkSlug })
      .from(a)
      .innerJoin(userAiImagesTable, eq(userAiImagesTable.attemptId, a.id))
      .where(and(
        eq(a.factId, factId),
        inArray(a.userId, userIds.slice(i, i + QUEUE_READ_CHUNK)),
        showsTheirMaker(a),
        eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE),
        isNotNull(userAiImagesTable.permalinkSlug),
        // Public, live, not restricted by a report: the rule every public listing uses.
        publiclyListable(userAiImagesTable),
      ))
      .orderBy(a.userId, desc(a.id));
    for (const r of rows) if (r.userId && r.slug) out.set(r.userId, r.slug);
  }
  return out;
}

/** What the picture address serves now. */
export type EmailPicture =
  | { kind: "own"; servedPath: string }
  | { kind: "cutout"; attemptId: number; path: string; mask: CutoutMask }
  | { kind: "placeholder" };

/**
 * Serving time, as an anonymous visitor would be answered, whoever asks:
 * the named AI Image only while anyone may open it (public, live, not
 * restricted, its fact live), of this fact, and showing its maker; else the
 * fact's first offered example when it has a valid placement; else the
 * placeholder. A slug that fails for any reason falls through exactly as an
 * unknown one does, so the address tells nobody whether an AI Image exists.
 */
export async function resolveEmailPicture(factId: number, aiImageSlug: string | null): Promise<EmailPicture> {
  if (aiImageSlug) {
    const o = await loadAiImage(aiImageSlug);
    if (o && o.isPublic && o.isLive && !o.restricted && o.factIsActive && o.factId === factId && !o.someone && await showsItsMaker(o.id)) {
      return { kind: "own", servedPath: o.servedPath };
    }
  }
  const example = (await offeredExamplePictures([factId])).get(factId);
  if (!example) return { kind: "placeholder" };
  const stored = (await loadFaceMasks([example.attemptId])).get(example.attemptId);
  const valid = stored ? exampleFaceMaskSchema.safeParse(stored) : null;
  if (!valid?.success) return { kind: "placeholder" };
  const [row] = await db
    .select({ path: imagePromptAttemptsTable.generatedImageObjectPath })
    .from(imagePromptAttemptsTable)
    .where(eq(imagePromptAttemptsTable.id, example.attemptId))
    .limit(1);
  if (!row?.path) return { kind: "placeholder" };
  return { kind: "cutout", attemptId: example.attemptId, path: row.path, mask: valid.data };
}

/** Whether this member picture shows the member who made it (the shared rule; a friend's or a pet's never). */
async function showsItsMaker(aiImageId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: userAiImagesTable.id })
    .from(userAiImagesTable)
    .innerJoin(imagePromptAttemptsTable, eq(imagePromptAttemptsTable.id, userAiImagesTable.attemptId))
    .where(and(eq(userAiImagesTable.id, aiImageId), showsTheirMaker(imagePromptAttemptsTable)))
    .limit(1);
  return !!row;
}

// ── Drawing ──────────────────────────────────────────────────────────────────

let labelFontRegistered: boolean | null = null;

/** Where a bundled asset is, from source (src/lib) or from the build (dist/). */
function assetFile(...parts: string[]): string {
  const candidates = [path.resolve(__dirname, "assets", ...parts), path.resolve(__dirname, "..", "assets", ...parts)];
  return candidates.find((c) => { try { return fs.statSync(c).isFile(); } catch { return false; } }) ?? candidates[0]!;
}

/** The label's face, the site's own Oswald 700 file (@fontsource), registered once. */
export function ensureLabelFont(): boolean {
  if (labelFontRegistered !== null) return labelFontRegistered;
  try {
    labelFontRegistered = GlobalFonts.registerFromPath(assetFile("fonts", "Oswald-Bold.woff2"), LABEL_FONT_FAMILY) != null;
  } catch {
    labelFontRegistered = false;
  }
  return labelFontRegistered;
}

/** The output size for a picture: whole, at its own proportions, no wider than the email needs. */
function outputSize(naturalW: number, naturalH: number): { w: number; h: number; scale: number } {
  // The canvas library aborts the process on a size it cannot make, so a bad picture is refused here as an error.
  if (!(naturalW > 0 && naturalH > 0 && Number.isFinite(naturalW) && Number.isFinite(naturalH))) throw new Error(`the picture has no usable size (${naturalW}x${naturalH})`);
  const scale = Math.min(1, EMAIL_PICTURE_MAX_WIDTH / naturalW);
  return { w: Math.max(1, Math.round(naturalW * scale)), h: Math.max(1, Math.round(naturalH * scale)), scale };
}

/**
 * The example with the cut-out drawn on, as JPEG. Drawn the site's way: the
 * cut-out in the picture's natural pixels under one transform that scales
 * them to the output, never at reduced dimensions (the stroke clamps and the
 * label's fitting depend on them).
 */
async function drawCutoutPicture(source: Buffer, mask: CutoutMask): Promise<Buffer> {
  // The Overhype renderer's decode: a picture the canvas decoder refuses though it is a valid image
  // (a GPT Image PNG's C2PA manifest embeds an SVG icon, which the decoder sniffs as SVG) goes through sharp.
  return drawCutoutCanvas(await loadBackgroundImage(source), mask).encode("jpeg", 85);
}

/** The composite on a canvas, before encoding: what the parity test compares with the browser's drawing. */
export function drawCutoutCanvas(img: Image | { width: number; height: number }, mask: CutoutMask, paintPicture?: (ctx: SKRSContext2D, w: number, h: number) => void) {
  if (!ensureLabelFont()) throw new Error("the label font could not be registered");
  const { w, h, scale } = outputSize(img.width, img.height);
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (paintPicture) paintPicture(ctx, w, h);
  else ctx.drawImage(img as Image, 0, 0, w, h);
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  // The site's drawing, its label placed where Chromium's "middle" puts it (this canvas's "middle" sits lower).
  drawCutout(ctx as unknown as CutoutContext, mask, img.width, img.height, { labelBaseline: "browser-matched" });
  ctx.restore();
  return canvas;
}

let placeholderBytes: Promise<Buffer> | null = null;

/** The placeholder: the hero card's look, the brand orange fading to the card's dark, the logo in the middle. Drawn once. */
export function placeholderPicture(): Promise<Buffer> {
  return (placeholderBytes ??= (async () => {
    const { w, h } = PLACEHOLDER_SIZE;
    const canvas = createCanvas(w, h);
    const ctx = canvas.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#803300");
    g.addColorStop(0.5, "#3d1f0d");
    g.addColorStop(1, "#1f1f22");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    try {
      const logo = await loadImage(fs.readFileSync(assetFile("images", "logo.svg")));
      const lw = w * 0.5, lh = (logo.height / logo.width) * lw;
      ctx.globalAlpha = 0.6;
      ctx.drawImage(logo, (w - lw) / 2, (h - lh) / 2, lw, lh);
    } catch (err) {
      logger.warn({ err }, "Fact of the Day placeholder drawn without its logo");
    }
    return canvas.encode("png");
  })().catch((err) => { placeholderBytes = null; throw err; }));
}

/**
 * The example with its cut-out baked in, as a saved copy (#1910; David,
 * 2026-12-15: "create a copy with the oval baked in that any tool which needs
 * to share the image can use … If an admin does decide to move the oval,
 * simply save a new copy"). One file per example and placement, named by both,
 * so a moved oval is a new file and a copy is never stale. The moderator's
 * Save writes it (`routes/exampleFaceMasks.ts`); a placement saved before
 * copies existed gets its copy the first time it is asked for.
 */
export function cutoutCopyPath(attemptId: number, mask: CutoutMask): string {
  const placement = createHash("sha256").update(JSON.stringify(mask)).digest("hex").slice(0, 16);
  return `example-cutouts/${attemptId}/${placement}.jpg`;
}

/** The saved copy for this example and placement, saved now if it is not there yet. */
export async function cutoutPictureFor(picture: Extract<EmailPicture, { kind: "cutout" }>, storage = new ObjectStorageService(), actor: ProvenanceActor = SYSTEM_ACTOR): Promise<Buffer> {
  const subPath = cutoutCopyPath(picture.attemptId, picture.mask);
  const saved = await readSavedCopy(storage, subPath);
  if (saved) return saved;
  const source = await storage.downloadObject(await storage.getObjectEntityFile(picture.path), 3600);
  const drawn = await drawCutoutPicture(Buffer.from(await source.arrayBuffer()), picture.mask);
  // The copy passes the one finishing step like every picture that leaves the
  // site, as an AI Image's marked copy does (memberPictures/markedCopy.ts): its
  // own stamped, AI-labelled record, naming the example's record it is made from.
  const [[original], [attempt]] = await Promise.all([
    db.select({ id: imageProvenanceTable.id }).from(imageProvenanceTable)
      .where(and(eq(imageProvenanceTable.attemptId, picture.attemptId), eq(imageProvenanceTable.objectPath, picture.path)))
      .orderBy(desc(imageProvenanceTable.createdAt)).limit(1),
    db.select({ factId: imagePromptAttemptsTable.factId }).from(imagePromptAttemptsTable)
      .where(eq(imagePromptAttemptsTable.id, picture.attemptId)).limit(1),
  ]);
  try {
    const finished = await finishAndStore({
      store: storage,
      subPathFor: () => subPath,
      bytes: drawn,
      kind: "ai_marked",
      actor,
      stamp: true,
      stampAiGenerated: true,
      sourceProvenanceId: original?.id ?? null,
      attemptId: picture.attemptId,
      factId: attempt?.factId ?? null,
      snapshot: { marks: { faceCutout: true } },
    });
    return finished.bytes;
  } catch (err) {
    // Save only creates (`uploadObjectBuffer`): when another request saved the same copy first, that one is the copy.
    const other = await readSavedCopy(storage, subPath);
    if (other) return other;
    throw err;
  }
}

async function readSavedCopy(storage: ObjectStorageService, subPath: string): Promise<Buffer | null> {
  try {
    const response = await storage.downloadObject(await storage.getObjectEntityFile(`/objects/${subPath}`), 3600);
    return Buffer.from(await response.arrayBuffer());
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return null;
    throw err;
  }
}
