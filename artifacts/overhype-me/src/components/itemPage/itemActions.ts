/**
 * @purpose The one decision behind a meme's page and an Overhype's page (plan docs/plans/PLAN_ITEM_PAGES.md): from what the item is, who is looking and whether it is public, which primary button shows, which one next step sits under it, and whether its maker's own controls show. Both pages render this answer and decide nothing themselves.
 * @subsystem public-site
 */
import type { SharedKind } from "@/lib/loop-journey";

/** What the item is: an Overhype, a meme on the member's own photo, or a meme built on an Overhype. */
export type ItemKind = "overhype" | "meme-on-photo" | "meme-on-overhype";

/** Who is looking: its maker, someone else signed in, or someone signed out. Never a role or a tier. */
export type ItemViewer = "maker" | "signed-in" | "signed-out";

export type ItemPrimary = "share" | "make-public" | "make-your-own";
export type ItemNextStep = "share" | "turn-into-meme" | "overhype-it" | null;

export interface ItemActions {
  primary: ItemPrimary;
  nextStep: ItemNextStep;
  /** Download, the public/private switch, Delete and the "What now?" box. */
  makerExtras: boolean;
  /** "Free to sign up. Your first Overhype is on us." under Make your own. */
  signUpLine: boolean;
}

const MAKER_NEXT_STEP: Record<ItemKind, ItemNextStep> = {
  overhype: "turn-into-meme",
  "meme-on-photo": "overhype-it",
  "meme-on-overhype": null,
};

/**
 * The approved matrix. A maker's job is to send it: Share, or, while it is
 * private and its link opens for nobody else, "Make it public to share".
 * Anyone else's job is to make one: Make your own, then Share — which exists
 * only on a public item, since someone else can see a private one only as an
 * admin, and an admin is not its maker.
 */
export function itemActions({ kind, viewer, isPublic }: { kind: ItemKind; viewer: ItemViewer; isPublic: boolean }): ItemActions {
  if (viewer === "maker") {
    return { primary: isPublic ? "share" : "make-public", nextStep: MAKER_NEXT_STEP[kind], makerExtras: true, signUpLine: false };
  }
  return { primary: "make-your-own", nextStep: isPublic ? "share" : null, makerExtras: false, signUpLine: viewer === "signed-out" };
}

/** Where Make your own leads: a meme built on an Overhype to the fact's Overhype page (Q4: 1); any other meme to the meme builder. */
export function makeYourOwnKind(kind: ItemKind): SharedKind {
  return kind === "meme-on-photo" ? "meme" : "overhype";
}

/** A meme's kind, from its stored recipe; a meme with no recipe was stored before recipes, so on a photo. */
export function memeKind(imageSource: { type?: string } | null | undefined): ItemKind {
  return imageSource?.type === "ai_picture" ? "meme-on-overhype" : "meme-on-photo";
}

/** Saves a picture as it is served, under the given file name; a network blip is left to the browser. */
export function downloadPicture(url: string, filename: string): void {
  fetch(url)
    .then((r) => r.blob())
    .then((blob) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
    })
    .catch(() => {
      // Nothing useful to surface on a network blip.
    });
}
