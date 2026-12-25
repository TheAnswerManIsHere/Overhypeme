import { useEffect, useMemo, useRef, useState } from "react";
import type { AspectRatio, MemeTextOptions, MyImageSource, ViewerContext } from "../../types";
import {
  UnifiedUpgradeModal,
  type UpgradeModalContext,
} from "../../../upgrade/UnifiedUpgradeModal";
import { VisibilityToggle } from "../../parts/VisibilityToggle";
import { PictureSource, type PictureSourceKind } from "@/components/making/PictureSource";
import { MakeBar, MakingShell, useShownWhenSaid } from "@/components/making/MakingShell";
import type { MemeDraft, MemeSource } from "../state/wizardStorage";
import type { WizardAction, WizardRuntimeState } from "../state/useWizardState";
import { LockedPreview } from "./LockedPreview";
import { AspectRatioToggle, layoutExamples } from "./AspectRatioToggle";
import { SelfUploadSourcePanel } from "./SelfUploadSourcePanel";
import { AiPictureSelector } from "./AiPictureSelector";
import { AdjustTextSheet } from "./AdjustTextSheet";
import { CaptionWhoControl, initialCaptionWho, type CaptionWho } from "./CaptionWhoControl";
import { FRIEND_PRONOUNS_DEFAULT } from "@/lib/pronouns";
import { wordsChangeWithPronouns } from "@/lib/render-fact";
import { useCaptionLayout } from "../../captionLayout";
import { AdvancedOptionsSheet } from "./AdvancedOptionsSheet";
import { intelligentSplit } from "./sliders/splitLogic";
import { saveFailureText } from "../util/saveErrorText";
import { LimitOffer } from "@/components/upgrade/LimitOffer";
import { throwFailure } from "@/lib/failure-copy";
import { buildSaveMemePayload } from "../util/saveMemePayload";
import { captionFontOf } from "../../captionFont";
import { CaptionFontStatus } from "../../parts/CaptionFontPicker";
import { useCaptionFont } from "@/lib/captionFontLoader";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { useReturnSpot } from "@/hooks/use-return-spot";
import { useStillThere } from "@/hooks/use-still-there";
import { track } from "@/lib/analytics";
import { useBuilderLayout } from "../../hooks/useWideBuilderLayout";
import { WatermarkCheckbox } from "../../parts/WatermarkCheckbox";
import { letUploadGo, memePhotoFor } from "@/lib/uploadsUnderWay";

/** The Layout step's three fixed examples (plan PLAN_LAYOUT_STEP.md). */
const MEME_LAYOUT_EXAMPLES = layoutExamples("meme");

interface Props {
  factId: string;
  factText: string;
  /** From `facts.split_token_index` when present — overrides the client-side `intelligentSplit` default. */
  factSplitTokenIndex?: number | null;
  viewerContext: ViewerContext;
  state: WizardRuntimeState;
  dispatch: (action: WizardAction) => void;
  /** The state was brought back from a draft, so its background may have gone since. */
  restored?: boolean;
  /** The meme is being sent; what it answers is called once it is made, even if the member has left. */
  onSending: () => () => void;
  /** A photo that was still uploading as the member left has arrived. */
  onLate: (choices: Partial<MemeDraft>) => void;
  /** Notify parent (wizard) when the save succeeds. */
  onSaved: (result: { memeId: string; permalinkUrl: string }) => void;
  /** The session has ended: saving asks for sign-in. */
  onRequestSignup: () => void;
  /** X, or Escape: back to the fact. */
  onClose: () => void;
  /** An AI Image instead of a photo: the drawing page. */
  onDraw: () => void;
  /** Whether AI has anything to draw for this fact. */
  drawable: boolean;
}

interface SaveMemeResponse {
  memeId: number | string;
  permalinkSlug: string;
  permalinkUrl: string;
}

/**
 * The meme builder's form, on its own page (`MakingShell`). Owns:
 *   - the picture: the member's own photo, or an AI Image they already have
 *   - aspect ratio, framing drag
 *   - name/pronouns inline fields
 *   - the collapsible panels (adjust text, advanced)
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
  state,
  dispatch,
  restored = false,
  onSending,
  onLate,
  onSaved,
  onRequestSignup,
  onClose,
  onDraw,
  drawable,
}: Props) {
  // The tier comes from the live auth state on every render (the builder's
  // host passes `roleToIdentity(role)`), and the builder mounts only once auth
  // has resolved, so "unregistered" here means signed out now, including a
  // session that ended while the builder was open.
  const signedIn = viewerContext.tier !== "unregistered";
  // Told, not derived — the same answer createMemeRecord will apply.
  const canSetPrivate = viewerContext.entitlements?.["meme_private_visibility"]?.allowed === true;
  const canRemoveWatermark = viewerContext.entitlements?.["remove_watermark"]?.allowed === true;
  // "Include Overhype.me watermark" (Q41): ticked every time a meme is started; an unfinished one comes back as it was left.
  const [includeWatermark, setIncludeWatermark] = useState(state.includeWatermark ?? true);
  // What is drawn: an account that may not remove it always gets it.
  const watermark = includeWatermark || !canRemoveWatermark;

  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeContext, setUpgradeContext] = useState<UpgradeModalContext>("private-meme");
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
  // the identity, or restored from a draft or an AI Image) over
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
  const { name, pronouns } = !signedIn
    ? opened
    : who === "someone" ? { name: friendName.trim(), pronouns: friendPronouns } : me;
  const asksPronouns = useMemo(() => wordsChangeWithPronouns(factText), [factText]);
  // Someone Else needs their name before the meme can be made, and says so.
  const captionNameMissing = signedIn && who === "someone" && !name;
  const [textOptions, setTextOptions] = useState<MemeTextOptions>(state.textOptions ?? {});
  const [selfUploadImage, setSelfUploadImage] = useState<MyImageSource | null>(
    state.source?.kind === "self-upload" ? state.source.image : null,
  );
  // The picker's own first pick, until the member chooses one.
  const [photoIsDefault, setPhotoIsDefault] = useState(state.sourceIsDefault ?? false);
  // The background they chose has gone: nothing is picked for them until they choose.
  const [chosenGone, setChosenGone] = useState(state.sourceGone ?? false);
  // One of the member's own AI pictures, when it is the background (launch Phase 7).
  const [aiPicture, setAiPicture] = useState<{ aiImageId: number; imageUrl: string } | null>(
    state.source?.kind === "ai-picture" ? { aiImageId: state.source.aiImageId, imageUrl: state.source.imageUrl } : null,
  );
  // Which source is chosen; a builder opened on an AI Image opens on that.
  const [pickerTab, setPickerTab] = useState<"photos" | "ai-images">(state.pickerTab ?? (state.source?.kind === "ai-picture" ? "ai-images" : "photos"));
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

  const source = useMemo<MemeSource | undefined>(
    () => aiPicture ? { kind: "ai-picture", ...aiPicture } : selfUploadImage ? { kind: "self-upload", image: selfUploadImage } : undefined,
    [aiPicture, selfUploadImage],
  );
  const sourceGone = chosenGone && !source;
  // Every choice, into the wizard's state, which keeps it as the draft.
  const chosenSplit = splitIndex === defaultSplitIndex ? undefined : splitIndex;
  useEffect(() => {
    dispatch({ type: "set", choices: {
      aspectRatio, framingOffset, name, pronouns, textOptions, isPublic, includeWatermark, pickerTab, photoTab,
      splitIndex: chosenSplit,
      ...(signedIn ? { captionWho: who, friendName, friendPronouns } : {}),
      source,
      sourceIsDefault: !aiPicture && photoIsDefault,
      sourceGone,
    } });
  }, [aspectRatio, framingOffset, name, pronouns, textOptions, isPublic, includeWatermark, pickerTab, photoTab, chosenSplit, signedIn, who, friendName, friendPronouns, source, sourceGone, aiPicture, photoIsDefault, dispatch]);

  // Task #507: previously this auto-picked `kind:"primary"` as the implicit
  // default. The profile photo is now just a tagged library entry, so the
  // MyImagePicker library tab auto-selects the first row (server sorts
  // is_profile DESC, created_at DESC) the moment it mounts — the parent
  // doesn't need to seed anything.

  // Background URL for the live preview. An AI Image is drawn here from its
  // unmarked picture, served to its owner only, like a photo; the marks are
  // drawn into the file only when Make my Overhype saves it (Issue #1399).
  // `aiPicture.imageUrl`, the marked copy, stays the picker's thumbnail.
  const backgroundUrl = useMemo(() => {
    if (aiPicture) return `/api/memes/ai-picture/${aiPicture.aiImageId}/original?factId=${encodeURIComponent(String(factId))}`;
    if (selfUploadImage) {
      return `/api/storage/objects${selfUploadImage.objectPath.replace(/^\/objects/, "")}`;
    }
    return null;
  }, [selfUploadImage, aiPicture, factId]);

  // Map split index into top/bottom text via the existing fact-text words.
  const memeTextOptions: MemeTextOptions = useMemo(() => {
    const words = factText.split(/\s+/).filter((w) => w);
    const safeSplit = Math.min(Math.max(splitIndex, 0), words.length);
    return {
      ...textOptions,
      topText: words.slice(0, safeSplit).join(" "),
      bottomText: words.slice(safeSplit).join(" "),
    };
  }, [textOptions, factText, splitIndex]);

  // The layout the preview is drawing, for the position sliders (#1260).
  const captionLayout = useCaptionLayout({ factText, name, pronouns, textOptions: memeTextOptions, aspectRatio, madeWithAi: !!aiPicture });

  const sourceSelected = !!selfUploadImage || !!aiPicture;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The meme is saved in the face the preview shows, so saving waits until
  // that face has loaded (names-and-fonts plan).
  const captionFontId = captionFontOf(textOptions);
  const captionFontStatus = useCaptionFont(captionFontId).status;
  const captionFontReady = captionFontStatus === "ready";

  // Choosing a photo makes it the background again. One still uploading when they went back to their AI Image is
  // their photo once it arrives, but the AI Image, chosen since, stays the background, on this page and in the draft.
  const handleSelfUploadImageSelect = (next: MyImageSource) => {
    if (pickerTab === "ai-images" && aiPicture) {
      setSelfUploadImage(next);
      setPhotoIsDefault(false);
      return;
    }
    if (!mounted.current) { onLate({ source: { kind: "self-upload", image: next }, sourceIsDefault: false, sourceGone: false }); return; }
    setAiPicture(null);
    setSelfUploadImage(next);
    setPhotoIsDefault(false);
    setChosenGone(false);
  };
  // The picker's own default pick never replaces an AI picture already used as the background.
  const handleSelfUploadImageAutoSelect = (next: MyImageSource) => {
    setSelfUploadImage(next);
    setPhotoIsDefault(true);
  };
  // Where the picture comes from. An AI Image already here is set aside for a photo and comes back; with none, AI means drawing one.
  const setAside = useRef<typeof aiPicture>(null);
  const chooseSource = (next: PictureSourceKind) => {
    if (next === "photo") {
      setAside.current = aiPicture;
      setAiPicture(null);
    } else {
      if (!setAside.current) { onDraw(); return; }
      setAiPicture(setAside.current);
    }
    setPickerTab(next === "photo" ? "photos" : "ai-images");
    setChosenGone(false);
  };
  const aiHere = !!aiPicture || !!setAside.current;
  const pickAiImage = (p: { aiImageId: number; imageUrl: string }) => {
    letUploadGo(memePhotoFor(factId));
    setAiPicture({ aiImageId: p.aiImageId, imageUrl: p.imageUrl });
    setPickerTab("ai-images");
    setChosenGone(false);
  };
  // A background brought back that has since gone is asked for again.
  const [broughtBack] = useState(restored ? backgroundUrl : null);
  useStillThere(broughtBack, () => {
    if (backgroundUrl !== broughtBack) return;
    setChosenGone(!!aiPicture || !photoIsDefault);
    setAiPicture(null);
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
    const made = onSending();
    try {
      const payload = buildSaveMemePayload({
        state: {
          // The background on screen: the wizard's copy follows a render later.
          source,
          aspectRatio,
          framingOffset,
          name,
          pronouns,
          textOptions: memeTextOptions,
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
      const res = await fetch("/api/memes", {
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
      const body = (await res.json()) as SaveMemeResponse;
      track("meme_made");
      made();
      // Left since: they are not brought back for it.
      if (!mounted.current) return;
      setSaving(false);
      onSaved({
        memeId: String(body.memeId),
        permalinkUrl: body.permalinkUrl,
      });
    } catch (err) {
      setSaving(false);
      setSaveError(saveFailureText(err));
      setSaveFailure(err);
    }
  };

  const handleMakeMyMeme = async () => {
    if (!sourceSelected || saving || !captionFontReady || captionNameMissing) return;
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
      textOptions={memeTextOptions}
      aspectRatio={aspectRatio}
      framingOffset={framingOffset}
      onFramingChange={setFramingOffset}
      fill={wide}
      includeWatermark={watermark}
      madeWithAi={!!aiPicture}
    />
  );

  const controls = (
    <>
      <PictureSource value={pickerTab === "photos" ? "photo" : "ai"} onChange={chooseSource} drawable={drawable || aiHere} alreadyDrawn={aiHere} />
      {/* With nothing to draw, the AI choice is off, and the AI Images they already have of this fact are offered here. */}
      {signedIn && !drawable && !aiHere && <AiPictureSelector factId={factId} selectedAiImageId={null} onPicture={pickAiImage} drawnOnly />}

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

      <section className="space-y-1.5" data-testid="meme-layout">
        <h3 className="text-xs uppercase tracking-wider text-muted-foreground">Layout</h3>
        <p id="layout-meme-line" className="text-xs text-muted-foreground">
          Your picture fills this shape. If any edges are cropped, drag the picture in the preview to choose what shows.
        </p>
        <AspectRatioToggle value={aspectRatio} onChange={setAspectRatio} examples={MEME_LAYOUT_EXAMPLES} descriptionId="layout-meme-line" />
      </section>

      <div hidden={pickerTab !== "photos"}>
        <SelfUploadSourcePanel
          factId={factId}
          selected={selfUploadImage}
          onSelect={handleSelfUploadImageSelect}
          onAutoSelect={sourceGone ? null : handleSelfUploadImageAutoSelect}
          initialTab={photoTab}
          onTabChange={setPhotoTab}
        />
      </div>
      {pickerTab === "ai-images" && (
        <div className="space-y-3">
          <AiPictureSelector
            factId={factId}
            selectedAiImageId={aiPicture?.aiImageId ?? null}
            onPicture={pickAiImage}
          />
          {drawable && <button type="button" onClick={onDraw} className="text-sm underline" data-testid="builder-draw-new">Draw a new one, 1 Hy</button>}
        </div>
      )}

      <AdjustTextSheet
        factText={factText}
        defaultSplitIndex={defaultSplitIndex}
        splitIndex={splitIndex}
        onSplitChange={setSplitIndex}
        textOptions={textOptions}
        onTextOptionsChange={setTextOptions}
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
            setUpgradeContext("private-meme");
            setUpgradeOpen(true);
          }}
        /></div>
        <div data-spot="watermark"><WatermarkCheckbox
          checked={includeWatermark}
          onChange={setIncludeWatermark}
          canRemove={canRemoveWatermark}
          onRequestUpgrade={() => {
            setUpgradeContext("watermark-meme");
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
        testId="meme-builder-wizard"
        closeTestId="wizard-close"
        reportTestId="wizard-report-bug"
        preview={preview}
        wide={wide}
        foot={<MakeBar label="Make my Overhype" onPress={() => void handleMakeMyMeme()} reason={reason} busy={saving && <BusyLabel>Working…</BusyLabel>} />}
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
