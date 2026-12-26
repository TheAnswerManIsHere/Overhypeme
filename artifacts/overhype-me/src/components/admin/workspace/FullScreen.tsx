/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_FACT_GAG_WORKSPACE.md): the page a fact opens in, from Facts and from Moderation, with nothing behind it: one top line with the fact's words, its steps or tabs, the work, and one bar of actions that never moves. It is as tall as what a phone's keyboard leaves.
 * @subsystem admin-console
 */
import { useEffect, useImperativeHandle, useRef, useState, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { FocusedDialog } from "@/components/FocusedDialog";
import { ReportBugButton } from "@/components/feedback/ReportBugButton";
import { focusReadingPosition, returnFocus } from "@/lib/dialogFocus";
import { useTakeWholeScreen } from "./wholeScreen";
import { Scroller } from "@/components/ui/Scroller";

/** Shorter than this, a keyboard is up: the steps, the fact's line and the gag list give their room to the work. */
const KEYBOARD_UP_PX = 560;

/** The part of the screen a keyboard leaves, where the browser says; the whole screen otherwise. */
function useVisibleArea() {
  const [area, setArea] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const read = () => setArea(v.scale > 1.01 ? null : { height: v.height, top: v.offsetTop });
    read();
    v.addEventListener("resize", read);
    v.addEventListener("scroll", read);
    return () => { v.removeEventListener("resize", read); v.removeEventListener("scroll", read); };
  }, []);
  return area;
}

export interface FullScreenProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  /** Announced as the page's name. */
  label: string;
  title: ReactNode;
  /** The fact's whole wording: one line, and all of it a tap away. */
  wording?: string | null;
  wordingTestId?: string;
  /** Beside Close: previous and next. */
  controls?: ReactNode;
  /** The steps or tabs. */
  tabs?: ReactNode;
  /** What needs an answer or says what happened: above the bar, whatever is scrolled. */
  notices?: ReactNode;
  /** The actions, for a screen with no bar of its own. */
  bar?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  pageRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}

export function FullScreen({ label, title, wording, wordingTestId, controls, tabs, notices, bar, closeLabel, onClose, pageRef, children, ...rest }: FullScreenProps) {
  const area = useVisibleArea();
  const [whole, setWhole] = useState(false);
  const short = area != null && area.height < KEYBOARD_UP_PX;
  const page = useRef<HTMLDivElement>(null);
  useImperativeHandle(pageRef, () => page.current!, []);
  useTakeWholeScreen();
  // The page is announced and its keys work from the start; closing it gives focus back to the row it was opened from.
  useEffect(() => {
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const openedOn = window.location.pathname;
    if (page.current && !page.current.contains(document.activeElement)) focusReadingPosition(page.current);
    return () => { requestAnimationFrame(() => returnFocus(from, openedOn)); };
  }, []);
  return createPortal(
    <div data-workspace-page className="fixed inset-x-0 top-0 z-50 h-dvh bg-background" style={area ? { height: area.height, top: area.top } : undefined}>
      <div
        ref={page} role="main" aria-label={label} data-keyboard-up={short || undefined}
        className="group/fs flex h-full w-full flex-col bg-background text-foreground" {...rest}
      >
        <header className="shrink-0 border-b border-border bg-card">
          <div className="flex flex-wrap items-center gap-x-3 px-2 py-1 lg:flex-nowrap lg:px-4">
            <button type="button" onClick={onClose} aria-label={closeLabel} className="flex h-11 w-9 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground">
              <X className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 lg:flex-none">{title}</div>
            {wording && (
              <button
                type="button" onClick={() => setWhole((v) => !v)} aria-expanded={whole} title={whole ? "Show one line" : "Show the whole fact"}
                className="order-last flex min-h-9 min-w-0 basis-full items-center gap-1 px-2 text-left text-sm text-muted-foreground hover:text-foreground group-data-[keyboard-up]/fs:hidden lg:order-none lg:basis-0 lg:flex-1"
              >
                {!whole && <span className="min-w-0 flex-1 truncate" data-testid={wordingTestId}>{wording}</span>}
                {whole && <span className="flex-1 text-xs">The whole fact</span>}
                {whole ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
              </button>
            )}
            {controls && <div className="flex shrink-0 items-center gap-1">{controls}</div>}
            {/* In the top line, so the floating one leaves the bar of actions alone. */}
            <ReportBugButton testId="workspace-report-bug" className="flex h-11 w-9 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground" />
          </div>
          {wording && whole && (
            <Scroller axis="y" as="p" frame="max-h-[35dvh] border-t border-border" className="whitespace-pre-wrap px-4 py-3 text-base text-foreground" data-testid={wordingTestId}>{wording}</Scroller>
          )}
          {tabs && <div className="px-2 group-data-[keyboard-up]/fs:hidden lg:px-4">{tabs}</div>}
        </header>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
        {notices && <Scroller axis="y" frame="max-h-[45%] shrink-0 border-t border-border bg-card" className="space-y-2 px-4 py-2">{notices}</Scroller>}
        {bar && <div className="shrink-0 border-t border-border bg-card px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]" data-testid="workspace-bar">{bar}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** A step or tab with no bar or columns of its own: one column that scrolls, as wide as reads well. */
export function Page({ children, scrollRef, wide = false, ...rest }: { children: ReactNode; scrollRef?: Ref<HTMLElement>; wide?: boolean } & HTMLAttributes<HTMLElement>) {
  return (
    <Scroller axis="y" frame="min-h-0 flex-1" className="px-4 py-4 lg:px-6" ref={scrollRef} {...rest}>
      <div className={`mx-auto space-y-6 ${wide ? "max-w-6xl" : "max-w-5xl"}`}>{children}</div>
    </Scroller>
  );
}

/** A picture or clip alone on the screen; a tap, Close or Escape goes back. */
export function Lightbox({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  return createPortal(
    <div data-workspace-overlay className="fixed inset-0 z-[60] bg-black" onClick={onClose}>
      <FocusedDialog ref={panel} aria-label={label} onEscape={onClose} className="flex h-full w-full items-center justify-center" data-testid="lightbox">
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white"><X className="h-6 w-6" /></button>
        {children}
      </FocusedDialog>
    </div>,
    document.body,
  );
}
