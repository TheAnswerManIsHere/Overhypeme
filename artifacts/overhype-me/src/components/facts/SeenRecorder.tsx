/**
 * @purpose Points the seen list at the right history as the sign-in state settles (Issue #1616, increment 3): a signed-in member's account (which keeps one only when eligible), otherwise this browser. Renders nothing.
 * @subsystem public-site
 */
import { useEffect } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { recordToAccount, recordToBrowser } from "@/lib/seenFacts";

export function SeenRecorder() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const userId = isAuthenticated ? user?.id ?? null : null;
  useEffect(() => {
    if (isLoading) return;
    if (userId) void recordToAccount(userId);
    else recordToBrowser();
  }, [isLoading, userId]);
  return null;
}
