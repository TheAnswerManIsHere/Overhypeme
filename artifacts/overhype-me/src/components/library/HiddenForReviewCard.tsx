/**
 * @purpose One of the member's own items while a report about it is reviewed (launch Phase 9, increment 2; Q8: 1): still in their Library, marked "Hidden while we review a report", with no picture, link, share or reuse. They can still delete it.
 * @subsystem community
 */
import { useState } from "react";
import { EyeOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";

export function HiddenForReviewCard(props: {
  aspectRatio?: string;
  /** Absent when the item cannot be deleted from here (a profile photo). */
  onDelete?: () => Promise<void> | void;
  deleteConfirmMessage?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <div
      className={`${props.aspectRatio ?? "aspect-square"} flex flex-col items-center justify-center gap-2 rounded-sm border-2 border-dashed border-border bg-muted/40 p-3 text-center`}
      data-testid="library-hidden-for-review"
    >
      <EyeOff className="w-6 h-6 text-muted-foreground" aria-hidden="true" />
      <p className="text-xs font-medium text-foreground">Hidden while we review a report</p>
      {props.onDelete && !confirming && (
        <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>Delete</Button>
      )}
      {props.onDelete && confirming && (
        <div className="space-y-1">
          {props.deleteConfirmMessage && <p className="text-[11px] text-muted-foreground">{props.deleteConfirmMessage}</p>}
          <div className="flex justify-center gap-2">
            <Button size="sm" variant="danger" disabled={busy}
              onClick={async () => { setBusy(true); try { await props.onDelete!(); } finally { setBusy(false); setConfirming(false); } }}>
              {busy ? <BusyLabel>Deleting…</BusyLabel> : "Delete"}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}
