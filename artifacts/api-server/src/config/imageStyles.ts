export interface ImageStyleDef {
  id: string;
  label: string;
  /** The line shown under the look in the member's picker. */
  description: string;
  sortOrder: number;
  promptSuffix: string;
  promptSuffixReference: string;
}

// The look catalogue (launch Phase 7, increment 6; plan
// PLAN_PHASE7_IMAGE_OFFERING.md §6; David's short list, Issue #888, Q2 → 1,
// 2026-11-28): photoreal (`none`) plus the five looks people choose for
// pictures of themselves, in that order. Every other style was deleted
// (migration 0188); deprecated means removed. A chosen look is drawn on
// Nano Banana 2.1, no look on GPT Image 2.6 (lib/imageEngineRouting.ts).
//
// Each look's copy is medium/technique + constitutive attributes only (scene
// content lives in the visual concept, not the style), each ≤
// RENDER_STYLE_COPY_MAX_CHARS. `look_styles` rows are the runtime source of
// truth; migration 0188 writes this table's copy into them, and
// lookCatalogue.test.ts asserts the two agree.
export const IMAGE_STYLES: ImageStyleDef[] = [
  { id: "none", label: "Default (No Style)", description: "No style transformation — render naturally.", sortOrder: 1, promptSuffix: "", promptSuffixReference: "" },
  { id: "anime", label: "Anime", description: "A hand-drawn Japanese animation still.", sortOrder: 2, promptSuffix: "Illustrated in detailed Japanese anime style: bold outlines, cel-shaded rendering, expressive features, and vibrant color saturation.", promptSuffixReference: "Reimagine this person/scene in detailed Japanese anime style: bold outlines, cel-shaded rendering, expressive features, and vibrant color saturation." },
  { id: "3d-cartoon", label: "3D Cartoon", description: "A still from a 3D animated feature film.", sortOrder: 3, promptSuffix: "Rendered as a 3D animated feature-film still: stylized cartoon proportions, soft rounded forms, smooth subsurface-lit materials, and bright global illumination.", promptSuffixReference: "Reimagine this person/scene as a 3D animated feature-film still: stylized cartoon proportions, soft rounded forms, smooth subsurface-lit materials, and bright global illumination." },
  { id: "caricature", label: "Caricature", description: "A classic hand-drawn caricature.", sortOrder: 4, promptSuffix: "Drawn as a classic caricature illustration: exaggerated signature features on an oversized head, a small body, expressive linework, and bold painted color.", promptSuffixReference: "Transform this person into a classic caricature illustration: exaggerated signature features on an oversized head, a small body, expressive linework, and bold painted color." },
  { id: "retro-photo", label: "Retro Photo", description: "A 1990s snapshot on film.", sortOrder: 5, promptSuffix: "Rendered as a 1990s film snapshot: direct on-camera flash, slightly faded warm color, soft film grain, and the look of a drugstore print.", promptSuffixReference: "Reimagine this as a 1990s film snapshot: direct on-camera flash, slightly faded warm color, soft film grain, and the look of a drugstore print." },
  { id: "oil-painting", label: "Painting", description: "A classical oil painting.", sortOrder: 6, promptSuffix: "Rendered as a classical oil painting: visible brushstrokes, rich impasto texture, and Rembrandt-style chiaroscuro.", promptSuffixReference: "Transform this into a classical oil painting: visible brushstrokes, rich impasto texture, and Rembrandt-style chiaroscuro." },
];

export const IMAGE_STYLE_MAP = new Map(IMAGE_STYLES.map(s => [s.id, s]));
