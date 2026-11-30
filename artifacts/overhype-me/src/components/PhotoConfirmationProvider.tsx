/**
 * @purpose The photo confirmation the member gives before a photo is uploaded or a stored one is first reused (launch Phase 14, increment 5): installs the confirming `fetch` (lib/photoConfirmationFetch.ts) for the whole app, and shows the one dialog it asks through — the wording the server serves at GET /api/photo-confirmation, a link to the Privacy page, and an explicit Confirm.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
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
import { withPhotoConfirmation, type PhotoConfirmationKind } from "@/lib/photoConfirmationFetch";

interface Wording {
  version: string;
  photo: string;
  friendPhoto: string;
}

interface OpenAsk {
  kind: PhotoConfirmationKind;
  resolve: (version: string | null) => void;
}

const TITLES: Record<PhotoConfirmationKind, string> = {
  photo: "Confirm your photo",
  friend_photo: "Confirm you have permission",
};

export function PhotoConfirmationProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<OpenAsk | null>(null);
  const [wording, setWording] = useState<Wording | null>(null);
  const [failed, setFailed] = useState(false);
  const askRef = useRef<OpenAsk | null>(null);
  const baseFetch = useRef<typeof fetch | null>(null);

  const loadWording = useCallback(async (): Promise<void> => {
    setFailed(false);
    try {
      const res = await (baseFetch.current ?? fetch)("/api/photo-confirmation", { credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      setWording((await res.json()) as Wording);
    } catch {
      setFailed(true);
    }
  }, []);

  const finish = useCallback((version: string | null) => {
    const open = askRef.current;
    askRef.current = null;
    setAsk(null);
    open?.resolve(version);
  }, []);

  useEffect(() => {
    const original = window.fetch;
    baseFetch.current = original;
    const askMember = (kind: PhotoConfirmationKind) =>
      new Promise<string | null>((resolve) => {
        // One question at a time: a second ask while one is open waits for its answer.
        if (askRef.current) {
          const prior = askRef.current;
          askRef.current = { kind: prior.kind, resolve: (v) => { prior.resolve(v); resolve(v); } };
          return;
        }
        askRef.current = { kind, resolve };
        setAsk(askRef.current);
      });
    window.fetch = withPhotoConfirmation(original.bind(window), askMember);
    return () => {
      window.fetch = original;
      baseFetch.current = null;
      // A question still open answers "cancel"; no state is set here, since
      // React also runs this cleanup in development's double mount.
      const open = askRef.current;
      askRef.current = null;
      open?.resolve(null);
    };
  }, []);

  useEffect(() => {
    if (ask && !wording) void loadWording();
  }, [ask, wording, loadWording]);

  const text = ask && wording ? (ask.kind === "friend_photo" ? wording.friendPhoto : wording.photo) : null;

  return (
    <>
      {children}
      {/* Mounted only while a question is open: an always-mounted dialog here,
          above every page, set off React's "state update on a component that
          hasn't mounted yet" warning on pages that open dialogs of their own. */}
      {ask ? (
      <Dialog open onOpenChange={(open) => { if (!open) finish(null); }}>
        <DialogContent className="z-[70]" data-testid="photo-confirmation">
          <DialogHeader>
            <DialogTitle>{TITLES[ask.kind]}</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                {text ? <p data-testid="photo-confirmation-text">{text}</p> : null}
                {!text && !failed ? <p>Loading…</p> : null}
                {failed ? <p role="alert">The confirmation could not be loaded. Check your connection and try again.</p> : null}
                <p>
                  <Link href="/privacy" className="underline" onClick={() => finish(null)}>
                    Read the Privacy Policy
                  </Link>
                </p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => finish(null)} data-testid="photo-confirmation-cancel">
              Cancel
            </Button>
            {failed ? (
              <Button onClick={() => void loadWording()} data-testid="photo-confirmation-retry">Try again</Button>
            ) : (
              <Button
                disabled={!wording}
                onClick={() => wording && finish(wording.version)}
                data-testid="photo-confirmation-confirm"
              >
                Confirm
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      ) : null}
    </>
  );
}
