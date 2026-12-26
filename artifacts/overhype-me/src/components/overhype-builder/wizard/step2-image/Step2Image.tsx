import { useEffect, useMemo, useRef, useState } from "react";
import type { AspectRatio, OverhypeTextOptions, MyImageSource, ViewerContext } from "../../types";
import {
  UnifiedUpgradeModal,
  type UpgradeModalContext,
} from "../../../upgrade/UnifiedUpgradeModal";
import { VisibilityToggle } from "../../parts/VisibilityToggle";
import { MakeBar, MakingShell, useShownWhenSaid } from "@/components/making/MakingShell";
import type { OverhypeDraft, OverhypeSource, OpeningPicture } from "../state/wizardStorage";
import type { WizardAction, WizardRuntimeState } from "../state/useWizardState";
import { LockedPreview } from "./LockedPreview";
import { AspectRatioToggle, layoutExamples } from "./AspectRatioToggle";
import { SelfUploadSourcePanel } from "./SelfUploadSourcePanel";
import { AdjustTextSheet } from "./AdjustTextSheet";
import { CaptionWhoControl, initialCaptionWho, type CaptionWho } from "./CaptionWhoControl";
import { filterNameInput, normalizePersonalName } from "@workspace/api-zod";
import { FRIEND_PRONOUNS_DEFAULT } from "@/lib/pronouns";
import { wordsChangeWithPronouns } from "@/lib/render-fact";
import { smallestOnPicture, useCaptionLayout, useClearPlacement } from "../../captionLayout";
import { AdvancedOptionsSheet } from "./AdvancedOptionsSheet";
import { intelligentSplit } from "./sliders/splitLogic";
import { saveFailureText } from "../util/saveErrorText";
import { LimitOffer } from "@/components/upgrade/LimitOffer";
import { readFailure, throwFailure } from "@/lib/failure-copy";
import { buildSaveOverhypePayload } from "../util/saveOverhypePayload";
import { captionFontOf } from "../../captionFont";
import { CaptionFontStatus } from "../../parts/CaptionFontPicker";
import { useCaptionFont } from "@/lib/captionFontLoader";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { useReturnSpot } from "@/hooks/use-return-spot";
import { useStillThere } from "@/hooks/use-still-there";
import { track } from "@/lib/analytics";
import { useBuilderLayout } from "../../hooks/useWideBuilderLayout";
import { WatermarkCheckbox } from "../../parts/WatermarkCheckbox";

/** The Layout step's three fixed examples (plan PLAN_LAYOUT_STEP.md). */
/** The save's refusals that are about the chosen photo itself: sending it again can never work. */
const PHOTO_UNUSABLE = new Set(["friend_photo_closed", "photo_refused", "upload_not_owned"]);

const OVERHYPE_LAYOUT_EXAMPLES = layoutExamples("overhype");

interface Props {
  factId: string;
  factText: string;
  /** From `facts.split_token_index` when present — overrides the client-side `intelligentSplit` default. */
  factSplitTokenIndex?: number | null;
  viewerContext: ViewerContext;
  /** The AI Image the words go on: its picture, shape, name and pronouns are settled, so nothing asks for them. Without one, the member's own photo. */
  picture?: OpeningPicture;
  /** That picture is no longer there. */
  onPictureGone?: () => void;
  state: WizardRuntimeState;
  dispatch: (action: WizardAction) => void;
  /** The state came from a draft or the drawing form, so its background may have gone since. */
  restored?: boolean;
  /** The Overhype is being sent; what it answers is called once it is made, even if the member has left. */
  onSending: () => () => void;
  /** A photo that was still uploading as the member left has arrived. */
  onLate: (choices: Partial<OverhypeDraft>) => void;
  /** Notify parent (wizard) when the save succeeds. */
  onSaved: (result: { overhypeId: string; permalinkUrl: string }) => void;
  /** The session has ended: saving asks for sign-in. */
  onRequestSignup: () => void;
  /** X, or Escape: back to the fact. */
  onClose: () => void;
  /** Whether AI has anything to draw for this fact. */
  drawable: boolean;
}

interface SaveOverhypeResponse {
  overhypeId: number | string;
  permalinkSlug: string;
  permalinkUrl: string;
}

/**
 * The Overhype builder's form, on its own page (`MakingShell`). Owns:
 *   - on the member's own photo: the photo, who it is about, the layout and framing
 *   - on an AI Image: none of those, which came with the picture; the text controls, open
 *   - the text controls and the advanced options
 *   - "Make my Overhype" save flow (saved directly)
 *
 * Live re-renders flow directly into `LockedPreview` — `LivePreview` coalesces
 * rapid prop changes via `requestAnimationFrame` so the canvas stays at 60fps
 * without us needing a state-level debounce.
 */
export function Step2Image({
  factId,
  factText,
  factSplitTokenIndex,
  viewerContext,
  picture,
  onPictureGone,
  state,
  dispatch,
  restored = false,
  onSending,
  onLate,
  onSaved,
  onRequestSignup,
  onClose,
  drawable,
}: Props) {
  // The tier comes from the live auth state on every render (the builder's
  // host passes `roleToIdentity(role)`), and the builder mounts only once auth
  // has resolved, so "unregistered" here means signed out now, including a
  // session that ended while the builder was open.
  const signedIn = viewerContext.tier !== "unregistered";
  // Told, not derived — the same answer createOverhypeRecord will apply.
  const canSetPrivate = viewerContext.entitlements?.["overhype_private_visibility"]?.allowed === true;
  const canRemoveWatermark = viewerContext.entitlements?.["remove_watermark"]?.allowed === true;
  // "Include Overhype.me watermark" (Q41): ticked every time an Overhype is started; an unfinished one comes back as it was left.
  const [includeWatermark, setIncludeWatermark] = useState(state.includeWatermark ?? true);
  // What is drawn: an account that may not remove it always gets it.
  const watermark = includeWatermark || !canRemoveWatermark;

  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeContext, setUpgradeContext] = useState<UpgradeModalContext>("private-overhype");
  const [isPublic, setIsPublic] = useState(state.isPublic ?? true);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(state.aspectRatio ?? "landscape");
  // Issue #850, amendment 1 (Q31: 1): whichever arrangement shows the picture
  // larger wins, for this screen and this shape.
  const wide = useBuilderLayout(aspectRatio) === "wide";
  const [framingOffset, setFramingOffset] = useState<{ x: number; y: number }>(
    state.framingOffset ?? { x: 0, y: 0 },
  );
  // The caption the builder opened with: the wizard state's name/pronouns
  // (seeded from `initialName`/`initialPronouns`, which callers wire up from
  // the identity, or restored from a draft) over
  // viewerContext, which carries only a signed-in account's.
  const [opened] = useState(() => ({
    name: state.name ?? viewerContext.name ?? "",
    pronouns: state.pronouns ?? viewerContext.pronouns ?? "he/him",
  }));
  // Whose name the caption carries (launch Phase 6, increment 3; Q15): a
  // signed-in builder offers Me, the account's own name and pronouns, or
  // Someone Else, with a name and pronouns the member gives. It starts as
  // the draft left it, or on the caption it opened with; an edit is kept in the draft and sent with the
  // save, and changes neither the member's profile nor a picture's recorded
  // subject. Signed out, the caption stays the one it opened with.
  const accountName = viewerContext.name?.trim() ?? "";
  const accountPronouns = viewerContext.pronouns ?? opened.pronouns;
  const me = useMemo(
    () => (accountName ? { name: accountName, pronouns: accountPronouns } : opened),
    [accountName, accountPronouns, opened],
  );
  const [who, setWho] = useState<CaptionWho>(() => (signedIn ? state.captionWho ?? initialCaptionWho(opened, me) : "me"));
  const [friendName, setFriendName] = useState(state.friendName ?? (who === "someone" ? opened.name : ""));
  const [friendPronouns, setFriendPronouns] = useState(state.friendPronouns ?? (who === "someone" ? opened.pronouns : FRIEND_PRONOUNS_DEFAULT));
  // An AI Image is about whoever it was drawn as, whatever the account says now; one that recorded nobody is the member's own.
  const drawnName = normalizePersonalName(filterNameInput(picture?.caption?.name ?? "").value);
  const { name, pronouns } = drawnName ? { name: drawnName, pronouns: picture?.caption?.pronouns ?? FRIEND_PRONOUNS_DEFAULT }
    : picture ? me
    : !signedIn ? opened
    : who === "someone" ? { name: friendName.trim(), pronouns: friendPronouns } : me;
  const asksPronouns = useMemo(() => wordsChangeWithPronouns(factText), [factText]);
  // Someone Else needs their name before the Overhype can be made, and says so.
  const captionNameMissing = !picture && signedIn && who === "someone" && !name;
  const [textOptions, setTextOptions] = useState<OverhypeTextOptions>(state.textOptions ?? {});
  const [selfUploadImage, setSelfUploadImage] = useState<MyImageSource | null>(
    state.source?.kind === "self-upload" ? state.source.image : null,
  );
  // The photo chosen now, for an answer about the one a save sent.
  const chosenPath = useRef<string | undefined>(undefined);
  chosenPath.current = selfUploadImage?.objectPath;
  // The picker's own first pick, until the member chooses one.
  const [photoIsDefault, setPhotoIsDefault] = useState(state.sourceIsDefault ?? false);
  // The background they chose has gone: nothing is picked for them until they choose.
  const [chosenGone, setChosenGone] = useState(state.sourceGone ?? false);
  const [photoTab, setPhotoTab] = useState(state.photoTab ?? "library");
  const [saveError, setSaveError] = useState<string | null>(null);
  // The failed save itself, for the Legendary offer beside a daily limit (Phase 17, increment 5).
  const [saveFailure, setSaveFailure] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const shownWhenSaid = useShownWhenSaid(saveError);

  const defaultSplitIndex = useMemo(
    () => factSplitTokenIndex ?? intelligentSplit(factText),
    [factSplitTokenIndex, factText],
  );
  // Part of the draft, so leaving for the picture flow and coming back keeps it.
  const [splitIndex, setSplitIndex] = useState(state.splitIndex ?? defaultSplitIndex);

  const source = useMemo<OverhypeSource | undefined>(
    () => picture ? { kind: "ai-picture", aiImageId: picture.aiImageId, imageUrl: picture.imageUrl } : selfUploadImage ? { kind: "self-upload", image: selfUploadImage } : undefined,
    [picture, selfUploadImage],
  );
  const sourceGone = chosenGone && !source;
  // Every choice, into the wizard's state, which keeps it as the draft.
  const chosenSplit = splitIndex === defaultSplitIndex ? undefined : splitIndex;
  useEffect(() => {
    dispatch({ type: "set", choices: {
      aspectRatio, framingOffset, name, pronouns, textOptions, isPublic, includeWatermark, photoTab,
      splitIndex: chosenSplit,
      ...(signedIn && !picture ? { captionWho: who, friendName, friendPronouns } : {}),
      source,
      sourceIsDefault: !picture && photoIsDefault,
      sourceGone,
    } });
  }, [aspectRatio, framingOffset, name, pronouns, textOptions, isPublic, includeWatermark, photoTab, chosenSplit, signedIn, who, friendName, friendPronouns, source, sourceGone, picture, photoIsDefault, dispatch]);

  // Task #507: previously this auto-picked `kind:"primary"` as the implicit
  // default. The profile photo is now just a tagged library entry, so the
  // MyImagePicker library tab auto-selects the first row (server sorts
  // is_profile DESC, created_at DESC) the moment it mounts — the parent
  // doesn't need to seed anything.

  // Background URL for the live preview. An AI Image is drawn here from its
  // unmarked picture, served to its owner only, like a photo; the marks are
  // drawn into the file only when Make my Overhype saves it (Issue #1399).
  const backgroundUrl = useMemo(() => {
    if (picture) return `/api/overhypes/ai-picture/${picture.aiImageId}/original?factId=${encodeURIComponent(String(factId))}`;
    if (selfUploadImage) {
      return `/api/storage/objects${selfUploadImage.objectPath.replace(/^\/objects/, "")}`;
    }
    return null;
  }, [selfUploadImage, picture, factId]);

  // Map split index into top/bottom text via the existing fact-text words.
  const chosenTextOptions: OverhypeTextOptions = useMemo(() => {
    const words = factText.split(/\s+/).filter((w) => w);
    const safeSplit = Math.min(Math.max(splitIndex, 0), words.length);
    return {
      ...textOptions,
      topText: words.slice(0, safeSplit).join(" "),
      bottomText: words.slice(safeSplit).join(" "),
    };
  }, [textOptions, factText, splitIndex]);

  // On an AI Image whose heads and bubbles are known, the words open clear of them until the member moves them (PLAN_ONE_BUILDER.md, increment 7).
  const [pictureSize, setPictureSize] = useState<{ w: number; h: number } | null>(null);
  const [pictureFailed, setPictureFailed] = useState(false);
  const [pictureTry, setPictureTry] = useState(0);
  const { placement, waiting: placing } = useClearPlacement({
    factText, name, pronouns, textOptions: chosenTextOptions, aspectRatio, madeWithAi: !!picture,
    boxes: picture?.boxes ?? null, picture: pictureSize, framingOffset,
  });
  const overhypeTextOptions = useMemo(() => ({ ...chosenTextOptions, ...placement }), [chosenTextOptions, placement]);
  // A smaller size kept from before is still one that can be come back to.
  const [keptSize] = useState(state.textOptions?.fontSize ?? Infinity);

  // The layout the preview is drawing, for the position sliders (#1260).
  const captionLayout = useCaptionLayout({ factText, name, pronouns, textOptions: overhypeTextOptions, aspectRatio, madeWithAi: !!picture });

  const sourceSelected = !!source;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The Overhype is saved in the face the preview shows, so saving waits until
  // that face has loaded (names-and-fonts plan).
  const captionFontId = captionFontOf(textOptions);
  const captionFontStatus = useCaptionFont(captionFontId).status;
  const captionFontReady = captionFontStatus === "ready";

  const handleSelfUploadImageSelect = (next: MyImageSource) => {
    if (!selfUploadImage) setSaveError(null);
    if (!mounted.current) { onLate({ source: { kind: "self-upload", image: next }, sourceIsDefault: false, sourceGone: false }); return; }
    setSelfUploadImage(next);
    setPhotoIsDefault(false);
    setChosenGone(false);
  };
  // The picker's own default pick, not a choice.
  const handleSelfUploadImageAutoSelect = (next: MyImageSource) => {
    setSelfUploadImage(next);
    setPhotoIsDefault(true);
  };
  // A background brought back that has since gone is asked for again.
  const [broughtBack] = useState(restored ? backgroundUrl : null);
  useStillThere(broughtBack, () => {
    if (backgroundUrl !== broughtBack) return;
    if (picture) { onPictureGone?.(); return; }
    setChosenGone(!photoIsDefault);
    setSelfUploadImage(null);
  });
  // Back at the control they left by.
  useReturnSpot(true);

  const save = async () => {
    // The create request carries the visitor's name and pronouns, so it goes
    // only from a resolved, signed-in session (#724). A selected photo is not
    // proof of sign-in: a draft restored after the session ended can hold one.
    if (!signedIn) {
      onRequestSignup();
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSaveFailure(null);
    const sentPath = selfUploadImage?.objectPath;
    const made = onSending();
    try {
      const payload = buildSaveOverhypePayload({
        state: {
          // The background on screen: the wizard's copy follows a render later.
          source,
          aspectRatio,
          framingOffset,
          name,
          pronouns,
          textOptions: overhypeTextOptions,
          // A Private choice the account can no longer make (the entitlement
          // was revoked, or a draft restored on an account without it) saves
          // public, as the control shows, rather than a request the server
          // refuses (#432). The stored choice is kept, so it returns if the
          // entitlement does.
          isPublic: isPublic || !canSetPrivate,
        },
        factId: Number(factId),
        watermark,
      });
      if (!payload) {
        setSaving(false);
        setSaveError("Pick a photo first.");
        return;
      }
      const res = await fetch("/api/overhypes", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        if (res.status === 401) {
          setSaving(false);
          onRequestSignup();
          return;
        }
        await throwFailure(res);
      }
      const body = (await res.json()) as SaveOverhypeResponse;
      track("overhype_made");
      made();
      // Left since: they are not brought back for it.
      if (!mounted.current) return;
      setSaving(false);
      onSaved({
        overhypeId: String(body.overhypeId),
        permalinkUrl: body.permalinkUrl,
      });
    } catch (err) {
      setSaving(false);
      // Refused for the photo itself: it is asked for again, with everything else kept, unless they have already chosen another.
      const photoRefused = !picture && PHOTO_UNUSABLE.has(readFailure(err).code ?? "");
      const replaced = photoRefused && !!chosenPath.current && chosenPath.current !== sentPath;
      if (photoRefused && !replaced) { setChosenGone(true); setSelfUploadImage(null); }
      setSaveError(replaced ? "Your Overhype wasn't made: the photo you had before can't be used. Make it again with the one you've chosen since." : saveFailureText(err));
      setSaveFailure(err);
    }
  };

  const handleMakeMyOverhype = async () => {
    if (!sourceSelected || saving || !captionFontReady || placing || captionNameMissing) return;
    await save();
  };

  // The controls and the make button are the same in both layouts; only
  // where they sit changes (Issue #850). Step2Image stays mounted across a
  // layout switch, so every choice held here carries over.

  const preview = (
    <LockedPreview
      factText={factText}
      name={name}
      pronouns={pronouns}
      backgroundUrl={backgroundUrl}
      textOptions={overhypeTextOptions}
      aspectRatio={aspectRatio}
      framingOffset={framingOffset}
      onFramingChange={setFramingOffset}
      fill={wide}
      includeWatermark={watermark}
      madeWithAi={!!picture}
      onPicture={setPictureSize}
      onPictureFailed={setPictureFailed}
      pictureTry={pictureTry}
      captionWaiting={placing}
    />
  );

  const controls = (
    <>
      {!picture && (
        <>
          {!drawable && (
            <p className="text-sm text-muted-foreground" data-testid="photo-only">This fact's visuals aren't ready yet, so AI can't draw it. Your own photo works now.</p>
          )}

          <SelfUploadSourcePanel
            factId={factId}
            selected={selfUploadImage}
            onSelect={handleSelfUploadImageSelect}
            onAutoSelect={sourceGone ? null : handleSelfUploadImageAutoSelect}
            initialTab={photoTab}
            onTabChange={setPhotoTab}
          />

          {signedIn && (
            <CaptionWhoControl
              who={who}
              onWho={setWho}
              friendName={friendName}
              onFriendName={setFriendName}
              friendPronouns={friendPronouns}
              onFriendPronouns={setFriendPronouns}
              asksPronouns={asksPronouns}
            />
          )}

          <section className="space-y-1.5" data-testid="overhype-layout">
            <h3 className="text-xs uppercase tracking-wider text-muted-foreground">Layout</h3>
            <p id="layout-overhype-line" className="text-xs text-muted-foreground">
              Your picture fills this shape. If any edges are cropped, drag the picture in the preview to choose what shows.
            </p>
            <AspectRatioToggle value={aspectRatio} onChange={setAspectRatio} examples={OVERHYPE_LAYOUT_EXAMPLES} descriptionId="layout-overhype-line" />
          </section>
        </>
      )}

      <AdjustTextSheet
        alwaysOpen={!!picture}
        factText={factText}
        defaultSplitIndex={defaultSplitIndex}
        splitIndex={splitIndex}
        onSplitChange={setSplitIndex}
        // As drawn, so the first change to any of the three settles them all.
        textOptions={placement ? { ...textOptions, ...placement } : textOptions}
        onTextOptionsChange={setTextOptions}
        waiting={placing}
        smallestSize={picture && Math.min(smallestOnPicture(captionLayout, aspectRatio), keptSize)}
        captionLayout={captionLayout}
        aspectRatio={aspectRatio}
      />

      <AdvancedOptionsSheet value={textOptions} onChange={setTextOptions} />

      {/* Saving waits for the caption face; when it is slow or fails, say
          so here, outside the collapsed Advanced options (Codex, PR #844). */}
      <CaptionFontStatus id={captionFontId} otherStylesHint="under Advanced options" />

      <section className="space-y-2" aria-label="Sharing">
        <div data-spot="visibility"><VisibilityToggle
          isPublic={isPublic}
          onChange={setIsPublic}
          canSetPrivate={canSetPrivate}
          onRequestUpgrade={() => {
            setUpgradeContext("private-overhype");
            setUpgradeOpen(true);
          }}
        /></div>
        <div data-spot="watermark"><WatermarkCheckbox
          checked={includeWatermark}
          onChange={setIncludeWatermark}
          canRemove={canRemoveWatermark}
          onRequestUpgrade={() => {
            setUpgradeContext("watermark-overhype");
            setUpgradeOpen(true);
          }}
        /></div>
      </section>

      {/* Always here, so a member who left by the daily limit's offer comes back to it even once buying has removed it. */}
      <div ref={shownWhenSaid} data-spot="make" className="space-y-2">
        {saveError && (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {saveError}
          </p>
        )}
        {saveError && <LimitOffer failure={saveFailure} />}
      </div>
    </>
  );

  // Why Make my Overhype cannot be pressed, in one line beside it (walk item W5).
  const reason = !sourceSelected ? "Choose a photo to make your Overhype."
    : captionNameMissing ? "Give their name to make the Overhype."
    : captionFontStatus === "loading" ? <BusyLabel>Loading this caption style…</BusyLabel>
    : captionFontStatus === "failed" ? "This caption style didn't load. Try again, or pick another under Advanced options."
    : placing && pictureFailed ? (
      <>Your AI Image didn't load. <button type="button" className="underline underline-offset-2 hover:text-white" onClick={() => setPictureTry((n) => n + 1)}>Try again</button></>
    )
    : placing ? <BusyLabel>Placing the words…</BusyLabel>
    : null;

  // One tree for both layouts: every element keeps its type and position, and
  // only classes change, so turning the screen rebuilds nothing — not the
  // photo panel mid-upload, not an open options panel (PR #1252's build report).
  return (
    <>
      <MakingShell
        title="Build your Overhype"
        closeLabel="Close Overhype builder"
        onClose={onClose}
        signedIn={signedIn}
        testId="overhype-builder-wizard"
        closeTestId="wizard-close"
        reportTestId="wizard-report-bug"
        preview={preview}
        wide={wide}
        foot={<MakeBar label="Make my Overhype" onPress={() => void handleMakeMyOverhype()} reason={reason} busy={saving && <BusyLabel>Working…</BusyLabel>} />}
      >
        {controls}
      </MakingShell>
      <UnifiedUpgradeModal
        open={upgradeOpen}
        onClose={() => setUpgradeOpen(false)}
        context={upgradeContext}
      />
    </>
  );
}
