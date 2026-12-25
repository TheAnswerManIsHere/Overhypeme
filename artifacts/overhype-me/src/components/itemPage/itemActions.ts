/**
 * @purpose The one decision behind an Overhype's page and an AI Image's page (plan docs/plans/PLAN_ITEM_PAGES.md): from what the item is, who is looking and whether it is public, which primary button shows, which one next step sits under it, and whether its maker's own controls show, and whether the Report control does. Both pages render this answer and decide nothing themselves.
 * @subsystem public-site
 */
import type { SharedKind } from "@/lib/loop-journey";

/** What the item is: an AI Image, an Overhype on the member's own photo, or an Overhype built on an AI Image. */
export type ItemKind = "ai_image" | "overhype-on-photo" | "overhype-on-ai-image";

/** Who is looking: its maker, someone else signed in, or someone signed out. Never a role or a tier. */
export type ItemViewer = "maker" | "signed-in" | "signed-out";

export type ItemPrimary = "share" | "make-public" | "turn-into-overhype" | "make-your-own" | "retained";
export type ItemNextStep = "share" | "make-public" | "overhype-it" | null;

export interface ItemActions {
  primary: ItemPrimary;
  nextStep: ItemNextStep;
  /** Download, the public/private switch, Delete and the "What now?" box. */
  makerExtras: boolean;
  /** The public/private switch, within the maker's extras: never while the item is its maker's alone (`retained`). */
  visibilitySwitch: boolean;
  /** "Free to sign up. Your first Overhype is on us." under Make your own. */
  signUpLine: boolean;
  /** The Report control (Issue #1634): anyone but its maker. */
  report: boolean;
}

/**
 * The approved matrix. A maker's job is to send the finished thing: Share, or,
 * while it is private and its link opens for nobody else, "Make it public to
 * share". A bare AI Image is not finished, so there the job is to turn it into
 * an Overhype, and sending it is the quiet step (PLAN_ONE_BUILDER.md, PI-9).
 * Anyone else's job is to make one: Make your own, then Share — which exists
 * only on a public item, since someone else can see a private one only as an
 * admin, and an admin is not its maker.
 */
/**
 * `retained`: an AI Image whose fact is off the site, which only its maker is ever shown (Phase 17 plan 1,
 * Amendment 1, B): a plain notice in place of the primary, and only Download and Delete — nothing that would
 * put it in front of anyone else (Share, Make it public, Turn this into an Overhype, the switch).
 */
export function itemActions({ kind, viewer, isPublic, retained = false }: { kind: ItemKind; viewer: ItemViewer; isPublic: boolean; retained?: boolean }): ItemActions {
  if (viewer === "maker" && retained) {
    return { primary: "retained", nextStep: null, makerExtras: true, visibilitySwitch: false, signUpLine: false, report: false };
  }
  if (viewer === "maker") {
    const send = isPublic ? "share" : "make-public";
    const steps: Pick<ItemActions, "primary" | "nextStep"> = kind === "ai_image"
      ? { primary: "turn-into-overhype", nextStep: send }
      : { primary: send, nextStep: kind === "overhype-on-photo" ? "overhype-it" : null };
    return { ...steps, makerExtras: true, visibilitySwitch: true, signUpLine: false, report: false };
  }
  return { primary: "make-your-own", nextStep: isPublic ? "share" : null, makerExtras: false, visibilitySwitch: false, signUpLine: viewer === "signed-out", report: true };
}

/** Where Make your own leads: an Overhype built on an AI Image to the fact's AI Image page (Q4: 1); any other Overhype to the Overhype builder. */
export function makeYourOwnKind(kind: ItemKind): SharedKind {
  return kind === "overhype-on-photo" ? "overhype" : "ai-image";
}

/** An Overhype's kind, from its stored recipe; an Overhype with no recipe was stored before recipes, so on a photo. */
export function overhypeKind(imageSource: { type?: string } | null | undefined): ItemKind {
  return imageSource?.type === "ai_picture" ? "overhype-on-ai-image" : "overhype-on-photo";
}
