/**
 * @purpose Hosts the celebration outside the routes, so moving from checkout to the page the buyer left does not end it (docs/plans/PLAN_PURCHASE_CELEBRATION.md). Takes over a purchase whose return needed a full page load, ends a celebration when the buyer moves on, and lets go of the sound kept for a purchase they gave up.
 * @subsystem membership
 */
import { useCallback, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { toast } from "@/hooks/use-toast";
import { CHECKOUT_PATH, PRICING_PATH } from "@/lib/pricingRoute";
import { disarmSound } from "./armedSound";
import { retirePurchase } from "./earned";
import { endCelebration, present, type Verified } from "./present";
import { isCelebrating } from "./showing";

const HANDOVER = "overhype.purchaseNotice";
const NOTICE_MS = 8_000;
/** Where a buyer can be between pressing Buy and paying. */
const BUYING = [PRICING_PATH, CHECKOUT_PATH, "/login", "/signup"];

export interface Offer extends Verified {
  /** The page it ends on, path only. */
  path: string;
  /** Today's short message, or null where the page has a confirmation of its own. */
  words: string | null;
}

/** Hands a purchase to the next page when returning needs a full load. */
export function handOver(offer: Offer): void {
  try { window.sessionStorage.setItem(HANDOVER, JSON.stringify(offer)); } catch { /* the page itself shows what changed */ }
}

function takeHandover(): Offer | null {
  try {
    const o = JSON.parse(window.sessionStorage.getItem(HANDOVER) ?? "null") as Offer | null;
    window.sessionStorage.removeItem(HANDOVER);
    return o && typeof o.userId === "string" && typeof o.path === "string" ? o : null;
  } catch { return null; }
}

let offerNow: ((offer: Offer) => void) | null = null;
/** The buyer is back: celebrate it here. */
export function offerCelebration(offer: Offer): void { offerNow?.(offer); }

export function PurchaseCelebration() {
  const { user, isLoading } = useAuth();
  const account = useRef<{ id: string; name: string } | null>(null);
  account.current = user ? { id: user.id, name: user.displayName?.trim() || "You" } : null;
  const [location] = useLocation();

  const show = useCallback((offer: Offer) => {
    void present(offer, {
      account: () => account.current,
      stillThere: () => window.location.pathname === offer.path,
      say(silent) {
        if (offer.words === null) return;
        toast({ description: silent ? <span data-radix-toast-announce-exclude="">{offer.words}</span> : offer.words, duration: NOTICE_MS });
      },
    });
  }, []);
  useEffect(() => { offerNow = show; return () => { if (offerNow === show) offerNow = null; }; }, [show]);

  const taken = useRef(false);
  useEffect(() => {
    if (isLoading || taken.current) return;
    taken.current = true;
    const offer = takeHandover();
    if (!offer) return;
    // Another account's page, or nobody's: nothing is said here, and it is not kept for a surprise later.
    if (account.current?.id === offer.userId) show(offer); else void retirePurchase(offer.attemptId);
  }, [isLoading, show]);

  const at = useRef(location);
  useEffect(() => {
    if (at.current === location) return;
    at.current = location;
    // While one plays, the buyer is moving on; the arrival itself happens before it is up.
    if (isCelebrating()) endCelebration();
    else if (!BUYING.includes(location)) disarmSound();
  }, [location]);
  return null;
}
