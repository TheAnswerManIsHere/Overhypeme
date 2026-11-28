// Overhypes (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §7, §8): "Turn this
// into a meme" hands an Overhype to a FRESH builder for its fact, with the
// Overhype as the background, in its shape, and the name and pronouns it was
// drawn with as the caption's. The hand-off wins over any stored draft and is
// used once; a reload afterwards restores the draft as it then stands. PR
// #1340's return snapshot, the draft kept for the way back from the picture
// flow, is gone with that way back.
import { describe, it, expect, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useWizardState } from "../state/useWizardState";
import {
  captureWizardState,
  claimWizardStates,
  clearAllWizardStates,
  restoreWizardState,
  readPictureHandoff,
  writePictureHandoff,
  type PendingWizardState,
} from "../state/wizardStorage";

const FACT = "fact-9";
const draft: PendingWizardState = {
  schemaVersion: 3,
  capturedAt: Date.now(),
  factId: FACT,
  entryFlow: "fact-detail",
  mode: "self-upload",
  source: { kind: "self-upload", image: { kind: "library", objectPath: "/objects/uploads/1.jpg" } },
  aspectRatio: "landscape",
  framingOffset: { x: 0.2, y: -0.1 },
  name: "Alex",
  pronouns: "she/her",
  textOptions: { fontFamily: "comic" } as PendingWizardState["textOptions"],
  isPublic: false,
  splitIndex: 3,
  captionChosen: true,
};

const open = () => renderHook(() => useWizardState({ factId: FACT, entryFlow: "fact-detail", initialName: "Seed", initialPronouns: "he/him" }));

beforeEach(() => window.sessionStorage.clear());

describe("Turn this into a meme opens a fresh builder", () => {
  it("the hand-off sets the background, the shape and the drawn name on a fresh builder, over any stored draft, and is used once", () => {
    captureWizardState(draft);
    writePictureHandoff({ factId: FACT, aiImageId: 7, imageUrl: "/pic/7", aspectRatio: "portrait", caption: { name: "Rex", pronouns: "he/him", chosen: true } });
    const { result, unmount } = open();
    expect(result.current.state).toMatchObject({
      source: { kind: "ai-picture", aiImageId: 7, imageUrl: "/pic/7" },
      aspectRatio: "portrait",
      name: "Rex",
      pronouns: "he/him",
      captionChosen: true,
    });
    // Fresh: nothing of the old draft is carried.
    expect(result.current.state.framingOffset).not.toEqual(draft.framingOffset);
    expect(result.current.state.splitIndex).not.toBe(3);
    expect(readPictureHandoff(FACT)).toBeNull();
    unmount();
    // A reload restores the draft as it now stands, not the hand-off again.
    const reloaded = open();
    expect(reloaded.result.current.state.source).toEqual({ kind: "ai-picture", aiImageId: 7, imageUrl: "/pic/7" });
    expect(reloaded.result.current.state.name).toBe("Rex");
  });

  it("an Overhype with no recorded name keeps the fresh builder's own", () => {
    writePictureHandoff({ factId: FACT, aiImageId: 9, imageUrl: "/pic/9", aspectRatio: "square", caption: null });
    const { result } = open();
    expect(result.current.state).toMatchObject({ name: "Seed", pronouns: "he/him", aspectRatio: "square" });
  });

  it("with no hand-off, the stored draft is restored as before", () => {
    captureWizardState(draft);
    const { result } = open();
    expect(result.current.state).toMatchObject({ name: "Alex", splitIndex: 3, framingOffset: draft.framingOffset });
  });

  it("a hand-off for another fact is never applied", () => {
    writePictureHandoff({ factId: "other", aiImageId: 9, imageUrl: "/pic/9", aspectRatio: "square", caption: null });
    const { result } = open();
    expect(result.current.state.source).toBeUndefined();
    expect(readPictureHandoff("other")).not.toBeNull();
  });

  describe("whose builder state survives a page load (Codex, PR #1340)", () => {
    const keep = () => {
      captureWizardState(draft);
      writePictureHandoff({ factId: FACT, aiImageId: 7, imageUrl: "/pic/7", aspectRatio: "portrait", caption: null });
    };

    it("a reload by the same member keeps the draft and the hand-off", () => {
      claimWizardStates("member-a");
      keep();
      claimWizardStates("member-a");
      expect(restoreWizardState(FACT)).not.toBeNull();
      expect(readPictureHandoff(FACT)).not.toBeNull();
    });

    it("another member's first load clears them", () => {
      claimWizardStates("member-a");
      keep();
      claimWizardStates("member-b");
      expect(restoreWizardState(FACT)).toBeNull();
      expect(readPictureHandoff(FACT)).toBeNull();
    });

    it("a guest's state is cleared when someone signs in, and an unknown owner clears too", () => {
      keep();
      claimWizardStates("member-a");
      expect(restoreWizardState(FACT)).toBeNull();
      keep();
      claimWizardStates(undefined);
      expect(readPictureHandoff(FACT)).toBeNull();
    });

    it("sign-out clears them and forgets the owner, so the next sign-in starts clean", () => {
      claimWizardStates("member-a");
      keep();
      clearAllWizardStates();
      expect(readPictureHandoff(FACT)).toBeNull();
      keep();
      claimWizardStates("member-a");
      expect(restoreWizardState(FACT)).toBeNull();
    });
  });
});
