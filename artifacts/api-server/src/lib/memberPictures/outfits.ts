/**
 * @purpose PROTOTYPE (Issue #2281; plan PLAN_VIRTUAL_OUTFITS.md): the outfits we designed that the star of an Overhype can wear. The server's one list, which of them a photo can wear, and the wording that puts one on. A request names an outfit by id only; what is drawn from it is frozen on the picture's render controls (`FrozenOutfit`), so every later step reads it there. Never offered on a published deployment.
 * @subsystem visual-pipeline
 */
import { isPublishedDeployment } from "../env";
import { resolveBundledPictureUrl } from "../defaultReferenceResolver";
import type { FrozenOutfit } from "../imagePrompt/outfitRule";

/** The design at the size the engines are priced for, as the star's photo is. */
const OUTFIT_MAX_EDGE_PX = 1024;

export type OutfitFits = "person" | "pet";

interface OutfitDesign {
  id: string;
  label: string;
  /** Raised when its design picture changes, so the engine's copy is made afresh. */
  version: number;
  /** The design has words or numbers on it, which the prompt then keeps readable. */
  lettering?: true;
}

/** A type of outfit, as the page groups them: in this order, each in its outfits' order. */
interface OutfitGroup { title: string; fits: OutfitFits; outfits: readonly OutfitDesign[] }

interface Outfit extends OutfitDesign { group: string; fits: OutfitFits }

const GROUPS: readonly OutfitGroup[] = [
  {
    title: "Myth and Legend", fits: "person", outfits: [
      { id: "rams-head-tunic", label: "Ram's-Head Tunic", version: 1 },
      { id: "dragon-scale-knight", label: "Dragon-Scale Knight", version: 1 },
      { id: "storm-wizard", label: "Storm Wizard", version: 1 },
      { id: "frost-monarch", label: "Frost Monarch", version: 1 },
      { id: "sun-champion", label: "Sun Champion", version: 1 },
      { id: "forest-guardian", label: "Forest Guardian", version: 1 },
    ],
  },
  {
    title: "Daredevils", fits: "person", outfits: [
      { id: "stunt-jumpsuit", label: "Stunt Jumpsuit", version: 1 },
      { id: "human-cannonball", label: "Human Cannonball", version: 1 },
      { id: "rocket-racer", label: "Rocket Racer", version: 1 },
      { id: "rodeo-superstar", label: "Rodeo Superstar", version: 1 },
      { id: "wing-walker", label: "Wing Walker", version: 1 },
      { id: "shark-wrangler", label: "Shark Wrangler", version: 1 },
    ],
  },
  {
    title: "Champions", fits: "person", outfits: [
      { id: "prizefighter", label: "Prizefighter", version: 1, lettering: true },
      { id: "galaxy-skater", label: "Galaxy Skater", version: 1 },
      { id: "bowling-champion", label: "Bowling Champion", version: 1 },
      { id: "strongman", label: "Circus Strongman", version: 1 },
      { id: "ping-pong-overlord", label: "Ping-Pong Overlord", version: 1 },
      { id: "aerobics-champion", label: "Aerobics Champion", version: 1 },
    ],
  },
  {
    title: "Stage Stars", fits: "person", outfits: [
      { id: "opera-gown", label: "Opera Gown", version: 1 },
      { id: "glam-rocker", label: "Glam Rocker", version: 1 },
      { id: "disco-legend", label: "Disco Legend", version: 1 },
      { id: "ringmaster", label: "Ringmaster", version: 1 },
      { id: "stage-magician", label: "Stage Magician", version: 1 },
      { id: "one-man-band", label: "One-Man Band", version: 1 },
    ],
  },
  {
    title: "Explorers", fits: "person", outfits: [
      { id: "deep-sea-explorer", label: "Deep-Sea Explorer", version: 1 },
      { id: "moon-explorer", label: "Moon Explorer", version: 1 },
      { id: "polar-explorer", label: "Polar Explorer", version: 1 },
      { id: "time-traveler", label: "Time Traveler", version: 1 },
      { id: "volcano-explorer", label: "Volcano Explorer", version: 1 },
    ],
  },
  {
    title: "Rulers and Rogues", fits: "person", outfits: [
      { id: "emperor-of-everything", label: "Emperor of Everything", version: 1 },
      { id: "galactic-ruler", label: "Galactic Ruler", version: 1 },
      { id: "pirate-captain", label: "Pirate Captain", version: 1 },
      { id: "grand-marshal", label: "Grand Marshal", version: 1 },
      { id: "count-of-midnight", label: "Count of Midnight", version: 1 },
    ],
  },
  {
    title: "On the Job", fits: "person", outfits: [
      { id: "supreme-chef", label: "Supreme Chef", version: 1 },
      { id: "firefighter-deluxe", label: "Firefighter Deluxe", version: 1 },
      { id: "gilded-plumber", label: "Gilded Plumber", version: 1 },
      { id: "boss-of-the-universe", label: "Boss of the Universe", version: 1 },
      { id: "mad-scientist", label: "Mad Scientist", version: 1 },
    ],
  },
  {
    title: "Gloriously Silly", fits: "person", outfits: [
      { id: "banana-tuxedo", label: "Banana Tuxedo", version: 1 },
      { id: "lobster", label: "Lobster", version: 1 },
      { id: "giant-taco", label: "Giant Taco", version: 1 },
      { id: "cactus", label: "Cactus", version: 1 },
      { id: "balloon-animal", label: "Balloon Animal", version: 1 },
    ],
  },
  {
    title: "Little Legends", fits: "pet", outfits: [
      { id: "cat-admiral", label: "Pet Admiral", version: 1 },
      { id: "pet-hero", label: "Caped Hero", version: 1 },
      { id: "pet-knight", label: "Knight", version: 1 },
      { id: "pet-monarch", label: "Monarch", version: 1 },
      { id: "pet-sheriff", label: "Sheriff", version: 1 },
    ],
  },
  {
    title: "Pure Mischief", fits: "pet", outfits: [
      { id: "pet-wizard", label: "Wizard", version: 1 },
      { id: "pet-astronaut", label: "Astronaut", version: 1 },
      { id: "pet-dinosaur", label: "Dinosaur", version: 1 },
      { id: "pet-hot-dog", label: "Hot Dog", version: 1 },
    ],
  },
];

const OUTFITS: readonly Outfit[] = GROUPS.flatMap((g) => g.outfits.map((o) => ({ ...o, group: g.title, fits: g.fits })));

/** What the page offers: empty on a published deployment. */
export function offeredOutfits(): Array<{ id: string; label: string; group: string; fits: OutfitFits; imagePath: string }> {
  if (isPublishedDeployment()) return [];
  return OUTFITS.map((o) => ({ id: o.id, label: o.label, group: o.group, fits: o.fits, imagePath: `/images/outfits/${o.id}.webp` }));
}

/** The outfit a request named, while it is offered; else null. */
export function offeredOutfit(id: string): Outfit | null {
  return isPublishedDeployment() ? null : OUTFITS.find((o) => o.id === id) ?? null;
}

export async function freezeOutfit(outfit: Outfit): Promise<FrozenOutfit> {
  const imageUrl = await resolveBundledPictureUrl(`outfit:${outfit.id}@${outfit.version}`, `outfits/${outfit.id}.jpg`, OUTFIT_MAX_EDGE_PX);
  return { id: outfit.id, imageUrl, lettering: outfit.lettering === true };
}
