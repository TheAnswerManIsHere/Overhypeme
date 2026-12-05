/**
 * @purpose The member sheet's shared building blocks (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, "Saving"): a save's state and its words beside a control, a titled section and labelled fields, the switch that saves the moment it moves, and what each tab is given; shared so each tab can live in its own file.
 * @subsystem accounts-auth
 */
import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import type { AdminMember } from "./memberSheetView";

export type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; message?: string } | { kind: "error"; message: string };

/**
 * One save: Saving…, then Saved (or the message `fn` returns), or the
 * server's refusal in words. Answers whether it saved.
 */
export async function runSave(set: (s: SaveState) => void, fn: () => Promise<string | void>, fallback: string): Promise<boolean> {
  set({ kind: "saving" });
  try {
    const message = await fn();
    set(message ? { kind: "saved", message } : { kind: "saved" });
    return true;
  } catch (err) {
    set({ kind: "error", message: err instanceof Error ? err.message : fallback });
    return false;
  }
}

/** Saving / saved / the server's refusal, beside a control or a form. */
export function SaveStatus({ state, testId }: { state: SaveState; testId?: string }) {
  if (state.kind === "saving") return <span data-testid={testId} className="text-xs text-muted-foreground inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving…</span>;
  if (state.kind === "saved") return <span data-testid={testId} className="text-xs text-green-600 dark:text-green-400 inline-flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> {state.message ?? "Saved"}</span>;
  if (state.kind === "error") return <span data-testid={testId} className="text-xs text-destructive inline-flex items-start gap-1" role="alert"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" /> {state.message}</span>;
  return null;
}

/** A titled block of a tab. */
export function Section({ title, children, testId, aside }: { title: string; children: ReactNode; testId?: string; aside?: ReactNode }) {
  return (
    <section className="rounded-sm border border-border bg-muted/20 p-3 space-y-3" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Field({ label, children, mono = false }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className={`text-sm text-foreground break-words ${mono ? "font-mono" : ""}`}>{children}</dd>
    </div>
  );
}

export function Fields({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">{children}</dl>;
}

/**
 * A switch that saves the moment it moves (plan, "Saving"): it shows the new
 * position while saving, then Saved, or the server's refusal in words and the
 * stored position again.
 */
export function InstantSwitch({
  id, label, note, checked, save, testId,
}: {
  id: string;
  label: ReactNode;
  note?: ReactNode;
  checked: boolean;
  save: (next: boolean) => Promise<void>;
  testId: string;
}) {
  const [shown, setShown] = useState<boolean | null>(null);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const change = async (next: boolean) => {
    setShown(next);
    await runSave(setState, () => save(next), "Couldn't save. Nothing was changed.");
    setShown(null);
  };
  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-bold text-sm text-foreground" id={`${id}-label`}>{label}</p>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
        <Switch
          checked={shown ?? checked}
          onCheckedChange={(v) => { void change(v); }}
          aria-labelledby={`${id}-label`}
          disabled={state.kind === "saving"}
          data-testid={testId}
        />
      </div>
      <div className="mt-1 min-h-4"><SaveStatus state={state} testId={`${testId}-status`} /></div>
    </div>
  );
}

/** What a tab needs from the sheet. */
export interface TabProps {
  member: AdminMember;
  /** The member as the server now stores it, after a change. */
  onMember: (m: AdminMember) => void;
  /** A typed form in the tab has (or no longer has) an unsaved change; `name` says which, for the leave question. */
  onDirty: (name: string, dirty: boolean) => void;
}
