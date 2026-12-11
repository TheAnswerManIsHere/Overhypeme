/**
 * @purpose The Fact of the Day email's picture (Issue #1817; plan docs/plans/PLAN_FOTD_PICTURE.md): at queue time, each recipient's newest public, live picture of themselves for the day's fact (Q3: 1); at serving time, for anyone and with no session, that picture while it is still public, else the fact's first offered example with the face cut-out drawn on by the site's own drawing code, else a placeholder. The email carries an address naming a candidate; what is served is decided on every request.
 * @subsystem public-site
 */
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db, imagePromptAttemptsTable, userAiImagesTable } from "@workspace/db";
import { exampleFaceMaskSchema } from "@workspace/api-zod";
import { drawCutout, LABEL_FONT_FAMILY, type CutoutContext, type CutoutMask } from "@workspace/api-zod/faceCutout";
import { publiclyListable } from "./memeVisibility";
import { showsTheirMaker } from "./heroPictures";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
import { loadOverhype } from "./overhypes";
import { offeredExamplePictures } from "./gags/resolver";
import { loadFaceMasks } from "./exampleFaceMasks";
import { ObjectStorageService } from "./objectStorage";
import { logger } from "./logger";
import { loadBackgroundImage } from "./memeGenerator";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** The widest picture the email is sent: sharp on a phone at two device pixels, light to download. */
export const EMAIL_PICTURE_MAX_WIDTH = 1200;

/** The placeholder's size: the shape of a landscape card. */
const PLACEHOLDER_SIZE = { w: 1200, h: 800 } as const;

/** The picture's address in the email: the fact, and the recipient's own public picture when they had one at queue time. */
export function factOfTheDayPictureUrl(siteBaseUrl: string, factId: number, overhypeSlug: string | null): string {
  const origin = siteBaseUrl.replace(/\/+$/, "");
  const base = `${origin}/api/facts/${factId}/email-picture`;
  return overhypeSlug ? `${base}?overhype=${encodeURIComponent(overhypeSlug)}` : base;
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
 * the named Overhype only while anyone may open it (public, live, not
 * restricted, its fact live), of this fact, and showing its maker; else the
 * fact's first offered example when it has a valid placement; else the
 * placeholder. A slug that fails for any reason falls through exactly as an
 * unknown one does, so the address tells nobody whether an Overhype exists.
 */
export async function resolveEmailPicture(factId: number, overhypeSlug: string | null): Promise<EmailPicture> {
  if (overhypeSlug) {
    const o = await loadOverhype(overhypeSlug);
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
  // The meme renderer's decode: a picture the canvas decoder refuses though it is a valid image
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
 * Drawn cut-outs, by example and placement: a re-placed oval is a new key,
 * never a stale answer. The promise is kept, so concurrent misses (a batch's
 * opens arriving together) share one download and draw; a failure is forgotten.
 */
const drawn = new Map<string, Promise<Buffer>>();
const DRAWN_KEEP = 16;

/** The cut-out composite for an example, drawn at most once per placement in this process. */
export function cutoutPictureFor(picture: Extract<EmailPicture, { kind: "cutout" }>, storage = new ObjectStorageService()): Promise<Buffer> {
  const key = `${picture.attemptId}:${JSON.stringify(picture.mask)}`;
  let bytes = drawn.get(key);
  if (bytes) drawn.delete(key); // re-set below, so the oldest unused is the one evicted
  else {
    bytes = (async () => {
      const file = await storage.getObjectEntityFile(picture.path);
      const response = await storage.downloadObject(file, 3600);
      return drawCutoutPicture(Buffer.from(await response.arrayBuffer()), picture.mask);
    })();
    bytes.catch(() => { if (drawn.get(key) === bytes) drawn.delete(key); });
  }
  drawn.set(key, bytes);
  if (drawn.size > DRAWN_KEEP) drawn.delete(drawn.keys().next().value!);
  return bytes;
}

/** Tests only: forget drawn cut-outs. */
export function forgetDrawnCutouts(): void {
  drawn.clear();
}
