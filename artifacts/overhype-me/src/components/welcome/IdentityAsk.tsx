/**
 * @purpose The one place a visitor is asked for their name and pronouns (#719, Issue #1731; plan docs/plans/PLAN_WELCOME_SCREEN_HARDENING.md), mounted once in the already-loaded shell. On the front door it is the welcome screen, a page of its own; on any other page it is a dialog over the page; while a nameless visitor's sign-in check runs on the front door it says the site is loading. Which applies is the identity module's decision. One panel and one draft last the whole ask, so a change from one form to the other, another tab's save or a retried sign-in check loses nothing typed.
 * @subsystem public-site
 */
import { ScreenFoot, type Foot } from "@/components/layout/StaysInView";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { useUpdateMyProfile } from "@workspace/api-client-react";
import { useLocation } from "wouter";
import { usePersonName } from "@/hooks/use-person-name";
import { dismissIdentitySheet, useAskSurface } from "@/hooks/use-identity-gate";
import { creationRouteFactPath, suppliedIdentity, type AskSurface } from "@/lib/identity";
import { loginHrefHere } from "@/lib/safe-return-to";
import { trackPersonaliseOnce } from "@/lib/analytics";
import { containTab, returnFocus } from "@/lib/dialogFocus";
import { failureCopy } from "@/lib/failure-copy";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { ASK_IDS, FRONT_DOOR_IDS, WelcomePanel } from "./WelcomePanel";
import { useIdentityDraft } from "./identityDraft";
import { Scroller } from "@/components/ui/Scroller";

/** The ordinary ask opens this long after it is due, so a decision that settles at once never flashes it. */
const ASK_DELAY_MS = 600;
/** A sign-in check quicker than this shows nothing, so an ordinary visit never flashes the loading screen. */
const LOADING_DELAY_MS = 500;

type Kind = Exclude<AskSurface, "wait">;

export function IdentityAsk() {
  const [opened, setOpened] = useState(false);
  // Answered or closed here, until the decision itself turns false.
  const [done, setDone] = useState(false);
  const due = useAskSurface(opened && !done);

  // The ordinary ask opens after a moment, unless an ask is open already: the
  // front door's screen becomes it at once when only pronouns are left to give.
  useEffect(() => {
    if (due === null || due === "wait") {
      setOpened(false);
      setDone(false);
      return;
    }
    if (due === "page") {
      setOpened(true);
      return;
    }
    const t = setTimeout(() => setOpened(true), ASK_DELAY_MS);
    return () => clearTimeout(t);
  }, [due]);

  if (due === "wait") return <LoadingScreen />;
  if (due === null || done || (due === "dialog" && !opened)) return null;
  return <OpenAsk kind={due} onDone={() => setDone(true)} />;
}

/** The logo and "Loading…", once a sign-in check has taken more than a moment. */
function LoadingScreen() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), LOADING_DELAY_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="flex min-h-[100svh] flex-col items-center justify-center gap-5 bg-background text-foreground" data-testid="welcome-wait" aria-busy="true">
      {late && <img src={`${import.meta.env.BASE_URL}images/logo.svg`} alt="Overhype.me" className="h-9 w-auto" />}
      <p role="status" className="text-sm text-muted-foreground">{late && <BusyLabel>Loading…</BusyLabel>}</p>
    </div>
  );
}

/** One ask, from opening to closing, whichever way it is presented. */
function OpenAsk({ kind, onDone }: { kind: Kind; onDone: () => void }) {
  const person = usePersonName();
  const { isAuthenticated, refreshUser, user } = useAuth();
  const [location, setLocation] = useLocation();
  const updateProfile = useUpdateMyProfile();
  const account = isAuthenticated ? (user as { displayName?: string | null; pronouns?: string | null } | null) : null;
  const supplied = suppliedIdentity(account, person);
  const draft = useIdentityDraft(supplied);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLElement>(null);
  const dialog = kind === "dialog";
  const [foot, setFoot] = useState<Foot>(null);

  // Once the ordinary ask has shown a name nobody typed here, only the
  // pronouns are being asked for, and it keeps saying so.
  const pronounsOnly = useRef(false);
  if (dialog && supplied.name && !draft.nameTouched) pronounsOnly.current = true;

  // The front door scrolls with the window and the dialog by itself: changing
  // from one to the other keeps the visitor's place, and the page now behind
  // the dialog starts at its top.
  const wasPage = useRef(kind === "page");
  useLayoutEffect(() => {
    if (!dialog || !wasPage.current) return;
    wasPage.current = false;
    const y = window.scrollY;
    if (scrollRef.current) scrollRef.current.scrollTop = y;
    toTop();
  }, [dialog]);

  // When the dialog closes, focus goes back to where it was when it opened, or
  // to the page's content when it opened by itself (Issue #1596).
  useEffect(() => {
    if (!dialog) return;
    const active = document.activeElement;
    const previous = active instanceof HTMLElement && !rootRef.current?.contains(active) ? active : null;
    const openedOn = window.location.pathname;
    return () => returnFocus(previous, openedOn);
  }, [dialog]);

  function dismiss() {
    if (saving) return;
    dismissIdentitySheet();
    onDone();
    if (!dialog) {
      toTop();
      return;
    }
    // On a creation route the creation is cancelled and the visitor returns to
    // the fact page (Q18), which the close no longer asks on.
    const factPage = creationRouteFactPath(location);
    if (factPage) setLocation(factPage);
  }
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  // The dialog holds focus while open (#723). Focus is placed once, when it
  // opens, and never taken from a field already in use.
  useEffect(() => {
    if (!dialog) return;
    const root = rootRef.current;
    if (!root) return;
    const inside = () => root.contains(document.activeElement);
    const place = () => {
      const target = pronounsOnly.current
        ? root.querySelector<HTMLElement>("[data-identity-pronouns] button")
        : root.querySelector<HTMLElement>(`[data-testid="${ASK_IDS.name}"]`);
      target?.focus();
    };
    const t = setTimeout(() => { if (!inside()) place(); }, 100);
    // A page that mounts under the dialog after it opened (a lazy route's
    // autofocused field) must not take focus out of it (#1738).
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof Node && !root.contains(e.target)) place();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dismissRef.current();
        return;
      }
      containTab(e, root);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(t);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [dialog]);

  function finish() {
    trackPersonaliseOnce();
    onDone();
    if (!dialog) toTop();
  }

  async function save() {
    // The panel offers it only once the name and pronouns can be saved.
    const name = draft.name.trim();
    if (!isAuthenticated) {
      person.setName(name);
      person.setPronouns(draft.pronouns);
      finish();
      return;
    }
    // A set-up account missing its name or pronouns (identity-flow Phase 2):
    // the answer saves to the ACCOUNT through the validated profile write, then
    // the account is re-read; the account mirror publishes the result to this
    // browser. A write that fails or is refused, or a re-read that does not
    // land, keeps what was typed, says so, and offers Save again.
    setSaving(true);
    setSaveError("");
    try {
      await updateProfile.mutateAsync({ data: { displayName: name, pronouns: draft.pronouns } });
      if (!(await refreshUser())) {
        setSaveError("Saved, but we couldn't confirm it yet. Try again.");
        return;
      }
      finish();
    } catch (err: unknown) {
      setSaveError(failureCopy(err, { fallback: "That didn't save. Try again." }));
    } finally {
      setSaving(false);
    }
  }

  // One element, whichever way it is presented, so the panel inside it is never
  // re-created: the front door's page landmark, or the dialog over a page.
  return (
    <div
      ref={rootRef}
      {...(dialog
        ? { role: "dialog", "aria-modal": true, "aria-label": "Your name and pronouns" }
        : { role: "main", id: "main-content" })}
      className={dialog
        ? "fixed inset-0 z-[100] flex flex-col bg-background text-foreground"
        : "min-h-[100svh] bg-background text-foreground"}
    >
      {/* Over a page it scrolls in itself; as the front door it is the page, and the page scrolls. */}
      <Scroller axis="y" ref={scrollRef} frame={dialog ? "min-h-0 flex-1" : undefined} className={dialog ? "overscroll-contain" : "overflow-visible"}>
      <WelcomePanel
        ids={dialog ? ASK_IDS : FRONT_DOOR_IDS}
        draft={draft}
        heading={pronounsOnly.current ? <>Pick <span className="text-primary">your</span> pronouns</> : undefined}
        onSave={() => void save()}
        saving={saving}
        error={saveError}
        onSkip={dismiss}
        signInHref={isAuthenticated ? null : loginHrefHere()}
        ownPage={!dialog}
        foot={foot}
      />
      </Scroller>
      <ScreenFoot footRef={setFoot} page={!dialog} className="max-w-[560px] px-5" />
    </div>
  );
}

/** The page opens at its top, whichever way the visitor leaves the front door. */
function toTop() {
  window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
}
