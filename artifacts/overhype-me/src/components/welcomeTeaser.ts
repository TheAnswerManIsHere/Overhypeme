/**
 * @purpose The identity sheet's billboard: the live #1 G.O.A.T fact read with the name as typed, "Your Name" before one is (welcome-screen prototype, Issue #1731, which retired the placeholder "The universe doesn't expand" line).
 * @subsystem token-rendering
 */
import { FALLBACK_NAME } from "@/lib/identity";

/** The billboard's template and the name to render into it; no template while the #1 fact has not loaded. */
export function teaserFor(draftName: string, topFactTemplate: string | null | undefined): { template: string; name: string; isFallback: boolean } {
  const name = draftName.trim();
  return { template: topFactTemplate ?? "", name: name || FALLBACK_NAME, isFallback: !name };
}
