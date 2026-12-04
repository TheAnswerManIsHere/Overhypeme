/**
 * @purpose The identity sheet (#719): the one place a visitor is asked for their name and pronouns, mounted once at route level; it opens and closes on the identity module's decision, pre-fills whatever half is known, suggests pronouns from the name in the browser only, and closes without saving on its × or Escape, which on a creation route also cancels the creation (#1557).
 * @subsystem public-site
 */
import { useState, useRef, useEffect } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { useUpdateMyProfile } from "@workspace/api-client-react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { Link, useLocation } from "wouter";
import { usePersonName } from "@/hooks/use-person-name";
import { dismissIdentitySheet, useIdentityGate } from "@/hooks/use-identity-gate";
import { creationRouteFactPath } from "@/lib/identity";
import { inferPronounsFromName } from "@/lib/infer-pronouns";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { DEFAULT_PRONOUNS, isCustomPronouns, parseCustom } from "@/lib/pronouns";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { teaserFor } from "@/components/welcomeTeaser";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { trackPersonaliseOnce } from "@/lib/analytics";

/** Pronouns are saved only once the visitor can see them: a suggestion shown, or their own pick. Never the fallback. */
function canSave(draftPronouns: string): boolean {
  if (!draftPronouns.trim()) return false;
  if (!isCustomPronouns(draftPronouns)) return true;
  const p = parseCustom(draftPronouns);
  if (!p) return false;
  return !!(p.subj.trim() && p.obj.trim() && p.poss.trim() && p.possPro.trim() && p.refl.trim());
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** The controls a keyboard can reach inside `root`, in tab order, visible ones only. */
function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
}

function FlameMark() {
  return (
    <svg width="13" height="16" viewBox="0 0 16 20" fill="none">
      <path d="M8 1c1 4 5 5 5 10s-2.5 8-5 8-5-3-5-8c0-4 2-5 3-7 0 2 1 3 2 3z" fill="currentColor" />
    </svg>
  );
}

export function WelcomeModal() {
  const person = usePersonName();
  const { setName, setPronouns } = person;
  const { shouldAsk } = useIdentityGate();
  const [location, setLocation] = useLocation();
  const { isAuthenticated, refreshUser, user } = useAuth();
  // What the sheet starts from. Signed in, each half the ACCOUNT already holds
  // wins over this browser's copy, so completing a missing name never offers
  // (and then saves) this device's pronouns over the account's own choice;
  // the browser copy only supplies a candidate for a half the account lacks
  // (identity-flow Phase 2, "the account wins").
  const account = isAuthenticated ? (user as { displayName?: string | null; pronouns?: string | null } | null) : null;
  const accountName = account?.displayName?.trim() || "";
  const accountPronouns = account?.pronouns?.trim() || "";
  const name = accountName || person.name;
  const pronouns = accountPronouns || person.pronouns;
  const pronounsSupplied = !!accountPronouns || person.pronounsSupplied;
  const updateProfile = useUpdateMyProfile();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const [open, setOpen] = useState(false);
  const [draftName, setDraftName] = useState(name || "");
  const [draftPronouns, setDraftPronouns] = useState(pronouns);
  const [pronounsExpanded, setPronounsExpanded] = useState(false);
  const userChosenRef = useRef(false);
  const nameTouchedRef = useRef(false);
  // The provider's latest values, so a sheet that opens after a delay, or is
  // already open, starts from what is stored now rather than from the render
  // that scheduled it (another tab can change either half meanwhile).
  const latestRef = useRef({ name, pronouns, pronounsSupplied });
  latestRef.current = { name, pronouns, pronounsSupplied };
  // One root per responsive layout; only the visible one takes focus.
  const mobileRootRef  = useRef<HTMLDivElement>(null);
  const desktopRootRef = useRef<HTMLDivElement>(null);
  // The half that was already known when the sheet opened; only the rest is asked.
  const [knownName, setKnownName] = useState(false);

  // Open shortly after the decision turns true; close as soon as it turns
  // false, whatever made it false (another tab's save, a suppressed page).
  useEffect(() => {
    if (!shouldAsk) {
      setOpen(false);
      return;
    }
    if (open) return;
    const t = setTimeout(() => {
      const { name, pronouns, pronounsSupplied } = latestRef.current;
      setKnownName(!!name.trim());
      setDraftName(name || "");
      nameTouchedRef.current = false;
      userChosenRef.current = pronounsSupplied;
      setDraftPronouns(pronounsSupplied ? pronouns : (inferPronounsFromName(name) ?? ""));
      // Always shown, so whatever is saved is a value the visitor saw.
      setPronounsExpanded(true);
      setOpen(true);
    }, 600);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldAsk]);

  // While open, a half another tab stores fills any field the visitor has not
  // touched here, so saving never writes this sheet's stale draft over it.
  useEffect(() => {
    if (!open) return;
    if (name.trim() && !nameTouchedRef.current) {
      setKnownName(true);
      setDraftName(name);
      if (!userChosenRef.current) setDraftPronouns(inferPronounsFromName(name) ?? "");
    }
    if (pronounsSupplied && !userChosenRef.current) {
      userChosenRef.current = true;
      setDraftPronouns(pronouns);
    }
  }, [open, name, pronouns, pronounsSupplied]);

  // When the sheet closes, focus goes back to where it was when it opened (Issue #1596).
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (previous && previous !== document.body && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [open]);

  // The sheet holds focus while open: focus moves into the visible layout when it opens
  // (the name field, or the pronoun choices when the name is known) and Tab
  // and Shift+Tab stay inside it until it closes (#723).
  useEffect(() => {
    if (!open) return;
    const visibleRoot = () =>
      [mobileRootRef.current, desktopRootRef.current].find((el) => el && el.getClientRects().length > 0) ?? null;
    const t = setTimeout(() => {
      const root = visibleRoot();
      const target = knownName
        ? root?.querySelector<HTMLElement>("[data-identity-pronouns] button")
        : root?.querySelector<HTMLElement>('[data-testid="identity-name-input"]');
      target?.focus();
    }, 100);
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        dismissRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const root = visibleRoot();
      if (!root) return;
      const focusable = focusableIn(root);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!root.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, knownName]);

  /**
   * The close (#1557): nothing typed is saved, and this tab browses with the
   * fallback identity. On a creation route the creation is cancelled and the
   * visitor returns to the fact page (Q18), which the close no longer asks on.
   */
  function handleDismiss() {
    if (saving) return;
    dismissIdentitySheet();
    setOpen(false);
    const factPage = creationRouteFactPath(location);
    if (factPage) setLocation(factPage);
  }
  const dismissRef = useRef(handleDismiss);
  dismissRef.current = handleDismiss;

  function handleNameValue(val: string) {
    nameTouchedRef.current = true;
    setDraftName(val);
    // Suggest pronouns from the name, locally, until the visitor picks; no
    // confident suggestion leaves the choice open rather than defaulting.
    if (!userChosenRef.current) setDraftPronouns(inferPronounsFromName(val) ?? "");
  }

  function handlePronounsChange(val: string) {
    userChosenRef.current = true;
    setDraftPronouns(val);
  }

  async function handleSave() {
    if (!canSave(draftPronouns) || saving) return;
    const finalName = draftName.trim();
    if (!finalName) return; // disabled state should prevent this, but be defensive
    if (!isAuthenticated) {
      setName(finalName);
      setPronouns(draftPronouns);
      trackPersonaliseOnce();
      setOpen(false);
      return;
    }
    // A set-up account missing its name or pronouns (identity-flow Phase 2):
    // the answer saves to the ACCOUNT through the validated profile write,
    // then the account is re-read; the account mirror publishes the result to
    // this browser. A write that fails or is refused, or a re-read that does
    // not land, keeps what was typed, says so, and offers Save again.
    setSaving(true);
    setSaveError("");
    try {
      await updateProfile.mutateAsync({ data: { displayName: finalName, pronouns: draftPronouns } });
      if (!(await refreshUser())) {
        setSaveError("Saved, but we couldn't confirm it yet. Try again.");
        return;
      }
      trackPersonaliseOnce();
      setOpen(false);
    } catch (err: unknown) {
      const e = err as { data?: { error?: string }; response?: { data?: { error?: string } }; message?: string };
      setSaveError(e?.data?.error ?? e?.response?.data?.error ?? "That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && canSave(draftPronouns) && draftName.trim() && !nameField.tooLong) void handleSave();
  }

  const prefersReducedMotion = useReducedMotion();
  // The shared name rule, applied as the name is typed (identity-flow Phase 2).
  const nameField = useNameField(draftName, handleNameValue);

  if (!open) return null;

  const saveEnabled = canSave(draftPronouns) && draftName.trim().length > 0 && !nameField.tooLong && !saving;
  const teaser = teaserFor(draftName);
  const displayName = teaser.name;

  const nameForm = (
    <>
      <h2 className="font-display font-bold text-2xl md:text-[36px] uppercase tracking-tight leading-tight mb-1 md:mb-2">
        {knownName
          ? <>Pick <span className="text-primary">your</span> pronouns</>
          : <>What's <span className="text-primary">your</span> name?</>}
      </h2>
      <p className="text-[13px] md:text-[15px] text-muted-foreground mb-5 md:mb-7 leading-relaxed">
        {knownName
          ? "One more thing, so every fact reads right about you."
          : "Type your name and every fact in the database becomes about you."}
      </p>

      <div className="relative mb-3">
        <input
          type="text"
          {...nameField.inputProps}
          onKeyDown={handleKeyDown}
          placeholder="Full name"
          data-testid="identity-name-input"
          autoComplete="name"
          className="w-full h-[52px] md:h-[56px] px-4 bg-secondary border border-border rounded-[14px] text-[17px] md:text-[18px] font-medium text-foreground outline-none focus:border-primary transition-colors placeholder:text-muted-foreground/50"
        />
        <NameFieldHint hint={nameField.hint} />
      </div>

      <button
        type="button"
        onClick={() => setPronounsExpanded(v => !v)}
        className="flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground transition-colors mb-3 font-medium"
      >
        {pronounsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        Customize pronouns
      </button>

      <AnimatePresence>
        {/* Never hidden while nothing is chosen, so a disabled Save always has its reason in view. */}
        {(pronounsExpanded || !draftPronouns) && (
          <motion.div
            data-identity-pronouns
            initial={{ height: prefersReducedMotion ? "auto" : 0, opacity: prefersReducedMotion ? 1 : 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: prefersReducedMotion ? "auto" : 0, opacity: prefersReducedMotion ? 1 : 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
            className="overflow-hidden mb-3"
          >
            <PronounEditor value={draftPronouns} onChange={handlePronounsChange} />
          </motion.div>
        )}
      </AnimatePresence>

      {saveError && (
        <p role="alert" data-testid="identity-save-error" className="mb-2 text-sm text-destructive">
          {saveError}
        </p>
      )}
      <button
        onClick={() => void handleSave()}
        disabled={!saveEnabled}
        data-testid="identity-save"
        className="w-full h-[52px] md:h-[56px] bg-primary text-white rounded-[14px] font-display font-bold text-[15px] uppercase tracking-[0.12em] flex items-center justify-center gap-2 hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        <FlameMark /> Hype me
      </button>

      {/* A returning visitor whose browser forgot them (cleared cache, a new
          device) meets this sheet first, and it covers the navbar's Sign in;
          /login is a suppressed path, so the sheet closes there, and a
          complete account is never asked again on return. */}
      {!isAuthenticated && (
        <p className="mt-4 text-center text-[13px] md:text-[14px] text-muted-foreground">
          Already have an account?{" "}
          <Link
            href={`/login?from=${encodeURIComponent(window.location.pathname + window.location.search)}`}
            data-testid="identity-sign-in"
            className="font-semibold text-primary hover:underline"
          >
            Sign in
          </Link>
        </p>
      )}
    </>
  );

  const billboard = (
    <>
      <div className="flex items-center gap-2 mb-3 text-[11px] font-bold tracking-[0.18em] text-muted-foreground uppercase font-display">
        <span className="w-5 h-px bg-muted-foreground/40" />
        ABOUT {displayName.toUpperCase()}
        <span className="w-5 h-px bg-muted-foreground/40" />
      </div>
      <h1 className="font-display font-bold text-4xl md:text-[88px] uppercase tracking-tight leading-[1.0] md:leading-[0.95] text-foreground" style={{ textWrap: "pretty" } as React.CSSProperties}>
        <HighlightedFactText template={teaser.template} name={displayName} pronouns={draftPronouns || DEFAULT_PRONOUNS} />
      </h1>
    </>
  );

  const closeButton = (
    <button
      type="button"
      onClick={handleDismiss}
      aria-label="Close"
      data-testid="identity-close"
      className="absolute top-3 right-3 z-20 flex items-center justify-center w-10 h-10 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
    >
      <X className="w-5 h-5" />
    </button>
  );

  return (
    <>
      {/* ── Mobile: bottom sheet ───────────────────────────── */}
      {/* The sheet scrolls when taller than the
          screen (short phones, the keyboard up, custom pronouns open); the
          inner min-h-full wrapper keeps it bottom-anchored when it fits, and
          the backdrop is fixed so it never scrolls away. */}
      <div ref={mobileRootRef} role="dialog" aria-modal="true" aria-label="Your name and pronouns" className="md:hidden fixed inset-0 z-[100] overflow-y-auto overscroll-contain" data-testid="identity-sheet">
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm" />

        <div className="relative min-h-full flex flex-col justify-end">
        <div className="relative z-10 px-6 pb-0" style={{ paddingTop: "max(env(safe-area-inset-top, 0px), 2rem)" }}>
          {billboard}
        </div>

        <motion.div
          initial={prefersReducedMotion ? false : { y: "100%" }}
          animate={prefersReducedMotion ? {} : { y: 0 }}
          exit={prefersReducedMotion ? {} : { y: "100%" }}
          transition={prefersReducedMotion ? { duration: 0 } : { type: "spring", damping: 30, stiffness: 300 }}
          className="relative z-10 w-full bg-card rounded-t-[24px] shadow-[0_-20px_40px_rgba(0,0,0,0.5)] mt-6"
        >
          {closeButton}
          <div className="flex justify-center pt-3">
            <div className="w-9 h-1 rounded-full bg-border" />
          </div>
          <div className="px-6 pt-4">
            <h2 className="font-display font-bold text-2xl uppercase tracking-tight leading-tight mb-1">Your turn.</h2>
            {!knownName && <p className="text-[13px] text-muted-foreground mb-5">Add your name. Every fact becomes about you.</p>}
            {nameForm}
            <div style={{ paddingBottom: "max(env(safe-area-inset-bottom, 0px), 2rem)" }} />
          </div>
        </motion.div>
        </div>
      </div>

      {/* ── Desktop: two-column overlay ────────────────────── */}
      <div ref={desktopRootRef} role="dialog" aria-modal="true" aria-label="Your name and pronouns" className="hidden md:block fixed inset-0 z-[100] overflow-y-auto overscroll-contain" data-testid="identity-sheet">
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" />

        <div className="relative min-h-full flex p-6">
        <div className="relative z-10 w-full m-auto max-w-[1100px] grid grid-cols-[1.4fr_1fr] shadow-[0_40px_100px_rgba(0,0,0,0.7)] rounded-[28px] overflow-hidden">
          {closeButton}
          {/* Billboard L */}
          <div className="bg-background px-20 py-24 flex flex-col justify-center">
            {billboard}
          </div>

          {/* Sign-up card R */}
          <div className="bg-secondary border-l border-border px-16 py-24 flex flex-col justify-center">
            <div className="text-[12px] font-bold tracking-[0.22em] text-primary uppercase font-display mb-3">Your turn</div>
            {nameForm}
          </div>
        </div>
        </div>
      </div>
    </>
  );
}
