/**
 * @purpose The identity sheet (#719): the one place a visitor is asked for their name and pronouns, mounted once at route level; it opens and closes on the identity module's decision, pre-fills whatever half is known, suggests pronouns from the name in the browser only, and closes without saving on its × or Escape, which on a creation route also cancels the creation (#1557).
 * @subsystem public-site
 */
import { useState, useRef, useEffect } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { useUpdateMyProfile } from "@workspace/api-client-react";
import { useLocation } from "wouter";
import { usePersonName } from "@/hooks/use-person-name";
import { clearIdentityRequest, dismissIdentitySheet, useIdentityGate, useIdentityRequest } from "@/hooks/use-identity-gate";
import { creationRouteFactPath } from "@/lib/identity";
import { inferPronounsFromName } from "@/lib/infer-pronouns";
import { isCustomPronouns, parseCustom } from "@/lib/pronouns";
import { trackPersonaliseOnce } from "@/lib/analytics";
import { containTab, returnFocus } from "@/lib/dialogFocus";
import { ASK_IDS, WelcomePanel } from "@/components/welcome-prototype/WelcomePanel";
import { failureCopy } from "@/lib/failure-copy";

/** Pronouns are saved only once the visitor can see them: a suggestion shown, or their own pick. Never the fallback. */
function canSave(draftPronouns: string): boolean {
  if (!draftPronouns.trim()) return false;
  if (!isCustomPronouns(draftPronouns)) return true;
  const p = parseCustom(draftPronouns);
  if (!p) return false;
  return !!(p.subj.trim() && p.obj.trim() && p.poss.trim() && p.possPro.trim() && p.refl.trim());
}

export function WelcomeModal() {
  const person = usePersonName();
  const { setName, setPronouns } = person;
  const { shouldAsk } = useIdentityGate();
  // A nameless "Make your own" asks explicitly (Issue #1731, version 2).
  const request = useIdentityRequest();
  const wanted = shouldAsk || request !== null;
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
  // Pronouns are chosen: stored already, or picked here. Touched means picked here.
  const userChosenRef = useRef(false);
  const nameTouchedRef = useRef(false);
  const pronounsTouchedRef = useRef(false);
  // The provider's latest values, so a sheet that opens after a delay, or is
  // already open, starts from what is stored now rather than from the render
  // that scheduled it (another tab can change either half meanwhile).
  const latestRef = useRef({ name, pronouns, pronounsSupplied });
  latestRef.current = { name, pronouns, pronounsSupplied };
  const rootRef = useRef<HTMLDivElement>(null);
  // The half that was already known when the sheet opened; only the rest is asked.
  const [knownName, setKnownName] = useState(false);

  // Open shortly after the decision turns true; close as soon as it turns
  // false, whatever made it false (another tab's save, a suppressed page).
  useEffect(() => {
    if (!wanted) {
      setOpen(false);
      return;
    }
    if (open) return;
    const t = setTimeout(() => {
      const { name, pronouns, pronounsSupplied } = latestRef.current;
      // An explicit ask never offers a friend's name from a link as the visitor's own.
      const startName = request && !person.nameIsOwn && !isAuthenticated ? "" : name;
      setKnownName(!request && !!startName.trim());
      setDraftName(startName || "");
      nameTouchedRef.current = false;
      pronounsTouchedRef.current = false;
      userChosenRef.current = pronounsSupplied && !!startName;
      setDraftPronouns(userChosenRef.current ? pronouns : (inferPronounsFromName(startName) ?? ""));
      setOpen(true);
    }, request ? 0 : 600);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  // While open, any field the visitor has not touched here follows another tab,
  // a half it stores and a half it removes (#726) alike, so saving never writes
  // this sheet's stale draft over either.
  // The panel takes its starting values when it mounts, so a change here remounts it.
  const [panelKey, setPanelKey] = useState(0);
  useEffect(() => {
    if (!open) return;
    let changed = false;
    // Only a value that differs from what the panel shows redraws it.
    if (name.trim() && !nameTouchedRef.current && !(request && !person.nameIsOwn) && name !== draftName) {
      setKnownName(true);
      setDraftName(name);
      if (!userChosenRef.current) setDraftPronouns(inferPronounsFromName(name) ?? "");
      changed = true;
    }
    if (!name.trim() && !nameTouchedRef.current && draftName) {
      setKnownName(false);
      setDraftName("");
      changed = true;
    }
    if (!pronounsSupplied && userChosenRef.current && !pronounsTouchedRef.current) {
      userChosenRef.current = false;
      setDraftPronouns("");
      changed = true;
    }
    if (pronounsSupplied && !userChosenRef.current && name.trim() && pronouns !== draftPronouns) {
      userChosenRef.current = true;
      setDraftPronouns(pronouns);
      changed = true;
    }
    if (changed) setPanelKey((k) => k + 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, name, pronouns, pronounsSupplied]);

  // When the sheet closes, focus goes back to where it was when it opened, or to the page's content when it opened by itself (Issue #1596).
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const openedOn = window.location.pathname;
    return () => {
      returnFocus(previous, openedOn);
    };
  }, [open]);

  // The sheet holds focus while open: focus moves into the visible layout when it opens
  // (the name field, or the pronoun choices when the name is known) and Tab
  // and Shift+Tab stay inside it until it closes (#723).
  useEffect(() => {
    if (!open) return;
    const visibleRoot = () => rootRef.current;
    const focusStart = () => {
      const root = visibleRoot();
      const target = knownName
        ? root?.querySelector<HTMLElement>("[data-identity-pronouns] button")
        : root?.querySelector<HTMLElement>('[data-testid="identity-name-input"]');
      target?.focus();
    };
    const t = setTimeout(focusStart, 100);
    // A page that mounts under the sheet after it opened (a lazy route's
    // autofocused field) must not take focus out of it (#1738).
    function onFocusIn(e: FocusEvent) {
      const root = visibleRoot();
      if (root && e.target instanceof Node && !root.contains(e.target)) focusStart();
    }
    document.addEventListener("focusin", onFocusIn);
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        dismissRef.current();
        return;
      }
      const root = visibleRoot();
      if (root) containTab(e, root);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(t);
      document.removeEventListener("focusin", onFocusIn);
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
    if (request) {
      // Closing an explicit ask drops it and changes nothing else.
      clearIdentityRequest();
      setOpen(false);
      return;
    }
    dismissIdentitySheet();
    setOpen(false);
    const factPage = creationRouteFactPath(location);
    if (factPage) setLocation(factPage);
  }
  const dismissRef = useRef(handleDismiss);
  dismissRef.current = handleDismiss;

  function finish() {
    setOpen(false);
    if (request) {
      const then = request.then;
      clearIdentityRequest();
      then?.();
    }
  }

  async function handleSave(typedName: string, typedPronouns: string) {
    const draftPronouns = typedPronouns;
    if (!canSave(draftPronouns) || saving) return;
    const finalName = typedName.trim();
    if (!finalName) return; // disabled state should prevent this, but be defensive
    if (!isAuthenticated) {
      setName(finalName);
      setPronouns(draftPronouns);
      trackPersonaliseOnce();
      finish();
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
      finish();
    } catch (err: unknown) {
      setSaveError(failureCopy(err, { fallback: "That didn't save. Try again." }));
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  // The same welcome panel as the front door (Issue #1731, version 2), over the page.
  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Your name and pronouns"
      className="fixed inset-0 z-[100] overflow-y-auto overscroll-contain bg-background text-foreground"
    >
      <WelcomePanel
        key={panelKey}
        ids={ASK_IDS}
        initialName={draftName}
        chosenPronouns={userChosenRef.current ? draftPronouns : undefined}
        heading={knownName ? <>Pick <span className="text-primary">your</span> pronouns</> : undefined}
        onDraft={(v) => {
          nameTouchedRef.current = true;
          setDraftName(v);
        }}
        onPickPronouns={(v) => {
          userChosenRef.current = true;
          pronounsTouchedRef.current = true;
          setDraftPronouns(v);
        }}
        onSave={handleSave}
        saving={saving}
        error={saveError}
        onSkip={handleDismiss}
        signInHref={isAuthenticated ? null : `/login?from=${encodeURIComponent(window.location.pathname + window.location.search)}`}
      />
    </div>
  );
}
