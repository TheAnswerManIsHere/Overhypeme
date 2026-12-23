/**
 * @purpose The "Private" label on a tile only its owner sees (walk item W22, Issue #1566): words in the shape of the tile's other labels, so it never reads as one of its buttons, which the bare lock it replaced did.
 * @subsystem public-site
 */
import { Lock } from "lucide-react";

export function PrivateLabel({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-medium text-white ${className}`} data-testid="tile-private">
      <Lock className="h-3 w-3" aria-hidden /> Private
    </span>
  );
}
