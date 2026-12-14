/**
 * @purpose Whether the signed-in account holds a Legendary membership, for display only: which offer to show (Phase 17, increment 5; an offer never asks a member to buy the membership they hold) and which membership the pricing page's account strip names (#1447). Not a gate: every feature is decided on the server and read through `can()`.
 * @subsystem membership
 */
import { useAuth } from "@workspace/replit-auth-web";

export function useIsLegendaryMember(): boolean {
  const { user } = useAuth();
  // Which offer to show, never what a member may do (scripts/check-permission-chokepoint-frontend.mjs allowlists this line).
  return user?.membershipTier === "legendary";
}
