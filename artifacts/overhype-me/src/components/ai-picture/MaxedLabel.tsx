/**
 * @purpose The "Maxed" label (launch Phase 17, plan 3, M7; Q81 as amended): shown wherever an AI Image "Max it" made a larger version of is presented, its own page and every tile and card, so a viewer knows its full-screen view and download are the sharper, larger one. An interface label only: nothing new is drawn into the picture.
 * @subsystem studio
 */
import { Expand } from "lucide-react";

export function MaxedLabel({ className = "", size = "md" }: { className?: string; size?: "sm" | "md" }) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-black/75 font-mono uppercase tracking-wider text-[#ff6b35] ${size === "sm" ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-[11px]"} ${className}`}
      title="Maxed: its full-screen view and download are a sharper, larger version"
      data-testid="maxed-label"
    >
      <Expand className={size === "sm" ? "h-2.5 w-2.5" : "h-3 w-3"} aria-hidden /> Maxed
    </span>
  );
}
