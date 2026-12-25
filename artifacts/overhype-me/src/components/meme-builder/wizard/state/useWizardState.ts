/**
 * The meme builder's state: the reducer the builder mirrors its choices into,
 * kept as the member's draft on every change (`wizardStorage.ts`), and opened
 * from that draft, or on the AI Image its address names.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { registerWork } from "@/lib/leavingWork";
import { finishDraft, openDraft, readDraft, saveDraft } from "@/lib/makingDrafts";
import { FRIEND_PRONOUNS_DEFAULT } from "@/lib/pronouns";
import { isMemeWork, type MemeDraft, type OpeningPicture } from "./wizardStorage";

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
 * A builder opened on an AI Image starts fresh, with it as the background, in
 * its shape and with the name it was drawn with (plan PLAN_ONE_BUILDER.md). A
 * picture made before its caption was recorded leaves the caption as it is.
 */
function openedOn(state: WizardRuntimeState, picture: OpeningPicture): WizardRuntimeState {
  const next: WizardRuntimeState = {
    ...state,
    source: { kind: "ai-picture", aiImageId: picture.aiImageId, imageUrl: picture.imageUrl },
    aspectRatio: picture.aspectRatio,
  };
  if (picture.caption) {
    next.name = picture.caption.name;
    if (picture.caption.pronouns) next.pronouns = picture.caption.pronouns;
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
    d.pickerTab ?? (d.source?.kind === "ai-picture" ? "ai-images" : "photos"), d.photoTab ?? "library",
  ]);
}

export interface UseWizardStateArgs {
  factId: string;
  /** The account the draft is kept for; signed out, nothing is kept. */
  userId?: string;
  initialName?: string;
  initialPronouns?: string;
  /** The AI Image to open on, over any draft kept. */
  picture?: OpeningPicture;
  /** That picture is now part of a kept draft, so a reload no longer needs its address. */
  onPictureKept?: () => void;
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

export function useWizardState({ factId, userId, initialName, initialPronouns, picture, onPictureKept }: UseWizardStateArgs): UseWizardStateReturn {
  // Read on the first render, not in an effect: the builder reads its state
  // once, as it mounts. Nothing is removed here, since this can run twice.
  const [begun] = useState(() => {
    const base: WizardRuntimeState = { ...(initialName ? { name: initialName } : {}), ...(initialPronouns ? { pronouns: initialPronouns } : {}) };
    // One started from an AI Image is work of its own; another left unfinished on this fact stays as it was.
    if (picture) return { id: null, borrowed: null, state: openedOn(base, picture), restored: false };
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
  // The address goes only once the work is really kept: where this browser refuses to keep it, a reload still opens the picture.
  const pictureKept = useRef(onPictureKept);
  pictureKept.current = onPictureKept;
  useEffect(() => {
    if (!keep() || draftId.current === null) return;
    pictureKept.current?.();
  }, [asKept, keep]);
  // Saved again as the member leaves for Pricing, which asks first if this browser refused.
  useEffect(() => registerWork(() => keep(true)), [keep]);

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
