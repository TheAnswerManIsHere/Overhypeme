/**
 * @purpose The welcome-screen prototype's shared-link prompt (Issue #1731): "Make it about you" on a fact's, a meme's and an Overhype's page for a signed-out visitor whose name is not their own yet (none, or one a friend's link carried). It opens the same welcome panel every other ask uses (version 2), never a dialog of its own.
 * @subsystem public-site
 */
import { useAuth } from "@workspace/replit-auth-web";
import { Sparkles } from "lucide-react";
import { usePersonName } from "@/hooks/use-person-name";
import { requestIdentity } from "@/hooks/use-identity-gate";

/** Whether the prompt shows: signed out, auth known, and the name is not the visitor's own. */
export function useNeedsOwnName(): boolean {
  const { isAuthenticated, isLoading } = useAuth();
  const { nameIsOwn } = usePersonName();
  return !isLoading && !isAuthenticated && !nameIsOwn;
}

/** The small prompt under shared content; renders nothing once the name is the visitor's own. */
export function MakeItAboutYou({ className = "" }: { className?: string }) {
  if (!useNeedsOwnName()) return null;
  return (
    <button
      type="button"
      onClick={() => requestIdentity()}
      className={`inline-flex items-center gap-2 rounded-full border border-primary/50 px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/10 ${className}`}
      data-testid="make-it-about-you"
    >
      <Sparkles className="h-4 w-4" aria-hidden /> Make it about you
    </button>
  );
}
