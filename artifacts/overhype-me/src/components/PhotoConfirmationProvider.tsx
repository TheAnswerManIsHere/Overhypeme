/**
 * @purpose The photo confirmation the member gives before a photo is uploaded or a stored one is first reused (launch Phase 14, increment 5): installs the confirming `fetch` (lib/photoConfirmationFetch.ts) for the whole app, and shows the one dialog it asks through — the wording the server serves at GET /api/photo-confirmation, a link to the Privacy page, and an explicit Confirm.
 * @subsystem accounts-auth
 */
import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { withPhotoConfirmation, type PhotoConfirmationKind } from "@/lib/photoConfirmationFetch";

interface Wording {
  version: string;
  photo: string;
  friendPhoto: string;
}

interface OpenAsk {
  kind: PhotoConfirmationKind;
  /** A question in place of the kind's usual title (the Google picture offer). */
  title?: string;
  resolve: (version: string | null) => void;
}

/** Asks the member for a photo confirmation; resolves with the version confirmed, or null on cancel. */
export type AskPhotoConfirmationWithTitle = (kind: PhotoConfirmationKind, title?: string) => Promise<string | null>;

const AskContext = createContext<AskPhotoConfirmationWithTitle | null>(null);

/** The app's one confirmation dialog, for a caller that asks directly rather than through an upload. */
export function usePhotoConfirmation(): AskPhotoConfirmationWithTitle {
  const ask = useContext(AskContext);
  if (!ask) throw new Error("usePhotoConfirmation needs PhotoConfirmationProvider");
  return ask;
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

  // One question at a time: a second ask while one is open waits for its answer.
  const askMember = useCallback<AskPhotoConfirmationWithTitle>((kind, title) =>
    new Promise<string | null>((resolve) => {
      if (askRef.current) {
        const prior = askRef.current;
        askRef.current = { ...prior, resolve: (v) => { prior.resolve(v); resolve(v); } };
        return;
      }
      askRef.current = { kind, title, resolve };
      setAsk(askRef.current);
    }), []);

  const finish = useCallback((version: string | null) => {
    const open = askRef.current;
    askRef.current = null;
    setAsk(null);
    open?.resolve(version);
  }, []);

  useEffect(() => {
    const original = window.fetch;
    baseFetch.current = original;
    window.fetch = withPhotoConfirmation(original.bind(window), (kind) => askMember(kind));
    return () => {
      window.fetch = original;
      baseFetch.current = null;
      // A question still open answers "cancel"; no state is set here, since
      // React also runs this cleanup in development's double mount.
      const open = askRef.current;
      askRef.current = null;
      open?.resolve(null);
    };
  }, [askMember]);

  useEffect(() => {
    if (ask && !wording) void loadWording();
  }, [ask, wording, loadWording]);

  const text = ask && wording ? (ask.kind === "friend_photo" ? wording.friendPhoto : wording.photo) : null;

  return (
    <AskContext.Provider value={askMember}>
      {children}
      {/* Loaded and mounted only while a question is open. Kept out of the
          app's first bundle: loading the dialog and button modules with every
          page set off React's "state update on a component that hasn't mounted
          yet" warning on the admin moderation screen on a cold load (measured
          with the route-load smoke suite). */}
      {ask ? (
        <Suspense fallback={null}>
          <PhotoConfirmationDialog
            title={ask.title ?? TITLES[ask.kind]}
            text={text}
            failed={failed}
            ready={!!wording}
            onCancel={() => finish(null)}
            onRetry={() => void loadWording()}
            onConfirm={() => wording && finish(wording.version)}
          />
        </Suspense>
      ) : null}
    </AskContext.Provider>
  );
}
