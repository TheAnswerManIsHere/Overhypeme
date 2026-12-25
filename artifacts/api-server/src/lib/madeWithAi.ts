/**
 * @purpose Whether an Overhype's picture was drawn by AI (Phase 17, increment 4; Issue #875): an Overhype built on an AI Image is, so every list that sends an Overhype to a tile says so, and the tile shows the one "Made with AI" label where the drawn mark is too small to read. An Overhype on the member's own photo is not. The one rule: the mark baked into the picture (`isAiDrawnSource`, overhypeComposite.ts) reads it too.
 * @subsystem visual-pipeline
 */

/** True for an Overhype whose stored recipe is an AI Image (`imageSource.type === "ai_picture"`); an Overhype with no recipe was made on a photo. */
export function overhypeMadeWithAi(imageSource: unknown): boolean {
  return typeof imageSource === "object" && imageSource !== null && (imageSource as { type?: unknown }).type === "ai_picture";
}
