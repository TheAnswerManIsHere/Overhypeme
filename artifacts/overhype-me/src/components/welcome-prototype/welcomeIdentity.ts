/**
 * @purpose The welcome-screen prototype's identity rules (Issue #1731), pure so they are tested alone: the pronouns a typed name picks (the shared in-browser guess, he/him when it gives no clue, David 2026-12-08), and whether a pronoun value is complete enough to save.
 * @subsystem public-site
 */
import { inferPronounsFromName } from "@/lib/infer-pronouns";
import { DEFAULT_PRONOUNS, isCustomPronouns, parseCustom } from "@/lib/pronouns";

/** The pronouns a typed name picks: the in-browser guess, else he/him. */
export function suggestPronouns(name: string): string {
  return inferPronounsFromName(name) ?? DEFAULT_PRONOUNS;
}

/** A preset is always ready; a custom set only once every part is filled. */
export function pronounsReady(pronouns: string): boolean {
  if (!pronouns.trim()) return false;
  if (!isCustomPronouns(pronouns)) return true;
  const p = parseCustom(pronouns);
  return !!p && !!(p.subj.trim() && p.obj.trim() && p.poss.trim() && p.possPro.trim() && p.refl.trim());
}
