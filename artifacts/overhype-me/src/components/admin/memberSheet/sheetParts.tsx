/**
 * @purpose The member sheet's shared building blocks (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, "Saving"): a save's state and its words beside a control, a titled section and labelled fields, the switch that saves the moment it moves, a tab's own read with its loading, failed-with-retry and loaded states, a paged list with Show more and its total, and what each tab is given; shared so each tab can live in its own file.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/switch";
import { loadListPage, type AdminMember, type MemberListName, type Page } from "./memberSheetView";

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
  id, label, note, checked, save, testId, disabled = false,
}: {
  id: string;
  label: ReactNode;
  note?: ReactNode;
  checked: boolean;
  save: (next: boolean) => Promise<void>;
  testId: string;
  /** Shown but not movable (a switch only the member may turn on). */
  disabled?: boolean;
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
          disabled={disabled || state.kind === "saving"}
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

/**
 * A tab's own read, made when the tab opens (plan, "Each tab loads its own
 * data when first opened"): null while loading, the data, or the failure in
 * words with `reload` to retry. `reload` also re-reads after a change; a
 * slower earlier read never overwrites a newer one.
 */
export function useTabRead<T>(read: (signal: AbortSignal) => Promise<T>, fallback: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const seq = useRef(0);
  const ctrl = useRef<AbortController | null>(null);
  const reload = useCallback(() => {
    const mine = ++seq.current;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setError("");
    read(c.signal)
      .then((d) => { if (mine === seq.current) setData(d); })
      .catch((err: unknown) => { if (mine === seq.current && !c.signal.aborted) setError(err instanceof Error ? err.message : fallback); });
  }, [read, fallback]);
  useEffect(() => { setData(null); reload(); return () => ctrl.current?.abort(); }, [reload]);
  return { data, error, reload };
}

/** A tab read's loading and failed states; `children` once it has loaded. `loading` is the work in words, without an ellipsis. */
export function TabRead<T>({ state, loading, children }: { state: { data: T | null; error: string; reload: () => void }; loading: string; children: (data: T) => ReactNode }) {
  if (state.error) {
    return (
      <p className="text-sm text-destructive flex items-center gap-2" role="alert">
        <AlertTriangle className="w-4 h-4 shrink-0" /> {state.error} <Button size="sm" variant="outline" onClick={state.reload}>Retry</Button>
      </p>
    );
  }
  // `loading` names the work without its ellipsis; the spinner and the ellipsis are added here, together.
  if (state.data === null) return <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {loading}…</p>;
  return <>{children(state.data)}</>;
}

/**
 * One of a tab's paged lists: its first page arrives with the tab's read,
 * and Show more appends the next, so every record is reachable and appears
 * once. A failed page says so and can be tried again.
 */
export function usePagedList<T>(first: Page<T> | undefined, fetchPage: (offset: number) => Promise<Page<T>>) {
  const [rows, setRows] = useState<T[]>(first?.rows ?? []);
  const [total, setTotal] = useState(first?.total ?? 0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setRows(first?.rows ?? []); setTotal(first?.total ?? 0); setError(""); }, [first]);
  const more = async () => {
    setLoading(true);
    setError("");
    try {
      const page = await fetchPage(rows.length);
      setRows((prev) => [...prev, ...page.rows]);
      setTotal(page.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load more.");
    } finally {
      setLoading(false);
    }
  };
  return { rows, total, loading, error, more };
}

/** "Showing N of M", Show more while any are left, and a failed page in words. */
export function ListFooter({ shown, total, loading, error, onMore, testId }: { shown: number; total: number; loading: boolean; error: string; onMore: () => void; testId: string }) {
  if (total <= shown && !error) return total > 0 ? <p className="text-xs text-muted-foreground" data-testid={`${testId}-count`}>Showing all {total}</p> : null;
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground" data-testid={`${testId}-count`}>Showing {shown} of {total}</p>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      <Button size="sm" variant="outline" onClick={onMore} isLoading={loading} data-testid={`${testId}-more`}>{error ? "Try again" : "Show more"}</Button>
    </div>
  );
}

/**
 * A list the server pages by name: its first page from the tab's read, then
 * Show more, with "Showing N of M"; `empty` in words when there is none.
 */
export function PagedList<T>({ memberId, list, first, empty, testId, render }: {
  memberId: string;
  list: MemberListName;
  first: Page<T>;
  empty: string;
  testId: string;
  render: (row: T, index: number) => ReactNode;
}) {
  const paged = usePagedList(first, (offset) => loadListPage<T>(memberId, list, offset));
  return (
    <div className="space-y-2" data-testid={testId}>
      {paged.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="text-xs divide-y divide-border border border-border rounded-sm">{paged.rows.map((row, i) => render(row, i))}</ul>
      )}
      <ListFooter shown={paged.rows.length} total={paged.total} loading={paged.loading} error={paged.error} onMore={() => void paged.more()} testId={testId} />
    </div>
  );
}
