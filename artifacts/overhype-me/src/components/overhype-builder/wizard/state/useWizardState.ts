/**
 * The Overhype builder's state: the reducer the builder mirrors its choices into,
 * kept as the member's draft on every change (`wizardStorage.ts`), and opened
 * from that draft, or on the AI Image its address names.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { registerWork } from "@/lib/leavingWork";
import { finishDraft, newestDraft, openDraft, readDraft, saveDraft } from "@/lib/makingDrafts";
import { FRIEND_PRONOUNS_DEFAULT } from "@/lib/pronouns";
import { broughtAlong, spendPhotoStart } from "@/components/making/photoStart";
import { isOverhypeWork, type OverhypeDraft, type OpeningPicture } from "./wizardStorage";

export interface WizardRuntimeState extends OverhypeDraft {
  /** The caption's name and pronouns, as drawn: worked out from who it is about, so never kept. */
  name?: string;
  pronouns?: string;
}

export type WizardAction = { type: "set"; choices: Partial<WizardRuntimeState> };

function reducer(state: WizardRuntimeState, action: WizardAction): WizardRuntimeState {
  return { ...state, ...action.choices };
}

/** Where unfinished work is kept: an AI Image's under that picture, apart from the photo work of the same fact. */
export function placeOf(factId: string, picture?: OpeningPicture): string {
  return picture ? `${factId}@${picture.aiImageId}` : factId;
}

/** A builder on an AI Image: whatever was kept, the picture and its shape are its own (PLAN_ONE_BUILDER.md, PI-17). */
function openedOn(state: WizardRuntimeState, picture: OpeningPicture): WizardRuntimeState {
  return { ...state, source: { kind: "ai-picture", aiImageId: picture.aiImageId, imageUrl: picture.imageUrl }, sourceIsDefault: false, sourceGone: false, aspectRatio: picture.aspectRatio };
}

/** Until 2026-12-25 a caption on an AI Image was kept among the fact's photo work: the newest one on this picture. */
function keptBefore(userId: string, factId: string, picture: OpeningPicture): { id: string; data: OverhypeDraft } | null {
  return newestDraft<OverhypeDraft>("overhype", userId, factId, (d) => d.source?.kind === "ai-picture" && d.source.aiImageId === picture.aiImageId);
}

/** What is kept of it. */
function draftOf(state: WizardRuntimeState): OverhypeDraft {
  const { name, pronouns, ...draft } = state;
  void name;
  void pronouns;
  return draft;
}

/** What the member has chosen, with the builder's defaults filled in, so that opening an Overhype and changing it can be told apart. */
function choicesOf(d: OverhypeDraft): string {
  return JSON.stringify([
    d.sourceIsDefault ? null : d.source ?? null, d.sourceGone ?? false, d.aspectRatio ?? "landscape", d.framingOffset ?? { x: 0, y: 0 }, d.captionWho ?? "me",
    d.friendName ?? "", d.friendPronouns ?? FRIEND_PRONOUNS_DEFAULT, d.textOptions ?? {}, d.isPublic ?? true, d.includeWatermark ?? true, d.splitIndex ?? null,
    d.photoTab ?? "library",
  ]);
}

export interface UseWizardStateArgs {
  factId: string;
  /** The account the draft is kept for; signed out, nothing is kept. */
  userId?: string;
  initialName?: string;
  initialPronouns?: string;
  /** The AI Image this is on, which its address names; none on the member's own photo. */
  picture?: OpeningPicture;
}

export interface UseWizardStateReturn {
  state: WizardRuntimeState;
  dispatch: React.Dispatch<WizardAction>;
  /** Called as the Overhype is sent; answers what to call once it is made, which finishes what was sent. Changes made meanwhile are kept. */
  sending: () => () => void;
  /** A choice that arrived after the page was left (a photo that was still uploading), kept with the rest of the work. */
  afterLeaving: (choices: Partial<OverhypeDraft>) => void;
  /** The background was brought back with a draft, so it may have gone since. */
  restored: boolean;
}

export function useWizardState({ factId: fact, userId, initialName, initialPronouns, picture }: UseWizardStateArgs): UseWizardStateReturn {
  const factId = placeOf(fact, picture);
  // Read on the first render, not in an effect: the builder reads its state
  // once, as it mounts. Nothing is removed here, since this can run twice.
  const [begun] = useState(() => {
    const base: WizardRuntimeState = { ...(initialName ? { name: initialName } : {}), ...(initialPronouns ? { pronouns: initialPronouns } : {}) };
    // Started from the drawing form with its choices: an Overhype of its own, beside any other left unfinished (PLAN_ONE_BUILDER.md, PI-28).
    const brought = picture ? null : broughtAlong(userId, fact);
    if (brought) return { id: null, borrowed: null, older: null, state: { ...base, ...brought }, restored: false };
    // The photo builder never opens a caption on an AI Image: one kept among this fact's photo work waits for its picture.
    const kept = userId ? openDraft<OverhypeDraft>("overhype", userId, factId, (d) => !!picture || d.source?.kind !== "ai-picture") : null;
    const older = userId && picture && !kept ? keptBefore(userId, fact, picture) : null;
    const state: WizardRuntimeState = { ...base, ...(kept?.data ?? older?.data) };
    return {
      id: kept?.id ?? null, borrowed: kept && !kept.own ? choicesOf(kept.data) : null, older: older && { id: older.id, choices: choicesOf(older.data) },
      state: picture ? openedOn(state, picture) : state, restored: !!(kept ?? older),
    };
  });
  useEffect(() => { spendPhotoStart(); }, []);
  const [state, dispatch] = useReducer(reducer, begun.state);
  const draftId = useRef<string | null>(begun.id);
  // Another tab's Overhype, as it was opened, until something on it is changed here.
  const borrowed = useRef<string | null>(begun.borrowed);
  // A caption found among the photo work: gone from there once it is kept in the picture's own place or made, so it cannot come back.
  const older = useRef(begun.older);
  const dropOlder = useCallback(() => {
    const was = older.current;
    if (userId && was) finishDraft<OverhypeDraft>("overhype", userId, fact, was.id, (d) => choicesOf(d) === was.choices);
    older.current = null;
  }, [userId, fact]);

  const latest = useRef(state);
  latest.current = state;
  const keep = useCallback((leaving = false): boolean => {
    if (!userId) return true;
    const draft = draftOf(latest.current);
    if (borrowed.current !== null) {
      if (choicesOf(draft) !== borrowed.current) {
        // Changed here, so it is another Overhype: the one opened stays the other tab's.
        borrowed.current = null;
        draftId.current = null;
      } else if (!leaving || readDraft("overhype", userId, factId, draftId.current!)) {
        return true;
      } else {
        // That tab has finished it: kept here as this one's.
        borrowed.current = null;
        draftId.current = null;
      }
    }
    if (!isOverhypeWork(draft)) { finishDraft("overhype", userId, factId, draftId.current); draftId.current = null; return true; }
    const id = saveDraft("overhype", userId, factId, draftId.current, draft);
    if (id === null) return false;
    draftId.current = id;
    dropOlder();
    return true;
  }, [userId, factId, dropOlder]);
  const asKept = JSON.stringify(draftOf(state));
  useEffect(() => { keep(); }, [asKept, keep]);
  // Saved again as the member leaves for Pricing, which asks first if this browser refused.
  useEffect(() => registerWork(() => keep(true)), [keep]);

  const sending = useCallback(() => {
    const id = draftId.current;
    const sent = choicesOf(draftOf(latest.current));
    return () => { if (userId) finishDraft<OverhypeDraft>("overhype", userId, factId, id, (d) => choicesOf(d) === sent); dropOlder(); };
  }, [userId, factId, dropOlder]);

  const afterLeaving = useCallback((choices: Partial<OverhypeDraft>) => {
    latest.current = { ...latest.current, ...choices };
    keep();
  }, [keep]);

  return { state, dispatch, sending, afterLeaving, restored: begun.restored };
}
