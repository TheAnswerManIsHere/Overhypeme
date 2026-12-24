/**
 * The meme builder: a page of its own (docs/plans/PLAN_MAKING_PAGES.md), drawn
 * by `Step2Image` on the shell it shares with the Overhype page. This file
 * owns the draft via useWizardState, Escape, and the onComplete/onCancel
 * contract to the page that mounts it.
 */

import { useEffect, useRef } from "react";
import type { BuilderResult, EntryFlow, ViewerContext } from "../types";
import { Step2Image } from "./step2-image/Step2Image";
import { useWizardState } from "./state/useWizardState";
import { dialogOpen } from "@/lib/routeFocus";

export interface MemeBuilderWizardProps {
  factId: string;
  /** Token-laden fact text — passed through to the image builder. */
  factText: string;
  viewerContext: ViewerContext;
  entryFlow: EntryFlow;
  initialName?: string;
  initialPronouns?: string;
  onComplete: (result: BuilderResult) => void;
  /** X and Escape: back to the fact. The work is kept. */
  onCancel: () => void;
  /** Saving found nobody signed in. */
  onSignedOut: () => void;
}

/** Escape leaves the page, unless a dialog or menu is open to take it. */
function useEscape(leave: () => void): void {
  const go = useRef(leave);
  go.current = leave;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialogOpen() || document.querySelector('[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]')) return;
      e.preventDefault();
      go.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

export function MemeBuilderWizard({ factId, factText, viewerContext, initialName, initialPronouns, onComplete, onCancel, onSignedOut }: MemeBuilderWizardProps) {
  const { state, dispatch, sending, afterLeaving, restored } = useWizardState({
    factId,
    userId: viewerContext.userId,
    initialName,
    initialPronouns,
  });
  useEscape(onCancel);

  return (
    <Step2Image
      factId={factId}
      factText={factText}
      viewerContext={viewerContext}
      state={state}
      dispatch={dispatch}
      restored={restored}
      onSending={sending}
      onLate={afterLeaving}
      // The permalink is the meme's handle; its id is not resolved here.
      onSaved={(result) => onComplete({ kind: "saved", memeId: "", permalinkUrl: result.permalinkUrl })}
      onRequestSignup={onSignedOut}
      onClose={onCancel}
    />
  );
}
