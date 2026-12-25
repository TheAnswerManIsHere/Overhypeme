/**
 * @purpose Whether a meme's picture was drawn by AI (Phase 17, increment 4; Issue #875): a meme built on an AI Image is, so every list that sends a meme to a tile says so, and the tile shows the one "Made with AI" label where the drawn mark is too small to read. A meme on the member's own photo is not. The one rule: the mark baked into the picture (`isAiDrawnSource`, memeComposite.ts) reads it too.
 * @subsystem visual-pipeline
 */

/** True for a meme whose stored recipe is an AI Image (`imageSource.type === "ai_picture"`); a meme with no recipe was made on a photo. */
export function memeMadeWithAi(imageSource: unknown): boolean {
  return typeof imageSource === "object" && imageSource !== null && (imageSource as { type?: unknown }).type === "ai_picture";
}
