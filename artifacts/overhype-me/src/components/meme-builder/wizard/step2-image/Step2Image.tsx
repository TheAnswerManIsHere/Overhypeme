import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { AspectRatio, MemeTextOptions, MyImageSource, ViewerContext } from "../../types";
import {
  UnifiedUpgradeModal,
  type UpgradeModalContext,
} from "../../../upgrade/UnifiedUpgradeModal";
import { VisibilityToggle } from "../../parts/VisibilityToggle";
import { WizardPrimaryAction } from "../WizardPrimaryAction";
import type { MemeSource } from "../state/wizardStorage";
import type { WizardAction, WizardRuntimeState } from "../state/useWizardState";
import { LockedPreview } from "./LockedPreview";
import { AspectRatioToggle, layoutExamples } from "./AspectRatioToggle";
import { SelfUploadSourcePanel } from "./SelfUploadSourcePanel";
import { AiPictureSelector } from "./AiPictureSelector";
import { GuestPhotoSignupPanel } from "./GuestPhotoSignupPanel";
import { AdjustTextSheet } from "./AdjustTextSheet";
import { CaptionWhoControl, initialCaptionWho, type CaptionWho } from "./CaptionWhoControl";
import { FRIEND_PRONOUNS_DEFAULT } from "@/lib/pronouns";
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
import { useReturnSpot } from "@/hooks/use-return-spot";
import { useStillThere } from "@/hooks/use-still-there";
import { track } from "@/lib/analytics";
import { useBuilderLayout } from "../../hooks/useWideBuilderLayout";
import { WatermarkCheckbox } from "../../parts/WatermarkCheckbox";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import { Scroller } from "@/components/ui/Scroller";

/** The Layout step's three fixed examples (plan PLAN_LAYOUT_STEP.md). */
const MEME_LAYOUT_EXAMPLES = layoutExamples("meme");

/**
 * Stacked: how far the controls must stay clear of the fixed action bar, one
 * row per bar height (it gains the visibility row for a registered member).
 * The bottom padding and the scroll padding come from the same row so they
 * cannot drift apart.
 */
const BAR_CLEARANCE = {
  short: { padding: "pb-24", scroll: "scroll-pb-24" },
  tall: { padding: "pb-56", scroll: "scroll-pb-56" },
} as const;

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
  /** Notify parent (wizard) when the save succeeds. */
  onSaved: (result: { memeId: string; permalinkUrl: string }) => void;
  /** Notify parent when the user requests signup (anonymous taps "Your photo"). */
  onRequestSignup: () => void;
}

interface SaveMemeResponse {
  memeId: number | string;
  permalinkSlug: string;
  permalinkUrl: string;
}

/**
 * Step 2 — image flow. Owns:
 *   - photo selection (the user's own photo is the only source)
 *   - aspect ratio, framing drag
 *   - name/pronouns inline fields
 *   - bottom-sheet drawers (adjust text, advanced)
 *   - "Make my meme" save flow (saved directly)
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
  onSaved,
  onRequestSignup,
}: Props) {
  const [, navigate] = useLocation();
  const tier = viewerContext.tier;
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
  // the identity, or restored from a draft or an Overhype's hand-off) over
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
  const offersWho = tier !== "unregistered";
  const accountName = viewerContext.name?.trim() ?? "";
  const accountPronouns = viewerContext.pronouns ?? opened.pronouns;
  const me = useMemo(
    () => (accountName ? { name: accountName, pronouns: accountPronouns } : opened),
    [accountName, accountPronouns, opened],
  );
  const [who, setWho] = useState<CaptionWho>(() => (offersWho ? state.captionWho ?? initialCaptionWho(opened, me) : "me"));
  const [friendName, setFriendName] = useState(state.friendName ?? (who === "someone" ? opened.name : ""));
  const [friendPronouns, setFriendPronouns] = useState(state.friendPronouns ?? (who === "someone" ? opened.pronouns : FRIEND_PRONOUNS_DEFAULT));
  const { name, pronouns } = !offersWho
    ? opened
    : who === "someone" ? { name: friendName.trim(), pronouns: friendPronouns } : me;
  // Someone Else needs their name before the meme can be made, and says so.
  const captionNameMissing = offersWho && who === "someone" && !name;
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
  // A builder opened on an Overhype ("Turn this into a meme") opens on that tab.
  const [pickerTab, setPickerTab] = useState<"photos" | "overhypes">(state.pickerTab ?? (state.source?.kind === "ai-picture" ? "overhypes" : "photos"));
  const [photoTab, setPhotoTab] = useState(state.photoTab ?? "library");
  const [saveError, setSaveError] = useState<string | null>(null);
  // The failed save itself, for the Legendary offer beside a daily limit (Phase 17, increment 5).
  const [saveFailure, setSaveFailure] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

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
      ...(offersWho ? { captionWho: who, friendName, friendPronouns } : {}),
      source,
      sourceIsDefault: !aiPicture && photoIsDefault,
      sourceGone,
    } });
  }, [aspectRatio, framingOffset, name, pronouns, textOptions, isPublic, includeWatermark, pickerTab, photoTab, chosenSplit, offersWho, who, friendName, friendPronouns, source, sourceGone, aiPicture, photoIsDefault, dispatch]);

  // Task #507: previously this auto-picked `kind:"primary"` as the implicit
  // default. The profile photo is now just a tagged library entry, so the
  // MyImagePicker library tab auto-selects the first row (server sorts
  // is_profile DESC, created_at DESC) the moment it mounts — the parent
  // doesn't need to seed anything.

  // Background URL for the live preview. An Overhype is drawn here from its
  // unmarked picture, served to its owner only, like a photo; the marks are
  // drawn into the file only when Make my meme saves it (Issue #1399).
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
  // The tier comes from the live auth state on every render (the builder's
  // host passes `roleToIdentity(role)`), and the builder mounts only once auth
  // has resolved, so "unregistered" here means signed out now, including a
  // session that ended while the builder was open.
  const signedIn = tier !== "unregistered";
  // The meme is saved in the face the preview shows, so saving waits until
  // that face has loaded (names-and-fonts plan).
  const captionFontId = captionFontOf(textOptions);
  const captionFontReady = useCaptionFont(captionFontId).status === "ready";

  // Choosing a photo makes it the background again.
  const handleSelfUploadImageSelect = (next: MyImageSource) => {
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

  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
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
      navigate(body.permalinkUrl);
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

  // The controls and the commit action are the same in both layouts; only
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
      {offersWho && (
        <CaptionWhoControl
          who={who}
          onWho={setWho}
          friendName={friendName}
          onFriendName={setFriendName}
          friendPronouns={friendPronouns}
          onFriendPronouns={setFriendPronouns}
        />
      )}

      <section className="space-y-1.5" data-testid="meme-layout">
        <h3 className="text-xs uppercase tracking-wider text-muted-foreground">Layout</h3>
        <p id="layout-meme-line" className="text-xs text-muted-foreground">
          Your picture fills this shape. If any edges are cropped, drag the picture in the preview to choose what shows.
        </p>
        <AspectRatioToggle value={aspectRatio} onChange={setAspectRatio} examples={MEME_LAYOUT_EXAMPLES} descriptionId="layout-meme-line" />
      </section>

      {tier === "unregistered" ? (
        <GuestPhotoSignupPanel />
      ) : (
        <>
          {/* The picker's two tabs (plan PLAN_PHASE7_OVERHYPES.md §8): your
              photos, or the Overhypes you made of this fact. */}
          <div role="tablist" onKeyDown={rovingKeys} aria-label="Background" className="flex gap-1 rounded-xl border border-border/60 bg-secondary p-1">
            {(["photos", "overhypes"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={pickerTab === t}
                tabIndex={rovingTabIndex(pickerTab === t)}
                onClick={() => setPickerTab(t)}
                className={`h-9 flex-1 rounded-[10px] font-display text-xs font-bold uppercase tracking-widest ${pickerTab === t ? "border border-border/40 bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                data-testid={`picker-tab-${t}`}
              >
                {t === "photos" ? "Photos" : "Overhypes"}
              </button>
            ))}
          </div>
          <div hidden={pickerTab !== "photos"} role="tabpanel" data-spot="photo">
            <SelfUploadSourcePanel
              factId={factId}
              selected={selfUploadImage}
              onSelect={handleSelfUploadImageSelect}
              onAutoSelect={sourceGone ? null : handleSelfUploadImageAutoSelect}
              initialTab={photoTab}
              onTabChange={setPhotoTab}
            />
          </div>
          {pickerTab === "overhypes" && (
            <div role="tabpanel">
              <AiPictureSelector
                factId={factId}
                selectedAiImageId={aiPicture?.aiImageId ?? null}
                onPicture={(p) => { setAiPicture(p); setChosenGone(false); }}
              />
            </div>
          )}
        </>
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

      {saveError && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {saveError}
        </p>
      )}
      {saveError && <div data-spot="make"><LimitOffer failure={saveFailure} /></div>}
    </>
  );

  const action = (
    <WizardPrimaryAction
      writes
      label="Make my meme"
      onClick={handleMakeMyMeme}
      disabled={!sourceSelected || !captionFontReady || captionNameMissing}
      loading={saving}
      placement={wide ? "inline" : "fixed"}
      aboveAction={
        // Unregistered viewers can't save at all (the CTA routes them to
        // signup), so the visibility choice would be premature noise.
        tier === "unregistered" ? undefined : (
          <div className="space-y-2">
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
          </div>
        )
      }
    />
  );

  // One tree for both layouts: every element keeps its type and position, and
  // only classes change, so turning the screen rebuilds nothing — not the
  // photo panel mid-upload, not an open options panel (PR #1252's build report).
  return (
    <div className={wide ? "flex h-full flex-row" : "flex h-full flex-col"} data-layout={wide ? "wide" : "stacked"}>
      <h1 className="sr-only">Build your meme</h1>

      {/* Wide: the preview fills everything left of the controls column.
          Stacked: the preview is locked above the controls and never scrolls. */}
      <div
        className={wide ? "min-w-0 flex-1" : "shrink-0"}
        data-testid={wide ? "builder-preview-column" : undefined}
      >
        {preview}
      </div>

      {/* Wide: the controls scroll in their own column with the action in flow
          at its foot. Stacked: the controls scroll under the preview and the
          action bar is fixed to the bottom of the screen. */}
      <div
        className={wide ? "flex w-[420px] shrink-0 flex-col border-l border-white/10" : "flex min-h-0 flex-1 flex-col"}
        role={wide ? "complementary" : undefined}
        aria-label={wide ? "Meme options" : undefined}
        data-testid={wide ? "builder-controls-column" : undefined}
      >
        {/* Stacked: scroll padding matching the bottom padding below, so a
            control scrolled to by focus or by a choice (the Layout tiles, plan
            PLAN_LAYOUT_STEP.md) stops clear of the fixed action bar. */}
        <Scroller axis="y" frame="min-h-0 flex-1" className={`overscroll-y-none ${wide ? "" : BAR_CLEARANCE[tier === "unregistered" ? "short" : "tall"].scroll}`}
         
          data-testid="builder-controls-scroll">
          {/* Stacked: bottom padding must clear the fixed action bar, which grows by a
              row when the visibility control is present — otherwise the last
              control sits under it and can't be reached. Sized for the bar's
              TALLEST state (Private selected, whose helper line can wrap to
              two lines) rather than tracking each state separately — a control
              switching between Public/Private must never change whether the
              scroll area's last item is reachable. */}
          <div
            className={
              wide
                ? "space-y-4 px-4 pt-4 pb-6"
                : `mx-auto max-w-md space-y-4 px-4 pt-4 ${BAR_CLEARANCE[tier === "unregistered" ? "short" : "tall"].padding}`
            }
          >
            {controls}
          </div>
        </Scroller>
        {action}
      </div>

      <UnifiedUpgradeModal
        open={upgradeOpen}
        onClose={() => setUpgradeOpen(false)}
        context={upgradeContext}
      />
    </div>
  );
}
