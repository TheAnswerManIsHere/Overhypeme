/**
 * @purpose What a browser without a followed invite sees where account creation would be (#1816, plan PLAN_SEED_NO_SIGNUP_WITHOUT_INVITE.md): the invite check every account-creation surface shares, and the panel that stands in for the creation controls until the server says this browser holds a working invite. Presentation only: the server still refuses an invite-less sign-up whatever this shows.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { LogIn } from "lucide-react";

/** The invite check's answer. Creation controls show only on `held`. */
export type InviteCheck = "checking" | "held" | "none" | "failed";

/**
 * Whether this browser holds a working invite, read from the server's
 * `GET /api/invite/held` each time `active` turns on (a positive answer is a
 * snapshot: an invite that lapses later is refused by the server as before).
 * A failed read is its own state, with `retry`, so an invited visitor is never
 * stranded and a stranger is never shown the form by accident.
 */
export function useInviteCheck(active: boolean): { status: InviteCheck; retry: () => void } {
  const [status, setStatus] = useState<InviteCheck>("checking");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    // A switch back to this side re-asks without flashing the checking line over a known answer.
    setStatus((s) => (s === "held" || s === "none" ? s : "checking"));
    fetch("/api/invite/held", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { held?: unknown }) => { if (live) setStatus(data.held === true ? "held" : "none"); })
      .catch(() => { if (live) setStatus("failed"); });
    return () => { live = false; };
  }, [active, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { status, retry };
}

/**
 * Stands in for the creation controls while the check is not `held`: a brief
 * line while checking, a retry when the check failed, and the invite-only
 * panel when the browser holds no invite. `signIn` is the surface's own way
 * to an existing account; a surface that already shows one (the connect step's
 * Sign in and connect it) passes none, so nothing is offered twice.
 */
export function InviteRequired({ status, retry, signIn }: {
  status: Exclude<InviteCheck, "held">;
  retry: () => void;
  signIn?: { label: string; onClick: () => void };
}) {
  if (status === "checking") {
    return <p className="text-sm text-muted-foreground text-center" role="status" data-testid="invite-check-checking"><BusyLabel>Checking for your invite…</BusyLabel></p>;
  }
  if (status === "failed") {
    return (
      <div className="space-y-3 text-center" role="alert" data-testid="invite-check-failed">
        <p className="text-sm text-foreground">We couldn't check for your invite just now.</p>
        <Button variant="outline" className="w-full" onClick={retry} data-testid="invite-check-retry">TRY AGAIN</Button>
      </div>
    );
  }
  return (
    <div className="space-y-4" data-testid="invite-only-panel">
      <div className="bg-muted/40 border border-border rounded-sm px-4 py-4 space-y-2">
        <p className="text-lg font-bold text-foreground" data-testid="invite-only-panel-title">
          Joining Overhype.me is by invite for now.
        </p>
        <p className="text-sm text-muted-foreground">
          If you have an invite, open the link in your invite email on this device, and you can create your account here.
        </p>
      </div>
      {signIn && (
        <Button variant="outline" className="w-full gap-2" onClick={signIn.onClick} data-testid="invite-only-sign-in">
          <LogIn className="w-5 h-5" /> {signIn.label}
        </Button>
      )}
      <p className="text-sm text-muted-foreground text-center">
        No invite yet?{" "}
        <Link href="/support?category=account" className="underline hover:text-primary" data-testid="invite-only-panel-support">Ask us on the support page</Link>.
      </p>
    </div>
  );
}
