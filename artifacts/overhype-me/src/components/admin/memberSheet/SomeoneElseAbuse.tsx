/**
 * @purpose The member sheet's Someone Else abuse indication (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4, intent 9; David's Q46: "Their account profile in the admin section has to have a clear indication that that feature was turned off for abuse"): when an upheld "that's me" report turned Someone Else off for this account, a red notice with the date, who did it and the report, and on the Content and safety tab the audited restore, which switches Someone Else back on and changes nothing else. Shows nothing for an account it never applied to.
 * @subsystem legal-safety
 */
import { useCallback, useEffect, useState } from "react";
import { Ban } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { formatShortDate } from "@/lib/formatDate";
import { post } from "@/components/admin/reportControls";

export interface SomeoneElseAbuseView {
  restricted: null | {
    placedAt: string;
    placedBy: string | null;
    report: null | { id: number; reference: string; receivedAt: string; targetKind: string };
  };
  lastRestored: null | { at: string; by: string | null; reason: string | null };
}

const KIND: Record<string, string> = { ai_image: "an AI Image", overhype: "an Overhype" };

async function readView(memberId: string, signal?: AbortSignal): Promise<SomeoneElseAbuseView> {
  const r = await fetch(`/api/admin/users/${encodeURIComponent(memberId)}/someone-else`, { credentials: "include", signal });
  if (!r.ok) throw new Error("Could not load Someone Else's state.");
  return (await r.json()) as SomeoneElseAbuseView;
}

/**
 * `compact`: the Overview's notice alone, a button to the tab with the restore.
 * Otherwise the notice and the restore, or the last restore when there is one.
 */
export function SomeoneElseAbuse({ memberId, compact = false, onOpen }: { memberId: string; compact?: boolean; onOpen?: () => void }) {
  const [view, setView] = useState<SomeoneElseAbuseView | null | "error">(null);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "saving" | "saved" } | { kind: "error"; message: string }>({ kind: "idle" });

  const load = useCallback((signal?: AbortSignal) => readView(memberId, signal).then(setView).catch(() => { if (!signal?.aborted) setView("error"); }), [memberId]);
  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  async function restore() {
    setState({ kind: "saving" });
    try {
      const { ok, data } = await post(`/api/admin/users/${encodeURIComponent(memberId)}/someone-else/restore`, { reason: reason.trim() });
      if (!ok) throw new Error(typeof data.error === "string" ? data.error : "The restore did not save.");
      setReason("");
      setState({ kind: "saved" });
      await load();
    } catch (err) {
      setState({ kind: "error", message: err instanceof Error ? err.message : "The restore did not save." });
    }
  }

  if (view === "error") return compact ? null : <p className="text-sm text-destructive" data-testid="someone-else-abuse-error">Could not load whether Someone Else is turned off.</p>;
  if (view === null) return null;
  const r = view.restricted;

  if (!r) {
    if (compact) return null;
    return (
      <div className="space-y-1" data-testid="someone-else-abuse">
        <p className="text-sm text-muted-foreground">Someone Else is not turned off on this account.</p>
        {state.kind === "saved" && <p className="text-sm text-green-600" role="status">Restored. Someone Else is on again for this account; nothing else changed.</p>}
        {view.lastRestored && (
          <p className="text-xs text-muted-foreground" data-testid="someone-else-last-restored">
            Last restored {formatShortDate(view.lastRestored.at)}{view.lastRestored.by ? ` by ${view.lastRestored.by}` : ""}{view.lastRestored.reason ? `: ${view.lastRestored.reason}` : ""}.
          </p>
        )}
      </div>
    );
  }

  const notice = (
    <div className="rounded-sm border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive flex items-start gap-2" data-testid="someone-else-abuse-notice">
      <Ban className="w-4 h-4 shrink-0 mt-0.5" />
      <div className="space-y-1">
        <p className="font-semibold">Someone Else turned off for abuse</p>
        <p>
          Since {formatShortDate(r.placedAt)}{r.placedBy ? `, by ${r.placedBy}` : ""}, after a &ldquo;that&rsquo;s me&rdquo; report was upheld
          {r.report ? <> (report {r.report.reference}, about {KIND[r.report.targetKind] ?? "a picture"}, received {formatShortDate(r.report.receivedAt)})</> : null}.
        </p>
        <p className="text-muted-foreground">They cannot make an AI Image of someone else until it is restored. Everything else on the account works as before.</p>
      </div>
    </div>
  );

  if (compact) {
    return (
      <button type="button" onClick={onOpen} className="block w-full text-left hover:opacity-90" data-testid="someone-else-abuse-overview">
        {notice}
      </button>
    );
  }

  return (
    <div className="space-y-2" data-testid="someone-else-abuse">
      {notice}
      <label htmlFor="someone-else-restore-reason" className="text-xs text-muted-foreground block">
        Restore Someone Else for this account. Only admins see why. The hidden pictures stay hidden and the photo stays refused.
      </label>
      <div className="flex flex-col sm:flex-row gap-2">
        <Input id="someone-else-restore-reason" value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); setState({ kind: "idle" }); }} placeholder="Why, e.g. the report was mistaken" className="flex-1" />
        <Button variant="outline" onClick={() => void restore()} isLoading={state.kind === "saving"} disabled={reason.trim() === ""} data-testid="someone-else-restore">
          Restore Someone Else
        </Button>
      </div>
      {state.kind === "error" && <p className="text-sm text-destructive" role="alert">{state.message}</p>}
    </div>
  );
}
