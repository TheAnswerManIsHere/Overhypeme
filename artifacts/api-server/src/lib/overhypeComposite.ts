/**
 * Phase-4 shared composite module.
 *
 * Single entry point invoked by the three Overhype-render endpoints
 *   POST /api/render-preview   — anonymous transient render, returns bytes
 *   POST /api/render-download  — same render, served as an attachment
 *   POST /api/overhypes            — authenticated save, persists to GCS + DB
 *
 * Identical inputs produce the same drawing across all three endpoints, so
 * what is downloaded or saved is what the preview showed. Each picture is then
 * marked with its own provenance record id (image tracing, #912), so the
 * bytes differ only by that invisible mark and the stamp; the composite
 * identity test checks the drawing beneath. To keep that property robust: this module owns the imageSource →
 * BackgroundSource resolution and the personalised-text rendering, then
 * delegates the actual canvas work to the existing `generateOverhypeBuffer`
 * (the single node-canvas implementation in this codebase). Callers MUST NOT
 * call `generateOverhypeBuffer` directly for new code — go through here so any
 * future tweak to text rendering or asset resolution lands in one place.
 */

import { overhypeMadeWithAi } from "./madeWithAi";
import { Buffer } from "node:buffer";
import { drawnCaption, generateOverhypeBuffer, type BackgroundSource, type FramingTransform, type TextOptions } from "./overhypeGenerator";
import { renderPersonalized, CANONICAL_NAME } from "./renderCanonical";
import { ObjectStorageService } from "./objectStorage";
import { backgroundPathOf, finishOverhype, overhypeSnapshot } from "./provenance/overhype";
import type { ProvenanceActor } from "./provenance/records";
import type { ImageSource } from "./validators/overhypeBuilder";
import { overhypeCaption, type OverhypeAspectRatio, type OverhypeCaption } from "@workspace/api-zod";

export interface ComposeOverhypeInput {
  /**
   * Raw fact text, possibly tokenised with `{NAME}`, `{SUBJ}`, etc. The
   * composite calls `renderPersonalized` on this string before drawing.
   */
  factTextTemplate: string;
  /** Personalised name to substitute into the fact text. */
  name: string;
  /** Pronouns in canonical "subj/obj" form (e.g. "they/them"). */
  pronouns: string;
  /** Where the background image comes from. Resolved internally. */
  imageSource: ImageSource;
  textOptions?: TextOptions;
  framingTransform?: FramingTransform | null;
  aspectRatio?: OverhypeAspectRatio;
  /** Draw "overhype.me" (default true). False only from a caller that checked `remove_watermark` (Q41). */
  watermark?: boolean;
}

export interface ComposeOverhypeOptions {
  /**
   * Object-path of the user's profile photo (`/objects/...`), used to resolve
   * `imageSource.type === "identity"`. Required when the caller wants to allow
   * identity Overhypes; omitted otherwise.
   */
  profileImageObjectPath?: string | null;
  /** Object path of the `ai_picture` source's picture, resolved by the caller after its ownership check. */
  aiPictureObjectPath?: string | null;
  /** Optional override for the storage service (test seam). */
  objectStorage?: ObjectStorageService;
  /** The provenance record id to watermark into the pixels; only lib/provenance/overhype.ts's caller passes it. */
  watermarkId?: number;
}

export interface ComposeOverhypeResult {
  buffer: Buffer;
  /** Always image/jpeg today — encoded by `generateOverhypeBuffer`. */
  mime: "image/jpeg";
}

const defaultObjectStorage = new ObjectStorageService();

/**
 * Personalise the split caption halves the same way the fact text itself is
 * personalised.
 *
 * The studio's split slider cuts the **raw template** into `topText` /
 * `bottomText` and sends both over the wire, and `generateOverhypeBuffer` draws
 * that pair in preference to `factText` whenever it is present. So
 * personalising `factText` alone resolves a string that is then thrown away,
 * and the finished image renders the literal `{NAME}`. Every render path that
 * calls `renderPersonalized` for the fact text must call this for the options
 * in the same breath.
 *
 * Each half is substituted independently, which is exactly what the client's
 * `LivePreview` does (`renderFactSegments` per block) — so the server render
 * stays byte-faithful to the preview the user approved.
 */
export function personalizeOverhypeTextOptions<T extends Pick<TextOptions, "topText" | "bottomText">>(
  options: T | undefined,
  name: string | null | undefined,
  pronouns: string | null | undefined,
): T | undefined {
  if (!options) return options;
  if (!name) return options;
  const next = { ...options };
  if (typeof next.topText === "string") {
    next.topText = renderPersonalized(next.topText, name, pronouns);
  }
  if (typeof next.bottomText === "string") {
    next.bottomText = renderPersonalized(next.bottomText, name, pronouns);
  }
  return next;
}

/** The columns a stored-recipe render needs from the fact row. */
export interface StoredOverhypeFactRow {
  text: string | null;
  canonicalText: string | null;
}

/** The columns a stored-recipe render needs from the Overhype's creator. */
export interface StoredOverhypeCreatorRow {
  displayName: string | null;
  pronouns: string | null;
}

/**
 * Resolve the caption a stored Overhype recipe should be re-rendered with.
 *
 * An Overhype row stores the fact by reference (`fact_id`) plus a `text_options`
 * blob whose `topText`/`bottomText` are the fact **template** cut in two by
 * the studio's split slider. `generateOverhypeBuffer` draws that pair in
 * preference to the fact sentence, so personalising only the sentence leaves
 * the literal `{NAME}` in the finished image. Both must be personalised with
 * the SAME identity — which is why this lives in one helper rather than being
 * re-derived at each render endpoint (`/overhypes/:slug/image` and the two Zazzle
 * exports, deleted with merch in launch Phase 4, each had their own copy, and
 * each had the same hole).
 *
 * When the creator is gone (deleted/inactive user, or an anonymous Overhype) the
 * caption falls back to the fact's canonical rendering, and the split halves
 * are rendered canonically too so the two stay in agreement.
 */
export function resolveStoredOverhypeCaption(
  fact: StoredOverhypeFactRow | undefined,
  creator: StoredOverhypeCreatorRow | undefined,
  storedTextOptions: unknown,
): { factText: string; textOptions: TextOptions | undefined } {
  const storedOptions = (storedTextOptions ?? undefined) as TextOptions | undefined;
  const rawTemplate = fact?.text ?? fact?.canonicalText ?? "";

  if (creator?.displayName && rawTemplate) {
    return {
      factText: renderPersonalized(rawTemplate, creator.displayName, creator.pronouns),
      textOptions: personalizeOverhypeTextOptions(storedOptions, creator.displayName, creator.pronouns),
    };
  }

  return {
    factText: fact?.canonicalText ?? fact?.text ?? "",
    // CANONICAL_NAME + they/them is precisely the identity `renderCanonical`
    // (and therefore `facts.canonical_text`) uses, so the halves and the
    // sentence resolve to the same words.
    textOptions: personalizeOverhypeTextOptions(storedOptions, CANONICAL_NAME, "they/them"),
  };
}

/**
 * The caption a stored recipe draws, in runs with the name marked (#870): the
 * same identity `resolveStoredOverhypeCaption` personalises with, applied to the
 * templates, so the name is drawn in its colour exactly as the preview drew
 * it. Undefined when there is no template, which leaves the generator to draw
 * the resolved words unmarked.
 */
export function storedOverhypeCaption(
  fact: StoredOverhypeFactRow | undefined,
  creator: StoredOverhypeCreatorRow | undefined,
  storedTextOptions: unknown,
): OverhypeCaption | undefined {
  const template = fact?.text ?? "";
  if (!template) return undefined;
  const halves = (storedTextOptions ?? undefined) as Pick<TextOptions, "topText" | "bottomText"> | undefined;
  return creator?.displayName
    ? overhypeCaption(template, halves, creator.displayName, creator.pronouns)
    : overhypeCaption(template, halves, CANONICAL_NAME, "they/them");
}

/**
 * Source-kind manifest. Each `imageSource.type` resolves to a
 * `BackgroundSource` via exactly one entry below — adding a new source kind
 * means adding (a) a new branch to the client's `sourceKinds.ts` and (b) a
 * new entry here. The `if` chain that lived here previously made
 * it easy for the two sides to drift; the table makes the contract explicit.
 *
 * The `IdentityProfileMissingError` semantics are preserved — routes catch it
 * and translate it to a 400.
 */
type ResolverDeps = {
  objectStorage: ObjectStorageService;
  profileImageObjectPath?: string | null;
  aiPictureObjectPath?: string | null;
};

type SourceResolver<T extends ImageSource["type"]> = (
  source: Extract<ImageSource, { type: T }>,
  deps: ResolverDeps,
) => Promise<BackgroundSource>;

const SOURCE_RESOLVERS: { [K in ImageSource["type"]]: SourceResolver<K> } = {
  upload: async (src, deps) => {
    return downloadAsBackground(deps.objectStorage, src.uploadKey);
  },

  identity: async (_src, deps) => {
    const profilePath = deps.profileImageObjectPath;
    if (!profilePath || !profilePath.startsWith("/objects/")) {
      throw new IdentityProfileMissingError();
    }
    return downloadAsBackground(deps.objectStorage, profilePath);
  },

  // The caller checked the picture is the requester's own (`userOwnsAiPicture`)
  // and resolved its object path (`aiPictureObjectPath`).
  ai_picture: async (_src, deps) => {
    if (!deps.aiPictureObjectPath) throw new AiPictureMissingError();
    return downloadAsBackground(deps.objectStorage, deps.aiPictureObjectPath);
  },
};

/** An `ai_picture` source names a picture that no longer exists. */
export class AiPictureMissingError extends Error {
  constructor() {
    super("That AI picture is no longer available.");
    this.name = "AiPictureMissingError";
  }
}

async function downloadAsBackground(
  objectStorage: ObjectStorageService,
  objectPath: string,
): Promise<BackgroundSource> {
  const objectFile = await objectStorage.getObjectEntityFile(objectPath);
  const downloadResponse = await objectStorage.downloadObject(objectFile);
  const buf = Buffer.from(await downloadResponse.arrayBuffer());
  return { type: "image", imageData: buf };
}

export async function resolveBackground(
  imageSource: ImageSource,
  opts: ComposeOverhypeOptions,
): Promise<BackgroundSource> {
  const deps: ResolverDeps = {
    objectStorage: opts.objectStorage ?? defaultObjectStorage,
    profileImageObjectPath: opts.profileImageObjectPath,
    aiPictureObjectPath: opts.aiPictureObjectPath,
  };
  // Cast is safe: the resolver table is keyed on the discriminator, and
  // `imageSource.type` indexes into it deterministically. TypeScript can't
  // see the relationship between the index and the parameter type.
  const resolver = SOURCE_RESOLVERS[imageSource.type] as SourceResolver<typeof imageSource.type>;
  return resolver(imageSource as never, deps);
}

/**
 * Produce the rendered Overhype PNG/JPEG buffer. Pure with respect to its inputs:
 * the only ambient state read is the object-storage download for an upload,
 * deterministic for a given uploadKey.
 */
export async function composeOverhype(
  input: ComposeOverhypeInput,
  opts: ComposeOverhypeOptions = {},
): Promise<ComposeOverhypeResult> {
  const factText = renderPersonalized(input.factTextTemplate, input.name, input.pronouns);
  const textOptions = personalizeOverhypeTextOptions(input.textOptions, input.name, input.pronouns);
  const background = await resolveBackground(input.imageSource, opts);
  const buffer = await generateOverhypeBuffer(
    background,
    factText,
    textOptions,
    input.aspectRatio ?? "landscape",
    input.framingTransform ?? null,
    overhypeCaption(input.factTextTemplate, input.textOptions, input.name, input.pronouns),
    opts.watermarkId,
    { watermark: input.watermark !== false, madeWithAi: isAiDrawnSource(input.imageSource) },
  );
  return { buffer, mime: "image/jpeg" };
}

/**
 * Whether an Overhype's picture was drawn by AI, so it carries "Made with AI"
 * (Q40): read from the validated source, never from a request field.
 */
export function isAiDrawnSource(imageSource: { type: string }): boolean {
  // One rule for the mark drawn in and the label on every tile (Phase 17, increment 4).
  return overhypeMadeWithAi(imageSource);
}

/**
 * Thrown when an `imageSource` of type `identity` is requested but the caller
 * has no profile photo on file. Routes catch this and return a 400 with a
 * specific error code.
 */
export class IdentityProfileMissingError extends Error {
  constructor() {
    super("Add a profile photo to create an identity Overhype.");
    this.name = "IdentityProfileMissingError";
    Object.setPrototypeOf(this, IdentityProfileMissingError.prototype);
  }
}

/**
 * Compose an Overhype for the builder's preview or download as a traced picture (image tracing, #912): watermarked with
 * its provenance record id, stamped, and recorded — chained to the photo's record — before it is sent.
 */
export async function composeTracedOverhype(
  input: ComposeOverhypeInput,
  opts: ComposeOverhypeOptions,
  trace: { kind: "preview" | "download"; actor: ProvenanceActor | Promise<ProvenanceActor>; factId: number },
): Promise<ComposeOverhypeResult> {
  const textOptions = personalizeOverhypeTextOptions(input.textOptions, input.name, input.pronouns);
  const finished = await finishOverhype(
    {
      kind: trace.kind,
      actor: trace.actor,
      factId: trace.factId,
      backgroundObjectPath: backgroundPathOf(input.imageSource, opts.profileImageObjectPath, opts.aiPictureObjectPath),
      snapshot: overhypeSnapshot({
        drawn: drawnCaption(
          renderPersonalized(input.factTextTemplate, input.name, input.pronouns),
          textOptions,
          overhypeCaption(input.factTextTemplate, input.textOptions, input.name, input.pronouns),
        ),
        factTemplate: input.factTextTemplate,
        textOptions,
        identity: { name: input.name, pronouns: input.pronouns },
        imageSource: input.imageSource,
        aspectRatio: input.aspectRatio,
        framingTransform: input.framingTransform,
      }),
    },
    async (watermarkId) => (await composeOverhype(input, { ...opts, watermarkId })).buffer,
  );
  return { buffer: finished.bytes, mime: "image/jpeg" };
}
