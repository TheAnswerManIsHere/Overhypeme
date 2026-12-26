/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_FACT_GAG_WORKSPACE.md): where everything sits on the gags screen: the list of gags, the chosen gag's words, its result, and one bar of actions. Three columns on a computer, two on a tablet held sideways, and on a phone the result pinned over the words. The same for a picture gag and a video gag.
 * @subsystem admin-console
 *
 * Every gag's frame stays mounted and only one is shown, so switching gags
 * loses no typing and no answer on its way. A frame lays its parts straight
 * into the workspace's grid (`contents`), so one element still holds a gag.
 */
import { createContext, useContext, useEffect, useRef, useState, type FocusEvent, type HTMLAttributes, type ReactNode } from "react";
import { Loader2, MoreHorizontal, Plus } from "lucide-react";
import { Scroller } from "@/components/ui/Scroller";
import { useMedia } from "@/hooks/use-mobile";

/** The two-column layout and wider (the `lg` variant in index.css). A browser that cannot say is a computer. */
const useSideBySide = () => !useMedia("not all and (min-width: 64rem) and (min-height: 501px)");

/** What the fact itself asks or says, shown over whichever gag's bar is on screen. */
const Notices = createContext<ReactNode>(null);

export function GagWorkspace({ children, notices, ...rest }: { children: ReactNode; notices?: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return (
    <Notices.Provider value={notices}>
    <div
      {...rest}
      className="group/gags grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_auto_minmax(0,1fr)_auto] lg:grid-cols-2 lg:grid-rows-[auto_auto_minmax(0,1fr)_auto] xl:grid-cols-[210px_minmax(0,1fr)_minmax(0,min(640px,45vw))] xl:grid-rows-[auto_minmax(0,1fr)_auto]"
    >
      {children}
    </div>
    </Notices.Provider>
  );
}

export interface GagItem {
  key: string;
  title: string;
  /** Its first words, with the name filled in. */
  words: ReactNode;
  state: string;
  tone: "good" | "busy" | "bad" | "plain";
}

const TONES: Record<GagItem["tone"], string> = {
  good: "text-green-700 dark:text-green-400", busy: "text-blue-600 dark:text-blue-400", bad: "text-destructive", plain: "text-muted-foreground",
};

export function GagList({ groups, chosen, onChoose, foot }: {
  groups: Array<{ name: string; items: GagItem[]; add?: { label: string; onAdd: () => void; busy?: boolean; testId: string }; note?: ReactNode }>;
  chosen: string; onChoose: (key: string) => void; foot?: ReactNode;
}) {
  // In the row, the chosen gag may be off the side.
  const row = useRef<HTMLElement>(null);
  useEffect(() => { row.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [chosen]);
  return (
    <Scroller
      ref={row} axis="both" as="nav" aria-label="This fact's gags" data-testid="gag-list"
      frame="border-b border-border bg-card/50 group-data-[keyboard-up]/fs:hidden max-xl:group-has-[[data-one-thing]]/gags:hidden lg:col-span-2 xl:col-span-1 xl:row-start-1 xl:row-span-2 xl:border-b-0 xl:border-r"
      className="flex items-stretch gap-2 p-2 xl:flex-col xl:items-stretch xl:gap-1"
    >
      {groups.map((g) => (
        <div key={g.name} role="group" aria-label={g.name} className="flex shrink-0 items-center gap-1.5 xl:mb-3 xl:flex-col xl:items-stretch">
          <h3 className="px-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{g.name}</h3>
          {g.items.map((i) => (
            <button
              key={i.key} type="button" onClick={() => onChoose(i.key)} aria-current={i.key === chosen ? "true" : undefined} data-testid="gag-pick" data-gag={i.key}
              className={`min-h-11 w-36 rounded-md border px-2 py-1 text-left xl:w-full ${i.key === chosen ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted"}`}
            >
              <span className="block truncate text-xs font-semibold text-foreground">{i.title}{i.words && <span className="font-normal text-muted-foreground"> · {i.words}</span>}</span>
              <span className={`flex items-center gap-1 text-[11px] ${TONES[i.tone]}`}>
                {i.tone === "busy" && <Loader2 aria-hidden className="h-3 w-3 shrink-0 animate-spin" />}
                <span className="truncate" data-testid="gag-pick-state">{i.state}</span>
              </span>
            </button>
          ))}
          {g.note}
          {g.add && (
            <button type="button" onClick={g.add.onAdd} disabled={g.add.busy} aria-label={g.add.label} data-testid={g.add.testId}
              className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md border border-dashed border-primary/50 px-3 text-xs text-primary hover:bg-primary/10 disabled:opacity-50 xl:min-h-9">
              <Plus aria-hidden className="h-4 w-4" /> Add
            </button>
          )}
        </div>
      ))}
      {foot}
    </Scroller>
  );
}

const typesText = (el: Element): boolean => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && /^(text|search|)$/.test(el.type));

export function GagFrame({ active, steps: way, words, stage, note, details, bar, next: steps, message, ...rest }: {
  active: boolean;
  /** The gag's own steps, over its words and its result. */
  steps?: ReactNode;
  words: ReactNode;
  /** The picture or clip itself, and what picks which one shows. */
  stage: ReactNode;
  /** What the result is, and whether it still matches the words. */
  note?: ReactNode;
  /** Under the result: versions and records. On a phone, after the words. */
  details?: ReactNode;
  bar: ReactNode;
  /** The fact's own next step, at the end of the bar. */
  next?: ReactNode;
  /** What went wrong or needs him, over the bar. */
  message?: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  const beside = useSideBySide();
  // From the first tap in a field until he goes to something outside the words: a button among
  // the words must not move from under his finger when the field lets go.
  const [typing, setTyping] = useState(false);
  const small = typing && !beside;
  const fact = useContext(Notices);
  const notices = active ? fact : null;
  const next = active ? steps : null;
  // On a phone the fact's own steps wait behind a button, so the gag's actions keep one line.
  const [nextOpen, setNextOpen] = useState(false);
  return (
    <div {...rest} hidden={!active} className={active ? "contents" : "hidden"}>
      {way && <div className="row-start-2 min-w-0 border-b border-border bg-card/50 group-data-[keyboard-up]/fs:hidden lg:col-span-2 xl:col-start-2 xl:row-start-1">{way}</div>}
      <Scroller
        axis="y" frame="row-start-4 min-h-0 lg:col-start-1 lg:row-start-3 xl:col-start-2 xl:row-start-2" className="px-3 py-3 lg:px-5" data-testid="gag-words"
        onFocusCapture={(e: FocusEvent) => { if (typesText(e.target)) setTyping(true); }}
      >
        <div className="mx-auto max-w-3xl space-y-4 pb-6">
          {words}
          {!beside && details && <div className="space-y-3 border-t border-border pt-4">{details}</div>}
        </div>
      </Scroller>
      <section
        aria-label="Result" data-testid="gag-result" data-small={small || undefined}
        onClickCapture={small ? (e) => { e.stopPropagation(); e.preventDefault(); setTyping(false); if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); } : undefined}
        className="group/result row-start-3 flex min-h-0 flex-col border-b border-border bg-card/30 lg:col-start-2 lg:border-b-0 lg:border-l xl:col-start-3 xl:row-start-2"
      >
        <div className="flex min-h-0 flex-col lg:flex-1">{stage}</div>
        {note && <div className="shrink-0 space-y-0.5 px-3 py-1.5 text-xs group-data-[small]/result:hidden">{note}</div>}
        {beside && details && <Scroller axis="y" frame="max-h-[42%] shrink-0 border-t border-border" className="space-y-3 px-3 py-2" data-testid="gag-details">{details}</Scroller>}
      </section>
      <div className="row-start-5 min-w-0 border-t border-border bg-card px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:px-3 lg:col-span-2 lg:row-start-4 xl:col-span-3 xl:row-start-3" data-testid="workspace-bar">
        {(message || notices) && <Scroller axis="y" frame="mb-2 max-h-[40dvh]" className="space-y-2">{message}{notices}</Scroller>}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 lg:gap-2">{bar}</div>
          {next && !beside && !small && (
            <button type="button" onClick={() => setNextOpen((v) => !v)} aria-expanded={nextOpen} aria-label="This fact's next steps" data-testid="bar-more"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm border border-border text-foreground"><MoreHorizontal className="h-5 w-5" /></button>
          )}
          {next && (beside || (nextOpen && !small)) && <div className="flex flex-wrap items-center justify-end gap-2 max-lg:basis-full">{next}</div>}
        </div>
      </div>
    </div>
  );
}

/** The box a picture or clip is shown in: all the room there is beside the words, a pinned strip over them on a phone. */
export function Stage({ children, bare, tall }: { children: ReactNode; /** Nothing to look at yet: on a phone it leaves the room to the words. */ bare?: boolean; /** The result is what he is working on: on a phone it takes most of the screen, or part of it where the words need room too. */ tall?: boolean | "part" }) {
  return (
    <div className={`relative flex ${tall === "part" ? "h-[40dvh]" : tall ? "h-[52dvh]" : bare ? "h-14" : "h-[24dvh] group-data-[small]/result:h-24"} min-h-0 items-center justify-center overflow-hidden bg-black text-center text-sm text-white lg:h-auto lg:flex-1`} data-testid="gag-stage">
      {children}
    </div>
  );
}

/** An action on the bar. `strong` is the one that makes something. */
export function BarButton({ strong, danger, className = "", ...rest }: { strong?: boolean; danger?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = strong ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
    : danger ? "border-destructive/50 text-destructive hover:bg-destructive/10" : "border-border text-foreground hover:bg-muted";
  return <button type="button" {...rest} className={`inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-sm border px-2.5 text-xs font-semibold sm:px-3 sm:text-sm disabled:opacity-40 ${look} ${className}`} />;
}
