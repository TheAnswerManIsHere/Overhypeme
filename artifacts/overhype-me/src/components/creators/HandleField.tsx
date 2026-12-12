/**
 * @purpose The handle field shared by the onboarding screen and the profile page (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md, Admin/User UX Impact): as the member types it shows the format rule when broken, then asks the server and says "available", "taken" or "reserved" distinctly. The format half is checked here first with the shared rule, so a broken handle never costs a request.
 * @subsystem accounts-auth
 */
import { useEffect, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { checkHandle, normalizeHandle, HANDLE_MAX } from "@workspace/api-zod";
import { checkHandleAvailability, type HandleCheck } from "./creatorApi";
import { failureCopy } from "@/lib/failure-copy";

/** Where the typed handle stands. `same` is the member's own current handle. */
export type HandleStatus =
  | { state: "idle" }
  | { state: "same" }
  | { state: "checking" }
  | { state: "available" }
  | { state: "refused"; reason: "format" | "reserved" | "denied" | "taken"; message: string }
  | { state: "error"; message: string };

/** Whether the field holds a handle that can be submitted. */
export function handleReady(status: HandleStatus): boolean {
  return status.state === "available" || status.state === "same" || status.state === "idle";
}

/** Checks a handle as it is typed: the shared rule at once, the server after a pause. */
export function useHandleStatus(value: string, currentHandle: string | null, enabled: boolean): HandleStatus {
  const [status, setStatus] = useState<HandleStatus>({ state: "idle" });
  useEffect(() => {
    if (!enabled) { setStatus({ state: "idle" }); return; }
    const handle = normalizeHandle(value);
    if (currentHandle && handle === currentHandle) { setStatus({ state: "same" }); return; }
    const local = checkHandle(handle);
    if (!local.ok) { setStatus({ state: "refused", reason: local.reason, message: local.message }); return; }
    setStatus({ state: "checking" });
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      checkHandleAvailability(handle, ctrl.signal)
        .then((r: HandleCheck) => setStatus(r.available ? { state: "available" } : { state: "refused", reason: r.reason, message: r.message }))
        .catch((err: unknown) => { if (!ctrl.signal.aborted) setStatus({ state: "error", message: failureCopy(err, { fallback: "We couldn't check that handle just now. Try again." }) }); });
    }, 400);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [value, currentHandle, enabled]);
  return status;
}

export function HandleField({
  id, value, onChange, status, labelledBy,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  status: HandleStatus;
  labelledBy?: string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center rounded-md border border-white/15 bg-background focus-within:ring-2 focus-within:ring-primary">
        <span className="pl-3 font-mono text-muted-foreground" aria-hidden="true">@</span>
        <input
          id={id}
          aria-labelledby={labelledBy}
          aria-describedby={`${id}-status`}
          aria-invalid={status.state === "refused"}
          className="w-full bg-transparent px-1 py-2 font-mono outline-none"
          value={value}
          maxLength={HANDLE_MAX + 1}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value.replace(/^@/, "").toLowerCase())}
          data-testid={`${id}-input`}
        />
        <span className="pr-3" aria-hidden="true">
          {status.state === "checking" && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          {(status.state === "available" || status.state === "same") && <Check className="h-4 w-4 text-green-500" />}
          {status.state === "refused" && <X className="h-4 w-4 text-destructive" />}
        </span>
      </div>
      <p id={`${id}-status`} role="status" className="min-h-[1rem] text-xs" data-testid={`${id}-status`} data-state={status.state}>
        {status.state === "available" && <span className="text-green-500">Available. Your page will be overhype.me/@{normalizeHandle(value)}</span>}
        {status.state === "same" && <span className="text-muted-foreground">This is your handle.</span>}
        {status.state === "refused" && <span className="text-destructive">{status.message}</span>}
        {status.state === "error" && <span className="text-destructive">{status.message}</span>}
      </p>
    </div>
  );
}
