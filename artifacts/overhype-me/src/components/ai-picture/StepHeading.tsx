import type { ReactNode } from "react";

/**
 * A numbered step on the Overhype page (plan PLAN_OVERHYPE_GUIDANCE.md): the
 * step's number, its title, and one plain line on what the choice does. The
 * page numbers its visible sections in order, so a hidden section (the
 * interpretations, when a fact offers one) never leaves a gap.
 */
interface Props {
  step: number;
  /** The heading's own content: plain text, or a `<label>` for the control it names. */
  children: ReactNode;
  line: ReactNode;
  id?: string;
}

export function StepHeading({ step, children, line, id }: Props) {
  return (
    <div className="space-y-1" data-testid="ai-picture-step">
      <h2 id={id} className="flex items-center gap-2 text-sm font-medium">
        <span
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground"
          data-testid="ai-picture-step-number"
        >
          <span className="sr-only">Step </span>{step}
        </span>
        <span>{children}</span>
      </h2>
      <p className="text-xs text-muted-foreground">{line}</p>
    </div>
  );
}
