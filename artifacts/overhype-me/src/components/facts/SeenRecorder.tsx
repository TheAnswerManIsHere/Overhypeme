/**
 * @purpose Points the seen list at the right history as the sign-in state settles and whenever the account's eligibility changes (Issue #1616, increment 3): an eligible member's account, otherwise this browser. Renders nothing.
 * @subsystem public-site
 */
import { useEffect } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { recordToAccount, recordToBrowser } from "@/lib/seenFacts";

export function SeenRecorder() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const userId = isAuthenticated ? user?.id ?? null : null;
  // Onboarding and accepting the Terms refresh the user in place, without a
  // reload: the destination follows the eligibility they change (PR #1652,
  // round 1). The server stays the authority: an account it says keeps no
  // list records in the browser whatever this reads.
  const eligibility = user?.eligibility;
  useEffect(() => {
    if (isLoading) return;
    if (userId && (eligibility == null || eligibility === "eligible")) void recordToAccount(userId);
    else recordToBrowser();
  }, [isLoading, userId, eligibility]);
  return null;
}
