/**
 * @purpose A Legendary-only button shown to a member without Legendary (#1995): still in its place and greyed, with the typeset LEGENDARY badge the Public / Private toggle's locked Private pill carries. Like that pill, a tap opens the Legendary offer for this feature (`onRequestUpgrade`); its "?" beside it holds the detail.
 * @subsystem membership
 */
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { VISIBILITY_COPY } from "@/components/overhype-builder/copy";

export function LegendaryLockedButton({ icon, label, onRequestUpgrade, testId }: { icon: ReactNode; label: string; onRequestUpgrade: () => void; testId?: string }) {
  return (
    <Button type="button" variant="outline" size="sm" className="w-full gap-2 opacity-60" aria-disabled onClick={onRequestUpgrade} data-testid={testId}>
      {icon} {label}
      <span className="sr-only"> (comes with Legendary)</span>
      <span aria-hidden className="rounded-sm border border-primary/70 px-1 py-0.5 font-mono text-[9px] tracking-wider text-primary">
        {VISIBILITY_COPY.lockBadge}
      </span>
    </Button>
  );
}
