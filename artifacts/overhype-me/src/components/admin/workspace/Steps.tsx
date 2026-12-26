/**
 * @purpose PROTOTYPE (Issue #2235): the steps a gag goes through, in order, over its words and its result: which are done, which is next, and a tap to any that can be opened.
 * @subsystem admin-console
 */
import { useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { Scroller } from "@/components/ui/Scroller";

export interface GagStep {
  key: string;
  label: string;
  done: boolean;
  /** Why it cannot be opened yet. */
  locked?: string | null;
  /** Absent where every step is on this one screen. */
  onGo?: () => void;
}

/** The first step not done, or null when all are. */
export const nextStep = (steps: readonly GagStep[]): GagStep | null => steps.find((s) => !s.done) ?? null;

export function GagSteps({ steps, here }: { steps: readonly GagStep[]; /** The step on screen. */ here: string }) {
  // On a phone the step he is on may be off the side.
  const row = useRef<HTMLElement>(null);
  useEffect(() => { row.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [here]);
  return (
    <Scroller
      ref={row} axis="x" as="nav" aria-label="This gag's steps" className="flex items-center gap-1 px-2 py-1.5 lg:px-4" data-testid="gag-steps">
      {steps.map((s, i) => {
        const on = s.key === here;
        // A later step reads done only once everything before it is.
        const done = steps.slice(0, i + 1).every((x) => x.done);
        const El = s.onGo ? "button" : "span";
        return (
          <El
            key={s.key} {...(s.onGo ? { type: "button", onClick: s.onGo, disabled: !!s.locked } as const : {})} title={s.locked ?? undefined} aria-current={on ? "step" : undefined}
            data-testid="gag-step" data-step={s.key} data-done={done || undefined}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold disabled:opacity-50 ${on ? "border-primary bg-primary/15 text-foreground" : "border-transparent text-muted-foreground"} ${s.onGo && !on ? "hover:bg-muted" : ""}`}
          >
            <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${done ? "bg-green-600 text-white" : on ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}>
              {done ? <Check aria-hidden className="h-3 w-3" /> : i + 1}
            </span>
            {s.label}{done && <span className="sr-only">, done</span>}
          </El>
        );
      })}
    </Scroller>
  );
}
