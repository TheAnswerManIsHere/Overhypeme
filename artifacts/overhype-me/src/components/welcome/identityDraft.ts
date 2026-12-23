/**
 * @purpose The one draft of a visitor's name and pronouns behind every ask (Issue #1731; plan docs/plans/PLAN_WELCOME_SCREEN_HARDENING.md): what the visitor typed or picked, over what the account or this browser already holds, over the pronouns the name suggests. Nothing here is written anywhere; the ask saves it, and closing drops it.
 * @subsystem public-site
 */
import { useState } from "react";
import { inferPronounsFromName } from "@/lib/infer-pronouns";
import { DEFAULT_PRONOUNS } from "@/lib/pronouns";
import type { IdentityHalves } from "@/lib/identity";

/** The pronouns a typed name picks: the in-browser guess, else he/him (David, 2026-12-08). */
export function suggestPronouns(name: string): string {
  return inferPronounsFromName(name) ?? DEFAULT_PRONOUNS;
}

/**
 * What the ask shows and would save, from what is `supplied` and what the
 * visitor has `touched` (null for a half they have not). The visitor's own answer wins; then what
 * is supplied, whenever it arrives, so an untouched field takes up what another
 * tab saves; then, for pronouns, what the name suggests. Supplied pronouns
 * count as chosen with or without a name, so typing a name never re-picks an
 * account's.
 */
export function resolveDraft(supplied: IdentityHalves, touched: IdentityHalves): { name: string; pronouns: string } {
  const name = touched.name ?? supplied.name ?? "";
  return { name, pronouns: touched.pronouns ?? supplied.pronouns ?? suggestPronouns(name) };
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
export function useIdentityDraft(supplied: IdentityHalves): IdentityDraft {
  const [touched, setTouched] = useState<IdentityHalves>({ name: null, pronouns: null });
  return {
    ...resolveDraft(supplied, touched),
    nameTouched: touched.name !== null,
    setName: (name) => setTouched((t) => ({ ...t, name })),
    setPronouns: (pronouns) => setTouched((t) => ({ ...t, pronouns })),
  };
}
