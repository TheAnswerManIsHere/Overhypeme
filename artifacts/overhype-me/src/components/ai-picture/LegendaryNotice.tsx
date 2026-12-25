import { Crown } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";

/** What a locked choice in the builder says, with its way to go Legendary: the look's and the outfit's steps. */
export function LegendaryNotice({ name, onGo, children }: { name: "style" | "outfit"; onGo: () => void; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#ff6b35]/40 px-3 py-2" data-testid={`ai-picture-${name}-locked`}>
      <p className="flex min-w-0 flex-1 basis-48 items-center gap-1.5 text-sm">
        <Crown aria-hidden className="h-4 w-4 shrink-0 text-[#ff6b35]" />
        <span>{children}</span>
      </p>
      <Button type="button" variant="outlinePrimary" size="sm" onClick={onGo} data-testid={`ai-picture-${name}-legendary`}>
        Go Legendary
      </Button>
    </div>
  );
}
