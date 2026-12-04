/**
 * @purpose The photo confirmation's dialog (launch Phase 14, increment 5): the wording the member confirms, a link to the Privacy page, Cancel and an explicit Confirm (the Google picture offer's own: No thanks and Yes please, #1388). Loaded on demand by PhotoConfirmationProvider, which owns the question and its answer.
 * @subsystem accounts-auth
 */
import { Link } from "wouter";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";

export interface PhotoConfirmationDialogProps {
  title: string;
  /** The two answers' words; Cancel and Confirm unless the question has its own (#1388). */
  cancelLabel?: string;
  confirmLabel?: string;
  /** The wording to confirm, or null while it loads. */
  text: string | null;
  failed: boolean;
  ready: boolean;
  onCancel: () => void;
  onRetry: () => void;
  onConfirm: () => void;
}

export default function PhotoConfirmationDialog({ title, cancelLabel = "Cancel", confirmLabel = "Confirm", text, failed, ready, onCancel, onRetry, onConfirm }: PhotoConfirmationDialogProps) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent className="z-[70]" data-testid="photo-confirmation">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-3 text-sm text-muted-foreground">
              {text ? <p data-testid="photo-confirmation-text">{text}</p> : null}
              {!text && !failed ? <p><BusyLabel>Loading…</BusyLabel></p> : null}
              {failed ? <p role="alert">The confirmation could not be loaded. Check your connection and try again.</p> : null}
              <p>
                <Link href="/privacy" className="underline" onClick={onCancel}>
                  Read the Privacy Policy
                </Link>
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onCancel} data-testid="photo-confirmation-cancel">
            {cancelLabel}
          </Button>
          {failed ? (
            <Button onClick={onRetry} data-testid="photo-confirmation-retry">Try again</Button>
          ) : (
            <Button disabled={!ready} onClick={onConfirm} data-testid="photo-confirmation-confirm">
              {confirmLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
