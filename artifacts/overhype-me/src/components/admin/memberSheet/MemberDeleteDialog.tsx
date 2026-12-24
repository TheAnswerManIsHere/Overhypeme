/**
 * @purpose The admin's permanent delete of a member (launch Phase 5), moved unchanged into the member sheet's Content and safety tab (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 1): confirm, then the deletion engine's stages as a checklist, a held or failed purge shown where it stopped.
 * @subsystem accounts-auth
 */
import { useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, CheckCircle, Loader2, Trash2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FocusedDialog } from "@/components/FocusedDialog";
import { memberName, type AdminMember } from "./memberSheetView";

type Phase = "confirm" | "deleting" | "done" | "error";

/** The engine's stage a failure or a hold stopped at → the checklist row it marks. */
const STAGE_TO_FAILED_INDEX: Record<string, number> = {
  accepted: 1,
  subscription_cancelled: 2,
  notified: 2,
  held: 2,
  purging: 3,
};

export function MemberDeleteDialog({ member, onCancel, onDeleted }: { member: AdminMember; onCancel: () => void; onDeleted: () => void }) {
  const [phase, setPhase] = useState<Phase>("confirm");
  const [storageErrors, setStorageErrors] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);

  async function run() {
    setPhase("deleting");
    setError(null);
    setStage(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(member.id)}?hard=true`, { method: "DELETE", credentials: "include" });
      const data = (await res.json().catch(() => ({}))) as { error?: string; deleted?: boolean; message?: string; stage?: string; summary?: { storageErrors?: number } };
      if (!res.ok) { setError(data.error ?? "Deletion failed"); setStage(data.stage ?? null); setPhase("error"); return; }
      // A purge the engine could not finish now (a billing dispute holds it) is shown where it stopped; the hourly worker finishes it.
      if (data.deleted === false) { setError(data.message ?? "Not finished yet; the hourly job will complete it."); setStage(data.stage ?? null); setPhase("error"); return; }
      setStorageErrors(data.summary?.storageErrors ?? 0);
      setPhase("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
      setPhase("error");
    }
  }

  const name = memberName(member);
  const failedIndex = phase === "error" ? STAGE_TO_FAILED_INDEX[stage ?? "purging"] ?? 0 : -1;
  const isDone = (i: number) => phase === "done" || (phase === "error" && i < failedIndex);
  const isFailed = (i: number) => phase === "error" && i === failedIndex;
  const isNeutral = (i: number) => phase === "error" && i > failedIndex;
  const items = [
    "Signing the account out and hiding its content",
    "Canceling subscriptions",
    stage === "held" ? "Held by an open billing dispute" : "Checking for billing disputes",
    "Removing files, content and the account (facts stay, credited to a former member)",
  ];

  // On the page itself: the tab it is opened from scrolls, and a scrolling area's fade cuts off what is drawn inside it (ui/Scroller.tsx).
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <FocusedDialog
        aria-label="Delete member"
        onEscape={phase === "deleting" ? undefined : phase === "done" ? onDeleted : onCancel}
        className="bg-card border border-border rounded-lg w-full max-w-sm p-6 flex flex-col gap-5 shadow-xl"
      >
        {phase === "confirm" ? (
          <>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-destructive/10 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-destructive" />
              </div>
              <div>
                <h2 className="font-display font-bold text-foreground uppercase tracking-wide">Confirm Hard Delete</h2>
                <p className="text-xs text-muted-foreground mt-0.5">This action cannot be undone.</p>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              You are about to <span className="text-destructive font-semibold">permanently delete</span> all data for{" "}
              <span className="font-medium text-foreground">{name}</span>. This cannot be reversed.
            </p>
            <p className="text-sm text-muted-foreground">
              If they asked to delete their account themselves, this overrides that request: their comments, pending submissions and reactions are deleted too, rather than kept as a former member&apos;s.
            </p>
            <div className="flex gap-3">
              <Button onClick={() => void run()} className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground border-destructive" data-testid="member-delete-confirm">
                <Trash2 className="w-4 h-4" /> Delete Forever
              </Button>
              <Button variant="outline" onClick={onCancel} className="flex-1">Cancel</Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${phase === "done" ? "bg-green-500/10" : phase === "error" ? "bg-destructive/10" : "bg-muted"}`}>
                {phase === "done" ? <CheckCircle className="w-5 h-5 text-green-500" /> : phase === "error" ? <XCircle className="w-5 h-5 text-destructive" /> : <Loader2 className="w-5 h-5 text-muted-foreground animate-spin" />}
              </div>
              <div>
                <h2 className="font-display font-bold text-foreground uppercase tracking-wide">
                  {phase === "done" ? "Deletion Complete" : phase === "error" ? "Deletion Failed" : "Deleting Member…"}
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5 truncate max-w-[220px]">{name}</p>
              </div>
            </div>
            {phase === "deleting" && (
              <div className="w-full h-1 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-destructive rounded-full animate-[indeterminate_1.5s_ease-in-out_infinite]" style={{ width: "40%" }} />
              </div>
            )}
            <ul className="flex flex-col gap-2">
              {items.map((label, i) => (
                <li key={i} className="flex items-center gap-3 text-sm">
                  <span className="shrink-0 w-5 h-5 flex items-center justify-center">
                    {isDone(i) ? <CheckCircle className="w-4 h-4 text-green-500" />
                      : isFailed(i) ? <XCircle className="w-4 h-4 text-destructive" />
                      : isNeutral(i) ? <span className="w-4 h-4 rounded-full border border-border/50" />
                      : <Loader2 className="w-4 h-4 text-muted-foreground animate-spin" />}
                  </span>
                  <span className={isDone(i) ? "text-foreground" : isFailed(i) ? "text-destructive" : "text-muted-foreground"}>{label}</span>
                </li>
              ))}
            </ul>
            {phase === "done" && storageErrors > 0 && (
              <p className="text-xs text-yellow-600 flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                {storageErrors} storage file{storageErrors !== 1 ? "s" : ""} could not be deleted and may need manual cleanup.
              </p>
            )}
            {phase === "error" && error && (
              <p className="text-sm text-destructive flex items-start gap-1.5"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />{error}</p>
            )}
            {phase !== "deleting" && (
              <Button onClick={phase === "done" ? onDeleted : onCancel} variant={phase === "done" ? "primary" : "outline"}>
                {phase === "done" ? "Done" : "Close"}
              </Button>
            )}
          </>
        )}
      </FocusedDialog>
    </div>,
    document.body,
  );
}
