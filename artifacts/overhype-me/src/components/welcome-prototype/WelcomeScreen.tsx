/**
 * @purpose The welcome screen, a prototype (Issue #1731; plan docs/plans/PLAN_WELCOME_SCREEN.md): what a first-time visitor with no name meets in place of the Facts page — one welcome line, the live #1 G.O.A.T fact large with its hero picture, the name field with pronouns that pick themselves (he/him when the name gives no clue), "Hype me", the #2 and #3 facts as text and a count of the rest, all rewriting as the visitor types; "Just look around" skips it. Nothing is stored until "Hype me".
 * @subsystem public-site
 */
import { useRef, useState } from "react";
import { Link } from "wouter";
import { useListFacts, getListFactsQueryKey } from "@workspace/api-client-react";
import { usePersonName } from "@/hooks/use-person-name";
import { dismissIdentitySheet } from "@/hooks/use-identity-gate";
import { useHeroPictures } from "@/components/facts/hero/heroPictures";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { FALLBACK_NAME } from "@/lib/identity";
import { trackPersonaliseOnce } from "@/lib/analytics";
import { LegalLinks } from "@/components/legal/LegalLinks";
import { loginHrefHere } from "@/lib/safe-return-to";
import { pronounsReady, suggestPronouns } from "./welcomeIdentity";

/** David's two lines (Q26: 1 and 3), one picked per visit. */
export const WELCOME_LINES = [
  "Absurd facts, starring you. Type your name and watch.",
  "A database of impossible facts. All of them are about you. Go on, type your name.",
] as const;

const TOP_QUERY = { sort: "top", limit: 3 } as const;

export function WelcomeScreen() {
  const { setName, setPronouns } = usePersonName();
  const [line] = useState(() => WELCOME_LINES[Math.floor(Math.random() * WELCOME_LINES.length)]!);
  const [draftName, setDraftName] = useState("");
  const [draftPronouns, setDraftPronouns] = useState(suggestPronouns(""));
  // Once the visitor picks pronouns themselves, typing never changes them.
  const pickedRef = useRef(false);

  const facts = useListFacts(TOP_QUERY, { query: { queryKey: getListFactsQueryKey(TOP_QUERY), staleTime: 60_000 } });
  const [lead, ...rest] = facts.data?.facts ?? [];
  const pictures = useHeroPictures(lead ? [lead.id] : []);
  const picture = lead ? pictures.get(lead.id)?.imageUrl ?? null : null;
  const more = Math.max(0, (facts.data?.total ?? 0) - 3);

  const nameField = useNameField(draftName, (val) => {
    setDraftName(val);
    if (!pickedRef.current) setDraftPronouns(suggestPronouns(val));
  });

  const typed = draftName.trim();
  const shownName = typed || FALLBACK_NAME;
  const canHype = !!typed && !nameField.tooLong && pronounsReady(draftPronouns);

  function hypeMe() {
    if (!canHype) return;
    setName(typed);
    setPronouns(draftPronouns);
    trackPersonaliseOnce();
  }

  const fact = (template: string) => (
    <HighlightedFactText template={template} name={shownName} pronouns={draftPronouns} nameIsFallback={!typed} />
  );

  return (
    <main className="min-h-[100svh] bg-background text-foreground" data-testid="welcome-screen">
      <div className="mx-auto flex max-w-[560px] flex-col px-5 pb-40 pt-4 md:pt-8">
        <header className="flex items-center justify-between">
          <img src={`${import.meta.env.BASE_URL}images/logo.svg`} alt="Overhype.me" className="h-7 w-auto" />
          <Link href={loginHrefHere()} className="text-sm font-semibold text-primary hover:underline" data-testid="welcome-sign-in">
            Sign in
          </Link>
        </header>

        <p className="mt-6 text-[17px] leading-snug text-muted-foreground md:text-lg" data-testid="welcome-line">{line}</p>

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
            hypeMe();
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
              data-testid="welcome-name-input"
              className="h-[56px] w-full rounded-[14px] border border-border bg-secondary px-4 text-[18px] font-medium text-foreground transition-colors placeholder:text-muted-foreground/50 focus:border-primary"
            />
            <NameFieldHint hint={nameField.hint} />
          </div>
          <div className="mt-3" data-testid="welcome-pronouns">
            <PronounEditor
              value={draftPronouns}
              onChange={(v) => {
                pickedRef.current = true;
                setDraftPronouns(v);
              }}
            />
          </div>
          <button
            type="submit"
            disabled={!canHype}
            data-testid="welcome-hype-me"
            className="mt-4 h-[56px] w-full rounded-[14px] bg-primary font-display text-lg font-bold uppercase tracking-[0.15em] text-white transition hover:brightness-110 disabled:opacity-40"
          >
            Hype me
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
          onClick={dismissIdentitySheet}
          className="mt-8 self-center text-sm font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          data-testid="welcome-look-around"
        >
          Just look around
        </button>

        {/* The legal pages are reachable from every page (launch Phase 14). */}
        <LegalLinks className="mt-10 text-xs text-muted-foreground [&_a]:scroll-mb-28" />
      </div>
    </main>
  );
}
