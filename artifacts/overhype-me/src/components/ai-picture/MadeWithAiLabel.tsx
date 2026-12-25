/**
 * @purpose The visible "Made with AI" label on every AI picture (plan docs/plans/PLAN_OVERHYPE_WHO.md, Q34: 1; Phase 17, increment 4): one of the friend's-photo promises David kept, shown wherever an AI Image, or an Overhype built on one, is. Since marked copies (PLAN_OVERHYPE_WHO_2.md), the AI Image's own page, which shows the picture whole and large, lays it only over a picture made before them (#1398); every thumbnail, too small to read the drawn mark, keeps it, at a size that stays legible at that thumbnail's size (`size="sm"` for the smallest), except where a surface holds nothing but AI Images and says so once (My AI Images, W23, Issue #1566; the Overhype builder's AI Images tab, Issue #1424).
 * @subsystem visual-pipeline
 */
import { Sparkles } from "lucide-react";

export function MadeWithAiLabel({ className = "", size = "md" }: { className?: string; size?: "sm" | "md" }) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-black/75 font-medium text-white ${size === "sm" ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-[11px]"} ${className}`}
      data-testid="made-with-ai"
    >
      <Sparkles className={size === "sm" ? "h-2.5 w-2.5" : "h-3 w-3"} aria-hidden /> Made with AI
    </span>
  );
}
