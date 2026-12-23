/**
 * @purpose The one draft of a visitor's name and pronouns behind every ask (Issue #1731; plan docs/plans/PLAN_WELCOME_SCREEN_HARDENING.md): what the visitor typed or picked, over what the account or this browser already holds, over the pronouns the name suggests. Nothing here is written anywhere; the ask saves it, and closing drops it.
 * @subsystem public-site
 */
import { useState } from "react";
import { inferPronounsFromName } from "@/lib/infer-pronouns";
import { DEFAULT_PRONOUNS, isCustomPronouns, parseCustom } from "@/lib/pronouns";

/** The pronouns a typed name picks: the in-browser guess, else he/him (David, 2026-12-08). */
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

/** What is already known, by the account or this browser; null for a half nobody has given. */
export interface SuppliedIdentity {
  name: string | null;
  pronouns: string | null;
}

/** What the visitor has done in this ask; null for a half they have not touched. */
export interface TouchedIdentity {
  name: string | null;
  pronouns: string | null;
}

/**
 * What the ask shows and would save. The visitor's own answer wins; then what
 * is supplied, whenever it arrives, so an untouched field takes up what another
 * tab saves; then, for pronouns, what the name suggests. Supplied pronouns
 * count as chosen with or without a name, so typing a name never re-picks an
 * account's.
 */
export function resolveDraft(supplied: SuppliedIdentity, touched: TouchedIdentity): { name: string; pronouns: string } {
  const name = touched.name ?? supplied.name ?? "";
  return { name, pronouns: touched.pronouns ?? supplied.pronouns ?? suggestPronouns(name) };
}

/** Signed in, each half the account holds wins over this browser's copy, which only fills a half the account lacks (identity-flow Phase 2, "the account wins"). */
export function suppliedIdentity(
  account: { displayName?: string | null; pronouns?: string | null } | null,
  browser: { name: string; pronouns: string; pronounsSupplied: boolean },
): SuppliedIdentity {
  return {
    name: account?.displayName?.trim() || browser.name.trim() || null,
    pronouns: account?.pronouns?.trim() || (browser.pronounsSupplied ? browser.pronouns.trim() : "") || null,
  };
}

export interface IdentityDraft {
  name: string;
  pronouns: string;
  /** The visitor has typed in the name box. */
  nameTouched: boolean;
  setName: (name: string) => void;
  setPronouns: (pronouns: string) => void;
}

/** The draft for one ask, living as long as the component that calls it. */
export function useIdentityDraft(supplied: SuppliedIdentity): IdentityDraft {
  const [touched, setTouched] = useState<TouchedIdentity>({ name: null, pronouns: null });
  return {
    ...resolveDraft(supplied, touched),
    nameTouched: touched.name !== null,
    setName: (name) => setTouched((t) => ({ ...t, name })),
    setPronouns: (pronouns) => setTouched((t) => ({ ...t, pronouns })),
  };
}
