/**
 * @purpose The one onboarding screen every sign-in method reaches once its email is verified (launch Phase 5, plan S8, S22): the display name (draft, the account's own display name, the browser's name, else blank and required; a provider first name never counts — identity-flow Phase 2), pronouns (draft, the account's stored choice, the device's choice for a new account, then the name suggestion, else blank and required), date of birth asked neutrally, with no age stated before it is answered (a submitted date under 18 sends the account, and marks this browser, to the adults-only screen; launch Phase 14, increment 4), agreement to the Terms and acknowledgement of the Privacy Policy as one explicit tick recording the versions shown, one box per mailing list (Issue #1535; names from the shared list copy Profile uses), each starting where the server says (the draft's answer, else the country default), and a Turnstile challenge; progress is saved as a draft so a reload resumes it; an adult then gets the optional profile-photo step, and everyone goes to the safe returnTo.
 * @subsystem accounts-auth
 */
import { assertPhotoMeetsMinimum } from "@/lib/photo-size";
import { HandleField, handleReady, useHandleStatus } from "@/components/creators/HandleField";
import { suggestHandleFor } from "@/components/creators/creatorApi";
import { useEffect, useRef, useState } from "react";
import { useFocusWhenLost } from "@/lib/dialogFocus";
import { Link, useLocation } from "wouter";
import { shownLegalVersions } from "@/lib/legal-versions";
import { ADULTS_ONLY_PATH, isAgeRefusedBrowser, isPastAgeMark, markAgeRefusedBrowser } from "@/lib/age-refusal";
import { useAuth } from "@workspace/replit-auth-web";
import { Camera, Upload, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ScreenFoot, type Foot } from "@/components/layout/StaysInView";
import { Turnstile, type TurnstileHandle } from "@/components/ui/Turnstile";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { uploadUserImage } from "@/lib/image-upload";
import { LimitOffer } from "@/components/upgrade/LimitOffer";
import { RefusedPhotoRetry } from "@/components/upgrade/RefusedPhotoRetry";
import { useRefusedPhoto } from "@/hooks/use-refused-photo";
import { forgetWaitingPhotoHere, noteWaitingPhotoHere, photoWaitsHere } from "@/lib/pricingRoute";
import type { CropView } from "@/lib/photo-crop";
import { PhotoCropEditor } from "@/components/PhotoCropEditor";
import { CHECKING_PHOTO_LABEL, ProfilePhotoRefusedError, chooseProfilePhoto } from "@/lib/profilePhotoChoice";
import { imageTypeOf } from "@/lib/image-types";
import { returnToFromSearch } from "@/lib/safe-return-to";
import { inferPronounsFromName } from "@/lib/infer-pronouns";
import { usePersonName } from "@/hooks/use-person-name";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { track, trackPersonaliseOnce } from "@/lib/analytics";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useReadOnly } from "@/hooks/use-read-only";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { HelpTip } from "@/components/help/HelpTip";
import { emailListCopy } from "@/lib/emailLists";
import { failureCopy, failureOf, readFailure, PHOTO_UPLOAD_FAILED, TRY_AGAIN } from "@/lib/failure-copy";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

type Step = "loading" | "details" | "photo";

/**
 * The draft as saved: a typed handle only (null leaves it out), so an
 * untouched suggestion never becomes a choice. One shape for the opening
 * value and every save, so "nothing changed" compares like with like.
 */
function draftBody(d: { displayName: string; handle: string | null; pronouns: string; dobYear: string; dobMonth: string; dobDay: string; listChoices: ListChoices }): string {
  const { handle, ...rest } = d;
  return JSON.stringify(handle ? { ...rest, handle } : rest);
}

interface OnboardingDraft {
  displayName?: string;
  /** A handle the member typed (launch Phase 6, increment 5); an untouched suggestion is never saved. */
  handle?: string;
  pronouns?: string;
  dobYear?: string;
  dobMonth?: string;
  dobDay?: string;
  listChoices?: ListChoices;
}

/** One answer per mailing list, keyed by the server's topic (Issue #1535). */
type ListChoices = Record<string, boolean>;

interface OnboardingState {
  completed: boolean;
  emailVerified: boolean;
  marketingDefault: boolean;
  /** The mailing lists in the server registry's order, each with where its box starts (the draft's answer, else the default). */
  lists: { topic: string; checked: boolean }[];
  /** The wording these boxes are shown under; sent back at completion, so an answer is recorded against what was shown. */
  listWordingVersion: string;
  accountPronouns: string | null;
  /** The account's own display name; a provider first name never counts as one. */
  displayName: string | null;
  providerFirstName: string | null;
  draft: OnboardingDraft | null;
  /** A date support stored when it corrected a mistyped one; set-up keeps it. Null for everyone else. */
  dateOfBirth: string | null;
}

/** The three form parts of a stored `YYYY-MM-DD` date, without leading zeros. */
export function dobParts(date: string): { dobYear: string; dobMonth: string; dobDay: string } {
  const [y = "", m = "", d = ""] = date.split("-");
  return { dobYear: y, dobMonth: String(Number(m)), dobDay: String(Number(d)) };
}

/**
 * The name the form starts with (identity-flow Phase 2): the saved draft (so a
 * reload resumes an edit), then the account's own display name, then the name
 * this browser already holds, else blank and required. A Google or Apple
 * first name is never an existing display name, so it cannot displace the
 * browser's name.
 */
export function initialDisplayName(
  state: Pick<OnboardingState, "draft" | "displayName">,
  device: { name: string },
): string {
  if (state.draft?.displayName) return state.draft.displayName;
  if (state.displayName) return state.displayName;
  return device.name.trim();
}

/**
 * The pronouns the form starts with (plan S22): the saved draft, then the
 * account's stored choice (shown for confirmation, never assumed), then — for
 * an account with none — the device's own choice, then the name suggestion,
 * else blank and required.
 */
export function initialPronouns(
  state: Pick<OnboardingState, "draft" | "accountPronouns"> & { name: string | null },
  device: { pronouns: string; supplied: boolean },
): string {
  if (state.draft?.pronouns) return state.draft.pronouns;
  if (state.accountPronouns) return state.accountPronouns;
  if (device.supplied && device.pronouns) return device.pronouns;
  return (state.name && inferPronounsFromName(state.name)) || "";
}

/** Whole years from three typed parts, or null until all three make a real date. */
export function ageFromParts(y: string, m: string, d: string, now: Date = new Date()): number | null {
  const [yy, mm, dd] = [Number(y), Number(m), Number(d)];
  if (!y || !m || !d || !Number.isInteger(yy) || !Number.isInteger(mm) || !Number.isInteger(dd)) return null;
  const dt = new Date(Date.UTC(yy, mm - 1, dd));
  if (dt.getUTCFullYear() !== yy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd || yy < 1900 || dt > now) return null;
  let age = now.getUTCFullYear() - yy;
  if (now.getUTCMonth() + 1 < mm || (now.getUTCMonth() + 1 === mm && now.getUTCDate() < dd)) age -= 1;
  return age;
}

export default function Onboard() {
  const readOnly = useReadOnly();
  const [, setLocation] = useLocation();
  const { isAuthenticated, isLoading, refreshUser, user } = useAuth();
  const device = usePersonName();
  const captchaRef = useRef<TurnstileHandle>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Each pick takes a number; a size check that finishes after a newer pick is dropped (PR #2025, round 1).
  const latestPick = useRef(0);

  const [step, setStep] = useState<Step>("loading");
  // Finishing set-up replaces the form with the photo step, so its heading takes focus (Issue #1596).
  const photoHeadingRef = useRef<HTMLHeadingElement>(null);
  useFocusWhenLost(photoHeadingRef, step === "photo");
  const [loadError, setLoadError] = useState("");
  const [foot, setFoot] = useState<Foot>(null);
  const [displayName, setDisplayName] = useState("");
  const nameField = useNameField(displayName, setDisplayName);
  const [pronouns, setPronouns] = useState("");
  const [dobYear, setDobYear] = useState("");
  const [dobMonth, setDobMonth] = useState("");
  const [dobDay, setDobDay] = useState("");
  /** True when support corrected this account's date: shown, not asked. */
  const [dobCorrected, setDobCorrected] = useState(false);
  const [lists, setLists] = useState<string[]>([]);
  const [listChoices, setListChoices] = useState<ListChoices>({});
  const [listWordingVersion, setListWordingVersion] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [legalAgreed, setLegalAgreed] = useState(false);
  // The handle (launch Phase 6, increment 5): suggested from the name and
  // following it until the member types their own; only a handle they typed
  // is sent, so the server assigns the suggestion otherwise and never refuses it.
  const [handle, setHandle] = useState("");
  const [handleEdited, setHandleEdited] = useState(false);
  const handleStatus = useHandleStatus(handle, null, handleEdited);

  // The photo the member picked, framed in the crop editor until they confirm it.
  const [photoSource, setPhotoSource] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState("");
  // The refused upload, for the daily limit's Legendary offer (Phase 17, increment 5).
  const [photoFailure, setPhotoFailure] = useState<unknown>(null);
  // The framed photo was refused by the photo check: the editor offers a different photo instead (#1836).
  const [photoRefused, setPhotoRefused] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  // The upload is done and the photo is being checked before it becomes the profile photo.
  const [photoChecking, setPhotoChecking] = useState(false);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedDraft = useRef("");
  const loaded = useRef(false);

  // Two funnel outcomes arrive here as one-time markers, counted once and then
  // dropped from the address so a reload or a revisit cannot count them again:
  // ?signup=google|apple, a provider-created account (api-server
  // routes/auth.ts), and ?verified=1, an email just verified (VerifyEmail).
  // Counting here rather than on the page that navigated away means the event
  // is sent from a page that stays open.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const signup = params.get("signup");
    const provider = signup === "google" || signup === "apple" ? signup : null;
    const verified = params.get("verified") === "1";
    if (!provider && !verified) return;
    if (provider) track("sign_up", { method: provider });
    if (verified) track("verify");
    params.delete("signup");
    params.delete("verified");
    const qs = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  }, []);

  const returnTo = typeof window === "undefined" ? "/" : returnToFromSearch(window.location.search);

  // Someone in this browser already gave a date under 18: a fresh sign-up
  // here is told the same without being asked again (launch Phase 14, Q3).
  // Decided once the account is known: an account with an adult date on file
  // (corrected by support, or set-up just finished) goes past, so the re-read
  // after Finish does not send it away; the mark stays for everyone else.
  useEffect(() => {
    if (isLoading) return;
    if (isAgeRefusedBrowser() && !isPastAgeMark({ eligibility: user?.eligibility, is18Plus: user?.is18Plus })) {
      setLocation(ADULTS_ONLY_PATH);
    }
  }, [isLoading, user?.eligibility, user?.is18Plus, setLocation]);

  // A photo today's limit refused, with its framing (PLAN_UPGRADE_RETURN.md).
  const held = useRefusedPhoto("onboarding");
  const [framing, setFraming] = useState<CropView | null>(null);
  const framed = useRef<CropView | null>(null);
  const [completedWithPhoto, setCompletedWithPhoto] = useState(false);
  /** The photo whose editor the page opened, not they: if it cannot be shown, it waits for them. */
  const byItself = useRef<File | null>(null);
  useEffect(() => {
    if (!completedWithPhoto || !held.known) return;
    setCompletedWithPhoto(false);
    if (!held.waiting) { finish(); return; }
    byItself.current = held.waiting.file;
    setFraming(held.waiting.framing);
    setPhotoSource(held.waiting.file);
    setStep("photo");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it has been read
  }, [completedWithPhoto, held.known]);

  function finish() {
    setLocation(returnTo);
  }

  // Load what the form starts from: the draft, the account's choice, the
  // list-email default for this visitor's country.
  useEffect(() => {
    if (isLoading || !isAuthenticated || loaded.current) return;
    loaded.current = true;
    (async () => {
      try {
        const res = await fetch(`${BASE_URL}api/auth/onboarding`, { credentials: "include" });
        if (!res.ok) throw new Error("load");
        const state = (await res.json()) as OnboardingState;
        if (state.completed) {
          // Back from the offer beside a photo today's limit refused: the step it was on, if it is still here.
          if (photoWaitsHere()) setCompletedWithPhoto(true);
          else finish();
          return;
        }
        if (!state.emailVerified) {
          setLocation(`/check-email?returnTo=${encodeURIComponent(returnTo)}`);
          return;
        }
        const startName = initialDisplayName(state, { name: device.name });
        const startPronouns = initialPronouns(
          { ...state, name: startName || state.providerFirstName },
          { pronouns: device.pronouns, supplied: device.pronounsSupplied },
        );
        setDisplayName(startName);
        setPronouns(startPronouns);
        // A handle the member typed comes back as theirs, checked again (a
        // draft reserves nothing); with none, the suggestion follows the name.
        const draftHandle = state.draft?.handle;
        if (draftHandle) {
          setHandle(draftHandle);
          setHandleEdited(true);
        }
        const dob = state.dateOfBirth
          ? dobParts(state.dateOfBirth)
          : { dobYear: state.draft?.dobYear ?? "", dobMonth: state.draft?.dobMonth ?? "", dobDay: state.draft?.dobDay ?? "" };
        setDobYear(dob.dobYear);
        setDobMonth(dob.dobMonth);
        setDobDay(dob.dobDay);
        setDobCorrected(!!state.dateOfBirth);
        const startLists: ListChoices = Object.fromEntries(state.lists.map((l) => [l.topic, l.checked]));
        setLists(state.lists.map((l) => l.topic));
        setListChoices(startLists);
        setListWordingVersion(state.listWordingVersion);
        // What the form opens with is already saved, or is the default: no
        // save until the visitor changes something.
        lastSavedDraft.current = draftBody({
          displayName: startName,
          handle: draftHandle ?? null,
          pronouns: startPronouns,
          ...dob,
          listChoices: startLists,
        });
        setStep("details");
      } catch {
        setLoadError("We couldn't load your set-up. Refresh to try again.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, isAuthenticated]);

  // Save progress a moment after each change, so a reload resumes the form.
  useEffect(() => {
    // Not saved while the site is read-only; the form keeps it, and it saves once the pause ends (#1109 D3).
    if (step !== "details" || readOnly) return;
    const body = draftBody({ displayName, handle: handleEdited ? handle : null, pronouns, dobYear, dobMonth, dobDay, listChoices });
    if (body === lastSavedDraft.current) return;
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(async () => {
      try {
        const res = await fetch(`${BASE_URL}api/users/me/onboarding/draft`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body,
        });
        // A draft with a date under 18 is simply not saved and says nothing:
        // only a submitted date is an answer (launch Phase 14, increment 4).
        if (res.ok) lastSavedDraft.current = body;
      } catch {
        // A missed draft save loses nothing the form still holds.
      }
    }, 600);
    return () => {
      if (draftTimer.current) clearTimeout(draftTimer.current);
    };
  }, [step, displayName, handle, handleEdited, pronouns, dobYear, dobMonth, dobDay, listChoices, readOnly]);

  // The suggestion follows the name until the member edits the handle.
  useEffect(() => {
    if (step !== "details" || handleEdited || !displayName.trim()) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      void suggestHandleFor(displayName, ctrl.signal).then((h) => { if (h && !ctrl.signal.aborted) setHandle(h); }).catch(() => undefined);
    }, 500);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [step, displayName, handleEdited]);

  const age = ageFromParts(dobYear, dobMonth, dobDay);
  const canSubmit = !!displayName.trim() && !nameField.tooLong && !!pronouns && age != null && legalAgreed && !!captchaToken && !submitting
    && handleReady(handleStatus);

  async function handleSubmit() {
    if (!canSubmit) return;
    // A pending draft save must not race the completion.
    if (draftTimer.current) clearTimeout(draftTimer.current);
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch(`${BASE_URL}api/users/me/onboarding`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          displayName, pronouns, dobYear, dobMonth, dobDay, listChoices, listWordingVersion, captchaToken,
          legalAcceptance: shownLegalVersions(),
          ...(handleEdited ? { handle } : {}),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { code?: string };
        if (data.code === "UNDER_AGE") {
          // Recorded on the account by the server; this browser is marked too.
          markAgeRefusedBrowser();
          await refreshUser();
          setLocation(ADULTS_ONLY_PATH);
          return;
        }
        setError(failureCopy(failureOf(res.status, data), { fallback: "That didn't go through. Try again." }));
        captchaRef.current?.reset();
        setCaptchaToken("");
        return;
      }
      // The server confirmed the name the account renders with: the funnel's
      // `personalise`, unless this browser already counted one (the name sheet
      // or tag, before signing up).
      trackPersonaliseOnce();
      // The browser copy takes the account's identity from the re-read,
      // through AccountIdentityMirror (identity-flow Phase 2): a re-read that
      // failed, or that sign-out discarded, publishes nothing as confirmed.
      await refreshUser();
      // Every account that completes set-up is 18 or over, so photo uploads
      // are open to it (plan S12).
      setStep("photo");
    } catch (err) {
      setError(failureCopy(err, TRY_AGAIN));
      captchaRef.current?.reset();
      setCaptchaToken("");
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePhotoPicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const mine = ++latestPick.current;
    setPhotoError("");
    if (!imageTypeOf(file).startsWith("image/")) {
      setPhotoError("Please choose an image file.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setPhotoError("Image must be under 15 MB.");
      return;
    }
    // Under the minimum photo size, or a size that cannot be read: refused
    // before the crop editor opens (plan PLAN_MIN_PHOTO_SIZE.md).
    try {
      await assertPhotoMeetsMinimum(file);
    } catch (err) {
      if (latestPick.current === mine) setPhotoError(failureCopy(err, TRY_AGAIN));
      return;
    }
    if (latestPick.current !== mine) return;
    held.forget();
    forgetWaitingPhotoHere();
    setFraming(null);
    // The member frames it in the crop editor; nothing is uploaded until they confirm.
    setPhotoSource(file);
  }

  function clearPhoto() {
    latestPick.current++;
    setPhotoSource(null);
    setPhotoError("");
    setPhotoRefused(false);
  }

  /** "Upload a different photo" after a refusal (#1836): back to the photo step's choices, the reason still shown. */
  function chooseAnotherAfterRefusal() {
    setPhotoSource(null);
    setPhotoRefused(false);
  }

  /** The crop editor could not open the photo, and it is not one the editor makes ready itself. */
  function handlePhotoUndecodable(file: File) {
    setPhotoSource(null);
    setPhotoRefused(false);
    // Opened by the page, not by them: it waits for them again.
    if (byItself.current === file) { byItself.current = null; return; }
    setPhotoError("Could not process that image. Try another one.");
  }

  // The crop editor already produced the framed square JPEG: sent as it is.
  const handleUsePhoto = (cropped: File) => savePhoto(async () => (await uploadUserImage(cropped, { kind: "avatar", preprocess: "none" })).objectPath);

  async function savePhoto(upload: () => Promise<string>) {
    setPhotoError("");
    setPhotoFailure(null);
    setPhotoRefused(false);
    setPhotoUploading(true);
    try {
      const objectPath = await upload();
      held.forget();

      // Task #507: re-tag the new upload as the profile photo, once the
      // AI Image photo check has passed it (plan PLAN_PROFILE_PHOTO_CHECK.md).
      // A refusal keeps the editor open with the server's reason.
      setPhotoChecking(true);
      await chooseProfilePhoto(objectPath, { justUploaded: true });
      finish();
    } catch (err) {
      setPhotoError(failureCopy(err, { fallback: PHOTO_UPLOAD_FAILED }));
      setPhotoRefused(err instanceof ProfilePhotoRefusedError);
      setPhotoFailure(err);
      if (readFailure(err).code === "upload_limit_reached" && photoSource) {
        held.refused(err, photoSource, framed.current);
        noteWaitingPhotoHere();
      }
    } finally {
      setPhotoUploading(false);
      setPhotoChecking(false);
    }
  }

  if (!isLoading && !isAuthenticated) {
    setLocation("/");
    return null;
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <p className="text-destructive text-sm font-medium" role="alert">{loadError}</p>
      </div>
    );
  }

  if (isLoading || step === "loading") {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-muted-foreground flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </div>
      </div>
    );
  }

  if (step === "photo") {
    return (
      <div className="min-h-screen bg-background flex flex-col">
      <div className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-md bg-card border border-border rounded-xl p-8 shadow-lg space-y-6">
          <div className="text-center space-y-2">
            <h1 ref={photoHeadingRef} className="text-3xl font-display uppercase tracking-tight text-foreground">
              Add a real photo of you
            </h1>
            <p className="text-muted-foreground text-sm leading-relaxed">
              We use your face so your AI Images and Overhypes actually look like{" "}
              <span className="text-foreground font-semibold">you</span>. One
              photo, reused everywhere — you can change it any time on your
              profile.
            </p>
          </div>

          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="user"
            className="hidden"
            onChange={handlePhotoPicked}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handlePhotoPicked}
          />

          {photoError && <LimitOffer failure={photoFailure} className="justify-center" />}
          {!photoSource && !photoUploading && (
            <RefusedPhotoRetry photo={held.waiting} className="justify-center" onRetry={(p) => { byItself.current = null; setPhotoError(""); setFraming(p.framing); setPhotoSource(p.file); }} />
          )}
          {photoSource ? (
            <PhotoCropEditor
              file={photoSource}
              onConfirm={handleUsePhoto}
              startAt={framing}
              onFramed={(v) => { framed.current = v; }}
              onCancel={clearPhoto}
              onDecodeError={() => handlePhotoUndecodable(photoSource)}
              onPrepared={setPhotoSource}
              mayPrepare={byItself.current !== photoSource}
              busy={photoUploading}
              busyLabel={photoChecking ? CHECKING_PHOTO_LABEL : undefined}
              error={photoError}
              refused={photoRefused}
              onChooseAnother={chooseAnotherAfterRefusal}
              foot={foot}
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="flex flex-col items-center justify-center gap-2 p-5 border-2 border-dashed border-border hover:border-primary hover:bg-primary/5 rounded-lg transition-colors"
                >
                  <Camera className="w-7 h-7 text-primary" />
                  <span className="text-sm font-bold text-foreground">Take photo</span>
                  <span className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Use camera
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex flex-col items-center justify-center gap-2 p-5 border-2 border-dashed border-border hover:border-primary hover:bg-primary/5 rounded-lg transition-colors"
                >
                  <Upload className="w-7 h-7 text-primary" />
                  <span className="text-sm font-bold text-foreground">Upload</span>
                  <span className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    From device
                  </span>
                </button>
              </div>

              {photoError && (
                <p className="text-destructive text-sm font-medium text-center">
                  {photoError}
                </p>
              )}

              <Button disabled className="w-full gap-2">
                Use this photo
              </Button>
            </>
          )}

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => { held.forget(); finish(); }}
              disabled={photoUploading}
              className="text-xs text-muted-foreground hover:text-foreground underline transition-colors disabled:opacity-50"
            >
              Skip for now
            </button>
            <p className="text-[10px] text-muted-foreground/70 italic">
              You can add it later on your profile.
            </p>
          </div>
        </div>
      </div>
      <ScreenFoot footRef={setFoot} page className="w-full max-w-md px-8" />
      </div>
    );
  }

  const dobInput =
    "h-10 w-full rounded-sm border border-border bg-background px-3 text-sm text-foreground focus:border-primary";

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-card border border-border rounded-xl p-6 sm:p-8 shadow-lg space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-3xl font-display uppercase tracking-tight text-foreground">
            One quick set-up
          </h1>
          <p className="text-muted-foreground text-sm">
            You only do this once. Then every fact is about you.
          </p>
          {user?.email && (
            <p className="text-muted-foreground text-xs break-words">
              Signed in as <span className="text-foreground font-semibold">{user.email}</span>
            </p>
          )}
        </div>

        <section className="space-y-2" aria-labelledby="onboard-name">
          <h2 id="onboard-name" className="text-sm font-semibold text-foreground">Your name</h2>
          <p className="text-xs text-muted-foreground" data-testid="onboard-name-guidance">
            Write your name in English letters — the way you'd like it on your Overhypes. Every fact uses this name, and you can change it any time.
          </p>
          <input
            aria-labelledby="onboard-name"
            {...nameField.inputProps}
            autoComplete="name"
            className="h-10 w-full rounded-sm border border-border bg-background px-3 text-sm text-foreground focus:border-primary"
          />
          <NameFieldHint hint={nameField.hint} />
        </section>

        <section className="space-y-2" aria-labelledby="onboard-handle" data-testid="onboard-handle">
          <div className="flex items-center gap-1.5">
            <h2 id="onboard-handle" className="text-sm font-semibold text-foreground">Your handle</h2>
            <HelpTip passage="getting-started#what-is-my-handle" label="your handle" />
          </div>
          <p className="text-xs text-muted-foreground">
            The address of your public page, where what you make public shows. You can change it later.
          </p>
          <HandleField
            id="onboard-handle-field"
            labelledBy="onboard-handle"
            value={handle}
            onChange={(next) => { setHandle(next); setHandleEdited(true); }}
            status={handleEdited ? handleStatus : (handle ? { state: "available" } : { state: "idle" })}
          />
        </section>

        <section className="space-y-2" aria-labelledby="onboard-pronouns">
          <h2 id="onboard-pronouns" className="text-sm font-semibold text-foreground">Your pronouns</h2>
          <p className="text-xs text-muted-foreground">Facts about you use these. You can change them any time.</p>
          <PronounEditor value={pronouns} onChange={setPronouns} />
        </section>

        <section className="space-y-2" aria-labelledby="onboard-dob">
          <h2 id="onboard-dob" className="text-sm font-semibold text-foreground">Date of birth</h2>
          {dobCorrected ? (
            <p className="text-sm text-foreground" data-testid="onboard-dob-corrected">
              {dobMonth}/{dobDay}/{dobYear}{" "}
              <span className="text-muted-foreground">— corrected by support.</span>
            </p>
          ) : (
          <div className="grid grid-cols-[1fr_1fr_1.4fr] gap-2">
            <input
              aria-label="Month"
              inputMode="numeric"
              placeholder="MM"
              maxLength={2}
              value={dobMonth}
              onChange={(e) => setDobMonth(e.target.value.replace(/\D/g, ""))}
              className={dobInput}
            />
            <input
              aria-label="Day"
              inputMode="numeric"
              placeholder="DD"
              maxLength={2}
              value={dobDay}
              onChange={(e) => setDobDay(e.target.value.replace(/\D/g, ""))}
              className={dobInput}
            />
            <input
              aria-label="Year"
              inputMode="numeric"
              placeholder="YYYY"
              maxLength={4}
              value={dobYear}
              onChange={(e) => setDobYear(e.target.value.replace(/\D/g, ""))}
              className={dobInput}
            />
          </div>
          )}
          {dobYear.length === 4 && !!dobMonth && !!dobDay && age == null && (
            <p className="text-destructive text-sm font-medium" role="alert">That isn't a real date.</p>
          )}
        </section>

        {/* One box per mailing list (Issue #1535), named as Profile → Email names them. */}
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-foreground mb-2">Emails you'd like:</legend>
          {lists.map((topic) => {
            const copy = emailListCopy(topic);
            return (
              <label key={topic} className="flex items-start gap-3 text-sm text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!listChoices[topic]}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setListChoices((prev) => ({ ...prev, [topic]: checked }));
                  }}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <span>
                  <span className="font-medium">{copy?.name ?? topic}</span>
                  {copy && <span className="block text-muted-foreground">{copy.line}</span>}
                </span>
              </label>
            );
          })}
          <p className="text-xs text-muted-foreground">Unsubscribe any time.</p>
        </fieldset>

        <div className="flex justify-center">
          <Turnstile
            ref={captchaRef}
            theme="dark"
            onVerify={setCaptchaToken}
            onExpire={() => setCaptchaToken("")}
          />
        </div>

        <label className="flex items-start gap-3 text-sm text-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={legalAgreed}
            onChange={(e) => setLegalAgreed(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-primary"
            data-testid="onboard-legal-agree"
          />
          <span>
            I agree to the <Link href="/terms" className="underline hover:text-primary">Terms of Service</Link> and
            I've read the <Link href="/privacy" className="underline hover:text-primary">Privacy Policy</Link>.
          </span>
        </label>

        {error && (
          <p className="text-destructive text-sm font-medium text-center" role="alert">{error}</p>
        )}

        <PausedWhenReadOnly className="w-full">
        <Button onClick={handleSubmit} disabled={!canSubmit} className="w-full">
          {submitting ? <BusyLabel>Saving…</BusyLabel> : "Finish set-up"}
        </Button>
        </PausedWhenReadOnly>
        {!pronouns && (
          <p className="text-xs text-muted-foreground text-center">Choose your pronouns to finish.</p>
        )}
      </div>
    </div>
  );
}
