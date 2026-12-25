/**
 * @purpose Profile's one guard for unsaved typing (plan PLAN_PROFILE_REDESIGN.md, Editing model): each save unit reports whether it holds unsaved changes, and while any does, every way of leaving the page asks first — an in-app navigation of any kind (it intercepts the history writes the router and the primary navigation make, cancels a Back or Forward where the browser lets it, and otherwise holds the router on this page until the question is answered: src/lib/routeHold.ts), a session or off-site action that calls `guard`, and the browser's own warning on reload or close. Declining leaves the form, the URL and the session as they were. Not a site-wide form framework: it serves the page it wraps.
 * @subsystem accounts-auth
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { joinWithAnd } from "@workspace/api-zod";
import { giveWay } from "@/components/checkout/celebration/present";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isLeavingWithWork, leaveIsOver } from "@/lib/leavingWork";
import { holdRoute, routeHoldChanged } from "@/lib/routeHold";

interface UnsavedChanges {
  /** Runs `leave` now when nothing is unsaved; otherwise asks, and runs it only if the person chooses to leave. */
  guard(leave: () => void): void;
  /** A flow with its own confirmation (account deletion) may leave without this guard asking. */
  allowLeave(): void;
  /** A save unit says whether it holds unsaved changes; `what` names it in the question ("your new email address"). */
  /** `kept`: its typing is kept while the member is on Pricing, so going there loses none of it and asks nothing. */
  report(what: string, dirty: boolean, kept?: boolean): void;
}

const NO_GUARD: UnsavedChanges = { guard: (leave) => leave(), allowLeave: () => {}, report: () => {} };
const UnsavedChangesContext = createContext<UnsavedChanges>(NO_GUARD);

/** The guard of the page this component sits in; outside one, `guard` runs the action at once. */
export function useUnsavedChanges(): UnsavedChanges {
  return useContext(UnsavedChangesContext);
}

/** Tells the page's guard whether this unit holds unsaved changes, and that it holds none once it unmounts. */
export function useReportUnsaved(what: string, dirty: boolean, kept = false): void {
  const { report } = useUnsavedChanges();
  useEffect(() => { report(what, dirty, kept); }, [report, what, dirty, kept]);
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
  const dirtyUnits = useRef(new Map<string, { kept: boolean }>());
  // Set once the person has chosen to leave (or a flow with its own question
  // has): the leave then runs without asking again, whatever route it takes.
  const allowed = useRef(false);
  // Puts this page's address back after a Back or Forward the browser would
  // not let the guard cancel; set while the page is mounted.
  const restore = useRef<() => void>(() => {});
  // The listeners `allow` leaves waiting for the next tap or key press, taken
  // off when the page unmounts.
  const disarm = useRef<() => void>(() => {});

  // Every change in whether the guard would ask tells the router (routeHold).
  const report = useCallback((what: string, isDirty: boolean, kept = false) => {
    if (isDirty) {
      dirtyUnits.current.set(what, { kept });
      allowed.current = false;
    } else {
      dirtyUnits.current.delete(what);
    }
    routeHoldChanged();
  }, []);

  /** What leaving now would lose: on the way to Pricing, only what is not kept. */
  const atRisk = () => [...dirtyUnits.current].filter(([, { kept }]) => !(kept && isLeavingWithWork())).map(([what]) => what);
  const asks = () => atRisk().length > 0 && !allowed.current;
  // A purchase's celebration covers the page, and the question with it, so it ends first.
  const ask = (leave: () => void) => { giveWay(); setPending({ leave, what: atRisk() }); };

  // A leave that was allowed but did not happen (the billing portal refused,
  // a sign-out failed) leaves the person on the page with their drafts: their
  // next tap or key press here asks again before anything else can discard them.
  const allow = useCallback(() => {
    disarm.current();
    allowed.current = true;
    const rearm = () => {
      disarm.current();
      allowed.current = false;
      routeHoldChanged();
    };
    disarm.current = () => {
      window.removeEventListener("pointerdown", rearm, true);
      window.removeEventListener("keydown", rearm, true);
      disarm.current = () => {};
    };
    window.addEventListener("pointerdown", rearm, true);
    window.addEventListener("keydown", rearm, true);
    routeHoldChanged();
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
    leaveIsOver();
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
        // Off to Pricing with everything kept: settled, however long that page takes to load.
        if (active && isLeavingWithWork() && dirtyUnits.current.size > 0) allow();
        return original.call(this, data, unused, url);
      };
    const push = hold(originals.pushState);
    const replace = hold(originals.replaceState);
    history.pushState = push;
    history.replaceState = replace;

    // Back and Forward. Where the browser has the Navigation API, its navigate
    // event comes before the address moves and a same-document traversal can be
    // cancelled there, so the address never moves and the trail stays exact.
    const navigation = (window as unknown as { navigation?: NavigationLike }).navigation;
    const onNavigate = (e: NavigateEventLike) => {
      if (e.navigationType !== "traverse" || !e.cancelable || !asks()) return;
      if (new URL(e.destination.url).pathname === page) return;
      e.preventDefault();
      const key = e.destination.key;
      ask(() => { void navigation?.traverseTo(key); });
    };
    navigation?.addEventListener("navigate", onNavigate);

    // Otherwise (no Navigation API, or a traversal it will not let a page
    // cancel) the address has already moved by the time anything here hears
    // of it. The router does not follow it: while this guard would ask, it
    // keeps rendering this page (routeHold), so the page and its drafts stay
    // whatever order the listeners run in and whatever renders meanwhile.
    // The question then decides: leaving releases the hold and the router
    // shows the address the browser is already on; keeping editing puts this
    // page's address back.
    let here = window.location.href;
    const track = () => { if (window.location.pathname === page) here = window.location.href; };
    const onPopState = () => {
      if (window.location.pathname === page) { track(); return; }
      if (!asks()) return;
      keepScroll();
      ask(() => {});
    };
    // After popstate the browser restores the scroll position of the entry it
    // went to, under this page (to the top, measured in Chromium; turning
    // history.scrollRestoration off at popstate did not stop it). The person
    // is still on this page, so it is put back once.
    const keepScroll = () => {
      const y = window.scrollY;
      const putBack = () => {
        window.removeEventListener("scroll", putBack);
        if (window.scrollY !== y) window.scrollTo({ top: y, behavior: "instant" });
      };
      window.addEventListener("scroll", putBack);
      window.setTimeout(() => window.removeEventListener("scroll", putBack), 500);
    };
    // The browser's own pushState, not the patched one (wouter, analytics):
    // putting the address back is not a navigation, and announcing it would
    // re-run Profile's section landing and scroll away from the person's field.
    restore.current = () => {
      if (window.location.pathname !== page) History.prototype.pushState.call(history, null, "", here);
    };
    const unhold = holdRoute(() => (asks() ? { pathname: page, search: new URL(here).search } : null));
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
      active = false;
      unhold();
      disarm.current();
      restore.current = () => {};
      if (history.pushState === push) history.pushState = originals.pushState;
      if (history.replaceState === replace) history.replaceState = originals.replaceState;
      for (const e of tracked) window.removeEventListener(e, track);
      window.removeEventListener("popstate", onPopState);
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
  // "Keep editing", Escape or a click outside: the page stays, and so does its address.
  const stay = () => {
    setPending(null);
    restore.current();
  };

  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
      <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) stay(); }}>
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
            <Button onClick={stay} autoFocus data-testid="unsaved-changes-stay">{LEAVE_STAY}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </UnsavedChangesContext.Provider>
  );
}

function capitalise(s: string): string {
  return s.replace(/^./, (c) => c.toUpperCase());
}
