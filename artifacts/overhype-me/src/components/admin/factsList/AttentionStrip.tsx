/**
 * @purpose The needs-attention counts across the top of the Facts list, each a filter: one count per reason, from the same server predicates the filter uses, so a count and its filtered list agree.
 * @subsystem moderation
 *
 * Plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, item 18 and 3D; Issue #1018,
 * increment 3.3.
 */
import { ATTENTION_REASONS, type AttentionReason } from "@workspace/api-zod";
import { ATTENTION_WORDS } from "@/components/admin/factSheet/factSheetView";

export function AttentionStrip({
  counts,
  active,
  onSelect,
}: {
  counts: Partial<Record<AttentionReason, number>> | null;
  active: AttentionReason | null;
  /** The reason to filter by, or null to clear the filter. */
  onSelect: (reason: AttentionReason | null) => void;
}) {
  return (
    <div className="px-4 py-3 border-b border-border" data-testid="attention-strip">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Needs attention</span>
        {active && (
          <button type="button" onClick={() => onSelect(null)} className="text-xs font-semibold text-primary hover:underline" data-testid="attention-clear">
            Show all facts
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {ATTENTION_REASONS.map((r) => {
          const n = counts?.[r];
          const on = active === r;
          return (
            <button
              key={r}
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(on ? null : r)}
              title={ATTENTION_WORDS[r].sentence}
              data-testid={`attention-count-${r}`}
              className={`text-left rounded-sm border px-3 py-2 transition-colors ${on
                ? "border-primary bg-primary/10"
                : n ? "border-amber-500/40 bg-amber-500/5 hover:bg-amber-500/10" : "border-border hover:bg-muted/40"}`}
            >
              <span className={`block font-mono text-lg leading-tight ${on ? "text-primary" : n ? "text-amber-600" : "text-muted-foreground"}`}>{n ?? "–"}</span>
              <span className="block text-xs font-semibold text-foreground">{ATTENTION_WORDS[r].label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
