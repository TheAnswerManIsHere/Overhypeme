/**
 * @purpose A Legendary-only button shown to a member without Legendary (#1995): still in its place, greyed and not clickable, with the typeset LEGENDARY badge the Public / Private toggle's locked Private pill carries. It opens nothing; the one offer for the page's locked controls sits beside it, so two locks side by side never show two offers.
 * @subsystem membership
 */
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { VISIBILITY_COPY } from "@/components/meme-builder/copy";

export function LegendaryLockedButton({ icon, label, testId }: { icon: ReactNode; label: string; testId?: string }) {
  return (
    <Button type="button" variant="outline" size="sm" className="w-full gap-2" disabled data-testid={testId}>
      {icon} {label}
      <span className="sr-only"> (comes with Legendary)</span>
      <span aria-hidden className="rounded-sm border border-primary/70 px-1 py-0.5 font-mono text-[9px] tracking-wider text-primary">
        {VISIBILITY_COPY.lockBadge}
      </span>
    </Button>
  );
}
