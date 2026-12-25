/**
 * @purpose What a signed-in account that came in without an invite is told when the server refuses one of its contributions (launch Phase 18, increment 1): a toast saying the site is invite-only for now, never that the account did anything wrong, with the way to ask on the support page. It traps nothing: the page it was on stays as it was, and the account keeps browsing and managing itself.
 * @subsystem accounts-auth
 */
import { useEffect } from "react";
import { Link } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { toast } from "@/hooks/use-toast";
import { onInviteRefusal } from "@/lib/inviteOnly";

export const INVITE_ONLY_TITLE = "Overhype.me is invite-only for now";

export function InviteOnlyNotice() {
  const { isAuthenticated } = useAuth();
  // Only a refusal raises it, never arrival. A refused sign-up has no account,
  // so its own form says why instead.
  useEffect(() => onInviteRefusal(() => {
    if (!isAuthenticated) return;
    toast({
      title: INVITE_ONLY_TITLE,
      description: (
        <span data-testid="invite-only-notice">
          Submitting facts, commenting, reacting and making Overhypes are open to invited members while we get started. You can still look around and manage your account.{" "}
          <Link href="/support?category=account" className="underline hover:text-primary" data-testid="invite-only-support">Ask us on the support page</Link>.
        </span>
      ),
    });
  }), [isAuthenticated]);
  return null;
}
