/**
 * @purpose The photo confirmation the member gives before a photo is uploaded or a stored one is first reused (launch Phase 14, increment 5): installs the confirming `fetch` (lib/photoConfirmationFetch.ts) for the whole app, and shows the one dialog it asks through — the wording the server serves at GET /api/photo-confirmation, a link to the Privacy page, and an explicit Confirm.
 * @subsystem accounts-auth
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { withPhotoConfirmation, type PhotoConfirmationKind } from "@/lib/photoConfirmationFetch";
import { useDialogFocus } from "@/lib/dialogFocus";
import type { PhotoConfirmationDialogProps } from "./PhotoConfirmationDialog";

interface Wording {
  version: string;
  photo: string;
  friendPhoto: string;
}

interface OpenAsk {
  kind: PhotoConfirmationKind;
  /** A question in place of the kind's usual title (the Google picture offer). */
  title?: string;
  /** Answers in place of Cancel and Confirm (the Google picture offer, #1388). */
  buttons?: ConfirmationButtons;
  resolve: (version: string | null) => void;
}

/** The dialog's two answers, when a question reads better with its own than Cancel and Confirm. */
export interface ConfirmationButtons {
  cancel: string;
  confirm: string;
}

/** Asks the member for a photo confirmation; resolves with the version confirmed, or null on cancel. */
export type AskPhotoConfirmationWithTitle = (kind: PhotoConfirmationKind, title?: string, buttons?: ConfirmationButtons) => Promise<string | null>;

const AskContext = createContext<AskPhotoConfirmationWithTitle | null>(null);

/** The app's one confirmation dialog, for a caller that asks directly rather than through an upload. */
export function usePhotoConfirmation(): AskPhotoConfirmationWithTitle {
  const ask = useContext(AskContext);
  if (!ask) throw new Error("usePhotoConfirmation needs PhotoConfirmationProvider");
  return ask;
}

type DialogLoad =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; Dialog: ComponentType<PhotoConfirmationDialogProps> };

/**
 * The dialog's code, loaded the first time a question opens. Not React.lazy:
 * a failed load there throws to the app's error boundary, so a dev-server
 * restart or a deploy mid-session turned a photo upload into "Something broke"
 * (2026-12-10). Not the routes' lazyWithRetry either: that reloads the page,
 * which loses the photo the member has just framed. A failed load shows the
 * question's own fallback instead; each Try again is a fresh import.
 */
function useDialogCode(open: boolean): { load: DialogLoad; retry: () => void } {
  const [load, setLoad] = useState<DialogLoad>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // A question that closed on a failed load starts the next one loading, never on the fallback.
    if (!open) { if (load.kind === "failed") setLoad({ kind: "loading" }); return; }
    if (load.kind === "ready") return;
    let cancelled = false;
    setLoad({ kind: "loading" });
    import("./PhotoConfirmationDialog").then(
      (m) => { if (!cancelled) setLoad({ kind: "ready", Dialog: m.default }); },
      () => { if (!cancelled) setLoad({ kind: "failed" }); },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads on open or retry only
  }, [open, attempt]);
  return { load, retry: () => setAttempt((n) => n + 1) };
}

/**
 * Reloads the page, only when the member presses Reload page. A seam so tests
 * can see the press without reloading jsdom.
 */
export const pageReload = { now: (): void => { window.location.reload(); } };

/**
 * Shown when the dialog's code could not be loaded: plain elements only, since
 * the app's dialog and button components are in the code that failed. A
 * question can open over a window that is already modal (Profile's crop
 * dialog, the Overhype builder, the AI picture flow), so this is the browser's own
 * modal dialog: the top layer, everything beneath inert. Pointer events are
 * set back on, since an open Radix dialog sets the body's to none and this
 * would inherit it. Escape is taken before that window's own handler sees it,
 * which would otherwise swallow it, and answers Cancel.
 *
 * Try again cannot always succeed: some browsers (Safari among them) remember
 * a failed download for the life of the page, and after a release the old file
 * is gone. So the way out that always works is on the message too, a reload
 * the member presses, with what it costs said plainly — never automatic.
 */
function DialogLoadFailed({ title, cancelLabel, onCancel, onRetry }: { title: string; cancelLabel: string; onCancel: () => void; onRetry: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // jsdom has no showModal; there the element is simply shown.
    if (typeof dialog.showModal === "function") { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute("open", "");
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancelRef.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (dialog.open && typeof dialog.close === "function") dialog.close();
    };
  }, []);
  // Focus moves in, Tab and Shift+Tab stay in, focus goes back on close; and the
  // app's own windows beneath leave the keyboard to it while it is open.
  useDialogFocus(panelRef);
  return createPortal(
    <dialog
      ref={dialogRef}
      onCancel={(e) => { e.preventDefault(); cancelRef.current(); }}
      style={{ pointerEvents: "auto" }}
      className="m-auto w-full max-w-lg border-0 bg-transparent p-4 backdrop:bg-black/80"
      data-testid="photo-confirmation-load-failed"
    >
      <div ref={panelRef} role="alertdialog" aria-modal="true" aria-labelledby="photo-confirmation-load-failed-title"
        className="rounded-sm border-2 border-border bg-card p-6 shadow-lg">
        <h2 id="photo-confirmation-load-failed-title" className="font-display text-lg font-bold uppercase tracking-tight text-foreground">{title}</h2>
        <p role="alert" className="mt-3 text-sm text-muted-foreground">This step could not be loaded. Check your connection and try again.</p>
        <p className="mt-2 text-sm text-muted-foreground" data-testid="photo-confirmation-load-reload-note">
          Still not loading? Reload the page. A photo you haven&apos;t saved yet will need choosing again.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => cancelRef.current()} data-testid="photo-confirmation-load-cancel"
            className="h-9 rounded-sm border-2 border-border px-4 text-sm font-bold uppercase tracking-wide text-foreground hover:border-primary">
            {cancelLabel}
          </button>
          <button type="button" onClick={() => pageReload.now()} data-testid="photo-confirmation-load-reload"
            className="h-9 rounded-sm border-2 border-border px-4 text-sm font-bold uppercase tracking-wide text-foreground hover:border-primary">
            Reload page
          </button>
          <button type="button" onClick={onRetry} data-testid="photo-confirmation-load-retry"
            className="h-9 rounded-sm border-2 border-primary bg-primary px-4 text-sm font-bold uppercase tracking-wide text-primary-foreground hover:bg-orange-600">
            Try again
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

const TITLES: Record<PhotoConfirmationKind, string> = {
  photo: "Confirm your photo",
  friend_photo: "Confirm you have permission",
};

export function PhotoConfirmationProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<OpenAsk | null>(null);
  const [wording, setWording] = useState<Wording | null>(null);
  const [failed, setFailed] = useState(false);
  /** The open question first, then those waiting their turn. */
  const queueRef = useRef<OpenAsk[]>([]);
  const baseFetch = useRef<typeof fetch | null>(null);
  const { load, retry } = useDialogCode(ask !== null);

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

  // One question at a time, each answered only by its own dialog: an ask
  // arriving while one is open waits its turn and is shown with its own title
  // and wording. No answer is ever shared between two asks here (the same
  // photo's repeated refusals are merged one level down, by photo, in
  // photoConfirmationFetch).
  const askMember = useCallback<AskPhotoConfirmationWithTitle>((kind, title, buttons) =>
    new Promise<string | null>((resolve) => {
      queueRef.current.push({ kind, title, buttons, resolve });
      if (queueRef.current.length === 1) setAsk(queueRef.current[0]!);
    }), []);

  const finish = useCallback((version: string | null) => {
    const open = queueRef.current.shift();
    setAsk(queueRef.current[0] ?? null);
    open?.resolve(version);
  }, []);

  useEffect(() => {
    const original = window.fetch;
    baseFetch.current = original;
    window.fetch = withPhotoConfirmation(original.bind(window), (kind) => askMember(kind));
    return () => {
      window.fetch = original;
      baseFetch.current = null;
      // Every question still open or waiting answers "cancel"; no state is set
      // here, since React also runs this cleanup in development's double mount.
      const waiting = queueRef.current.splice(0);
      for (const w of waiting) w.resolve(null);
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
      {ask && load.kind === "ready" ? (
        <load.Dialog
          title={ask.title ?? TITLES[ask.kind]}
          cancelLabel={ask.buttons?.cancel}
          confirmLabel={ask.buttons?.confirm}
          text={text}
          failed={failed}
          ready={!!wording}
          onCancel={() => finish(null)}
          onRetry={() => void loadWording()}
          onConfirm={() => wording && finish(wording.version)}
        />
      ) : ask && load.kind === "failed" ? (
        <DialogLoadFailed
          title={ask.title ?? TITLES[ask.kind]}
          cancelLabel={ask.buttons?.cancel ?? "Cancel"}
          onCancel={() => finish(null)}
          onRetry={retry}
        />
      ) : null}
    </AskContext.Provider>
  );
}
