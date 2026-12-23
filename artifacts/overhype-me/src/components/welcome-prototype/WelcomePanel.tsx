/**
 * @purpose The one welcome panel (Issue #1731, version 2): every place the site asks a visitor for their name draws it — the front door, the ask on any other page or before an action, and "Make your own". One welcome line, the live #1 G.O.A.T fact large with its hero picture, the name with pronouns that pick themselves (he/him when the name gives no clue), "Hype me", the #2 and #3 facts as text and a count, all rewriting as the visitor types, and a way out. The caller decides what saving and leaving do.
 * @subsystem public-site
 */
import { useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { Link } from "wouter";
import { useListFacts, getListFactsQueryKey } from "@workspace/api-client-react";
import { useHeroPictures, type HeroPicture } from "@/components/facts/hero/heroPictures";
import { MaskedExampleImage } from "@/components/facts/example-mask/MaskedExample";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { FALLBACK_NAME } from "@/lib/identity";
import { LegalLinks } from "@/components/legal/LegalLinks";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { RotateMessage } from "@/components/facts/RotateMessage";
import { uprightScreen, useShowSidewaysAnyway, useSidewaysPhone } from "@/hooks/use-sideways-phone";
import { pronounsReady, suggestPronouns } from "./welcomeIdentity";

/** David's two lines (Q26: 1 and 3), one picked per visit. */
export const WELCOME_LINES = [
  "Absurd facts, starring you. Type your name and watch.",
  "A database of impossible facts. All of them are about you. Go on, type your name.",
] as const;

export const TOP_FACTS_QUERY = { sort: "top", limit: 3 } as const;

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
  /** The name the field starts with (a known name; never a friend's from a link). */
  initialName?: string;
  /** Pronouns already chosen by the visitor or the account; otherwise they pick themselves from the name. */
  chosenPronouns?: string;
  /** Replaces the welcome line, e.g. when only the pronouns are missing. */
  heading?: ReactNode;
  onSave: (name: string, pronouns: string) => void | Promise<void>;
  saving?: boolean;
  error?: string;
  onSkip: () => void;
  skipLabel?: string;
  /** Where Sign in goes; null hides it (a signed-in account). */
  signInHref: string | null;
  /** Each name change, for callers that keep a draft of their own. */
  onDraft?: (name: string) => void;
  /** The visitor's own pick of pronouns, for the same callers. */
  onPickPronouns?: (pronouns: string) => void;
}) {
  const { ids } = props;
  const [line] = useState(() => WELCOME_LINES[Math.floor(Math.random() * WELCOME_LINES.length)]!);
  const [draftName, setDraftName] = useState(props.initialName ?? "");
  const [draftPronouns, setDraftPronouns] = useState(props.chosenPronouns || suggestPronouns(props.initialName ?? ""));
  // Once pronouns are chosen, typing never changes them.
  const pickedRef = useRef(!!props.chosenPronouns);

  const facts = useListFacts(TOP_FACTS_QUERY, { query: { queryKey: getListFactsQueryKey(TOP_FACTS_QUERY), staleTime: 60_000 } });
  const [lead, ...rest] = facts.data?.facts ?? [];
  const pictures = useHeroPictures(lead ? [lead.id] : []);
  const picture = lead ? pictures.get(lead.id) ?? null : null;
  const more = Math.max(0, (facts.data?.total ?? 0) - 3);

  const nameField = useNameField(draftName, (val) => {
    setDraftName(val);
    props.onDraft?.(val);
    if (!pickedRef.current) setDraftPronouns(suggestPronouns(val));
  });

  // A phone held sideways: the Facts page's message in the panel's place, until
  // the visitor chooses to see it anyway; that one choice covers both, for the
  // tab's life (Issue #1738's hook). Seen anyway, the picture keeps an upright
  // phone's size.
  const sideways = useSidewaysPhone();
  const [showAnyway, chooseShowAnyway] = useShowSidewaysAnyway();
  const pictureMaxH = sideways ? `${Math.round(uprightScreen().height * 0.5)}px` : "50svh";

  const typed = draftName.trim();
  const shownName = typed || FALLBACK_NAME;
  const canSave = !!typed && !nameField.tooLong && pronounsReady(draftPronouns) && !props.saving;

  function save() {
    if (canSave) void props.onSave(typed, draftPronouns);
  }

  const fact = (template: string) => (
    <HighlightedFactText template={template} name={shownName} pronouns={draftPronouns} nameIsFallback={!typed} />
  );

  // The name, pronouns and "Hype me": beside a tall picture, under the fact
  // (David, 2026-12-10, Q3: 1), so the space there is used and the whole ask
  // sits on the first screen; under the picture and fact otherwise.
  const nameForm = (compact: boolean) => (
  <form
    className={compact ? "mt-4" : "mt-6"}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label htmlFor={ids.name} className="sr-only">Your name</label>
      <div className="relative">
        <input
          id={ids.name}
          type="text"
          {...nameField.inputProps}
          placeholder="Your name"
          autoComplete="name"
          data-testid={ids.name}
          className={`${compact ? "h-[48px] px-3 text-[16px]" : "h-[56px] px-4 text-[18px]"} w-full rounded-[14px] border border-border bg-secondary font-medium text-foreground transition-colors placeholder:text-muted-foreground/50 focus:border-primary`}
        />
        <NameFieldHint hint={nameField.hint} />
      </div>
      <div className={compact ? "mt-2" : "mt-3"} data-testid="welcome-pronouns" data-identity-pronouns>
        <PronounEditor
          // Compact, the four chips sit two by two, so the column stays about the picture's height.
          className={compact ? "[&>div:first-child]:grid [&>div:first-child]:grid-cols-2 [&>div:first-child>button]:px-1" : ""}
          value={draftPronouns}
          onChange={(v) => {
            pickedRef.current = true;
            setDraftPronouns(v);
            props.onPickPronouns?.(v);
          }}
        />
      </div>
      {props.error && (
        <p role="alert" className="mt-3 text-sm text-destructive" data-testid={ids.error}>{props.error}</p>
      )}
      <button
        type="submit"
        disabled={!canSave}
        data-testid={ids.save}
        className={`${compact ? "mt-3 h-[48px] text-base tracking-[0.1em]" : "mt-4 h-[56px] text-lg tracking-[0.15em]"} w-full rounded-[14px] bg-primary font-display font-bold uppercase text-white transition hover:brightness-110 disabled:opacity-40`}
      >
        {props.saving ? <BusyLabel>Saving…</BusyLabel> : "Hype me"}
      </button>
    </form>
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

      {sideways && !showAnyway ? <RotateMessage onShowAnyway={chooseShowAnyway} /> : (<>
      {props.heading
        ? <h2 className="mt-6 font-display text-2xl font-bold uppercase tracking-tight">{props.heading}</h2>
        : <p className="mt-6 text-[17px] leading-snug text-muted-foreground md:text-lg" data-testid="welcome-line">{line}</p>}

      <section className="mt-5" aria-label="The number one fact" data-testid="welcome-hero">
        {picture?.imageUrl
          ? <HeroFact picture={{ ...picture, imageUrl: picture.imageUrl }} maxHeight={pictureMaxH} nameForm={nameForm}>{lead ? fact(lead.text) : null}</HeroFact>
          : (
            <>
              <div className="aspect-[16/10] max-h-[300px] w-full rounded-[20px] bg-gradient-to-br from-primary/40 via-card to-background" aria-hidden />
              <FittedFact className="mt-4">{lead ? fact(lead.text) : null}</FittedFact>
              {nameForm(false)}
            </>
          )}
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
        {props.skipLabel ?? "Just look around"}
      </button>
      </>)}

      {/* The legal pages are reachable from every page (launch Phase 14). */}
      <LegalLinks className="mt-10 text-xs text-muted-foreground [&_a]:scroll-mb-28" />
    </div>
  );
}

/** The shape's ratio (width over height) until the picture itself has loaded and given its own. */
const SHAPE_RATIO: Record<string, number> = { landscape: 16 / 9, square: 1, portrait: 9 / 16 };

/**
 * The #1 fact and its picture, the picture always whole (David, 2026-12-09: "I
 * don't want any part of the image cut off"): its frame takes the picture's own
 * ratio, so nothing is cropped and no bars are drawn. A tall or square picture
 * sits on the right, at most 45% of the width and half the screen's height, with
 * the fact beside it, as the phone fact cards do; a wide one runs the full width
 * above the fact. A gag example carries the name label over the face. The name
 * form goes under the fact: in the column beside a tall picture, compact.
 */
function HeroFact({ picture, maxHeight, nameForm, children }: { picture: HeroPicture & { imageUrl: string }; maxHeight: string; nameForm: (compact: boolean) => ReactNode; children: ReactNode }) {
  const [loadedRatio, setLoadedRatio] = useState<number | null>(null);
  const ratio = loadedRatio ?? (picture.shape ? SHAPE_RATIO[picture.shape] : undefined) ?? 9 / 16;
  const wide = ratio > 1.05;
  const onLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    if (w > 0 && h > 0) setLoadedRatio(w / h);
  };
  const frameClass = "h-full w-full overflow-hidden rounded-[20px] bg-secondary";
  const frame = (
    <div
      className={wide ? "w-full" : "flex-shrink-0"}
      style={wide ? { aspectRatio: String(ratio) } : { aspectRatio: String(ratio), width: `min(45%, calc(${maxHeight} * ${ratio}))` }}
      data-testid="welcome-hero-picture"
      data-picture-side={wide ? "top" : "right"}
    >
      {picture.source === "example"
        ? <MaskedExampleImage src={picture.imageUrl} faceMask={picture.faceMask} alt="" onLoad={onLoad} className="h-full w-full object-contain" wrapperClassName={frameClass} fit="contain" />
        : <div className={frameClass}><img src={picture.imageUrl} alt="" onLoad={onLoad} className="h-full w-full object-contain" /></div>}
    </div>
  );
  return wide
    ? <>{frame}<FittedFact className="mt-4">{children}</FittedFact>{nameForm(false)}</>
    : (
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1" data-testid="welcome-hero-column">
          <FittedFact>{children}</FittedFact>
          {nameForm(true)}
        </div>
        {frame}
      </div>
    );
}

/**
 * The fact in its large lettering, never breaking a word: when the longest word
 * (a long name, usually) is wider than the room, the lettering steps down until
 * it fits, to no less than 18 px; a word too long even then is broken.
 */
function FittedFact({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  // Sized by hand, never by React's style prop, so a re-render cannot undo it.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = "";
      el.style.overflowWrap = "";
      let px = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollWidth > el.clientWidth + 1 && px > 18) { px -= 1; el.style.fontSize = `${px}px`; }
      // Still too wide at the floor: only then is the word broken.
      if (el.scrollWidth > el.clientWidth + 1) el.style.overflowWrap = "anywhere";
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; fit(); } });
    ro.observe(el);
    return () => ro.disconnect();
  });
  return (
    <h1
      ref={ref}
      className={`${className ?? ""} overflow-hidden font-display text-[30px] font-bold uppercase leading-[0.98] tracking-tight md:text-[40px]`}
      data-testid="welcome-hero-fact"
    >
      {children ?? <span className="text-muted-foreground">&nbsp;</span>}
    </h1>
  );
}
