/**
 * @purpose PROTOTYPE (Issue #2281; plan PLAN_VIRTUAL_OUTFITS.md): the outfits we designed that the star of an Overhype can wear. The server's one list, which of them a photo can wear, and the wording that puts one on. A request names an outfit by id only; what is drawn from it is frozen on the picture's render controls (`FrozenOutfit`), so every later step reads it there. Never offered on a published deployment.
 * @subsystem visual-pipeline
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isPublishedDeployment } from "../env";
import { resolveBundledPictureUrl } from "../defaultReferenceResolver";
import type { FrozenOutfit } from "../imagePrompt/outfitRule";

const OUTFITS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../assets/outfits");
/** The design at the size the engines are priced for, as the star's photo is. */
const OUTFIT_MAX_EDGE_PX = 1024;

export type OutfitFits = "person" | "pet";

interface Outfit {
  id: string;
  label: string;
  fits: OutfitFits;
  /** Raised when its design picture changes, so the engine's copy is made afresh. */
  version: number;
  /** The design has words or numbers on it, which the prompt then keeps readable. */
  lettering?: true;
}

const OUTFITS: readonly Outfit[] = [
  { id: "rams-head-tunic", label: "Ram's-Head Tunic", fits: "person", version: 1 },
  { id: "stunt-jumpsuit", label: "Stunt Jumpsuit", fits: "person", version: 1 },
  { id: "opera-gown", label: "Opera Gown", fits: "person", version: 1 },
  { id: "prizefighter", label: "Prizefighter", fits: "person", version: 1, lettering: true },
  { id: "cat-admiral", label: "Pet Admiral", fits: "pet", version: 1 },
];

/** What the page offers: empty on a published deployment. */
export function offeredOutfits(): Array<{ id: string; label: string; fits: OutfitFits; imagePath: string }> {
  if (isPublishedDeployment()) return [];
  return OUTFITS.map((o) => ({ id: o.id, label: o.label, fits: o.fits, imagePath: `/images/outfits/${o.id}.webp` }));
}

/** The outfit a request named, while it is offered; else null. */
export function offeredOutfit(id: string): Outfit | null {
  return isPublishedDeployment() ? null : OUTFITS.find((o) => o.id === id) ?? null;
}

export async function freezeOutfit(outfit: Outfit): Promise<FrozenOutfit> {
  const imageUrl = await resolveBundledPictureUrl(`outfit:${outfit.id}@${outfit.version}`, path.join(OUTFITS_DIR, `${outfit.id}.jpg`), OUTFIT_MAX_EDGE_PX);
  return { id: outfit.id, imageUrl, lettering: outfit.lettering === true };
}
