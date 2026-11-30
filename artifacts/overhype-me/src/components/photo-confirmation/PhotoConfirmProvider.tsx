/**
 * @purpose Asks the member to confirm one of their older photos at its first new use (launch Phase 14, increment 5): a photo stored before confirmations existed has none, so saving a meme, making an Overhype, checking it or choosing it as the profile photo is refused with a 428; the page calls `confirmPhoto(path)`, which shows the wording in a dialog, records the confirmation on "Confirm" and resolves true (the caller then tries again), or resolves false on "Not now".
 * @subsystem accounts-auth
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { confirmExistingPhoto } from "./photoConfirmationApi";
import { PhotoConfirmationCheckbox } from "./PhotoConfirmationCheckbox";

type ConfirmPhoto = (path: string) => Promise<boolean>;
const Ctx = createContext<ConfirmPhoto | null>(null);

/** `confirmPhoto(path)`: resolves true once the member has confirmed the photo, false if they decline. */
export function useConfirmPhoto(): ConfirmPhoto {
  // Outside the provider (a component rendered alone in a test) nothing can
  // ask, so the answer is "not now" and the use stays refused.
  return useContext(Ctx) ?? declined;
}
const declined: ConfirmPhoto = async () => false;

export function PhotoConfirmProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const settle = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setPath(null);
    setVersion(null);
    setError(null);
  };

  const confirmPhoto = useCallback<ConfirmPhoto>((p) => {
    // A second ask while one is open answers the first "not now".
    resolver.current?.(false);
    setPath(p);
    setVersion(null);
    setError(null);
    return new Promise<boolean>((resolve) => { resolver.current = resolve; });
  }, []);

  const confirm = async () => {
    if (!path || !version) return;
    setBusy(true);
    setError(null);
    try {
      await confirmExistingPhoto(path, version);
      settle(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Ctx.Provider value={confirmPhoto}>
      {children}
      <Dialog open={path !== null} onOpenChange={(open) => { if (!open && !busy) settle(false); }}>
        <DialogContent data-testid="photo-confirm-dialog">
          <DialogHeader>
            <DialogTitle>Confirm this photo</DialogTitle>
            <DialogDescription>You added this photo before we asked about photos. Confirm it once to use it.</DialogDescription>
          </DialogHeader>
          {path && (
            <img src={`/api/storage${path}`} alt="The photo to confirm" className="max-h-40 rounded object-contain" />
          )}
          <PhotoConfirmationCheckbox kind="self" value={version} onChange={setVersion} disabled={busy} testId="photo-confirm-dialog-check" />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => settle(false)} disabled={busy} data-testid="photo-confirm-dialog-cancel">
              Not now
            </Button>
            <Button type="button" onClick={() => void confirm()} disabled={busy || !version} data-testid="photo-confirm-dialog-confirm">
              {busy ? "Confirming…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}
