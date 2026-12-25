/**
 * @purpose The one delete confirmation for a picture (Phase 17, increment 4; Issue #875, F15, F17, F44): a dialog over the page, never a message squeezed into a tile, with the words from `deleteConfirm.ts`, Cancel always shown, and Delete paused while the site is read-only. Every reversible delete of an Overhype, an AI Image, a photo or a background uses it, on every surface.
 * @subsystem public-site
 */
import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { deleteConfirmCopy, type DeleteKind } from "@/lib/deleteConfirm";
import { useToast } from "@/hooks/use-toast";
import { failureCopy, DELETE_REFUSALS } from "@/lib/failure-copy";

export function DeleteConfirmDialog({ open, onOpenChange, kind, noun, onConfirm }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: DeleteKind;
  /** What this surface calls it, where that is not the kind's own word. */
  noun?: string;
  /** Runs the delete. A rejection is said here, in the failure-copy words, and keeps the dialog open. */
  onConfirm: () => Promise<unknown> | void;
}) {
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const copy = deleteConfirmCopy(kind, { noun });
  const runDelete = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      // A refusal the server explains (your profile photo, say) arrives as a code (F26: never silent).
      // The dialog stays, so Cancel or another try is one tap.
      toast({ variant: "destructive", title: "That didn't delete", description: failureCopy(err, { fallback: "Try again in a moment.", codes: DELETE_REFUSALS }) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-md" data-testid="delete-confirm">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl uppercase tracking-wide">{copy.title}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm text-muted-foreground" data-testid="delete-confirm-message">
              <p>{copy.restore}</p>
              {copy.extra.map((line) => <p key={line}>{line}</p>)}
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy} data-testid="delete-confirm-cancel">Cancel</Button>
          <PausedWhenReadOnly>
            <Button variant="danger" onClick={() => void runDelete()} disabled={busy} data-testid="delete-confirm-delete">
              {busy ? <BusyLabel>Deleting…</BusyLabel> : "Delete"}
            </Button>
          </PausedWhenReadOnly>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
