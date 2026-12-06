/**
 * @purpose The bar every page shows while a tab is viewing as a member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5, rule 8): the member's name, the time left and Exit, rendered from the server's answer about the viewing (GET /api/support-viewing), never from client state, and re-read every 15 seconds while the tab is shown. When the viewing has ended (its 30 minutes, the member's Stop, or anything else) it says so and Exit is the way back. Exit restores the admin by a full page load.
 * @subsystem accounts-auth
 */
import { useEffect, useState } from "react";
import { Eye } from "lucide-react";
import { exitViewing, isViewingAsMember } from "@/lib/supportViewing";
import { BusyLabel } from "@/components/ui/BusyLabel";

interface ViewingState {
  state: "live" | "ended";
  member: { name: string; handle: string | null };
  endsAt: string | null;
  endReason: string | null;
  now: string;
}

const ENDED: Record<string, string> = {
  time: "Its 30 minutes are up.",
  member_stopped: "The member stopped your access.",
  access_expired: "The member's permission has run out.",
  deletion: "The member asked for their account to be deleted.",
  member_gone: "The member's account is gone.",
  member_admin: "The member is now an administrator.",
  operator_not_admin: "You're no longer an administrator.",
  session_revoked: "Your own sign-in was ended.",
  exit: "You left it.",
  not_confirmed: "It never started.",
};

function left(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function SupportViewingBar() {
  const [viewing] = useState(isViewingAsMember);
  const [answer, setAnswer] = useState<ViewingState | null>(null);
  const [failed, setFailed] = useState(false);
  const [skew, setSkew] = useState(0);
  const [, tick] = useState(0);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!viewing) return;
    const read = () => fetch("/api/support-viewing", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) { setFailed(true); return; }
        const body = (await r.json()) as ViewingState;
        setSkew(Date.parse(body.now) - Date.now());
        setAnswer(body);
        setFailed(false);
      })
      .catch(() => setFailed(true));
    void read();
    // A hidden tab does not poll; it reads again the moment it is shown.
    const poll = window.setInterval(() => { if (!document.hidden) void read(); }, 15_000);
    const shown = () => { if (!document.hidden) void read(); };
    document.addEventListener("visibilitychange", shown);
    const clock = window.setInterval(() => tick((t) => t + 1), 1_000);
    return () => { window.clearInterval(poll); window.clearInterval(clock); document.removeEventListener("visibilitychange", shown); };
  }, [viewing]);

  if (!viewing) return null;
  const remaining = answer?.endsAt ? Date.parse(answer.endsAt) - (Date.now() + skew) : 0;
  const live = answer?.state === "live" && remaining > 0;
  const exit = () => { setLeaving(true); void exitViewing(); };

  return (
    <div role="region" aria-label="Viewing as a member" data-testid="support-viewing-bar"
      className={`sticky top-0 z-[60] w-full border-b-2 px-4 py-2 ${live ? "bg-[#ff6b35] text-black border-black" : "bg-[#111] text-[#f5f5f5] border-[#ff6b35]"}`}>
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold min-w-0">
          <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
          {answer
            ? live
              ? <span>Viewing as {answer.member.name}. Look only. <span className="font-mono" aria-label={`${left(remaining)} left`}>{left(remaining)}</span> left.</span>
              : <span>Viewing as {answer.member.name} has ended. {ENDED[answer.endReason ?? "time"] ?? ""} Press Exit to return to your own account.</span>
            : failed
              ? <span>This viewing has ended or can't be read. Press Exit to return to your own account.</span>
              : <span aria-busy="true">Viewing as a member</span>}
        </p>
        <button type="button" onClick={exit} disabled={leaving} data-testid="support-viewing-exit"
          className="rounded-sm border-2 border-current px-3 py-1 text-sm font-bold uppercase focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60">
          {leaving ? <BusyLabel>Exiting</BusyLabel> : "Exit"}
        </button>
      </div>
    </div>
  );
}
