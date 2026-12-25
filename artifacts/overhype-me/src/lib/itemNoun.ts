/**
 * @purpose What a person reads for each pictured item: an `overhype` is an Overhype, and an `ai_image` (the bare AI picture) is an AI Image (David, 2026-12-24; plan docs/plans/PLAN_ONE_BUILDER.md, PI-12 to PI-14). The stored kinds, addresses and test ids keep their names, so every page, window and refusal that names one reads it here.
 * @subsystem public-site
 */
import type { PicturedKind } from "@/lib/relistItem";

export const ITEM_NOUN = { overhype: "Overhype", ai_image: "AI Image" } as const satisfies Record<PicturedKind, string>;
