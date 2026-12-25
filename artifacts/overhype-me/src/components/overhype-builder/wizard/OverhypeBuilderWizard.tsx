/**
 * The Overhype builder: a page of its own (docs/plans/PLAN_MAKING_PAGES.md), drawn
 * by `Step2Image` on the shell it shares with the Overhype page. This file
 * owns the draft via useWizardState, Escape, and the onComplete/onCancel
 * contract to the page that mounts it.
 */

import { useEffect, useRef } from "react";
import type { BuilderResult, ViewerContext } from "../types";
import { Step2Image } from "./step2-image/Step2Image";
import { useWizardState } from "./state/useWizardState";
import type { OpeningPicture } from "./state/wizardStorage";
import { OPEN_LAYERS } from "@/lib/dialogFocus";
import { dialogOpen } from "@/lib/routeFocus";

export interface OverhypeBuilderWizardProps {
  factId: string;
  /** Token-laden fact text — passed through to the image builder. */
  factText: string;
  viewerContext: ViewerContext;
  initialName?: string;
  initialPronouns?: string;
  /** The AI Image the words go on; without one, the member's own photo. */
  picture?: OpeningPicture;
  /** That picture is no longer there. */
  onPictureGone?: () => void;
  /** Another AI Image they already have, chosen where this fact has nothing to draw. */
  onAiImage: (slug: string) => void;
  onComplete: (result: BuilderResult) => void;
  /** X and Escape: back to the fact. The work is kept. */
  onCancel: () => void;
  /** Saving found nobody signed in. */
  onSignedOut: () => void;
  /** An AI Image instead of a photo: the drawing page. */
  onDraw: () => void;
  /** Whether AI has anything to draw for this fact. */
  drawable: boolean;
}

/** Escape leaves the page, unless a dialog or menu is open to take it. */
function useEscape(leave: () => void): void {
  const go = useRef(leave);
  go.current = leave;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialogOpen() || document.querySelector(OPEN_LAYERS)) return;
      e.preventDefault();
      go.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

export function OverhypeBuilderWizard({ factId, factText, viewerContext, initialName, initialPronouns, picture, onPictureGone, onAiImage, onComplete, onCancel, onSignedOut, onDraw, drawable }: OverhypeBuilderWizardProps) {
  const { state, dispatch, sending, afterLeaving, restored } = useWizardState({
    factId,
    userId: viewerContext.userId,
    initialName,
    initialPronouns,
    picture,
  });
  useEscape(onCancel);

  return (
    <Step2Image
      factId={factId}
      factText={factText}
      viewerContext={viewerContext}
      picture={picture}
      onPictureGone={onPictureGone}
      onAiImage={onAiImage}
      state={state}
      dispatch={dispatch}
      restored={restored}
      onSending={sending}
      onLate={afterLeaving}
      // The permalink is the Overhype's handle; its id is not resolved here.
      onSaved={(result) => onComplete({ kind: "saved", overhypeId: "", permalinkUrl: result.permalinkUrl })}
      onRequestSignup={onSignedOut}
      onClose={onCancel}
      onDraw={onDraw}
      drawable={drawable}
    />
  );
}
