/**
 * @purpose The photo confirmation the member gives before a photo is uploaded or a stored one is first reused (launch Phase 14, increment 5): installs the confirming `fetch` (lib/photoConfirmationFetch.ts) for the whole app, and shows the one dialog it asks through — the wording the server serves at GET /api/photo-confirmation, a link to the Privacy page, and an explicit Confirm.
 * @subsystem accounts-auth
 */
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";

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

const PhotoConfirmationDialog = lazy(() => import("./PhotoConfirmationDialog"));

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
      {/* Loaded and mounted only while a question is open. Kept out of the
          app's first bundle: loading the dialog and button modules with every
          page set off React's "state update on a component that hasn't mounted
          yet" warning on the admin moderation screen on a cold load (measured
          with the route-load smoke suite). */}
      {ask ? (
        <Suspense fallback={null}>
          <PhotoConfirmationDialog
            title={TITLES[ask.kind]}
            text={text}
            failed={failed}
            ready={!!wording}
            onCancel={() => finish(null)}
            onRetry={() => void loadWording()}
            onConfirm={() => wording && finish(wording.version)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
