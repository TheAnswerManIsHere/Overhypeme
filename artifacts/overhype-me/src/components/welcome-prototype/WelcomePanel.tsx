/**
 * @purpose The one welcome panel (Issue #1731, version 2): every place the site asks a visitor for their name draws it — the front door, the ask on any other page or before an action, "Make it about you" and "Make your own". One welcome line, the live #1 G.O.A.T fact large with its hero picture, the name with pronouns that pick themselves (he/him when the name gives no clue), "Hype me", the #2 and #3 facts as text and a count, all rewriting as the visitor types, and a way out. The caller decides what saving and leaving do.
 * @subsystem public-site
 */
import { useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useListFacts, getListFactsQueryKey } from "@workspace/api-client-react";
import { useHeroPictures } from "@/components/facts/hero/heroPictures";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { FALLBACK_NAME } from "@/lib/identity";
import { LegalLinks } from "@/components/legal/LegalLinks";
import { BusyLabel } from "@/components/ui/BusyLabel";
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
  const picture = lead ? pictures.get(lead.id)?.imageUrl ?? null : null;
  const more = Math.max(0, (facts.data?.total ?? 0) - 3);

  const nameField = useNameField(draftName, (val) => {
    setDraftName(val);
    props.onDraft?.(val);
    if (!pickedRef.current) setDraftPronouns(suggestPronouns(val));
  });

  const typed = draftName.trim();
  const shownName = typed || FALLBACK_NAME;
  const canSave = !!typed && !nameField.tooLong && pronounsReady(draftPronouns) && !props.saving;

  function save() {
    if (canSave) void props.onSave(typed, draftPronouns);
  }

  const fact = (template: string) => (
    <HighlightedFactText template={template} name={shownName} pronouns={draftPronouns} nameIsFallback={!typed} />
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

      {props.heading
        ? <h2 className="mt-6 font-display text-2xl font-bold uppercase tracking-tight">{props.heading}</h2>
        : <p className="mt-6 text-[17px] leading-snug text-muted-foreground md:text-lg" data-testid="welcome-line">{line}</p>}

      <section className="mt-5" aria-label="The number one fact" data-testid="welcome-hero">
        {picture ? (
          <img src={picture} alt="" className="aspect-[16/10] max-h-[300px] w-full rounded-[20px] object-cover" data-testid="welcome-hero-picture" />
        ) : (
          <div className="aspect-[16/10] max-h-[300px] w-full rounded-[20px] bg-gradient-to-br from-primary/40 via-card to-background" aria-hidden />
        )}
        <h1 className="mt-4 font-display text-[30px] font-bold uppercase leading-[0.98] tracking-tight md:text-[40px]" data-testid="welcome-hero-fact">
          {lead ? fact(lead.text) : <span className="text-muted-foreground">&nbsp;</span>}
        </h1>
      </section>

      <form
        className="mt-6"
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
            className="h-[56px] w-full rounded-[14px] border border-border bg-secondary px-4 text-[18px] font-medium text-foreground transition-colors placeholder:text-muted-foreground/50 focus:border-primary"
          />
          <NameFieldHint hint={nameField.hint} />
        </div>
        <div className="mt-3" data-testid="welcome-pronouns" data-identity-pronouns>
          <PronounEditor
            value={draftPronouns}
            onChange={(v) => {
              pickedRef.current = true;
              setDraftPronouns(v);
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
          className="mt-4 h-[56px] w-full rounded-[14px] bg-primary font-display text-lg font-bold uppercase tracking-[0.15em] text-white transition hover:brightness-110 disabled:opacity-40"
        >
          {props.saving ? <BusyLabel>Saving…</BusyLabel> : "Hype me"}
        </button>
      </form>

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

      {/* The legal pages are reachable from every page (launch Phase 14). */}
      <LegalLinks className="mt-10 text-xs text-muted-foreground [&_a]:scroll-mb-28" />
    </div>
  );
}
