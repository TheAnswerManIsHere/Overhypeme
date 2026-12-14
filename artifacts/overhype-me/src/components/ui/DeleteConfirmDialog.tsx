/**
 * @purpose The one delete confirmation for a picture (Phase 17, increment 4; Issue #875, F15, F17, F44): a dialog over the page, never a message squeezed into a tile, with the words from `deleteConfirm.ts`, Cancel always shown, and Delete paused while the site is read-only. Every reversible delete of a meme, an Overhype, a photo or a background uses it, on every surface.
 * @subsystem public-site
 */
import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { deleteConfirmCopy, type DeleteKind } from "@/lib/deleteConfirm";

export function DeleteConfirmDialog({ open, onOpenChange, kind, onConfirm }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: DeleteKind;
  /** Runs the delete. A rejection keeps the dialog open; the caller says what went wrong. */
  onConfirm: () => Promise<unknown> | void;
}) {
  const [busy, setBusy] = useState(false);
  const copy = deleteConfirmCopy(kind);
  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {
      // The caller has said what went wrong; the dialog stays, so Cancel or another try is one tap.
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
            <Button variant="danger" onClick={() => void confirm()} disabled={busy} data-testid="delete-confirm-delete">
              {busy ? <BusyLabel>Deleting…</BusyLabel> : "Delete"}
            </Button>
          </PausedWhenReadOnly>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
