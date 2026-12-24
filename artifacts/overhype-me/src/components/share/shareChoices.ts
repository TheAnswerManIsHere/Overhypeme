/**
 * @purpose What Share offers, decided in one place from the device, the browser's share sheet and whether there is a picture (docs/plans/PLAN_SHARING.md, W21). A phone or tablet with a sheet gets the sheet's own choices and no network buttons; everything else gets the list a computer gets.
 * @subsystem studio
 */
import { isMobileDevice } from "@/lib/utils";
import type { ShareIntentPlatform } from "./shareIntent";

export type ShareNetwork = Extract<ShareIntentPlatform, "twitter" | "facebook" | "whatsapp" | "linkedin" | "telegram">;

export interface ShareDevice {
  /** A phone or a tablet, an iPad that says it is a Mac included. */
  handheld: boolean;
  iPhone: boolean;
  /** The browser can open the device's share sheet for a link. Whether it takes a picture is asked of the picture itself (`usePictureFile`). */
  sheet: boolean;
}

export function thisDevice(): ShareDevice {
  return {
    handheld: isMobileDevice(),
    iPhone: /iPhone|iPod/i.test(navigator.userAgent),
    sheet: typeof navigator.share === "function",
  };
}

export type ShareChoice = "link" | "picture" | "copy" | "networks" | "email" | "download" | "more";

export interface ShareChoices {
  /** In the order they are drawn, read and tabbed to. */
  order: ShareChoice[];
  networks: ShareNetwork[];
}

const NETWORKS: ShareNetwork[] = ["twitter", "whatsapp", "facebook", "linkedin", "telegram"];

export function shareChoices({ handheld, iPhone, sheet }: ShareDevice, hasPicture: boolean): ShareChoices {
  if (handheld && sheet) return { order: hasPicture ? ["link", "picture", "copy", "email"] : ["link", "copy", "email"], networks: [] };
  return {
    order: ["copy", "networks", "email", ...(hasPicture ? ["download" as const] : []), ...(sheet ? ["more" as const] : [])],
    // Facebook's share address opens an empty post on an iPhone that has its app (walk item W20).
    networks: iPhone ? NETWORKS.filter((n) => n !== "facebook") : NETWORKS,
  };
}
