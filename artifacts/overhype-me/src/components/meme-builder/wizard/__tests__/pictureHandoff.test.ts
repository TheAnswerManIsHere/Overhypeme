// Overhypes (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §7, §8): "Turn this
// into a meme" hands an Overhype to a FRESH builder for its fact, with the
// Overhype as the background, in its shape, and the name and pronouns it was
// drawn with as the caption's. The hand-off wins over any stored draft and is
// used once; a reload afterwards restores the draft as it then stands. The
// other meme left unfinished on the fact is not lost to it.
import { describe, it, expect, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { openDraft, saveDraft } from "@/lib/makingDrafts";
import { useWizardState } from "../state/useWizardState";
import {
  claimPictureHandoffs,
  clearPictureHandoffs,
  readPictureHandoff,
  writePictureHandoff,
  type MemeDraft,
} from "../state/wizardStorage";

const FACT = "fact-9";
const draft: MemeDraft = {
  source: { kind: "self-upload", image: { kind: "library", objectPath: "/objects/uploads/1.jpg" } },
  aspectRatio: "landscape",
  framingOffset: { x: 0.2, y: -0.1 },
  captionWho: "someone",
  friendName: "Alex",
  friendPronouns: "she/her",
  textOptions: { fontFamily: "comic" } as MemeDraft["textOptions"],
  isPublic: false,
  splitIndex: 3,
};

const open = () => renderHook(() => useWizardState({ factId: FACT, userId: "u1", initialName: "Seed", initialPronouns: "he/him" }));

beforeEach(() => { window.sessionStorage.clear(); window.localStorage.clear(); });

describe("Turn this into a meme opens a fresh builder", () => {
  it("the hand-off sets the background, the shape and the drawn name on a fresh builder, over any stored draft, and is used once", () => {
    saveDraft("meme", "u1", FACT, null, draft);
    writePictureHandoff({ factId: FACT, aiImageId: 7, imageUrl: "/pic/7", aspectRatio: "portrait", caption: { name: "Rex", pronouns: "he/him" } });
    const { result, unmount } = open();
    expect(result.current.state).toMatchObject({
      source: { kind: "ai-picture", aiImageId: 7, imageUrl: "/pic/7" },
      aspectRatio: "portrait",
      name: "Rex",
      pronouns: "he/him",
    });
    // Fresh: nothing of the old draft is carried.
    expect(result.current.state.framingOffset).not.toEqual(draft.framingOffset);
    expect(result.current.state.splitIndex).not.toBe(3);
    expect(readPictureHandoff(FACT)).toBeNull();
    unmount();
    // A reload restores the draft as it now stands, not the hand-off again.
    const reloaded = open();
    expect(reloaded.result.current.state.source).toEqual({ kind: "ai-picture", aiImageId: 7, imageUrl: "/pic/7" });
    expect(reloaded.result.current.state.aspectRatio).toBe("portrait");
    // The meme that was under way is still there, as its own.
    window.sessionStorage.clear();
    expect(Object.values(window.localStorage).filter((v) => String(v).includes('"friendName":"Alex"'))).toHaveLength(1);
  });

  it("an Overhype with no recorded name keeps the fresh builder's own", () => {
    writePictureHandoff({ factId: FACT, aiImageId: 9, imageUrl: "/pic/9", aspectRatio: "square", caption: null });
    const { result } = open();
    expect(result.current.state).toMatchObject({ name: "Seed", pronouns: "he/him", aspectRatio: "square" });
  });

  it("with no hand-off, the stored draft is restored as before", () => {
    saveDraft("meme", "u1", FACT, null, draft);
    const { result } = open();
    expect(result.current.state).toMatchObject({ friendName: "Alex", splitIndex: 3, framingOffset: draft.framingOffset });
  });

  it("a hand-off for another fact is never applied", () => {
    writePictureHandoff({ factId: "other", aiImageId: 9, imageUrl: "/pic/9", aspectRatio: "square", caption: null });
    const { result } = open();
    expect(result.current.state.source).toBeUndefined();
    expect(readPictureHandoff("other")).not.toBeNull();
  });

  describe("whose hand-off survives a page load (Codex, PR #1340)", () => {
    const keep = () => writePictureHandoff({ factId: FACT, aiImageId: 7, imageUrl: "/pic/7", aspectRatio: "portrait", caption: null });

    it("a reload by the same member keeps it; another member's first load, a guest's sign-in and an unknown owner clear it", () => {
      claimPictureHandoffs("member-a");
      keep();
      claimPictureHandoffs("member-a");
      expect(readPictureHandoff(FACT)).not.toBeNull();
      claimPictureHandoffs("member-b");
      expect(readPictureHandoff(FACT)).toBeNull();
      window.sessionStorage.clear();
      keep();
      claimPictureHandoffs("member-a");
      expect(readPictureHandoff(FACT)).toBeNull();
      keep();
      claimPictureHandoffs(undefined);
      expect(readPictureHandoff(FACT)).toBeNull();
    });

    it("sign-out clears it and forgets the owner, and leaves a lapsed session's draft to its own account", () => {
      claimPictureHandoffs("member-a");
      keep();
      saveDraft("meme", "u1", FACT, null, draft);
      clearPictureHandoffs();
      expect(readPictureHandoff(FACT)).toBeNull();
      keep();
      claimPictureHandoffs("member-a");
      expect(readPictureHandoff(FACT)).toBeNull();
      expect(openDraft("meme", "u1", FACT)).not.toBeNull();
      expect(openDraft("meme", "u2", FACT)).toBeNull();
    });
  });
});
