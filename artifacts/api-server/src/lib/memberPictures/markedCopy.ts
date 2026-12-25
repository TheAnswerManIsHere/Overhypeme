/**
 * @purpose An AI Image's marked copy (plan docs/plans/PLAN_OVERHYPE_WHO_2.md): the untouched engine picture with "Made with AI" and, unless its maker removed it (Q41), "overhype.me" drawn in; its own provenance record chained to the original's, stamped and invisibly watermarked. Every member and public read serves this copy; the original stays private for the Overhype renderer and admin provenance.
 * @subsystem visual-pipeline
 */
import { finishAndStore, newProvenanceId, type ImageStore, type ProvenanceActor } from "../provenance/records";
import { WATERMARK_SCHEME } from "../provenance/watermark";
import { markPictureBuffer } from "../overhypeGenerator";

export async function storeMarkedCopy(input: {
  store: ImageStore;
  original: Buffer;
  /** The original's own record. */
  sourceProvenanceId: number;
  /** Where the original is stored, beside which the copy goes. */
  originalSubPath: (ext: string) => string;
  watermark: boolean;
  actor: ProvenanceActor;
  attemptId: number;
  factId: number;
}): Promise<string> {
  const id = newProvenanceId();
  const bytes = await markPictureBuffer(input.original, { watermark: input.watermark, watermarkId: id });
  const finished = await finishAndStore({
    store: input.store,
    subPathFor: (ext) => input.originalSubPath(ext).replace(/(\.[a-z]+)$/, `-marked$1`),
    id,
    bytes,
    kind: "ai_marked",
    actor: input.actor,
    stamp: true,
    stampEngine: null,
    // The standard AI-generated label beside the provenance id (plan
    // PLAN_FRIEND_PHOTO_PROTECTIONS.md, the metadata line).
    stampAiGenerated: true,
    watermarkScheme: WATERMARK_SCHEME,
    sourceProvenanceId: input.sourceProvenanceId,
    attemptId: input.attemptId,
    factId: input.factId,
    snapshot: { marks: { madeWithAi: true, watermark: input.watermark } },
  });
  return finished.objectPath;
}
