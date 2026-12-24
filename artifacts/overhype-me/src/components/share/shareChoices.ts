/**
 * @purpose What Share offers, decided in one place from the device, the browser's share sheet and whether there is a picture (docs/plans/PLAN_SHARING.md, W21). A meme or an Overhype on a phone or tablet with a sheet gets the link and the picture, each by that sheet, and no network buttons. Everything else keeps the one long list until the plan's increment 2.
 * @subsystem studio
 */
import { isMobileDevice } from "@/lib/utils";
import type { ShareIntentPlatform } from "./shareIntent";

export type ShareNetwork = Extract<ShareIntentPlatform, "twitter" | "facebook" | "whatsapp" | "linkedin" | "telegram">;

export interface ShareDevice {
  /** A phone or a tablet, an iPad that says it is a Mac included. */
  handheld: boolean;
  /** The browser can open the device's share sheet for a link. Whether it takes a picture is asked of the picture itself (`usePictureFile`). */
  sheet: boolean;
}

export function thisDevice(): ShareDevice {
  return {
    handheld: isMobileDevice(),
    sheet: typeof navigator.share === "function",
  };
}

export type ShareChoice = "sheet" | "link" | "picture" | "copy" | "networks" | "email";

export const NETWORKS: ShareNetwork[] = ["twitter", "whatsapp", "facebook", "linkedin", "telegram"];

/** In the order they are drawn, read and tabbed to. */
export function shareChoices({ handheld, sheet }: ShareDevice, hasPicture: boolean): ShareChoice[] {
  if (handheld && sheet && hasPicture) return ["link", "picture", "copy", "email"];
  return [...(sheet ? ["sheet" as const] : []), "copy", "networks", "email"];
}
