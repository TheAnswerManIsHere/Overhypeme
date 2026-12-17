/**
 * @purpose The pricing page's signed-in account summary (#1447): the credit balance and the membership in words, from reads that already exist, with a value that has not loaded never shown as zero credits or as Free.
 * @subsystem membership
 */
import { useEffect, useState } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { fetchMemberPictures } from "@/components/ai-picture/pictureApi";
import { planIntervalOf } from "@/lib/membershipPlan";
import { useIsLegendaryMember } from "@/lib/legendaryMember";

/** `undefined` while loading, `null` when the read failed: neither is ever shown as a value. */
export interface AccountSummary {
  credits: number | null | undefined;
  /** "Free", "Legendary · Monthly", "Legendary · Annual" or "Legendary". */
  membership: string | null | undefined;
  isLegendary: boolean;
}

interface SubscriptionBody {
  appSubscription: { plan?: string | null } | null;
  subscription: { items?: { data?: Array<{ price?: { recurring?: { interval?: string } | null } }> } } | null;
  isLifetime?: boolean;
}

/**
 * The billing cycle comes from the precedence the profile panel uses
 * (`planIntervalOf`). A lifetime or admin-granted membership is plain
 * "Legendary", never described from a past subscription. No renewal or end
 * date is shown, so a cancelled subscription cannot read as renewing.
 */
export function membershipLabel(body: SubscriptionBody): string {
  if (body.isLifetime || !body.appSubscription) return "Legendary";
  const interval = planIntervalOf(body.appSubscription.plan, body.subscription?.items?.data?.[0]?.price?.recurring?.interval);
  return interval === "year" ? "Legendary · Annual" : interval === "month" ? "Legendary · Monthly" : "Legendary";
}

export function useAccountSummary(confirmedBalance?: number): AccountSummary | null {
  const { isAuthenticated } = useAuth();
  // Membership-status display, not a feature gate: which membership the
  // account strip names, and whether Legendary offers Join or Manage.
  const isLegendary = useIsLegendaryMember();
  const [credits, setCredits] = useState<number | null | undefined>(undefined);
  const [membership, setMembership] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (!isAuthenticated) return;
    let live = true;
    setCredits(undefined);
    fetchMemberPictures()
      .then((body) => { if (live) setCredits(typeof body?.credits === "number" ? body.credits : null); })
      .catch(() => { if (live) setCredits(null); });
    return () => { live = false; };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    if (!isLegendary) { setMembership("Free"); return; }
    let live = true;
    setMembership(undefined);
    fetch("/api/stripe/subscription", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: SubscriptionBody | null) => { if (live) setMembership(body ? membershipLabel(body) : "Legendary"); })
      .catch(() => { if (live) setMembership("Legendary"); });
    return () => { live = false; };
  }, [isAuthenticated, isLegendary]);

  if (!isAuthenticated) return null;
  return { credits: confirmedBalance ?? credits, membership, isLegendary };
}
