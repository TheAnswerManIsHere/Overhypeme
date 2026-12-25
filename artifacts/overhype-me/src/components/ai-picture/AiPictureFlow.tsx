/**
 * @purpose The Overhype page (launch Phase 7; plans docs/plans/PLAN_PHASE7_OVERHYPES.md §6 and PLAN_OVERHYPE_WHO.md), reached from the fact page's "Overhype me": who we're Overhyping (Me, or Someone Else with their name, pronouns, a new photo and the member's confirmation) → the photo's stored check, read, never re-run → Fact Visualizations → Stylize it → shape → watermark → cost → Make it, then the drawing screen and, once it is done, the caption step on the finished picture. Who can see it is not asked here: a new AI Image is its maker's alone (plan docs/plans/PLAN_ONE_BUILDER.md).
 * @subsystem visual-pipeline
 *
 * The server decides everything that costs or binds: the photo's stored check
 * says whether it shows a person or a pet, and the command re-checks it, the
 * gag, the name in the image, the credit and the spend limit.
 * Loading goes through the query layer, with one automatic retry and a Try
 * again that keeps every choice (Issue #1315).
 */
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import { PHOTO_TOO_SMALL_MESSAGE, filterNameInput, isAiAccountRefusal } from "@workspace/api-zod";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { isPhotoSizeRefusal } from "@/lib/photo-size";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MY_CREDITS_QUERY_KEY } from "@/components/account/creditsQuery";
import type { AspectRatio, MyImageSource } from "@/components/overhype-builder/types";
import { MyImagePicker } from "@/components/overhype-builder/parts/MyImagePicker";
import { WatermarkCheckbox } from "@/components/overhype-builder/parts/WatermarkCheckbox";
import { AspectRatioToggle, layoutExamples } from "@/components/overhype-builder/wizard/step2-image/AspectRatioToggle";
import { photoStart, sameStart, unfinishedPhotoOverhype, type PhotoStart } from "@/components/making/photoStart";
import { PinnedFact } from "@/components/making/PinnedFact";
import { MakeBar, MakingShell, useShownWhenSaid } from "@/components/making/MakingShell";
import { lookOfferHeadline, outfitOfferHeadline, UnifiedUpgradeModal, type UpgradeModalContext } from "@/components/upgrade/UnifiedUpgradeModal";
import { ON_ITS_WAY, useHypiumArriving } from "@/lib/hypiumArrival";
import { OutOfCreditsOffer } from "@/components/upgrade/OutOfCreditsOffer";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { FRIEND_PRONOUNS_DEFAULT, PRONOUN_PRESETS } from "@/lib/pronouns";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { useWriter } from "@/hooks/use-writer";
import { toStorageUrl } from "@/components/overhype-builder/integration/sourceKinds";
import { useReturnSpot } from "@/hooks/use-return-spot";
import { useStillThere } from "@/hooks/use-still-there";
import { peekSpot, registerWork } from "@/lib/leavingWork";
import { finishDraft, openDraft, readDraft, saveDraft } from "@/lib/makingDrafts";
import { isReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { admitted, isWork, onAdmitted, openingOf, type ConsentFor, type AiImageDraft, type AiImageRequest, choicesOf, finishRequest } from "./aiImageDraft";
import { GagOptions } from "./GagOptions";
import { DrawingProgress } from "./DrawingProgress";
import { FriendPhotoUpload, type FriendPhoto } from "./FriendPhotoUpload";
import { StylePicker } from "./StylePicker";
import { OwnPhotoWay } from "./OwnPhotoWay";
import { typicalWords } from "./show/pacing";
import { DEFAULT_OUTFIT_LABEL, isOutfitSpot, OUTFIT_SPOT, OutfitPicker, outfitSpot } from "./outfits/OutfitPicker";
import { StepHeading } from "./StepHeading";
import {
  fetchLookStyles,
  aiImageQuery,
  fetchMemberPicture,
  fetchMemberPictures,
  pictureOptionsQuery,
  fetchTypicalTime,
  isInFlight,
  pictureKeys,
  readPhotoCheck,
  requestPhotoCheck,
  simplePronouns,
  STATUS_WORDS,
  type MemberPictureState,
  type StoredSubjectCheck,
  type OutfitOption,
} from "./pictureApi";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { HelpTip } from "@/components/help/HelpTip";
import { failureCopy, failureOf, readFailure } from "@/lib/failure-copy";
import { aiImagePhotoFor, friendPhotoFor, letUploadGo, useIsUploading } from "@/lib/uploadsUnderWay";

/** The Layout step's three fixed examples (plan PLAN_LAYOUT_STEP.md). */
const AI_IMAGE_LAYOUT_EXAMPLES = layoutExamples("ai-image");

export interface AiPictureFlowProps {
  factId: string;
  /** Token-laden fact text, shown in the subject's name for context. */
  factText: string;
  /** The member's own name and pronouns: who an AI Image of them is drawn as. */
  memberName: string;
  memberPronouns: string;
  signedIn: boolean;
  /** An unverified account gets the explanation, never the form. */
  verified: boolean;
  /** A gag to start on (the fact page's examples lead here with one). */
  initialGagId: number | null;
  /** Who to start on: "someone" when arriving from Fact of the Day's "Overhype It" (launch Phase 12). */
  initialWho?: "me" | "someone";
  /** One of the member's AI Images of this fact to follow from the start: a Library tile's progress page (Phase 17, increment 4). */
  initialAttemptId?: number | null;
  /** The server's answer for `remove_watermark` (Q41); absent is false. */
  canRemoveWatermark?: boolean;
  /** Whether the fact has anything to draw (its public detail's `canDrawAiImage`).
      When false, the page says its visuals aren't ready and offers their own photo
      instead, whoever is visiting (Q26: 1, #1350). */
  drawable: boolean;
  /** Their own photo instead: the photo builder, started with these choices, or on whatever they left there. */
  onMakeOverhype: (start?: PhotoStart) => void;
  /** Leaving: back to the fact. */
  onBack: () => void;
  /** A finished AI Image: the caption step on it. */
  onFinished: (slug: string) => void;
  /** A picture has arrived and is being revealed: a chance to fetch what `onFinished` opens. */
  onNearlyFinished?: () => void;
}

const POLL_MS = 2500;
const PHOTO_POLL_MS = 3000;
/** A photo whose check waits because its account's AI work is stopped (Issue #2071). */
const PHOTO_WAITS = "We'll check this photo when AI work resumes for your account.";
const UNSURE = "We couldn't tell whether your AI Image started. Try again; you won't be charged twice.";
const PET_LINE = "Pet detected! So cute - Now tell us their name so we can Overhype them.";

function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function AiPictureFlow(props: AiPictureFlowProps) {
  const { signedIn, verified, drawable, onMakeOverhype } = props;
  // Signed out, only a fact with nothing to draw comes this far: it says so, and offers their own photo instead (Q26: 1).
  if (!drawable || !signedIn) return <AiImageShell {...props}><NotReadyPanel onMakeOverhype={onMakeOverhype} /></AiImageShell>;
  if (!verified) {
    return (
      <AiImageShell {...props}>
        <p className="rounded-md border border-white/10 bg-white/5 p-4 text-sm">
          Verify your email to make Overhypes. <a href="/check-email" className="underline">Resend the email</a>
        </p>
      </AiImageShell>
    );
  }
  return <FlowForm {...props} />;
}

/** The page itself (`MakingShell`), whatever is on it. */
function AiImageShell({ onBack, signedIn, foot, pinned, children }: Pick<AiPictureFlowProps, "onBack" | "signedIn"> & { foot?: ReactNode; pinned?: ReactNode; children: ReactNode }) {
  return (
    <MakingShell
      title="Overhype Me"
      closeLabel="Close Overhype page"
      onClose={onBack}
      signedIn={signedIn}
      testId="ai-picture-flow"
      closeTestId="ai-picture-back"
      reportTestId="ai-picture-report-bug"
      foot={foot}
      pinned={pinned}
    >
      {children}
    </MakingShell>
  );
}

/** A fact with nothing to draw yet: no picture can be made, so the page says so and offers their own photo instead (Q26: 1, #1350). */
function NotReadyPanel({ onMakeOverhype }: { onMakeOverhype: () => void }) {
  return (
    <div className="space-y-3 rounded-md border border-white/10 bg-white/5 p-4" data-testid="ai-picture-not-ready">
      <p className="text-sm">This fact's visuals aren't ready yet, so AI can't draw it. You can make an Overhype from your own photo now.</p>
      <PausedWhenReadOnly>
        <button
          type="button"
          onClick={() => onMakeOverhype()}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          data-testid="ai-picture-not-ready-make-overhype"
        >
          Use my own photo
        </button>
      </PausedWhenReadOnly>
    </div>
  );
}

function FlowForm({ factId, factText, memberName, memberPronouns, initialGagId, initialWho = "me", initialAttemptId = null, canRemoveWatermark = false, signedIn, onBack, onMakeOverhype, onFinished, onNearlyFinished }: AiPictureFlowProps) {
  const queryClient = useQueryClient();
  const userId = useWriter();

  // Unfinished work comes back as it was left (PLAN_UPGRADE_RETURN.md). An address naming one AI Image
  // to follow opens on that instead, and leaves the work where it is.
  const [begun] = useState(() => {
    const kept = userId && initialAttemptId === null ? openDraft<AiImageDraft>("ai-image", userId, factId) : null;
    const start = openingOf(kept?.data ?? null, { gagId: initialGagId, who: initialWho });
    const linked = kept !== null && choicesOf(start) !== choicesOf(kept.data);
    // Another tab's work, which the address has changed, is another AI Image already.
    if (kept && !kept.own && linked) return { id: null, restored: true, asKept: false, borrowed: false, start: { ...start, consent: null, request: null } };
    return {
      id: kept?.id ?? null, restored: kept !== null,
      // Exactly as kept, with nothing laid over it by the address.
      asKept: kept !== null && !linked,
      // Another tab's work, which may be waiting there for the same request's answer.
      borrowed: kept !== null && !kept.own,
      start,
    };
  });
  const start = begun.start;
  const draftId = useRef<string | null>(begun.id);
  // What the address named is used once: a reload, or coming back, keeps what the member has chosen since.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const before = params.toString();
    for (const used of ["gag", "who", "attempt"]) params.delete(used);
    const rest = params.toString();
    if (rest !== before) window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
  }, []);

  // Who we're Overhyping (plan PLAN_OVERHYPE_WHO.md): Me by default.
  const [whoChosen, setWho] = useState<"me" | "someone">(start.who);
  // The photo, and whether the member chose it or the picker did: only a choice makes the form unfinished work.
  const [photo, setPhotoShown] = useState<MyImageSource | null>(start.photo);
  const [photoChosen, setPhotoChosen] = useState(start.photoPicked);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // A photo that was still uploading as the member left has arrived: kept with the rest of the work.
  const keepLate = useRef<(late: Partial<AiImageDraft>) => void>(() => {});
  const setPhoto = (next: MyImageSource | null, chosen = true) => {
    if (!mounted.current) { if (next) keepLate.current({ photo: next, photoPicked: true }); return; }
    setPhotoShown(next);
    setPhotoChosen(chosen && next !== null);
  };
  // The photo they chose has gone: the page asks, and picks none for them, until they choose or change who.
  const photoGone = photoChosen && photo === null;
  const letPhotoGo = () => { if (!photoGone) setPhoto(null); };
  const [photoTab, setPhotoTab] = useState(start.photoTab);
  const [friendPhoto, setFriendPhoto] = useState<FriendPhoto | null>(start.friendPhoto);
  // Someone Else from one of the member's stored photos (plan PLAN_OVERHYPE_WHO_2.md, Q37): it stays theirs.
  const [someoneStored, setSomeoneStored] = useState<MyImageSource | null>(start.someoneStored);
  // "Include Overhype.me watermark" (Q41): ticked for every new AI Image; this one's choice comes back with it.
  const [includeWatermark, setIncludeWatermark] = useState(start.watermark);
  // A name kept before the rule reached this form is read through it, unless a request already sent is waiting on it.
  const kept = (name: string) => (start.request ? name : filterNameInput(name).value);
  const [friendName, setFriendName] = useState(() => kept(start.friendName));
  const friendNameField = useNameField(friendName, setFriendName);
  const [friendPronouns, setFriendPronouns] = useState(start.friendPronouns);
  // The permission tick, as what it was given for: it shows as ticked only while all of that is still so.
  const [consentFor, setConsentFor] = useState<ConsentFor | null>(start.consent);
  // Why Someone Else was just refused while the page was open (Issue #1533): the refusal's own sentence.
  const [someoneRefused, setSomeoneRefused] = useState<string | null>(null);
  const [petName, setPetName] = useState(() => kept(start.petName));
  const petNameField = useNameField(petName, setPetName);
  const [petPronouns, setPetPronouns] = useState(start.petPronouns);
  const [gagId, setGagId] = useState<number | null>(start.gagId);
  // The gag the member (or the address) named, as distinct from the first one shown by default.
  const [gagChosen, setGagChosen] = useState<number | null>(start.gagId);
  const [lookStyleId, setLookStyleId] = useState<string | null>(start.lookStyleId);
  const [outfitId, setOutfitId] = useState(start.outfitId);
  // Back from an offer opened in the outfit step: it opens unfolded, at the outfit pressed.
  const [outfitsOpen] = useState(() => isOutfitSpot(peekSpot()));
  const [shape, setShape] = useState<AspectRatio>(start.shape);
  // The Legendary offer open, and for which locked control (Phase 17, increment 5): null when closed.
  // With its headline when it names something, a members-only look (Phase 17 plan 3, L5).
  const [upgrade, setUpgrade] = useState<{ context: UpgradeModalContext; headline?: string; spot?: string } | null>(null);
  const [activeId, setActiveId] = useState<number | null>(initialAttemptId);
  const [submitting, setSubmitting] = useState(false);
  // `aiStopped`: refused because this account's AI work is stopped, so their own photo is the way on.
  const [submitError, setSubmitError] = useState<{ text: string; aiStopped?: boolean } | null>(start.request ? { text: UNSURE } : null);
  // One request per confirmation, id and parameters together: a retried
  // request is the same AI Image, never a second credit, until the server answers.
  const pending = useRef<AiImageRequest | null>(start.request);
  // A request was sent and its answer never came: it is resent exactly as it
  // was, whatever has changed since (the balance included), until the server
  // answers. The server decides credit, and returns the earlier AI Image.
  const [unconfirmed, setUnconfirmed] = useState(start.request !== null);

  // ── The photo's stored check: read when it is chosen and while it is still
  // checking (docs/ai-context/async-ui-status.md). Reading never starts a
  // check; only Check again asks for one (plan §1).
  // ── The choices: one automatic retry, then a Try again that keeps every selection.
  const options = useQuery(pictureOptionsQuery(factId));
  // Someone Else only while the server offers it (plan
  // PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1): not until the options say
  // so, and never once they say otherwise, so a link asking for it lands on Me.
  const someoneElse = options.data?.someoneElse;
  const someoneOffered = someoneElse?.available === true;
  // The tick's words as the server serves them, and the version sent back with
  // the request (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 5); the page
  // keeps no copy of its own, so it can never show one version and send another.
  const tick = someoneElse?.tick;
  const who: "me" | "someone" = whoChosen === "someone" && someoneOffered ? "someone" : "me";
  // Chosen, and the server has not said yet whether it is offered: Me's photos are not shown meanwhile, nor one of them picked.
  const awaitingWho = whoChosen === "someone" && !options.data;
  const uploadKey = (who === "me" ? photo?.objectPath : (someoneStored?.objectPath ?? friendPhoto?.objectPath)) ?? null;
  const chooseWho = (next: "me" | "someone") => {
    if (next === who && !awaitingWho) return;
    setSomeoneRefused(null);
    // Switching clears the chosen photo (and, below, the confirmation).
    setPhoto(null);
    setPhotoTab("library");
    setSomeoneStored(null);
    setFriendPhoto(null);
    setConsentFor(null);
    setWho(next);
  };
  // A confirmation is for one person, one photo and one AI Image: changing who,
  // their name or the photo clears it, and so does starting another (PR #1363,
  // round 1). A lost-response retry resends the frozen request, tick included.
  // A new wording version clears it too: a tick is for the words the member read
  // (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 5; Codex review, PR #1546).
  // Judged against what the member has chosen, not what has loaded: a restored tick waits for the
  // options and the photo's check to say whether it still holds.
  const chosenFriendPhoto = someoneStored?.objectPath ?? friendPhoto?.objectPath ?? null;
  useEffect(() => {
    if (consentFor && (whoChosen !== "someone" || consentFor.photo !== chosenFriendPhoto || consentFor.name !== friendName || (tick && consentFor.version !== tick.version))) setConsentFor(null);
  }, [consentFor, whoChosen, chosenFriendPhoto, friendName, tick]);
  // A minimum-photo-size refusal from Check again or Make it, shown against
  // the photo it is about, never folded into the retry prompt (plan
  // PLAN_MIN_PHOTO_SIZE.md); a different photo clears it.
  const [sizeRefusal, setSizeRefusal] = useState<string | null>(null);
  useEffect(() => { setSizeRefusal(null); }, [uploadKey]);
  // The photo on screen now: a late refusal about an earlier photo is not shown against it.
  const currentKey = useRef(uploadKey);
  currentKey.current = uploadKey;
  const showSizeRefusal = (forKey: string | null, failure: Parameters<typeof failureCopy>[0]) => {
    if (forKey === currentKey.current) setSizeRefusal(failureCopy(failure, { fallback: PHOTO_TOO_SMALL_MESSAGE }));
  };
  const photoCheck = useQuery({
    queryKey: pictureKeys.photoCheck(uploadKey ?? ""),
    queryFn: () => readPhotoCheck(uploadKey!),
    enabled: !!uploadKey,
    retry: 1,
    // A stored answer does not change on its own: only a pending one is read
    // again, and the server reads a pending too old to finish as failed, so
    // the polling ends (plan §1). One waiting for its account's daily stop to
    // lift is not running, so it is read next when it is due.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => {
      const d = q.state.data;
      if (d?.state !== "pending") return false;
      return d.waitingUntil ? Math.max(PHOTO_POLL_MS, Date.parse(d.waitingUntil) - Date.now()) : PHOTO_POLL_MS;
    },
  });
  const check: StoredSubjectCheck | null = photoCheck.data ?? null;
  // Put back on purpose (Issue #2071): nothing is running, and asking again would not help.
  const waitingForTomorrow = check?.state === "pending" && !!check.waitingUntil;
  const checkAgainMutation = useMutation({
    mutationFn: (key: string) => requestPhotoCheck(key),
    onSuccess: (state, key) => queryClient.setQueryData(pictureKeys.photoCheck(key), state),
    onError: (err, key) => {
      // Someone Else became unavailable while the page was open (Issue #1533):
      // its own sentence, the form back on Me, and the options read again so
      // the page stops offering it. Anything else reads the photo's state again.
      const failure = readFailure(err);
      if (isPhotoSizeRefusal(failure.code)) {
        showSizeRefusal(key, failure);
        return;
      }
      if (failure.code?.startsWith("someone_else_")) {
        chooseWho("me");
        // Held on Me even if a re-read already stopped offering Someone Else.
        setWho("me");
        setSomeoneRefused(failureCopy(failure, { fallback: "Overhyping someone else isn't available right now." }));
        void queryClient.invalidateQueries({ queryKey: pictureKeys.options(factId) });
        return;
      }
      void photoCheck.refetch();
    },
  });
  const checkingAgain = checkAgainMutation.isPending;
  const checkAgain = () => { if (uploadKey) checkAgainMutation.mutate(uploadKey); };
  const subject = check?.state === "checked" && check.subject !== "unusable" ? check.subject : null;
  // A tick for a person is not one for a pet, nor the other way round: judged by its own photo, never another on screen.
  useEffect(() => { if (consentFor && consentFor.photo === uploadKey && subject && consentFor.kind !== subject) setConsentFor(null); }, [consentFor, uploadKey, subject]);
  // An outfit (Issue #2281) goes with the kind of photo it was picked for; a photo of the other kind, or an outfit
  // no longer offered, puts it back to whatever the scene calls for. While the photo is being read, it waits.
  const outfits = options.data?.outfits ?? [];
  const outfit = outfits.find((o) => o.id === outfitId && o.fits === subject) ?? null;
  const outfitGone = outfitId !== undefined && !!options.data && subject !== null && outfit === null;
  useEffect(() => { if (outfitGone) setOutfitId(undefined); }, [outfitGone]);
  // The tick is a change to another tab's work too, unless that is waiting on a request, which is only ever sent again as it is.
  const partFromBorrowed = useRef(() => {});
  // What a failed press says is brought into view, wherever the member had scrolled to.
  const shownError = useShownWhenSaid(submitError?.text ?? null);
  const shownSize = useShownWhenSaid(sizeRefusal);
  const consent = consentFor !== null && who === "someone" && consentFor.photo === uploadKey && consentFor.name === friendName && consentFor.kind === subject && consentFor.version === tick?.version;
  const setConsent = (ticked: boolean) => {
    partFromBorrowed.current();
    setConsentFor(ticked && uploadKey && subject && tick ? { photo: uploadKey, name: friendName, kind: subject, version: tick.version } : null);
  };
  const photoUnusable = check?.state === "checked" && check.subject === "unusable" ? check.reason : null;
  // Refused while this page was open: left out of My photos from here on, whatever its list said when it was read (walk item W13).
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (photoUnusable && uploadKey) setRefused((prev) => (prev.has(uploadKey) ? prev : new Set(prev).add(uploadKey)));
  }, [photoUnusable, uploadKey]);
  const couldNotCheck = photoCheck.isError || check?.state === "failed" || check?.state === "unchecked";
  // The check reached this photo and could not open it: a retry will not help, another photo may (#1204).
  const cannotOpen = check?.state === "failed" && check.lasting === true;

  const looks = useQuery({ queryKey: pictureKeys.looks, queryFn: fetchLookStyles, retry: 1, staleTime: Infinity });
  const gags = options.data?.gags;
  useEffect(() => {
    // A re-read keeps the member's gag while the fact still offers it.
    if (!gags) return;
    setGagId((prev) => (gags.some((g) => g.gagId === prev) ? prev : gags[0]?.gagId ?? null));
  }, [gags]);
  const retryLoad = () => {
    if (options.isError) void options.refetch();
    if (looks.isError) void looks.refetch();
  };

  // ── The member's AI Images of this fact still drawing, shown on return. A
  // row stays once seen, so one that finishes shows its outcome; the list is
  // re-read while any of them other than the one followed (which is polled
  // on its own) is still in flight (docs/ai-context/async-ui-status.md).
  const [seenIds, setSeenIds] = useState<number[]>([]);
  const list = useQuery({
    queryKey: pictureKeys.list,
    queryFn: fetchMemberPictures,
    refetchInterval: (q) => (q.state.data?.pictures.some((p) => String(p.factId) === factId && p.attemptId !== activeId && isInFlight(p)) ? 5000 : false),
  });
  const ofThisFact = (list.data?.pictures ?? []).filter((p) => String(p.factId) === factId);
  const drawingIds = ofThisFact.filter(isInFlight).map((p) => p.attemptId);
  const drawingKey = drawingIds.join(",");
  useEffect(() => {
    if (!drawingKey) return;
    const ids = drawingKey.split(",").map(Number);
    setSeenIds((prev) => (ids.every((id) => prev.includes(id)) ? prev : [...new Set([...prev, ...ids])]));
  }, [drawingKey]);
  const otherRows = ofThisFact.filter((p) => seenIds.includes(p.attemptId) && p.attemptId !== activeId);
  const firstDrawing = drawingIds[0] ?? null;
  // Work brought back is not replaced by one still drawing, which stays listed above it.
  const adopted = useRef(begun.restored);
  useEffect(() => {
    if (adopted.current || firstDrawing === null) return;
    adopted.current = true;
    setActiveId((prev) => prev ?? firstDrawing);
  }, [firstDrawing]);

  // ── The AI Image being followed. Done, the caption step opens on it.
  const active = useQuery({
    queryKey: pictureKeys.one(activeId),
    queryFn: () => fetchMemberPicture(activeId!),
    enabled: activeId !== null,
    staleTime: POLL_MS,
    // One that is not there is not asked after again; a read that failed any other way is.
    refetchInterval: (q) => (readFailure(q.state.error).status === 404 || (q.state.data && !isInFlight(q.state.data.picture)) ? false : POLL_MS),
  });
  const picture = active.data?.picture ?? null;
  const notThere = !picture && readFailure(active.error).status === 404;
  const finishedStatus = picture && !isInFlight(picture) ? picture.status : null;
  useEffect(() => {
    // A finished AI Image changes the balance and the "next one is free" line.
    if (!finishedStatus) return;
    void queryClient.invalidateQueries({ queryKey: pictureKeys.options(factId) });
    void queryClient.invalidateQueries({ queryKey: pictureKeys.list });
    void queryClient.invalidateQueries({ queryKey: ["my-member-pictures"] });
  }, [finishedStatus, factId, queryClient]);
  // ── The reveal and Continue (plan PLAN_DRAWING_SHOW.md; Issue #1394): a
  // picture this page watched drawing plays its reveal and holds on the finished
  // picture until the member continues, or Continue's countdown runs out; one
  // already finished when it was opened goes straight to its result. Both belong
  // to the picture: switching or leaving cancels them.
  const watchedDrawing = useRef(new Set<number>());
  useEffect(() => {
    if (picture && isInFlight(picture)) watchedDrawing.current.add(picture.attemptId);
  }, [picture]);
  const [continuedId, setContinuedId] = useState<number | null>(null);
  const holding = picture?.status === "done" && watchedDrawing.current.has(picture.attemptId) && continuedId !== picture.attemptId;
  const onContinue = useCallback(() => setContinuedId(picture?.attemptId ?? null), [picture?.attemptId]);
  const doneSlug = picture?.status === "done" ? picture.slug ?? null : null;
  const finishedSlug = holding ? null : doneSlug;
  // What comes next is asked for while the reveal plays, so Continue is not followed by a wait.
  useEffect(() => {
    if (!doneSlug) return;
    void queryClient.prefetchQuery(aiImageQuery(doneSlug));
    onNearlyFinished?.();
  }, [doneSlug, queryClient, onNearlyFinished]);
  // Opened once per finished AI Image, however often the parent re-renders.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!finishedSlug || opened.current === finishedSlug) return;
    opened.current = finishedSlug;
    onFinished(finishedSlug);
  }, [finishedSlug, onFinished]);

  // ── Keeping it as it stands (PLAN_UPGRADE_RETURN.md): on every change while the form is showing, and
  // again as the member leaves for Pricing, which asks first if this browser refused.
  const work: AiImageDraft = {
    who: whoChosen, photo, photoPicked: photoChosen, photoTab, friendPhoto, someoneStored, friendName, friendPronouns, petName, petPronouns,
    gagId: gagChosen, lookStyleId, outfitId, shape, watermark: includeWatermark, consent: consentFor, request: pending.current,
  };
  const latest = useRef(work);
  latest.current = work;
  // The one answer to whether there is something to make: while an Overhype is followed, its state still on its way
  // included, neither the form nor its button is here, and the work is not kept over.
  const showingForm = activeId === null;
  // Brought back and not yet changed: left as it is, since another tab may be on it too.
  const untouched = useRef(begun.asKept);
  const borrowed = useRef(begun.borrowed);
  const keep = useCallback((leaving = false): boolean => {
    if (!userId || !showingForm) return true;
    if (borrowed.current) {
      // Another tab's, with nothing changed here: never written to, and kept here only if that tab has finished it.
      if (!leaving || readDraft("ai-image", userId, factId, draftId.current!)) return true;
      borrowed.current = false;
      draftId.current = null;
      untouched.current = false;
      latest.current = { ...latest.current, consent: null };
      setConsentFor(null);
    }
    if (untouched.current) return true;
    if (!isWork(latest.current)) { finishDraft("ai-image", userId, factId, draftId.current); draftId.current = null; return true; }
    const id = saveDraft("ai-image", userId, factId, draftId.current, { ...latest.current, request: pending.current });
    if (id === null) return false;
    draftId.current = id;
    return true;
  }, [userId, factId, showingForm]);
  keepLate.current = (late) => { latest.current = { ...latest.current, ...late }; untouched.current = false; keep(); };
  partFromBorrowed.current = () => {
    if (!borrowed.current || pending.current) return;
    borrowed.current = false;
    draftId.current = null;
  };
  const asKept = JSON.stringify(work);
  const choices = choicesOf(work);
  const [opening] = useState({ asKept, choices });
  useEffect(() => {
    if (asKept !== opening.asKept) untouched.current = false;
    if (borrowed.current && choices !== opening.choices) {
      // Changed here, so it is another AI Image: the one opened, and its request, stay the other tab's.
      borrowed.current = false;
      draftId.current = null;
      pending.current = null;
      setUnconfirmed(false);
      setSubmitError(null);
      // The tick it was opened with was for the other one; one given here stays.
      setConsentFor((c) => (c === begun.start.consent ? null : c));
    }
    keep();
  }, [asKept, choices, opening, keep, begun]);
  useEffect(() => registerWork(() => keep(true)), [keep]);
  /**
   * A request was answered with an AI Image. What was sent is finished with, wherever it is kept, and nothing brings it
   * back. The page follows it only if it is still on that request: work that has parted from it stays on screen.
   */
  const madeIt = useCallback((request: AiImageRequest, attemptId: number) => {
    if (userId) finishRequest(userId, factId, request);
    if (pending.current?.requestId !== request.requestId) {
      void queryClient.invalidateQueries({ queryKey: pictureKeys.options(factId) });
      void queryClient.invalidateQueries({ queryKey: pictureKeys.list });
      return;
    }
    pending.current = null;
    // Its drawing takes the form's place, from the top of the page.
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    // Changed while it was being sent: the changes are kept, for an AI Image of their own. Another tab's stay with it.
    if (borrowed.current || !userId || !draftId.current || !readDraft("ai-image", userId, factId, draftId.current)) draftId.current = null;
    borrowed.current = false;
    setUnconfirmed(false);
    setSubmitError(null);
    setActiveId(attemptId);
  }, [userId, factId, queryClient]);
  // The answer to a request sent before this page was left and came back to.
  const waitingFor = begun.start.request;
  useEffect(() => (waitingFor ? onAdmitted(waitingFor.requestId, (attemptId) => madeIt(waitingFor, attemptId)) : undefined), [waitingFor, madeIt]);
  // A friend's new photo is held for a day, and a stored one can be deleted: a photo brought back that is
  // no longer there is asked for again, everything else kept. Looking starts no check of its own.
  const broughtBack = start.photo?.objectPath ?? start.someoneStored?.objectPath ?? start.friendPhoto?.objectPath ?? null;
  useStillThere(broughtBack ? toStorageUrl(broughtBack) : null, () => {
    // A request without its answer is sent again all the same: the server answers a repeat even then.
    if (pending.current) return;
    if (photo?.objectPath === broughtBack) setPhotoShown(null);
    if (someoneStored?.objectPath === broughtBack) setSomeoneStored(null);
    if (friendPhoto?.objectPath === broughtBack) setFriendPhoto(null);
  });
  // Back at the control they left by.
  useReturnSpot(!options.isPending && !looks.isPending);

  // ── Who it is drawn as. Someone Else is the name and pronouns the member
  // gives; the member's own pet is named; the member is themselves. The picker
  // follows that choice, never a token in a gag (plan PLAN_OVERHYPE_WHO.md).
  const someone = who === "someone";
  const isPet = !someone && subject === "pet";
  const drawn = someone
    ? { name: friendName.trim(), pronouns: friendPronouns }
    : isPet ? { name: petName.trim(), pronouns: petPronouns } : { name: memberName, pronouns: memberPronouns };
  const fallbackName = (someone || isPet) && !drawn.name;
  const shownName = fallbackName ? (someone ? "your friend" : "your pet") : drawn.name;

  const credits = active.data?.credits ?? options.data?.credits ?? 0;
  const canAfford = credits >= 1;
  // A new membership's Hypium still on its way: the page says so, and offers nothing more to buy.
  const arriving = useHypiumArriving() !== null;
  // Members-only looks, as the server answered for this member's next AI Image (Phase 17 plan 3, L4).
  const lockedIds = options.data?.looks?.locked;
  const lockedLooks = useMemo(() => new Set(lockedIds ?? []), [lockedIds]);
  const chosenLook = looks.data?.find((l) => l.id === lookStyleId) ?? null;
  // Outfits, by the same answer: a chosen one that has become locked stays shown, and holds Make it (Issue #2281).
  const outfitsLocked = options.data?.outfitAccess?.locked === true;
  const offerOutfits = (o: OutfitOption | null) => setUpgrade({ context: "outfit-ai-image", headline: o ? outfitOfferHeadline(o.label) : undefined, spot: o ? outfitSpot(o.id) : OUTFIT_SPOT });
  // Who the AI Image will show, in the style sample's caption.
  const whoWords = someone ? (drawn.name || "the person you pick") : isPet ? (drawn.name || "your pet") : "you";

  // ── Before Make it (plans PLAN_OVERHYPE_GUIDANCE.md and PLAN_ONE_BUILDER.md, PI-29): how long a new one in
  // the chosen look usually takes, measured on the engine that look is drawn
  // on. Read per look and never carried across a change of look: until this
  // look's answer is in, and when it is null or fails, no time is said (Q7: 2).
  const typical = useQuery({
    queryKey: pictureKeys.typicalTime(lookStyleId),
    queryFn: () => fetchTypicalTime(lookStyleId),
    retry: false,
    staleTime: 60_000,
  });
  const typicalMs = typical.isSuccess ? typical.data?.medianMs ?? null : null;
  // The photo they chose, while it is still on its way.
  // For the free way, who they chose stands while the server has not said whether AI may draw a friend: that is no limit on their own words.
  const forSomeone = someone || awaitingWho;
  const uploading = useIsUploading(forSomeone ? friendPhotoFor(factId) : aiImagePhotoFor(factId));
  // The steps are numbered in the order they show: the visualizations step only shows when there is something to see.
  const visuals = gags?.length ? gags : null;
  const steps = ["who", ...(visuals ? ["gag"] : []), "style", ...(outfits.length > 0 ? ["outfit"] : []), "shape", "watermark", "make"] as const;
  const step = (key: (typeof steps)[number]) => steps.indexOf(key) + 1;

  // Why Make it cannot be pressed yet, in words (#1315: no silent disabled form).
  const blocker = (() => {
    if (someone && !drawn.name) return "Make it is disabled until you give their name.";
    if (someone && !simplePronouns(drawn.pronouns)) return "Make it is disabled until you pick their pronouns.";
    if (!uploadKey) return someone ? "Make it is disabled until you upload a photo of them." : "Make it is disabled until you choose a photo of you or your pet.";
    if (waitingForTomorrow) return PHOTO_WAITS;
    if (photoCheck.isPending || check?.state === "pending") return "Make it is disabled while we check your photo shows a person or a pet we can draw…";
    // The reason itself is beside the photo, once.
    if (photoUnusable) return "Make it is disabled until you choose a different photo.";
    if (!subject) return cannotOpen ? "We couldn't open this photo to check it. Choose a different photo." : "We couldn't check this photo. Check it again.";
    if (isPet && !drawn.name) return "Make it is disabled until you give your pet's name.";
    if (options.isPending) return "Make it is disabled while this fact's choices load…";
    // A failed re-read leaves the last answer cached; its cost line may be stale, so it waits for Try again.
    if (!options.data || options.isError) return "This fact's choices didn't load. Try again above.";
    if (options.data.gags.length === 0) return "This fact has nothing to draw yet.";
    if (!canAfford) return arriving ? "Make it is disabled until your Hypium arrives." : "You have no Hypium left for an AI Image.";
    if (chosenLook && lockedLooks.has(chosenLook.id)) return `Make it is disabled: ${chosenLook.label} comes with Legendary. Pick another look.`;
    if (outfit && outfitsLocked) return `Make it is disabled: ${outfit.label} comes with Legendary. Pick “${DEFAULT_OUTFIT_LABEL}”, or go Legendary.`;
    if (someone && !tick) return "Make it is disabled while the permission wording loads…";
    if (someone && !consent) return "Make it is disabled until you tick the box to confirm you have permission.";
    return null;
  })();

  const makeIt = async () => {
    if (submitting) return;
    if (!pending.current && (blocker || !uploadKey || !subject)) return;
    setSubmitting(true);
    setSubmitError(null);
    setSizeRefusal(null);
    // Whether it was sent before, so that a refusal now says nothing about the first time.
    const again = pending.current !== null;
    // Sent from another tab's work: it is this tab's own from here, and finishes the one it was made from.
    let from: string | undefined;
    if (borrowed.current && !pending.current) {
      from = draftId.current ?? undefined;
      partFromBorrowed.current();
    }
    pending.current ??= {
      sent: choices,
      ...(from ? { from } : {}),
      requestId: newRequestId(),
      body: {
        gagId: options.data?.choice ? gagId : null,
        uploadKey,
        lookStyleId,
        ...(outfit ? { outfitId: outfit.id } : {}),
        subject: someone
          ? { kind: "someone", name: drawn.name, pronouns: simplePronouns(drawn.pronouns), consent: subject, consentVersion: tick?.version }
          : isPet ? { kind: "pet", name: drawn.name, pronouns: simplePronouns(drawn.pronouns) } : { kind: "me" },
        aspectRatio: shape,
        ...(includeWatermark || !canRemoveWatermark ? {} : { watermark: false }),
      },
    };
    // Kept as it is sent, not when it fails: leaving now, or closing the tab, still finds the same request.
    const request = pending.current;
    // Whether the work on screen is still what this request was for: an answer to another is not said against it.
    const onScreen = () => pending.current?.requestId === request.requestId;
    untouched.current = false;
    keep();
    try {
      const res = await fetch(`/api/facts/${encodeURIComponent(factId)}/member-pictures`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: request.requestId, ...request.body }),
      });
      const body = await res.json().catch(() => null);
      if (!body?.picture && !onScreen()) return;
      // Paid AI work is paused (launch Phase 11, increment 4), or this account's is stopped (Issue #2071): refused before
      // admission, so no credit was spent and nothing started. Final, like a 4xx.
      const failure = failureOf(res.status, body);
      const paused = failure.code === "ai_paused" || failure.code === "AI_PAUSED" || isAiAccountRefusal(failure.code);
      // A size refusal is final whatever its status (an unreadable size answers
      // 503): refused before admission, so the next try is a new request for
      // the photo then on screen (PR #2025, round 1).
      if (isPhotoSizeRefusal(failure.code)) {
        const forKey = pending.current?.body.uploadKey ?? null;
        pending.current = null;
        setUnconfirmed(false);
        showSizeRefusal(typeof forKey === "string" ? forKey : null, failure);
        return;
      }
      if ((res.status >= 400 && res.status < 500) || paused) {
        // A refusal is final for this confirmation: the next try is a new request.
        pending.current = null;
        setUnconfirmed(false);
        setSubmitError({ text: failureCopy(failure, { fallback: "We couldn't start your AI Image. Try again." }), aiStopped: isAiAccountRefusal(failure.code) });
        // A members-only look (L1) or outfit (Issue #2281) refused: the offer naming it opens, and what is offered is read again.
        if (failure.code === "look_members_only") setUpgrade({ context: "look-ai-image", headline: chosenLook ? lookOfferHeadline(chosenLook.label) : undefined });
        if (failure.code === "outfit_members_only") offerOutfits(outfit);
        // With no Hypium left after all, spent elsewhere, the balance is, and the offer follows from it.
        if (["no_credit", "look_members_only", "outfit_members_only", "outfit_unavailable"].includes(failure.code ?? "")) void queryClient.invalidateQueries({ queryKey: pictureKeys.options(factId) });
        return;
      }
      // Refused before it was looked at, because the site is in maintenance, which says so by itself: nothing started.
      if (!again && isReadOnlyRefusal(res, body)) {
        pending.current = null;
        setUnconfirmed(false);
        return;
      }
      if (!res.ok || !body?.picture) {
        // A server error or an unreadable answer may still have started it: keep the request.
        setSubmitError({ text: UNSURE });
        setUnconfirmed(true);
        return;
      }
      const started = body.picture as MemberPictureState;
      queryClient.setQueryData(pictureKeys.one(started.attemptId), { picture: started, credits: body.credits as number });
      // The spend shows on the header chip and the Credits card now (#1502).
      void queryClient.invalidateQueries({ queryKey: MY_CREDITS_QUERY_KEY });
      madeIt(request, started.attemptId);
      admitted(request.requestId, started.attemptId);
    } catch {
      if (!onScreen()) return;
      // A lost response keeps the same request: trying again cannot spend twice.
      setSubmitError({ text: UNSURE });
      setUnconfirmed(true);
    } finally {
      setSubmitting(false);
    }
  };

  const makeAnother = () => {
    // The choices stay; the cost and the balance are read again.
    setActiveId(null);
    setSubmitError(null);
    pending.current = null;
    setUnconfirmed(false);
    // A new AI Image needs its own confirmation (plan PLAN_OVERHYPE_WHO.md, intent 3).
    setConsentFor(null);
    // The watermark choice is not remembered (decisions.md 2026-11-25).
    setIncludeWatermark(true);
    void queryClient.invalidateQueries({ queryKey: pictureKeys.options(factId) });
  };

  // Where Make it was, Continue takes its place once the picture is drawn.
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const loadFailed = options.isError || looks.isError;

  // Read as the form appears: coming back from the photo builder shows it afresh.
  const unfinished = useMemo(() => (showingForm ? unfinishedPhotoOverhype(userId, factId) : null), [showingForm, userId, factId]);

  // The options say there is nothing to draw (the fact page's flag can be a
  // moment older): the same not-ready answer, unless an AI Image is already
  // under way here, whose progress stays.
  if (options.data && options.data.gags.length === 0 && activeId === null && otherRows.length === 0) {
    return <AiImageShell onBack={onBack} signedIn={signedIn}><NotReadyPanel onMakeOverhype={onMakeOverhype} /></AiImageShell>;
  }

  // Their own photo, free: only for a member AI cannot draw for now (PLAN_ONE_BUILDER.md, PI-27), and said once, beside what stands in the way.
  const outOfHypium = !!options.data && !options.isError && options.data.gags.length > 0 && !canAfford && !arriving;
  const wayAt = loadFailed ? "load" : waitingForTomorrow ? "photo" : "make";
  const carried = photoStart({
    // A friend's new photo comes along as it is: uploaded once, and still never one of the member's own.
    photo: !forSomeone ? photo : someoneStored ?? (friendPhoto && { kind: "fresh", objectPath: friendPhoto.objectPath }),
    // One they chose that has gone is not replaced for them.
    photoGone: forSomeone || photoGone,
    about: forSomeone ? { name: friendName.trim(), pronouns: friendPronouns } : isPet ? { name: drawn.name, pronouns: drawn.pronouns } : null,
    shape,
  });
  const mayStart = (wayAt !== "make" || outOfHypium || submitError?.aiStopped) && !unconfirmed
    && !(unfinished && sameStart(carried, unfinished));
  const ownPhoto = <OwnPhotoWay uploading={uploading} onStart={mayStart ? () => onMakeOverhype(carried) : null} onContinue={unfinished ? () => onMakeOverhype() : null} />;

  // Its cost, once it is known; one whose answer was lost was paid for when it was first sent, if it was.
  const price = options.data && !options.isError ? (options.data.nextIsFree ? "Free" : "1 Hy") : null;
  const makeButton = (
    <MakeBar
      label={unconfirmed ? "Try again" : price ? `Make it · ${price}` : "Make it"}
      onPress={() => void makeIt()}
      reason={unconfirmed ? null : blocker?.endsWith("…") ? <BusyLabel>{blocker}</BusyLabel> : blocker}
      busy={submitting && <BusyLabel>Starting…</BusyLabel>}
      testId="ai-picture-confirm"
      reasonTestId="ai-picture-blocker"
    />
  );

  const fact = <HighlightedFactText template={factText} name={shownName} pronouns={drawn.pronouns} nameIsFallback={fallbackName} />;
  // Drawings under way elsewhere on this fact, or just finished: their state, and the way back to each.
  const otherDrawings = otherRows.map((p) => (
    <div key={p.attemptId} className="flex items-center justify-between rounded-md border border-white/10 px-3 py-2 text-sm" data-testid="ai-picture-other-drawing">
      <span role="status">{isInFlight(p) ? <BusyLabel>{STATUS_WORDS[p.status]}</BusyLabel> : STATUS_WORDS[p.status]}</span>
      <button type="button" className="text-xs underline" onClick={() => setActiveId(p.attemptId)}>Show</button>
    </div>
  ));

  return (
    <AiImageShell
      onBack={onBack}
      signedIn={signedIn}
      foot={showingForm ? makeButton : holding && <div ref={setFoot} />}
      pinned={showingForm && <PinnedFact testId="ai-picture-fact">{fact}</PinnedFact>}
    >
      {!showingForm && <p className="font-display text-xl leading-snug" data-testid="ai-picture-fact">{fact}</p>}

      {!showingForm && otherDrawings}

      {picture && (isInFlight(picture) || holding) && (
        <DrawingProgress key={picture.attemptId} picture={picture} readFailed={active.isError} onContinue={onContinue} foot={foot} />
      )}

      {picture && !isInFlight(picture) && !holding && (
        <section className="space-y-3 rounded-md border border-white/10 p-4" role="status" aria-live="polite" data-testid="ai-picture-status">
          <p className="text-sm">{STATUS_WORDS[picture.status]}</p>
          {picture.status === "failed" && (
            <p className="text-sm text-muted-foreground">
              {picture.reason}
              {picture.creditReturned ? " Your Hypium was returned." : " Your Hypium will be returned shortly."}
            </p>
          )}
          {picture.status === "done" && !picture.slug && (
            <p className="text-sm text-muted-foreground">This AI Image was deleted, so there is nothing to show.</p>
          )}
          <button type="button" onClick={makeAnother} className="rounded-md border border-white/20 px-4 py-2 text-sm" data-testid="ai-picture-make-another">
            Make another
          </button>
          {picture.status !== "done" && (
            <PausedWhenReadOnly>
              <button type="button" onClick={() => onMakeOverhype()} className="ml-2 rounded-md border border-white/20 px-4 py-2 text-sm" data-testid="ai-picture-use-photo">
                Use my own photo
              </button>
            </PausedWhenReadOnly>
          )}
        </section>
      )}

      {!showingForm && !picture && (
        <p role={notThere ? "alert" : "status"} className="rounded-md border border-white/10 bg-white/5 p-4 text-sm" data-testid="ai-picture-following">
          {notThere
            ? "We can't find this AI Image. It may have been deleted."
            : <BusyLabel>{active.failureCount > 0 ? "We couldn't check on this AI Image. Trying again…" : "Checking on this AI Image…"}</BusyLabel>}
        </p>
      )}

      {showingForm && (
        <>
          {otherDrawings}
          <section className="space-y-3">
            <StepHeading step={step("who")} id="ai-picture-who-label" line="Choose who we're drawing, then a clear photo of their face.">
              Who are we Overhyping?
            </StepHeading>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" onKeyDown={rovingKeys} aria-labelledby="ai-picture-who-label" data-testid="ai-picture-who">
              {(["me", "someone"] as const).filter((w) => w === "me" || someoneOffered).map((w) => (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={who === w && !awaitingWho}
                  // Until one is chosen, the first is the way in by Tab.
                  tabIndex={rovingTabIndex(awaitingWho ? w === "me" : who === w)}
                  onClick={() => chooseWho(w)}
                  className={`rounded-md border px-4 py-2 text-sm font-medium ${who === w && !awaitingWho ? "border-primary bg-primary text-primary-foreground" : "border-white/20"}`}
                  data-testid={`ai-picture-who-${w}`}
                >
                  {w === "me" ? "Me" : "Someone Else"}
                </button>
              ))}
            </div>
            {(someoneElse?.reason === "location" || someoneElse?.reason === "account") && someoneElse.message ? (
              <p className="text-sm text-muted-foreground" data-testid="ai-picture-someone-unavailable">{someoneElse.message}</p>
            ) : someoneRefused && (
              <p role="alert" className="text-sm text-muted-foreground" data-testid="ai-picture-someone-refused">{someoneRefused}</p>
            )}
            {someone ? (
              <>
                <div className="space-y-2" data-testid="ai-picture-someone">
                  <p className="text-sm">What name and pronoun should we use?</p>
                  <div className="flex gap-2">
                    <input
                      {...friendNameField.inputProps}
                      maxLength={40}
                      placeholder="Their name"
                      aria-label="Their name"
                      className="min-w-0 flex-1 rounded-md border border-white/20 bg-transparent px-3 py-2 text-sm"
                      aria-describedby={friendNameField.hint ? "someone-name-hint" : undefined}
                      data-testid="ai-picture-someone-name"
                    />
                    <select
                      value={friendPronouns}
                      onChange={(e) => setFriendPronouns(e.target.value)}
                      aria-label="Their pronouns"
                      className="rounded-md border border-white/20 bg-secondary px-2 py-2 text-sm"
                      data-testid="ai-picture-someone-pronouns"
                    >
                      {PRONOUN_PRESETS.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                  <NameFieldHint hint={friendNameField.hint} id="someone-name-hint" />
                </div>
                <MyImagePicker
                  key="someone"
                  photoFor={aiImagePhotoFor(factId)}
                  forAi={{ refused }}
                  initialTab={photoTab}
                  onTabChange={setPhotoTab}
                  selected={someoneStored}
                  onSelect={(p) => { letUploadGo(friendPhotoFor(factId)); setSomeoneStored(p); setFriendPhoto(null); }}
                  // Opening Upload new drops a stored photo and its check; their uploaded photo stays, shown in that tab (#1428).
                  onUploadTabOpen={() => setSomeoneStored(null)}
                  forSomeoneElse={{
                    uploadSlot: (
                      <FriendPhotoUpload
                        factId={factId}
                        photo={friendPhoto}
                        // A new upload drops the photo it replaces, and with it that photo's check (#1393).
                        onUploadStart={() => { setFriendPhoto(null); setSomeoneStored(null); }}
                        onUploaded={(p) => {
                          if (!mounted.current) { if (p) keepLate.current({ friendPhoto: p, someoneStored: null }); return; }
                          setFriendPhoto(p);
                          if (p) setSomeoneStored(null);
                        }}
                      />
                    ),
                  }}
                />
              </>
            ) : awaitingWho ? (
              !options.isError && <p role="status" className="text-sm text-muted-foreground"><BusyLabel>Loading…</BusyLabel></p>
            ) : (
              <MyImagePicker
                key="me"
                photoFor={aiImagePhotoFor(factId)}
                forAi={{ refused }}
                initialTab={photoTab}
                onTabChange={setPhotoTab}
                selected={photo}
                onSelect={(p) => setPhoto(p)}
                onAutoSelect={photoGone ? null : (p) => setPhoto(p, false)}
                onUploadStart={letPhotoGo}
                onUploadTabOpen={letPhotoGo}
                // A refused upload has said why; My photos starts on a usable one.
                onLibraryTabOpen={() => { if (photoUnusable) setPhoto(null); }}
              />
            )}
            <div ref={shownSize} aria-live="polite" data-testid="ai-picture-photo-check">
              {uploadKey && waitingForTomorrow && <p className="text-sm text-muted-foreground" data-testid="ai-picture-photo-waiting">{PHOTO_WAITS}</p>}
              {wayAt === "photo" && ownPhoto}
              {uploadKey && !waitingForTomorrow && (photoCheck.isPending || check?.state === "pending") && <p className="text-sm text-muted-foreground"><BusyLabel>Checking your photo shows a person or a pet we can draw…</BusyLabel></p>}
              {isPet && <p className="text-sm" data-testid="ai-picture-pet-detected">{PET_LINE}</p>}
              {photoUnusable && <p role="alert" className="text-sm text-destructive">{photoUnusable}</p>}
              {sizeRefusal && <p role="alert" className="text-sm text-destructive" data-testid="ai-picture-size-refusal">{sizeRefusal}</p>}
              {uploadKey && couldNotCheck && (cannotOpen ? (
                <p role="alert" className="text-sm text-destructive">
                  We couldn't open this photo to check it. Choose a different photo, or{" "}
                  <button type="button" className="underline" onClick={checkAgain} disabled={checkingAgain} data-testid="ai-picture-check-again">
                    {checkingAgain ? <BusyLabel>Asking…</BusyLabel> : "check it again"}
                  </button>.
                </p>
              ) : (
                <p role="alert" className="text-sm text-destructive">
                  We couldn't check this photo.{" "}
                  <button type="button" className="underline" onClick={checkAgain} disabled={checkingAgain} data-testid="ai-picture-check-again">
                    {checkingAgain ? <BusyLabel>Asking…</BusyLabel> : "Check again"}
                  </button>
                </p>
              ))}
            </div>
            {isPet && (
              <div>
                <div className="flex gap-2">
                  <input
                    {...petNameField.inputProps}
                    maxLength={40}
                    placeholder="Your pet's name"
                    aria-label="Your pet's name"
                    className="min-w-0 flex-1 rounded-md border border-white/20 bg-transparent px-3 py-2 text-sm"
                    aria-describedby={petNameField.hint ? "pet-name-hint" : undefined}
                    data-testid="ai-picture-pet-name"
                  />
                  <select
                    value={petPronouns}
                    onChange={(e) => setPetPronouns(e.target.value)}
                    aria-label="Your pet's pronouns"
                    className="rounded-md border border-white/20 bg-secondary px-2 py-2 text-sm"
                  >
                    {PRONOUN_PRESETS.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
                <NameFieldHint hint={petNameField.hint} id="pet-name-hint" />
              </div>
            )}
          </section>

          {loadFailed && (
            <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm" data-testid="ai-picture-load-error">
              We couldn't load this fact's choices.{" "}
              <button type="button" className="underline" onClick={retryLoad} data-testid="ai-picture-retry">Try again</button>
              {ownPhoto}
            </div>
          )}
          {options.isPending && <p className="text-sm text-muted-foreground"><BusyLabel>Loading this fact's choices…</BusyLabel></p>}

          {visuals && (
            <GagOptions step={step("gag")} who={whoWords} gags={visuals} selectedGagId={gagId} onSelect={(id) => { setGagId(id); setGagChosen(id); }} subjectName={shownName} subjectPronouns={drawn.pronouns} nameIsFallback={fallbackName} />
          )}

          {looks.data && (
            <div data-spot="look"><StylePicker
              step={step("style")} who={whoWords} looks={looks.data} value={lookStyleId} onChange={setLookStyleId}
              locked={lockedLooks}
              freePictureOpensLooks={options.data?.looks?.freePictureOpensLooks === true}
              onLockedLook={(look) => setUpgrade({ context: "look-ai-image", headline: lookOfferHeadline(look.label) })}
            /></div>
          )}

          {outfits.length > 0 && (
            <OutfitPicker
              step={step("outfit")} who={whoWords} outfits={outfits} kind={subject} value={outfit?.id ?? null} onChange={(id) => setOutfitId(id ?? undefined)}
              locked={outfitsLocked} freePictureOpensOutfits={options.data?.outfitAccess?.freePictureOpensOutfits === true}
              onLocked={offerOutfits} startOpen={outfitsOpen}
            />
          )}

          <section className="space-y-2">
            <StepHeading
              step={step("shape")}
              line={<span id="layout-ai-image-line">The AI draws your picture in this shape, and your Overhype starts in the same shape.</span>}
            >Layout</StepHeading>
            <AspectRatioToggle value={shape} onChange={setShape} examples={AI_IMAGE_LAYOUT_EXAMPLES} descriptionId="layout-ai-image-line" />
          </section>

          <section className="space-y-2">
            <StepHeading step={step("watermark")} line="Choose whether your AI Image carries the Overhype.me watermark.">Watermark</StepHeading>
            <div data-spot="watermark"><WatermarkCheckbox checked={includeWatermark} onChange={setIncludeWatermark} canRemove={canRemoveWatermark} onRequestUpgrade={() => setUpgrade({ context: "watermark-ai-image" })} /></div>
            <p className="text-xs text-muted-foreground">Every AI Image carries a small "Made with AI" mark.</p>
          </section>

          <section className="space-y-2" data-spot="make">
            <StepHeading step={step("make")} line="Check the cost, then tap Make it below. Drawing starts straight away.">Make it</StepHeading>
            <p className="text-sm" data-testid="ai-picture-cost">
              {options.data ? (
                <>Costs {options.data?.nextIsFree ? "your free AI Image" : "1 Hy"}. {canAfford ? `${credits - 1} Hy left after.` : ""}</>
              ) : null}
            </p>
            <p className="text-xs text-muted-foreground" data-testid="ai-picture-kept">
              {typicalMs !== null && <span data-testid="ai-picture-time">An AI Image usually takes {typicalWords(typicalMs)}. </span>}
              {typicalMs !== null ? "It's" : "Your AI Image is"} kept in your Library, private to you.
            </p>
            {someone && subject && tick && (
              <label className="flex items-start gap-2 text-sm" data-testid="ai-picture-consent">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" data-testid="ai-picture-consent-box" />
                <span>{tick?.[subject]}</span>
                <HelpTip passage="ai-images#why-do-i-have-to-tick-a-permission-box" label="the permission box" className="mt-0.5" />
              </label>
            )}
            {submitError && <p ref={shownError} role="alert" className="text-sm text-destructive">{submitError.text}</p>}
            {arriving && <p role="status" className="rounded-md border border-primary/40 bg-primary/5 p-3 text-sm" data-testid="hypium-arriving">{ON_ITS_WAY}</p>}
            {/* Out of credits: buy more, or Legendary which includes them (launch Phase 7, increment 4; Phase 17, increment 5). */}
            {outOfHypium && <OutOfCreditsOffer />}
            {wayAt === "make" && ownPhoto}
          </section>
        </>
      )}
      {upgrade && <UnifiedUpgradeModal open onClose={() => setUpgrade(null)} context={upgrade.context} headline={upgrade.headline} spot={upgrade.spot} />}
    </AiImageShell>
  );
}
