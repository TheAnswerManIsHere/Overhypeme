/**
 * The meme builder's state: the reducer the builder mirrors its choices into,
 * kept as the member's draft on every change (`wizardStorage.ts`), and opened
 * from that draft, or once from the Overhype handed to it.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { registerWork } from "@/lib/leavingWork";
import { finishDraft, openDraft, readDraft, saveDraft } from "@/lib/makingDrafts";
import { FRIEND_PRONOUNS_DEFAULT } from "@/lib/pronouns";
import { clearPictureHandoff, isMemeWork, readPictureHandoff, type MemeDraft, type PictureHandoff } from "./wizardStorage";

export interface WizardRuntimeState extends MemeDraft {
  /** The caption's name and pronouns, as drawn: worked out from who it is about, so never kept. */
  name?: string;
  pronouns?: string;
}

export type WizardAction = { type: "set"; choices: Partial<WizardRuntimeState> };

function reducer(state: WizardRuntimeState, action: WizardAction): WizardRuntimeState {
  return { ...state, ...action.choices };
}

/**
 * "Turn this into a meme" opens a fresh builder with the Overhype as its
 * background, in its shape and with the name it was drawn with (plan
 * PLAN_PHASE7_OVERHYPES.md §7). A picture made before its caption was recorded
 * leaves the caption as it is.
 */
export function applyPictureHandoff(state: WizardRuntimeState, handoff: PictureHandoff): WizardRuntimeState {
  const next: WizardRuntimeState = {
    ...state,
    source: { kind: "ai-picture", aiImageId: handoff.aiImageId, imageUrl: handoff.imageUrl },
    aspectRatio: handoff.aspectRatio,
  };
  if (handoff.caption) {
    next.name = handoff.caption.name;
    if (handoff.caption.pronouns) next.pronouns = handoff.caption.pronouns;
  }
  return next;
}

/** What is kept of it. */
function draftOf(state: WizardRuntimeState): MemeDraft {
  const { name, pronouns, ...draft } = state;
  void name;
  void pronouns;
  return draft;
}

/** What the member has chosen, with the builder's defaults filled in, so that opening a meme and changing it can be told apart. */
function choicesOf(d: MemeDraft): string {
  return JSON.stringify([
    d.sourceIsDefault ? null : d.source ?? null, d.sourceGone ?? false, d.aspectRatio ?? "landscape", d.framingOffset ?? { x: 0, y: 0 }, d.captionWho ?? "me",
    d.friendName ?? "", d.friendPronouns ?? FRIEND_PRONOUNS_DEFAULT, d.textOptions ?? {}, d.isPublic ?? true, d.includeWatermark ?? true, d.splitIndex ?? null,
    d.pickerTab ?? (d.source?.kind === "ai-picture" ? "overhypes" : "photos"), d.photoTab ?? "library",
  ]);
}

export interface UseWizardStateArgs {
  factId: string;
  /** The account the draft is kept for; signed out, nothing is kept. */
  userId?: string;
  initialName?: string;
  initialPronouns?: string;
}

export interface UseWizardStateReturn {
  state: WizardRuntimeState;
  dispatch: React.Dispatch<WizardAction>;
  /** Called as the meme is sent; answers what to call once it is made, which finishes what was sent. Changes made meanwhile are kept. */
  sending: () => () => void;
  /** A choice that arrived after the page was left (a photo that was still uploading), kept with the rest of the work. */
  afterLeaving: (choices: Partial<MemeDraft>) => void;
  /** The background was brought back with a draft, so it may have gone since. */
  restored: boolean;
}

export function useWizardState({ factId, userId, initialName, initialPronouns }: UseWizardStateArgs): UseWizardStateReturn {
  // Read on the first render, not in an effect: the builder reads its state
  // once, as it mounts. Nothing is removed here, since this can run twice.
  const [begun] = useState(() => {
    const base: WizardRuntimeState = { ...(initialName ? { name: initialName } : {}), ...(initialPronouns ? { pronouns: initialPronouns } : {}) };
    // A meme started from an Overhype is work of its own; another left unfinished on this fact stays as it was.
    const handoff = readPictureHandoff(factId);
    if (handoff) return { id: null, borrowed: null, state: applyPictureHandoff(base, handoff), restored: false };
    const kept = userId ? openDraft<MemeDraft>("meme", userId, factId) : null;
    return { id: kept?.id ?? null, borrowed: kept && !kept.own ? choicesOf(kept.data) : null, state: { ...base, ...kept?.data }, restored: kept !== null };
  });
  const [state, dispatch] = useReducer(reducer, begun.state);
  const draftId = useRef<string | null>(begun.id);
  // Another tab's meme, as it was opened, until something on it is changed here.
  const borrowed = useRef<string | null>(begun.borrowed);

  const latest = useRef(state);
  latest.current = state;
  const keep = useCallback((leaving = false): boolean => {
    if (!userId) return true;
    const draft = draftOf(latest.current);
    if (borrowed.current !== null) {
      if (choicesOf(draft) !== borrowed.current) {
        // Changed here, so it is another meme: the one opened stays the other tab's.
        borrowed.current = null;
        draftId.current = null;
      } else if (!leaving || readDraft("meme", userId, factId, draftId.current!)) {
        return true;
      } else {
        // That tab has finished it: kept here as this one's.
        borrowed.current = null;
        draftId.current = null;
      }
    }
    if (!isMemeWork(draft)) { finishDraft("meme", userId, factId, draftId.current); draftId.current = null; return true; }
    const id = saveDraft("meme", userId, factId, draftId.current, draft);
    if (id === null) return false;
    draftId.current = id;
    return true;
  }, [userId, factId]);
  const asKept = JSON.stringify(draftOf(state));
  useEffect(() => { keep(); }, [asKept, keep]);
  // Saved again as the member leaves for Pricing, which asks first if this browser refused.
  useEffect(() => registerWork(() => keep(true)), [keep]);

  // The hand-off is used once: the draft kept above now holds what it carried,
  // so a reload restores it as it stands.
  useEffect(() => { clearPictureHandoff(factId); }, [factId]);

  const sending = useCallback(() => {
    const id = draftId.current;
    const sent = choicesOf(draftOf(latest.current));
    return () => { if (userId) finishDraft<MemeDraft>("meme", userId, factId, id, (d) => choicesOf(d) === sent); };
  }, [userId, factId]);

  const afterLeaving = useCallback((choices: Partial<MemeDraft>) => {
    latest.current = { ...latest.current, ...choices };
    keep();
  }, [keep]);

  return { state, dispatch, sending, afterLeaving, restored: begun.restored };
}
