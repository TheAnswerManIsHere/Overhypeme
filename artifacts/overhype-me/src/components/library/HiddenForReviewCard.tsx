/**
 * @purpose One of the member's own items while a report about it is reviewed (launch Phase 9, increment 2; Q8: 1): still in their Library, marked "Hidden while we review a report", with no picture, link, share or reuse. They can still delete it, through the one delete confirmation (Phase 17, increment 4).
 * @subsystem community
 */
import { useState } from "react";
import { EyeOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DeleteConfirmDialog } from "@/components/ui/DeleteConfirmDialog";
import { useToast } from "@/hooks/use-toast";
import { failureCopy, DELETE_REFUSALS } from "@/lib/failure-copy";
import type { DeleteKind } from "@/lib/deleteConfirm";

export function HiddenForReviewCard(props: {
  kind: DeleteKind;
  /** Absent when the item cannot be deleted from here (a profile photo). */
  onDelete?: () => Promise<void> | void;
}) {
  const [confirming, setConfirming] = useState(false);
  const { toast } = useToast();
  // A failed delete is said, not swallowed (F26).
  const remove = async () => {
    try { await props.onDelete?.(); }
    catch (err) {
      toast({ variant: "destructive", title: "That didn't delete", description: failureCopy(err, { fallback: "Try again in a moment.", codes: DELETE_REFUSALS }) });
      throw err;
    }
  };
  return (
    <div
      className="aspect-square flex flex-col items-center justify-center gap-2 rounded-sm border-2 border-dashed border-border bg-muted/40 p-3 text-center"
      data-testid="library-hidden-for-review"
    >
      <EyeOff className="w-6 h-6 text-muted-foreground" aria-hidden="true" />
      <p className="text-xs font-medium text-foreground">Hidden while we review a report</p>
      {props.onDelete && (
        <>
          <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>Delete</Button>
          <DeleteConfirmDialog open={confirming} onOpenChange={setConfirming} kind={props.kind} onConfirm={remove} />
        </>
      )}
    </div>
  );
}
