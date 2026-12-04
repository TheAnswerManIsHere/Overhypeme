/**
 * @purpose Profile's one guard for unsaved typing (plan PLAN_PROFILE_REDESIGN.md, Editing model): each save unit reports whether it holds unsaved changes, and while any does, every way of leaving the page asks first — an in-app navigation of any kind (it intercepts the history writes the router and the primary navigation make, and undoes a Back or Forward before the page unmounts), a session or off-site action that calls `guard`, and the browser's own warning on reload or close. Declining leaves the form, the URL and the session as they were. Not a site-wide form framework: it serves the page it wraps.
 * @subsystem accounts-auth
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { joinWithAnd } from "@workspace/api-zod";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

interface UnsavedChanges {
  /** Runs `leave` now when nothing is unsaved; otherwise asks, and runs it only if the person chooses to leave. */
  guard(leave: () => void): void;
  /** A flow with its own confirmation (account deletion) may leave without this guard asking. */
  allowLeave(): void;
  /** A save unit says whether it holds unsaved changes; `what` names it in the question ("your new email address"). */
  report(what: string, dirty: boolean): void;
}

const NO_GUARD: UnsavedChanges = { guard: (leave) => leave(), allowLeave: () => {}, report: () => {} };
const UnsavedChangesContext = createContext<UnsavedChanges>(NO_GUARD);

/** The guard of the page this component sits in; outside one, `guard` runs the action at once. */
export function useUnsavedChanges(): UnsavedChanges {
  return useContext(UnsavedChangesContext);
}

/** Tells the page's guard whether this unit holds unsaved changes, and that it holds none once it unmounts. */
export function useReportUnsaved(what: string, dirty: boolean): void {
  const { report } = useUnsavedChanges();
  useEffect(() => { report(what, dirty); }, [report, what, dirty]);
  useEffect(() => () => report(what, false), [report, what]);
}

type HistoryWrite = History["pushState"];

/** The question's wording, kept here so the page and its tests say the same thing. */
export const LEAVE_TITLE = "Leave without saving?";
export const LEAVE_STAY = "Keep editing";
export const LEAVE_GO = "Leave without saving";

export function UnsavedChangesGuard({ children }: { children: ReactNode }) {
  const [unsaved, setUnsaved] = useState<readonly string[]>([]);
  // The question is open while this holds the action it would run.
  const [pending, setPending] = useState<{ leave: () => void } | null>(null);
  const dirty = useRef(false);
  dirty.current = unsaved.length > 0;
  // Set once the person has chosen to leave (or a flow with its own question
  // has): the leave then runs without asking again, whatever route it takes.
  const allowed = useRef(false);

  const report = useCallback((what: string, isDirty: boolean) => {
    // New unsaved work asks again, even after a leave that did not complete.
    if (isDirty) allowed.current = false;
    setUnsaved((prev) => {
      if (prev.includes(what) === isDirty) return prev;
      return isDirty ? [...prev, what] : prev.filter((w) => w !== what);
    });
  }, []);

  const asks = () => dirty.current && !allowed.current;

  const guard = useCallback((leave: () => void) => {
    if (asks()) setPending({ leave });
    else leave();
  }, []);

  const allowLeave = useCallback(() => { allowed.current = true; }, []);

  // In-app navigation. The router, its links and the primary navigation all
  // write to history.pushState/replaceState (wouter patches them to announce the
  // change), and nothing about that is cancellable once it has happened, so the
  // write itself is held back here. Writes that stay on this page (a return
  // parameter stripped, a fragment) pass straight through.
  useEffect(() => {
    const page = window.location.pathname;
    const originals = { pushState: history.pushState, replaceState: history.replaceState };
    const hold = (original: HistoryWrite): HistoryWrite =>
      function (this: History, data, unused, url) {
        if (url != null && asks() && new URL(String(url), window.location.href).pathname !== page) {
          setPending({ leave: () => original.call(history, data, unused, url) });
          return;
        }
        return original.call(this, data, unused, url);
      };
    const push = hold(originals.pushState);
    const replace = hold(originals.replaceState);
    history.pushState = push;
    history.replaceState = replace;

    // Back and Forward have already moved the address when popstate fires, but
    // the page has not unmounted yet: the router re-reads the address when it
    // renders, after this handler. Putting this page's address back here keeps
    // the page, its drafts and its scroll position; leaving then goes to where
    // Back or Forward was taking the person.
    let here = window.location.href;
    const track = () => { if (window.location.pathname === page) here = window.location.href; };
    const onPopState = () => {
      if (window.location.pathname === page) { track(); return; }
      if (!asks()) return;
      const target = window.location.href;
      originals.pushState.call(history, null, "", here);
      setPending({ leave: () => originals.pushState.call(history, null, "", target) });
    };
    const tracked = ["pushState", "replaceState", "hashchange"] as const;
    for (const e of tracked) window.addEventListener(e, track);
    window.addEventListener("popstate", onPopState);

    // Reload, close, or an address typed into the browser: only the browser's
    // own question is possible (and on iPhone Safari, none: Q9).
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!asks()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      if (history.pushState === push) history.pushState = originals.pushState;
      if (history.replaceState === replace) history.replaceState = originals.replaceState;
      for (const e of tracked) window.removeEventListener(e, track);
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, []);

  const value = useMemo(() => ({ guard, allowLeave, report }), [guard, allowLeave, report]);

  const leave = () => {
    const action = pending?.leave;
    setPending(null);
    allowed.current = true;
    action?.();
  };

  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
      <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent className="max-w-sm" data-testid="unsaved-changes-dialog">
          <DialogTitle className="font-display uppercase tracking-tight">{LEAVE_TITLE}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {unsaved.length > 0
              ? `${capitalise(joinWithAnd(unsaved))} ${unsaved.length > 1 ? "have" : "has"} changes that aren't saved. If you leave now, they're lost.`
              : "You have changes that aren't saved. If you leave now, they're lost."}
          </DialogDescription>
          <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end mt-2">
            <Button
              variant="outline"
              className="text-destructive border-destructive/30 hover:bg-destructive/10"
              onClick={leave}
              data-testid="unsaved-changes-leave"
            >
              {LEAVE_GO}
            </Button>
            <Button onClick={() => setPending(null)} autoFocus data-testid="unsaved-changes-stay">{LEAVE_STAY}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </UnsavedChangesContext.Provider>
  );
}

function capitalise(s: string): string {
  return s.replace(/^./, (c) => c.toUpperCase());
}
