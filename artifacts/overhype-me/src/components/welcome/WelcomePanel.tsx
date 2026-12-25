/**
 * @purpose What every ask for a visitor's name draws (Issue #1731; plan docs/plans/PLAN_WELCOME_SCREEN_HARDENING.md), on the front door and over any other page. One welcome line, the live #1 G.O.A.T fact large with its hero picture, the name with pronouns that pick themselves (he/him when the name gives no clue), "Hype me", the #2 and #3 facts as text and a count, all rewriting as the visitor types, and a way out. When the facts do not load it says so and offers another try; without a picture that loads it draws none. The name form is one element in every arrangement, so nothing arriving takes the cursor or the typing. The caller holds the draft and decides what saving and leaving do.
 * @subsystem public-site
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from "react";
import { Link } from "wouter";
import { useListFacts, getListFactsQueryKey, type ExampleFaceMask } from "@workspace/api-client-react";
import { useHeroPictures } from "@/components/facts/hero/heroPictures";
import { MaskedExampleImage } from "@/components/facts/example-mask/MaskedExample";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { FALLBACK_NAME } from "@/lib/identity";
import { LegalLinks } from "@/components/legal/LegalLinks";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { RotateMessage } from "@/components/facts/RotateMessage";
import { uprightScreen, useHoldTopWhile, useShowSidewaysAnyway, useSidewaysPhone } from "@/hooks/use-sideways-phone";
import { pronounsReady } from "@/lib/pronouns";
import { sizedPictureUrl } from "@/lib/pictureSize";
import { StaysInView, type Foot } from "@/components/layout/StaysInView";
import type { IdentityDraft } from "./identityDraft";

/** David's two lines (Q26: 1 and 3), one picked per visit. */
const WELCOME_LINES = [
  "Absurd facts, starring you. Type your name and watch.",
  "A database of impossible facts. All of them are about you. Go on, type your name.",
] as const;

const TOP_FACTS_QUERY = { sort: "top", limit: 3 } as const;

export interface WelcomePanelIds {
  root: string;
  name: string;
  save: string;
  skip: string;
  signIn: string;
  error: string;
}

export const FRONT_DOOR_IDS: WelcomePanelIds = {
  root: "welcome-screen", name: "welcome-name-input", save: "welcome-hype-me", skip: "welcome-look-around", signIn: "welcome-sign-in", error: "welcome-save-error",
};
export const ASK_IDS: WelcomePanelIds = {
  root: "identity-sheet", name: "identity-name-input", save: "identity-save", skip: "identity-close", signIn: "identity-sign-in", error: "identity-save-error",
};

export function WelcomePanel(props: {
  ids: WelcomePanelIds;
  /** What is shown and would be saved; the caller owns it, so it outlasts any redraw here. */
  draft: IdentityDraft;
  /** Replaces the welcome line, e.g. when only the pronouns are missing. */
  heading?: ReactNode;
  onSave: () => void;
  saving?: boolean;
  error?: string;
  onSkip: () => void;
  /** Where Sign in goes; null hides it (a signed-in account). */
  signInHref: string | null;
  /** The panel is the page itself, not a dialog over one: it scrolls with the window. */
  ownPage?: boolean;
  /** The foot of the screen, where Hype me stays while its own place is out of view. */
  foot?: Foot;
}) {
  const { ids, draft } = props;
  const [line] = useState(() => WELCOME_LINES[Math.floor(Math.random() * WELCOME_LINES.length)]!);

  const facts = useListFacts(TOP_FACTS_QUERY, { query: { queryKey: getListFactsQueryKey(TOP_FACTS_QUERY), staleTime: 60_000 } });
  const [lead, ...rest] = facts.data?.facts ?? [];
  // Facts already held stay through a failed refresh; none at all, for either reason, is said,
  // and stays said through a retry (isPending would not: a retry with no data is pending again).
  const noFacts = !lead && facts.isFetched;
  const more = Math.max(0, (facts.data?.total ?? 0) - 3);

  const pictures = useHeroPictures(lead ? [lead.id] : []);
  const picture = lead ? pictures.get(lead.id) ?? null : null;
  // A file that would not load, by its address, so a different picture later still shows.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ url: string; ratio: number } | null>(null);
  const url = picture?.imageUrl && picture.imageUrl !== failedUrl ? picture.imageUrl : null;
  const ratio = loaded && loaded.url === url ? loaded.ratio : (picture?.shape ? SHAPE_RATIO[picture.shape] : undefined) ?? 9 / 16;
  const arrangement = !url ? "none" : ratio > 1.05 ? "wide" : "beside";
  const compact = arrangement === "beside";

  const nameField = useNameField(draft.name, draft.setName);

  // A phone held sideways: the Facts page's message in the panel's place, until
  // the visitor chooses to see it anyway; that one choice covers both, for the
  // tab's life (Issue #1738's hook). Seen anyway, the picture keeps an upright
  // phone's size.
  const sideways = useSidewaysPhone();
  const [showAnyway, chooseShowAnyway] = useShowSidewaysAnyway();
  const turnUpright = sideways && !showAnyway;
  useHoldTopWhile(turnUpright && !!props.ownPage);
  const pictureMaxH = sideways ? `${Math.round(uprightScreen().height * 0.5)}px` : "50svh";

  // A field in use stays on screen when what is above it changes.
  const formRef = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && formRef.current?.contains(active)) active.scrollIntoView?.({ block: "nearest" });
  }, [arrangement, noFacts]);

  const typed = draft.name.trim();
  const canSave = !!typed && !nameField.tooLong && pronounsReady(draft.pronouns) && !props.saving;
  const fact = (template: string) => (
    <HighlightedFactText template={template} name={typed || FALLBACK_NAME} pronouns={draft.pronouns} nameIsFallback={!typed} />
  );

  return (
    <div className="mx-auto flex max-w-[560px] flex-col px-5 pb-28 pt-4 md:pt-8" data-testid={ids.root}>
      <header className="flex items-center justify-between">
        <img src={`${import.meta.env.BASE_URL}images/logo.svg`} alt="Overhype.me" className="h-7 w-auto" />
        {props.signInHref && (
          <Link href={props.signInHref} className="text-sm font-semibold text-primary hover:underline" data-testid={ids.signIn}>
            Sign in
          </Link>
        )}
      </header>

      {turnUpright ? <RotateMessage onShowAnyway={chooseShowAnyway} /> : (<>
      {props.heading
        ? <h2 className="mt-6 font-display text-2xl font-bold uppercase tracking-tight">{props.heading}</h2>
        : <p className="mt-6 text-[17px] leading-snug text-muted-foreground md:text-lg" data-testid="welcome-line">{line}</p>}

      {/* The picture, the fact and the name form are the same three elements in
          every arrangement; only the grid around them changes. Beside a tall or
          square picture the form sits under the fact, in its column (David,
          2026-12-10, Q3: 1); otherwise all three run the full width. */}
      <section className="mt-5 grid items-start" style={compact ? besideGrid(ratio, pictureMaxH) : STACKED} aria-label="The number one fact" data-testid="welcome-hero" data-arrangement={arrangement}>
        <div style={{ gridArea: "picture" }}>
          {url
            ? <HeroPictureFrame key={url} url={url} ratio={ratio} example={picture?.source === "example"} faceMask={picture?.faceMask} onLoaded={(r) => setLoaded({ url, ratio: r })} onFailed={() => setFailedUrl(url)} />
            : !noFacts && <div className="aspect-[16/10] max-h-[300px] w-full rounded-[20px] bg-gradient-to-br from-primary/40 via-card to-background" aria-hidden />}
        </div>

        <div style={{ gridArea: "fact" }} className={compact ? "min-w-0" : "mt-4 min-w-0"}>
          {noFacts
            ? <NoFacts trying={facts.isFetching} onTryAgain={() => void facts.refetch()} />
            : <FittedFact>{lead ? fact(lead.text) : null}</FittedFact>}
        </div>

        <form
          id="welcome-form"
          ref={formRef}
          style={{ gridArea: "form" }}
          className={`min-w-0 ${compact ? "mt-4" : "mt-6"}`}
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave) props.onSave();
          }}
        >
          <label htmlFor="welcome-name" className="sr-only">Your name</label>
          <div className="relative">
            <input
              id="welcome-name"
              type="text"
              {...nameField.inputProps}
              placeholder="Your name"
              autoComplete="name"
              data-testid={ids.name}
              className={`${compact ? "h-[48px] px-3 text-[16px]" : "h-[56px] px-4 text-[18px]"} w-full scroll-my-28 rounded-[14px] border border-border bg-secondary font-medium text-foreground transition-colors placeholder:text-muted-foreground/50 focus:border-primary`}
            />
            <NameFieldHint hint={nameField.hint} />
          </div>
          <div className={compact ? "mt-2" : "mt-3"} data-testid="welcome-pronouns" data-identity-pronouns>
            {/* Narrow, the four choices sit two by two, so the column stays about the picture's height. */}
            <PronounEditor narrow={compact} value={draft.pronouns} onChange={draft.setPronouns} />
          </div>
          {props.error && (
            <p role="alert" className="mt-3 text-sm text-destructive" data-testid={ids.error}>{props.error}</p>
          )}
          <StaysInView foot={props.foot ?? null} className="w-full">
          <button
            type="submit"
            form="welcome-form"
            disabled={!canSave}
            data-testid={ids.save}
            className={`${compact ? "mt-3 h-[48px] text-base tracking-[0.1em]" : "mt-4 h-[56px] text-lg tracking-[0.15em]"} w-full rounded-[14px] bg-primary font-display font-bold uppercase text-white transition hover:brightness-110 disabled:opacity-40`}
          >
            {props.saving ? <BusyLabel>Saving…</BusyLabel> : "Hype me"}
          </button>
          </StaysInView>
        </form>
      </section>

      {rest.length > 0 && (
        <ul className="mt-8 space-y-3 border-l-2 border-primary/40 pl-4" data-testid="welcome-more-facts">
          {rest.map((f) => (
            <li key={f.id} className="text-[16px] leading-snug">“{fact(f.text)}”</li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <p className="mt-3 pl-4 text-sm text-muted-foreground" data-testid="welcome-count">
          and {more.toLocaleString()} more, all about you.
        </p>
      )}

      <button
        type="button"
        onClick={props.onSkip}
        className="mt-8 self-center text-sm font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        data-testid={ids.skip}
      >
        Just look around
      </button>
      </>)}

      {/* The legal pages are reachable from every page (launch Phase 14). */}
      <LegalLinks className="mt-10 text-xs text-muted-foreground [&_a]:scroll-mb-28" />
    </div>
  );
}

/** The shape's ratio (width over height) until the picture itself has loaded and given its own. */
const SHAPE_RATIO: Record<string, number> = { landscape: 16 / 9, square: 1, portrait: 9 / 16 };

/** No picture, or a wide one: the picture, the fact and the form, one above the other. */
const STACKED: CSSProperties = { gridTemplateColumns: "minmax(0, 1fr)", gridTemplateAreas: '"picture" "fact" "form"' };
/**
 * A tall or square picture beside the fact and the form. The picture is always whole (David, 2026-12-09: "I don't want any part of the
 * image cut off"): its frame takes the picture's own ratio, so nothing is
 * cropped and no bars are drawn. Beside the fact it takes at most 45% of the
 * width and half the screen's height, as the phone fact cards do.
 */
const besideGrid = (ratio: number, maxHeight: string): CSSProperties => ({
  gridTemplateColumns: `minmax(0, 1fr) min(45%, calc(${maxHeight} * ${ratio}))`,
  gridTemplateRows: "auto 1fr",
  gridTemplateAreas: '"fact picture" "form picture"',
  columnGap: "1rem",
});

/** The picture in a frame of its own ratio. A gag example carries the name label over the face. */
function HeroPictureFrame({ url, ratio, example, faceMask, onLoaded, onFailed }: {
  url: string;
  ratio: number;
  example: boolean;
  faceMask: ExampleFaceMask | null | undefined;
  onLoaded: (ratio: number) => void;
  onFailed: () => void;
}) {
  const onLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    if (w > 0 && h > 0) onLoaded(w / h);
  };
  const frameClass = "h-full w-full overflow-hidden rounded-[20px] bg-secondary";
  return (
    <div className="w-full" style={{ aspectRatio: String(ratio) }} data-testid="welcome-hero-picture">
      {example
        ? <MaskedExampleImage src={url} faceMask={faceMask} alt="" onLoad={onLoad} onError={onFailed} className="h-full w-full object-contain" wrapperClassName={frameClass} fit="contain" />
        : <div className={frameClass}><img src={sizedPictureUrl(url, "screen")} alt="" onLoad={onLoad} onError={onFailed} className="h-full w-full object-contain" /></div>}
    </div>
  );
}

/** In the fact's place when there is none to show: one plain line, and another try. */
function NoFacts({ trying, onTryAgain }: { trying: boolean; onTryAgain: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="welcome-no-facts">
      <div role="status"><h1 className="text-[17px] font-semibold">The facts didn't load.</h1></div>
      <button type="button" onClick={onTryAgain} disabled={trying} className="min-h-[44px] text-sm font-semibold text-primary underline-offset-4 hover:underline disabled:opacity-60">
        {trying ? <BusyLabel>Trying again…</BusyLabel> : "Try again"}
      </button>
    </div>
  );
}

/**
 * The fact in its large lettering, never breaking a word: when the longest word
 * (a long name, usually) is wider than the room, the lettering steps down until
 * it fits, to no less than 18 px; a word too long even then is broken.
 */
function FittedFact({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  // Sized by hand, never by React's style prop, so a re-render cannot undo it:
  // on every render, since the words change as the visitor types, and when the
  // room changes.
  useLayoutEffect(() => { if (ref.current) fit(ref.current); });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; fit(el); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <h1
      ref={ref}
      className="overflow-hidden font-display text-[30px] font-bold uppercase leading-[0.98] tracking-tight md:text-[40px]"
      data-testid="welcome-hero-fact"
    >
      {children ?? <span className="text-muted-foreground">&nbsp;</span>}
    </h1>
  );
}

function fit(el: HTMLElement): void {
  el.style.fontSize = "";
  el.style.overflowWrap = "";
  let px = parseFloat(getComputedStyle(el).fontSize);
  while (el.scrollWidth > el.clientWidth + 1 && px > 18) { px -= 1; el.style.fontSize = `${px}px`; }
  // Still too wide at the floor: only then is the word broken.
  if (el.scrollWidth > el.clientWidth + 1) el.style.overflowWrap = "anywhere";
}
