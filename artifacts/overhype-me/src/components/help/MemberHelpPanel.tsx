/**
 * @purpose The member help side panel (launch Phase 13, increment 5): the help for the page on screen, in a frame that stays still while only the help text scrolls, so its close button, topic and search stay in view (Issue #1623), opened by the page's help control or a tip's "Read more". It never blocks the page under it: where the screen leaves room beside it, it is non-modal, with no overlay, and stays open while the member works on the page; on a narrow screen, which it fills, it is modal. Its frame ships with the app shell and only the help itself loads on first open, with its own loading and "help couldn't load" states, so a failed download never reloads the page or loses what the member typed.
 * @subsystem public-site
 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { returnFocus } from "@/lib/dialogFocus";
import { Loader2 } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/Button";
import type { MemberHelpViewProps } from "./MemberHelpView";
import type { MemberHelpTarget } from "./MemberHelpContext";

const ROUTER_BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/** Wide enough that a usable page remains beside the panel. */
const SIDE_BY_SIDE = "(min-width: 1024px) and (min-height: 501px)"; // lg, as index.css defines it (Issue #1738)

function useSideBySide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia?.(SIDE_BY_SIDE).matches === true);
  useEffect(() => {
    const mql = window.matchMedia?.(SIDE_BY_SIDE);
    if (!mql) return;
    const onChange = () => setWide(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return wide;
}

type ViewState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; View: ComponentType<MemberHelpViewProps> };

/**
 * The help itself, loaded once on first open. A plain import, not the routes'
 * `lazyWithRetry`: that one reloads the document when a chunk fails, which is
 * right for a page that cannot render and wrong for help opened over a page
 * holding a member's draft. Each retry is a fresh import.
 */
function useMemberHelpView(open: boolean): { state: ViewState; retry: () => void } {
  const [state, setState] = useState<ViewState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open || state.kind === "ready") return;
    let cancelled = false;
    setState({ kind: "loading" });
    import("./MemberHelpView").then(
      (m) => { if (!cancelled) setState({ kind: "ready", View: m.MemberHelpView }); },
      () => { if (!cancelled) setState({ kind: "error" }); },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads on open or retry only
  }, [open, attempt]);
  return { state, retry: () => setAttempt((n) => n + 1) };
}

export function MemberHelpPanel({
  open,
  onOpenChange,
  target,
  onNavigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: MemberHelpTarget;
  onNavigate: (target: MemberHelpTarget) => void;
}) {
  const sideBySide = useSideBySide();
  const { state, retry } = useMemberHelpView(open);
  // Beside the page, working on the page must not close help: only Escape and the close button do.
  const keepOpen = sideBySide ? (e: Event) => e.preventDefault() : undefined;
  // Opened from the help button, or by a link, with no Radix trigger: closing gives focus back to
  // what had it, or to the page's content, never to the page body (Issue #1596).
  // A help link that moves to another page leaves focus to that page (returnFocus).
  const opener = useRef<{ el: HTMLElement | null; on: string }>({ el: null, on: "" });
  // Radix calls this as it opens, before it moves focus inside.
  const noteOpener = () => {
    opener.current = { el: document.activeElement instanceof HTMLElement ? document.activeElement : null, on: window.location.pathname };
  };
  const giveFocusBack = (e: Event) => { e.preventDefault(); returnFocus(opener.current.el, opener.current.on); };

  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={!sideBySide}>
      <SheetContent
        side="right"
        overlay={!sideBySide}
        onInteractOutside={keepOpen}
        onOpenAutoFocus={noteOpener}
        onCloseAutoFocus={giveFocusBack}
        className="flex w-full flex-col overflow-hidden shadow-2xl sm:max-w-md short:gap-2 short:py-3"
        data-testid="member-help-panel"
        data-modal={sideBySide ? "false" : "true"}
      >
        <SheetHeader>
          <SheetTitle>Help</SheetTitle>
          <SheetDescription className="sr-only">Help for the page you are on.</SheetDescription>
        </SheetHeader>
        {/* The frame stays still, so its close button stays in view: only the help's own text scrolls (Issue #1623). */}
        <div className="flex min-h-0 flex-1 flex-col">
          {state.kind === "ready" ? (
            <state.View
              surface="panel"
              page={target.page}
              section={target.section}
              onHelpNavigate={(page, section) => onNavigate({ page, section })}
              onLeave={() => onOpenChange(false)}
            />
          ) : state.kind === "error" ? (
            <div role="alert" className="space-y-3" data-testid="member-help-panel-error">
              <p className="text-sm">Help couldn't load. Check your connection and try again.</p>
              <Button variant="outline" size="sm" onClick={retry}>Try again</Button>
              {/* Some browsers remember a failed download for the life of the page, so a
                  retry here cannot always succeed; a new tab always starts fresh, and
                  leaves this page and anything typed on it as it is. */}
              <p className="text-sm text-muted-foreground">
                Still not loading?{" "}
                <a
                  href={`${ROUTER_BASE}${target.page === "" ? "/help" : `/help/${target.page}`}${target.section ? `#${encodeURIComponent(target.section)}` : ""}`}
                  target="_blank"
                  rel="noopener"
                  className="text-primary underline underline-offset-2"
                  data-testid="member-help-new-tab"
                >
                  Open help in a new tab
                </a>
              </p>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading help…
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
