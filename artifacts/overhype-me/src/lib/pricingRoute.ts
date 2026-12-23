/**
 * @purpose The one place a Pricing or checkout address is written (docs/plans/PLAN_UPGRADE_RETURN.md): every way in from inside the app carries the page the member is on, so buying, or not buying, ends back there (decisions.md, 2026-12-22, an upgrade never costs a member their place or their work). `scripts/check-pricing-route.mjs` fails the build on one written anywhere else.
 * @subsystem membership
 */
import { getSafeReturnTo, SIGN_IN_FLOW_ROOTS } from "@/lib/safe-return-to";
import { profileSectionArrival } from "@/lib/profileLanding";

export const PRICING_PATH = "/pricing";
export const CHECKOUT_PATH = "/checkout";

/** The element id the pricing page gives the Hypium pack offer. */
export const CREDITS_TARGET_ID = "credits";

/** Pages that are part of buying or of signing in: never somewhere to come back to. */
const NOT_A_PLACE = [PRICING_PATH, CHECKOUT_PATH, ...SIGN_IN_FLOW_ROOTS];

/** A fragment is kept only where it names a section of the page. Any other is dropped: some carry one-use tokens. */
function sectionOf(pathname: string, hash: string): string {
  if (profileSectionArrival(pathname, hash)) return hash;
  return /^\/help(\/[^/]+)?$/.test(pathname) && /^#[a-z0-9-]{1,120}$/.test(hash) ? hash : "";
}

const PHOTO_PARAM = "photo";
/** Set-up is no place to come back to, except its photo step while a photo today's limit refused waits there. */
const isWaitingPhoto = (url: URL): boolean => url.pathname === "/onboard" && url.searchParams.get(PHOTO_PARAM) === "waiting";

/** Whether this is that step, come back to. */
export const photoWaitsHere = (): boolean => isWaitingPhoto(new URL(window.location.href));

function setPhotoParam(waiting: boolean): void {
  const params = new URLSearchParams(window.location.search);
  if (waiting) params.set(PHOTO_PARAM, "waiting"); else params.delete(PHOTO_PARAM);
  const query = params.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}
/** Set-up's address says a photo waits on its photo step, so leaving for Pricing comes back to it. */
export const noteWaitingPhotoHere = (): void => setPhotoParam(true);
export const forgetWaitingPhotoHere = (): void => setPhotoParam(false);

/** `value` as an address to come back to, or null when it is unsafe or is not a place. */
export function placeToReturn(value: unknown): string | null {
  const safe = getSafeReturnTo(value);
  if (!safe) return null;
  const url = new URL(safe, "http://localhost");
  if (isWaitingPhoto(url)) return url.pathname + url.search;
  if (NOT_A_PLACE.some((root) => url.pathname === root || url.pathname.startsWith(`${root}/`))) return null;
  return url.pathname + url.search + sectionOf(url.pathname, url.hash);
}

/** The return address a Pricing or checkout query already carries. */
export function returnFromSearch(search: string): string | null {
  return placeToReturn(new URLSearchParams(search).get("from"));
}

/** Where a member leaving for Pricing now should come back to: this page, or, from Pricing or checkout, the address already carried. */
export function returnFromHere(): string | null {
  if (typeof window === "undefined") return null;
  const { pathname, search, hash } = window.location;
  if (pathname === PRICING_PATH || pathname === CHECKOUT_PATH) return returnFromSearch(search);
  return placeToReturn(pathname + search + hash);
}

/** Pricing, coming back to `from`; `pack` lands on the Hypium pack. */
export function pricingHref(from: string | null, opts: { pack?: boolean } = {}): string {
  const query = from ? `?${new URLSearchParams({ from }).toString()}` : "";
  return `${PRICING_PATH}${query}${opts.pack ? `#${CREDITS_TARGET_ID}` : ""}`;
}

/** Pricing, coming back to the page the member is on now. */
export function pricingHrefHere(opts?: { pack?: boolean }): string {
  return pricingHref(returnFromHere(), opts);
}

/** The checkout address for one attempt at one price: what Pricing navigates to, and a future app can open. */
export function checkoutHref(priceId: string, attemptId: string, from: string | null = null): string {
  return `${CHECKOUT_PATH}?${new URLSearchParams({ price: priceId, attempt: attemptId, ...(from ? { from } : {}) }).toString()}`;
}

/** The checkout address a sign-in is on its way to, or null when it is not part of a purchase. */
export function checkoutDestination(value: unknown): string | null {
  const safe = getSafeReturnTo(value);
  return safe && new URL(safe, "http://localhost").pathname === CHECKOUT_PATH ? safe : null;
}

/** The page behind a Pricing or checkout address; null for any other, or when it carries none. */
export function behindPurchase(value: unknown): string | null {
  const safe = getSafeReturnTo(value);
  if (!safe) return null;
  const { pathname, search } = new URL(safe, "http://localhost");
  return pathname === PRICING_PATH || pathname === CHECKOUT_PATH ? returnFromSearch(search) : null;
}

/**
 * Backing out of a purchase's sign-in: Pricing, still leading back to the page
 * the buyer came from. The checkout itself would only ask them to sign in again.
 */
export function pricingInsteadOf(checkout: string): string {
  return pricingHref(returnFromSearch(new URL(checkout, "http://localhost").search));
}
