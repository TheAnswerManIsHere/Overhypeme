/**
 * @purpose The visible "Made with AI" label on every Overhype (plan docs/plans/PLAN_OVERHYPE_WHO.md, Q34: 1): one of the friend's-photo promises David kept, shown wherever an Overhype is. Since marked copies (PLAN_OVERHYPE_WHO_2.md), the Overhype's own page, which shows the picture whole and large, lays it only over a picture made before them (#1398); a thumbnail too small to read the drawn mark keeps it always.
 * @subsystem visual-pipeline
 */
import { Sparkles } from "lucide-react";

export function MadeWithAiLabel({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white ${className}`}
      data-testid="made-with-ai"
    >
      <Sparkles className="h-3 w-3" aria-hidden /> Made with AI
    </span>
  );
}
