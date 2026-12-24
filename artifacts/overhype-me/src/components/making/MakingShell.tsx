/**
 * @purpose The page both making pages are drawn on, the meme builder and the Overhype page (docs/plans/PLAN_MAKING_PAGES.md, PI-3 to PI-8): an ordinary page outside the site's `Layout`, whose one scroll is the document's own. Locked in view are the top row (the Hypium balance, Help, Report a Bug and X), the meme's preview, and the make button with its one line; everything else scrolls between them. The locked parts are sticky, so each takes real room in the page, and their measured heights are the document's scroll padding (index.css, "The making pages"), so whatever is scrolled or tabbed to lands clear of them. Over the button a fade and an arrow show while there is more below.
 * @subsystem studio
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, HelpCircle, X } from "lucide-react";
import { useLocation } from "wouter";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { ReportBugButton } from "@/components/feedback/ReportBugButton";
import { useMemberHelp } from "@/components/help/MemberHelpContext";
import { memberHelpPageFor } from "@/components/help/memberHelpMap";
import { CreditsChip } from "@/components/layout/CreditsChip";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { edgesOf } from "@/components/ui/Scroller";
import { useHeightVar } from "@/hooks/use-height-var";
import { cn } from "@/lib/utils";

const ROW_BUTTON = "flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white";

interface ShellProps {
  /** The page's heading, which takes focus on arrival. */
  title: string;
  /** What X says to a screen reader. */
  closeLabel: string;
  /** X: to the fact. */
  onClose: () => void;
  /** Signed out there is no balance to show, and none is asked for. */
  signedIn: boolean;
  /** Test ids: the page's, and its row's X and Report a Bug. */
  testId: string;
  closeTestId: string;
  reportTestId: string;
  /** The meme's preview, locked under the top row or, `wide`, beside the controls. */
  preview?: ReactNode;
  wide?: boolean;
  /** The make button (`MakeBar`), while there is something to make. */
  foot?: ReactNode;
  children: ReactNode;
}

export function MakingShell({ title, closeLabel, onClose, signedIn, testId, closeTestId, reportTestId, preview, wide = false, foot, children }: ShellProps) {
  const [location] = useLocation();
  const { openMemberHelp } = useMemberHelp();
  const row = useHeightVar("--making-row-h");
  const stacked = useHeightVar("--making-preview-h");
  const button = useHeightVar("--making-foot-h");
  // Beside the controls the preview takes no height from them.
  const column = wide ? "ml-auto w-[420px] border-l border-white/10" : "w-full";

  // Every locked part is the page's own child: what is sticky stays within its parent, and here that is the whole page.
  return (
    <main id="main-content" data-making-page="" data-testid={testId} data-layout={preview ? (wide ? "wide" : "stacked") : undefined} className="flex w-full flex-1 flex-col bg-[#111] text-white">
      <div ref={row} className="sticky top-[var(--read-only-notice-h,0px)] z-30 bg-[#111] pt-[env(safe-area-inset-top)]">
        <div className="flex h-12 items-center gap-1 px-3">
          {signedIn && <CreditsChip />}
          <h1 className="min-w-0 flex-1 truncate px-1 text-center font-display text-base tracking-wide sm:text-lg">{title}</h1>
          <button type="button" onClick={() => openMemberHelp(memberHelpPageFor(location))} aria-label="Help for this page" title="Help for this page" className={ROW_BUTTON} data-testid="making-help">
            <HelpCircle className="h-5 w-5" aria-hidden="true" />
          </button>
          {/* Sentry's floating button steps aside while this one is on screen, so it never sits over the make button (Phase 17, increment 7; F49). */}
          <ReportBugButton className={ROW_BUTTON} testId={reportTestId} />
          <button type="button" onClick={onClose} aria-label={closeLabel} className={ROW_BUTTON} data-testid={closeTestId}>
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {preview && (
        <div
          // One element in both arrangements, so turning the screen rebuilds nothing.
          ref={wide ? undefined : stacked}
          className={cn("sticky top-[calc(var(--read-only-notice-h,0px)+var(--making-row-h,48px))] z-20 bg-[#111]", wide && "mb-[calc(-1*var(--making-side-h))] h-[var(--making-side-h)] w-[calc(100%-420px)]")}
          data-testid={wide ? "builder-preview-column" : undefined}
        >
          {preview}
        </div>
      )}

      <div
        // A notice over the button takes room at the page's end too.
        className={cn("flex-1 px-4 pb-[calc(1.5rem+var(--analytics-notice-h,0px)+var(--auth-failed-h,0px))] pt-4", column)}
        role={wide ? "complementary" : undefined}
        aria-label={wide ? "Meme options" : undefined}
        data-testid={wide ? "builder-controls-column" : undefined}
      >
        <div className={cn("mx-auto", preview ? "max-w-md space-y-4" : "max-w-2xl space-y-6")}>{children}</div>
      </div>

      {foot && (
        <div ref={button} className={cn("sticky bottom-0 z-20 bg-[#111] px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-2", column)} data-testid="making-foot">
          <MoreBelow />
          <div className={cn("mx-auto", preview ? "max-w-md" : "max-w-2xl")}>{foot}</div>
        </div>
      )}
    </main>
  );
}

/** The page's own version of the scrolling areas' cue (`Scroller`), over the locked button. */
function MoreBelow() {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const measure = () => setMore(edgesOf(document.documentElement, "y").bottom);
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    sizes?.observe(document.body);
    return () => { window.removeEventListener("scroll", measure); window.removeEventListener("resize", measure); sizes?.disconnect(); };
  }, []);
  if (!more) return null;
  return (
    <span
      aria-hidden="true"
      data-scroll-cue="bottom"
      // Above a notice too, where one sits over the button.
      className="pointer-events-none absolute inset-x-0 bottom-[calc(100%+var(--analytics-notice-h,0px)+var(--auth-failed-h,0px))] flex h-12 items-end justify-center bg-gradient-to-t from-[#111] to-transparent"
    >
      <ChevronDown className="h-6 w-6 drop-shadow-[0_0_3px_#111]" strokeWidth={2.5} />
    </span>
  );
}

interface BarProps {
  label: string;
  onPress: () => void;
  /** Why it cannot be pressed; null when it can. A reason still being worked on ends in "…". */
  reason: string | null;
  disabled?: boolean;
  /** Said in place of the label while the press is being answered. */
  busy?: ReactNode;
  testId?: string;
  reasonTestId?: string;
}

/** The make button and its one line. The form that owns the request draws it: there is no second button with an idea of its own. */
export function MakeBar({ label, onPress, reason, disabled = reason !== null, busy = null, testId, reasonTestId }: BarProps) {
  const reasonId = useId();
  return (
    <div className="space-y-1.5">
      {reason && (
        <p id={reasonId} className="text-center text-xs text-white/70" data-testid={reasonTestId}>
          {reason.endsWith("…") ? <BusyLabel>{reason}</BusyLabel> : reason}
        </p>
      )}
      {/* Grayed out, with its explanation, while the site is read-only (#1109). */}
      <PausedWhenReadOnly className="w-full">
        <button
          type="button"
          onClick={onPress}
          disabled={disabled || !!busy}
          aria-describedby={reason ? reasonId : undefined}
          className="h-12 w-full rounded-full bg-[#ff6b35] text-base font-bold tracking-wide text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
          data-testid={testId}
        >
          {busy || label}
        </button>
      </PausedWhenReadOnly>
    </div>
  );
}

/** Waiting for the page's own parts, before there is anything to head it with. */
export function MakingLoading() {
  return (
    <main id="main-content" data-making-page="" className="flex w-full flex-1 items-center justify-center bg-[#111] py-40" aria-busy="true">
      <div className="h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent" role="status" aria-label="Loading" />
    </main>
  );
}

/**
 * Brings what a failed press says into the open: the member may be scrolled
 * anywhere. `said` is the message; one already there as the page opens is not
 * news. Clear it before trying again, so the same words said twice count twice.
 */
export function useShownWhenSaid(said: string | null): (el: HTMLElement | null) => void {
  const el = useRef<HTMLElement | null>(null);
  const before = useRef(said);
  useEffect(() => {
    if (said && said !== before.current) el.current?.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
    before.current = said;
  }, [said]);
  return (node) => { el.current = node; };
}
