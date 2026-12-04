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

/** The part of the Navigation API this guard uses (not yet in TypeScript's DOM types here). */
interface NavigateEventLike extends Event {
  navigationType: "push" | "replace" | "reload" | "traverse";
  cancelable: boolean;
  destination: { url: string; key: string };
}
interface NavigationLike {
  addEventListener(type: "navigate", listener: (e: NavigateEventLike) => void): void;
  removeEventListener(type: "navigate", listener: (e: NavigateEventLike) => void): void;
  traverseTo(key: string): unknown;
}

/** The question's answers, kept here so the page and its tests say the same thing. */
export const LEAVE_STAY = "Keep editing";
export const LEAVE_GO = "Leave without saving";

export function UnsavedChangesGuard({ children }: { children: ReactNode }) {
  // The question is open while this holds the action it would run, and the
  // units it names as they stood when it was asked.
  const [pending, setPending] = useState<{ leave: () => void; what: readonly string[] } | null>(null);
  // The units holding unsaved changes, kept current the moment one reports, so
  // a leave straight after a keystroke is asked about.
  const dirtyUnits = useRef(new Set<string>());
  // Set once the person has chosen to leave (or a flow with its own question
  // has): the leave then runs without asking again, whatever route it takes.
  const allowed = useRef(false);

  const report = useCallback((what: string, isDirty: boolean) => {
    if (isDirty) {
      dirtyUnits.current.add(what);
      allowed.current = false;
    } else {
      dirtyUnits.current.delete(what);
    }
  }, []);

  const asks = () => dirtyUnits.current.size > 0 && !allowed.current;
  const ask = (leave: () => void) => setPending({ leave, what: [...dirtyUnits.current] });

  // A leave that was allowed but did not happen (the billing portal refused,
  // a sign-out failed) leaves the person on the page with their drafts: their
  // next tap or key press here asks again before anything else can discard them.
  const allow = useCallback(() => {
    allowed.current = true;
    const rearm = () => {
      allowed.current = false;
      window.removeEventListener("pointerdown", rearm, true);
      window.removeEventListener("keydown", rearm, true);
    };
    window.addEventListener("pointerdown", rearm, true);
    window.addEventListener("keydown", rearm, true);
  }, []);

  const guard = useCallback((leave: () => void) => {
    if (asks()) ask(leave);
    else leave();
  }, []);

  // In-app navigation. The router, its links and the primary navigation all
  // write to history.pushState/replaceState (wouter patches them to announce the
  // change), and nothing about that is cancellable once it has happened, so the
  // write itself is held back here. Writes that stay on this page (a return
  // parameter stripped, a fragment) pass straight through.
  useEffect(() => {
    const page = window.location.pathname;
    const originals = { pushState: history.pushState, replaceState: history.replaceState };
    // Others wrap these too (analytics wraps them after this does), so on
    // unmount the wrapper may not be on top to be taken off: it goes inert.
    let active = true;
    const hold = (original: HistoryWrite): HistoryWrite =>
      function (this: History, data, unused, url) {
        if (active && url != null && asks() && new URL(String(url), window.location.href).pathname !== page) {
          ask(() => original.call(history, data, unused, url));
          return;
        }
        return original.call(this, data, unused, url);
      };
    const push = hold(originals.pushState);
    const replace = hold(originals.replaceState);
    history.pushState = push;
    history.replaceState = replace;

    // Back and Forward. Where the browser has the Navigation API, its navigate
    // event comes before the address moves and a same-document traversal can be
    // cancelled there, so nothing on the page changes. That matters: once the
    // address has moved, the browser blurs the focused field before popstate,
    // and any render that blur causes unmounts this page (measured in Chromium).
    const navigation = (window as unknown as { navigation?: NavigationLike }).navigation;
    const onNavigate = (e: NavigateEventLike) => {
      if (e.navigationType !== "traverse" || !e.cancelable || !asks()) return;
      if (new URL(e.destination.url).pathname === page) return;
      e.preventDefault();
      const key = e.destination.key;
      ask(() => { void navigation?.traverseTo(key); });
    };
    navigation?.addEventListener("navigate", onNavigate);

    // Without it, the fallback: popstate comes after the address has moved.
    // This listener runs in the capture phase, before the router's (React
    // renders the router's update in the microtask after the router's listener
    // returns, which would unmount this page and remove this listener first).
    // Putting this page's address back keeps the page and its drafts; leaving
    // then goes to where Back or Forward was taking the person.
    let here = window.location.href;
    const track = () => { if (window.location.pathname === page) here = window.location.href; };
    const onPopState = () => {
      if (window.location.pathname === page) { track(); return; }
      if (!asks()) return;
      const target = window.location.href;
      originals.pushState.call(history, null, "", here);
      ask(() => originals.pushState.call(history, null, "", target));
    };
    const tracked = ["pushState", "replaceState", "hashchange"] as const;
    for (const e of tracked) window.addEventListener(e, track);
    window.addEventListener("popstate", onPopState, true);

    // Reload, close, or an address typed into the browser: only the browser's
    // own question is possible (and on iPhone Safari, none: Q9).
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!asks()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      active = false;
      if (history.pushState === push) history.pushState = originals.pushState;
      if (history.replaceState === replace) history.replaceState = originals.replaceState;
      for (const e of tracked) window.removeEventListener(e, track);
      window.removeEventListener("popstate", onPopState, true);
      navigation?.removeEventListener("navigate", onNavigate);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, []);

  const value = useMemo(() => ({ guard, allowLeave: allow, report }), [guard, allow, report]);

  const leave = () => {
    const action = pending?.leave;
    setPending(null);
    allow();
    action?.();
  };

  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
      <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent className="max-w-sm" data-testid="unsaved-changes-dialog">
          <DialogTitle className="font-display uppercase tracking-tight">Leave without saving?</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {pending && pending.what.length > 0
              ? `${capitalise(joinWithAnd(pending.what))} ${pending.what.length > 1 ? "have" : "has"} changes that aren't saved. If you leave now, they're lost.`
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
