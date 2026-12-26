/** PROTOTYPE (Issue #2235): the small pieces every part of a Reel's direction is edited with. */
import { useId, type ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { AutoTextarea } from "../workspace/AutoTextarea";
import type { ReelPart } from "@workspace/api-zod/reelDirection";

export const inputClass = "w-full rounded-md border border-border bg-background p-2 text-sm text-foreground";

/** What asks the AI for one part again, and which part it is working on. */
export interface Suggesting { busy: ReelPart | "draft" | null; suggest: (part: ReelPart) => void }

export function SuggestButton({ part, what, s }: { part: ReelPart; what: string; s: Suggesting }) {
  return (
    <button
      type="button" onClick={() => s.suggest(part)} disabled={s.busy !== null} aria-label={`New suggestion for ${what}`} data-testid={`reel-suggest-${part}`}
      className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-sm px-2 text-xs text-primary hover:bg-primary/10 disabled:opacity-60"
    >
      {s.busy === part ? <BusyLabel>Thinking…</BusyLabel> : <><Sparkles aria-hidden className="h-3.5 w-3.5" /> New suggestion</>}
    </button>
  );
}

export function PartHeading({ children, part, what, s }: { children: ReactNode; part?: ReelPart; what?: string; s?: Suggesting }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm font-semibold text-foreground">{children}</span>
      {part && s && <SuggestButton part={part} what={what ?? part} s={s} />}
    </div>
  );
}

export function Field({ label, value, onChange, max, rows, hint, hideLabel, testId }: {
  label: string; value: string; onChange: (v: string) => void; max: number; rows?: number; hint?: string; hideLabel?: boolean; testId?: string;
}) {
  const id = useId();
  const shared = { id, value, maxLength: max, className: inputClass, "data-testid": testId, ...(hint ? { "aria-describedby": `${id}-hint` } : {}) };
  return (
    <div className="space-y-1">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "block text-xs text-muted-foreground"}>{label}</label>
      <AutoTextarea {...shared} rows={rows ?? 1} onChange={(e) => onChange(rows ? e.target.value : e.target.value.replace(/\n+/g, " "))} />
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}
          className={`min-h-[36px] rounded-md border px-3 text-sm ${value === o.value ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Section({ title, line, children, testId, part, action }: { title: string; line?: string; children: ReactNode; testId?: string; part?: string; action?: ReactNode }) {
  return (
    <section className="scroll-mt-14 space-y-3 border-t border-border pt-4" data-testid={testId} data-part={part}>
      <div className="flex items-start justify-between gap-2">
        <div>
        <h3 className="font-display text-base uppercase tracking-wide text-foreground">{title}</h3>
        {line && <p className="text-xs text-muted-foreground">{line}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
