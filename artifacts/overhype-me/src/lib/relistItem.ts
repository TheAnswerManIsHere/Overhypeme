/**
 * @purpose After who can see an Overhype or an AI Image has changed: every view of it reads it again, its own page, its owner's Library and a fact's gallery, wherever the change was made (docs/plans/PLAN_SHARING.md, PI-4).
 * @subsystem public-site
 */
import type { QueryClient } from "@tanstack/react-query";
import { pictureKeys } from "@/components/ai-picture/pictureApi";

export type PicturedKind = "overhype" | "ai_image";

export function relistItem(queryClient: QueryClient, kind: PicturedKind, slug: string): Promise<unknown> {
  const views = kind === "overhype" ? [["overhype-page", slug], ["profile-my-overhypes"], ["listFactOverhypes"]] : [pictureKeys.aiImage(slug), ["my-member-pictures"]];
  return Promise.all(views.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
