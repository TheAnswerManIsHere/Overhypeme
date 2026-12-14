/**
 * @purpose The Legendary mark beside a member's name wherever it is public (Phase 17, increment 5; Q46): comments, the creator page, search results and item bylines. The same gold crown the Legendary avatar wears, small, with its meaning in words for a screen reader. It follows the membership the server reports, never the admin role.
 * @subsystem membership
 */
import { Crown } from "lucide-react";

export const LEGENDARY_MARK_LABEL = "Legendary member";

export function LegendaryMark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center align-middle text-amber-400 ${className}`} title={LEGENDARY_MARK_LABEL} data-testid="legendary-mark">
      <Crown className="h-3.5 w-3.5" fill="currentColor" aria-hidden />
      <span className="sr-only">{LEGENDARY_MARK_LABEL}</span>
    </span>
  );
}
